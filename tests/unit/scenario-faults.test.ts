import { describe, expect, it } from 'vitest';
import { CURVE_HZ, FROM_RAMP_S, curveLength, fromWeights, ringDesign, ringProcess } from '../../src/audio/scenario/bake';
import {
  BOOMY_ROOM,
  LIVE_ROOM,
  midSongFromS,
  runThroughFault,
  scenarioExtraFaults,
  scenarioFaults,
  scenarioRoom,
  snareSpillFault,
} from '../../src/scenarios/catalog';

describe('fromWeights', () => {
  it('is 1 everywhere without fromS', () => {
    const w = fromWeights(3, undefined);
    expect(w.length).toBe(curveLength(3));
    expect(Math.min(...w)).toBe(1);
  });

  it('is 0 before fromS, ramps over 1 s, 1 after', () => {
    const w = fromWeights(10, 4);
    const at = (t: number) => w[Math.round(t * CURVE_HZ)]!;
    expect(at(0)).toBe(0);
    expect(at(3.999)).toBe(0);
    expect(at(4)).toBe(0);
    expect(at(4 + FROM_RAMP_S / 2)).toBeCloseTo(0.5, 3);
    expect(at(4 + FROM_RAMP_S)).toBe(1);
    expect(at(9.9)).toBe(1);
    // Monotonic, and no step bigger than one ramp increment.
    for (let i = 1; i < w.length; i++) {
      expect(w[i]!).toBeGreaterThanOrEqual(w[i - 1]!);
      expect(w[i]! - w[i - 1]!).toBeLessThanOrEqual(1 / (FROM_RAMP_S * CURVE_HZ) + 1e-6);
    }
  });

  it('is all 0 when fromS is past the end', () => {
    expect(Math.max(...fromWeights(2, 5))).toBe(0);
  });
});

describe('ringDesign', () => {
  it('puts about a whole number of periods (within half a sample) in a ~20 ms loop', () => {
    for (const f of [500, 707, 1000, 1414, 2000]) {
      const d = ringDesign(f, 30, 9, 0.6, 48000);
      const periods = (d.delaySamples * f) / 48000;
      expect(Math.abs(periods - Math.round(periods))).toBeLessThanOrEqual((0.5 * f) / 48000 + 1e-9);
      expect(Math.abs(d.delaySamples / 48000 - 0.02)).toBeLessThanOrEqual(0.5 / f + 1e-4);
    }
  });

  it('sets the wet level so the steady tone at f comes out +gainDb', () => {
    const d = ringDesign(1000, 30, 9, 0.6, 48000);
    const total = 1 + d.wet / (1 - d.loopGain);
    expect(20 * Math.log10(total)).toBeCloseTo(9, 6);
    expect(d.loopGain).toBeGreaterThan(0);
    expect(d.loopGain).toBeLessThan(1);
  });

  const SR = 48000;
  const tone = (f: number, seconds: number, stopAt = Infinity) => {
    const x = new Float32Array(Math.round(seconds * SR));
    for (let i = 0; i < x.length; i++) x[i] = i < stopAt * SR ? 0.1 * Math.sin((2 * Math.PI * f * i) / SR) : 0;
    return x;
  };
  const rmsDb = (x: Float32Array, a: number, b: number) => {
    let s = 0;
    for (let i = Math.round(a * SR); i < Math.round(b * SR); i++) s += x[i]! ** 2;
    return 10 * Math.log10(s / (Math.round(b * SR) - Math.round(a * SR)) + 1e-30);
  };
  const ring = (f0: number, x: Float32Array, w?: Float32Array) => ringProcess(x, SR, f0, 30, ringDesign(f0, 30, 9, 0.6, SR), w);
  /** RT60 from the -5 to -35 dB slope after a 2 s tone stops. */
  const rt60 = (f0: number) => {
    const y = ring(f0, tone(f0, 4, 2));
    const at = (t: number) => rmsDb(y, t, t + 0.01);
    const l0 = at(2.01);
    let t5 = -1;
    let t35 = -1;
    for (let t = 2.01; t < 3.99; t += 0.01) {
      if (t5 < 0 && at(t) <= l0 - 5) t5 = t;
      if (t35 < 0 && at(t) <= l0 - 35) t35 = t;
    }
    return 2 * (t35 - t5);
  };

  it.each([500, 707, 1000, 1414, 2000])('rings %d Hz: +9 dB steady, narrow, RT60 within 25 %% of 0.6 s', (f0) => {
    const x = tone(f0, 3);
    expect(rmsDb(ring(f0, x), 2, 3) - rmsDb(x, 2, 3)).toBeCloseTo(9, 0);
    for (const f of [f0 * 2 ** (1 / 3), f0 * 2 ** (-1 / 3)]) {
      const y = tone(f, 3);
      expect(Math.abs(rmsDb(ring(f0, y), 2, 3) - rmsDb(y, 2, 3))).toBeLessThan(1);
    }
    for (const f of [f0 * 2, f0 / 2]) {
      const y = tone(f, 3);
      expect(Math.abs(rmsDb(ring(f0, y), 2, 3) - rmsDb(y, 2, 3))).toBeLessThan(0.3);
    }
    expect(Math.abs(rt60(f0) - 0.6) / 0.6).toBeLessThan(0.25);
  });

  it('starts at fromS: dry before, full ring after', () => {
    const x = tone(1000, 8);
    const y = ring(1000, x, fromWeights(8, 4));
    expect(Math.abs(rmsDb(y, 1, 3.9) - rmsDb(x, 1, 3.9))).toBeLessThan(0.01);
    expect(rmsDb(y, 7, 8) - rmsDb(x, 7, 8)).toBeCloseTo(9, 0);
  });

  it('decays faster with a shorter decayS', () => {
    expect(ringDesign(1000, 30, 9, 0.3, 48000).loopGain).toBeLessThan(ringDesign(1000, 30, 9, 0.6, 48000).loopGain);
  });
});

