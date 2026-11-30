// The one reverb: FX bus -> pre-delay -> convolver (impulse generated at runtime) -> return HPF/LPF -> mute -> meter -> fader -> Main LR.
import type { FxState } from '../state/model';
import { faderPosToGain } from './dsp/math';
import { BUTTERWORTH_Q_DB } from './dsp/hpf';
import { makeWorkletNode, RAMP_TC } from './channel';
export { fxSendGain } from './channel';
import { METER_PROCESSOR } from './types';

/** Longest pre-delay the DelayNode is built for (s). The model caps it lower. */
const MAX_PRE_DELAY_S = 0.5;
/** Impulse length as a multiple of the decay time: the tail is ~66 dB down where it ends. */
const IR_LENGTH_FACTOR = 1.1;
/** Onset and end fades of the impulse (s): no click at the start or the cut-off. */
const IR_FADE_IN_S = 0.002;
const IR_FADE_OUT_S = 0.02;
/** Time constant of the crossfade between the old and new impulse when Decay changes. */
export const XFADE_TC = 0.03;
/** A faded-out convolver is released this long (context time) after its fade started. */
const XFADE_RELEASE_S = 0.4;
/** Decay edits closer together than this (ms) are coalesced into one new impulse. */
const DECAY_DEBOUNCE_MS = 60;

/**
 * Stereo impulse for a decay time (RT60, s): independent noise per side under an
 * exponential envelope that is 60 dB down at `decayS`, normalised to unit energy
 * per side so the reverb's level does not change with Decay. Deterministic for a
 * given seed. Generated at runtime; nothing is shipped.
 */
export function reverbImpulseData(sampleRate: number, decayS: number, seed = 0x2545f491): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const n = Math.max(2, Math.round(sampleRate * decayS * IR_LENGTH_FACTOR));
  // Amplitude falls 60 dB (factor 1000) over decayS: per-sample ratio r = 1000^(-1 / (sr * decayS)).
  const r = Math.pow(10, -3 / (sampleRate * decayS));
  const fadeIn = Math.max(1, Math.round(sampleRate * IR_FADE_IN_S));
  const fadeOut = Math.max(1, Math.min(n - 1, Math.round(sampleRate * IR_FADE_OUT_S)));
  const out: [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] = [new Float32Array(n), new Float32Array(n)];
  let s = seed >>> 0 || 1;
  for (let c = 0; c < 2; c++) {
    const d = out[c]!;
    let env = 1;
    let energy = 0;
    for (let i = 0; i < n; i++) {
      // xorshift32: cheap, decorrelated between the two sides.
      s ^= s << 13;
      s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5;
      s >>>= 0;
      let v = (s / 4294967296) * 2 - 1;
      v *= env;
      if (i < fadeIn) v *= i / fadeIn;
      const fromEnd = n - 1 - i;
      if (fromEnd < fadeOut) v *= fromEnd / fadeOut;
      d[i] = v;
      energy += v * v;
      env *= r;
    }
    const k = energy > 0 ? 1 / Math.sqrt(energy) : 0;
    for (let i = 0; i < n; i++) d[i] = d[i]! * k;
  }
  return out;
}

export function reverbImpulse(ctx: BaseAudioContext, decayS: number, seed?: number): AudioBuffer {
  const [l, r] = reverbImpulseData(ctx.sampleRate, decayS, seed);
  const buf = new AudioBuffer({ length: l.length, numberOfChannels: 2, sampleRate: ctx.sampleRate });
  buf.copyToChannel(l, 0);
  buf.copyToChannel(r, 1);
  return buf;
}

interface Voice {
  conv: ConvolverNode;
  gain: GainNode;
  /** Context time its fade-out started, or -1 while it is the live voice. */
  fadeFrom: number;
}

export interface FxReturnOptions {
  useWorklets?: boolean;
}

/**
 * The reverb and its return strip. The engine connects every channel's FX send
 * to `input`, `output` to Main LR and `paflSend` to the PAFL bus, and applies the
 * store's FxState (with mute groups folded into returnMute) through apply().
 */
export class FxReturn {
  readonly ctx: BaseAudioContext;
  /** FX bus: channel sends sum here (stereo; mono sends feed both sides). */
  readonly input: GainNode;
  readonly preDelay: DelayNode;
  /** Sum of the convolver voices (two while a Decay change crossfades). */
  readonly wet: GainNode;
  readonly hpf: BiquadFilterNode;
  readonly lpf: BiquadFilterNode;
  readonly mute: GainNode;
  /** Return meter: post-filter, post-mute, pre-fader. */
  readonly meter: AudioNode;
  readonly fader: GainNode;
  /** Post-mute, pre-fader listen feed. Gain 1 while the return's PAFL key is down. */
  readonly paflSend: GainNode;

  get output(): AudioNode {
    return this.fader;
  }

  private voices: Voice[] = [];
  private decayS = 0;
  private state: FxState | null = null;
  private pendingDecay: number | null = null;
  private decayTimer: ReturnType<typeof setTimeout> | null = null;
  private releaseTimer: ReturnType<typeof setTimeout> | null = null;
  private seed = 0x2545f491;

