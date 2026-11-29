import { describe, expect, it } from 'vitest';
import {
  BAND_Q_MAX,
  BAND_Q_MIN,
  CONSOLE_ZERO_DBFS,
  consoleToDbfs,
  dbfsToConsole,
  octavesToQ,
  qToOctaves,
} from '../../src/audio/dsp/math';
import { METER_REF_DBFS, PK_DBFS, toMeter } from '../../src/ui/meterscale';
import { defaultAppState, defaultChannel } from '../../src/state/model';
import * as P from '../../src/ui/screen/params';

describe('console level scale', () => {
  it('audio and UI agree on where 0 is', () => {
    expect(CONSOLE_ZERO_DBFS).toBe(METER_REF_DBFS);
    expect(consoleToDbfs(0)).toBe(-18);
    expect(consoleToDbfs(18)).toBe(0); // +18 on the console is full scale
    expect(dbfsToConsole(PK_DBFS)).toBe(15);
    expect(toMeter(-30)).toBe(-12); // stems arrive at -12 on the meter
  });
});

describe('PEQ width in octaves', () => {
  it('Q = sqrt(2^N) / (2^N - 1), and back', () => {
    expect(octavesToQ(1)).toBeCloseTo(Math.SQRT2, 6);
    expect(octavesToQ(2)).toBeCloseTo(2 / 3, 6);
    expect(octavesToQ(1 / 3)).toBeCloseTo(4.318, 2);
    for (const n of [1.5, 1, 0.5, 1 / 3, 0.2, 1 / 9]) expect(qToOctaves(octavesToQ(n))).toBeCloseTo(n, 6);
    expect(BAND_Q_MIN).toBeCloseTo(0.92, 2);
    expect(BAND_Q_MAX).toBeCloseTo(12.97, 1);
  });

  it('formats console style', () => {
    expect(P.fmtOctaves(1.5)).toBe('1.5');
    expect(P.fmtOctaves(1)).toBe('1');
    expect(P.fmtOctaves(0.5)).toBe('0.5');
    expect(P.fmtOctaves(1 / 3)).toBe('1/3');
    expect(P.fmtOctaves(1 / 9)).toBe('1/9');
    expect(P.fmtWidthFromQ(Math.SQRT2)).toBe('1');
  });

  it('width descriptor converts both ways and stays in range', () => {
    const state = defaultAppState();
    const d = P.peqQ(0, 1);
    expect(d.unit).toBe('oct');
    expect(d.label).toBe('LM Width');
    expect(d.min).toBeCloseTo(1 / 9, 6);
    expect(d.max).toBe(1.5);
    expect(d.get(state)).toBeCloseTo(1, 6);
    d.set(state, 1 / 3);
    expect(state.mix.channels[0]!.peq.bands[1].q).toBeCloseTo(4.318, 2);
    expect(d.format(d.get(state))).toBe('1/3');
    expect(d.parse?.('1/3')).toBeCloseTo(1 / 3, 6);
    expect(d.parse?.('0.75 oct')).toBeCloseTo(0.75, 6);
  });
});

describe('console ranges', () => {
  it('preamp gain 0..+60 in 1 dB steps (0.5 fine), trim +-24, labels Pol / Gain', () => {
    const g = P.preampGain(0);
    expect([g.min, g.max, g.step, g.fineStep]).toEqual([0, 60, 1, 0.5]);
    const t = P.preampTrim(0);
    expect([t.min, t.max]).toEqual([-24, 24]);
    expect(P.preampPolarity(0).label).toBe('Pol');
    expect(P.compMakeup(0).label).toBe('Gain');
    expect(P.compGain).toBe(P.compMakeup);
  });
  it('HPF 20 Hz..2 kHz with 12/18/24 slopes', () => {
    const f = P.hpfFreq(0);
    expect([f.min, f.max]).toEqual([20, 2000]);
    expect(P.hpfSlope(0).values).toEqual([12, 18, 24]);
    const state = defaultAppState();
    P.hpfSlopeChoice(0).set(state, '24');
    expect(state.mix.channels[0]!.hpf.slope).toBe(24);
    expect(P.hpfSlope(0).get(state)).toBe(24);
  });
  it('gate threshold -72..+18, comp threshold -46..+18, attack 30 us..300 ms, release 50 ms..2 s', () => {
    expect([P.gateThreshold(0).min, P.gateThreshold(0).max]).toEqual([-72, 18]);
    expect([P.compThreshold(0).min, P.compThreshold(0).max]).toEqual([-46, 18]);
    expect([P.compAttack(0).min, P.compAttack(0).max]).toEqual([0.03, 300]);
    expect([P.compRelease(0).min, P.compRelease(0).max]).toEqual([50, 2000]);
    expect(P.fmtMs(0.03)).toBe('30');
    expect(P.msUnit(0.03)).toBe('µs');
    expect(P.compAttack(0).parse?.('30 us')).toBeCloseTo(0.03, 6);
  });
  it('band types: LF shelf/bell/hpf, HF shelf/bell/lpf; filters have no gain or width', () => {
    expect(P.peqBandType(0, 0).options.map((o) => o.value)).toEqual(['shelf', 'bell', 'hpf']);
    expect(P.peqBandType(0, 3).options.map((o) => o.value)).toEqual(['shelf', 'bell', 'lpf']);
    expect(P.isFilterBand('hpf')).toBe(true);
    expect(P.isFilterBand('bell')).toBe(false);
    expect(P.hasNoWidth('shelf')).toBe(true);
    expect(P.hasNoWidth('bell')).toBe(false);
  });
  it('defaults: gain 0 and trim 0 so stems need gain; slope 12; widths 1 oct', () => {
    const c = defaultChannel(0);
    expect(c.preamp).toEqual({ gainDb: 0, trimDb: 0, pad: false, polarity: false });
    expect(c.hpf.slope).toBe(12);
    for (const b of c.peq.bands) expect(qToOctaves(b.q)).toBeCloseTo(1, 6);
  });
});
