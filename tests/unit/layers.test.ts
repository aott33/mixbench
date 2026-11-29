import { describe, expect, it } from 'vitest';
import {
  channelAt,
  clampLayer,
  cloneLayers,
  defaultLayers,
  findChannel,
  isValidLayers,
  layerName,
  layerRangeLabel,
  nextAssignedSlot,
  NUM_LAYERS,
  slotOf,
  STRIPS_PER_LAYER,
} from '../../src/state/layers';
import { defaultAppState, NUM_CHANNELS } from '../../src/state/model';
import { selectSlot, stepLayer, stepSelection } from '../../src/ui/surface/keyboard';

describe('defaultLayers', () => {
  it('has 6 layers of 24 slots: A = 1-24, B = 25-48, C-F empty', () => {
    const l = defaultLayers(NUM_CHANNELS);
    expect(NUM_LAYERS).toBe(6);
    expect(STRIPS_PER_LAYER).toBe(24);
    expect(NUM_CHANNELS).toBe(48);
    expect(l).toHaveLength(6);
    for (const slots of l) expect(slots).toHaveLength(24);
    expect(l[0]).toEqual(Array.from({ length: 24 }, (_, i) => i));
    expect(l[1]).toEqual(Array.from({ length: 24 }, (_, i) => 24 + i));
    for (let k = 2; k < 6; k++) expect(l[k]!.every((s) => s === null)).toBe(true);
  });
  it('leaves the tail of B empty with fewer channels', () => {
    const l = defaultLayers(30);
    expect(l[1]!.slice(0, 6)).toEqual([24, 25, 26, 27, 28, 29]);
    expect(l[1]!.slice(6).every((s) => s === null)).toBe(true);
  });
  it('is part of the default app state', () => {
    const st = defaultAppState();
    expect(st.mix.layers).toEqual(defaultLayers(NUM_CHANNELS));
    expect(st.ui.layer).toBe(0);
    expect(st.mix.channels).toHaveLength(48);
  });
});

describe('lookups', () => {
  const l = defaultLayers(NUM_CHANNELS);
  it('channelAt / slotOf / findChannel agree', () => {
    expect(channelAt(l, 0, 0)).toBe(0);
    expect(channelAt(l, 1, 3)).toBe(27);
    expect(channelAt(l, 2, 0)).toBeNull();
    expect(channelAt(l, 9, 0)).toBeNull();
    expect(channelAt(l, 0, 99)).toBeNull();
    expect(slotOf(l, 1, 27)).toBe(3);
    expect(slotOf(l, 0, 27)).toBe(-1);
    expect(findChannel(l, 27)).toEqual({ layer: 1, slot: 3 });
    expect(findChannel(l, 999)).toBeNull();
  });
  it('names and clamps layers', () => {
    expect([0, 1, 2, 3, 4, 5].map(layerName)).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
    expect(clampLayer(-1)).toBe(0);
    expect(clampLayer(6)).toBe(5);
    expect(clampLayer(2.7)).toBe(2);
    expect(clampLayer(NaN)).toBe(0);
  });
  it('range labels', () => {
    expect(layerRangeLabel(l[0]!)).toBe('1-24');
    expect(layerRangeLabel(l[1]!)).toBe('25-48');
    expect(layerRangeLabel(l[5]!)).toBe('—');
    expect(layerRangeLabel([4, null, null])).toBe('5');
    expect(layerRangeLabel([0, 4, 8, 12, null])).toBe('1,5,9…');
    expect(layerRangeLabel([0, 4, null])).toBe('1,5');
  });
  it('nextAssignedSlot skips empty slots and does not wrap', () => {
    const slots = [null, 3, null, null, 7, null];
    expect(nextAssignedSlot(slots, -1, 1)).toBe(1);
    expect(nextAssignedSlot(slots, 1, 1)).toBe(4);
    expect(nextAssignedSlot(slots, 4, 1)).toBe(-1);
    expect(nextAssignedSlot(slots, 6, -1)).toBe(4);
    expect(nextAssignedSlot(slots, 1, -1)).toBe(-1);
  });
  it('validates imported layers', () => {
    expect(isValidLayers(l, NUM_CHANNELS)).toBe(true);
    expect(isValidLayers(cloneLayers(l), NUM_CHANNELS)).toBe(true);
    expect(isValidLayers(l.slice(0, 5), NUM_CHANNELS)).toBe(false);
    const bad = cloneLayers(l);
    bad[0]![0] = 48;
    expect(isValidLayers(bad, NUM_CHANNELS)).toBe(false);
    const short = cloneLayers(l);
    short[2]!.pop();
    expect(isValidLayers(short, NUM_CHANNELS)).toBe(false);
    expect(isValidLayers(null, NUM_CHANNELS)).toBe(false);
  });
  it('cloneLayers is deep', () => {
    const c = cloneLayers(l);
    c[0]![0] = 5;
    expect(l[0]![0]).toBe(0);
  });
});

describe('keyboard selection helpers', () => {
  it('1-8 select slots of the current layer; empty slots are ignored', () => {
    const st = defaultAppState();
    selectSlot(st, 4);
    expect(st.ui.selected).toBe(4);
    st.ui.layer = 1;
    selectSlot(st, 0);
    expect(st.ui.selected).toBe(24);
    st.ui.layer = 3; // empty layer
    selectSlot(st, 0);
    expect(st.ui.selected).toBe(24);
  });
  it(', and . step to the previous / next assigned strip without wrapping', () => {
    const st = defaultAppState();
    stepSelection(st, 1);
    expect(st.ui.selected).toBe(1);
    stepSelection(st, -1);
    stepSelection(st, -1);
    expect(st.ui.selected).toBe(0);
    st.ui.selected = 23;
    stepSelection(st, 1);
    expect(st.ui.selected).toBe(23);
    // Off-layer selection: step lands on the first / last strip of the layer.
    st.ui.layer = 1;
    stepSelection(st, 1);
    expect(st.ui.selected).toBe(24);
    st.ui.selected = 3;
    stepSelection(st, -1);
    expect(st.ui.selected).toBe(47);
    // Sparse layer: skips empty slots.
    st.mix.layers[2] = Array.from({ length: 24 }, (_, i) => (i === 2 ? 10 : i === 9 ? 11 : null));
    st.ui.layer = 2;
    st.ui.selected = 10;
    stepSelection(st, 1);
    expect(st.ui.selected).toBe(11);
  });
  it('[ and ] step layers A-F and clamp', () => {
    const st = defaultAppState();
    stepLayer(st, -1);
    expect(st.ui.layer).toBe(0);
    for (let i = 0; i < 7; i++) stepLayer(st, 1);
    expect(st.ui.layer).toBe(5);
  });
});
