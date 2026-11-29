import { describe, expect, it } from 'vitest';
import { defaultAppState } from '../../src/state/model';
import {
  isStripMeters,
  loadStripMeters,
  otherStripMeters,
  saveStripMeters,
  sigZone,
  STRIP_METERS_KEY,
} from '../../src/ui/stripmeters';

function fakeStorage(initial: Record<string, string> = {}): { getItem(k: string): string | null; setItem(k: string, v: string): void; data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k]! : null),
    setItem: (k, v) => {
      data[k] = v;
    },
  };
}

describe('strip meters setting', () => {
  it('defaults to bars with no key armed', () => {
    const ui = defaultAppState().ui;
    expect(ui.stripMeters).toBe('bars');
    expect(ui.armed).toBeNull();
  });
  it('parses and toggles', () => {
    expect(isStripMeters('bars')).toBe(true);
    expect(isStripMeters('desk')).toBe(true);
    expect(isStripMeters('leds')).toBe(false);
    expect(isStripMeters(null)).toBe(false);
    expect(otherStripMeters('bars')).toBe('desk');
    expect(otherStripMeters('desk')).toBe('bars');
  });
  it('round-trips through storage, ignores junk, survives a throwing storage', () => {
    const s = fakeStorage();
    expect(loadStripMeters(s)).toBeNull();
    expect(saveStripMeters('desk', s)).toBe(true);
    expect(s.data[STRIP_METERS_KEY]).toBe('desk');
    expect(loadStripMeters(s)).toBe('desk');
    expect(loadStripMeters(fakeStorage({ [STRIP_METERS_KEY]: 'nope' }))).toBeNull();
    expect(loadStripMeters(null)).toBeNull();
    expect(saveStripMeters('bars', null)).toBe(false);
    const bad = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(loadStripMeters(bad)).toBeNull();
    expect(saveStripMeters('desk', bad)).toBe(false);
  });
});

describe('sigZone (desk signal LED colour, console units)', () => {
  it('is off below the signal threshold, green below 0, yellow 0..+12, red above', () => {
    expect(sigZone(-Infinity)).toBe('off');
    expect(sigZone(-60)).toBe('off');
    expect(sigZone(-48)).toBe('green'); // signal threshold
    expect(sigZone(-30)).toBe('green'); // -12 on the meter
    expect(sigZone(-18)).toBe('green'); // 0 on the meter: still green
    expect(sigZone(-17.9)).toBe('yellow');
    expect(sigZone(-10)).toBe('yellow'); // +8
    expect(sigZone(-6)).toBe('yellow'); // +12
    expect(sigZone(-5.9)).toBe('red');
    expect(sigZone(-3)).toBe('red'); // Pk
    expect(sigZone(0)).toBe('red');
  });
});
