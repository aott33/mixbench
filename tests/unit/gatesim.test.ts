import { describe, expect, it } from 'vitest';
import { analyseHits, pickGateSection, splitHits, type PcmLike } from '../../src/audio/scenario/analyse';
import {
  SPILL_MAX_DB,
  SPILL_MIN_DB,
  autoSpillGainDb,
  gateHitMap,
  simulateGate,
  spillPeaksDb,
  type GateSimSettings,
} from '../../src/audio/scenario/gatesim';
import { defaultChannel } from '../../src/state/model';
import { percentile } from '../../src/audio/scenario/analyse';
import { drumSong, spillMix } from '../drums';

const pcm = (d: Float32Array, sr = 48000): PcmLike => ({ sampleRate: sr, length: d.length, numberOfChannels: 1, getChannelData: () => d });

const song = drumSong();
const snarePcm = pcm(song.snare);
const kickPcm = pcm(song.kick);
const spill = { lpfHz: 1500, delayMs: 2 };
const map = gateHitMap(snarePcm, kickPcm, spill);
const spilled = pcm(spillMix(song, map.spillGainDb));

/** Settings: gate in, Depth 40, Hold 100, Release 150, threshold in console units, optional SC HPF. */
function settings(thresholdDb: number, scHpf: number | null, over: Partial<GateSimSettings['gate']> = {}): GateSimSettings {
  const ch = defaultChannel(1);
  ch.gate = { ...ch.gate, on: true, thresholdDb, depthDb: 40, holdMs: 100, releaseMs: 150, scHpfOn: scHpf !== null, scHpfFreq: scHpf ?? 120, ...over };
  return ch;
}

const passes = (r: { kickOpenShare: number; snareOpenShare: number; tailOk: boolean }) =>
  r.kickOpenShare <= 0.1 && r.snareOpenShare >= 0.9 && r.tailOk;

describe('analyseHits', () => {
  it('finds every snare and kick onset within 5 ms', () => {
    const k = analyseHits(kickPcm);
    expect(k.onsets.length).toBe(song.kickAt.length);
    k.onsets.forEach((t, i) => expect(Math.abs(t - song.kickAt[i]!)).toBeLessThanOrEqual(0.0051));
    const s = analyseHits(snarePcm);
    // The -34 dB kick bleed is found too, but sits far under the snare hits.
    for (const t of song.snareAt) expect(s.onsets.some((o) => Math.abs(o - t) <= 0.0051)).toBe(true);
  });

  it('keeps onset times right at 44.1 kHz (221-sample hops)', () => {
    const s = drumSong(40, 44100);
    const k = analyseHits(pcm(s.kick, 44100));
    expect(k.onsets.length).toBe(s.kickAt.length);
    k.onsets.forEach((t, i) => expect(Math.abs(t - s.kickAt[i]!)).toBeLessThanOrEqual(0.0051));
  });

  it('drops ghost notes more than 20 dB under the 90th-percentile hit', () => {
    const d = new Float32Array(48000 * 4);
    const hit = (at: number, amp: number) => {
      for (let i = 0; i < 2400; i++) d[Math.round(at * 48000) + i] = amp * Math.sin(i * 0.3) * Math.exp(-i / 800);
    };
    hit(0.5, 0.5);
    hit(1.5, 0.5);
    hit(2.5, 0.5 * 10 ** (-25 / 20)); // ghost
    hit(3.2, 0.5 * 10 ** (-12 / 20));
    const h = analyseHits(pcm(d));
    expect(h.onsets.map((t) => Math.round(t * 10) / 10)).toEqual([0.5, 1.5, 3.2]);
  });

  it('splits snare hits from kick-only hits and drops kick bleed in the snare mic', () => {
    const sp = splitHits(analyseHits(snarePcm), analyseHits(kickPcm));
    expect(sp.snare.length).toBe(song.snareAt.length);
    expect(sp.kickOnly.length).toBe(song.kickOnlyAt.length);
    sp.kickOnly.forEach((t, i) => expect(Math.abs(t - song.kickOnlyAt[i]!)).toBeLessThanOrEqual(0.0051));
  });

  it('picks the 30 s section with the most hits of both kinds', () => {
    expect(pickGateSection([1, 2, 3], [1.5], 20)).toEqual([0, 20]);
    const s = pickGateSection([40, 41, 42, 43], [40.5, 41.5, 42.5, 43.5], 80);
    expect(s[0]).toBeLessThanOrEqual(40);
    expect(s[1]).toBeGreaterThan(43.5);
    expect(s[1] - s[0]).toBe(30);
  });
});

