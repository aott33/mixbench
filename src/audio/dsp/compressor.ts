// Compressor kernel. Pure, DOM-free, allocation-free in process().
import type { CompState } from '../../state/model';
import { Biquad } from './biquad';
import { MIN_DB, gainComputer, onePoleCoeff } from './math';

export type CompParams = CompState & { scHpfHz: number };

const LN10_OVER_20 = Math.LN10 / 20;
const SOFT_KNEE_DB = 6;
/** Peak detector decay time constant. Short enough to track the envelope, long enough not to ripple at 1 kHz. */
const PEAK_DECAY_MS = 10;
/** RMS detector window (one-pole on x^2). */
const RMS_WINDOW_MS = 10;
/** Smoothing for makeup gain and on/off changes to avoid zipper noise. */
const PARAM_SMOOTH_MS = 10;
/** When bypassed and smoothed gains are this close to unity we switch to bit-exact passthrough. */
const PASSTHROUGH_EPS_DB = 0.01;

export const DEFAULT_COMP_PARAMS: CompParams = {
  on: false,
  thresholdDb: -10,
  ratio: 3,
  attackMs: 10,
  releaseMs: 200,
  makeupDb: 0,
  knee: 'soft',
  detector: 'peak',
  scHpfOn: false,
  scHpfFreq: 100,
  mix: 100,
  scHpfHz: 0,
};

/**
 * Linear output gain of the parallel path: (1 - m) * dry + m * wet, where the
 * wet path carries the gain reduction and the make-up gain. Make-up applies to
 * the wet path only, so Mix 0 % is exactly the dry input and the make-up still
 * balances the compressed signal against the dry one as it is blended in.
 * `mix` is 0..1.
 */
export function parallelGain(grDb: number, makeupDb: number, mix: number): number {
  return 1 - mix + mix * Math.exp((grDb + makeupDb) * LN10_OVER_20);
}

/** Static output level (dB) of the blended path for input x (dB): for the transfer curve. */
export function parallelTransferDb(xDb: number, yWetDb: number, makeupDb: number, mix: number): number {
  return xDb + 20 * Math.log10(Math.max(1e-12, parallelGain(yWetDb - xDb, makeupDb, mix)));
}

export class CompressorKernel {
  readonly channels: number;
  private readonly sc: Biquad[];

  // Params (mirrored into cheap scalars).
  private on = false;
  private thresholdDb = -10;
  private ratio = 3;
  private kneeDb = SOFT_KNEE_DB;
  private rms = false;
  private attackCoeff: number;
  private releaseCoeff: number;
  private makeupTargetDb = 0;
  private mixTarget = 1; // wet share 0..1

  // Coefficients fixed at construction.
  private readonly peakDecay: number;
  private readonly rmsCoeff: number;
  private readonly paramCoeff: number;

  // State.
  private env = 0; // peak envelope (linear) or mean-square (linear)
  private grSmoothedDb = 0; // <= 0
  private makeupDb = 0; // smoothed
  private mixSmoothed = 1; // smoothed wet share 0..1
  private detectorDbBlock = MIN_DB; // max detector level seen in the last processed block

  constructor(
    readonly sampleRate: number,
    channels: 1 | 2 = 2,
  ) {
    this.channels = channels;
    this.sc = [];
    for (let c = 0; c < channels; c++) this.sc.push(new Biquad(sampleRate));
    this.peakDecay = onePoleCoeff(PEAK_DECAY_MS, sampleRate);
    this.rmsCoeff = onePoleCoeff(RMS_WINDOW_MS, sampleRate);
    this.paramCoeff = onePoleCoeff(PARAM_SMOOTH_MS, sampleRate);
    this.attackCoeff = onePoleCoeff(DEFAULT_COMP_PARAMS.attackMs, sampleRate);
    this.releaseCoeff = onePoleCoeff(DEFAULT_COMP_PARAMS.releaseMs, sampleRate);
    this.setParams(DEFAULT_COMP_PARAMS);
  }

  setParams(p: CompParams): void {
    this.on = p.on;
    this.thresholdDb = p.thresholdDb;
    this.ratio = p.ratio;
    this.kneeDb = p.knee === 'soft' ? SOFT_KNEE_DB : 0;
    const wasRms = this.rms;
    this.rms = p.detector === 'rms';
    if (wasRms !== this.rms) this.env = this.rms ? this.env * this.env : Math.sqrt(this.env);
    this.attackCoeff = onePoleCoeff(p.attackMs, this.sampleRate);
    this.releaseCoeff = onePoleCoeff(p.releaseMs, this.sampleRate);
    this.makeupTargetDb = p.on ? p.makeupDb : 0;
    const m = Number.isFinite(p.mix) ? p.mix / 100 : 1;
    this.mixTarget = m < 0 ? 0 : m > 1 ? 1 : m;
    const hpfOn = p.scHpfHz > 20;
    for (const f of this.sc) {
      if (hpfOn) {
        if (f.isBypassed) f.reset();
        f.set('highpass', p.scHpfHz);
      } else {
        f.setBypass();
      }
    }
  }

