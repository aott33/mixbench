// One input channel: node graph and parameter setters. Signal flow is in SPEC.md.
import type { ChannelState, GateState, CompState, HpfState, PeqBand } from '../state/model';
import { consoleToDbfs, dbToGain, faderPosToGain } from './dsp/math';
import { FX_SEND_OFF_DB } from '../state/model';
import { BUTTERWORTH_Q_DB, hpfDesign, qToWebAudioDb } from './dsp/hpf';
import { peqBandShape } from './dsp/peq';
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
/**
 * An unused HPF section parks its cutoff here: flat above 20 Hz, no graph
 * switching, no clicks. Slope changes glide sections in and out of use.
 */
export const HPF_BYPASS_HZ = 5;
/** Q (Web Audio dB units) of a parked HPF section: Butterworth, no bump. */
export const HPF_Q = BUTTERWORTH_Q_DB;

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
   * Without worklets the 18 dB/oct HPF falls back to its 12 dB/oct section.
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

/** Biquad type for a PEQ band index given its type setting. */
export function peqBiquadType(index: number, band: PeqBand): BiquadFilterType {
  return peqBandShape(index, band);
}

/**
 * Value for a PEQ band's Q AudioParam. Peaking/shelf take linear Q; the
 * highpass/lowpass types take Q in dB and are fixed Butterworth (12 dB/oct).
 */
export function peqBiquadQ(index: number, band: PeqBand): number {
  const t = peqBiquadType(index, band);
  return t === 'highpass' || t === 'lowpass' ? BUTTERWORTH_Q_DB : band.q;
}

/** Linear gain of a stored FX send level (dB; FX_SEND_OFF_DB or lower is -inf). */
export function fxSendGain(db: number): number {
  return db <= FX_SEND_OFF_DB ? 0 : dbToGain(db);
}

/** Linear preamp gain for a preamp state: gain + digital trim + pad. */
export function preampGain(p: ChannelState['preamp']): number {
  return dbToGain(p.gainDb + p.trimDb + (p.pad ? -20 : 0));
}

/** Per-section targets (cutoff Hz, Q in Web Audio dB) for the two biquad HPF sections. */
export function hpfSectionTargets(h: HpfState): Array<{ freq: number; qDb: number }> {
  const d = hpfDesign(h.slope);
  const out: Array<{ freq: number; qDb: number }> = [];
  for (let i = 0; i < 2; i++) {
    const q = d.biquadQ[i];
    if (h.on && q !== undefined) out.push({ freq: h.freq, qDb: qToWebAudioDb(q) });
    else out.push({ freq: HPF_BYPASS_HZ, qDb: HPF_Q });
  }
  return out;
}

/** Cutoff for the first-order HPF stage inside the gate worklet (0 = off). */
export function hpfFirstOrderHz(h: HpfState): number {
  return h.on && hpfDesign(h.slope).firstOrder ? h.freq : 0;
}

/** Side-chain HPF cutoff for the gate worklet; 0 = off (the kernel treats <= 20 Hz as off). */
export function gateScHpfHz(g: GateState): number {
  return g.scHpfOn ? g.scHpfFreq : 0;
}

/** Side-chain LPF cutoff for the gate worklet; 20 kHz = off. */
export function gateScLpfHz(g: GateState): number {
  return g.scLpfOn ? g.scLpfFreq : 20000;
}

