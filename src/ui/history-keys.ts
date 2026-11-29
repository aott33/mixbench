// Undo / redo shortcuts: Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z and Ctrl+Y redo.
// Ignored while typing in a text field (the browser's own undo applies there).
import type { UiContext } from './context';
import { toast } from './toast';

function isTextTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/** Decide what a keydown means. Pure for unit tests. */
export function historyAction(e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): 'undo' | 'redo' | null {
  if (e.altKey || !(e.ctrlKey || e.metaKey)) return null;
  const k = e.key.toLowerCase();
  if (k === 'z') return e.shiftKey ? 'redo' : 'undo';
  if (k === 'y' && !e.shiftKey) return 'redo';
  return null;
}

export function installHistoryKeys(ctx: UiContext): () => void {
  const onKey = (ev: KeyboardEvent): void => {
    if (ev.defaultPrevented || isTextTarget(ev.target)) return;
    const action = historyAction(ev);
    if (!action) return;
    ev.preventDefault();
    const ok = action === 'undo' ? ctx.store.undo() : ctx.store.redo();
    if (!ok) toast(action === 'undo' ? 'Nothing to undo' : 'Nothing to redo', { duration: 1500, id: 'history' });
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
