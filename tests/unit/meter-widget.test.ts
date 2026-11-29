import { describe, expect, it } from 'vitest';
import { METER_TICKS, fromMeter, toMeter } from '../../src/ui/meterscale';
import { pkLit, tickLabel, zoneOf } from '../../src/ui/widgets/meter';

describe('console meter scale', () => {
  it('reads 0 at -18 dBFS and +12 at -6 dBFS', () => {
    expect(toMeter(-18)).toBe(0);
    expect(toMeter(-6)).toBe(12);
    expect(fromMeter(0)).toBe(-18);
    expect(toMeter(fromMeter(-40))).toBe(-40);
  });
  it('Pk lights at -3 dBFS and above', () => {
    expect(pkLit(-3.01)).toBe(false);
    expect(pkLit(-3)).toBe(true);
    expect(pkLit(0)).toBe(true);
  });
  it('zones: green below 0, yellow to +12, red above', () => {
    expect(zoneOf(toMeter(-30))).toBe('green');
    expect(zoneOf(toMeter(-18))).toBe('green');
    expect(zoneOf(toMeter(-17))).toBe('yellow');
    expect(zoneOf(12)).toBe('yellow');
    expect(zoneOf(12.5)).toBe('red');
  });
  it('tick labels carry a + sign above 0', () => {
    expect(METER_TICKS.map(tickLabel)).toEqual(['-40', '-30', '-20', '-10', '-5', '0', '+6', '+12']);
  });
});
