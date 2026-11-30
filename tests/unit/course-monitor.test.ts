import { describe, expect, it } from 'vitest';
import type { MeterSnapshot } from '../../src/audio/types';
import { MeterMonitor, PK_METER } from '../../src/course/monitor';
import { MIN_DB } from '../../src/audio/dsp/math';

const N = 4;

/** Snapshot with the given input peaks (dBFS) per channel, the rest silent. */
function snap(peaks: Record<number, number>): MeterSnapshot {
  return {
    channels: Array.from({ length: N }, (_, i) => {
      const p = peaks[i] ?? MIN_DB;
      return { inPeakDb: p, inHoldDb: p, inRmsDb: p - 10, outPeakDb: p, outRmsDb: -Infinity, compInDb: p, compGrDb: 0, gateOpen: true, gateGrDb: 0 };
    }),
    mainPeakDb: [MIN_DB, MIN_DB],
    mainHoldDb: [MIN_DB, MIN_DB],
    mainRmsDb: [MIN_DB, MIN_DB],
    paflPeakDb: [MIN_DB, MIN_DB],
    paflHoldDb: [MIN_DB, MIN_DB],
    paflActive: false,
    fxPeakDb: [MIN_DB, MIN_DB],
    fxHoldDb: [MIN_DB, MIN_DB],
  };
}

describe('MeterMonitor', () => {
  it('converts to console units and keeps the max over the window', () => {
    const m = new MeterMonitor(N);
    m.sample(0.0, snap({ 0: -18 }), true); // 0 on the meter
    m.sample(0.1, snap({ 0: -12 }), true); // +6
    m.sample(0.2, snap({ 0: -24 }), true); // -6
    expect(m.maxPeak(0, 10)).toBeCloseTo(6, 5);
    expect(m.maxPeak(1, 10)).toBe(-Infinity);
    expect(m.hitPk(0, 10)).toBe(false);
  });

  it('Pk is -3 dBFS, +15 on the meter', () => {
    expect(PK_METER).toBe(15);
    const m = new MeterMonitor(N);
    m.sample(0, snap({ 2: -3 }), true);
    expect(m.hitPk(2, 5)).toBe(true);
    expect(m.hitPk(1, 5)).toBe(false);
  });

  it('ignores samples taken while not playing', () => {
    const m = new MeterMonitor(N);
    m.sample(0.0, snap({ 0: 0 }), false);
    m.sample(0.1, snap({ 0: -30 }), true);
    expect(m.maxPeak(0, 10)).toBeCloseTo(-12, 5);
    expect(m.span(10)).toBeCloseTo(0.1, 5);
  });

  it('forgets samples older than the window and the capacity', () => {
    const m = new MeterMonitor(N, { hz: 10, seconds: 2 });
    for (let i = 0; i < 40; i++) m.sample(i * 0.1, snap({ 0: i === 5 ? 0 : -40 }), true); // the loud one at 0.5 s
    expect(m.maxPeak(0, 1)).toBeCloseTo(-22, 5);
    expect(m.maxPeak(0, 100)).toBeCloseTo(-22, 5); // capacity ~2 s: the 0.5 s sample is gone
    expect(m.span(1)).toBeCloseTo(1.1, 5);
  });

  it('drops samples that arrive faster than the rate', () => {
    const m = new MeterMonitor(N);
    expect(m.sample(0, snap({}), true)).toBe(true);
    expect(m.sample(0.02, snap({}), true)).toBe(false);
    expect(m.sample(0.1, snap({}), true)).toBe(true);
  });

  it('span covers the playing samples in the window', () => {
    const m = new MeterMonitor(N);
    for (let i = 0; i < 30; i++) m.sample(i * 0.1, snap({}), i >= 10);
    expect(m.span(10)).toBeCloseTo(2.0, 5); // samples 10..29: 1.9 s apart plus one interval
    m.clear();
    expect(m.span(10)).toBe(0);
    expect(m.maxPeak(0, 10)).toBe(-Infinity);
  });
});

// ---- scenario metrics ----------------------------------------------------------

import { ChangeStamps, MONITOR_SECONDS, SCENARIO_MONITOR_SECONDS } from '../../src/course/monitor';
import { defaultAppState } from '../../src/state/model';

/** Snapshot with post-fader RMS and comp GR per channel. */
function snapOut(rms: Record<number, number>, gr: Record<number, number> = {}): MeterSnapshot {
  const s = snap({});
  s.channels.forEach((c, i) => {
    c.outRmsDb = rms[i] ?? MIN_DB;
    c.compGrDb = gr[i] ?? 0;
  });
  return s;
}

