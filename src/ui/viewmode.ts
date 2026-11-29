// View mode helpers: cycling, parsing and per-viewer persistence.
// Pure apart from the storage helpers, which take the storage object so they
// can be unit-tested without a DOM.
import { VIEW_MODES, type ScreenTab, type ViewMode } from '../state/model';

export { VIEW_MODES };

export const VIEW_MODE_KEY = 'mixbench.viewMode';

export function isViewMode(v: unknown): v is ViewMode {
  return typeof v === 'string' && (VIEW_MODES as readonly string[]).includes(v);
}

/** V cycles balanced -> mix -> process -> balanced. */
export function nextViewMode(m: ViewMode): ViewMode {
  const i = VIEW_MODES.indexOf(m);
  return VIEW_MODES[(i + 1) % VIEW_MODES.length] ?? 'balanced';
}

export const VIEW_MODE_LABEL: Record<ViewMode, string> = {
  balanced: 'Balanced',
  mix: 'Mix',
  process: 'Process',
};

/** Class applied to the .app root for the current mode. */
export function viewModeClass(m: ViewMode): string {
  return `mode-${m}`;
}

/** Tabs whose main graph can be expanded to fill the screen. */
export function canExpandGraph(tab: ScreenTab): boolean {
  return tab === 'peq' || tab === 'comp';
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // access can throw in private windows / blocked site data
  }
}

/** Remembered mode for this viewer, or null when none / unreadable. */
export function loadViewMode(storage: StorageLike | null = defaultStorage()): ViewMode | null {
  try {
    const v = storage?.getItem(VIEW_MODE_KEY);
    return isViewMode(v) ? v : null;
  } catch {
    return null;
  }
}

export function saveViewMode(m: ViewMode, storage: StorageLike | null = defaultStorage()): boolean {
  try {
    storage?.setItem(VIEW_MODE_KEY, m);
    return !!storage;
  } catch {
    return false;
  }
}
