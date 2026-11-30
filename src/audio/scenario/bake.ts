// Bakes a scenario's hidden faults into a copy of the target stem with an OfflineAudioContext. Deterministic.
import type { FaultSpec, PhraseMap, Seg } from '../../scenarios/types';
import { BUTTERWORTH_Q_DB } from '../dsp/hpf';
import { pickSoftPhrases, type PcmLike, type PhraseAnalysis } from './analyse';
import { SPILL_DEFAULT_DB } from './gatesim';

/** Control rate of the automation curves (points per second). */
export const CURVE_HZ = 1000;
/** Ramp at phrase edges for the soft-dip and loud-cut gains. */
export const EDGE_RAMP_S = 0.05;
export const DYN_ATTACK_S = 0.02;
export const DYN_RELEASE_S = 0.15;
export const EXPAND_ATTACK_S = 0.005;
export const EXPAND_RELEASE_S = 0.05;
/** RMS window of the expansion detector. */
export const EXPAND_WINDOW_S = 0.01;
/** Cap on the upward expansion so a transient cannot jump out absurdly. */
export const EXPAND_MAX_DB = 8;

/** A fault with `fromS` ramps in over this long. */
export const FROM_RAMP_S = 1;
/** Ring: nominal loop delay (adjusted so the ring frequency is an exact loop resonance). */
export const RING_LOOP_S = 0.02;
/** Ring: loop gain never reaches 1 (always decays). */
const RING_MAX_LOOP_GAIN = 0.98;

export function curveLength(duration: number): number {
  return Math.max(2, Math.floor(duration * CURVE_HZ) + 1);
}

/** 1 inside the segments, linear ramps of `rampS` just outside each edge, 0 elsewhere. */
export function segWindow(segs: readonly Seg[], duration: number, rampS = EDGE_RAMP_S): Float32Array {
  const n = curveLength(duration);
  const w = new Float32Array(n);
  const r = Math.max(1, Math.round(rampS * CURVE_HZ));
  for (const [a, b] of segs) {
    const i0 = Math.round(a * CURVE_HZ);
    const i1 = Math.round(b * CURVE_HZ);
    for (let i = Math.max(0, i0 - r); i < Math.min(n, i1 + r + 1); i++) {
      let v = 1;
      if (i < i0) v = 1 - (i0 - i) / r;
      else if (i > i1) v = 1 - (i - i1) / r;
      if (v > w[i]!) w[i] = v;
    }
  }
  return w;
}

/** One-pole smoothing (attack when rising, release when falling), then shifted earlier by `lookaheadS`. */
export function smoothCurve(x: Float32Array, attackS: number, releaseS: number, lookaheadS = 0): Float32Array {
  const ka = Math.exp(-1 / (attackS * CURVE_HZ));
  const kr = Math.exp(-1 / (releaseS * CURVE_HZ));
  const y = new Float32Array(x.length);
  let s = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!;
    const k = Math.abs(v) > Math.abs(s) ? ka : kr;
    s = v + (s - v) * k;
    y[i] = s;
  }
  const la = Math.round(lookaheadS * CURVE_HZ);
  if (la <= 0) return y;
  const out = new Float32Array(y.length);
  for (let i = 0; i < y.length; i++) out[i] = y[Math.min(y.length - 1, i + la)]!;
  return out;
}

/** Mean power per curve step (1 ms), averaged over channels. */
export function stepPowers(buf: PcmLike, n: number): Float64Array {
  const out = new Float64Array(n);
  const hop = buf.sampleRate / CURVE_HZ;
  const chans = Math.max(1, buf.numberOfChannels);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let k = 0; k < n; k++) {
      const a = Math.round(k * hop);
      const b = Math.min(d.length, Math.round((k + 1) * hop));
      if (b <= a) continue;
      let ss = 0;
      for (let i = a; i < b; i++) ss += d[i]! * d[i]!;
      out[k] = out[k]! + ss / (b - a) / chans;
    }
  }
  return out;
}

const toDb = (p: number): number => (p > 0 ? 10 * Math.log10(p) : -Infinity);

