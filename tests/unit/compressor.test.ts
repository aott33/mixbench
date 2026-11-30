import { describe, expect, it } from 'vitest';
import { CompressorKernel, parallelGain, parallelTransferDb, type CompParams } from '../../src/audio/dsp/compressor';
import { dbToGain } from '../../src/audio/dsp/math';
import { FS, concat, peakDb, runBlocks, sine } from './dsp-helpers';

const base: CompParams = {
  on: true,
  thresholdDb: -20,
  ratio: 4,
  attackMs: 10,
  releaseMs: 100,
  makeupDb: 0,
  knee: 'hard',
  detector: 'peak',
  scHpfOn: false,
  scHpfFreq: 100,
  mix: 100,
  scHpfHz: 0,
};

const MINUS_6 = dbToGain(-6); // 0.501

describe('CompressorKernel steady state', () => {
  it('1 kHz sine at -6 dBFS, T -20, R 4, hard knee, peak detector: GR ~ -10.5 dB', () => {
    const k = new CompressorKernel(FS, 1);
    k.setParams(base);
    const sig = sine(1000, MINUS_6, 1.0);
    const out = runBlocks(k, sig, 1);
    expect(k.grDb).toBeCloseTo(-10.5, 0); // within +-0.5
    expect(Math.abs(k.grDb + 10.5)).toBeLessThan(1);
    expect(k.detectorDb).toBeCloseTo(-6, 0);
    // Output peak over the last 100 ms reflects the gain reduction.
    const n = sig.length;
    expect(peakDb(out[0]!, n - 4800, n)).toBeCloseTo(-6 - 10.5, 0);
  });

  it('same with RMS detector: RMS of the sine is 3 dB below peak so GR is ~2.25 dB smaller', () => {
    const k = new CompressorKernel(FS, 1);
    k.setParams({ ...base, detector: 'rms' });
    runBlocks(k, sine(1000, MINUS_6, 1.0), 1);
    expect(k.detectorDb).toBeCloseTo(-9.01, 0);
    // y = -20 + (-9.01 + 20)/4 => GR = -8.24
    expect(Math.abs(k.grDb + 8.24)).toBeLessThan(0.75);
  });

  it('ratio 1 gives ~0 GR', () => {
    const k = new CompressorKernel(FS, 1);
    k.setParams({ ...base, ratio: 1 });
    runBlocks(k, sine(1000, MINUS_6, 0.5), 1);
    expect(Math.abs(k.grDb)).toBeLessThan(0.01);
  });

  it('infinite ratio (100) limits at the threshold', () => {
    const k = new CompressorKernel(FS, 1);
    k.setParams({ ...base, ratio: 100 });
    runBlocks(k, sine(1000, MINUS_6, 1.0), 1);
    expect(Math.abs(k.grDb + 14)).toBeLessThan(1);
  });

  it('soft knee: compresses a little below threshold where hard knee does nothing', () => {
    const hard = new CompressorKernel(FS, 1);
    hard.setParams({ ...base, thresholdDb: -4 }); // input -6 is 2 dB under threshold, inside a 6 dB knee
    const soft = new CompressorKernel(FS, 1);
    soft.setParams({ ...base, thresholdDb: -4, knee: 'soft' });
    runBlocks(hard, sine(1000, MINUS_6, 0.5), 1);
    runBlocks(soft, sine(1000, MINUS_6, 0.5), 1);
    expect(Math.abs(hard.grDb)).toBeLessThan(0.05);
    // SPEC formula: d = 1, GR = (1/4 - 1) * 1 / 12 = -0.0625 dB
    expect(soft.grDb).toBeLessThan(-0.03);
    expect(soft.grDb).toBeGreaterThan(-0.15);
  });

  it('below threshold: no GR', () => {
    const k = new CompressorKernel(FS, 1);
    k.setParams(base);
    runBlocks(k, sine(1000, dbToGain(-30), 0.5), 1);
    expect(Math.abs(k.grDb)).toBeLessThan(0.01);
  });

  it('makeup gain is applied', () => {
    const k = new CompressorKernel(FS, 1);
    k.setParams({ ...base, makeupDb: 6 });
    const sig = sine(1000, MINUS_6, 1.0);
    const out = runBlocks(k, sig, 1);
    const n = sig.length;
    expect(peakDb(out[0]!, n - 4800, n)).toBeCloseTo(-6 - 10.5 + 6, 0);
  });

  it('stereo link: a loud channel drives GR on both channels equally', () => {
    const k = new CompressorKernel(FS, 2);
    k.setParams(base);
    const loud = sine(1000, MINUS_6, 0.5);
    const quiet = sine(1000, dbToGain(-40), 0.5);
    const outL = new Float32Array(loud.length);
    const outR = new Float32Array(loud.length);
    const B = 128;
    for (let s = 0; s < loud.length; s += B) {
      const n = Math.min(B, loud.length - s);
      const ins = [loud.subarray(s, s + n), quiet.subarray(s, s + n)];
      const outs = [outL.subarray(s, s + n), outR.subarray(s, s + n)];
      k.process(ins, outs, n);
    }
    const n = loud.length;
    expect(Math.abs(k.grDb + 10.5)).toBeLessThan(1);
    expect(peakDb(outR, n - 4800, n)).toBeCloseTo(-40 - 10.5, 0);
  });

  it('side-chain HPF stops low frequencies from triggering compression', () => {
    const k = new CompressorKernel(FS, 1);
    k.setParams({ ...base, scHpfHz: 1000 });
    runBlocks(k, sine(50, MINUS_6, 1.0), 1);
    // 50 Hz is ~52 dB down after a 2nd order HPF at 1 kHz: detector well below -20.
    expect(k.detectorDb).toBeLessThan(-40);
    expect(Math.abs(k.grDb)).toBeLessThan(0.05);
    k.setParams({ ...base, scHpfHz: 0 });
    runBlocks(k, sine(50, MINUS_6, 1.0), 1);
    expect(Math.abs(k.grDb + 10.5)).toBeLessThan(2); // low freq ripple allowed
  });
});

