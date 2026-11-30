import { describe, expect, it } from 'vitest';
import { defaultAppState } from '../../src/state/model';
import { chainBlockForTab, chainBlockOut, CHAIN_BLOCKS, sourceWord } from '../../src/ui/screen/chain';
import { metersLayout } from '../../src/ui/meters/meters';
import { ledColour, litLeds, MAIN_LEDS } from '../../src/ui/meters/mainmeter';
import { paramFraction } from '../../src/ui/screen/tab-peq';
import { SCREEN_KEYS } from '../../src/ui/screenkeys/screenkeys';

describe('chain column', () => {
  it('lists the blocks in signal order with the page keys', () => {
    expect(CHAIN_BLOCKS.map((b) => b.id)).toEqual(['overview', 'name', 'source', 'hpf', 'gate', 'insert', 'peq', 'comp', 'pan']);
    expect(CHAIN_BLOCKS.filter((b) => b.tab).map((b) => b.key)).toEqual(['O', undefined, 'Q', 'W', 'E', 'R', 'T']);
  });
  it('maps pages to blocks (Library has none)', () => {
    expect(chainBlockForTab('preamp')).toBe('source');
    expect(chainBlockForTab('peq')).toBe('peq');
    expect(chainBlockForTab('overview')).toBe('overview');
    expect(chainBlockForTab('library')).toBeNull();
  });
  it('dims a block only when its processing is out', () => {
    const c = defaultAppState().mix.channels[0]!;
    expect(chainBlockOut(c, 'hpf')).toBe(true);
    expect(chainBlockOut(c, 'peq')).toBe(false);
    expect(chainBlockOut(c, 'source')).toBe(false);
    expect(chainBlockOut(c, 'pan')).toBe(false);
  });
  it('names sources', () => {
    expect(sourceWord('stem')).toBe('Stem');
    expect(sourceWord('none')).toBe('No source');
  });
});

describe('meters page layout', () => {
  it('shows Layer A only when no channel has a source', () => {
    const l = metersLayout(defaultAppState());
    expect(l.rows.map((r) => r.label)).toEqual(['Layer A']);
    expect(l.cells).toHaveLength(24);
    expect(l.cells[0]).toEqual({ channel: 0, x: 0, w: 1, row: 0 });
  });
  it('adds a layer once one of its channels has a source; skips empty slots', () => {
    const s = defaultAppState();
    s.mix.channels[30]!.source = 'stem';
    s.mix.layers[3]![0] = 5;
    s.mix.channels[5]!.source = 'stem';
    s.mix.layers[0]![2] = null;
    const l = metersLayout(s);
    expect(l.rows.map((r) => r.layer)).toEqual([0, 1, 3]);
    expect(l.cells.filter((c) => c.row === 0)).toHaveLength(23);
    expect(l.cells.filter((c) => c.row === 2)).toEqual([{ channel: 5, x: 0, w: 1, row: 2 }]);
  });
});

describe('Main LR LED ladder', () => {
  it('has Pk over the console ticks', () => {
    expect(MAIN_LEDS).toEqual(['pk', 12, 6, 3, 0, -3, -6, -9, -12, -16, -20, -40]);
  });
  it('lights LEDs up to the level, the hold LED, and Pk from the hold at -3 dBFS', () => {
    // -18 dBFS = meter 0, hold at -12 dBFS = meter +6.
    const lit = litLeds(0, -12, 6);
    expect(lit).toEqual([false, false, true, false, true, true, true, true, true, true, true, true]);
    expect(litLeds(-50, -50, -50).some(Boolean)).toBe(false);
    expect(litLeds(14, -2, 16)[0]).toBe(true); // Pk
    expect(litLeds(14, -2, 16)[1]).toBe(true); // +12
  });
  it('colours: red at Pk and +12, yellow 0..+6, green below', () => {
    const c = { red: 'r', yellow: 'y', green: 'g' };
    expect(ledColour('pk', c)).toBe('r');
    expect(ledColour(12, c)).toBe('r');
    expect(ledColour(6, c)).toBe('y');
    expect(ledColour(0, c)).toBe('y');
    expect(ledColour(-3, c)).toBe('g');
  });
});

describe('PEQ position bars', () => {
  it('fraction on linear and log scales', () => {
    expect(paramFraction({ min: -15, max: 15, scale: 'lin' }, 0)).toBe(0.5);
    expect(paramFraction({ min: -15, max: 15, scale: 'lin' }, 30)).toBe(1);
    expect(paramFraction({ min: 20, max: 20000, scale: 'log' }, 20)).toBe(0);
    expect(paramFraction({ min: 20, max: 20000, scale: 'log' }, 20000)).toBeCloseTo(1, 6);
    expect(paramFraction({ min: 20, max: 20000, scale: 'log' }, 632.5)).toBeCloseTo(0.5, 2);
  });
});

describe('screen keys', () => {
  it('Processing, Meters, FX, Scenes and Setup work; Processing and Routing are teal', () => {
    expect(SCREEN_KEYS.map((k) => k.label)).toEqual(['Processing', 'Routing', 'Meters', 'FX', 'Scenes', 'Setup', 'Utility', 'I/O']);
    expect(SCREEN_KEYS.filter((k) => k.page).map((k) => k.id)).toEqual(['processing', 'meters', 'fx', 'scenes', 'setup']);
    expect(SCREEN_KEYS.filter((k) => k.teal).map((k) => k.id)).toEqual(['processing', 'routing']);
  });
});
