// One input channel strip: the node graph plus parameter setters.
// Signal flow (SPEC): source -> trim -> pad/preamp/polarity -> [input meter]
//   -> HPF -> gate -> PEQ x4 -> compressor (+makeup inside worklet) -> mute
//   -> fader -> [post-fader meter] -> pan -> Main. PAFL tap after mute, pre-fader.
// Only the engine and offline tests touch this class; the UI never does.
import type { ChannelState, GateState, CompState, PeqBand } from '../state/model';
import { dbToGain, faderPosToGain } from './dsp/math';
import { COMP_PROCESSOR, GATE_PROCESSOR, METER_PROCESSOR } from './types';
import type {
  CompParamsMessage,
  GateParamsMessage,
  CompMeterMessage,
  GateMeterMessage,
  MeterMessage,
} from './types';

/** Time constant for every ramped parameter change (~10 ms, see CLAUDE.md). */
export const RAMP_TC = 0.01;
/** HPF "off" parks the cutoff here: flat above 20 Hz, no graph switching, no clicks. */
export const HPF_BYPASS_HZ = 5;
export const HPF_Q = Math.SQRT1_2;

export type MeterListener = (msg: MeterMessage) => void;
export type CompMeterListener = (msg: CompMeterMessage) => void;
export type GateMeterListener = (msg: GateMeterMessage) => void;

export interface ChannelStripOptions {
  /** Width of the processing chain. Stereo stems keep both channels into the panner. */
  channels: 1 | 2;
  /**
   * When false the gate, compressor and meter worklets are replaced by
   * pass-through GainNodes. Lets the engine still make sound when the
   * worklet module failed to load, and lets tests isolate the biquads.
   */
  useWorklets?: boolean;
}

/** Create a worklet node with the options agreed with the worklet author. */
export function makeWorkletNode(
  ctx: BaseAudioContext,
  name: string,
  channels: 1 | 2,
): AudioWorkletNode {
  return new AudioWorkletNode(ctx, name, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    channelCount: channels,
    channelCountMode: 'explicit',
    outputChannelCount: [channels],
    processorOptions: { channels },
  });
}

function ramp(param: AudioParam, value: number, time: number): void {
  param.setTargetAtTime(value, time, RAMP_TC);
}

/** Biquad type for a PEQ band index given its bell/shelf setting. */
export function peqBiquadType(index: number, band: PeqBand): BiquadFilterType {
  if (band.type === 'shelf') {
    if (index === 0) return 'lowshelf';
    if (index === 3) return 'highshelf';
  }
  return 'peaking';
}

export class ChannelStrip {
  readonly ctx: BaseAudioContext;
  readonly channels: 1 | 2;
  readonly hasWorklets: boolean;

  /** Connect the source here. Fixed per-source trim so peaks land at -30 dBFS. */
  readonly input: GainNode;
  readonly preamp: GainNode;
  readonly polarity: GainNode;
  readonly inMeter: AudioNode;
  readonly hpf: BiquadFilterNode;
  readonly gate: AudioNode;
  readonly peq: [BiquadFilterNode, BiquadFilterNode, BiquadFilterNode, BiquadFilterNode];
  readonly comp: AudioNode;
  readonly mute: GainNode;
  readonly fader: GainNode;
  readonly outMeter: AudioNode;
  readonly panner: StereoPannerNode;
  /** Post-mute, pre-fader send. Gain 1 when PAFL is active, 0 otherwise. */
  readonly paflSend: GainNode;

  /** Post-pan output; connect to the Main bus. */
  get output(): AudioNode {
    return this.panner;
  }

  private state: ChannelState | null = null;

  constructor(ctx: BaseAudioContext, opts: ChannelStripOptions) {
    this.ctx = ctx;
    this.channels = opts.channels;
    const useWorklets = opts.useWorklets ?? true;
    this.hasWorklets = useWorklets;

    // The first node pins the chain width; everything downstream follows it.
    this.input = new GainNode(ctx, {
      gain: 1,
      channelCount: opts.channels,
      channelCountMode: 'explicit',
      channelInterpretation: 'speakers',
    });
    this.preamp = new GainNode(ctx, { gain: 1 });
    this.polarity = new GainNode(ctx, { gain: 1 });
    this.inMeter = useWorklets
      ? makeWorkletNode(ctx, METER_PROCESSOR, opts.channels)
      : new GainNode(ctx);
    this.hpf = new BiquadFilterNode(ctx, { type: 'highpass', frequency: HPF_BYPASS_HZ, Q: HPF_Q });
    this.gate = useWorklets ? makeWorkletNode(ctx, GATE_PROCESSOR, opts.channels) : new GainNode(ctx);
    this.peq = [
      new BiquadFilterNode(ctx, { type: 'lowshelf', frequency: 100, gain: 0, Q: 0.7 }),
      new BiquadFilterNode(ctx, { type: 'peaking', frequency: 400, gain: 0, Q: 1 }),
      new BiquadFilterNode(ctx, { type: 'peaking', frequency: 2500, gain: 0, Q: 1 }),
      new BiquadFilterNode(ctx, { type: 'highshelf', frequency: 8000, gain: 0, Q: 0.7 }),
    ];
    this.comp = useWorklets ? makeWorkletNode(ctx, COMP_PROCESSOR, opts.channels) : new GainNode(ctx);
    this.mute = new GainNode(ctx, { gain: 1 });
    this.fader = new GainNode(ctx, { gain: 0 });
    this.outMeter = useWorklets
      ? makeWorkletNode(ctx, METER_PROCESSOR, opts.channels)
      : new GainNode(ctx);
    this.panner = new StereoPannerNode(ctx, { pan: 0 });
    this.paflSend = new GainNode(ctx, { gain: 0 });

    this.input
      .connect(this.preamp)
      .connect(this.polarity)
      .connect(this.inMeter)
      .connect(this.hpf)
      .connect(this.gate)
      .connect(this.peq[0])
      .connect(this.peq[1])
      .connect(this.peq[2])
      .connect(this.peq[3])
      .connect(this.comp)
      .connect(this.mute)
      .connect(this.fader)
      .connect(this.outMeter)
      .connect(this.panner);
    this.mute.connect(this.paflSend);
  }

