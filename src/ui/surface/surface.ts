// Fader surface: bank buttons, 8 channel strips, Main LR strip.
// Reads state from the store, writes via store.update(); meters from ctx.engine.meters per rAF.
import './surface.css';
import type { UiContext } from '../context';
import type { AppState, ChannelState, SourceKind } from '../../state/model';
import { NUM_CHANNELS } from '../../state/model';
import { createButton, type Button } from '../widgets/button';
import { createFader, type Fader } from '../widgets/fader';
import { Meter } from '../widgets/meter';
import { createKnob, formatPan, type Knob } from '../widgets/knob';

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

class Strip {
  readonly el: HTMLDivElement;
  readonly meterIn: Meter;
  readonly meterOut: Meter;
  chId = -1;

  private readonly numEl: HTMLDivElement;
  private readonly nameEl: HTMLDivElement;
  private readonly srcEl: HTMLSpanElement;
  private readonly sel: Button;
  private readonly pafl: Button;
  private readonly mute: Button;
  private readonly knob: Knob;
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

    const head = div('strip-head', this.el);
    this.numEl = div('strip-num', head);
    this.nameEl = div('strip-name', head);
    this.nameEl.title = 'Double-click to rename';
    this.nameEl.addEventListener('dblclick', () => this.beginRename());
    this.srcEl = document.createElement('span');
    this.srcEl.className = 'strip-src';
    head.appendChild(this.srcEl);

    const ctrl = div('strip-ctrl', this.el);
    this.knob = createKnob({
      label: 'Pan',
      ariaLabel: 'Pan',
      format: formatPan,
      onChange: (v) => this.update((ch) => (ch.pan = v)),
    });
    ctrl.appendChild(this.knob.el);
    const keys = div('strip-keys', ctrl);
    this.sel = createButton('Sel', {
      variant: 'sel',
      toggle: true,
      title: 'Select channel for the screen',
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
      title: 'Listen to this channel in the headphones',
      onClick: () => this.update((ch) => (ch.pafl = !ch.pafl)),
    });
    keys.appendChild(this.sel.el);
    keys.appendChild(this.pafl.el);

    this.mute = createButton('Mute', {
      variant: 'mute',
      toggle: true,
      className: 'strip-mute',
      onClick: () => this.update((ch) => (ch.mute = !ch.mute)),
    });
    this.el.appendChild(this.mute.el);

    const body = div('strip-body', this.el);
    this.fader = createFader({
      ariaLabel: 'Channel fader',
      onChange: (pos) => this.update((ch) => (ch.fader = pos)),
    });
    body.appendChild(this.fader.el);
    const meters = div('strip-meters', body);
    this.meterIn = new Meter({ channels: 1, ariaLabel: 'Input meter' });
    this.meterIn.el.classList.add('strip-meter-in');
    this.meterOut = new Meter({ channels: 1, noClip: true, ariaLabel: 'Post-fader meter' });
    this.meterOut.el.classList.add('strip-meter-out');
    meters.appendChild(this.meterIn.el);
    meters.appendChild(this.meterOut.el);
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
      this.meterIn.resetClip();
    }
    if (ch.name !== this.lastName) {
      this.lastName = ch.name;
      this.nameEl.textContent = ch.name;
    }
    if (ch.color !== this.lastColor) {
      this.lastColor = ch.color;
      this.numEl.style.background = ch.color;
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
    this.knob.set(ch.pan);
    this.fader.set(ch.fader);
  }
}

export function mountSurface(regions: { surface: HTMLElement; master: HTMLElement }, ctx: UiContext): void {
  const { store } = ctx;

  // ---- surface: banks + strips ----
  regions.surface.innerHTML = '';
  const root = div('surface', regions.surface);
  const bankRow = div('bank-row', root);
  const bankButtons: Button[] = [0, 1].map((b) =>
    createButton(b === 0 ? 'Ch 1-8' : 'Ch 9-16', {
      variant: 'accent',
      toggle: true,
      onClick: () => store.update((d) => (d.ui.bank = b as 0 | 1)),
    }),
  );
  for (const b of bankButtons) bankRow.appendChild(b.el);
  div('bank-spacer', bankRow);
  const hint = div('bank-hint', bankRow);
  hint.innerHTML =
    '<kbd>1</kbd>-<kbd>8</kbd> Sel &nbsp; <kbd>M</kbd> Mute &nbsp; <kbd>S</kbd> PAFL &nbsp; <kbd>[</kbd> <kbd>]</kbd> Bank &nbsp; <kbd>Space</kbd> Play &nbsp; <kbd>V</kbd> View';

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
  const paflInd = div('master-pafl', master);
  paflInd.textContent = 'PAFL';
  paflInd.title = 'Lit when the headphones hear a PAFL solo instead of Main LR';
  const masterMute = createButton('Mute', {
    variant: 'mute',
    toggle: true,
    className: 'master-mute',
    onClick: () => store.update((d) => (d.mix.main.mute = !d.mix.main.mute)),
  });
  master.appendChild(masterMute.el);
  const masterBody = div('master-body', master);
  const masterFader = createFader({
    ariaLabel: 'Main LR fader',
    onChange: (pos) => store.update((d) => (d.mix.main.fader = pos)),
  });
  masterBody.appendChild(masterFader.el);
  const masterMeter = new Meter({ channels: 2, ticks: true, labels: true, ariaLabel: 'Main LR meter' });
  const masterMeterWrap = div('master-meter-wrap', masterBody);
  masterMeterWrap.appendChild(masterMeter.el);

  // ---- state -> DOM ----
  const render = (st: Readonly<AppState>): void => {
    const bank = st.ui.bank;
    bankButtons[0]?.setActive(bank === 0);
    bankButtons[1]?.setActive(bank === 1);
    for (let i = 0; i < STRIPS_PER_BANK; i++) {
      const id = bank * STRIPS_PER_BANK + i;
      const ch = st.mix.channels[id];
      const strip = strips[i];
      if (ch && strip) strip.render(ch, st.ui.selected === id);
    }
    masterMute.setActive(st.mix.main.mute);
    masterFader.set(st.mix.main.fader);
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
    console.warn('Surface expects 16 channels in two banks of 8');
  }
}