  constructor(ctx: BaseAudioContext, opts: FxReturnOptions = {}) {
    this.ctx = ctx;
    const stereo = { channelCount: 2, channelCountMode: 'explicit' as const, channelInterpretation: 'speakers' as const };
    this.input = new GainNode(ctx, { gain: 1, ...stereo });
    this.preDelay = new DelayNode(ctx, { maxDelayTime: MAX_PRE_DELAY_S, delayTime: 0, ...stereo });
    this.wet = new GainNode(ctx, { gain: 1, ...stereo });
    this.hpf = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 150, Q: BUTTERWORTH_Q_DB });
    this.lpf = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 8000, Q: BUTTERWORTH_Q_DB });
    this.mute = new GainNode(ctx, { gain: 1 });
    this.meter = opts.useWorklets ?? true ? makeWorkletNode(ctx, METER_PROCESSOR, 2) : new GainNode(ctx, stereo);
    this.fader = new GainNode(ctx, { gain: 0 });
    this.paflSend = new GainNode(ctx, { gain: 0 });

    this.input.connect(this.preDelay);
    this.wet.connect(this.hpf).connect(this.lpf).connect(this.mute).connect(this.meter).connect(this.fader);
    this.mute.connect(this.paflSend);
  }

  /** Decay the live impulse was built for (0 before the first apply). */
  get currentDecay(): number {
    return this.decayS;
  }

  /** Number of convolvers connected (1, or 2 to 3 while crossfading). */
  get voiceCount(): number {
    return this.voices.length;
  }

  /**
   * Apply an FxState, ramping only what changed. `returnMute` must already include
   * mute groups. A Decay change builds a new impulse (coalesced while it is being
   * dragged) and crossfades to it. `force` applies everything at once.
   */
  apply(fx: FxState, force = false): void {
    const prev = force ? null : this.state;
    const t = this.ctx.currentTime;
    const rv = fx.reverb;
    if (!prev || prev.reverb.preDelayMs !== rv.preDelayMs) {
      this.preDelay.delayTime.setTargetAtTime(Math.min(MAX_PRE_DELAY_S, Math.max(0, rv.preDelayMs / 1000)), t, RAMP_TC);
    }
    if (!prev || prev.reverb.hpfHz !== rv.hpfHz) this.hpf.frequency.setTargetAtTime(rv.hpfHz, t, RAMP_TC);
    if (!prev || prev.reverb.lpfHz !== rv.lpfHz) this.lpf.frequency.setTargetAtTime(rv.lpfHz, t, RAMP_TC);
    if (!prev || prev.returnMute !== fx.returnMute) this.mute.gain.setTargetAtTime(fx.returnMute ? 0 : 1, t, RAMP_TC);
    if (!prev || prev.returnFader !== fx.returnFader) this.fader.gain.setTargetAtTime(faderPosToGain(fx.returnFader), t, RAMP_TC);
    if (!prev || prev.returnPafl !== fx.returnPafl) this.paflSend.gain.setTargetAtTime(fx.returnPafl ? 1 : 0, t, RAMP_TC);
    if (this.voices.length === 0 || force) this.crossfadeTo(rv.decayS);
    else if (rv.decayS !== this.decayS || this.pendingDecay !== null) this.scheduleDecay(rv.decayS);
    this.state = fx;
  }

  /** Build an impulse for `decayS` now and crossfade to it (click-free). */
  crossfadeTo(decayS: number): void {
    this.pendingDecay = null;
    if (this.decayTimer) clearTimeout(this.decayTimer);
    this.decayTimer = null;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const first = this.voices.length === 0;
    if (!first && decayS === this.decayS) return;
    this.decayS = decayS;
    // A new seed each time so a crossfade between equal impulses never comb-filters.
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    const conv = new ConvolverNode(ctx, { buffer: reverbImpulse(ctx, decayS, this.seed), disableNormalization: true });
    const gain = new GainNode(ctx, { gain: first ? 1 : 0 });
    this.preDelay.connect(conv).connect(gain).connect(this.wet);
    for (const v of this.voices) {
      if (v.fadeFrom >= 0) continue;
      v.fadeFrom = t;
      v.gain.gain.cancelScheduledValues(t);
      v.gain.gain.setTargetAtTime(0, t, XFADE_TC);
    }
    if (!first) gain.gain.setTargetAtTime(1, t, XFADE_TC);
    this.voices.push({ conv, gain, fadeFrom: -1 });
    this.releaseFaded();
  }

  private scheduleDecay(decayS: number): void {
    this.pendingDecay = decayS;
    if (this.decayTimer) return;
    this.decayTimer = setTimeout(() => {
      this.decayTimer = null;
      const d = this.pendingDecay;
      if (d !== null) this.crossfadeTo(d);
    }, DECAY_DEBOUNCE_MS);
  }

  /** Disconnect voices whose fade-out is complete (checked against context time, so offline renders are safe). */
  private releaseFaded(): void {
    const t = this.ctx.currentTime;
    const keep: Voice[] = [];
    for (const v of this.voices) {
      if (v.fadeFrom >= 0 && t - v.fadeFrom >= XFADE_RELEASE_S) {
        v.conv.disconnect();
        v.gain.disconnect();
      } else keep.push(v);
    }
    this.voices = keep;
    if (this.releaseTimer) clearTimeout(this.releaseTimer);
    this.releaseTimer = null;
    if (this.voices.some((v) => v.fadeFrom >= 0) && typeof setTimeout === 'function') {
      this.releaseTimer = setTimeout(() => this.releaseFaded(), XFADE_RELEASE_S * 1000 + 50);
    }
  }

  dispose(): void {
    if (this.decayTimer) clearTimeout(this.decayTimer);
    if (this.releaseTimer) clearTimeout(this.releaseTimer);
    this.decayTimer = null;
    this.releaseTimer = null;
    const nodes: AudioNode[] = [this.input, this.preDelay, this.wet, this.hpf, this.lpf, this.mute, this.meter, this.fader, this.paflSend];
    for (const v of this.voices) nodes.push(v.conv, v.gain);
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
    this.voices = [];
    this.state = null;
  }
}

