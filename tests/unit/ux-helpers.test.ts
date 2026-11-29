import { describe, expect, it } from 'vitest';
import { defaultAppState } from '../../src/state/model';
import { firstEmptyChannel } from '../../src/state/assign';
import { shouldShowQuietHint } from '../../src/ui/hints';
import { historyAction } from '../../src/ui/history-keys';
import { paflChipText } from '../../src/ui/surface/topbar';
import { dragPixelsForRange } from '../../src/ui/widgets/valuebox';
import { resetBlock } from '../../src/ui/screen/common';
import { defaultChannel } from '../../src/state/model';
import { relativeTime } from '../../src/ui/toast';

describe('firstEmptyChannel', () => {
  it('finds the first channel without a source, or -1', () => {
    const st = defaultAppState();
    expect(firstEmptyChannel(st)).toBe(0);
    st.mix.channels[0]!.source = 'pink';
    st.mix.channels[1]!.source = 'stem';
    expect(firstEmptyChannel(st)).toBe(2);
    for (const c of st.mix.channels) c.source = 'sine';
    expect(firstEmptyChannel(st)).toBe(-1);
  });
});

describe('quiet first play hint', () => {
  it('fires only with stems loaded and every stem gain at 0', () => {
    const st = defaultAppState();
    expect(shouldShowQuietHint(st)).toBe(false); // nothing loaded
    st.mix.channels[0]!.source = 'pink';
    expect(shouldShowQuietHint(st)).toBe(false); // test signals do not count
    st.mix.channels[1]!.source = 'stem';
    expect(shouldShowQuietHint(st)).toBe(true);
    st.mix.channels[1]!.preamp.gainDb = 12;
    expect(shouldShowQuietHint(st)).toBe(false);
  });
});

describe('undo/redo key mapping', () => {
  const k = (key: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) =>
    historyAction({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });
  it('maps Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z and Ctrl+Y', () => {
    expect(k('z', { ctrlKey: true })).toBe('undo');
    expect(k('Z', { metaKey: true })).toBe('undo');
    expect(k('z', { ctrlKey: true, shiftKey: true })).toBe('redo');
    expect(k('Z', { metaKey: true, shiftKey: true })).toBe('redo');
    expect(k('y', { ctrlKey: true })).toBe('redo');
    expect(k('z')).toBeNull();
    expect(k('z', { ctrlKey: true, altKey: true })).toBeNull();
    expect(k('x', { ctrlKey: true })).toBeNull();
  });
});

describe('PAFL chip text', () => {
  it('names one channel, counts several, empty when none', () => {
    const st = defaultAppState();
    expect(paflChipText(st)).toBe('');
    st.mix.channels[2]!.pafl = true;
    st.mix.channels[2]!.name = 'Lead Vox';
    expect(paflChipText(st)).toBe('PAFL: Lead Vox');
    st.mix.channels[5]!.pafl = true;
    st.mix.channels[7]!.pafl = true;
    expect(paflChipText(st)).toBe('PAFL: 3 channels');
  });
});

describe('value-box drag distance', () => {
  it('needs about 400 to 500 px for wide ranges and less for short lists', () => {
    expect(dragPixelsForRange({ min: 0, max: 60, step: 1, scale: 'lin' })).toBe(480); // Gain
    expect(dragPixelsForRange({ min: -24, max: 24, step: 1, scale: 'lin' })).toBe(384); // Trim
    expect(dragPixelsForRange({ min: 0, max: 18, step: 0.5, scale: 'lin' })).toBe(288); // Comp gain
    expect(dragPixelsForRange({ min: 20, max: 2000, step: 0.03, scale: 'log' })).toBe(450); // HPF freq
    expect(dragPixelsForRange({ min: 1, max: 100, step: 1, scale: 'lin', values: [1, 2, 3, 4, 6, 8, 10, 20, 100] })).toBe(216);
    // 50 px of drag on Gain moves about 6 dB, not 16.
    expect((50 / dragPixelsForRange({ min: 0, max: 60, step: 1, scale: 'lin' })) * 60).toBeCloseTo(6.25, 2);
  });
});

describe('resetBlock', () => {
  it('resets one block to defaults and leaves the rest', () => {
    const st = defaultAppState();
    const c = st.mix.channels[3]!;
    c.hpf = { on: true, freq: 300, slope: 24 };
    c.comp.thresholdDb = -20;
    c.name = 'Keys';
    resetBlock(st, 3, 'hpf');
    expect(c.hpf).toEqual(defaultChannel(3).hpf);
    expect(c.comp.thresholdDb).toBe(-20);
    expect(c.name).toBe('Keys');
    resetBlock(st, 3, 'comp');
    expect(c.comp).toEqual(defaultChannel(3).comp);
    resetBlock(st, 99, 'peq'); // no such channel: no throw
  });
});

describe('relativeTime', () => {
  it('rounds to the nearest unit', () => {
    const now = 1_000_000_000;
    expect(relativeTime(now, now)).toBe('just now');
    expect(relativeTime(now - 30_000, now)).toBe('just now');
    expect(relativeTime(now - 2 * 60_000, now)).toBe('2 min ago');
    expect(relativeTime(now - 59 * 60_000, now)).toBe('59 min ago');
    expect(relativeTime(now - 3 * 3_600_000, now)).toBe('3 hr ago');
    expect(relativeTime(now - 26 * 3_600_000, now)).toBe('1 day ago');
    expect(relativeTime(now - 72 * 3_600_000, now)).toBe('3 days ago');
  });
});