describe('CompressorKernel bypass', () => {
  it('off => bit-exact passthrough and GR 0', () => {
    const k = new CompressorKernel(FS, 2);
    k.setParams({ ...base, on: false, makeupDb: 12 });
    const sig = sine(440, 0.9, 0.2);
    const out = runBlocks(k, sig, 2);
    expect(k.grDb).toBe(0);
    for (let c = 0; c < 2; c++) {
      const o = out[c]!;
      for (let i = 0; i < sig.length; i++) {
        if (o[i] !== sig[i]) throw new Error(`sample ${i} ch ${c} differs: ${o[i]} vs ${sig[i]}`);
      }
    }
    // Detector still reports input level while bypassed.
    expect(k.detectorDb).toBeCloseTo(20 * Math.log10(0.9), 0);
  });

  it('switching off ramps GR back to 0 without a jump', () => {
    const k = new CompressorKernel(FS, 1);
    k.setParams(base);
    runBlocks(k, sine(1000, MINUS_6, 0.5), 1);
    const before = k.grDb;
    expect(before).toBeLessThan(-9);
    k.setParams({ ...base, on: false });
    // First block after bypass: still mostly reduced (release 100 ms), i.e. no instant jump.
    runBlocks(k, sine(1000, MINUS_6, 128 / FS), 1);
    expect(k.grDb).toBeLessThan(before * 0.9);
    // After a second it has settled to exact passthrough.
    runBlocks(k, sine(1000, MINUS_6, 1.0), 1);
    expect(k.grDb).toBe(0);
  });
});

describe('CompressorKernel timing', () => {
  it('attack: GR reaches ~63% of final after one attack time constant', () => {
    const k = new CompressorKernel(FS, 1);
    k.setParams({ ...base, attackMs: 20, releaseMs: 500 });
    const quiet = new Float32Array(Math.round(0.05 * FS));
    const loud = sine(1000, MINUS_6, 0.5);
    const sig = concat(quiet, loud);
    const t0 = quiet.length;
    const samples: { t: number; gr: number }[] = [];
    runBlocks(k, sig, 1, (end) => samples.push({ t: end, gr: k.grDb }), 32);
    const final = k.grDb;
    expect(Math.abs(final + 10.5)).toBeLessThan(1);
    const at = (ms: number) => {
      const target = t0 + (ms / 1000) * FS;
      let best = samples[0]!;
      for (const s of samples) if (Math.abs(s.t - target) < Math.abs(best.t - target)) best = s;
      return best.gr;
    };
    const frac1 = at(20) / final;
    expect(frac1).toBeGreaterThan(0.5);
    expect(frac1).toBeLessThan(0.8);
    expect(at(100) / final).toBeGreaterThan(0.97);
    expect(Math.abs(at(0))).toBeLessThan(0.5);
  });

  it('release: GR recovers to ~37% after one release time constant once the detector drops', () => {
    const k = new CompressorKernel(FS, 1);
    k.setParams({ ...base, attackMs: 1, releaseMs: 200 });
    const loud = sine(1000, MINUS_6, 0.5);
    const quiet = new Float32Array(Math.round(1.0 * FS));
    const sig = concat(loud, quiet);
    const t0 = loud.length;
    const samples: { t: number; gr: number }[] = [];
    runBlocks(k, sig, 1, (end) => samples.push({ t: end, gr: k.grDb }), 32);
    const at = (ms: number) => {
      const target = t0 + (ms / 1000) * FS;
      let best = samples[0]!;
      for (const s of samples) if (Math.abs(s.t - target) < Math.abs(best.t - target)) best = s;
      return best.gr;
    };
    const start = at(0);
    expect(Math.abs(start + 10.5)).toBeLessThan(1);
    // The 10 ms peak detector takes ~16 ms to fall the 14 dB from -6 to the -20 threshold.
    const detectorLag = 16;
    const frac = at(200 + detectorLag) / start;
    expect(frac).toBeGreaterThan(0.25);
    expect(frac).toBeLessThan(0.5);
    expect(Math.abs(at(900))).toBeLessThan(0.2);
  });

  it('30 us attack (console minimum) is effectively instant: full GR within 1 ms, no NaN', () => {
    const k = new CompressorKernel(FS, 1);
    k.setParams({ ...base, attackMs: 0.03, releaseMs: 50 });
    const quiet = new Float32Array(Math.round(0.02 * FS));
    const loud = sine(1000, MINUS_6, 0.2);
    const sig = concat(quiet, loud);
    const t0 = quiet.length;
    const samples: { t: number; gr: number }[] = [];
    runBlocks(k, sig, 1, (end) => samples.push({ t: end, gr: k.grDb }), 32);
    const at = (ms: number) => {
      const target = t0 + (ms / 1000) * FS;
      let best = samples[0]!;
      for (const s of samples) if (Math.abs(s.t - target) < Math.abs(best.t - target)) best = s;
      return best.gr;
    };
    expect(Number.isFinite(k.grDb)).toBe(true);
    expect(Math.abs(k.grDb + 10.5)).toBeLessThan(1);
    // Within 1 ms of onset the reduction has essentially reached its target
    // (the 10 ms peak detector, not the attack, is the limiting factor).
    expect(at(1) / k.grDb).toBeGreaterThan(0.85);
  });
});

