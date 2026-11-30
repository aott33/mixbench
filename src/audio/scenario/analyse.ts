// Phrase analysis of a clean stem: where the phrases are, which are loud and which are soft. Pure, main thread.
import type { PhraseMap, Seg } from '../../scenarios/types';

/** What the analysis needs from an AudioBuffer (an AudioBuffer satisfies it). */
export interface PcmLike {
  readonly sampleRate: number;
  readonly length: number;
  readonly numberOfChannels: number;
  getChannelData(channel: number): Float32Array;
}

/** PhraseMap plus the per-phrase level (power mean, dBFS) aligned with `phrases`. */
export interface PhraseAnalysis extends PhraseMap {
  levelsDb: number[];
}

export const HOP_S = 0.05;
export const SMOOTH_S = 0.3;
/** Active = smoothed level above the stem's maximum minus this. */
export const ACTIVE_RANGE_DB = 35;
export const MIN_PHRASE_S = 0.5;
export const MERGE_GAP_S = 0.25;
/** Loud = within this of the 80th-percentile phrase level. */
export const LOUD_WITHIN_DB = 4;
/** Loud always includes at least this share of phrases (the loudest ones). */
export const LOUD_MIN_SHARE = 0.4;
/** Soft = at least this far under the 80th-percentile phrase level. */
export const SOFT_UNDER_DB = 8;
/** The soft-dip fault dips phrases starting in this first share of the song... */
export const SOFT_PICK_INTRO_SHARE = 0.3;
/** ...plus the quietest others until this share of phrase time is picked. */
export const SOFT_PICK_TIME_SHARE = 0.3;
/** Phrases longer than this are split where the level moves between loud and soft (vocals with bleed). */
export const SPLIT_OVER_S = 3;
/** Pieces still longer than SPLIT_OVER_S are cut into blocks about this long. */
export const BLOCK_S = 2;

const powDb = (p: number): number => (p > 0 ? 10 * Math.log10(p) : -Infinity);

/** Mean power per 50 ms hop, averaged over channels. */
export function framePowers(buf: PcmLike, hopS = HOP_S): Float64Array {
  const hop = Math.max(1, Math.round(buf.sampleRate * hopS));
  const n = Math.ceil(buf.length / hop);
  const out = new Float64Array(n);
  const chans = Math.max(1, buf.numberOfChannels);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let k = 0; k < n; k++) {
      const end = Math.min(d.length, (k + 1) * hop);
      let ss = 0;
      for (let i = k * hop; i < end; i++) ss += d[i]! * d[i]!;
      out[k] = out[k]! + ss / Math.max(1, end - k * hop) / chans;
    }
  }
  return out;
}

/** p in 0..1, linear interpolation over the sorted values. */
export function percentile(values: number[], p: number): number {
  if (!values.length) return -Infinity;
  const s = [...values].sort((a, b) => a - b);
  const x = Math.min(Math.max(p, 0), 1) * (s.length - 1);
  const i = Math.floor(x);
  const j = Math.min(s.length - 1, i + 1);
  return s[i]! + (s[j]! - s[i]!) * (x - i);
}