describe('MeterMonitor scenario metrics', () => {
  it('keeps the 15 s default and resizes for scenarios', () => {
    const m = new MeterMonitor(N);
    expect(m.seconds).toBe(MONITOR_SECONDS);
    m.sample(0, snap({ 0: -18 }), true, 0);
    m.resize(SCENARIO_MONITOR_SECONDS);
    expect(m.seconds).toBe(40);
    expect(m.maxPeak(0, 100)).toBe(-Infinity); // cleared
    for (let i = 0; i < 400; i++) m.sample(i * 0.1, snapOut({}), true, i * 0.1);
    expect(m.framesIn([[0, 100]])).toHaveLength(400 - 2); // all 40 s kept, minus pos 0.0 and 0.1 (the 0.15 s trim)
  });

  it('framesIn picks playing frames inside the segments, trimming 150 ms off each end', () => {
    const m = new MeterMonitor(N);
    for (let i = 0; i < 50; i++) m.sample(i * 0.1, snapOut({}), i !== 12, i * 0.1); // pos 0.0 .. 4.9
    const f = m.framesIn([[1, 2], [3, 3.25]]);
    // [1.15, 1.85]: 1.2 is not playing, so 1.3 .. 1.8; [3.15, 3.10] is empty
    expect(f.length).toBe(6);
    expect(m.framesSeconds(f)).toBeCloseTo(0.6, 5);
  });

  it('framesIn counts only frames at or after the since time (ms)', () => {
    const m = new MeterMonitor(N);
    for (let i = 0; i < 50; i++) m.sample(i * 0.1, snapOut({}), true, i * 0.1);
    expect(m.framesIn([[0, 10]], 3000).length).toBe(20); // t = 3.0 .. 4.9
  });

  it('samples with no position never land in a segment (older callers)', () => {
    const m = new MeterMonitor(N);
    m.sample(0, snapOut({}), true);
    expect(m.framesIn([[-100, 100]])).toHaveLength(0);
  });

  it('positions follow the transport across loop laps', () => {
    const m = new MeterMonitor(N, { seconds: 40 });
    // Two laps of a 2 s loop; the phrase [0.5, 1.5] is hit on both.
    for (let i = 0; i < 40; i++) m.sample(i * 0.1, snapOut({}), true, (i * 0.1) % 2);
    expect(m.framesIn([[0.5, 1.5]]).length).toBe(2 * 7); // 0.7 .. 1.3 each lap (float edges excluded)
  });

  it('medianGr is the median, not the deepest', () => {
    const m = new MeterMonitor(N);
    const grs = [-2, -4, -6, -20, -5];
    grs.forEach((g, i) => m.sample(i * 0.1, snapOut({}, { 1: g }), true, 1 + i * 0.1));
    const f = m.framesIn([[0, 10]]);
    expect(f).toHaveLength(5);
    expect(m.medianGr(1, f)).toBe(-5);
    expect(m.medianGr(0, f)).toBe(0);
    expect(m.medianGr(1, [])).toBeNaN();
  });

  it('levelDb is the power mean of the post-fader RMS', () => {
    const m = new MeterMonitor(N);
    m.sample(0, snapOut({ 0: -10 }), true, 1);
    m.sample(0.1, snapOut({ 0: -20 }), true, 1.1);
    m.sample(0.2, snapOut({}), true, 1.2); // silence counts as zero power
    const f = m.framesIn([[0, 10]]);
    const expected = 10 * Math.log10((0.1 + 0.01 + 0) / 3);
    expect(m.levelDb(0, f)).toBeCloseTo(expected, 5);
    expect(m.levelDb(0, [])).toBe(-Infinity);
    expect(m.levelDb(3, f)).toBe(-Infinity);
  });

  it('bandLevelDb power-sums the other assigned, unmuted channels and averages over frames', () => {
    const st = defaultAppState();
    for (const ch of [0, 1, 2, 3]) st.mix.channels[ch]!.source = 'stem';
    st.mix.channels[2]!.mute = true; // muted: left out
    st.mix.muteGroups = [{ name: 'X', channels: [3], on: true }]; // group-muted: left out
    const m = new MeterMonitor(N);
    m.sample(0, snapOut({ 0: -10, 1: -10, 2: 0, 3: 0 }), true, 1);
    m.sample(0.1, snapOut({ 0: -10, 1: -20, 2: 0, 3: 0 }), true, 1.1);
    const f = m.framesIn([[0, 10]]);
    // Excluding ch 0: only ch 1 counts. Frame powers 0.1 and 0.01.
    expect(m.bandLevelDb(0, f, st)).toBeCloseTo(10 * Math.log10(0.055), 5);
    // Excluding ch 1: ch 0 only, -10 both frames.
    expect(m.bandLevelDb(1, f, st)).toBeCloseTo(-10, 5);
    st.mix.channels[1]!.source = 'none'; // unassigned: left out
    expect(m.bandLevelDb(0, f, st)).toBe(-Infinity);
  });
});

describe('ChangeStamps', () => {
  it('stamps a channel when its comp, fader or PEQ changes, not on other edits', () => {
    let t = 1000;
    const s = new ChangeStamps(() => t);
    const a = defaultAppState();
    const b = structuredClone(a);
    b.mix.channels[2]!.comp.thresholdDb = -10;
    s.observe(b, a);
    expect(s.since(2)).toBe(1000);
    expect(s.since(1)).toBe(-Infinity);
    t = 2000;
    const c = structuredClone(b);
    c.mix.channels[2]!.name = 'x';
    c.mix.channels[2]!.hpf.on = true;
    s.observe(c, b);
    expect(s.since(2)).toBe(1000);
    const d = structuredClone(c);
    d.mix.channels[2]!.peq.bands[1]!.gainDb = -3;
    d.mix.channels[3]!.fader = 0.2;
    s.observe(d, c);
    expect(s.since(2)).toBe(2000);
    expect(s.since(3)).toBe(2000);
    s.clear();
    expect(s.since(2)).toBe(-Infinity);
  });

  it('the monitor exposes it as lastChangeMs for framesIn', () => {
    let t = 0;
    const m = new MeterMonitor(N, { now: () => t });
    for (let i = 0; i < 30; i++) m.sample(i * 0.1, snapOut({}, { 1: -4 }), true, i * 0.1);
    t = 2000;
    m.stamps.touch(1);
    expect(m.lastChangeMs(1)).toBe(2000);
    expect(m.framesIn([[0, 10]], m.lastChangeMs(1)).length).toBe(10);
  });
});