/** Side-chain HPF cutoff for the compressor worklet; 0 = off. */
export function compScHpfHz(c: CompState): number {
  return c.scHpfOn ? c.scHpfFreq : 0;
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
  /** Two second-order HPF sections; unused ones are parked at HPF_BYPASS_HZ. */
  readonly hpf: [BiquadFilterNode, BiquadFilterNode];
  readonly gate: AudioNode;
  readonly peq: [BiquadFilterNode, BiquadFilterNode, BiquadFilterNode, BiquadFilterNode];
  readonly comp: AudioNode;
  readonly mute: GainNode;
  readonly fader: GainNode;
  readonly outMeter: AudioNode;
  readonly panner: StereoPannerNode;
  /** Post-mute, pre-fader send. Gain 1 when PAFL is active, 0 otherwise. */
  readonly paflSend: GainNode;
  /** FX send: post-fader (so post-mute), pre-pan. The engine connects it to the FX bus. */
  readonly fxSend: GainNode;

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
    const hpfSection = () => new BiquadFilterNode(ctx, { type: 'highpass', frequency: HPF_BYPASS_HZ, Q: HPF_Q });
    this.hpf = [hpfSection(), hpfSection()];
    this.gate = useWorklets ? makeWorkletNode(ctx, GATE_PROCESSOR, opts.channels) : new GainNode(ctx);
    this.peq = [
      new BiquadFilterNode(ctx, { type: 'lowshelf', frequency: 100, gain: 0, Q: Math.SQRT2 }),
      new BiquadFilterNode(ctx, { type: 'peaking', frequency: 400, gain: 0, Q: Math.SQRT2 }),
      new BiquadFilterNode(ctx, { type: 'peaking', frequency: 2500, gain: 0, Q: Math.SQRT2 }),
      new BiquadFilterNode(ctx, { type: 'highshelf', frequency: 8000, gain: 0, Q: Math.SQRT2 }),
    ];
    this.comp = useWorklets ? makeWorkletNode(ctx, COMP_PROCESSOR, opts.channels) : new GainNode(ctx);
    this.mute = new GainNode(ctx, { gain: 1 });
    this.fader = new GainNode(ctx, { gain: 0 });
    this.outMeter = useWorklets
      ? makeWorkletNode(ctx, METER_PROCESSOR, opts.channels)
      : new GainNode(ctx);
    this.panner = new StereoPannerNode(ctx, { pan: 0 });
    this.paflSend = new GainNode(ctx, { gain: 0 });
    this.fxSend = new GainNode(ctx, { gain: 0 });

    this.input
      .connect(this.preamp)
      .connect(this.polarity)
      .connect(this.inMeter)
      .connect(this.hpf[0])
      .connect(this.hpf[1])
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
    this.fader.connect(this.fxSend);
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

    if (!prev || !preampEqual(prev.preamp, ch.preamp)) {
      ramp(this.preamp.gain, preampGain(ch.preamp), t);
    }
    if (!prev || prev.preamp.polarity !== ch.preamp.polarity) {
      ramp(this.polarity.gain, ch.preamp.polarity ? -1 : 1, t);
    }
    const hpfChanged = !prev || !hpfEqual(prev.hpf, ch.hpf);
    if (hpfChanged) {
      const targets = hpfSectionTargets(ch.hpf);
      for (let i = 0; i < 2; i++) {
        const node = this.hpf[i]!;
        const tg = targets[i]!;
        ramp(node.frequency, tg.freq, t);
        ramp(node.Q, tg.qDb, t);
      }
    }
    if (!prev || !gateEqual(prev.gate, ch.gate) || hpfChanged) this.sendGateParams(ch.gate, ch.hpf);

    const peqOnChanged = !prev || prev.peq.on !== ch.peq.on;
    for (let i = 0; i < 4; i++) {
      const b = ch.peq.bands[i]!;
      const p = prev?.peq.bands[i];
      const node = this.peq[i]!;
      const typeChanged = !p || p.type !== b.type;
      if (typeChanged) node.type = peqBiquadType(i, b);
      if (!p || p.freq !== b.freq) ramp(node.frequency, b.freq, t);
      if (typeChanged || p.q !== b.q) ramp(node.Q, peqBiquadQ(i, b), t);
      if (!p || p.gainDb !== b.gainDb || peqOnChanged) {
        ramp(node.gain, ch.peq.on ? b.gainDb : 0, t);
      }
    }

    if (!prev || !compEqual(prev.comp, ch.comp)) this.sendCompParams(ch.comp);

    if (!prev || prev.mute !== ch.mute) ramp(this.mute.gain, ch.mute ? 0 : 1, t);
    if (!prev || prev.fader !== ch.fader) ramp(this.fader.gain, faderPosToGain(ch.fader), t);
    if (!prev || prev.pan !== ch.pan) ramp(this.panner.pan, ch.pan, t);
    if (!prev || prev.pafl !== ch.pafl) ramp(this.paflSend.gain, ch.pafl ? 1 : 0, t);
    if (!prev || prev.fxSendDb !== ch.fxSendDb) ramp(this.fxSend.gain, fxSendGain(ch.fxSendDb), t);

    this.state = ch;
  }

  /** Post gate params (threshold converted to dBFS) plus the HPF first-order stage. */
  sendGateParams(gate: GateState, hpf: HpfState): void {
    if (!(this.gate instanceof AudioWorkletNode)) return;
    const msg: GateParamsMessage = {
      type: 'params',
      params: {
        ...gate,
        thresholdDb: consoleToDbfs(gate.thresholdDb),
        scHpfHz: gateScHpfHz(gate),
        scLpfHz: gateScLpfHz(gate),
        hpf1Hz: hpfFirstOrderHz(hpf),
      },
    };
    this.gate.port.postMessage(msg);
  }

  /** Post compressor params with the threshold converted to dBFS. */
  sendCompParams(comp: CompState): void {
    if (!(this.comp instanceof AudioWorkletNode)) return;
    const msg: CompParamsMessage = {
      type: 'params',
      params: { ...comp, thresholdDb: consoleToDbfs(comp.thresholdDb), scHpfHz: compScHpfHz(comp) },
    };
    this.comp.port.postMessage(msg);
  }

  /** Disconnect everything so the graph can be garbage collected. */
  dispose(): void {
    const nodes: AudioNode[] = [
      this.input, this.preamp, this.polarity, this.inMeter, ...this.hpf, this.gate,
      ...this.peq, this.comp, this.mute, this.fader, this.outMeter, this.panner, this.paflSend, this.fxSend,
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

function preampEqual(a: ChannelState['preamp'], b: ChannelState['preamp']): boolean {
  return a.gainDb === b.gainDb && a.trimDb === b.trimDb && a.pad === b.pad;
}

function hpfEqual(a: HpfState, b: HpfState): boolean {
  return a.on === b.on && a.freq === b.freq && a.slope === b.slope;
}

function gateEqual(a: GateState, b: GateState): boolean {
  return (
    a.on === b.on &&
    a.thresholdDb === b.thresholdDb &&
    a.depthDb === b.depthDb &&
    a.attackMs === b.attackMs &&
    a.holdMs === b.holdMs &&
    a.releaseMs === b.releaseMs &&
    a.scHpfOn === b.scHpfOn &&
    a.scHpfFreq === b.scHpfFreq &&
    a.scLpfOn === b.scLpfOn &&
    a.scLpfFreq === b.scLpfFreq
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
    a.detector === b.detector &&
    a.scHpfOn === b.scHpfOn &&
    a.scHpfFreq === b.scHpfFreq &&
    a.mix === b.mix
  );
}
