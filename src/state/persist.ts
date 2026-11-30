// Autosave and restore of the working mix, stored as a validated mix file plus a few ui fields.
import { defaultChannel, defaultFx, VIEW_MODES, type AppState, type MixState, type ScreenTab, type ViewMode } from './model';
import { defaultLayers } from './layers';
import { exportMix, importMix, type ExportOptions, type ImportResult, type LoadedStem, type MixFile } from './serialize';
import { applyPreset, WORSHIP_24 } from './presets';
import { KEYS, PREFIX, writeJson } from './storage';
import { diffPaths } from './store';

export const SAVED_MIX_VERSION = 1;
export const AUTOSAVE_MS = 5000;

export interface SavedUi {
  selected: number;
  layer: number;
  tab: ScreenTab;
  viewMode: ViewMode;
}

export interface SavedMix {
  version: number;
  mix: MixFile;
  ui: SavedUi;
}

const TABS: readonly ScreenTab[] = ['preamp', 'hpf', 'gate', 'peq', 'comp', 'overview', 'library'];

/** The document written to storage. */
export function snapshot(state: Readonly<AppState>, opts: ExportOptions = {}): SavedMix {
  const { selected, layer, tab, viewMode } = state.ui;
  return { version: SAVED_MIX_VERSION, mix: exportMix(state, opts), ui: { selected, layer, tab, viewMode } };
}

function isRec(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Rebuild the app state from a saved document. Throws when the document is not
 * a saved Mixbench mix; repaired fields come back in `warnings` like an import.
 */
export function restore(raw: unknown, current: Readonly<AppState>, loadedStems: readonly LoadedStem[] = []): ImportResult {
  if (!isRec(raw) || !isRec(raw['mix'])) throw new Error('Saved mix could not be read.');
  const res = importMix(raw['mix'], current, loadedStems);
  const ui = isRec(raw['ui']) ? raw['ui'] : {};
  const n = res.state.mix.channels.length;
  const sel = ui['selected'];
  if (typeof sel === 'number' && Number.isInteger(sel) && sel >= 0 && sel < n) res.state.ui.selected = sel;
  const layer = ui['layer'];
  if (typeof layer === 'number' && Number.isInteger(layer) && layer >= 0 && layer < res.state.mix.layers.length) res.state.ui.layer = layer;
  if (TABS.includes(ui['tab'] as ScreenTab)) res.state.ui.tab = ui['tab'] as ScreenTab;
  if (VIEW_MODES.includes(ui['viewMode'] as ViewMode)) res.state.ui.viewMode = ui['viewMode'] as ViewMode;
  // A scenario is never saved; a restored mix never starts one (older saves have no such field either).
  res.state.scenario = null;
  return res;
}

/** Returned by readSavedMix for a save that is not even JSON; restore() rejects it like any bad document. */
export const UNREADABLE = 'unreadable';

/** The saved mix in storage, or null when there is none. Does not validate. */
export function readSavedMix(): unknown {
  try {
    const raw = localStorage.getItem(PREFIX + KEYS.mix);
    if (raw === null) return null;
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return UNREADABLE;
    }
  } catch {
    return null;
  }
}

export function writeSavedMix(doc: SavedMix): boolean {
  return writeJson(KEYS.mix, doc);
}

export interface AutosaveOptions {
  /** How often to look for changes. */
  intervalMs?: number;
  write?: (doc: SavedMix) => boolean;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (id: unknown) => void;
  /** Document (visibilitychange) and window (pagehide) to listen on; null in tests. */
  doc?: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'> | null;
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null;
  /**
   * The state to write (default: the store's). main.ts passes the scenario controller's stateToSave so a
   * running practice scenario or lesson setup writes the user's own mix.
   */
  source?: () => Readonly<AppState>;
}

export interface Autosave {
  /** Write now when something changed. Returns true when a write happened. */
  flush(): boolean;
  stop(): void;
}

interface StoreLike {
  get(): Readonly<AppState>;
  subscribe(l: (state: Readonly<AppState>, prev: Readonly<AppState>) => void): () => void;
}

/**
 * Save every `intervalMs` while the mix (or a saved ui field) changed, and when
 * the page is hidden or unloads. Nothing is written while nothing changed.
 */
export function installAutosave(store: StoreLike, exportOpts: ExportOptions, opts: AutosaveOptions = {}): Autosave {
  const write = opts.write ?? writeSavedMix;
  const every = opts.intervalMs ?? AUTOSAVE_MS;
  const setI = opts.setInterval ?? ((fn, ms) => setInterval(fn, ms));
  const clearI = opts.clearInterval ?? ((id) => clearInterval(id as ReturnType<typeof setInterval>));
  const doc = opts.doc === undefined ? (typeof document === 'undefined' ? null : document) : opts.doc;
  const win = opts.win === undefined ? (typeof window === 'undefined' ? null : window) : opts.win;
  const source = opts.source ?? (() => store.get());
  let dirty = false;
  const unsub = store.subscribe((st, prev) => {
    if (dirty) return;
    // Every update clones the state, so the mix is compared by value.
    if (diffPaths(st.mix, prev.mix).length > 0) dirty = true;
    else {
      const a = st.ui;
      const b = prev.ui;
      dirty = a.selected !== b.selected || a.layer !== b.layer || a.tab !== b.tab || a.viewMode !== b.viewMode;
    }
  });
  const flush = (): boolean => {
    if (!dirty) return false;
    dirty = false;
    return write(snapshot(source(), exportOpts));
  };
  const timer = setI(flush, every);
  const onHide = (): void => {
    if (!doc || doc.visibilityState === 'hidden') flush();
  };
  const onPageHide = (): void => void flush();
  doc?.addEventListener('visibilitychange', onHide);
  win?.addEventListener('pagehide', onPageHide);
  return {
    flush,
    stop() {
      unsub();
      clearI(timer);
      doc?.removeEventListener('visibilitychange', onHide);
      win?.removeEventListener('pagehide', onPageHide);
    },
  };
}

/**
 * "New mix": every channel back to the worship desk defaults (names, colours,
 * processing, faders, mute groups, layers) while the stems and test signals stay
 * on their channels so the audio keeps playing.
 */
export function newMix(draft: AppState): void {
  const n = draft.mix.channels.length;
  draft.mix.channels = draft.mix.channels.map((old) => {
    const ch = defaultChannel(old.id);
    ch.source = old.source;
    ch.stemId = old.stemId;
    ch.stereo = old.stereo;
    if (ch.source !== 'none') ch.fader = 0.75;
    return ch;
  });
  const main: MixState['main'] = { fader: 0.75, mute: false };
  draft.mix.main = main;
  draft.mix.fx = defaultFx();
  draft.mix.layers = defaultLayers(n);
  applyPreset(draft, WORSHIP_24);
}
