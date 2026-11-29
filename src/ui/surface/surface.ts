// Fader surface: layer keys, 8 channel strips, Main LR strip.
// Reads state from the store, writes via store.update(); meters from ctx.engine.meters per rAF.
//
// Strip order follows the console top to bottom: name/colour display, Mute,
// Sel, PAFL, then the meter (with Pk lamp) beside the fader. Pan lives on the
// selected-channel panel, not on the strip.
import './surface.css';
import type { UiContext } from '../context';
import type { AppState, ChannelState, SourceKind } from '../../state/model';
import { NUM_CHANNELS } from '../../state/model';
import { clearAllPafl, togglePafl } from '../../state/pafl';
import { createButton, type Button } from '../widgets/button';
import { createFader, type Fader } from '../widgets/fader';
import { Meter } from '../widgets/meter';

const STRIPS_PER_BANK = 8;

function div(cls: string, parent?: HTMLElement): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  parent?.appendChild(d);
  return d;
}

const SOURCE_TAG: Record<SourceKind, string> = {
  none: '',
  stem: 'stem',
  pink: 'pink',
  sine: 'sine',
  sweep: 'swp',
};

/** Layer keys: label and the channels they bring to the strips. */
export const LAYERS: ReadonlyArray<{ bank: 0 | 1; label: string; sub: string }> = [
  { bank: 0, label: 'Layer A', sub: '1-8' },
  { bank: 1, label: 'Layer B', sub: '9-16' },
];

class Strip {
  readonly el: HTMLDivElement;
  readonly meterIn: Meter;
  readonly meterOut: Meter;
  chId = -1;

  private readonly head: HTMLDivElement;
  private readonly numEl: HTMLDivElement;
  private readonly nameEl: HTMLDivElement;
  private readonly srcEl: HTMLSpanElement;
  private readonly mute: Button;
  private readonly sel: Button;
  private readonly pafl: Button;
  private readonly fader: Fader;
  private editing = false;

  // Last rendered values, to avoid touching the DOM when nothing changed.
  private lastName = '';
  private lastColor = '';
  private lastSource: SourceKind | '' = '';
  private lastStereo: boolean | null = null;
  private lastSelected: boolean | null = null;

  constructor(
    private readonly ctx: UiContext,
    index: number,
  ) {
    this.el = div('strip');
    this.el.dataset['strip'] = String(index);

    // Name / colour display.
    this.head = div('strip-head', this.el);
    this.numEl = div('strip-num', this.head);
    this.nameEl = div('strip-name', this.head);
    this.nameEl.title = 'Double-click to rename';
    this.nameEl.addEventListener('dblclick', () => this.beginRename());
    this.srcEl = document.createElement('span');
    this.srcEl.className = 'strip-src';
    this.head.appendChild(this.srcEl);

    // Keys: Mute, Sel, PAFL (console order).
    const keys = div('strip-keys', this.el);
    this.mute = createButton('Mute', {
      variant: 'mute',
      toggle: true,
      className: 'strip-mute',
      title: 'Mute (M for the selected channel)',
      onClick: () => this.update((ch) => (ch.mute = !ch.mute)),
    });
    this.sel = createButton('Sel', {
      variant: 'sel',
      toggle: true,
      className: 'strip-sel',
      title: 'Select channel for the screen and the knob panels (1-8)',
      onClick: () => {
        const id = this.chId;
        this.ctx.store.update((d) => {
          d.ui.selected = id;
        });
      },
    });
    this.pafl = createButton('PAFL', {
      variant: 'pafl',
      toggle: true,
      className: 'strip-pafl',
      title: 'Listen to this channel in the headphones (S for the selected channel)',
      onClick: () => {
        const id = this.chId;
        if (id < 0) return;
        this.ctx.store.update((d) => {
          togglePafl(d, id);
        });
      },
    });
    keys.append(this.mute.el, this.sel.el, this.pafl.el);

    // Meter + fader.
    const body = div('strip-body', this.el);
    const meters = div('strip-meters', body);
    this.meterIn = new Meter({ channels: 1, ariaLabel: 'Input meter' });
    this.meterIn.el.classList.add('strip-meter-in');
    this.meterOut = new Meter({ channels: 1, noPk: true, ariaLabel: 'Post-fader meter' });
    this.meterOut.el.classList.add('strip-meter-out');
    meters.appendChild(this.meterIn.el);
    meters.appendChild(this.meterOut.el);
    this.fader = createFader({
      ariaLabel: 'Channel fader',
      onChange: (pos) => this.update((ch) => (ch.fader = pos)),
    });
    body.appendChild(this.fader.el);
  }