export function analysePhrases(buf: PcmLike): PhraseAnalysis {
  const duration = buf.length / buf.sampleRate;
  const empty: PhraseAnalysis = { duration, phrases: [], loud: [], soft: [], levelsDb: [] };
  const pw = framePowers(buf);
  const n = pw.length;
  if (!n) return empty;

  // 300 ms centred moving average of power.
  const half = Math.max(0, Math.round(SMOOTH_S / HOP_S / 2));
  const smDb = new Float64Array(n);
  let maxDb = -Infinity;
  for (let k = 0; k < n; k++) {
    let s = 0;
    let c = 0;
    for (let j = Math.max(0, k - half); j <= Math.min(n - 1, k + half); j++) {
      s += pw[j]!;
      c++;
    }
    smDb[k] = powDb(s / c);
    if (smDb[k]! > maxDb) maxDb = smDb[k]!;
  }
  if (!Number.isFinite(maxDb)) return empty;
  const thr = maxDb - ACTIVE_RANGE_DB;

  // Active runs -> segments, merge short gaps, drop short phrases.
  const runs: Seg[] = [];
  let start = -1;
  for (let k = 0; k <= n; k++) {
    const on = k < n && smDb[k]! > thr;
    if (on && start < 0) start = k;
    else if (!on && start >= 0) {
      runs.push([start * HOP_S, Math.min(duration, k * HOP_S)]);
      start = -1;
    }
  }
  const merged: Seg[] = [];
  for (const r of runs) {
    const last = merged[merged.length - 1];
    if (last && r[0] - last[1] < MERGE_GAP_S) last[1] = r[1];
    else merged.push([r[0], r[1]]);
  }
  const longRuns = merged.filter((s) => s[1] - s[0] >= MIN_PHRASE_S - 1e-9);
  if (!longRuns.length) return empty;

  // A vocal with bleed or no breath gaps reads as one long run. Split long runs where the smoothed level
  // crosses between loud and soft (relative to the 80th percentile of active hops), then cut what is
  // still long into ~2 s blocks, so loud/soft checks and the soft-dip fault always have pieces to use.
  const activeDb: number[] = [];
  for (let k = 0; k < n; k++) if (smDb[k]! > thr) activeDb.push(smDb[k]!);
  const hopP80 = percentile(activeDb, 0.8);
  const phrases: Seg[] = [];
  for (const run of longRuns) {
    if (run[1] - run[0] <= SPLIT_OVER_S) {
      phrases.push(run);
      continue;
    }
    const k0 = Math.round(run[0] / HOP_S);
    const k1 = Math.min(n, Math.round(run[1] / HOP_S));
    const cls = (k: number): number => (smDb[k]! >= hopP80 - LOUD_WITHIN_DB ? 1 : smDb[k]! <= hopP80 - SOFT_UNDER_DB ? -1 : 0);
    const pieces: Seg[] = [];
    let a = k0;
    let cur = cls(k0);
    for (let k = k0 + 1; k < k1; k++) {
      const c = cls(k);
      if (c === 0 || c === cur) continue;
      if (cur !== 0 && (k - a) * HOP_S >= MIN_PHRASE_S) {
        pieces.push([a * HOP_S, k * HOP_S]);
        a = k;
      }
      cur = c;
    }
    pieces.push([a * HOP_S, run[1]]);
    for (const p of pieces) {
      const len = p[1] - p[0];
      const m = len > SPLIT_OVER_S ? Math.round(len / BLOCK_S) : 1;
      for (let i = 0; i < m; i++) phrases.push([p[0] + (len * i) / m, p[0] + (len * (i + 1)) / m]);
    }
  }

  // Phrase level: power mean of the hops that are themselves active (smoothing tails excluded).
  const levelsDb = phrases.map(([a, b]) => {
    const k0 = Math.round(a / HOP_S);
    const k1 = Math.min(n, Math.round(b / HOP_S));
    let s = 0;
    let c = 0;
    let all = 0;
    for (let k = k0; k < k1; k++) {
      all += pw[k]!;
      if (powDb(pw[k]!) > thr) {
        s += pw[k]!;
        c++;
      }
    }
    return c ? powDb(s / c) : powDb(all / Math.max(1, k1 - k0));
  });

  const p80 = percentile(levelsDb, 0.8);
  const byLevel = levelsDb.map((_, i) => i).sort((a, b) => levelsDb[b]! - levelsDb[a]!);
  const topCount = Math.ceil(phrases.length * LOUD_MIN_SHARE);
  const loudSet = new Set<number>(byLevel.slice(0, topCount));
  levelsDb.forEach((l, i) => {
    if (l >= p80 - LOUD_WITHIN_DB) loudSet.add(i);
  });
  const loud = phrases.filter((_, i) => loudSet.has(i));
  const soft = phrases.filter((_, i) => !loudSet.has(i) && levelsDb[i]! <= p80 - SOFT_UNDER_DB);
  return { duration, phrases, loud, soft, levelsDb };
}

/**
 * Phrases the soft-dip fault dips: the non-loud phrases starting in the first ~30% of the song,
 * plus the quietest other non-loud ones until ~30% of phrase time is picked. Loud phrases are
 * never picked, so at least one phrase always stays undipped. Sorted by start time.
 */
