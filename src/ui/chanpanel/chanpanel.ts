// Selected-channel knob panels beside the screen (left: Gain, HPF, Gate, Comp, Pan; right: PEQ).
// Both are built from one knob row: [In key or empty slot] [knob, label above, value below] [lamps].
// Knobs bind to the descriptors in ui/screen/params.ts and bring up the matching screen tab.
import { createLearnKey, setLearnKeyCard } from '../learn/learn';
import type { LearnCardId } from '../../learn/cards';
import './chanpanel.css';
import { onFrame } from '../frames';
import type { UiContext } from '../context';
import type { AppState, ScreenTab } from '../../state/model';
import type { ParamDesc, ToggleDesc } from '../widgets/valuebox';
import { createKnob, formatPan, type Knob } from '../widgets/knob';
import { createButton, type Button } from '../widgets/button';
import { PK_DBFS } from '../meterscale';
import * as P from '../screen/params';
import { libraryKindFor, openLibrary } from '../library/library';

type Band = 0 | 1 | 2 | 3;
const BANDS: readonly Band[] = [0, 1, 2, 3];

/** One knob diameter for both panels; the row height follows from it in chanpanel.css. */
export const PANEL_KNOB_PX = 38;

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

function paramKnob(ctx: UiContext, initial: ParamDesc, opts: { label: string; onTouch?: () => void }): ParamKnob {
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
    size: PANEL_KNOB_PX,
    className: 'kr-knob',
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

function paramKey(ctx: UiContext, initial: ToggleDesc, opts: { ariaLabel?: string; onTouch?: () => void }): ParamKey {
  let desc = initial;
  const button = createButton('In', {
    variant: 'accent',
    toggle: true,
    className: 'cp-key',
    ...(opts.ariaLabel !== undefined ? { ariaLabel: opts.ariaLabel } : {}),
    onClick: () => {
      opts.onTouch?.();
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

/** A labelled lamp for the row's lamp slot. Returns the dot; its class carries the lit state. */
function lamp(parent: HTMLElement, label: string, ariaLabel: string): HTMLDivElement {
  const wrap = div('cp-led-wrap', parent);
  const dot = div('cp-led', wrap);
  dot.setAttribute('role', 'img');
  dot.setAttribute('aria-label', ariaLabel);
  const l = div('cp-led-label', wrap);
  l.textContent = label;
  return dot;
}

// ---- The shared knob row ---------------------------------------------------------

interface RowParts {
  knob: ParamKnob;
  /** In key for the key slot; the slot stays, empty, when there is none. */
  key?: ParamKey;
  /** Small print over the key (the desk prints the block name over its In key). */
  keyCaption?: string;
  /** Lamps for the lamp slot, top to bottom: [label, aria-label]. */
  lamps?: ReadonlyArray<readonly [string, string]>;
}

/** [key slot] [knob] [lamp slot]: the one row both panels are built from. */
function knobRow(parent: HTMLElement, parts: RowParts): { row: HTMLDivElement; lamps: HTMLDivElement[] } {
  const row = div('kr-row', parent);
  const keySlot = div('kr-key', row);
  if (parts.key) {
    if (parts.keyCaption) {
      const cap = div('kr-key-cap', keySlot);
      cap.textContent = parts.keyCaption;
    }
    keySlot.appendChild(parts.key.button.el);
  }
  row.appendChild(parts.knob.knob.el);
  const lampSlot = div('kr-lamps', row);
  const lamps = (parts.lamps ?? []).map(([label, aria]) => lamp(lampSlot, label, aria));
  return { row, lamps };
}

// ---- Left panel: Library, Gain, HPF, Gate, Comp, Pan ------------------------------------

export function mountChanPanel(host: HTMLElement, ctx: UiContext): void {
  const { store } = ctx;
  host.innerHTML = '';
  const root = div('kpanel chanpanel', host);
  root.dataset['testid'] = 'chan-panel';

  // Library key, at the top of the knobs as on the desk. Opens the library for the page shown.
  const libRow = div('kr-lib', root);
  const libKey = createButton('Library', {
    variant: 'plain',
    onClick: () => {
      const st = store.get();
      openLibrary(ctx, libraryKindFor(st.ui.tab, st.ui.screen));
    },
  });
  libKey.el.dataset['testid'] = 'lib-key';
  libRow.appendChild(libKey.el);

  // One ? key for the panel: it explains the block the knobs are on (the screen's
  // tab, or the row last touched), so Pan is reachable too.
  const learn = createLearnKey('preamp', { className: 'is-corner kr-learn' });
  let learnCard: LearnCardId = 'preamp';
  const aim = (id: LearnCardId): void => {
    if (id === learnCard) return;
    learnCard = id;
    setLearnKeyCard(learn, id);
  };
  const touch = (group: 'gain' | 'hpf' | 'gate' | 'comp', card: LearnCardId) => (): void => {
    aim(card);
    followTab(ctx, group);
  };

  let sel = store.get().ui.selected;
  const rows = div('kr-rows', root);

  const gain = paramKnob(ctx, P.preampGain(sel), { label: 'Gain', onTouch: touch('gain', 'preamp') });
  const rGain = knobRow(rows, { knob: gain, lamps: [['Pk', 'Peak: input reached -3 dBFS']] });
  const gainPk = rGain.lamps[0]!;

  const hpf = paramKnob(ctx, P.hpfFreq(sel), { label: 'HPF', onTouch: touch('hpf', 'hpf') });
  const hpfIn = paramKey(ctx, P.hpfOn(sel), { ariaLabel: 'HPF in', onTouch: touch('hpf', 'hpf') });
  knobRow(rows, { knob: hpf, key: hpfIn });

  const gate = paramKnob(ctx, P.gateThreshold(sel), { label: 'Gate Thr', onTouch: touch('gate', 'gate') });
  const gateIn = paramKey(ctx, P.gateOn(sel), { ariaLabel: 'Gate in', onTouch: touch('gate', 'gate') });
  const rGate = knobRow(rows, { knob: gate, key: gateIn, lamps: [['GR', 'Gate open (green) or closed (red)']] });
  const gateLed = rGate.lamps[0]!;

  const comp = paramKnob(ctx, P.compThreshold(sel), { label: 'Comp Thr', onTouch: touch('comp', 'comp') });
  const compIn = paramKey(ctx, P.compOn(sel), { ariaLabel: 'Compressor in', onTouch: touch('comp', 'comp') });
  const rComp = knobRow(rows, {
    knob: comp,
    key: compIn,
    lamps: [
      ['GR', 'Compressor gain reduction'],
      ['Pk', 'Peak: compressor input reached -3 dBFS'],
    ],
  });
  const compLed = rComp.lamps[0]!;
  const compPk = rComp.lamps[1]!;

  const pan = paramKnob(ctx, panDesc(sel), { label: 'Pan', onTouch: () => aim('pan') });
  const rPan = knobRow(rows, {
    knob: pan,
    lamps: [
      ['L', 'Panned left'],
      ['R', 'Panned right'],
    ],
  });
  const panL = rPan.lamps[0]!;
  const panR = rPan.lamps[1]!;

  root.appendChild(learn);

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

  let tabShown: ScreenTab | null = null;
  let panShown = 0;
  const render = (st: Readonly<AppState>): void => {
    if (st.ui.selected !== sel) {
      sel = st.ui.selected;
      rebind(sel);
    }
    for (const k of knobs) k.refresh(st);
    for (const k of keys) k.refresh(st);
    if (st.ui.tab !== tabShown) {
      tabShown = st.ui.tab;
      const t = st.ui.tab;
      if (t === 'preamp' || t === 'hpf' || t === 'gate' || t === 'comp') aim(t);
    }
    const p = st.mix.channels[sel]?.pan ?? 0;
    if (p !== panShown) {
      panShown = p;
      panL.classList.toggle('is-on', p < -0.001);
      panR.classList.toggle('is-on', p > 0.001);
      panL.style.setProperty('--lvl', String(Math.min(1, -p)));
      panR.style.setProperty('--lvl', String(Math.min(1, p)));
    }
  };
  render(store.get());
  store.subscribe(render);

  // ---- Lamps from live meters: one rAF loop ----
  let gateShown = '';
  let compShown = -1;
  let gainPkShown = false;
  let compPkShown = false;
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
    // GR lamp brightness in 8 steps over 0..-12 dB; off when the comp is out.
    const gr = ch && m && ch.comp.on ? Math.min(0, m.compGrDb) : 0;
    const lvl = gr <= -0.5 ? Math.min(8, 1 + Math.floor(-gr / 1.5)) : 0;
    if (lvl !== compShown) {
      compShown = lvl;
      compLed.className = `cp-led cp-led-gr lvl-${lvl}`;
      compLed.style.setProperty('--lvl', String(lvl / 8));
    }
    // Pk lamps read the held input peak (so a hit stays visible) and the comp's input.
    const gpk = !!m && m.inHoldDb >= PK_DBFS;
    if (gpk !== gainPkShown) {
      gainPkShown = gpk;
      gainPk.classList.toggle('is-pk', gpk);
    }
    const cpk = !!m && !!ch && ch.comp.on && m.compInDb >= PK_DBFS;
    if (cpk !== compPkShown) {
      compPkShown = cpk;
      compPk.classList.toggle('is-pk', cpk);
    }
  };
  onFrame(tick);
}

// ---- Right panel: PEQ In beside Width, Freq / Gain under it, band keys in a column ----------

export function mountEqPanel(host: HTMLElement, ctx: UiContext): void {
  const { store } = ctx;
  host.innerHTML = '';
  const root = div('kpanel eqpanel', host);
  root.dataset['testid'] = 'eq-panel';

  let sel = store.get().ui.selected;
  let band: Band = 1; // LM: the band most often reached for first
  const touch = (): void => followTab(ctx, 'peq');

  const body = div('kr-body', root);
  const rows = div('kr-rows', body);
  const peqIn = paramKey(ctx, P.peqOn(sel), { ariaLabel: 'PEQ in', onTouch: touch });
  const width = paramKnob(ctx, P.peqQ(sel, band), { label: 'Width', onTouch: touch });
  const freq = paramKnob(ctx, P.peqFreq(sel, band), { label: 'Freq', onTouch: touch });
  const gain = paramKnob(ctx, P.peqGain(sel, band), { label: 'Gain', onTouch: touch });
  knobRow(rows, { knob: width, key: peqIn, keyCaption: 'PEQ' });
  knobRow(rows, { knob: freq });
  knobRow(rows, { knob: gain });

  // Band keys in a column beside the knobs, HF at the top as on the desk.
  const keyCol = div('kr-bands', body);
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

  root.appendChild(createLearnKey('peq', { className: 'is-corner kr-learn' }));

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
