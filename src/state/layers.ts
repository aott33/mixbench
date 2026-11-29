// Fader layers as data: 6 layers (A-F) of 24 strip slots, each holding an input
// channel id or null (an unassigned slot). Pure; unit tested. The surface reads
// the current layer's slots to decide which channel each strip shows, so a
// preset or import can recreate a real console's layer split by setting
// mix.layers. No import from model.ts so the two files stay cycle-free;
// callers pass NUM_CHANNELS.

export const NUM_LAYERS = 6;
export const STRIPS_PER_LAYER = 24;
export const LAYER_NAMES: readonly string[] = ['A', 'B', 'C', 'D', 'E', 'F'];

/** One layer: STRIPS_PER_LAYER entries, each a channel id (0-based) or null. */
export type LayerSlots = Array<number | null>;
export type Layers = LayerSlots[];

/** Index of a layer, 0 (A) to NUM_LAYERS - 1 (F). */
export type LayerIndex = number;

/**
 * Factory layout: A = channels 1-24, B = 25-48, C-F empty. With fewer channels
 * than two full layers the tail of B is left null.
 */
export function defaultLayers(numChannels: number): Layers {
  const layers: Layers = [];
  for (let l = 0; l < NUM_LAYERS; l++) {
    const slots: LayerSlots = [];
    for (let s = 0; s < STRIPS_PER_LAYER; s++) {
      const id = l * STRIPS_PER_LAYER + s;
      slots.push(l < 2 && id < numChannels ? id : null);
    }
    layers.push(slots);
  }
  return layers;
}

export function layerName(layer: LayerIndex): string {
  return LAYER_NAMES[layer] ?? String(layer + 1);
}

/** Clamp to a valid layer index. */
export function clampLayer(layer: number): LayerIndex {
  if (!Number.isFinite(layer)) return 0;
  return Math.min(NUM_LAYERS - 1, Math.max(0, Math.trunc(layer)));
}

/** Channel id in a slot, or null when the slot is empty or out of range. */
export function channelAt(layers: Layers, layer: LayerIndex, slot: number): number | null {
  return layers[layer]?.[slot] ?? null;
}

/** Slot index of a channel on a layer, or -1 when it is not on that layer. */
export function slotOf(layers: Layers, layer: LayerIndex, channel: number): number {
  return layers[layer]?.indexOf(channel) ?? -1;
}

/** First layer/slot that holds the channel, or null when it is on no layer. */
export function findChannel(layers: Layers, channel: number): { layer: LayerIndex; slot: number } | null {
  for (let l = 0; l < layers.length; l++) {
    const slot = layers[l]!.indexOf(channel);
    if (slot >= 0) return { layer: l, slot };
  }
  return null;
}

/**
 * Short range label for a layer key: "1-24" for contiguous slots, "1, 5, 9" style
 * when sparse (first three plus an ellipsis), "—" when empty.
 */
export function layerRangeLabel(slots: LayerSlots): string {
  const ids = slots.filter((s): s is number => s !== null);
  if (ids.length === 0) return '—';
  const first = ids[0]!;
  const last = ids[ids.length - 1]!;
  const contiguous = ids.every((id, i) => id === first + i);
  if (contiguous) return ids.length === 1 ? String(first + 1) : `${first + 1}-${last + 1}`;
  const shown = ids.slice(0, 3).map((id) => id + 1);
  return shown.join(',') + (ids.length > 3 ? '…' : '');
}

/**
 * Slot of the next assigned strip on the layer in direction dir (+1 / -1),
 * starting after `from` (pass -1 to search from the start). Returns -1 when
 * there is none. Does not wrap.
 */
export function nextAssignedSlot(slots: LayerSlots, from: number, dir: 1 | -1): number {
  let i = from + dir;
  while (i >= 0 && i < slots.length) {
    if (slots[i] !== null && slots[i] !== undefined) return i;
    i += dir;
  }
  return -1;
}

/** True when the value is a well-formed layers array (for import validation). */
export function isValidLayers(v: unknown, numChannels: number): v is Layers {
  if (!Array.isArray(v) || v.length !== NUM_LAYERS) return false;
  return v.every(
    (slots) =>
      Array.isArray(slots) &&
      slots.length === STRIPS_PER_LAYER &&
      slots.every((s) => s === null || (Number.isInteger(s) && s >= 0 && s < numChannels)),
  );
}

/** Deep copy so callers can mutate without touching the source. */
export function cloneLayers(layers: Layers): Layers {
  return layers.map((slots) => slots.slice());
}
