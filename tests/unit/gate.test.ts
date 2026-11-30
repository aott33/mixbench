import { describe, expect, it } from 'vitest';
import { GateKernel, type GateParams } from '../../src/audio/dsp/gate';
import { dbToGain } from '../../src/audio/dsp/math';
import { compScHpfHz, gateScHpfHz, gateScLpfHz } from '../../src/audio/channel';
import { defaultChannel } from '../../src/state/model';
import { FS, concat, peakDb, runBlocks, sine } from './dsp-helpers';

const base: GateParams = {
  on: true,
  thresholdDb: -30,
  depthDb: 40,
  attackMs: 1,
  holdMs: 20,
  releaseMs: 50,
  scHpfOn: false,
  scHpfFreq: 120,
  scLpfOn: false,
  scLpfFreq: 8000,
  scHpfHz: 0,
  scLpfHz: 20000,
  hpf1Hz: 0,
};

describe('GateKernel', () => {
  it('closes to -depth on quiet input', () => {
    const k = new GateKernel(FS, 1);
    k.setParams(base);
    const sig = sine(1000, dbToGain(-50), 0.5);
    const out = runBlocks(k, sig, 1);
    expect(k.open).toBe(false);
    expect(k.grDb).toBeCloseTo(-40, 0);
    const n = sig.length;
    expect(peakDb(out[0]!, n - 4800, n)).toBeCloseTo(-90, 0);
  });

  it('opens on loud input and passes it at unity', () => {
    const k = new GateKernel(FS, 1);
    k.setParams(base);
    const sig = sine(1000, dbToGain(-10), 0.5);
    const out = runBlocks(k, sig, 1);
    expect(k.open).toBe(true);
    expect(k.grDb).toBeCloseTo(0, 2);
    const n = sig.length;
    expect(peakDb(out[0]!, n - 4800, n)).toBeCloseTo(-10, 1);
  });

  it('opens within a few attack time constants and closes after hold + release', () => {
    const k = new GateKernel(FS, 1);
    k.setParams({ ...base, attackMs: 2, holdMs: 50, releaseMs: 100 });
    const quiet1 = sine(1000, dbToGain(-60), 1.0); // long enough to fully close from the initial 0 dB
    const loud = sine(1000, dbToGain(-10), 0.3);
    const quiet2 = sine(1000, dbToGain(-60), 1.0);
    const sig = concat(quiet1, loud, quiet2);
    const tOn = quiet1.length;
    const tOff = quiet1.length + loud.length;
    const samples: { t: number; gr: number; open: boolean }[] = [];
    runBlocks(k, sig, 1, (end) => samples.push({ t: end, gr: k.grDb, open: k.open }), 32);
    const at = (sample: number) => {
      let best = samples[0]!;
      for (const s of samples) if (Math.abs(s.t - sample) < Math.abs(best.t - sample)) best = s;
      return best;
    };
    const ms = (v: number) => Math.round((v / 1000) * FS);
    // Closed just before the loud part.
    expect(at(tOn - ms(5)).open).toBe(false);
    expect(at(tOn - ms(5)).gr).toBeCloseTo(-40, 0);
    // Open within 1 ms of the onset (LED), gain mostly recovered after ~5 attack time constants.
    expect(at(tOn + ms(1)).open).toBe(true);
    expect(at(tOn + ms(10)).gr).toBeGreaterThan(-0.5);
    // Still held open shortly after the signal drops (hold 50 ms + detector decay).
    expect(at(tOff + ms(30)).open).toBe(true);
    expect(at(tOff + ms(30)).gr).toBeGreaterThan(-0.5);
    // Releasing: after hold + ~1 release time constant it is roughly 63% of the way to -40.
    const g = at(tOff + ms(30 + 50 + 100)).gr;
    expect(g).toBeLessThan(-15);
    expect(g).toBeGreaterThan(-38);
    // Fully closed well after.
    expect(at(tOff + ms(800)).gr).toBeCloseTo(-40, 0);
    expect(at(tOff + ms(800)).open).toBe(false);
  });

  it('hysteresis: a level between close and open thresholds does not reopen a closed gate', () => {
    const k = new GateKernel(FS, 1);
    k.setParams({ ...base, thresholdDb: -30 });
    runBlocks(k, sine(1000, dbToGain(-60), 0.3), 1);
    expect(k.open).toBe(false);
    runBlocks(k, sine(1000, dbToGain(-31.5), 0.3), 1); // between -33 and -30
    expect(k.open).toBe(false);
    runBlocks(k, sine(1000, dbToGain(-28), 0.3), 1);
    expect(k.open).toBe(true);
    runBlocks(k, sine(1000, dbToGain(-31.5), 0.3), 1); // stays open while above close threshold
    expect(k.open).toBe(true);
  });

  it('side-chain HPF keeps low frequencies from opening the gate; LPF keeps highs out', () => {
    const k = new GateKernel(FS, 1);
    k.setParams({ ...base, scHpfHz: 1000 });
    runBlocks(k, sine(50, dbToGain(-10), 0.5), 1);
    expect(k.open).toBe(false);
    runBlocks(k, sine(5000, dbToGain(-10), 0.5), 1);
    expect(k.open).toBe(true);

    const k2 = new GateKernel(FS, 1);
    k2.setParams({ ...base, scLpfHz: 200 });
    runBlocks(k2, sine(8000, dbToGain(-10), 0.5), 1);
    expect(k2.open).toBe(false);
    runBlocks(k2, sine(60, dbToGain(-10), 0.5), 1);
    expect(k2.open).toBe(true);
  });

  it('the engine sends the SC filter cutoffs only while their In keys are on', () => {
    const g = { ...defaultChannel(0).gate, scHpfFreq: 300, scLpfFreq: 3000 };
    expect(gateScHpfHz(g)).toBe(0);
    expect(gateScLpfHz(g)).toBe(20000);
    expect(gateScHpfHz({ ...g, scHpfOn: true })).toBe(300);
    expect(gateScLpfHz({ ...g, scLpfOn: true })).toBe(3000);
    const c = { ...defaultChannel(0).comp, scHpfFreq: 150 };
    expect(compScHpfHz(c)).toBe(0);
    expect(compScHpfHz({ ...c, scHpfOn: true })).toBe(150);
  });

  it('off => bit-exact passthrough, reported open, GR 0', () => {
    const k = new GateKernel(FS, 2);
    k.setParams({ ...base, on: false });
    const sig = sine(1000, dbToGain(-50), 0.2);
    const out = runBlocks(k, sig, 2);
    expect(k.open).toBe(true);
    expect(k.grDb).toBe(0);
    for (let c = 0; c < 2; c++) {
      const o = out[c]!;
      for (let i = 0; i < sig.length; i++) {
        if (o[i] !== sig[i]) throw new Error(`sample ${i} ch ${c} differs`);
      }
    }
  });

  it('switching off while closed ramps back to unity instead of jumping', () => {
    const k = new GateKernel(FS, 1);
    k.setParams(base);
    runBlocks(k, sine(1000, dbToGain(-60), 0.5), 1);
    expect(k.grDb).toBeCloseTo(-40, 0);
    k.setParams({ ...base, on: false });
    runBlocks(k, sine(1000, dbToGain(-60), 128 / FS), 1);
    expect(k.grDb).toBeLessThan(-20); // 2.7 ms into a 10 ms ramp
    runBlocks(k, sine(1000, dbToGain(-60), 0.2), 1);
    expect(k.grDb).toBe(0);
  });

  it('first-order HPF stage: 6 dB/oct, -3 dB at the cutoff, exact bypass when off', () => {
    const k = new GateKernel(FS, 1);
    k.setParams({ ...base, on: false, hpf1Hz: 400 });
    const level = (f: number): number => {
      const sig = sine(f, 1, 0.5);
      const out = runBlocks(k, sig, 1);
      return peakDb(out[0]!, Math.floor(sig.length * 0.75), sig.length);
    };
    expect(k.hpf1Active).toBe(false); // glide has not started yet
    expect(level(400)).toBeCloseTo(-3.01, 0); // first-order: -3 dB at fc
    expect(level(100)).toBeCloseTo(-12.3, 0); // two octaves below: ~-12 dB (6 dB/oct)
    expect(level(50)).toBeCloseTo(-18.1, 0);
    expect(Math.abs(level(4000))).toBeLessThan(0.1); // passband flat
    expect(k.hpf1Active).toBe(true);
    // Off again: glides to the floor and returns to bit-exact passthrough.
    k.setParams({ ...base, on: false, hpf1Hz: 0 });
    runBlocks(k, sine(1000, 0.5, 0.2), 1);
    expect(k.hpf1Active).toBe(false);
    const sig = sine(1000, dbToGain(-50), 0.1);
    const out = runBlocks(k, sig, 1);
    for (let i = 0; i < sig.length; i++) if (out[0]![i] !== sig[i]) throw new Error(`sample ${i} differs`);
  });

  it('first-order stage changes cutoff without a step (glide)', () => {
    const k = new GateKernel(FS, 1);
    k.setParams({ ...base, on: false, hpf1Hz: 100 });
    runBlocks(k, sine(1000, 0.5, 0.3), 1);
    // Jump the cutoff by a decade mid-signal and look for any sample-to-sample
    // discontinuity larger than the sine's own slope allows.
    k.setParams({ ...base, on: false, hpf1Hz: 1000 });
    const sig = sine(1000, 0.5, 0.1);
    const out = runBlocks(k, sig, 1)[0]!;
    const maxSlope = (0.5 * 2 * Math.PI * 1000) / FS; // peak derivative per sample of the input
    for (let i = 1; i < out.length; i++) {
      expect(Math.abs(out[i]! - out[i - 1]!)).toBeLessThan(maxSlope * 1.5);
    }
  });
});