export function pickSoftPhrases(map: PhraseAnalysis): Seg[] {
  const { phrases, levelsDb, duration } = map;
  const loud = new Set(map.loud);
  let cand = phrases.map((_, i) => i).filter((i) => !loud.has(phrases[i]!));
  // An even vocal has no non-loud phrases: dip the opening ones anyway, keeping at least one undipped.
  if (cand.length === 0 && phrases.length > 1) cand = phrases.map((_, i) => i).filter((i) => phrases[i]![0] < duration * SOFT_PICK_INTRO_SHARE).slice(0, phrases.length - 1);
  const total = phrases.reduce((t, s) => t + s[1] - s[0], 0);
  const picked = new Set<number>();
  let time = 0;
  for (const i of cand) {
    if (phrases[i]![0] < duration * SOFT_PICK_INTRO_SHARE) {
      picked.add(i);
      time += phrases[i]![1] - phrases[i]![0];
    }
  }
  const rest = cand.filter((i) => !picked.has(i)).sort((a, b) => levelsDb[a]! - levelsDb[b]!);
  for (const i of rest) {
    if (time >= total * SOFT_PICK_TIME_SHARE) break;
    picked.add(i);
    time += phrases[i]![1] - phrases[i]![0];
  }
  return phrases.filter((_, i) => picked.has(i));
}

// ---- Drum hits (snare gate) -------------------------------------------------------

/** Hop of the hit detector (peak per hop). */
export const HIT_HOP_S = 0.005;
/** An onset is a rise of at least this much... */
export const HIT_RISE_DB = 9;
/** ...over the lowest hop in this window before it. */
export const HIT_RISE_WINDOW_S = 0.02;
/** A hit's peak is the highest sample from its onset to this much later. */
export const HIT_PEAK_WINDOW_S = 0.05;
/** No new onset this soon after the last one (one hit, not its second hop). */
export const HIT_MIN_GAP_S = 0.05;
/** Real hits: peak within this of the 90th-percentile hit peak (ghost notes and noise drop out). */
export const HIT_RANGE_DB = 20;
/** Hops this far under the stem's loudest hop are never onsets (noise floor, dither). */
const HIT_FLOOR_RANGE_DB = 60;
/** Kick-only: no snare onset within this of the kick onset. */
export const KICK_ONLY_GAP_S = 0.08;
/** A snare onset this close to a kick onset and this far under the snare's 90th-percentile peak is kick bleed, not a hit. */
export const BLEED_UNDER_DB = 12;
/** Length of the stretch the gate simulation runs over. */
export const GATE_SECTION_S = 30;

export interface HitAnalysis {
  /** Onset times, seconds. */
  onsets: number[];
  /** Sample peak (dBFS) of each hit, aligned with `onsets`. */
  peakDb: number[];
}

const ampDb = (a: number): number => (a > 0 ? 20 * Math.log10(a) : -200);

/** Max |sample| over channels per hop, in dBFS (-200 for silence). */
export function hopPeaksDb(buf: PcmLike, hopS = HIT_HOP_S): Float64Array {
  const hop = Math.max(1, Math.round(buf.sampleRate * hopS));
  const n = Math.ceil(buf.length / hop);
  const pk = new Float64Array(n);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let k = 0; k < n; k++) {
      const end = Math.min(d.length, (k + 1) * hop);
      let m = pk[k]!;
      for (let i = k * hop; i < end; i++) {
        const a = Math.abs(d[i]!);
        if (a > m) m = a;
      }
      pk[k] = m;
    }
  }
  for (let k = 0; k < n; k++) pk[k] = ampDb(pk[k]!);
  return pk;
}

/**
 * Drum hits of a clean stem: 5 ms hops, an onset where the hop peak rises HIT_RISE_DB or more over the
 * lowest hop in the 20 ms before (moved back to where the rise starts), peaks over the next 50 ms.
 * Only hits within HIT_RANGE_DB of the 90th-percentile peak are kept.
 */
