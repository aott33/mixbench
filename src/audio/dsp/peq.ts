// Pure PEQ magnitude maths matching BiquadFilterNode (Web Audio spec, RBJ cookbook). Usable in checks and Vitest.
import type { HpfState, PeqBand, PeqState } from '../../state/model';
import { BUTTERWORTH_Q_DB, hpfMagnitudeDb } from './hpf';

export type BiquadShape = 'peaking' | 'lowshelf' | 'highshelf' | 'highpass' | 'lowpass';

/** Same mapping as peqBiquadType in channel.ts (kept here so this module has no AudioNode imports). */
export function peqBandShape(index: number, band: PeqBand): BiquadShape {
  if (band.type === 'shelf') {
    if (index === 0) return 'lowshelf';
    if (index === 3) return 'highshelf';
  }
  if (band.type === 'hpf' && index === 0) return 'highpass';
  if (band.type === 'lpf' && index === 3) return 'lowpass';
  return 'peaking';
}

/**
 * Magnitude in dB of one BiquadFilterNode at `f`. `q` is what the node's Q AudioParam holds:
 * linear for peaking, dB for highpass/lowpass, ignored by the shelves (Web Audio uses S = 1).
 */
export function biquadResponseDb(
  shape: BiquadShape,
  f0: number,
  q: number,
  gainDb: number,
  f: number,
  fs = 48000,
): number {
  const nyq = fs / 2;
  const fc = Math.min(Math.max(f0, 0), nyq);
  const w0 = (2 * Math.PI * fc) / fs;
  const cosW = Math.cos(w0);
  const sinW = Math.sin(w0);
  const A = Math.pow(10, gainDb / 40);
  let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
  switch (shape) {
    case 'peaking': {
      if (!(q > 0)) return 20 * Math.log10(A * A); // Q 0: flat gain per spec
      const alpha = sinW / (2 * q);
      b0 = 1 + alpha * A;
      b1 = -2 * cosW;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cosW;
      a2 = 1 - alpha / A;
      break;
    }
    case 'lowshelf':
    case 'highshelf': {
      const alpha = sinW / Math.SQRT2; // S = 1
      const k = 2 * Math.sqrt(A) * alpha;
      if (shape === 'lowshelf') {
        b0 = A * (A + 1 - (A - 1) * cosW + k);
        b1 = 2 * A * (A - 1 - (A + 1) * cosW);
        b2 = A * (A + 1 - (A - 1) * cosW - k);
        a0 = A + 1 + (A - 1) * cosW + k;
        a1 = -2 * (A - 1 + (A + 1) * cosW);
        a2 = A + 1 + (A - 1) * cosW - k;
      } else {
        b0 = A * (A + 1 + (A - 1) * cosW + k);
        b1 = -2 * A * (A - 1 + (A + 1) * cosW);
        b2 = A * (A + 1 + (A - 1) * cosW - k);
        a0 = A + 1 - (A - 1) * cosW + k;
        a1 = 2 * (A - 1 - (A + 1) * cosW);
        a2 = A + 1 - (A - 1) * cosW - k;
      }
      break;
    }
    case 'highpass':
    case 'lowpass': {
      const alpha = sinW / (2 * Math.pow(10, q / 20));
      if (shape === 'highpass') {
        b0 = (1 + cosW) / 2;
        b1 = -(1 + cosW);
        b2 = (1 + cosW) / 2;
      } else {
        b0 = (1 - cosW) / 2;
        b1 = 1 - cosW;
        b2 = (1 - cosW) / 2;
      }
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    }
  }
  const w = (2 * Math.PI * f) / fs;
  const c1 = Math.cos(w);
  const s1 = Math.sin(w);
  const c2 = Math.cos(2 * w);
  const s2 = Math.sin(2 * w);
  const nr = b0 + b1 * c1 + b2 * c2;
  const ni = -(b1 * s1 + b2 * s2);
  const dr = a0 + a1 * c1 + a2 * c2;
  const di = -(a1 * s1 + a2 * s2);
  const m2 = (nr * nr + ni * ni) / Math.max(1e-30, dr * dr + di * di);
  return 10 * Math.log10(Math.max(m2, 1e-24));
}

/** One PEQ band's response in dB at `f` (ignores peq.on). */
export function peqBandResponseDb(index: number, band: PeqBand, f: number, fs = 48000): number {
  const shape = peqBandShape(index, band);
  const q = shape === 'highpass' || shape === 'lowpass' ? BUTTERWORTH_Q_DB : band.q;
  return biquadResponseDb(shape, band.freq, q, band.gainDb, f, fs);
}

/** Whole PEQ response in dB at `freqHz`: sum of the 4 bands, 0 dB when the PEQ is off (as getEqResponse). */
export function peqResponseDb(peq: PeqState, freqHz: number, sampleRate = 48000): number {
  if (!peq.on) return 0;
  let db = 0;
  for (let i = 0; i < 4; i++) db += peqBandResponseDb(i, peq.bands[i]!, freqHz, sampleRate);
  return db;
}

/** Channel HPF block response in dB at `freqHz` (0 dB when off). */
export function hpfResponseDb(hpf: HpfState, freqHz: number, sampleRate = 48000): number {
  return hpf.on ? hpfMagnitudeDb(freqHz, hpf.freq, hpf.slope, sampleRate) : 0;
}
