import { describe, expect, it } from 'vitest';
import { assignSlot, defaultLayer, defaultLayers, isLayerSlot, sanitizeLayers, STRIPS_PER_LAYER } from '../../src/state/layers';
import { assignLayerSlot, layerEquals, pasteLayer, resetLayer, resetSlots } from '../../src/state/layeredit';
import { defaultAppState, NUM_CHANNELS } from '../../src/state/model';
import { applyPreset, BLANK_48, presetLayer, WORSHIP_24 } from '../../src/state/presets';
import type { DeskPreset } from '../../src/presets/worship24';
import { exportMix, importMix } from '../../src/state/serialize';
import { restore, snapshot } from '../../src/state/persist';
import { Store } from '../../src/state/store';
import { addScene, sceneDiffers } from '../../src/state/scenes';
import { endScenario, startScenario } from '../../src/scenarios/controller';

describe('assigning strips', () => {
  it('puts a channel on a slot, and a channel may sit on several layers', () => {
    const st = defaultAppState();
    expect(assignLayerSlot(st, 0, 0, 29)).toBe(true); // layer A strip 1 -> channel 30
    expect(assignLayerSlot(st, 2, 5, 29)).toBe(true); // and layer C strip 6
    expect(st.mix.layers[0]![0]).toBe(29);
    expect(st.mix.layers[2]![5]).toBe(29);
    expect(st.mix.layers[1]![5]).toBe(29); // still on B as well
    expect(assignLayerSlot(st, 0, 1, null)).toBe(true);
    expect(st.mix.layers[0]![1]).toBeNull();
  });

  it('refuses out-of-range layers, slots and channels', () => {
    const st = defaultAppState();
    const before = structuredClone(st.mix.layers);
    expect(assignLayerSlot(st, 6, 0, 1)).toBe(false);
    expect(assignLayerSlot(st, 0, STRIPS_PER_LAYER, 1)).toBe(false);
    expect(assignLayerSlot(st, 0, -1, 1)).toBe(false);
    expect(assignLayerSlot(st, 0, 0, NUM_CHANNELS)).toBe(false);
    expect(assignLayerSlot(st, 0, 0, 1.5)).toBe(false);
    expect(assignSlot(st.mix.layers, 0, 0, -1, NUM_CHANNELS)).toBe(false);
    expect(st.mix.layers).toEqual(before);
    expect(isLayerSlot(null, 48)).toBe(true);
    expect(isLayerSlot(47, 48)).toBe(true);
    expect(isLayerSlot('3', 48)).toBe(false);
  });

  it('is one undo step per change, and undo restores the slot', () => {
    let t = 0;
    const store = new Store(defaultAppState(), { now: () => (t += 10) });
    store.update((d) => void assignLayerSlot(d, 0, 0, 29), { coalesce: false });
    store.update((d) => void assignLayerSlot(d, 0, 0, 30), { coalesce: false });
    expect(store.historyLength).toBe(2);
    store.undo();
    expect(store.get().mix.layers[0]![0]).toBe(29);
    store.undo();
    expect(store.get().mix.layers[0]![0]).toBe(0);
    store.redo();
    expect(store.get().mix.layers[0]![0]).toBe(29);
  });
});

