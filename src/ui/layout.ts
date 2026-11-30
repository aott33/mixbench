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
  fxReturn: HTMLElement; // FX return strip, beside Main LR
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
  // FX return and Main LR share one panel so the 24 strips still fit at 1920 wide.
  const masters = el('region-masters', bottom);
  const fxReturn = el('region-fxret', masters);
  const master = el('region-master', masters);
  return { topbar, screen, screenKeys, chanStrip, mainMeter, eqStrip, rotary, surface, fxReturn, master };
}
