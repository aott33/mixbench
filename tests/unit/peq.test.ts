import { describe, expect, it } from 'vitest';
import { biquadResponseDb, hpfResponseDb, peqBandShape, peqResponseDb } from '../../src/audio/dsp/peq';
import { peqBiquadType } from '../../src/audio/channel';
import { BUTTERWORTH_Q_DB, hpfMagnitudeDb } from '../../src/audio/dsp/hpf';
import { defaultChannel, type PeqBand, type PeqState } from '../../src/state/model';

const flatPeq = (): PeqState => structuredClone(defaultChannel(0).peq);

describe('peqResponseDb', () => {
  it('default PEQ is flat, and 0 dB when off', () => {
    const peq = flatPeq();
    for (const f of [20, 100, 1000, 10000]) expect(peqResponseDb(peq, f)).toBeCloseTo(0, 6);
    peq.bands[2] = { freq: 1000, gainDb: 9, q: 2, type: 'bell' };
    peq.on = false;
    expect(peqResponseDb(peq, 1000)).toBe(0);
  });

  it('bell gives its gain at f0 and is symmetric in log frequency (well below Nyquist)', () => {
    const peq = flatPeq();
    peq.bands[1] = { freq: 500, gainDb: -6, q: 1.4, type: 'bell' };
    expect(peqResponseDb(peq, 500)).toBeCloseTo(-6, 4);
    expect(peqResponseDb(peq, 250)).toBeCloseTo(peqResponseDb(peq, 1000), 1);
    expect(peqResponseDb(peq, 20)).toBeGreaterThan(-0.1);
  });

  it('Web Audio shelves (S = 1): half the gain at f0, full gain far away', () => {
    expect(biquadResponseDb('lowshelf', 100, 0, 8, 100)).toBeCloseTo(4, 3);
    expect(biquadResponseDb('lowshelf', 100, 0, 8, 10)).toBeCloseTo(8, 1);
    expect(biquadResponseDb('lowshelf', 100, 0, 8, 10000)).toBeCloseTo(0, 2);
    expect(biquadResponseDb('highshelf', 5000, 0, 3.5, 5000)).toBeCloseTo(1.75, 3);
    expect(biquadResponseDb('highshelf', 5000, 0, 3.5, 24000)).toBeCloseTo(3.5, 2);
    expect(biquadResponseDb('highshelf', 5000, 0, 3.5, 100)).toBeCloseTo(0, 2);
  });

  it('HPF / LPF bands are 12 dB/oct Butterworth (-3 dB at fc, ~-24 dB two octaves out)', () => {
    const peq = flatPeq();
    peq.bands[0] = { freq: 200, gainDb: 0, q: 1, type: 'hpf' };
    expect(peqResponseDb(peq, 200)).toBeCloseTo(-3.01, 1);
    expect(peqResponseDb(peq, 50)).toBeLessThan(-22);
    expect(peqResponseDb(peq, 50)).toBeGreaterThan(-26);
    peq.bands[0] = { freq: 100, gainDb: 0, q: 1, type: 'shelf' };
    peq.bands[3] = { freq: 2000, gainDb: 0, q: 1, type: 'lpf' };
    expect(peqResponseDb(peq, 2000)).toBeCloseTo(-3.01, 1);
    expect(peqResponseDb(peq, 8000)).toBeLessThan(-22);
    expect(biquadResponseDb('highpass', 200, BUTTERWORTH_Q_DB, 0, 50)).toBeCloseTo(hpfMagnitudeDb(50, 200, 12), 6);
  });

  it('bands sum in dB', () => {
    const peq = flatPeq();
    peq.bands[1] = { freq: 300, gainDb: 4, q: 1, type: 'bell' };
    peq.bands[2] = { freq: 3000, gainDb: -5, q: 3, type: 'bell' };
    const f = 1200;
    const sum =
      biquadResponseDb('peaking', 300, 1, 4, f) + biquadResponseDb('peaking', 3000, 3, -5, f) +
      biquadResponseDb('lowshelf', 100, 0, 0, f) + biquadResponseDb('highshelf', 8000, 0, 0, f);
    expect(peqResponseDb(peq, f)).toBeCloseTo(sum, 9);
  });

  it('band shape mapping is the one the channel strip uses', () => {
    const types: PeqBand['type'][] = ['bell', 'shelf', 'hpf', 'lpf'];
    for (let i = 0; i < 4; i++) {
      for (const type of types) {
        const b: PeqBand = { freq: 1000, gainDb: 0, q: 1, type };
        expect(peqBandShape(i, b)).toBe(peqBiquadType(i, b));
      }
    }
  });
});

describe('hpfResponseDb', () => {
  it('follows the HPF block and is 0 when off', () => {
    expect(hpfResponseDb({ on: false, freq: 200, slope: 24 }, 50)).toBe(0);
    expect(hpfResponseDb({ on: true, freq: 200, slope: 24 }, 200)).toBeCloseTo(-3.01, 1);
    expect(hpfResponseDb({ on: true, freq: 200, slope: 18 }, 50)).toBeCloseTo(hpfMagnitudeDb(50, 200, 18), 9);
  });
});
