// Selected-channel knob panels beside the screen (left: Gain, HPF, Gate, Comp, Pan; right: PEQ).
// Knobs bind to the descriptors in ui/screen/params.ts and bring up the matching screen tab.
import { createLearnKey } from '../learn/learn';
import type { LearnCardId } from '../../learn/cards';
import './chanpanel.css';
import { onFrame } from '../frames';
import type { UiContext } from '../context';
import type { AppState, ScreenTab } from '../../state/model';
import type { ParamDesc, ToggleDesc } from '../widgets/valuebox';
import { createKnob, formatPan, type Knob } from '../widgets/knob';
import { createButton, type Button } from '../widgets/button';
import * as P from '../screen/params';
import { libraryKindFor, openLibrary } from '../library/library';

type Band = 0 | 1 | 2 | 3;
const BANDS: readonly Band[] = [0, 1, 2, 3];

// ---- Local descriptor adapters -------------------------------------------------

/** Pan is not on the screen, so params.ts has no descriptor for it. */
export function panDesc(i: number): ParamDesc {
  return {
    id: 'pan',
    label: 'Pan',
    min: -1,
    max: 1,
    default: 0,
    scale: 'lin',
    step: 0.05,
    format: formatPan,
    get: (s) => s.mix.channels[i]?.pan ?? 0,
    set: (d, v) => {
      const c = d.mix.channels[i];
      if (c) c.pan = v;
    },
  };
}

/**
 * Tab the screen should show when a knob is touched. The HPF tab is only
 * selected when the screen actually offers one (its tab strip is checked at
 * call time), otherwise the preamp tab, which also carries the HPF.
 */
export function tabForKnob(group: 'gain' | 'hpf' | 'gate' | 'comp' | 'peq', screenHasHpfTab: boolean): ScreenTab {
  switch (group) {
    case 'gain':
      return 'preamp';
    case 'hpf':
      return screenHasHpfTab ? ('hpf' as ScreenTab) : 'preamp';
    case 'gate':
      return 'gate';
    case 'comp':
      return 'comp';
    case 'peq':
      return 'peq';
  }
}

function screenHasHpfTab(): boolean {
  // The screen's chain column has one block per page (data-tab).
  return document.querySelector('.screen [data-tab="hpf"]') !== null;
}

function followTab(ctx: UiContext, group: 'gain' | 'hpf' | 'gate' | 'comp' | 'peq'): void {
  const tab = tabForKnob(group, screenHasHpfTab());
  const st = ctx.store.get();
  if (st.ui.tab === tab || st.ui.viewMode === 'mix') return;
  // The PEQ page also draws the HPF, so stay there while the HPF is adjusted.
  if (group === 'hpf' && st.ui.tab === 'peq') return;
  ctx.store.update((d) => {
    d.ui.tab = tab;
  });
}

// ---- Param knob: a knob bound to a (rebindable) ParamDesc -----------------------

interface ParamKnob {
  knob: Knob;
  /** Point the knob at another descriptor (new channel or band). */
  bind(desc: ParamDesc): void;
  refresh(state: Readonly<AppState>): void;
}

function paramKnob(
  ctx: UiContext,
  initial: ParamDesc,
  opts: { label: string; size?: number; onTouch?: () => void; className?: string },
): ParamKnob {
  let desc = initial;
  const rangeOf = (d: ParamDesc) => ({
    min: d.min,
    max: d.max,
    resetValue: d.default,
    scale: d.scale,
    step: d.step,
    format: d.format,
    ...(d.unit !== undefined ? { unit: d.unit } : {}),
    ariaLabel: d.label,
  });
  const knob = createKnob({
    ...rangeOf(desc),
    label: opts.label,
    value: desc.get(ctx.store.get()),
    ...(opts.size !== undefined ? { size: opts.size } : {}),
    ...(opts.className !== undefined ? { className: opts.className } : {}),
    onChange: (v) => {
      const cur = desc.get(ctx.store.get());
      if (v === cur) return;
      ctx.store.update((d) => desc.set(d, v));
    },
    ...(opts.onTouch ? { onTouch: opts.onTouch } : {}),
  });
  knob.el.dataset['param'] = desc.id;
  return {
    knob,
    bind(next) {
      desc = next;
      knob.el.dataset['param'] = desc.id;
      knob.configure(rangeOf(desc));
      knob.set(desc.get(ctx.store.get()));
    },
    refresh(state) {
      knob.set(desc.get(state));
    },
  };
}

/** An "In" key bound to a (rebindable) ToggleDesc. */
interface ParamKey {
  button: Button;
  bind(desc: ToggleDesc): void;
  refresh(state: Readonly<AppState>): void;
}

