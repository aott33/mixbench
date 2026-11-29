// Channel HPF: 12 / 18 / 24 dB/oct Butterworth designs shared by the engine
// (which builds them from BiquadFilterNodes plus a first-order stage in the gate
// worklet), the response graphs and the tests. Pure, DOM-free.
import type { HpfSlope } from '../../state/model';

/** Section Qs of each Butterworth design, all at the same cutoff. */
export interface HpfDesign {
  /** Second-order sections, linear Q. */
  biquadQ: readonly number[];
  /** Whether a first-order section (6 dB/oct) is part of the design. */
  firstOrder: boolean;
}

/** 4th-order Butterworth pole Qs: 1/(2 cos(pi/8)), 1/(2 cos(3pi/8)). */
export const BW4_Q1 = 0.5411961;
export const BW4_Q2 = 1.3065630;

const DESIGNS: Record<HpfSlope, HpfDesign> = {
  12: { biquadQ: [Math.SQRT1_2], firstOrder: false },
  18: { biquadQ: [1.0], firstOrder: true },
  24: { biquadQ: [BW4_Q1, BW4_Q2], firstOrder: false },
};

export function hpfDesign(slope: HpfSlope): HpfDesign {
  return DESIGNS[slope];
}

/**
 * BiquadFilterNode interprets Q in dB for 'lowpass' and 'highpass'
 * (alpha = sin(w0) / (2 * 10^(Q/20))), so a linear Q must be converted.
 */
export function qToWebAudioDb(qLinear: number): number {
  return 20 * Math.log10(qLinear);
}

/** Butterworth second-order Q for Web Audio highpass/lowpass nodes (-3.01 dB). */
export const BUTTERWORTH_Q_DB = qToWebAudioDb(Math.SQRT1_2);

/** |H|^2 of an RBJ second-order highpass at f, cutoff fc, linear Q, sample rate fs. */
export function biquadHighpassMag2(f: number, fc: number, q: number, fs: number): number {
  const w0 = (2 * Math.PI * fc) / fs;
  const cosW = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const b0 = (1 + cosW) / 2;
  const b1 = -(1 + cosW);
  const b2 = (1 + cosW) / 2;
  const a0 = 1 + alpha;
  const a1 = -2 * cosW;
  const a2 = 1 - alpha;
  return mag2(b0, b1, b2, a0, a1, a2, (2 * Math.PI * f) / fs);
}

/** |H|^2 of a bilinear first-order highpass at f, cutoff fc, sample rate fs. */
export function firstOrderHighpassMag2(f: number, fc: number, fs: number): number {
  const k = Math.tan((Math.PI * fc) / fs);
  // H(z) = (1 - z^-1) / ((1 + k) + (k - 1) z^-1)
  return mag2(1, -1, 0, 1 + k, k - 1, 0, (2 * Math.PI * f) / fs);
}

function mag2(b0: number, b1: number, b2: number, a0: number, a1: number, a2: number, w: number): number {
  const c1 = Math.cos(w);
  const s1 = Math.sin(w);
  const c2 = Math.cos(2 * w);
  const s2 = Math.sin(2 * w);
  const nr = b0 + b1 * c1 + b2 * c2;
  const ni = -(b1 * s1 + b2 * s2);
  const dr = a0 + a1 * c1 + a2 * c2;
  const di = -(a1 * s1 + a2 * s2);
  return (nr * nr + ni * ni) / Math.max(1e-30, dr * dr + di * di);
}

/** Magnitude response in dB of the whole HPF block for a slope, at frequency f. */
export function hpfMagnitudeDb(f: number, fc: number, slope: HpfSlope, fs = 48000): number {
  const d = DESIGNS[slope];
  let m2 = 1;
  for (const q of d.biquadQ) m2 *= biquadHighpassMag2(f, fc, q, fs);
  if (d.firstOrder) m2 *= firstOrderHighpassMag2(f, fc, fs);
  return 10 * Math.log10(Math.max(m2, 1e-24));
}

/** Fill `outDb` with the HPF response at `freqs` (0 dB everywhere when off). */
export function hpfResponse(
  on: boolean,
  fc: number,
  slope: HpfSlope,
  freqs: Float32Array,
  outDb: Float32Array,
  fs = 48000,
): void {
  const n = Math.min(freqs.length, outDb.length);
  if (!on) {
    outDb.fill(0, 0, n);
    return;
  }
  for (let i = 0; i < n; i++) outDb[i] = hpfMagnitudeDb(freqs[i] ?? 1000, fc, slope, fs);
}

/** Below this cutoff a first-order stage is treated as off. */
export const ONE_POLE_FLOOR_HZ = 5;
/** Time constant for cutoff glides, matching the engine's RAMP_TC (10 ms). */
const GLIDE_TC_S = 0.01;

/**
 * First-order (6 dB/oct) highpass with a click-free cutoff glide. Used inside the
 * gate worklet to complete the 18 dB/oct design. Allocation-free.
 * The cutoff glides toward its target once per block (`beginBlock`), with the
 * same ~10 ms time constant the engine uses for AudioParam ramps.
 */
export class OnePoleHpf {
  private readonly fs: number;
  private readonly x1: Float64Array;
  private readonly y1: Float64Array;
  private target = ONE_POLE_FLOOR_HZ;
  private current = ONE_POLE_FLOOR_HZ;
  private b = 1; // 1 / (1 + k)
  private a1 = 0; // (k - 1) / (1 + k)
  private active = false;

  constructor(fs: number, channels: number) {
    this.fs = fs;
    this.x1 = new Float64Array(channels);
    this.y1 = new Float64Array(channels);
  }

  /** Set the cutoff; <= floor means off. Takes effect over the next few blocks. */
  setCutoff(hz: number): void {
    this.target = hz > ONE_POLE_FLOOR_HZ ? Math.min(hz, this.fs * 0.45) : ONE_POLE_FLOOR_HZ;
  }

  get isActive(): boolean {
    return this.active;
  }

  /** Advance the glide for a block of `n` frames and refresh the coefficients. */
  beginBlock(n: number): void {
    if (this.current !== this.target) {
      const coeff = Math.exp(-n / (GLIDE_TC_S * this.fs));
      this.current = this.target + (this.current - this.target) * coeff;
      if (Math.abs(this.current - this.target) < 0.05) this.current = this.target;
    }
    if (this.current <= ONE_POLE_FLOOR_HZ) {
      if (this.active) {
        this.active = false;
        this.x1.fill(0);
        this.y1.fill(0);
      }
      return;
    }
    this.active = true;
    const k = Math.tan((Math.PI * this.current) / this.fs);
    this.b = 1 / (1 + k);
    this.a1 = (k - 1) / (1 + k);
  }

  /** Process one sample of channel `c`. Call beginBlock first. */
  tick(c: number, x: number): number {
    if (!this.active) return x;
    const y = this.b * (x - this.x1[c]!) - this.a1 * this.y1[c]!;
    this.x1[c] = x;
    this.y1[c] = y;
    return y;
  }

  reset(): void {
    this.x1.fill(0);
    this.y1.fill(0);
  }
}