  private update(mutate: (ch: ChannelState) => void): void {
    const id = this.chId;
    if (id < 0) return;
    this.ctx.store.update((d) => {
      const ch = d.mix.channels[id];
      if (ch) mutate(ch);
    });
  }

  private beginRename(): void {
    if (this.editing || this.chId < 0) return;
    this.editing = true;
    const input = document.createElement('input');
    input.className = 'strip-name-input';
    input.value = this.lastName;
    input.maxLength = 24;
    input.setAttribute('aria-label', 'Channel name');
    const finish = (commit: boolean): void => {
      if (!this.editing) return;
      this.editing = false;
      const name = input.value.trim();
      input.replaceWith(this.nameEl);
      if (commit && name && name !== this.lastName) {
        this.update((ch) => (ch.name = name));
      }
    };
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') finish(true);
      else if (ev.key === 'Escape') finish(false);
      ev.stopPropagation();
    });
    input.addEventListener('blur', () => finish(true));
    this.nameEl.replaceWith(input);
    input.focus();
    input.select();
  }

  /** Sync DOM with channel state. Cheap when nothing changed. */
  render(ch: ChannelState, selected: boolean): void {
    if (this.chId !== ch.id) {
      this.chId = ch.id;
      this.numEl.textContent = String(ch.id + 1);
      this.meterIn.resetPk();
    }
    if (ch.name !== this.lastName) {
      this.lastName = ch.name;
      this.nameEl.textContent = ch.name;
    }
    if (ch.color !== this.lastColor) {
      this.lastColor = ch.color;
      this.numEl.style.background = ch.color;
      this.head.style.setProperty('--strip-color', ch.color);
    }
    if (ch.source !== this.lastSource || ch.stereo !== this.lastStereo) {
      this.lastSource = ch.source;
      this.lastStereo = ch.stereo;
      this.el.classList.toggle('is-empty', ch.source === 'none');
      const tag = ch.source === 'stem' ? (ch.stereo ? 'st' : 'mono') : SOURCE_TAG[ch.source];
      this.srcEl.textContent = tag;
    }
    if (selected !== this.lastSelected) {
      this.lastSelected = selected;
      this.el.classList.toggle('is-selected', selected);
      this.sel.setActive(selected);
    }
    this.pafl.setActive(ch.pafl);
    this.mute.setActive(ch.mute);
    this.fader.set(ch.fader);
  }
}

