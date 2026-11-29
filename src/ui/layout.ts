// Page skeleton. Surface and screen modules mount into these regions.
export interface LayoutRegions {
  topbar: HTMLElement; // transport, load stems, scene placeholder
  screen: HTMLElement; // touchscreen: tabs + selected channel processing
  rotary: HTMLElement; // touch-and-turn knob beside the screen
  surface: HTMLElement; // bank buttons + 8 strips
  master: HTMLElement; // Main LR strip
}

export function createLayout(root: HTMLElement): LayoutRegions {
  root.innerHTML = '';
  root.className = 'app';
  const el = (cls: string, parent: HTMLElement): HTMLElement => {
    const d = document.createElement('div');
    d.className = cls;
    parent.appendChild(d);
    return d;
  };
  const topbar = el('region-topbar', root);
  const middle = el('region-middle', root);
  const screen = el('region-screen', middle);
  const rotary = el('region-rotary', middle);
  const bottom = el('region-bottom', root);
  const surface = el('region-surface', bottom);
  const master = el('region-master', bottom);
  return { topbar, screen, rotary, surface, master };
}