function paramKey(ctx: UiContext, initial: ToggleDesc, label: string, onTouch?: () => void): ParamKey {
  let desc = initial;
  const button = createButton(label, {
    variant: 'accent',
    toggle: true,
    className: 'cp-key',
    onClick: () => {
      onTouch?.();
      const on = desc.get(ctx.store.get());
      ctx.store.update((d) => desc.set(d, !on));
    },
  });
  button.el.dataset['param'] = desc.id;
  return {
    button,
    bind(next) {
      desc = next;
      button.el.dataset['param'] = desc.id;
      button.setActive(desc.get(ctx.store.get()));
    },
    refresh(state) {
      button.setActive(desc.get(state));
    },
  };
}

function div(cls: string, parent?: HTMLElement): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  parent?.appendChild(d);
  return d;
}

function led(parent: HTMLElement, label: string, ariaLabel: string): HTMLDivElement {
  const wrap = div('cp-led-wrap', parent);
  const dot = div('cp-led', wrap);
  dot.setAttribute('role', 'img');
  dot.setAttribute('aria-label', ariaLabel);
  const l = div('cp-led-label', wrap);
  l.textContent = label;
  return dot;
}

// ---- Left panel: Gain, HPF, Gate, Comp, Pan ----------------------------------------

export function mountChanPanel(host: HTMLElement, ctx: UiContext): void {
  const { store } = ctx;
  host.innerHTML = '';
  const root = div('chanpanel', host);
  root.dataset['testid'] = 'chan-panel';

  const row = (cls: string, learn?: LearnCardId): HTMLDivElement => {
    const r = div(`cp-row ${cls}`, root);
    if (learn) r.appendChild(createLearnKey(learn, { className: 'is-corner cp-learn' }));
    return r;
  };

  // Library key, at the top of the knobs as on the desk. Opens the library for the page shown.
  const rLib = row('cp-lib');
  const libKey = createButton('Library', {
    variant: 'plain',
    onClick: () => {
      const st = store.get();
      openLibrary(ctx, libraryKindFor(st.ui.tab, st.ui.screen));
    },
  });
  libKey.el.dataset['testid'] = 'lib-key';
  rLib.appendChild(libKey.el);

  // Gain.
  let sel = store.get().ui.selected;
  const rGain = row('cp-gain', 'preamp');
  const gain = paramKnob(ctx, P.preampGain(sel), { label: 'Gain', onTouch: () => followTab(ctx, 'gain') });
  rGain.appendChild(gain.knob.el);

  // HPF.
  const rHpf = row('cp-hpf', 'hpf');
  const hpf = paramKnob(ctx, P.hpfFreq(sel), { label: 'HPF', onTouch: () => followTab(ctx, 'hpf') });
  rHpf.appendChild(hpf.knob.el);
  const hpfSide = div('cp-side', rHpf);
  const hpfIn = paramKey(ctx, P.hpfOn(sel), 'In', () => followTab(ctx, 'hpf'));
  hpfSide.appendChild(hpfIn.button.el);

  // Gate.
  const rGate = row('cp-gate', 'gate');
  const gate = paramKnob(ctx, P.gateThreshold(sel), { label: 'Gate Thr', onTouch: () => followTab(ctx, 'gate') });
  rGate.appendChild(gate.knob.el);
  const gateSide = div('cp-side', rGate);
  const gateIn = paramKey(ctx, P.gateOn(sel), 'In', () => followTab(ctx, 'gate'));
  gateSide.appendChild(gateIn.button.el);
  const gateLed = led(gateSide, 'Open', 'Gate open (green) or closed (red)');

  // Comp.
  const rComp = row('cp-comp', 'comp');
  const comp = paramKnob(ctx, P.compThreshold(sel), { label: 'Comp Thr', onTouch: () => followTab(ctx, 'comp') });
  rComp.appendChild(comp.knob.el);
  const compSide = div('cp-side', rComp);
  const compIn = paramKey(ctx, P.compOn(sel), 'In', () => followTab(ctx, 'comp'));
  compSide.appendChild(compIn.button.el);
  const compLed = led(compSide, 'GR', 'Compressor gain reduction');

  // Pan.
  const rPan = row('cp-pan', 'pan');
  const pan = paramKnob(ctx, panDesc(sel), { label: 'Pan' });
  rPan.appendChild(pan.knob.el);

  const knobs = [gain, hpf, gate, comp, pan];
  const keys = [hpfIn, gateIn, compIn];

  const rebind = (i: number): void => {
    gain.bind(P.preampGain(i));
    hpf.bind(P.hpfFreq(i));
    gate.bind(P.gateThreshold(i));
    comp.bind(P.compThreshold(i));
    pan.bind(panDesc(i));
    hpfIn.bind(P.hpfOn(i));
    gateIn.bind(P.gateOn(i));
    compIn.bind(P.compOn(i));
  };

  const render = (st: Readonly<AppState>): void => {
    if (st.ui.selected !== sel) {
      sel = st.ui.selected;
      rebind(sel);
    }
    for (const k of knobs) k.refresh(st);
    for (const k of keys) k.refresh(st);
  };
  render(store.get());
  store.subscribe(render);

  // ---- LEDs from live meters: one rAF loop ----
  let gateShown = '';
  let compShown = -1;
  const tick = (): void => {
    const st = store.get();
    if (st.ui.viewMode === 'mix') return; // the panel is hidden
    const ch = st.mix.channels[st.ui.selected];
    const m = ctx.engine.meters.channels[st.ui.selected];
    const gateState = !ch || !m || !ch.gate.on ? 'off' : m.gateOpen ? 'open' : 'closed';
    if (gateState !== gateShown) {
      gateShown = gateState;
      gateLed.className = `cp-led cp-led-gate is-${gateState}`;
    }
    // GR LED brightness in 8 steps over 0..-12 dB; off when the comp is out.
    const gr = ch && m && ch.comp.on ? Math.min(0, m.compGrDb) : 0;
    const lvl = gr <= -0.5 ? Math.min(8, 1 + Math.floor(-gr / 1.5)) : 0;
    if (lvl !== compShown) {
      compShown = lvl;
      compLed.className = `cp-led cp-led-gr lvl-${lvl}`;
      compLed.style.setProperty('--lvl', String(lvl / 8));
    }
  };
  onFrame(tick);
}

