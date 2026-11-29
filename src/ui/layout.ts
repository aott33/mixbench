// Page skeleton. Surface and screen modules mount into these regions.
export interface LayoutRegions {
  topbar: HTMLElement; // transport, load stems, scene placeholder
  screen: HTMLElement; // touchscreen: title bar, chain column, selected channel processing
  screenKeys: HTMLElement; // screen keys under the touchscreen (Processing, Meters, ...)
  chanStrip: HTMLElement; // selected-channel knobs left of the screen (Gain, HPF, Gate, Comp, Pan)
  mainMeter: HTMLElement; // Main L/R LED meter column between the screen and the EQ knobs
  eqStrip: HTMLElement; // selected-channel EQ knobs right of the screen (band select, Width/Freq/Gain, PEQ In)
  rotary: HTMLElement; // touch-and-turn knob beside the screen
  surface: HTMLElement; // layer keys A-F + 24 strips of the current layer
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
  const screenKeys = el('region-screenkeys', screenCol);
  const mainMeter = el('region-mainmeter', middle);
  const right = el('region-right', middle);
  const eqStrip = el('region-eq', right);
  const rotary = el('region-rotary', right);
  const bottom = el('region-bottom', root);
  const surface = el('region-surface', bottom);
  const master = el('region-master', bottom);
  return { topbar, screen, screenKeys, chanStrip, mainMeter, eqStrip, rotary, surface, master };
}
