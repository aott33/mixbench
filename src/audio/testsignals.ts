// Test signal generators. Pure functions returning Float32Array so they can be
// unit tested in Node. All generators are normalised to a peak of 1.0; the
// channel trim then scales them (like stems) so they sit at TARGET_PEAK_DB
// before the preamp.
import { dbToGain } from './dsp/math';

/** Level every source is trimmed to before the preamp (see SPEC "Preamp"). */
export const TARGET_PEAK_DB = -30;

/** Peak absolute sample value of a buffer (0 for silence). */
export function peakOf(data: Float32Array): number {
  let p = 0;
  for (let i = 0; i < data.length; i++) {
    const a = Math.abs(data[i]!);
    if (a > p) p = a;
  }
  return p;
}

/** Linear trim gain that puts a signal with the given peak at TARGET_PEAK_DB. */
export function trimGainForPeak(peak: number): number {
  if (!(peak > 0) || !Number.isFinite(peak)) return 1;
  return dbToGain(TARGET_PEAK_DB) / peak;
}

/** Scale in place so the peak is exactly 1.0 (no-op for silence). */
export function normalise<T extends Float32Array>(data: T): T {
  const p = peakOf(data);
  if (p > 0 && p !== 1) {
    const s = 1 / p;
    for (let i = 0; i < data.length; i++) data[i] = data[i]! * s;
  }
  return data;
}

/** Deterministic PRNG (mulberry32) so tests are repeatable. Returns [-1, 1). */
function makeRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

/**
 * Pink (1/f) noise via Paul Kellet's refined filter. Roughly -3 dB/oct from
 * 20 Hz to 20 kHz at 44.1-48 kHz sample rates. Peak normalised to 1.0.
 * The first part of the buffer is discarded so the filter has settled.
 */
export function pinkNoise(length: number, seed = 0x5eed): Float32Array<ArrayBuffer> {
  const out = new Float32Array(length);
  const rnd = makeRandom(seed);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  const warm = 4096;
  for (let i = -warm; i < length; i++) {
    const w = rnd();
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    const p = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
    b6 = w * 0.115926;
    if (i >= 0) out[i] = p * 0.11;
  }
  return normalise(out);
}

/** Sine with an integer number of cycles so it loops without a click. Peak 1.0. */
export function sine(sampleRate: number, freqHz: number, seconds: number): Float32Array<ArrayBuffer> {
  const cycles = Math.max(1, Math.round(freqHz * seconds));
  const length = Math.max(1, Math.round((cycles * sampleRate) / freqHz));
  const out = new Float32Array(length);
  const w = (2 * Math.PI * cycles) / length;
  for (let i = 0; i < length; i++) out[i] = Math.sin(w * i);
  return out;
}

/**
 * Exponential (log) sine sweep from f0 to f1 over `seconds`, with short
 * raised-cosine fades at both ends so it loops cleanly. Peak 1.0.
 */
export function logSweep(
  sampleRate: number,
  seconds: number,
  f0 = 20,
  f1 = 20000,
  fadeMs = 20,
): Float32Array<ArrayBuffer> {
  const length = Math.max(2, Math.round(sampleRate * seconds));
  const out = new Float32Array(length);
  const T = length / sampleRate;
  const k = Math.log(f1 / f0);
  const fade = Math.min(Math.floor((fadeMs / 1000) * sampleRate), Math.floor(length / 4));
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    // phase(t) = 2*pi*f0*T/k * (exp(k*t/T) - 1)
    const phase = ((2 * Math.PI * f0 * T) / k) * (Math.exp((k * t) / T) - 1);
    let s = Math.sin(phase);
    if (i < fade) s *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fade);
    else if (i >= length - fade) s *= 0.5 - 0.5 * Math.cos((Math.PI * (length - 1 - i)) / fade);
    out[i] = s;
  }
  return normalise(out);
}

/** Single-sample click (impulse) followed by silence; handy for timing tests. */
export function click(sampleRate: number, seconds = 1): Float32Array<ArrayBuffer> {
  const out = new Float32Array(Math.max(1, Math.round(sampleRate * seconds)));
  out[0] = 1;
  return out;
}
