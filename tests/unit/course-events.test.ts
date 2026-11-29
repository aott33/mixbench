import { describe, expect, it } from 'vitest';
import { defaultAppState } from '../../src/state/model';
import { diffEvents, mutedThenUnmuted, paflSeen, selectedChannels, visitedLayerAndBack, type LessonEvent } from '../../src/course/events';

describe('diffEvents', () => {
  it('reports Sel, layer, mute and PAFL changes, nothing else', () => {
    const a = defaultAppState();
    const b = structuredClone(a);
    b.ui.selected = 3;
    b.ui.layer = 1;
    b.mix.channels[2]!.mute = true;
    b.mix.channels[5]!.pafl = true;
    b.mix.channels[7]!.fader = 0.5; // not an event
    b.ui.tab = 'hpf'; // not an event
    expect(diffEvents(a, b)).toEqual([
      { type: 'sel', ch: 3 },
      { type: 'layer', layer: 1 },
      { type: 'mute', ch: 2, on: true },
      { type: 'pafl', ch: 5, on: true },
    ]);
  });
  it('is empty for identical states', () => {
    const a = defaultAppState();
    expect(diffEvents(a, structuredClone(a))).toEqual([]);
  });
});

describe('event queries', () => {
  const ev = (...list: LessonEvent[]): LessonEvent[] => list;

  it('selectedChannels counts distinct channels', () => {
    expect(selectedChannels(ev({ type: 'sel', ch: 1 }, { type: 'sel', ch: 1 }, { type: 'sel', ch: 4 }))).toEqual([1, 4]);
  });
  it('visitedLayerAndBack needs another layer and then A', () => {
    expect(visitedLayerAndBack(ev({ type: 'layer', layer: 1 }))).toBe(false);
    expect(visitedLayerAndBack(ev({ type: 'layer', layer: 0 }, { type: 'layer', layer: 0 }))).toBe(false);
    expect(visitedLayerAndBack(ev({ type: 'layer', layer: 1 }, { type: 'layer', layer: 0 }))).toBe(true);
    expect(visitedLayerAndBack(ev({ type: 'layer', layer: 2 }, { type: 'sel', ch: 0 }, { type: 'layer', layer: 0 }))).toBe(true);
  });
  it('mutedThenUnmuted needs the same channel on then off', () => {
    expect(mutedThenUnmuted(ev({ type: 'mute', ch: 1, on: true }))).toBe(false);
    expect(mutedThenUnmuted(ev({ type: 'mute', ch: 1, on: false }))).toBe(false);
    expect(mutedThenUnmuted(ev({ type: 'mute', ch: 1, on: true }, { type: 'mute', ch: 2, on: false }))).toBe(false);
    expect(mutedThenUnmuted(ev({ type: 'mute', ch: 1, on: true }, { type: 'mute', ch: 1, on: false }))).toBe(true);
  });
  it('paflSeen looks for PAFL on for that channel', () => {
    expect(paflSeen(ev({ type: 'pafl', ch: 15, on: true }), 15)).toBe(true);
    expect(paflSeen(ev({ type: 'pafl', ch: 15, on: false }), 15)).toBe(false);
    expect(paflSeen(ev({ type: 'pafl', ch: 3, on: true }), 15)).toBe(false);
  });
});