describe('CompressorKernel parallel Mix', () => {
  const sig = sine(1000, MINUS_6, 1.0);
  const n = sig.length;
  const run = (mix: number, makeupDb = 0) => {
    const k = new CompressorKernel(FS, 1);
    k.setParams({ ...base, mix, makeupDb });
    k.reset();
    const out = runBlocks(k, sig, 1);
    return { k, out: out[0]! };
  };

  it('Mix 0 % passes the dry input sample for sample while GR is still metered', () => {
    const { k, out } = run(0, 6);
    let worst = 0;
    for (let i = 0; i < n; i++) worst = Math.max(worst, Math.abs(out[i]! - sig[i]!));
    expect(worst).toBeLessThan(1e-6);
    expect(Math.abs(k.grDb + 10.5)).toBeLessThan(1);
  });

  it('Mix 100 % equals the normal compressor; Mix 50 % sits between dry and wet', () => {
    const wet = peakDb(run(100).out, n - 4800, n);
    const half = peakDb(run(50).out, n - 4800, n);
    expect(Math.abs(wet - (-6 - 10.5))).toBeLessThan(1);
    expect(half).toBeGreaterThan(wet + 1);
    expect(half).toBeLessThan(-6 - 1);
    // 0.5 * dry + 0.5 * wet in linear terms.
    const expected = 20 * Math.log10(0.5 * MINUS_6 + 0.5 * Math.pow(10, wet / 20));
    expect(Math.abs(half - expected)).toBeLessThan(0.3);
  });

  it('parallelGain: make-up applies to the wet share only', () => {
    expect(parallelGain(-10, 6, 0)).toBe(1);
    expect(parallelGain(-10, 6, 1)).toBeCloseTo(Math.pow(10, -4 / 20), 9);
    expect(parallelGain(0, 0, 0.5)).toBeCloseTo(1, 12);
    expect(parallelTransferDb(-10, -10, 0, 0.3)).toBeCloseTo(-10, 9);
  });

  it('Mix changes glide: no step larger than the tone itself makes', () => {
    const k = new CompressorKernel(FS, 1);
    k.setParams({ ...base, ratio: 100, thresholdDb: -30, mix: 0 });
    const sigLong = sine(1000, MINUS_6, 1.0);
    const out = new Float32Array(sigLong.length);
    const half = sigLong.length / 2;
    const a = runBlocks(k, sigLong.subarray(0, half), 1)[0]!;
    k.setParams({ ...base, ratio: 100, thresholdDb: -30, mix: 100 });
    const b = runBlocks(k, sigLong.subarray(half), 1)[0]!;
    out.set(a, 0);
    out.set(b, half);
    const maxSlope = (MINUS_6 * 2 * Math.PI * 1000) / FS;
    let worst = 0;
    for (let i = 4800; i < out.length; i++) worst = Math.max(worst, Math.abs(out[i]! - out[i - 1]!));
    expect(worst / maxSlope).toBeLessThan(1.05);
  });
});