describe('Level 4 and 5 fault presets', () => {
  it('muddy vocal: a +6 dB peak at 250..450 Hz and a -4 dB shelf at 2.5 kHz', () => {
    for (let seed = 1; seed < 200; seed += 7) {
      const [mud, shelf] = scenarioFaults('muddy-vocal', seed);
      expect(mud).toMatchObject({ kind: 'peak', q: 1.4, gainDb: 6 });
      if (mud?.kind !== 'peak') throw new Error('peak');
      expect(mud.freq).toBeGreaterThanOrEqual(250);
      expect(mud.freq).toBeLessThanOrEqual(451);
      expect(shelf).toEqual({ kind: 'shelf', freq: 2500, gainDb: -4 });
    }
  });

  it('snare spill: the kick stem low-passed and late, level left to the engine; none without a kick', () => {
    expect(scenarioFaults('snare-spill', 3, { kickStemId: 'k' })).toEqual([snareSpillFault('k')]);
    expect(snareSpillFault('k')).toEqual({ kind: 'spill', fromStemId: 'k', lpfHz: 1500, delayMs: 2 });
    expect(scenarioFaults('snare-spill', 3)).toEqual([]);
  });

  it('ringing room: a ring at 500 Hz..2 kHz and the live room', () => {
    const fs = new Set<number>();
    for (let seed = 1; seed < 400; seed += 3) {
      const [f] = scenarioFaults('ringing-room', seed);
      if (f?.kind !== 'ring') throw new Error('ring');
      expect(f).toMatchObject({ q: 30, gainDb: 9, decayS: 0.6 });
      expect(f.freq).toBeGreaterThanOrEqual(500);
      expect(f.freq).toBeLessThanOrEqual(2000);
      fs.add(f.freq);
    }
    expect(fs.size).toBeGreaterThan(50);
    expect(scenarioRoom('ringing-room')).toBe(LIVE_ROOM);
    expect(LIVE_ROOM.wet).toBe(0.25);
    expect(LIVE_ROOM.bands.map((b) => b.gainDb)).toEqual([0, 0, 2]);
    expect(scenarioRoom('boomy-room')).toBe(BOOMY_ROOM);
    expect(scenarioRoom('muddy-vocal')).toBeNull();
  });

  it('problem song: no hidden fault on the vocal, a boomy peak on the bass', () => {
    expect(scenarioFaults('problem-song', 9)).toEqual([]);
    const [extra] = scenarioExtraFaults('problem-song', 9);
    expect(extra?.needs).toBe('bass');
    const f = extra?.faults[0];
    if (f?.kind !== 'peak') throw new Error('peak');
    expect(f.freq).toBeGreaterThanOrEqual(125);
    expect(f.freq).toBeLessThanOrEqual(200);
    expect(f.gainDb).toBe(6);
    expect(scenarioExtraFaults('boomy-room', 9)).toEqual([]);
    expect(scenarioFaults('quick-fixes', 9)).toEqual([]);
  });

  it('existing presets keep their values for a seed', () => {
    expect(scenarioFaults('boomy-room', 42)).toEqual([{ kind: 'peak', freq: expect.any(Number), q: 1.4, gainDb: 6 }]);
    expect(scenarioFaults('edgy-notes', 42)[0]).toMatchObject({ kind: 'dyn-peak', q: 4, maxGainDb: 7 });
  });

  it('mid-song start: 40 % in, 5 s from either end', () => {
    expect(midSongFromS(200)).toBe(80);
    expect(midSongFromS(10)).toBe(5);
    expect(midSongFromS(12)).toBe(5);
    expect(midSongFromS(30)).toBe(12);
    expect(midSongFromS(4)).toBe(5);
  });

  it('run-through fault: edgy vocal or boomy bass from what the desk has, from mid-song', () => {
    const kinds = new Set<string>();
    for (let seed = 1; seed < 60; seed++) {
      const f = runThroughFault(seed, 200, { vocal: true, bass: true });
      kinds.add(f!.needs);
      expect(f!.faults[0]!.fromS).toBe(80);
    }
    expect([...kinds].sort()).toEqual(['bass', 'vocal']);
    expect(runThroughFault(5, 200, { vocal: true, bass: false })!.needs).toBe('vocal');
    expect(runThroughFault(5, 200, { vocal: false, bass: true })!.needs).toBe('bass');
    expect(runThroughFault(5, 200, { vocal: false, bass: false })).toBeNull();
    const v = runThroughFault(5, 200, { vocal: true, bass: false })!.faults[0]!;
    expect(v).toMatchObject({ kind: 'dyn-peak', q: 4, maxGainDb: 7 });
  });
});