/** Gain curve in dB for 'loud-expand': upward expansion above each loud phrase's own level, then -loudCutDb. */
export function loudExpandDb(buf: PcmLike, loud: readonly Seg[], ratio: number, loudCutDb: number): Float32Array {
  const duration = buf.length / buf.sampleRate;
  const n = curveLength(duration);
  const pw = stepPowers(buf, n);
  const half = Math.max(0, Math.round((EXPAND_WINDOW_S * CURVE_HZ) / 2));
  const exp = new Float32Array(n);
  for (const [a, b] of loud) {
    const i0 = Math.max(0, Math.round(a * CURVE_HZ));
    const i1 = Math.min(n, Math.round(b * CURVE_HZ));
    let mx = -Infinity;
    for (let i = i0; i < i1; i++) mx = Math.max(mx, toDb(pw[i]!));
    let s = 0;
    let c = 0;
    for (let i = i0; i < i1; i++) {
      if (toDb(pw[i]!) > mx - 35) {
        s += pw[i]!;
        c++;
      }
    }
    if (!c) continue;
    const level = toDb(s / c);
    for (let i = i0; i < i1; i++) {
      let e = 0;
      let m = 0;
      for (let j = Math.max(0, i - half); j < Math.min(n, i + half); j++) {
        e += pw[j]!;
        m++;
      }
      const over = toDb(e / Math.max(1, m)) - level;
      if (over > 0) exp[i] = Math.min(EXPAND_MAX_DB, (ratio - 1) * over);
    }
  }
  const sm = smoothCurve(exp, EXPAND_ATTACK_S, EXPAND_RELEASE_S, EXPAND_ATTACK_S);
  const w = segWindow(loud, duration);
  for (let i = 0; i < n; i++) sm[i] = sm[i]! - loudCutDb * w[i]!;
  return sm;
}

/** Biquad gain curve in dB for 'dyn-peak': maxGainDb on loud phrases, 20 ms attack (look-ahead), 150 ms release. */
export function dynPeakDb(loud: readonly Seg[], duration: number, maxGainDb: number): Float32Array {
  const n = curveLength(duration);
  const x = new Float32Array(n);
  for (const [a, b] of loud) {
    for (let i = Math.max(0, Math.round(a * CURVE_HZ)); i < Math.min(n, Math.round(b * CURVE_HZ)); i++) x[i] = maxGainDb;
  }
  return smoothCurve(x, DYN_ATTACK_S, DYN_RELEASE_S, DYN_ATTACK_S);
}

/** Gain curve in dB for 'soft-dip': -dipDb on the picked segments with 50 ms ramps. */
export function softDipDb(segs: readonly Seg[], duration: number, dipDb: number): Float32Array {
  const w = segWindow(segs, duration);
  for (let i = 0; i < w.length; i++) w[i] = -dipDb * w[i]!;
  return w;
}

function dbCurveToGain(db: Float32Array): Float32Array<ArrayBuffer> {
  const g = new Float32Array(db.length);
  for (let i = 0; i < db.length; i++) g[i] = Math.pow(10, db[i]! / 20);
  return g;
}

function asCurve(x: Float32Array): Float32Array<ArrayBuffer> {
  const out = new Float32Array(x.length);
  out.set(x);
  return out;
}

/**
 * How much of a fault is in at each curve step: 1 everywhere with no `fromS`; else 0 before `fromS`,
 * a linear ramp over FROM_RAMP_S, 1 after.
 */
export function fromWeights(duration: number, fromS: number | undefined): Float32Array {
  const n = curveLength(duration);
  const w = new Float32Array(n);
  if (fromS === undefined) return w.fill(1);
  const a = fromS * CURVE_HZ;
  const r = FROM_RAMP_S * CURVE_HZ;
  for (let i = 0; i < n; i++) w[i] = Math.min(1, Math.max(0, (i - a) / r));
  return w;
}

function scaled(x: Float32Array, w: Float32Array): Float32Array {
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = x[i]! * w[i]!;
  return out;
}

function constCurve(v: number, n: number): Float32Array {
  return new Float32Array(n).fill(v);
}

/** Loop design for the 'ring' fault. */
export interface RingDesign {
  /** Loop delay in samples: about a whole number of periods of `freq`, so the loop resonates there. */
  delaySamples: number;
  /** Gain round the loop (band-pass peak is 0 dB). */
  loopGain: number;
  /** Wet level so a steady tone at `freq` comes out `gainDb` over the dry. */
  wet: number;
}