export function analyseHits(buf: PcmLike): HitAnalysis {
  const lv = hopPeaksDb(buf);
  const n = lv.length;
  let max = -200;
  for (let k = 0; k < n; k++) if (lv[k]! > max) max = lv[k]!;
  const floor = max - HIT_FLOOR_RANGE_DB;
  const hopLen = Math.max(1, Math.round(buf.sampleRate * HIT_HOP_S));
  const rise = Math.max(1, Math.round(HIT_RISE_WINDOW_S / HIT_HOP_S));
  const peakHops = Math.max(1, Math.round(HIT_PEAK_WINDOW_S / HIT_HOP_S));
  const gapHops = Math.max(1, Math.round(HIT_MIN_GAP_S / HIT_HOP_S));
  const onsets: number[] = [];
  const peaks: number[] = [];
  let last = -Infinity;
  for (let k = 1; k < n; k++) {
    if (lv[k]! <= floor || k - last < gapHops) continue;
    let base = Infinity;
    for (let j = Math.max(0, k - rise); j < k; j++) base = Math.min(base, lv[j]!);
    if (lv[k]! - base < HIT_RISE_DB) continue;
    let start = k;
    while (start - 1 > k - rise && start - 1 > last && lv[start - 1]! >= base + 3) start--;
    let pk = -200;
    for (let j = start; j < Math.min(n, k + peakHops); j++) pk = Math.max(pk, lv[j]!);
    onsets.push((start * hopLen) / buf.sampleRate); // the real hop (221 samples at 44.1 kHz), not 5 ms
    peaks.push(pk);
    last = k;
  }
  const p90 = percentile(peaks, 0.9);
  const out: HitAnalysis = { onsets: [], peakDb: [] };
  peaks.forEach((p, i) => {
    if (p >= p90 - HIT_RANGE_DB) {
      out.onsets.push(onsets[i]!);
      out.peakDb.push(p);
    }
  });
  return out;
}

/** True when some time in sorted `ts` lies within `gap` of `t`. */
function near(ts: readonly number[], t: number, gap: number): boolean {
  let lo = 0;
  let hi = ts.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (ts[m]! < t - gap) lo = m + 1;
    else hi = m;
  }
  return lo < ts.length && ts[lo]! <= t + gap;
}

/**
 * Snare hits and kick-only hits from the two clean analyses. A weak snare onset right on a kick onset is
 * the kick bleeding into the snare mic: it is dropped, and that kick stays kick-only.
 */
export function splitHits(snare: HitAnalysis, kick: HitAnalysis): { snare: number[]; snarePeakDb: number[]; kickOnly: number[]; kickOnlyIdx: number[] } {
  const p90 = percentile(snare.peakDb, 0.9);
  const sn: number[] = [];
  const snPk: number[] = [];
  snare.onsets.forEach((t, i) => {
    const pk = snare.peakDb[i]!;
    if (near(kick.onsets, t, KICK_ONLY_GAP_S) && pk < p90 - BLEED_UNDER_DB) return;
    sn.push(t);
    snPk.push(pk);
  });
  const kickOnly: number[] = [];
  const kickOnlyIdx: number[] = [];
  kick.onsets.forEach((t, i) => {
    if (!near(sn, t, KICK_ONLY_GAP_S)) {
      kickOnly.push(t);
      kickOnlyIdx.push(i);
    }
  });
  return { snare: sn, snarePeakDb: snPk, kickOnly, kickOnlyIdx };
}

/** Start of the GATE_SECTION_S stretch with the most of both hit kinds (fewer-kind count first, then the total). */
export function pickGateSection(snare: readonly number[], kickOnly: readonly number[], duration: number, lenS = GATE_SECTION_S): Seg {
  if (duration <= lenS) return [0, duration];
  const count = (ts: readonly number[], a: number): number => ts.filter((t) => t >= a && t < a + lenS).length;
  let best: Seg = [0, lenS];
  let bestScore = -1;
  for (let a = 0; a + lenS <= duration + 1e-9; a += 0.5) {
    const s = count(snare, a);
    const k = count(kickOnly, a);
    const score = Math.min(s, k) * 1e6 + s + k;
    if (score > bestScore) {
      bestScore = score;
      best = [a, a + lenS];
    }
  }
  return best;
}