// ---- Right panel: PEQ In, Width / Freq / Gain stacked, band keys beside them -----------

export function mountEqPanel(host: HTMLElement, ctx: UiContext): void {
  const { store } = ctx;
  host.innerHTML = '';
  const root = div('eqpanel', host);
  root.dataset['testid'] = 'eq-panel';
  root.appendChild(createLearnKey('peq', { className: 'is-corner ep-learn' }));

  let sel = store.get().ui.selected;
  let band: Band = 1; // LM: the band most often reached for first
  const touch = (): void => followTab(ctx, 'peq');

  // PEQ In across the top, as on the desk.
  const head = div('ep-head', root);
  const peqIn = paramKey(ctx, P.peqOn(sel), 'PEQ In', touch);
  head.appendChild(peqIn.button.el);

  // Knobs stacked Width / Freq / Gain; band keys in a column beside them, HF at the top.
  const body = div('ep-body', root);
  const knobCol = div('ep-knobs', body);
  const width = paramKnob(ctx, P.peqQ(sel, band), { label: 'Width', size: 52, onTouch: touch, className: 'ep-knob' });
  const freq = paramKnob(ctx, P.peqFreq(sel, band), { label: 'Freq', size: 52, onTouch: touch, className: 'ep-knob' });
  const gain = paramKnob(ctx, P.peqGain(sel, band), { label: 'Gain', size: 52, onTouch: touch, className: 'ep-knob' });
  knobCol.append(width.knob.el, freq.knob.el, gain.knob.el);

  const keyCol = div('ep-bands', body);
  const bandKeys: Button[] = BANDS.map((b) =>
    createButton(P.BAND_NAMES[b], {
      variant: 'plain',
      toggle: true,
      className: 'ep-band',
      ariaLabel: `${P.BAND_NAMES[b]} band`,
      onClick: () => {
        band = b;
        rebind();
        touch();
      },
    }),
  );
  bandKeys.forEach((k, i) => {
    k.el.style.setProperty('--band', P.bandColor(i));
    k.el.dataset['band'] = String(i);
  });
  for (const b of [...BANDS].reverse()) keyCol.appendChild(bandKeys[b]!.el);

  const rebind = (): void => {
    width.bind(P.peqQ(sel, band));
    freq.bind(P.peqFreq(sel, band));
    gain.bind(P.peqGain(sel, band));
    peqIn.bind(P.peqOn(sel));
    bandKeys.forEach((k, i) => k.setActive(i === band));
    root.style.setProperty('--band', P.bandColor(band));
  };

  let shownType = '';
  const render = (st: Readonly<AppState>): void => {
    if (st.ui.selected !== sel) {
      sel = st.ui.selected;
      rebind();
    }
    width.refresh(st);
    freq.refresh(st);
    gain.refresh(st);
    peqIn.refresh(st);
    // Shelves and pass filters have no width on the console: grey the knob out.
    const type = st.mix.channels[sel]?.peq.bands[band].type ?? 'bell';
    if (type !== shownType) {
      shownType = type;
      width.knob.setDisabled(type !== 'bell');
    }
  };
  rebind();
  render(store.get());
  store.subscribe(render);
}
