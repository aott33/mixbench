import { describe, expect, it } from 'vitest';
import { defaultAppState, VIEW_MODES } from '../../src/state/model';
import {
  canExpandGraph,
  isViewMode,
  loadViewMode,
  nextViewMode,
  saveViewMode,
  VIEW_MODE_KEY,
  viewModeClass,
} from '../../src/ui/viewmode';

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

describe('view mode', () => {
  it('defaults to balanced with the graph collapsed', () => {
    const ui = defaultAppState().ui;
    expect(ui.viewMode).toBe('balanced');
    expect(ui.graphExpanded).toBe(false);
  });

  it('V cycles balanced -> mix -> process -> balanced', () => {
    expect(nextViewMode('balanced')).toBe('mix');
    expect(nextViewMode('mix')).toBe('process');
    expect(nextViewMode('process')).toBe('balanced');
    // Every mode is reachable in one full cycle.
    let m = VIEW_MODES[0]!;
    const seen = new Set([m]);
    for (let i = 0; i < VIEW_MODES.length - 1; i++) seen.add((m = nextViewMode(m)));
    expect(seen.size).toBe(VIEW_MODES.length);
  });

  it('validates stored values', () => {
    expect(isViewMode('mix')).toBe(true);
    expect(isViewMode('Mix')).toBe(false);
    expect(isViewMode(null)).toBe(false);
    expect(isViewMode(3)).toBe(false);
  });

  it('maps to a root class per mode', () => {
    expect(viewModeClass('process')).toBe('mode-process');
    expect(new Set(VIEW_MODES.map(viewModeClass)).size).toBe(VIEW_MODES.length);
  });

  it('round-trips through storage and ignores junk', () => {
    const s = fakeStorage();
    expect(loadViewMode(s)).toBeNull();
    expect(saveViewMode('process', s)).toBe(true);
    expect(s.data[VIEW_MODE_KEY]).toBe('process');
    expect(loadViewMode(s)).toBe('process');
    expect(loadViewMode(fakeStorage({ [VIEW_MODE_KEY]: 'sideways' }))).toBeNull();
  });

  it('survives a storage that throws or is missing', () => {
    const throwing = {
      getItem: (): string | null => {
        throw new Error('blocked');
      },
      setItem: (): void => {
        throw new Error('blocked');
      },
    };
    expect(loadViewMode(throwing)).toBeNull();
    expect(saveViewMode('mix', throwing)).toBe(false);
    expect(loadViewMode(null)).toBeNull();
    expect(saveViewMode('mix', null)).toBe(false);
  });

  it('only the PEQ and Comp graphs expand', () => {
    expect(canExpandGraph('peq')).toBe(true);
    expect(canExpandGraph('comp')).toBe(true);
    expect(canExpandGraph('preamp')).toBe(false);
    expect(canExpandGraph('gate')).toBe(false);
    expect(canExpandGraph('library')).toBe(false);
  });
});
