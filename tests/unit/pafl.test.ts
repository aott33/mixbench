import { describe, expect, it } from 'vitest';
import { defaultAppState } from '../../src/state/model';
import { clearAllPafl, paflChannels, togglePafl } from '../../src/state/pafl';

describe('togglePafl (console default: one at a time)', () => {
  it('lights the pressed channel and clears the others', () => {
    const st = defaultAppState();
    expect(togglePafl(st, 2)).toBe(true);
    expect(paflChannels(st)).toEqual([2]);
    expect(togglePafl(st, 5)).toBe(true);
    expect(paflChannels(st)).toEqual([5]);
  });
  it('pressing the lit key again clears it', () => {
    const st = defaultAppState();
    togglePafl(st, 3);
    expect(togglePafl(st, 3)).toBe(false);
    expect(paflChannels(st)).toEqual([]);
  });
  it('ignores an unknown channel', () => {
    const st = defaultAppState();
    expect(togglePafl(st, 99)).toBe(false);
    expect(paflChannels(st)).toEqual([]);
  });
});

describe('togglePafl (additive)', () => {
  it('keys toggle independently', () => {
    const st = defaultAppState();
    st.ui.paflAdditive = true;
    togglePafl(st, 0);
    togglePafl(st, 4);
    expect(paflChannels(st)).toEqual([0, 4]);
    togglePafl(st, 0);
    expect(paflChannels(st)).toEqual([4]);
  });
  it('switching back to exclusive leaves existing keys until the next press', () => {
    const st = defaultAppState();
    st.ui.paflAdditive = true;
    togglePafl(st, 0);
    togglePafl(st, 1);
    st.ui.paflAdditive = false;
    expect(paflChannels(st)).toEqual([0, 1]);
    togglePafl(st, 7);
    expect(paflChannels(st)).toEqual([7]);
  });
});

describe('clearAllPafl', () => {
  it('clears every key', () => {
    const st = defaultAppState();
    st.ui.paflAdditive = true;
    togglePafl(st, 1);
    togglePafl(st, 9);
    clearAllPafl(st);
    expect(paflChannels(st)).toEqual([]);
  });
});
