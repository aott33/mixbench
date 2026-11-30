// Layer edits on a store draft (Setup > Layers): assign a strip, reset a layer, paste a copied layer.
// Each is meant for one store.update(..., { coalesce: false }) so it is one undo step.
import type { AppState } from './model';
import { assignSlot, isLayerSlot, STRIPS_PER_LAYER, type LayerIndex, type LayerSlot, type LayerSlots } from './layers';
import { currentPreset, presetLayer } from './presets';

/** Show `channel` (0-based id, or null for an empty strip) on one strip of a layer. False when out of range. */
export function assignLayerSlot(draft: AppState, layer: LayerIndex, slot: number, channel: LayerSlot): boolean {
  return assignSlot(draft.mix.layers, layer, slot, channel, draft.mix.channels.length);
}

/** The slots a layer goes back to on Reset: the current desk preset's, else the factory layout. */
export function resetSlots(state: Readonly<AppState>, layer: LayerIndex): LayerSlots {
  return presetLayer(currentPreset(state.mix), layer, state.mix.channels.length);
}

/** Put a layer back to its reset slots. False when the layer is out of range. */
export function resetLayer(draft: AppState, layer: LayerIndex): boolean {
  if (!draft.mix.layers[layer]) return false;
  draft.mix.layers[layer] = resetSlots(draft, layer);
  return true;
}

/** Paste copied slots onto a layer; unreadable slots become empty. False when the layer is out of range. */
export function pasteLayer(draft: AppState, layer: LayerIndex, slots: readonly LayerSlot[]): boolean {
  if (!draft.mix.layers[layer]) return false;
  const n = draft.mix.channels.length;
  draft.mix.layers[layer] = Array.from({ length: STRIPS_PER_LAYER }, (_, i) => {
    const v = slots[i];
    return v !== undefined && isLayerSlot(v, n) ? v : null;
  });
  return true;
}

/** True when a layer already shows exactly these slots (keys that would change nothing stay dark). */
export function layerEquals(a: readonly LayerSlot[] | undefined, b: readonly LayerSlot[]): boolean {
  return a !== undefined && a.length === b.length && a.every((v, i) => v === b[i]);
}
