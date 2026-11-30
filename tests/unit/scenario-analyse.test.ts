import { describe, expect, it } from 'vitest';
import { analysePhrases, percentile, pickSoftPhrases, type PcmLike } from '../../src/audio/scenario/analyse';
import { CURVE_HZ, dynPeakDb, segWindow, softDipDb } from '../../src/audio/scenario/bake';
import type { Seg } from '../../src/scenarios/types';

const SR = 16000;

/** Mono PCM from [start, end, peakDb] sine bursts (220 Hz) over `seconds`. */
function bursts(seconds: number, parts: Array<[number, number, number]>, channels = 1): PcmLike {
  const d = new Float32Array(Math.round(seconds * SR));
  for (const [a, b, db] of parts) {
    const amp = 10 ** (db / 20);
    for (let i = Math.round(a * SR); i < Math.round(b * SR); i++) d[i] = amp * Math.sin((2 * Math.PI * 220 * i) / SR);
  }
  return { sampleRate: SR, length: d.length, numberOfChannels: channels, getChannelData: () => d };
}

const mid = (s: Seg) => (s[0] + s[1]) / 2;
const SONG: Array<[number, number, number]> = [
  [1, 2.5, -20], // soft intro
  [3.5, 5, -6],
  [5.05, 5.5, -6], // 50 ms gap: merged into the previous phrase
  [6.5, 8, -22], // softest
  [9, 9.05, -30], // 50 ms blip: too short to be a phrase
  [10, 11.5, -7],
  [12.5, 14, -21],
  [15, 16.5, -6],
];

describe('analysePhrases', () => {
  const map = analysePhrases(bursts(20, SONG));

  it('finds phrases, merging short gaps and dropping blips', () => {
    expect(map.duration).toBeCloseTo(20, 6);
    expect(map.phrases.map(mid).map(Math.round)).toEqual([2, 5, 7, 11, 13, 16]);
    // Smoothing widens each phrase by about 150 ms per side at most.
    const p = map.phrases[0]!;
    expect(p[0]).toBeGreaterThan(0.7);
    expect(p[0]).toBeLessThanOrEqual(1);
    expect(p[1]).toBeGreaterThanOrEqual(2.5);
    expect(p[1]).toBeLessThan(2.75);
  });

  it('phrase level is the power mean of the active part (sine RMS = peak - 3 dB)', () => {
    expect(map.levelsDb[0]!).toBeCloseTo(-23.01, 1);
    expect(map.levelsDb[3]!).toBeCloseTo(-10.01, 1);
  });

  it('classifies loud and soft against the 80th percentile', () => {
    expect(map.loud.map(mid).map(Math.round)).toEqual([5, 11, 16]);
    expect(map.soft.map(mid).map(Math.round)).toEqual([2, 7, 13]);
  });

  it('loud always holds at least the top 40% of phrases', () => {
    // Levels spread 3 dB apart: only the top one is within 4 dB of p80 + neighbour, but 40% = 2 of 5.
    const m = analysePhrases(
      bursts(12, [[1, 2, -20], [3, 4, -16], [5, 6, -12], [7, 8, -8], [9, 10, -1]]),
    );
    expect(m.phrases.length).toBe(5);
    expect(m.loud.length).toBeGreaterThanOrEqual(2);
    expect(m.loud.map(mid).map(Math.round)).toContain(10);
  });

  it('silence and stereo', () => {
    expect(analysePhrases(bursts(3, [])).phrases).toEqual([]);
    const st = analysePhrases(bursts(20, SONG, 2));
    expect(st.phrases.length).toBe(6);
    expect(st.levelsDb[0]!).toBeCloseTo(-23.01, 1);
  });
});

