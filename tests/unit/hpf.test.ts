import { describe, expect, it } from 'vitest';
import {
  BUTTERWORTH_Q_DB,
  BW4_Q1,
  BW4_Q2,
  hpfDesign,
  hpfMagnitudeDb,
  hpfResponse,
  OnePoleHpf,
  qToWebAudioDb,
} from '../../src/audio/dsp/hpf';
import { hpfFirstOrderHz, hpfSectionTargets, HPF_BYPASS_HZ } from '../../src/audio/channel';
import { FS } from './dsp-helpers';

describe('HPF designs', () => {
  it('Butterworth section Qs', () => {
    expect(hpfDesign(12)).toEqual({ biquadQ: [Math.SQRT1_2], firstOrder: false });
    expect(hpfDesign(18)).toEqual({ biquadQ: [1.0], firstOrder: true });
    expect(hpfDesign(24).biquadQ[0]).toBeCloseTo(1 / (2 * Math.cos(Math.PI / 8)), 5);
    expect(hpfDesign(24).biquadQ[1]).toBeCloseTo(1 / (2 * Math.cos((3 * Math.PI) / 8)), 5);
    expect(BW4_Q1).toBeCloseTo(0.5412, 3);
    expect(BW4_Q2).toBeCloseTo(1.3066, 3);
  });

  it('Web Audio highpass Q is in dB: Butterworth is -3.01 dB', () => {
    expect(qToWebAudioDb(1)).toBeCloseTo(0, 6);
    expect(BUTTERWORTH_Q_DB).toBeCloseTo(-3.0103, 3);
  });

  it('every slope is -3 dB at the cutoff and flat in the passband', () => {
    for (const slope of [12, 18, 24] as const) {
      expect(hpfMagnitudeDb(400, 400, slope, FS)).toBeCloseTo(-3.01, 1);
      expect(Math.abs(hpfMagnitudeDb(4000, 400, slope, FS))).toBeLessThan(0.1);
    }
  });

  it('attenuation two octaves below the cutoff is about 24 / 36 / 48 dB', () => {
    expect(hpfMagnitudeDb(100, 400, 12, FS)).toBeCloseTo(-24.1, 0);
    expect(hpfMagnitudeDb(100, 400, 18, FS)).toBeCloseTo(-36.1, 0);
    expect(hpfMagnitudeDb(100, 400, 24, FS)).toBeCloseTo(-48.2, 0);
    // One decade below: 40 / 60 / 80 dB.
    expect(hpfMagnitudeDb(40, 400, 24, FS)).toBeLessThan(-78);
  });

  it('hpfResponse fills zeros when off', () => {
    const f = new Float32Array([50, 100, 4000]);
    const out = new Float32Array(3).fill(99);
    hpfResponse(false, 400, 12, f, out, FS);
    expect([...out]).toEqual([0, 0, 0]);
    hpfResponse(true, 400, 12, f, out, FS);
    expect(out[2]).toBeCloseTo(0, 1);
    expect(out[0]).toBeLessThan(-30);
  });

  it('channel strip maps a design onto two biquad sections plus the worklet first-order stage', () => {
    const on12 = hpfSectionTargets({ on: true, freq: 120, slope: 12 });
    expect(on12[0]).toEqual({ freq: 120, qDb: BUTTERWORTH_Q_DB });
    expect(on12[1]).toEqual({ freq: HPF_BYPASS_HZ, qDb: BUTTERWORTH_Q_DB });
    expect(hpfFirstOrderHz({ on: true, freq: 120, slope: 12 })).toBe(0);

    const on18 = hpfSectionTargets({ on: true, freq: 120, slope: 18 });
    expect(on18[0]?.qDb).toBeCloseTo(0, 6);
    expect(on18[1]?.freq).toBe(HPF_BYPASS_HZ);
    expect(hpfFirstOrderHz({ on: true, freq: 120, slope: 18 })).toBe(120);

    const on24 = hpfSectionTargets({ on: true, freq: 120, slope: 24 });
    expect(on24[0]?.qDb).toBeCloseTo(20 * Math.log10(BW4_Q1), 6);
    expect(on24[1]?.qDb).toBeCloseTo(20 * Math.log10(BW4_Q2), 6);
    expect(hpfFirstOrderHz({ on: true, freq: 120, slope: 24 })).toBe(0);

    const off = hpfSectionTargets({ on: false, freq: 120, slope: 24 });
    expect(off.every((t) => t.freq === HPF_BYPASS_HZ && t.qDb === BUTTERWORTH_Q_DB)).toBe(true);
    expect(hpfFirstOrderHz({ on: false, freq: 120, slope: 18 })).toBe(0);
  });
});

describe('OnePoleHpf', () => {
  it('is a passthrough until a cutoff is set, then matches the analytic first-order response', () => {
    const h = new OnePoleHpf(FS, 1);
    h.beginBlock(128);
    expect(h.isActive).toBe(false);
    expect(h.tick(0, 0.3)).toBe(0.3);
    h.setCutoff(200);
    // Let the glide settle.
    for (let i = 0; i < 100; i++) h.beginBlock(128);
    expect(h.isActive).toBe(true);
    const measure = (f: number): number => {
      const n = Math.round(FS * 0.5);
      let pk = 0;
      for (let i = 0; i < n; i++) {
        if (i % 128 === 0) h.beginBlock(128);
        const y = h.tick(0, Math.sin((2 * Math.PI * f * i) / FS));
        if (i > n * 0.75 && Math.abs(y) > pk) pk = Math.abs(y);
      }
      return 20 * Math.log10(pk);
    };
    expect(measure(200)).toBeCloseTo(-3.01, 0);
    expect(measure(50)).toBeCloseTo(-12.3, 0);
    expect(Math.abs(measure(5000))).toBeLessThan(0.05);
  });
});
