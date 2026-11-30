// Keyboard shortcuts sheet: More menu item or the ? key.
import { el, openModal } from './songs/modal';
import './shortcuts.css';

export const SHORTCUTS: ReadonlyArray<[keys: string[], what: string]> = [
  [['1 – 8'], 'Sel strip 1 to 8 of the layer'],
  [[',', '.'], 'Sel previous / next strip'],
  [['[', ']'], 'Previous / next layer'],
  [['Q', 'W', 'E', 'R', 'T'], 'Preamp, HPF, Gate, PEQ, Comp'],
  [['O'], 'Overview: 8 channels of the bank'],
  [['M'], 'Mute the selected channel'],
  [['S'], 'PAFL the selected channel'],
  [['Space'], 'Play / pause'],
  [['V'], 'Next view mode'],
  [['L'], 'Learn panel (Esc collapses it)'],
  [['F'], 'Expand the PEQ or Comp graph'],
  [['Esc'], 'Disarm Copy / Paste / Reset, collapse the graph'],
  [['Ctrl+Z', 'Ctrl+Shift+Z'], 'Undo, redo'],
  [['Ctrl+S'], 'Store the current scene (a new one if none)'],
  [['N'], 'Recall the next scene'],
  [['Arrows', 'Shift+Arrows'], 'Nudge the focused value, fine'],
  [['Double-click'], 'Reset a knob or fader; type a value'],
  [['Alt-click'], 'Reset a value'],
  [['?'], 'This sheet'],
];

let open = false;

export function openShortcuts(): void {
  if (open) return;
  open = true;
  const modal = openModal({ title: 'Keyboard shortcuts', testid: 'shortcuts', className: 'shortcuts-dialog' });
  const list = el('dl', 'shortcuts');
  for (const [keys, what] of SHORTCUTS) {
    const dt = el('dt');
    for (const k of keys) {
      if (dt.childElementCount) dt.append(' ');
      dt.appendChild(el('kbd', '', k));
    }
    list.append(dt, el('dd', '', what));
  }
  modal.body.appendChild(list);
  modal.foot.remove();
  modal.onClose(() => {
    open = false;
  });
}