describe('pickSoftPhrases', () => {
  it('picks the intro plus the quietest, at least 30% of phrase time, never a loud phrase', () => {
    const map = analysePhrases(bursts(20, SONG));
    const picked = pickSoftPhrases(map);
    expect(picked.map(mid).map(Math.round)).toEqual([2, 7]);
    const total = map.phrases.reduce((t, s) => t + s[1] - s[0], 0);
    const time = picked.reduce((t, s) => t + s[1] - s[0], 0);
    expect(time / total).toBeGreaterThanOrEqual(0.3);
    for (const p of picked) expect(map.loud).not.toContain(p);
  });

  it('never dips every phrase', () => {
    const one = analysePhrases(bursts(5, [[1, 3, -10]]));
    expect(one.phrases.length).toBe(1);
    expect(pickSoftPhrases(one)).toEqual([]);
    const even = analysePhrases(bursts(12, [[1, 2, -10], [3, 4, -10], [5, 6, -10], [7, 8, -10], [9, 10, -10]]));
    const picked = pickSoftPhrases(even);
    expect(picked.length).toBeLessThan(even.phrases.length);
  });
});

describe('percentile', () => {
  it('interpolates', () => {
    expect(percentile([1, 2, 3, 4, 5], 0.8)).toBeCloseTo(4.2, 9);
    expect(percentile([], 0.5)).toBe(-Infinity);
  });
});

describe('fault curves', () => {
  it('segWindow: 1 inside, 50 ms linear ramps outside', () => {
    const w = segWindow([[1, 2]], 3);
    expect(w.length).toBe(3 * CURVE_HZ + 1);
    expect(w[1500]).toBe(1);
    expect(w[1000]).toBe(1);
    expect(w[975]).toBeCloseTo(0.5, 6);
    expect(w[949]).toBe(0);
    expect(w[2025]).toBeCloseTo(0.5, 6);
    expect(w[2100]).toBe(0);
  });

  it('softDipDb: -dip inside, 0 outside', () => {
    const c = softDipDb([[1, 2]], 3, 10);
    expect(c[1500]).toBeCloseTo(-10, 6);
    expect(c[500]).toBeCloseTo(0, 9);
  });

  it('dynPeakDb: full boost inside a loud phrase, gone 1 s after it, already rising at the start', () => {
    const c = dynPeakDb([[1, 2]], 4, 7);
    expect(c[1500]!).toBeCloseTo(7, 2);
    expect(c[1000]!).toBeGreaterThan(4); // 20 ms look-ahead
    expect(c[900]!).toBeLessThan(0.1);
    expect(Math.abs(c[3000]!)).toBeLessThan(0.01);
    expect(c[2150]!).toBeGreaterThan(1.5); // 150 ms release
  });
});

describe('long runs (vocal with bleed, no breath gaps)', () => {
  it('splits at loud/soft changes so both sets are found', () => {
    // 2 s loud, 2 s soft, in turn, with no gaps between them.
    const parts: Array<[number, number, number]> = [];
    for (let t = 0; t < 16; t += 2) parts.push([t, t + 2, (t / 2) % 2 === 0 ? -6 : -24]);
    const map = analysePhrases(bursts(16, parts));
    expect(map.phrases.length).toBeGreaterThanOrEqual(6);
    expect(map.loud.length).toBeGreaterThanOrEqual(3);
    expect(map.soft.length).toBeGreaterThanOrEqual(3);
    for (const s of map.loud) expect(Math.floor(mid(s) / 2) % 2).toBe(0);
    for (const s of map.soft) expect(Math.floor(mid(s) / 2) % 2).toBe(1);
  });
  it('cuts a flat run into ~2 s blocks, so the soft-dip fault still has phrases to dip', () => {
    const map = analysePhrases(bursts(12, [[0, 12, -10]]));
    expect(map.phrases.length).toBeGreaterThanOrEqual(5);
    for (const p of map.phrases) expect(p[1] - p[0]).toBeLessThanOrEqual(3);
    expect(pickSoftPhrases(map).length).toBeGreaterThan(0);
  });
});