export function mountSurface(regions: { surface: HTMLElement; master: HTMLElement }, ctx: UiContext): void {
  const { store } = ctx;

  // ---- surface: layer keys (left) + strips ----
  regions.surface.innerHTML = '';
  const root = div('surface', regions.surface);
  const layerCol = div('layer-col', root);
  const layerKeys = div('layer-keys', layerCol);
  const layerButtons: Button[] = LAYERS.map((l) =>
    createButton(l.label, {
      variant: 'accent',
      toggle: true,
      sub: l.sub,
      className: 'layer-key',
      title: `Show channels ${l.sub} on the strips (${l.bank === 0 ? '[' : ']'})`,
      onClick: () => store.update((d) => (d.ui.bank = l.bank)),
    }),
  );
  for (const b of layerButtons) layerKeys.appendChild(b.el);
  const hint = div('layer-hint', layerCol);
  hint.innerHTML = [
    ['1</kbd>-<kbd>8', 'Sel'],
    ['M', 'Mute'],
    ['S', 'PAFL'],
    ['[</kbd> <kbd>]', 'Layer'],
    ['Spc', 'Play'],
    ['V', 'View'],
  ]
    .map(([k, what]) => `<span><kbd>${k}</kbd> ${what}</span>`)
    .join('');

  const stripsEl = div('strips', root);
  const strips: Strip[] = [];
  for (let i = 0; i < STRIPS_PER_BANK; i++) {
    const s = new Strip(ctx, i);
    strips.push(s);
    stripsEl.appendChild(s.el);
  }

  // ---- master ----
  regions.master.innerHTML = '';
  const master = div('master', regions.master);
  const title = div('master-title', master);
  title.textContent = 'Main LR';
  const paflRow = div('master-pafl-row', master);
  const paflInd = document.createElement('button');
  paflInd.type = 'button';
  paflInd.className = 'master-pafl';
  paflInd.textContent = 'PAFL';
  paflInd.title = 'Lit when the headphones hear a PAFL solo instead of Main LR. Click to clear all PAFL keys.';
  paflInd.addEventListener('click', () => store.update((d) => clearAllPafl(d)));
  paflRow.appendChild(paflInd);
  const additive = createButton('Add', {
    variant: 'plain',
    toggle: true,
    className: 'master-additive',
    title: 'PAFL additive: keys toggle independently. Off (console default): one channel at a time.',
    onClick: () => store.update((d) => (d.ui.paflAdditive = !d.ui.paflAdditive)),
  });
  additive.el.dataset['testid'] = 'pafl-additive';
  paflRow.appendChild(additive.el);
  const masterMute = createButton('Mute', {
    variant: 'mute',
    toggle: true,
    className: 'master-mute',
    onClick: () => store.update((d) => (d.mix.main.mute = !d.mix.main.mute)),
  });
  master.appendChild(masterMute.el);
  const masterBody = div('master-body', master);
  const masterMeter = new Meter({ channels: 2, ticks: true, labels: true, ariaLabel: 'Main LR meter' });
  const masterMeterWrap = div('master-meter-wrap', masterBody);
  masterMeterWrap.appendChild(masterMeter.el);
  const masterFader = createFader({
    ariaLabel: 'Main LR fader',
    onChange: (pos) => store.update((d) => (d.mix.main.fader = pos)),
  });
  masterBody.appendChild(masterFader.el);

  // ---- state -> DOM ----
  const render = (st: Readonly<AppState>): void => {
    const bank = st.ui.bank;
    LAYERS.forEach((l, i) => layerButtons[i]?.setActive(bank === l.bank));
    for (let i = 0; i < STRIPS_PER_BANK; i++) {
      const id = bank * STRIPS_PER_BANK + i;
      const ch = st.mix.channels[id];
      const strip = strips[i];
      if (ch && strip) strip.render(ch, st.ui.selected === id);
    }
    masterMute.setActive(st.mix.main.mute);
    masterFader.set(st.mix.main.fader);
    additive.setActive(st.ui.paflAdditive);
  };
  render(store.get());
  store.subscribe(render);

  // ---- meters: one rAF loop ----
  const one = new Float64Array(1);
  const oneHold = new Float64Array(1);
  let paflShown = false;
  const tick = (): void => {
    const m = ctx.engine.meters;
    const now = performance.now();
    for (const s of strips) {
      const cm = m.channels[s.chId];
      if (!cm) continue;
      one[0] = cm.inPeakDb;
      oneHold[0] = cm.inHoldDb;
      s.meterIn.draw(one, oneHold, now);
      one[0] = cm.outPeakDb;
      oneHold[0] = -Infinity;
      s.meterOut.draw(one, oneHold, now);
    }
    masterMeter.draw(m.mainPeakDb, m.mainHoldDb, now);
    if (m.paflActive !== paflShown) {
      paflShown = m.paflActive;
      paflInd.classList.toggle('is-on', paflShown);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  if (NUM_CHANNELS !== STRIPS_PER_BANK * 2) {
    console.warn('Surface expects 16 channels in two layers of 8');
  }
}