  /** Fixed trim applied before the preamp (set once per source, not ramped). */
  setTrim(gain: number): void {
    this.input.gain.value = gain;
  }

  // ---- meter plumbing -------------------------------------------------------

  onInputMeter(fn: MeterListener): void {
    this.listen(this.inMeter, fn);
  }
  onOutputMeter(fn: MeterListener): void {
    this.listen(this.outMeter, fn);
  }
  onCompMeter(fn: CompMeterListener): void {
    this.listen(this.comp, fn);
  }
  onGateMeter(fn: GateMeterListener): void {
    this.listen(this.gate, fn);
  }

  private listen<T extends { type: string }>(node: AudioNode, fn: (msg: T) => void): void {
    if (!(node instanceof AudioWorkletNode)) return;
    node.port.onmessage = (e: MessageEvent<T>) => {
      if (e.data && e.data.type === 'meter') fn(e.data);
    };
  }

  // ---- parameter application ------------------------------------------------

  /**
   * Apply a channel state, ramping only what changed (value diff against the
   * last applied state). Pass `force` to apply everything, e.g. after a rebuild.
   */
  apply(ch: ChannelState, force = false): void {
    const prev = force ? null : this.state;
    const t = this.ctx.currentTime;

    if (!prev || prev.preamp.gainDb !== ch.preamp.gainDb || prev.preamp.pad !== ch.preamp.pad) {
      ramp(this.preamp.gain, dbToGain(ch.preamp.gainDb + (ch.preamp.pad ? -20 : 0)), t);
    }
    if (!prev || prev.preamp.polarity !== ch.preamp.polarity) {
      ramp(this.polarity.gain, ch.preamp.polarity ? -1 : 1, t);
    }
    if (!prev || prev.hpf.on !== ch.hpf.on || prev.hpf.freq !== ch.hpf.freq) {
      ramp(this.hpf.frequency, ch.hpf.on ? ch.hpf.freq : HPF_BYPASS_HZ, t);
    }
    if (!prev || !gateEqual(prev.gate, ch.gate)) this.sendGateParams(ch.gate);

    const peqOnChanged = !prev || prev.peq.on !== ch.peq.on;
    for (let i = 0; i < 4; i++) {
      const b = ch.peq.bands[i]!;
      const p = prev?.peq.bands[i];
      const node = this.peq[i]!;
      if (!p || p.type !== b.type) node.type = peqBiquadType(i, b);
      if (!p || p.freq !== b.freq) ramp(node.frequency, b.freq, t);
      if (!p || p.q !== b.q) ramp(node.Q, b.q, t);
      if (!p || p.gainDb !== b.gainDb || peqOnChanged) {
        ramp(node.gain, ch.peq.on ? b.gainDb : 0, t);
      }
    }

    if (!prev || !compEqual(prev.comp, ch.comp)) this.sendCompParams(ch.comp);

    if (!prev || prev.mute !== ch.mute) ramp(this.mute.gain, ch.mute ? 0 : 1, t);
    if (!prev || prev.fader !== ch.fader) ramp(this.fader.gain, faderPosToGain(ch.fader), t);
    if (!prev || prev.pan !== ch.pan) ramp(this.panner.pan, ch.pan, t);
    if (!prev || prev.pafl !== ch.pafl) ramp(this.paflSend.gain, ch.pafl ? 1 : 0, t);

    this.state = ch;
  }

  sendGateParams(gate: GateState): void {
    if (!(this.gate instanceof AudioWorkletNode)) return;
    const msg: GateParamsMessage = {
      type: 'params',
      params: { ...gate, scHpfHz: 20, scLpfHz: 20000 },
    };
    this.gate.port.postMessage(msg);
  }

  sendCompParams(comp: CompState): void {
    if (!(this.comp instanceof AudioWorkletNode)) return;
    const msg: CompParamsMessage = { type: 'params', params: { ...comp, scHpfHz: 20 } };
    this.comp.port.postMessage(msg);
  }

  /** Disconnect everything so the graph can be garbage collected. */
  dispose(): void {
    const nodes: AudioNode[] = [
      this.input, this.preamp, this.polarity, this.inMeter, this.hpf, this.gate,
      ...this.peq, this.comp, this.mute, this.fader, this.outMeter, this.panner, this.paflSend,
    ];
    for (const n of nodes) {
      try {
        n.disconnect();
      } catch {
        /* already disconnected */
      }
      if (n instanceof AudioWorkletNode) {
        n.port.onmessage = null;
        n.port.close();
      }
    }
    this.state = null;
  }
}

function gateEqual(a: GateState, b: GateState): boolean {
  return (
    a.on === b.on &&
    a.thresholdDb === b.thresholdDb &&
    a.depthDb === b.depthDb &&
    a.attackMs === b.attackMs &&
    a.holdMs === b.holdMs &&
    a.releaseMs === b.releaseMs
  );
}

function compEqual(a: CompState, b: CompState): boolean {
  return (
    a.on === b.on &&
    a.thresholdDb === b.thresholdDb &&
    a.ratio === b.ratio &&
    a.attackMs === b.attackMs &&
    a.releaseMs === b.releaseMs &&
    a.makeupDb === b.makeupDb &&
    a.knee === b.knee &&
    a.detector === b.detector
  );
}
