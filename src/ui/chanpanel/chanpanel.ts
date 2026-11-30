// Selected-channel knob panels beside the screen, laid out as on the desk: the knobs
// step down a grey bar (left panel left to right, PEQ panel right to left), labels beside
// them, In keys on the outer side. Positions are one table in laptop units (left panel
// 190 x 340, right 200 x 340) over an inline SVG that draws the bar, lines and outline;
// both scale with the region. Knobs bind to the descriptors in ui/screen/params.ts and
// bring up the matching screen tab.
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

/** Knob diameter at laptop size (design units); Pan is smaller, as on the desk. */
export const PANEL_KNOB_PX = 38;
const PAN_KNOB_PX = 34;
/** Design height of both panels; the drawing scales from it. */
const DESIGN_H = 340;
/** A taller region stretches the drawing (y only) up to this much more than its width allows. */
const MAX_STRETCH = 1.3;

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

function paramKnob(ctx: UiContext, initial: ParamDesc, opts: { size: number; format?: (v: number) => string; onTouch?: () => void }): ParamKnob {
  let desc = initial;
  const rangeOf = (d: ParamDesc) => ({
    min: d.min,
    max: d.max,
    resetValue: d.default,
    scale: d.scale,
    step: d.step,
    format: opts.format ?? d.format,
    ...(d.unit !== undefined ? { unit: d.unit } : {}),
    ariaLabel: d.label,
  });
  const knob = createKnob({
    ...rangeOf(desc),
    value: desc.get(ctx.store.get()),
    size: opts.size,
    className: 'kp-knob',
    onChange: (v) => {
      const cur = desc.get(ctx.store.get());
      if (v === cur) return;
      ctx.store.update((d) => desc.set(d, v));
    },
    ...(opts.onTouch ? { onTouch: opts.onTouch } : {}),
  });
  knob.el.dataset['param'] = desc.id;
  knob.el.querySelector('.knob-readout')?.classList.add('kp-text', 'kp-val');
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

function paramKey(ctx: UiContext, initial: ToggleDesc, opts: { ariaLabel: string; onTouch?: () => void }): ParamKey {
  let desc = initial;
  const button = createButton('', {
    variant: 'accent',
    toggle: true,
    className: 'cp-key kp-key',
    ariaLabel: opts.ariaLabel,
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

// ---- The scaled drawing: SVG lines under a layer of positioned controls --------------

type Anchor = 'start' | 'middle' | 'end' | 'centre';
/** Text kinds: [class, baseline offset from the top of the box, design units]. */
const TEXT: Record<'name' | 'sub' | 'cap' | 'gr' | 'eq', [string, number]> = {
  name: ['kp-name', 11],
  sub: ['kp-sub', 9],
  cap: ['kp-cap', 9],
  gr: ['kp-gr', 9],
  eq: ['kp-eq', 13],
};

interface Item {
  el: HTMLElement;
  x: number;
  y: number;
  anchor: Anchor;
  /** Box size in design units; unset leaves the element its own size. */
  w?: number;
  h?: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

class Drawing {
  readonly root: HTMLDivElement;
  private readonly svg: SVGSVGElement;
  private readonly layer: HTMLDivElement;
  private readonly bridge: SVGPathElement;
  private readonly items: Item[] = [];
  private readonly knobs: Array<{ knob: Knob; x: number; y: number; d: number; readout: [number, number, 'l' | 'r'] }> = [];
  private readonly w: number;

  constructor(host: HTMLElement, w: number, paths: { frame: string; bridge: string; lines: readonly string[]; extra?: string }) {
    this.w = w;
    this.root = document.createElement('div');
    this.root.className = 'kp';
    this.svg = document.createElementNS(SVG_NS, 'svg');
    this.svg.setAttribute('class', 'kp-svg');
    this.svg.setAttribute('viewBox', `0 0 ${w} ${DESIGN_H}`);
    this.svg.setAttribute('preserveAspectRatio', 'none');
    this.svg.setAttribute('aria-hidden', 'true');
    const path = (cls: string, d: string): SVGPathElement => {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('class', cls);
      p.setAttribute('d', d);
      this.svg.appendChild(p);
      return p;
    };
    path('kp-frame', paths.frame);
    this.bridge = path('kp-bridge', paths.bridge);
    for (const d of paths.lines) path('kp-line', d);
    if (paths.extra) this.svg.insertAdjacentHTML('beforeend', paths.extra);
    this.layer = document.createElement('div');
    this.layer.className = 'kp-layer';
    this.root.append(this.svg, this.layer);
    host.appendChild(this.root);
  }

  add(el: HTMLElement, x: number, y: number, anchor: Anchor, w?: number, h?: number): HTMLElement {
    this.layer.appendChild(el);
    this.items.push({ el, x, y, anchor, ...(w !== undefined ? { w } : {}), ...(h !== undefined ? { h } : {}) });
    return el;
  }

  /** Text with its baseline at y. */
  text(kind: keyof typeof TEXT, txt: string, x: number, y: number, anchor: Anchor = 'start'): HTMLSpanElement {
    const [cls, up] = TEXT[kind];
    const s = document.createElement('span');
    s.className = `kp-text ${cls}`;
    s.textContent = txt;
    this.add(s, x, y - up, anchor);
    return s;
  }

  /** Key centred on (x, y). */
  key(b: Button, x: number, y: number, w: number, h: number): Button {
    this.add(b.el, x, y, 'centre', w, h);
    return b;
  }

  /** Lamp centred on (x, y). Its class carries the lit state. */
  led(x: number, y: number, ariaLabel: string): HTMLDivElement {
    const dot = document.createElement('div');
    dot.className = 'cp-led';
    dot.setAttribute('role', 'img');
    dot.setAttribute('aria-label', ariaLabel);
    this.add(dot, x, y, 'centre');
    return dot;
  }

  /** Knob centred on (x, y); its value line starts ('l') or ends ('r') at readout [x, top]. */
  knob(k: ParamKnob, x: number, y: number, d: number, readout: [number, number, 'l' | 'r']): ParamKnob {
    this.layer.appendChild(k.knob.el);
    this.knobs.push({ knob: k.knob, x, y, d, readout });
    return k;
  }

  /** Lay everything out for a region of cw x ch css px. */
  fit(cw: number, ch: number): void {
    if (cw <= 0 || ch <= 0) return;
    const sx = Math.min(cw / this.w, ch / DESIGN_H);
    const sy = Math.min(ch / DESIGN_H, sx * MAX_STRETCH);
    const W = this.w * sx;
    const H = DESIGN_H * sy;
    const r = this.root.style;
    r.setProperty('--s', sx.toFixed(4));
    r.width = `${W}px`;
    r.height = `${H}px`;
    r.left = `${(cw - W) / 2}px`;
    r.top = `${(ch - H) / 2}px`;
    this.bridge.style.strokeWidth = `${9 * sx}px`;
    for (const it of this.items) {
      const st = it.el.style;
      const w = it.w !== undefined ? it.w * sx : 0;
      const h = it.h !== undefined ? it.h * sx : 0;
      if (it.w !== undefined) st.width = `${w}px`;
      if (it.h !== undefined) st.height = `${h}px`;
      if (it.anchor === 'centre') {
        st.left = `${it.x * sx - w / 2}px`;
        st.top = `${it.y * sy - h / 2}px`;
        if (it.w === undefined) st.transform = 'translate(-50%, -50%)';
      } else {
        st.left = `${it.x * sx}px`;
        st.top = `${it.y * sy}px`;
        st.transform = it.anchor === 'middle' ? 'translateX(-50%)' : it.anchor === 'end' ? 'translateX(-100%)' : '';
      }
    }
    for (const k of this.knobs) {
      const d = Math.round(k.d * sx);
      k.knob.setSize(d);
      const st = k.knob.el.style;
      const left = k.x * sx - d / 2;
      const top = k.y * sy - d / 2;
      st.width = `${d}px`;
      st.height = `${d}px`;
      st.left = `${left}px`;
      st.top = `${top}px`;
      const ro = k.knob.el.querySelector<HTMLElement>('.knob-readout');
      if (ro) {
        const [rx, ry, side] = k.readout;
        ro.style.top = `${ry * sy - top}px`;
        if (side === 'l') ro.style.left = `${rx * sx - left}px`;
        else ro.style.right = `${left + d - rx * sx}px`;
      }
    }
  }
}

/** Keep the drawing fitted to its region (hidden regions report 0 and are skipped). */
function fitToHost(host: HTMLElement, d: Drawing): void {
  const fit = (): void => d.fit(host.clientWidth, host.clientHeight);
  new ResizeObserver(fit).observe(host);
  fit();
}

/** An "In"-style key with its caption printed above, as on the desk. */
function captionedKey(d: Drawing, b: Button, caption: string, x: number, y: number, w = 26, h = 22): Button {
  d.text('cap', caption, x, y - 17, 'middle');
  return d.key(b, x, y, w, h);
}

// ---- Left panel: Library, Gain, HPF, Gate, Comp, Pan ------------------------------------

/** Design positions (laptop units) of the left panel. */
const LEFT = {
  w: 190,
  frame: 'M190 4 C 162 4, 150 10, 122 10 L 14 10 Q 2 10 2 22 L 2 232 L 80 328 Q 85 335 94 335 L 190 335',
  bridge: 'M60 38 C 57 64, 57 82, 60 106 C 63 130, 75 148, 82 170 C 89 192, 100 210, 106 232',
  lines: ['M30 106 H 38', 'M51 170 H 60', 'M75 232 H 84', 'M108 288 L 115 275 Q 117 272 121 272 H 141 Q 145 272 147 275 L 154 288'],
  // Library box and the Insert box with its notched corner.
  extra:
    '<rect class="kp-frame" x="142" y="16" width="45" height="50" rx="5"/>' +
    '<path class="kp-frame" d="M135 86 H 187 V 122 H 141 L 135 116 Z"/><path class="kp-fill" d="M135 116 L 141 122 H 135 Z"/>',
  knobs: { gain: [60, 38], hpf: [60, 106], gate: [82, 170], comp: [106, 232], pan: [131, 302] },
  keys: { hpf: [17, 106], gate: [38, 170], comp: [62, 232] },
} as const;

/** Label block right of a left-panel knob: name (underlined back to the knob), sub-label. */
function labelRight(d: Drawing, [cx, cy]: readonly [number, number], name: string, sub: string): void {
  d.text('name', name, cx + 23, cy - 4, 'start').classList.add('kp-ul-l');
  d.text('sub', sub, cx + 25, cy + 10, 'start');
}

export function mountChanPanel(host: HTMLElement, ctx: UiContext): void {
  const { store } = ctx;
  host.innerHTML = '';
  const d = new Drawing(host, LEFT.w, LEFT);
  d.root.classList.add('chanpanel');
  d.root.dataset['testid'] = 'chan-panel';

  // Library key, top right as on the desk. Opens the library for the page shown.
  const libKey = createButton('', {
    variant: 'plain',
    className: 'kp-key',
    ariaLabel: 'Library',
    onClick: () => {
      const st = store.get();
      openLibrary(ctx, libraryKindFor(st.ui.tab, st.ui.screen));
    },
  });
  libKey.el.dataset['testid'] = 'lib-key';
  captionedKey(d, libKey, 'Library', 164.5, 49, 30, 22);

  // Insert Active: on the desk, not in Mixbench. Named, never lit.
  const insert = document.createElement('button');
  insert.type = 'button';
  insert.className = 'kp-insert';
  insert.setAttribute('aria-disabled', 'true');
  insert.setAttribute('aria-label', 'Insert (not in Mixbench yet)');
  insert.innerHTML = '<span>Insert</span><span>Active</span><i class="kp-insert-led"></i>';
  d.add(insert, 135, 86, 'start', 52, 36);

  // One ? key for the panel: it explains the block the knobs are on (the screen's
  // tab, or the row last touched), so Pan is reachable too.
  const learn = createLearnKey('preamp', { className: 'is-corner kp-learn' });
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
  d.add(learn, 14, 22, 'centre');

  let sel = store.get().ui.selected;
  const K = LEFT.knobs;
  // Value line under the sub-label, starting where the labels start.
  const ro = ([cx, cy]: readonly [number, number]): [number, number, 'l'] => [cx + 25, cy + 14, 'l'];
  // Whole dB, as the desk prints them: the value line is short and the GR lamp sits on it.
  const wholeDb = (v: number): string => P.fmtDbSigned(v, 0);

  const gain = d.knob(paramKnob(ctx, P.preampGain(sel), { size: PANEL_KNOB_PX, format: wholeDb, onTouch: touch('gain', 'preamp') }), ...K.gain, PANEL_KNOB_PX, ro(K.gain));
  labelRight(d, K.gain, 'Preamp', 'Gain');
  d.text('cap', 'Pk', 22, 58, 'middle');
  const gainPk = d.led(22, 65, 'Peak: input reached -3 dBFS');

  const hpfIn = paramKey(ctx, P.hpfOn(sel), { ariaLabel: 'HPF in', onTouch: touch('hpf', 'hpf') });
  captionedKey(d, hpfIn.button, 'In', ...LEFT.keys.hpf);
  const hpf = d.knob(paramKnob(ctx, P.hpfFreq(sel), { size: PANEL_KNOB_PX, onTouch: touch('hpf', 'hpf') }), ...K.hpf, PANEL_KNOB_PX, ro(K.hpf));
  labelRight(d, K.hpf, 'HPF', 'Freq');

  const gateIn = paramKey(ctx, P.gateOn(sel), { ariaLabel: 'Gate in', onTouch: touch('gate', 'gate') });
  captionedKey(d, gateIn.button, 'In', ...LEFT.keys.gate);
  const gate = d.knob(paramKnob(ctx, P.gateThreshold(sel), { size: PANEL_KNOB_PX, format: wholeDb, onTouch: touch('gate', 'gate') }), ...K.gate, PANEL_KNOB_PX, ro(K.gate));
  labelRight(d, K.gate, 'Gate', 'Thres');
  const gateLed = d.led(154, 189.5, 'Gate open (green) or closed (red)');
  d.text('gr', 'GR', 159, 193);

  const compIn = paramKey(ctx, P.compOn(sel), { ariaLabel: 'Compressor in', onTouch: touch('comp', 'comp') });
  captionedKey(d, compIn.button, 'In', ...LEFT.keys.comp);
  const comp = d.knob(paramKnob(ctx, P.compThreshold(sel), { size: PANEL_KNOB_PX, format: wholeDb, onTouch: touch('comp', 'comp') }), ...K.comp, PANEL_KNOB_PX, ro(K.comp));
  labelRight(d, K.comp, 'Comp', 'Thres');
  const compLed = d.led(166, 251.5, 'Compressor gain reduction');
  d.text('gr', 'GR', 171, 255);
  d.text('cap', 'Pk', 80, 266, 'end');
  const compPk = d.led(86, 262, 'Peak: compressor input reached -3 dBFS');

  // Pan: a small arch of three lights over the knob, L and R beside it.
  const panL = d.led(123, 279, 'Panned left');
  const panC = d.led(131, 279, 'Centred');
  const panR = d.led(139, 279, 'Panned right');
  d.text('cap', 'L', 104, 293, 'middle');
  d.text('cap', 'R', 158, 293, 'middle');
  const pan = d.knob(paramKnob(ctx, panDesc(sel), { size: PAN_KNOB_PX, onTouch: () => aim('pan') }), ...K.pan, PAN_KNOB_PX, [152, 325, 'l']);
  d.text('name', 'Pan', 131, 334, 'middle');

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
  let panShown = NaN;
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
      panC.classList.toggle('is-on', Math.abs(p) <= 0.001);
      panL.style.setProperty('--lvl', String(Math.min(1, -p)));
      panR.style.setProperty('--lvl', String(Math.min(1, p)));
    }
  };
  render(store.get());
  store.subscribe(render);
  fitToHost(host, d);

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

// ---- Right panel: PEQ In, Width / Freq / Gain stepping down to the left, band keys at the right ----

const RIGHT = {
  w: 200,
  frame: 'M0 4 C 28 4, 40 10, 68 10 L 186 10 Q 198 10 198 22 L 198 236 L 120 328 Q 115 335 106 335 L 0 335',
  bridge: 'M124 52 C 128 84, 130 112, 128 140 C 126 172, 112 200, 104 228',
  // Band key column links, PEQ In key to the bar, and the EQ corner bracket.
  lines: ['M172 60 V 78 M174 122 V 140 M172 184 Q 172 196 166 204', 'M53 98 H 128'],
  extra: '<path class="kp-frame" d="M84 278 V 298 Q 84 308 94 308 H 124"/>',
  knobs: { width: [124, 52], freq: [128, 140], gain: [104, 228] },
  /** HF at the top, LF stepped down and to the left, as on the desk. */
  bands: { 3: [172, 48], 2: [174, 110], 1: [172, 172], 0: [160, 232] },
} as const;

/** Name left of a right-panel knob, underlined back to the knob; the value reads under it. */
function labelLeft(d: Drawing, [cx, cy]: readonly [number, number], name: string): void {
  d.text('name', name, cx - 23, cy - 4, 'end').classList.add('kp-ul-r');
}

export function mountEqPanel(host: HTMLElement, ctx: UiContext): void {
  const { store } = ctx;
  host.innerHTML = '';
  const d = new Drawing(host, RIGHT.w, RIGHT);
  d.root.classList.add('eqpanel');
  d.root.dataset['testid'] = 'eq-panel';

  let sel = store.get().ui.selected;
  let band: Band = 1; // LM: the band most often reached for first
  const touch = (): void => followTab(ctx, 'peq');
  const K = RIGHT.knobs;
  // Value line under the name, ending where the name ends.
  const ro = ([cx, cy]: readonly [number, number]): [number, number, 'r'] => [cx - 27, cy + 1, 'r'];

  const peqIn = paramKey(ctx, P.peqOn(sel), { ariaLabel: 'PEQ in', onTouch: touch });
  captionedKey(d, peqIn.button, 'In', 40, 98);
  const width = d.knob(paramKnob(ctx, P.peqQ(sel, band), { size: PANEL_KNOB_PX, onTouch: touch }), ...K.width, PANEL_KNOB_PX, ro(K.width));
  labelLeft(d, K.width, 'Width');
  const freq = d.knob(paramKnob(ctx, P.peqFreq(sel, band), { size: PANEL_KNOB_PX, onTouch: touch }), ...K.freq, PANEL_KNOB_PX, ro(K.freq));
  labelLeft(d, K.freq, 'Freq');
  const gain = d.knob(paramKnob(ctx, P.peqGain(sel, band), { size: PANEL_KNOB_PX, onTouch: touch }), ...K.gain, PANEL_KNOB_PX, ro(K.gain));
  labelLeft(d, K.gain, 'Gain');
  d.text('cap', 'Pk', 56, 258, 'middle');
  const gainPk = d.led(56, 265, 'Peak: PEQ output reached -3 dBFS');

  const bandKeys: Button[] = BANDS.map((b) =>
    createButton('', {
      variant: 'plain',
      toggle: true,
      className: 'ep-band kp-key',
      ariaLabel: `${P.BAND_NAMES[b]} band`,
      onClick: () => {
        band = b;
        rebind();
        touch();
      },
    }),
  );
  for (const b of [...BANDS].reverse()) {
    bandKeys[b]!.el.dataset['band'] = String(b);
    const [x, y] = RIGHT.bands[b];
    captionedKey(d, bandKeys[b]!, P.BAND_NAMES[b], x, y, 30, 22);
  }
  d.text('eq', 'EQ', 96, 301);
  d.add(createLearnKey('peq', { className: 'is-corner kp-learn' }), 14, 324, 'centre');

  const rebind = (): void => {
    width.bind(P.peqQ(sel, band));
    freq.bind(P.peqFreq(sel, band));
    gain.bind(P.peqGain(sel, band));
    peqIn.bind(P.peqOn(sel));
    bandKeys.forEach((k, i) => k.setActive(i === band));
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
  fitToHost(host, d);

  // Pk lamp: the PEQ's output is the compressor's input (the chain runs PEQ then Comp).
  let pkShown = false;
  onFrame(() => {
    const st = store.get();
    if (st.ui.viewMode === 'mix') return;
    const m = ctx.engine.meters.channels[st.ui.selected];
    const pk = !!m && m.compInDb >= PK_DBFS;
    if (pk !== pkShown) {
      pkShown = pk;
      gainPk.classList.toggle('is-pk', pk);
    }
  });
}
