// Noise gate kernel. Pure, DOM-free, allocation-free in process().
import type { GateState } from '../../state/model';
import { Biquad } from './biquad';
import { OnePoleHpf } from './hpf';
import { MIN_DB, onePoleCoeff } from './math';

/**
 * Gate parameters. `thresholdDb` is in dBFS here (the engine converts from
 * console units). `hpf1Hz` is the channel HPF's first-order section (18 dB/oct
 * design), which lives in this worklet because Web Audio has no first-order
 * biquad; <= 0 means off. It filters the audio path before the detector.
 */
export type GateParams = GateState & { scHpfHz: number; scLpfHz: number; hpf1Hz: number };

const LN10_OVER_20 = Math.LN10 / 20;
/** Peak detector decay time constant (level follower feeding the threshold logic). */
const PEAK_DECAY_MS = 10;
/** Hysteresis: the gate closes this many dB below the open threshold. */
const HYSTERESIS_DB = 3;
/** When bypassed and the smoothed gain is this close to 0 dB we switch to bit-exact passthrough. */
const PASSTHROUGH_EPS_DB = 0.01;
const BYPASS_RAMP_MS = 10;
/** Side-chain LPF at or above this frequency counts as "off". */
const LPF_OFF_HZ = 20000;

export type GateStage = 'closed' | 'attack' | 'open' | 'hold' | 'release';

export const DEFAULT_GATE_PARAMS: GateParams = {
  on: false,
  thresholdDb: -50,
  depthDb: 40,
  attackMs: 0.5,
  holdMs: 100,
  releaseMs: 150,
  scHpfOn: false,
  scHpfFreq: 120,
  scLpfOn: false,
  scLpfFreq: 8000,
  scHpfHz: 0,
  scLpfHz: LPF_OFF_HZ,
  hpf1Hz: 0,
};

export class GateKernel {
  readonly channels: number;
  private readonly scHpf: Biquad[];
  private readonly scLpf: Biquad[];
  /** Channel HPF first-order stage (audio path, pre-detector). */
  private readonly hpf1: OnePoleHpf;

  private on = false;
  private openThresholdDb = -50;
  private closeThresholdDb = -53;
  private depthDb = 40;
  private attackCoeff: number;
  private releaseCoeff: number;
  private holdSamples = 0;

  private readonly peakDecay: number;
  /** Fixed ramp used when the gate is switched off so bypassing never clicks. */
  private readonly bypassCoeff: number;

  private env = 0;
  private stage: GateStage = 'closed';
  private holdCounter = 0;
  private gainDb = 0; // smoothed, 0 (open) .. -depth (closed)
  private detectorDbBlock = MIN_DB;

  constructor(
    readonly sampleRate: number,
    channels: 1 | 2 = 2,
  ) {
    this.channels = channels;
    this.scHpf = [];
    this.scLpf = [];
    for (let c = 0; c < channels; c++) {
      this.scHpf.push(new Biquad(sampleRate));
      this.scLpf.push(new Biquad(sampleRate));
    }
    this.hpf1 = new OnePoleHpf(sampleRate, channels);
    this.peakDecay = onePoleCoeff(PEAK_DECAY_MS, sampleRate);
    this.bypassCoeff = onePoleCoeff(BYPASS_RAMP_MS, sampleRate);
    this.attackCoeff = onePoleCoeff(DEFAULT_GATE_PARAMS.attackMs, sampleRate);
    this.releaseCoeff = onePoleCoeff(DEFAULT_GATE_PARAMS.releaseMs, sampleRate);
    this.setParams(DEFAULT_GATE_PARAMS);
  }

  setParams(p: GateParams): void {
    const wasOn = this.on;
    this.on = p.on;
    this.openThresholdDb = p.thresholdDb;
    this.closeThresholdDb = p.thresholdDb - HYSTERESIS_DB;
    this.depthDb = Math.max(0, p.depthDb);
    this.attackCoeff = onePoleCoeff(p.attackMs, this.sampleRate);
    this.releaseCoeff = onePoleCoeff(p.releaseMs, this.sampleRate);
    this.holdSamples = Math.round((Math.max(0, p.holdMs) / 1000) * this.sampleRate);
    this.hpf1.setCutoff(p.hpf1Hz);
    for (let c = 0; c < this.channels; c++) {
      const h = this.scHpf[c]!;
      const l = this.scLpf[c]!;
      if (p.scHpfHz > 20) {
        if (h.isBypassed) h.reset();
        h.set('highpass', p.scHpfHz);
      } else h.setBypass();
      if (p.scLpfHz > 0 && p.scLpfHz < LPF_OFF_HZ) {
        if (l.isBypassed) l.reset();
        l.set('lowpass', p.scLpfHz);
      } else l.setBypass();
    }
    if (!wasOn && this.on) {
      // Start from the state the detector currently implies so switching on does not thump.
      this.stage = this.gainDb > -PASSTHROUGH_EPS_DB ? 'open' : 'closed';
    }
  }