  /** Current smoothed gain reduction in dB (<= 0). */
  get grDb(): number {
    return this.grSmoothedDb;
  }

  /** Max detector level (dBFS, post side-chain filter) seen in the last processed block. */
  get detectorDb(): number {
    return this.detectorDbBlock;
  }

  /** Static transfer: output level for input level x (dB), using the current params. For UI curves. */
  transfer(xDb: number): number {
    return gainComputer(xDb, this.thresholdDb, this.ratio, this.kneeDb);
  }

  /**
   * Process `n` frames. `inputs`/`outputs` hold 1 or 2 channels (uses min of both and `channels`).
   * In-place (inputs === outputs) is fine.
   */
  process(inputs: Float32Array[], outputs: Float32Array[], n: number): void {
    const nch = Math.min(this.channels, inputs.length, outputs.length);
    if (nch === 0) return;

    const rms = this.rms;
    const T = this.thresholdDb;
    const R = this.ratio;
    const W = this.kneeDb;
    const atk = this.attackCoeff;
    const rel = this.releaseCoeff;
    const pc = this.paramCoeff;
    const makeupTarget = this.makeupTargetDb;

    // Bypassed and fully settled: bit-exact passthrough.
    if (!this.on && Math.abs(this.grSmoothedDb) < PASSTHROUGH_EPS_DB && Math.abs(this.makeupDb) < PASSTHROUGH_EPS_DB) {
      this.grSmoothedDb = 0;
      this.makeupDb = 0;
      // Dry and wet are identical here, so the mix can settle at once.
      this.mixSmoothed = this.mixTarget;
      // Keep the detector running while bypassed so the meter stays live and re-enabling does not jump.
      let env = this.env;
      let blockMax = 0;
      const peakDecay = this.peakDecay;
      const rmsCoeff = this.rmsCoeff;
      for (let i = 0; i < n; i++) {
        let det = 0;
        for (let c = 0; c < nch; c++) {
          const x = inputs[c]![i]!;
          const s = this.sc[c]!.tick(x);
          const v = rms ? s * s : s < 0 ? -s : s;
          if (v > det) det = v;
          outputs[c]![i] = x;
        }
        if (rms) env = det + rmsCoeff * (env - det);
        else env = det > env ? det : env * peakDecay;
        if (env > blockMax) blockMax = env;
      }
      this.env = env;
      this.detectorDbBlock = blockMax > 0 ? Math.max(MIN_DB, (rms ? 10 : 20) * Math.log10(blockMax)) : MIN_DB;
      return;
    }

    let env = this.env;
    let g = this.grSmoothedDb;
    let mk = this.makeupDb;
    let mx = this.mixSmoothed;
    const mixTarget = this.mixTarget;
    let blockMaxDb = MIN_DB;
    const peakDecay = this.peakDecay;
    const rmsCoeff = this.rmsCoeff;
    const on = this.on;

    for (let i = 0; i < n; i++) {
      // Side-chain detector: filtered, stereo-linked by max.
      let det = 0;
      for (let c = 0; c < nch; c++) {
        const s = this.sc[c]!.tick(inputs[c]![i]!);
        const v = rms ? s * s : s < 0 ? -s : s;
        if (v > det) det = v;
      }
      let levelDb: number;
      if (rms) {
        env = det + rmsCoeff * (env - det);
        levelDb = env > 0 ? 10 * Math.log10(env) : MIN_DB;
      } else {
        env = det > env ? det : env * peakDecay;
        levelDb = env > 0 ? 20 * Math.log10(env) : MIN_DB;
      }
      if (levelDb < MIN_DB) levelDb = MIN_DB;
      if (levelDb > blockMaxDb) blockMaxDb = levelDb;

      // Gain computer + dB-domain ballistics.
      const target = on ? gainComputer(levelDb, T, R, W) - levelDb : 0;
      g = target + (target < g ? atk : rel) * (g - target);
      mk = makeupTarget + pc * (mk - makeupTarget);
      mx = mixTarget + pc * (mx - mixTarget);

      // Parallel path, sample-aligned (the detector has no look-ahead): see parallelGain().
      const lin = 1 - mx + mx * Math.exp((g + mk) * LN10_OVER_20);
      for (let c = 0; c < nch; c++) outputs[c]![i] = inputs[c]![i]! * lin;
    }

    this.env = env;
    this.grSmoothedDb = g;
    this.makeupDb = mk;
    this.mixSmoothed = mx;
    this.detectorDbBlock = blockMaxDb;
  }

  reset(): void {
    this.env = 0;
    this.grSmoothedDb = 0;
    this.makeupDb = this.makeupTargetDb;
    this.mixSmoothed = this.mixTarget;
    this.detectorDbBlock = MIN_DB;
    for (const f of this.sc) f.reset();
  }
}
