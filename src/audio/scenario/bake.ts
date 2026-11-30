// Bakes a scenario's hidden faults into a copy of the target stem with an OfflineAudioContext. Deterministic.
import type { FaultSpec, PhraseMap, Seg } from '../../scenarios/types';
import { pickSoftPhrases, type PcmLike, type PhraseAnalysis } from './analyse';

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

/** Soft segments the soft-dip fault uses: pickSoftPhrases when levels are known, else map.soft. */
export function softDipSegments(map: PhraseMap): Seg[] {
  return 'levelsDb' in map ? pickSoftPhrases(map as PhraseAnalysis) : map.soft;
}

/**
 * Render `buffer` through the hidden fault chain at its own sample rate. Returns a new buffer
 * (or `buffer` itself when there are no faults). `map` must come from the same clean buffer.
 */
export async function bakeFaults(buffer: AudioBuffer, faults: FaultSpec[], map: PhraseMap): Promise<AudioBuffer> {
  if (!faults.length) return buffer;
  const sr = buffer.sampleRate;
  const ctx = new OfflineAudioContext(buffer.numberOfChannels, buffer.length, sr);
  const src = new AudioBufferSourceNode(ctx, { buffer });
  const duration = buffer.length / sr;
  const curveDur = (curveLength(duration) - 1) / CURVE_HZ;
  let node: AudioNode = src;
  const chain = (next: AudioNode): void => {
    node.connect(next);
    node = next;
  };
  for (const f of faults) {
    switch (f.kind) {
      case 'peak':
        chain(new BiquadFilterNode(ctx, { type: 'peaking', frequency: f.freq, Q: f.q, gain: f.gainDb }));
        break;
      case 'shelf':
        chain(new BiquadFilterNode(ctx, { type: 'highshelf', frequency: f.freq, gain: f.gainDb }));
        break;
      case 'dyn-peak': {
        const bq = new BiquadFilterNode(ctx, { type: 'peaking', frequency: f.freq, Q: f.q, gain: 0 });
        bq.gain.setValueCurveAtTime(asCurve(dynPeakDb(map.loud, duration, f.maxGainDb)), 0, curveDur);
        chain(bq);
        break;
      }
      case 'loud-expand': {
        const g = new GainNode(ctx, { gain: 1 });
        g.gain.setValueCurveAtTime(dbCurveToGain(loudExpandDb(buffer, map.loud, f.ratio, f.loudCutDb)), 0, curveDur);
        chain(g);
        break;
      }
      case 'soft-dip': {
        const g = new GainNode(ctx, { gain: 1 });
        g.gain.setValueCurveAtTime(dbCurveToGain(softDipDb(softDipSegments(map), duration, f.dipDb)), 0, curveDur);
        chain(g);
        break;
      }
    }
  }
  node.connect(ctx.destination);
  src.start(0);
  return ctx.startRendering();
}
