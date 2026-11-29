// Global keyboard shortcuts (SPEC "Accessibility and input"). Arrow keys belong to the rotary and faders.
import type { UiContext } from '../context';
import type { AppState, ScreenTab } from '../../state/model';
import { canExpandGraph, nextViewMode } from '../viewmode';
import { togglePafl } from '../../state/pafl';
import { channelAt, clampLayer, nextAssignedSlot, slotOf } from '../../state/layers';
import { openShortcuts } from '../shortcuts';

const TAB_KEYS: Record<string, ScreenTab> = {
  q: 'preamp',
  w: 'hpf',
  e: 'gate',
  r: 'peq',
  t: 'comp',
  // 'library' (Y) comes back with channel libraries in M3.
};

function isTextTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/** Select the channel in strip slot `slot` of the current layer, if assigned. */
export function selectSlot(d: AppState, slot: number): void {
  const id = channelAt(d.mix.layers, d.ui.layer, slot);
  if (id !== null) d.ui.selected = id;
}

/**
 * Move Sel to the previous / next assigned strip on the current layer. When the
 * selected channel is not on this layer, go to the first / last assigned strip.
 */
export function stepSelection(d: AppState, dir: 1 | -1): void {
  const slots = d.mix.layers[d.ui.layer];
  if (!slots) return;
  const cur = slotOf(d.mix.layers, d.ui.layer, d.ui.selected);
  const from = cur >= 0 ? cur : dir > 0 ? -1 : slots.length;
  const next = nextAssignedSlot(slots, from, dir);
  if (next >= 0) selectSlot(d, next);
}

export function stepLayer(d: AppState, dir: 1 | -1): void {
  d.ui.layer = clampLayer(d.ui.layer + dir);
}

export function installKeyboard(ctx: UiContext): () => void {
  const { store, engine } = ctx;

  const onKey = (ev: KeyboardEvent): void => {
    if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (isTextTarget(ev.target)) return;
    const key = ev.key;

    if (key >= '1' && key <= '8' && !ev.shiftKey) {
      const i = key.charCodeAt(0) - '1'.charCodeAt(0);
      store.update((d) => selectSlot(d, i));
      ev.preventDefault();
      return;
    }

    if (key === '?') {
      openShortcuts();
      ev.preventDefault();
      return;
    }

    if (key === 'Escape') {
      // Esc disarms Copy / Paste / Reset first, then collapses an expanded graph.
      const ui = store.get().ui;
      if (ui.armed !== null) {
        store.update((d) => (d.ui.armed = null), { history: false });
        ev.preventDefault();
        return;
      }
      if (!ui.graphExpanded) return;
      store.update((d) => (d.ui.graphExpanded = false));
      ev.preventDefault();
      return;
    }

    const lower = key.toLowerCase();
    const tab = TAB_KEYS[lower];
    if (tab && !ev.shiftKey) {
      store.update((d) => (d.ui.tab = tab));
      ev.preventDefault();
      return;
    }

    switch (lower) {
      case 'm':
        store.update((d) => {
          const ch = d.mix.channels[d.ui.selected];
          if (ch) ch.mute = !ch.mute;
        });
        break;
      case 's':
        // Console PAFL rule (one at a time unless ui.paflAdditive): see state/pafl.ts.
        store.update((d) => {
          togglePafl(d, d.ui.selected);
        });
        break;
      case ' ':
        // Spacebar on a focused button would also "click" it; we own this key.
        void (async () => {
          if (!engine.started) {
            try {
              await engine.start();
            } catch {
              return;
            }
          }
          store.update((d) => (d.transport.playing = !d.transport.playing));
        })();
        break;
      case 'v':
        store.update((d) => (d.ui.viewMode = nextViewMode(d.ui.viewMode)));
        break;
      case 'f':
        if (!canExpandGraph(store.get().ui.tab)) return;
        store.update((d) => (d.ui.graphExpanded = !d.ui.graphExpanded));
        break;
      case ',':
        store.update((d) => stepSelection(d, -1));
        break;
      case '.':
        store.update((d) => stepSelection(d, 1));
        break;
      case '[':
        store.update((d) => stepLayer(d, -1));
        break;
      case ']':
        store.update((d) => stepLayer(d, 1));
        break;
      default:
        return;
    }
    ev.preventDefault();
  };

  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