  /** True when the gate is open or opening (or in hold). Drives the gate LED. */
  get open(): boolean {
    return !this.on || this.stage === 'open' || this.stage === 'attack' || this.stage === 'hold';
  }

  get currentStage(): GateStage {
    return this.stage;
  }

  /** Current smoothed gain in dB: 0 when fully open, -depth when fully closed. */
  get grDb(): number {
    return this.gainDb;
  }

  /** Max detector level (dBFS, post side-chain filters) seen in the last processed block. */
  get detectorDb(): number {
    return this.detectorDbBlock;
  }

  /** True while the first-order HPF stage is filtering (false once glided to off). */
  get hpf1Active(): boolean {
    return this.hpf1.isActive;
  }

  process(inputs: Float32Array[], outputs: Float32Array[], n: number): void {
    const nch = Math.min(this.channels, inputs.length, outputs.length);
    if (nch === 0) return;

    const hpf1 = this.hpf1;
    hpf1.beginBlock(n);
    const on = this.on;
    const peakDecay = this.peakDecay;
    const openT = this.openThresholdDb;
    const closeT = this.closeThresholdDb;
    const depth = -this.depthDb;
    const atk = this.attackCoeff;
    const rel = this.releaseCoeff;
    const holdSamples = this.holdSamples;
    const bypassCoeff = this.bypassCoeff;

    let env = this.env;
    let g = this.gainDb;
    let stage = this.stage;
    let hold = this.holdCounter;
    let blockMaxDb = MIN_DB;

    // Bypassed and settled: bit-exact passthrough, detector kept alive.
    if (!on && g > -PASSTHROUGH_EPS_DB) {
      g = 0;
      let blockMax = 0;
      for (let i = 0; i < n; i++) {
        let det = 0;
        for (let c = 0; c < nch; c++) {
          const x = hpf1.tick(c, inputs[c]![i]!);
          const s = this.scLpf[c]!.tick(this.scHpf[c]!.tick(x));
          const a = s < 0 ? -s : s;
          if (a > det) det = a;
          outputs[c]![i] = x;
        }
        env = det > env ? det : env * peakDecay;
        if (env > blockMax) blockMax = env;
      }
      this.env = env;
      this.gainDb = 0;
      this.stage = 'open';
      this.holdCounter = 0;
      this.detectorDbBlock = blockMax > 0 ? Math.max(MIN_DB, 20 * Math.log10(blockMax)) : MIN_DB;
      return;
    }

    for (let i = 0; i < n; i++) {
      let det = 0;
      for (let c = 0; c < nch; c++) {
        // In place: the filtered sample feeds both the detector and the output below.
        const x = hpf1.tick(c, inputs[c]![i]!);
        outputs[c]![i] = x;
        const s = this.scLpf[c]!.tick(this.scHpf[c]!.tick(x));
        const a = s < 0 ? -s : s;
        if (a > det) det = a;
      }
      env = det > env ? det : env * peakDecay;
      let levelDb = env > 0 ? 20 * Math.log10(env) : MIN_DB;
      if (levelDb < MIN_DB) levelDb = MIN_DB;
      if (levelDb > blockMaxDb) blockMaxDb = levelDb;

      // State machine.
      if (!on) {
        stage = 'attack'; // bypass: ramp back to unity, then the passthrough branch takes over
      } else if (levelDb > openT) {
        stage = g > -PASSTHROUGH_EPS_DB ? 'open' : 'attack';
      } else if (stage === 'open' || stage === 'attack') {
        if (levelDb < closeT) {
          stage = 'hold';
          hold = holdSamples;
        }
      } else if (stage === 'hold') {
        if (hold > 0) hold--;
        else stage = 'release';
      } else if (stage === 'release') {
        if (g <= depth + PASSTHROUGH_EPS_DB) stage = 'closed';
      }

      // Gain ballistics (dB domain).
      if (stage === 'open' || stage === 'attack' || stage === 'hold') {
        g = (on ? atk : bypassCoeff) * g; // toward 0 dB
        if (g > -1e-6) g = 0;
      } else {
        g = depth + rel * (g - depth); // toward -depth
      }

      const lin = Math.exp(g * LN10_OVER_20);
      for (let c = 0; c < nch; c++) outputs[c]![i] = outputs[c]![i]! * lin;
    }

    this.env = env;
    this.gainDb = g;
    this.stage = stage;
    this.holdCounter = hold;
    this.detectorDbBlock = blockMaxDb;
  }

  reset(): void {
    this.env = 0;
    this.gainDb = 0;
    this.stage = this.on ? 'closed' : 'open';
    if (this.on) this.gainDb = -this.depthDb;
    this.holdCounter = 0;
    this.detectorDbBlock = MIN_DB;
    for (const f of this.scHpf) f.reset();
    for (const f of this.scLpf) f.reset();
    this.hpf1.reset();
  }
}
