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
      return { inPeakDb: p, inHoldDb: p, inRmsDb: p - 10, outPeakDb: p, compInDb: p, compGrDb: 0, gateOpen: true, gateGrDb: 0 };
    }),
    mainPeakDb: [MIN_DB, MIN_DB],
    mainHoldDb: [MIN_DB, MIN_DB],
    mainRmsDb: [MIN_DB, MIN_DB],
    paflPeakDb: [MIN_DB, MIN_DB],
    paflHoldDb: [MIN_DB, MIN_DB],
    paflActive: false,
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
