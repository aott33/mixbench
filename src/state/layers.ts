// Fader layers: 6 layers (A-F) of 24 strip slots, each an input channel id or null. Pure.
//
// Slot encoding: a 0-based input channel id, or null for an empty strip. A channel may sit on
// more than one layer, or twice on one layer, as on the desk. To add another strip type later
// (an FX return, say), widen LayerSlot with an object such as { kind: 'fxret', n } and teach
// isLayerSlot / sanitizeLayers about it: numbers and null stay valid, so old saves still load.

export const NUM_LAYERS = 6;
export const STRIPS_PER_LAYER = 24;
export const LAYER_NAMES: readonly string[] = ['A', 'B', 'C', 'D', 'E', 'F'];

/** One strip slot: an input channel id (0-based) or null (empty). */
export type LayerSlot = number | null;
/** One layer: STRIPS_PER_LAYER entries, each a channel id (0-based) or null. */
export type LayerSlots = LayerSlot[];
export type Layers = LayerSlots[];

/** Index of a layer, 0 (A) to NUM_LAYERS - 1 (F). */
export type LayerIndex = number;

/**
 * Factory layout: A = channels 1-24, B = 25-48, C-F empty. With fewer channels
 * than two full layers the tail of B is left null.
 */
export function defaultLayers(numChannels: number): Layers {
  const layers: Layers = [];
  for (let l = 0; l < NUM_LAYERS; l++) layers.push(defaultLayer(l, numChannels));
  return layers;
}

/** Factory slots of one layer (see defaultLayers). */
export function defaultLayer(layer: LayerIndex, numChannels: number): LayerSlots {
  const slots: LayerSlots = [];
  for (let s = 0; s < STRIPS_PER_LAYER; s++) {
    const id = layer * STRIPS_PER_LAYER + s;
    slots.push(layer < 2 && id < numChannels ? id : null);
  }
  return slots;
}

/** True for a slot value this build understands: null or a channel id below numChannels. */
export function isLayerSlot(v: unknown, numChannels: number): v is LayerSlot {
  return v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < numChannels);
}

/**
 * Put a channel (or null to empty it) in one slot. Returns false and leaves the
 * table alone when the layer, slot or channel is out of range.
 */
export function assignSlot(layers: Layers, layer: LayerIndex, slot: number, channel: LayerSlot, numChannels: number): boolean {
  const slots = layers[layer];
  if (!slots || !Number.isInteger(slot) || slot < 0 || slot >= STRIPS_PER_LAYER) return false;
  if (!isLayerSlot(channel, numChannels)) return false;
  slots[slot] = channel;
  return true;
}

/**
 * Read a layers table from a file, keeping what is usable: a missing layer gets
 * its factory slots, a short layer is padded with empty slots, a long one is cut,
 * and a slot this build cannot read becomes empty. Returns null when the value
 * is not a table at all (the caller uses the factory layout). `fixed` is true
 * when anything had to change.
 */
export function sanitizeLayers(v: unknown, numChannels: number): { layers: Layers; fixed: boolean } | null {
  if (!Array.isArray(v)) return null;
  let fixed = v.length !== NUM_LAYERS;
  const layers: Layers = [];
  for (let l = 0; l < NUM_LAYERS; l++) {
    const raw: unknown = v[l];
    if (!Array.isArray(raw)) {
      if (raw !== undefined) fixed = true;
      layers.push(defaultLayer(l, numChannels));
      continue;
    }
    if (raw.length !== STRIPS_PER_LAYER) fixed = true;
    const slots: LayerSlots = [];
    for (let s = 0; s < STRIPS_PER_LAYER; s++) {
      const x: unknown = raw[s];
      if (isLayerSlot(x, numChannels)) slots.push(x);
      else {
        if (x !== undefined) fixed = true;
        slots.push(null);
      }
    }
    layers.push(slots);
  }
  return { layers, fixed };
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
      slots.every((s) => isLayerSlot(s, numChannels)),
  );
}

/** Deep copy so callers can mutate without touching the source. */
export function cloneLayers(layers: Layers): Layers {
  return layers.map((slots) => slots.slice());
}

// ---- Banks: the strips of a layer in groups of 8 (processing overview) --------

/** Strips per bank: the processing overview shows one bank at a time. */
export const BANK_SIZE = 8;
export const BANKS_PER_LAYER = STRIPS_PER_LAYER / BANK_SIZE;

export interface BankRef {
  layer: LayerIndex;
  /** 0 = strips 1-8, 1 = 9-16, 2 = 17-24. */
  bank: number;
}

/**
 * The bank that holds `channel`: on the shown layer when the channel is there,
 * else on the first layer that holds it, else the first bank of the shown layer.
 */
export function bankOf(layers: Layers, layer: LayerIndex, channel: number): BankRef {
  const here = slotOf(layers, layer, channel);
  if (here >= 0) return { layer, bank: Math.floor(here / BANK_SIZE) };
  const found = findChannel(layers, channel);
  if (found) return { layer: found.layer, bank: Math.floor(found.slot / BANK_SIZE) };
  return { layer: clampLayer(layer), bank: 0 };
}

/** The BANK_SIZE slots of a bank: channel ids or null for empty strips. */
export function bankSlots(layers: Layers, ref: BankRef): LayerSlots {
  const out: LayerSlots = [];
  for (let i = 0; i < BANK_SIZE; i++) out.push(channelAt(layers, ref.layer, ref.bank * BANK_SIZE + i));
  return out;
}

/** First assigned channel of a bank, or null when the bank is empty. */
export function firstInBank(layers: Layers, ref: BankRef): number | null {
  for (const id of bankSlots(layers, ref)) if (id !== null) return id;
  return null;
}
