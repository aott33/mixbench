// Page skeleton. Modules mount into these regions.
export interface LayoutRegions {
  topbar: HTMLElement;
  screen: HTMLElement; // touchscreen
  screenKeys: HTMLElement; // keys under the touchscreen
  chanStrip: HTMLElement; // selected-channel knobs left of the screen
  mainMeter: HTMLElement; // Main L/R meter column
  eqStrip: HTMLElement; // PEQ knobs right of the screen
  rotary: HTMLElement; // touch-and-turn knob at the right end of the screen keys
  surface: HTMLElement; // layer keys and strips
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
  const chanStrip = el('region-chan', middle);
  const screenCol = el('region-screen-col', middle);
  const screen = el('region-screen', screenCol);
  const foot = el('region-screen-foot', screenCol);
  const screenKeys = el('region-screenkeys', foot);
  const rotary = el('region-rotary', foot);
  const mainMeter = el('region-mainmeter', middle);
  const right = el('region-right', middle);
  const eqStrip = el('region-eq', right);
  const bottom = el('region-bottom', root);
  const surface = el('region-surface', bottom);
  const master = el('region-master', bottom);
  return { topbar, screen, screenKeys, chanStrip, mainMeter, eqStrip, rotary, surface, master };
}
