import { describe, expect, it } from 'vitest';
import { MeterKernel, createMeterReading } from '../../src/audio/dsp/meter';
import { MIN_DB } from '../../src/audio/dsp/math';
import { FS, sine } from './dsp-helpers';

describe('MeterKernel', () => {
  it('full-scale sine: peak 0 dBFS, RMS -3.01 dB', () => {
    const k = new MeterKernel(FS, 1);
    const sig = sine(1000, 1, 0.1); // whole cycles: 100 cycles
    const out = new Float32Array(sig.length);
    k.process([sig], [out], sig.length);
    const r = createMeterReading(1);
    k.read(r);
    expect(r.peakDb[0]).toBeCloseTo(0, 2);
    expect(r.rmsDb[0]).toBeCloseTo(-3.0103, 2);
    // Passthrough.
    expect(out).toEqual(sig);
  });

  it('per-channel values and reset after read', () => {
    const k = new MeterKernel(FS, 2);
    const l = sine(1000, 0.5, 0.05);
    const r = sine(1000, 0.1, 0.05);
    k.process([l, r], null, l.length);
    const rd = createMeterReading(2);
    k.read(rd);
    expect(rd.peakDb[0]).toBeCloseTo(-6.02, 1);
    expect(rd.peakDb[1]).toBeCloseTo(-20, 1);
    expect(rd.rmsDb[0]).toBeCloseTo(-9.03, 1);
    expect(rd.rmsDb[1]).toBeCloseTo(-23.01, 1);
    // Nothing processed since: reads as silence.
    k.read(rd);
    expect(rd.peakDb[0]).toBe(MIN_DB);
    expect(rd.rmsDb[1]).toBe(MIN_DB);
  });

  it('peak is the max since last read across several blocks; RMS spans them', () => {
    const k = new MeterKernel(FS, 1);
    const loud = sine(1000, 1, 0.01);
    const quiet = new Float32Array(loud.length); // silence, same length
    k.process([loud], null, loud.length);
    k.process([quiet], null, quiet.length);
    const rd = createMeterReading(1);
    k.read(rd);
    expect(rd.peakDb[0]).toBeCloseTo(0, 2);
    expect(rd.rmsDb[0]).toBeCloseTo(-3.01 - 3.01, 1); // half the energy
  });
});