/**
 * Ring loop: each pass takes the loop delay plus the band-pass group delay at its centre (Q / (pi f)),
 * so a loop gain of 10^(-3 * pass / decayS) gives an RT60 of decayS. At resonance the wet path is
 * 1 / (1 - loopGain) in phase with the dry, which sets the wet level for +gainDb.
 */
export function ringDesign(freq: number, q: number, gainDb: number, decayS: number, sampleRate: number): RingDesign {
  const periods = Math.max(1, Math.round(RING_LOOP_S * freq));
  const delaySamples = Math.max(1, Math.round((periods / freq) * sampleRate));
  const pass = delaySamples / sampleRate + q / (Math.PI * freq);
  const loopGain = Math.min(RING_MAX_LOOP_GAIN, Math.pow(10, (-3 * pass) / Math.max(0.05, decayS)));
  const wet = Math.max(0, Math.pow(10, gainDb / 20) - 1) * (1 - loopGain);
  return { delaySamples, loopGain, wet };
}

/**
 * The 'ring' fault on one channel of samples: out = x + wet * y, y = bandpass(x + loopGain * y[n - D]).
 * Plain JS rather than a DelayNode cycle, whose loop delay the browser rounds up by a render quantum.
 * `weights` (fromWeights, at CURVE_HZ) scales the wet level when the fault starts at a song position.
 */
export function ringProcess(x: Float32Array, sampleRate: number, freq: number, q: number, d: RingDesign, weights?: Float32Array): Float32Array {
  const w0 = (2 * Math.PI * Math.min(freq, sampleRate * 0.45)) / sampleRate;
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  // RBJ band-pass, 0 dB peak (as BiquadFilterNode 'bandpass'), direct form I.
  const b0 = alpha / a0;
  const b2 = -alpha / a0;
  const a1 = (-2 * Math.cos(w0)) / a0;
  const a2 = (1 - alpha) / a0;
  const D = d.delaySamples;
  const hist = new Float64Array(D);
  let idx = 0;
  let u1 = 0;
  let u2 = 0;
  let y1 = 0;
  let y2 = 0;
  const out = new Float32Array(x.length);
  const step = CURVE_HZ / sampleRate;
  for (let n = 0; n < x.length; n++) {
    const u = x[n]! + d.loopGain * hist[idx]!;
    const y = b0 * u + b2 * u2 - a1 * y1 - a2 * y2;
    u2 = u1;
    u1 = u;
    y2 = y1;
    y1 = y;
    hist[idx] = y;
    idx = idx + 1 === D ? 0 : idx + 1;
    let g = d.wet;
    if (weights) {
      const p = n * step;
      const i = Math.min(weights.length - 1, Math.floor(p));
      const j = Math.min(weights.length - 1, i + 1);
      g *= weights[i]! + (weights[j]! - weights[i]!) * (p - i);
    }
    out[n] = x[n]! + g * y;
  }
  return out;
}

/** Where bakeFaults finds other stems (the spill source). */
export interface BakeSources {
  stem(id: string): AudioBuffer | null | undefined;
}

/** Soft segments the soft-dip fault uses: pickSoftPhrases when levels are known, else map.soft. */
export function softDipSegments(map: PhraseMap): Seg[] {
  return 'levelsDb' in map ? pickSoftPhrases(map as PhraseAnalysis) : map.soft;
}

