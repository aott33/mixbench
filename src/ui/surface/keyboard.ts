// Global keyboard shortcuts (see SPEC "Accessibility and input").
// 1-8 select strip in bank, Q/W/E/R/T tabs, M mute, S PAFL, Space play/pause, [ ] bank.
import type { UiContext } from '../context';
import type { ScreenTab } from '../../state/model';

const TAB_KEYS: Record<string, ScreenTab> = {
  q: 'preamp',
  w: 'gate',
  e: 'peq',
  r: 'comp',
  t: 'library',
};

function isTextTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export function installKeyboard(ctx: UiContext): () => void {
  const { store, engine } = ctx;

  const onKey = (ev: KeyboardEvent): void => {
    if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (isTextTarget(ev.target)) return;
    const key = ev.key;

    if (key >= '1' && key <= '8' && !ev.shiftKey) {
      const i = key.charCodeAt(0) - '1'.charCodeAt(0);
      store.update((d) => (d.ui.selected = d.ui.bank * 8 + i));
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
        store.update((d) => {
          const ch = d.mix.channels[d.ui.selected];
          if (ch) ch.pafl = !ch.pafl;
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
      case '[':
        store.update((d) => (d.ui.bank = 0));
        break;
      case ']':
        store.update((d) => (d.ui.bank = 1));
        break;
      default:
        return;
    }
    ev.preventDefault();
  };

  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
