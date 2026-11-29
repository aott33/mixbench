import { describe, expect, it } from 'vitest';
import {
  TARGET_PEAK_DB,
  click,
  logSweep,
  peakOf,
  pinkNoise,
  sine,
  trimGainForPeak,
} from '../../src/audio/testsignals';
import { dbToGain, gainToDb } from '../../src/audio/dsp/math';

const SR = 48000;

function allFinite(a: Float32Array): boolean {
  for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i]!)) return false;
  return true;
}

/** Naive DFT magnitude (dB) at one frequency. Slow but fine for test sizes. */
function magDbAt(x: Float32Array, freq: number, sr: number): number {
  let re = 0;
  let im = 0;
  const w = (2 * Math.PI * freq) / sr;
  for (let n = 0; n < x.length; n++) {
    const v = x[n]!;
    re += v * Math.cos(w * n);
    im -= v * Math.sin(w * n);
  }
  return 20 * Math.log10(Math.hypot(re, im) / x.length + 1e-30);
}

/** Average power (dB) over a band by summing DFT bins between f0 and f1. */
function bandPowerDb(x: Float32Array, f0: number, f1: number, sr: number): number {
  const n = x.length;
  let sum = 0;
  let count = 0;
  const k0 = Math.ceil((f0 * n) / sr);
  const k1 = Math.floor((f1 * n) / sr);
  for (let k = k0; k <= k1; k++) {
    const db = magDbAt(x, (k * sr) / n, sr);
    sum += Math.pow(10, db / 10);
    count++;
  }
  return 10 * Math.log10(sum / Math.max(1, count));
}

describe('pinkNoise', () => {
  const n = 8192;
  const pink = pinkNoise(n);

  it('is finite and peak-normalised to 1.0', () => {
    expect(pink.length).toBe(n);
    expect(allFinite(pink)).toBe(true);
    expect(peakOf(pink)).toBeCloseTo(1, 5);
  });

  it('is deterministic for a given seed', () => {
    expect(Array.from(pinkNoise(256, 7))).toEqual(Array.from(pinkNoise(256, 7)));
    expect(Array.from(pinkNoise(256, 7))).not.toEqual(Array.from(pinkNoise(256, 8)));
  });

  it('falls roughly 3 dB per octave (per-bin power)', () => {
    // Compare power per bin in octave bands two octaves apart: 1/f noise drops ~6 dB.
    const lo = bandPowerDb(pink, 250, 500, SR);
    const hi = bandPowerDb(pink, 1000, 2000, SR);
    const slopePerOct = (hi - lo) / 2;
    expect(slopePerOct).toBeLessThan(-1.5);
    expect(slopePerOct).toBeGreaterThan(-4.5);
  });
});

describe('sine', () => {
  it('has unity peak, integer cycles and the right frequency', () => {
    const s = sine(SR, 1000, 1);
    expect(s.length).toBe(SR);
    expect(peakOf(s)).toBeCloseTo(1, 3);
    expect(allFinite(s)).toBe(true);
    // Loop seam: first and last samples are continuous (sin(0) ~ 0, last sample ~ -small).
    expect(Math.abs(s[0]!)).toBeLessThan(1e-6);
    expect(Math.abs(s[s.length - 1]! - Math.sin(-(2 * Math.PI) / 48))).toBeLessThan(1e-4);
    // Spectral peak at 1 kHz, nothing at 2 kHz.
    expect(magDbAt(s, 1000, SR)).toBeCloseTo(20 * Math.log10(0.5), 1);
    expect(magDbAt(s, 2000, SR)).toBeLessThan(-80);
  });
});

describe('logSweep', () => {
  const s = logSweep(SR, 0.5, 20, 20000);

  it('has the requested length, unity peak and fades at both ends', () => {
    expect(s.length).toBe(SR / 2);
    expect(peakOf(s)).toBeCloseTo(1, 5);
    expect(allFinite(s)).toBe(true);
    expect(Math.abs(s[0]!)).toBeLessThan(1e-6);
    expect(Math.abs(s[s.length - 1]!)).toBeLessThan(1e-3);
  });

  it('starts low and ends high in frequency', () => {
    // Count zero crossings in the first and last 10% of the sweep.
    const zc = (a: Float32Array, from: number, to: number) => {
      let c = 0;
      for (let i = from + 1; i < to; i++) if (a[i - 1]! < 0 !== a[i]! < 0) c++;
      return c;
    };
    const tenth = Math.floor(s.length / 10);
    const first = zc(s, 0, tenth);
    const last = zc(s, s.length - tenth, s.length);
    expect(last).toBeGreaterThan(first * 20);
  });
});

describe('trim', () => {
  it('brings a signal to the target peak', () => {
    const peak = dbToGain(-3);
    const trimmed = peak * trimGainForPeak(peak);
    expect(gainToDb(trimmed)).toBeCloseTo(TARGET_PEAK_DB, 6);
    expect(trimGainForPeak(0)).toBe(1);
    expect(trimGainForPeak(NaN)).toBe(1);
  });

  it('click is a single unit impulse', () => {
    const c = click(SR, 0.01);
    expect(c.length).toBe(480);
    expect(c[0]).toBe(1);
    expect(peakOf(c.subarray(1))).toBe(0);
  });
});