/** Node faults in an OfflineAudioContext. `clean` is the stem before any fault (the expansion detector reads it). */
async function renderFaults(buffer: AudioBuffer, clean: AudioBuffer, faults: FaultSpec[], map: PhraseMap, sources?: BakeSources): Promise<AudioBuffer> {
  const sr = buffer.sampleRate;
  const ctx = new OfflineAudioContext(buffer.numberOfChannels, buffer.length, sr);
  const src = new AudioBufferSourceNode(ctx, { buffer });
  const duration = buffer.length / sr;
  const n = curveLength(duration);
  const curveDur = (n - 1) / CURVE_HZ;
  let node: AudioNode = src;
  const chain = (next: AudioNode): void => {
    node.connect(next);
    node = next;
  };
  const automate = (param: AudioParam, curve: Float32Array): void => {
    param.setValueCurveAtTime(asCurve(curve), 0, curveDur);
  };
  for (const f of faults) {
    const timed = f.fromS !== undefined;
    const w = fromWeights(duration, f.fromS);
    switch (f.kind) {
      case 'peak':
      case 'shelf': {
        const bq =
          f.kind === 'peak'
            ? new BiquadFilterNode(ctx, { type: 'peaking', frequency: f.freq, Q: f.q, gain: timed ? 0 : f.gainDb })
            : new BiquadFilterNode(ctx, { type: 'highshelf', frequency: f.freq, gain: timed ? 0 : f.gainDb });
        if (timed) automate(bq.gain, scaled(constCurve(f.gainDb, n), w));
        chain(bq);
        break;
      }
      case 'dyn-peak': {
        const bq = new BiquadFilterNode(ctx, { type: 'peaking', frequency: f.freq, Q: f.q, gain: 0 });
        automate(bq.gain, scaled(dynPeakDb(map.loud, duration, f.maxGainDb), w));
        chain(bq);
        break;
      }
      case 'loud-expand': {
        const g = new GainNode(ctx, { gain: 1 });
        automate(g.gain, dbCurveToGain(scaled(loudExpandDb(clean, map.loud, f.ratio, f.loudCutDb), w)));
        chain(g);
        break;
      }
      case 'soft-dip': {
        const g = new GainNode(ctx, { gain: 1 });
        automate(g.gain, dbCurveToGain(scaled(softDipDb(softDipSegments(map), duration, f.dipDb), w)));
        chain(g);
        break;
      }
      case 'spill': {
        const other = sources?.stem(f.fromStemId);
        if (!other) break;
        const sum = new GainNode(ctx, { gain: 1 });
        node.connect(sum);
        const sp = new AudioBufferSourceNode(ctx, { buffer: other });
        const lpf = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: f.lpfHz, Q: BUTTERWORTH_Q_DB });
        const delay = new DelayNode(ctx, { delayTime: Math.max(0, f.delayMs) / 1000, maxDelayTime: 1 });
        const lin = Math.pow(10, (f.gainDb ?? SPILL_DEFAULT_DB) / 20);
        const g = new GainNode(ctx, { gain: timed ? 0 : lin });
        if (timed) automate(g.gain, scaled(constCurve(lin, n), w));
        sp.connect(lpf).connect(delay).connect(g).connect(sum);
        sp.start(0);
        node = sum;
        break;
      }
      case 'ring':
        break; // applied in JS by bakeFaults
    }
  }
  node.connect(ctx.destination);
  src.start(0);
  return ctx.startRendering();
}

/** The 'ring' fault on every channel of `buffer` (a new buffer). */
function ringBuffer(buffer: AudioBuffer, f: Extract<FaultSpec, { kind: 'ring' }>): AudioBuffer {
  const sr = buffer.sampleRate;
  const d = ringDesign(f.freq, f.q, f.gainDb, f.decayS, sr);
  const w = f.fromS === undefined ? undefined : fromWeights(buffer.length / sr, f.fromS);
  const out = new AudioBuffer({ length: buffer.length, numberOfChannels: buffer.numberOfChannels, sampleRate: sr });
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    out.copyToChannel(asCurve(ringProcess(buffer.getChannelData(c), sr, f.freq, f.q, d, w)), c);
  }
  return out;
}

/**
 * Render `buffer` through the hidden fault chain at its own sample rate, in order. Returns a new buffer
 * (or `buffer` itself when there are no faults). `map` must come from the same clean buffer.
 * A fault with `fromS` scales its amount (dB, or the wet level) by fromWeights, so the audio before
 * `fromS` is the clean stem. A spill reads its source stem from `sources`; with none it is skipped.
 * Runs of node faults render in an OfflineAudioContext; a ring runs in JS between them.
 */
export async function bakeFaults(buffer: AudioBuffer, faults: FaultSpec[], map: PhraseMap, sources?: BakeSources): Promise<AudioBuffer> {
  if (!faults.length) return buffer;
  let cur = buffer;
  let run: FaultSpec[] = [];
  const flush = async (): Promise<void> => {
    if (run.length) cur = await renderFaults(cur, buffer, run, map, sources);
    run = [];
  };
  for (const f of faults) {
    if (f.kind === 'ring') {
      await flush();
      cur = ringBuffer(cur, f);
    } else run.push(f);
  }
  await flush();
  return cur;
}