describe('spill level', () => {
  it('puts the median kick-only spill 1 dB under the soft snares, clamped', () => {
    expect(autoSpillGainDb([-20, -15, -10, -5, 0], [-6, -4, -2])).toBeCloseTo(-13, 5); // median rule
    expect(autoSpillGainDb([-20, -20, -20, -20, -20], [-5, -4, -4, -4, -3])).toBeCloseTo(-15.6, 5); // loud-kick rule
    expect(autoSpillGainDb([-10], [40])).toBe(SPILL_MIN_DB);
    expect(autoSpillGainDb([0], [-40])).toBe(SPILL_MAX_DB);
    expect(autoSpillGainDb([], [-4])).toBe(-12);
  });

  it('lands the spilled kicks where Threshold alone cannot separate them', () => {
    const sp = splitHits(analyseHits(snarePcm), analyseHits(kickPcm));
    const kickPk = spillPeaksDb(kickPcm, sp.kickOnly, 1500, 2).map((p) => p + map.spillGainDb);
    // At least as loud as both rules ask (the larger gain wins).
    expect(percentile(kickPk, 0.5)).toBeGreaterThanOrEqual(percentile(sp.snarePeakDb, 0.2) - 1.01);
    expect(percentile(kickPk, 0.9)).toBeGreaterThanOrEqual(percentile(sp.snarePeakDb, 0.1) + 0.99);
    expect(map.spillGainDb).toBeGreaterThan(SPILL_MIN_DB);
    expect(map.spillGainDb).toBeLessThan(SPILL_MAX_DB);
  });

  it('keeps a given gainDb', () => {
    expect(gateHitMap(snarePcm, kickPcm, { ...spill, gainDb: -20 }).spillGainDb).toBe(-20);
  });
});

describe('simulateGate', () => {
  it('passes everything with the gate out', () => {
    const r = simulateGate(spilled, defaultChannel(1), map);
    expect(r.snareOpenShare).toBe(1);
    expect(r.kickOpenShare).toBe(1);
    expect(r.tailOk).toBe(true);
    expect(r.snareCount).toBeGreaterThan(20);
    expect(r.kickCount).toBeGreaterThan(10);
  });

  // Console threshold sweep -30..+18 in 1 dB steps.
  const sweep = (scHpf: number | null): number[] => {
    const ok: number[] = [];
    for (let thr = -30; thr <= 18; thr += 1) if (passes(simulateGate(spilled, settings(thr, scHpf), map))) ok.push(thr);
    return ok;
  };
  let cached: number[] | null = null;
  const passing400 = (): number[] => (cached ??= sweep(400));

  it('no Threshold alone keeps the kick out and lets every snare in', () => {
    expect(sweep(null)).toEqual([]);
  }, 30_000);

  it('SC HPF at 400 Hz separates them: a window of Thresholds passes', () => {
    expect(passing400().length).toBeGreaterThanOrEqual(5);
  }, 30_000);

  it('too short a Hold and Release cut the snare tail at the top of that window', () => {
    const top = Math.max(...passing400());
    const r = simulateGate(spilled, settings(top, 400, { holdMs: 10, releaseMs: 10 }), map);
    expect(r.snareOpenShare).toBeGreaterThanOrEqual(0.9);
    expect(r.tailOk).toBe(false);
    expect(r.tailDb).toBeLessThan(-3);
  });

  it('Preamp gain moves the right Threshold with it', () => {
    const lo = Math.min(...passing400());
    const s = settings(lo + 10, 400);
    s.preamp = { ...s.preamp, gainDb: 10 };
    expect(passes(simulateGate(spilled, s, map))).toBe(true);
    // 10 dB of Preamp gain lifts the snare out of a window that low.
    s.preamp = { ...s.preamp, gainDb: 0 };
    s.gate = { ...s.gate, thresholdDb: lo - 10 };
    s.preamp.gainDb = 10;
    expect(passes(simulateGate(spilled, s, map))).toBe(false);
  });

  it('stem trim (inputGain) acts like gain before the Preamp', () => {
    const a = simulateGate(spilled, settings(-10, 400), map, 1);
    const b = simulateGate(spilled, settings(-4, 400), map, 2);
    expect(b.snareOpenShare).toBeCloseTo(a.snareOpenShare, 1);
    expect(b.kickOpenShare).toBeCloseTo(a.kickOpenShare, 1);
  });

  it('is fast enough to run after each change (30 s section)', () => {
    const t = performance.now();
    simulateGate(spilled, settings(0, 400), map);
    expect(performance.now() - t).toBeLessThan(1500);
  });
});
