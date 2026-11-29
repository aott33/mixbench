import { describe, expect, it } from 'vitest';
import { dbToFaderPos, dbToGain, faderPosToDb, gainComputer, gainToDb, onePoleCoeff } from '../../src/audio/dsp/math';

describe('gainComputer', () => {
  const T = -20;
  const R = 4;

  it('hard knee: identity below threshold, ratio above', () => {
    expect(gainComputer(-40, T, R, 0)).toBeCloseTo(-40, 10);
    expect(gainComputer(T, T, R, 0)).toBeCloseTo(T, 10);
    expect(gainComputer(-6, T, R, 0)).toBeCloseTo(T + (-6 - T) / R, 10); // -16.5
    expect(gainComputer(0, T, R, 0)).toBeCloseTo(-15, 10);
  });

  it('infinite ratio (>=100) clamps to threshold', () => {
    expect(gainComputer(0, T, 100, 0)).toBeCloseTo(T, 10);
    expect(gainComputer(10, T, 1e9, 0)).toBeCloseTo(T, 10);
    expect(gainComputer(-30, T, 100, 0)).toBeCloseTo(-30, 10);
  });

  it('ratio 1 is identity', () => {
    for (const x of [-60, -20, 0, 10]) expect(gainComputer(x, T, 1, 6)).toBeCloseTo(x, 10);
  });

  it('soft knee: matches the SPEC formula inside the knee and the hard curve outside', () => {
    const W = 6;
    // Outside the knee: identical to hard knee.
    expect(gainComputer(T - W / 2 - 1, T, R, W)).toBeCloseTo(T - W / 2 - 1, 10);
    expect(gainComputer(T + W / 2 + 1, T, R, W)).toBeCloseTo(gainComputer(T + W / 2 + 1, T, R, 0), 10);
    // Knee edges are continuous.
    expect(gainComputer(T - W / 2, T, R, W)).toBeCloseTo(T - W / 2, 10);
    expect(gainComputer(T + W / 2, T, R, W)).toBeCloseTo(T + (W / 2) / R, 10);
    // Knee centre: y = x + (1/R - 1) * (W/2)^2 / (2W) = T + (1/R - 1) * W / 8
    expect(gainComputer(T, T, R, W)).toBeCloseTo(T + ((1 / R - 1) * W) / 8, 10);
    // Arbitrary point inside the knee.
    const x = T + 1;
    const d = x - T + W / 2;
    expect(gainComputer(x, T, R, W)).toBeCloseTo(x + ((1 / R - 1) * d * d) / (2 * W), 10);
    // Inside the knee the soft curve lies below the hard one (compression starts early) ...
    expect(gainComputer(T + 1, T, R, W)).toBeLessThan(gainComputer(T + 1, T, R, 0));
    expect(gainComputer(T - 1, T, R, W)).toBeLessThan(T - 1);
    // ... and the curves meet at the knee edges (checked above) and coincide outside.
  });
});

describe('fader taper', () => {
  it('hits the SPEC knots', () => {
    expect(faderPosToDb(0.75)).toBeCloseTo(0, 10);
    expect(faderPosToDb(1)).toBeCloseTo(10, 10);
    expect(faderPosToDb(0)).toBe(-Infinity);
    expect(faderPosToDb(1.5)).toBeCloseTo(10, 10);
    expect(faderPosToDb(-1)).toBe(-Infinity);
  });

  it('is monotonic', () => {
    let prev = -Infinity;
    for (let i = 1; i <= 100; i++) {
      const d = faderPosToDb(i / 100);
      expect(d).toBeGreaterThan(prev);
      prev = d;
    }
  });

  it('round-trips through dbToFaderPos', () => {
    for (let i = 1; i <= 100; i++) {
      const pos = i / 100;
      expect(dbToFaderPos(faderPosToDb(pos))).toBeCloseTo(pos, 9);
    }
    for (const db of [-60, -30, -10, -3, 0, 5, 10]) {
      expect(faderPosToDb(dbToFaderPos(db))).toBeCloseTo(db, 9);
    }
    expect(dbToFaderPos(-Infinity)).toBe(0);
    expect(dbToFaderPos(20)).toBe(1);
  });
});

describe('dB helpers', () => {
  it('dbToGain / gainToDb', () => {
    expect(dbToGain(0)).toBe(1);
    expect(dbToGain(-6.0206)).toBeCloseTo(0.5, 4);
    expect(gainToDb(0.5)).toBeCloseTo(-6.0206, 4);
    expect(gainToDb(0)).toBe(-Infinity);
    expect(dbToGain(-200)).toBe(0);
  });

  it('onePoleCoeff decays to 1/e after one time constant', () => {
    const fs = 48000;
    const c = onePoleCoeff(10, fs);
    expect(Math.pow(c, 0.01 * fs)).toBeCloseTo(Math.exp(-1), 6);
  });
});