describe('reset, copy and paste', () => {
  it('Reset layer goes back to the factory slots of that layer only', () => {
    const st = defaultAppState();
    assignLayerSlot(st, 0, 3, 40);
    assignLayerSlot(st, 3, 0, 2);
    expect(layerEquals(st.mix.layers[0], resetSlots(st, 0))).toBe(false);
    resetLayer(st, 0);
    expect(st.mix.layers[0]).toEqual(defaultLayer(0, NUM_CHANNELS));
    expect(st.mix.layers[3]![0]).toBe(2);
    resetLayer(st, 3);
    expect(st.mix.layers).toEqual(defaultLayers(NUM_CHANNELS));
    expect(resetLayer(st, 9)).toBe(false);
  });

  it("Reset layer uses the desk preset's layers when it defines them", () => {
    const preset: DeskPreset = {
      ...BLANK_48,
      id: 'test-layers',
      channels: [{ ch: 1, name: 'Kick', color: '#ff0000' }],
      layers: [[3, null, 1], undefined as never, [48, 49]],
    };
    expect(presetLayer(preset, 0, NUM_CHANNELS).slice(0, 4)).toEqual([2, null, 0, 3]); // the rest keeps factory slots
    expect(presetLayer(preset, 1, NUM_CHANNELS)).toEqual(defaultLayer(1, NUM_CHANNELS));
    expect(presetLayer(preset, 2, NUM_CHANNELS).slice(0, 3)).toEqual([47, null, null]); // 49 is out of range
    const st = defaultAppState();
    applyPreset(st, preset);
    expect(st.mix.layers[0]!.slice(0, 3)).toEqual([2, null, 0]);
    // The shipped presets define no layers and leave the user's layers alone.
    assignLayerSlot(st, 0, 0, 10);
    applyPreset(st, WORSHIP_24);
    expect(st.mix.layers[0]![0]).toBe(10);
    expect(resetSlots(st, 0)).toEqual(defaultLayer(0, NUM_CHANNELS));
  });

  it('Paste layer copies the slots, emptying any it cannot read', () => {
    const st = defaultAppState();
    const copied = st.mix.layers[1]!.slice();
    pasteLayer(st, 4, copied);
    expect(st.mix.layers[4]).toEqual(st.mix.layers[1]);
    pasteLayer(st, 5, [5, 99, null, 7]);
    expect(st.mix.layers[5]!.slice(0, 5)).toEqual([5, null, null, 7, null]);
    expect(st.mix.layers[5]).toHaveLength(STRIPS_PER_LAYER);
  });
});

describe('layers are part of the mix', () => {
  const edited = () => {
    const st = defaultAppState();
    assignLayerSlot(st, 0, 0, 29);
    assignLayerSlot(st, 2, 7, 3);
    return st;
  };

  it('round-trip through a mix file', () => {
    const st = edited();
    const res = importMix(JSON.parse(JSON.stringify(exportMix(st))), defaultAppState());
    expect(res.state.mix.layers).toEqual(st.mix.layers);
    expect(res.warnings).toEqual([]);
  });

  it('round-trip through autosave, with the shown layer', () => {
    const st = edited();
    st.ui.layer = 2;
    const res = restore(JSON.parse(JSON.stringify(snapshot(st))), defaultAppState());
    expect(res.state.mix.layers).toEqual(st.mix.layers);
    expect(res.state.ui.layer).toBe(2);
  });

  it('are stored in scenes, and a changed layer marks the scene as changed', () => {
    const st = edited();
    const scene = addScene([], exportMix(st), undefined, () => new Date(0))!;
    expect(scene.mix.mix.layers).toEqual(st.mix.layers);
    expect(sceneDiffers(st, scene)).toBe(false);
    assignLayerSlot(st, 0, 0, 0);
    expect(sceneDiffers(st, scene)).toBe(true);
  });

  it('old files with no layers, or damaged ones, still load', () => {
    const old = { app: 'mixbench', kind: 'mix', version: 1, mix: { channels: [], main: { fader: 0.75, mute: false } }, stems: {} };
    expect(importMix(old, defaultAppState()).state.mix.layers).toEqual(defaultLayers(NUM_CHANNELS));
    expect(sanitizeLayers(undefined, NUM_CHANNELS)).toBeNull();
    const r = sanitizeLayers([[1, 2], null, [], [5, 'x', 6]], NUM_CHANNELS)!;
    expect(r.fixed).toBe(true);
    expect(r.layers).toHaveLength(6);
    expect(r.layers[0]!.slice(0, 3)).toEqual([1, 2, null]);
    expect(r.layers[1]).toEqual(defaultLayer(1, NUM_CHANNELS));
    expect(r.layers[2]!.every((s) => s === null)).toBe(true);
    expect(r.layers[3]!.slice(0, 3)).toEqual([5, null, 6]);
    expect(r.layers[4]).toEqual(defaultLayer(4, NUM_CHANNELS));
    expect(sanitizeLayers(defaultLayers(NUM_CHANNELS), NUM_CHANNELS)).toEqual({ layers: defaultLayers(NUM_CHANNELS), fixed: false });
  });

  it('a practice scenario allows layer edits and Stop gives the layers back with the rest of the mix', () => {
    const store = new Store(defaultAppState());
    startScenario(store, { state: { id: 'hot-inputs', origin: 'practice', target: null, stemId: null, faults: [], room: null, seed: 1 } });
    store.update((d) => void assignLayerSlot(d, 0, 0, 29), { coalesce: false });
    expect(store.get().mix.layers[0]![0]).toBe(29);
    endScenario(store);
    expect(store.get().mix.layers[0]![0]).toBe(0);
  });
});
