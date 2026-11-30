// Processing overview: the 8 strips of the selected channel's bank side by side. Touch a block to Sel and open its page.
import type { AppState, ChannelState } from '../../state/model';
import type { MeterSnapshot } from '../../audio/types';
import { hpfResponseDb, peqResponseDb } from '../../audio/dsp/peq';
import { BANK_SIZE, firstInBank } from '../../state/layers';
import { toMeter } from '../meterscale';
import { drawMeterBar } from '../widgets/meter';
import { createLearnKey } from '../learn/learn';
import { Canvas2D, cssVar, valToY } from './graph';
import { el, type TabContext, type TabView } from './common';
import { bankKeys, OVERVIEW_ROWS, overviewModel, type OverviewColumn, type OverviewRow } from './overview-model';

/** Points on each small PEQ curve (log spaced, 20 Hz to 20 kHz). */
const N_CURVE = 48;
/** PEQ curve range in dB. */
const EQ_RANGE = 15;
/** Comp GR bar full scale in dB. */
const GR_FULL = 20;

interface Col {
  root: HTMLElement;
  head: HTMLButtonElement;
  num: HTMLElement;
  name: HTMLElement;
  cells: Map<OverviewRow['id'], HTMLButtonElement>;
  gain: HTMLElement;
  pad: HTMLElement;
  hpfIn: HTMLElement;
  hpfVal: HTMLElement;
  gateIn: HTMLElement;
  gateLamp: HTMLElement;
  gateGr: HTMLElement;
  peqIn: HTMLElement;
  compIn: HTMLElement;
  compFill: HTMLElement;
  compGr: HTMLElement;
  curve: Canvas2D;
  meter: Canvas2D;
  eqDb: Float32Array;
  hpfDb: Float32Array;
  // Shown values, so the DOM and canvases change only when something does.
  model: OverviewColumn | null;
  channelShown: number | null | undefined;
  textKey: string;
  curveKey: string;
  hpfOn: boolean;
  peqOn: boolean;
  peak: number;
  hold: number;
  gateShown: number; // -1 none, 0 closed, 1 open
  gateGrShown: number;
  compGrShown: number;
}

function inChip(parent: HTMLElement): HTMLElement {
  const s = el('span', 'ovw-in', parent);
  s.textContent = 'In';
  return s;
}

export function createOverviewTab(tc: TabContext): TabView {
  const { ctx } = tc;
  const root = el('div', 'screen-body ovw');
  root.dataset['testid'] = 'overview';

  // ---- Bar: layer, bank keys, Learn ------------------------------------------------
  const bar = el('div', 'ovw-bar', root);
  const layerLbl = el('span', 'ovw-layer', bar);
  const bankRow = el('div', 'ovw-banks', bar);
  bankRow.setAttribute('role', 'group');
  bankRow.setAttribute('aria-label', 'Banks');
  const bankBtns: HTMLButtonElement[] = [];
  for (let b = 0; b < 3; b++) {
    const k = el('button', 'cbtn ovw-bank', bankRow);
    k.type = 'button';
    k.dataset['bank'] = String(b);
    k.dataset['testid'] = `overview-bank-${b}`;
    k.addEventListener('click', () => {
      ctx.store.update((d) => {
        const id = firstInBank(d.mix.layers, { layer: shownLayer, bank: b });
        if (id !== null) d.ui.selected = id;
      });
    });
    bankBtns.push(k);
  }
  el('span', 'ovw-spacer', bar);
  bar.appendChild(createLearnKey('overview'));

  // ---- Grid: row labels + 8 columns -------------------------------------------------
  const grid = el('div', 'ovw-grid', root);
  const labels = el('div', 'ovw-labels', grid);
  labels.setAttribute('aria-hidden', 'true');
  el('span', 'ovw-label', labels);
  for (const r of OVERVIEW_ROWS) {
    const l = el('span', 'ovw-label', labels);
    l.textContent = r.label;
    l.dataset['row'] = r.id;
  }

  const curveCol = cssVar('--scr-curve', '#e9c84a');
  const dim = cssVar('--text-dim', '#9aa1ab');
  const gridCol = cssVar('--scr-grid-strong', '#2e3542');
  const hpfCol = cssVar('--scr-hpf', '#3fb950');

  const freqs = new Float64Array(N_CURVE);
  for (let i = 0; i < N_CURVE; i++) freqs[i] = 20 * Math.pow(1000, i / (N_CURVE - 1));

  const cols: Col[] = [];
  for (let i = 0; i < BANK_SIZE; i++) {
    const c = el('div', 'ovw-col', grid);
    c.dataset['slot'] = String(i);
    const head = el('button', 'ovw-head', c);
    head.type = 'button';
    head.dataset['go'] = 'sel';
    const num = el('span', 'ovw-num', head);
    const name = el('span', 'ovw-name', head);
    const cells = new Map<OverviewRow['id'], HTMLButtonElement>();
    for (const r of OVERVIEW_ROWS) {
      const b = el('button', `ovw-cell ovw-${r.id}`, c);
      b.type = 'button';
      b.dataset['go'] = r.tab;
      b.dataset['row'] = r.id;
      cells.set(r.id, b);
    }
    const gainCell = cells.get('gain')!;
    const gain = el('span', 'ovw-v', gainCell);
    el('span', 'ovw-unit', gainCell).textContent = 'dB';
    const pad = el('span', 'ovw-flag', gainCell);
    pad.textContent = 'Pad';
    const hpfCell = cells.get('hpf')!;
    const hpfIn = inChip(hpfCell);
    const hpfVal = el('span', 'ovw-v', hpfCell);
    const gateCell = cells.get('gate')!;
    const gateIn = inChip(gateCell);
    const gateLamp = el('span', 'ovw-lamp', gateCell);
    const gateGr = el('span', 'ovw-v ovw-gr', gateCell);
    const peqCell = cells.get('peq')!;
    const curveWrap = el('span', 'ovw-curve', peqCell);
    const peqIn = inChip(peqCell);
    const compCell = cells.get('comp')!;
    const compIn = inChip(compCell);
    const compBar = el('span', 'ovw-grbar', compCell);
    const compFill = el('span', 'ovw-grfill', compBar);
    const compGr = el('span', 'ovw-v ovw-gr', compCell);
    const meterWrap = el('div', 'ovw-meter', c);
    meterWrap.setAttribute('aria-hidden', 'true');
    const col: Col = {
      root: c, head, num, name, cells, gain, pad, hpfIn, hpfVal, gateIn, gateLamp, gateGr, peqIn, compIn, compFill, compGr,
      curve: new Canvas2D(curveWrap, 'ovw-canvas'),
      meter: new Canvas2D(meterWrap, 'ovw-canvas'),
      eqDb: new Float32Array(N_CURVE),
      hpfDb: new Float32Array(N_CURVE),
      model: null, channelShown: undefined, textKey: '', curveKey: '', hpfOn: false, peqOn: false,
      peak: NaN, hold: NaN, gateShown: NaN, gateGrShown: NaN, compGrShown: NaN,
    };
    col.curve.onDraw((g, w, h) => drawCurve(col, g, w, h));
    col.meter.onDraw((g, w, h) => {
      if (col.model === null || col.model.channel === null) return;
      drawMeterBar(g, 0, 0, w, h, toMeter(col.peak), toMeter(col.hold));
    });
    cols.push(col);
  }

  function drawCurve(col: Col, g: CanvasRenderingContext2D, w: number, h: number): void {
    if (col.model === null || col.model.channel === null) return;
    const zy = Math.round(valToY(0, -EQ_RANGE, EQ_RANGE, 2, h - 2)) + 0.5;
    g.strokeStyle = gridCol;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, zy);
    g.lineTo(w, zy);
    g.stroke();
    const trace = (data: Float32Array): void => {
      g.beginPath();
      for (let i = 0; i < N_CURVE; i++) {
        const x = (w * i) / (N_CURVE - 1);
        const y = valToY(data[i] ?? 0, -EQ_RANGE, EQ_RANGE, 2, h - 2);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
    };
    // HPF as its own fill: what it removes, between its curve and 0 dB.
    if (col.hpfOn) {
      trace(col.hpfDb);
      g.lineTo(w, zy);
      g.lineTo(0, zy);
      g.closePath();
      g.fillStyle = hpfCol;
      g.globalAlpha = 0.55;
      g.fill();
      g.globalAlpha = 1;
    }
    trace(col.eqDb);
    g.lineWidth = 1.5;
    g.strokeStyle = col.peqOn ? curveCol : dim;
    g.globalAlpha = col.peqOn ? 1 : 0.6;
    g.stroke();
    g.globalAlpha = 1;
  }

  function computeCurve(col: Col, c: ChannelState): void {
    for (let i = 0; i < N_CURVE; i++) {
      const f = freqs[i]!;
      col.eqDb[i] = peqResponseDb(c.peq, f);
      col.hpfDb[i] = hpfResponseDb(c.hpf, f);
    }
    col.hpfOn = c.hpf.on;
    col.peqOn = c.peq.on;
  }

  // ---- Touch: Sel that channel, open the block's page ------------------------------
  grid.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-go]');
    const colEl = t?.closest<HTMLElement>('.ovw-col');
    if (!t || !colEl) return;
    const ch = cols[Number(colEl.dataset['slot'])]?.model?.channel;
    if (ch === null || ch === undefined) return;
    const go = t.dataset['go'];
    ctx.store.update((d) => {
      d.ui.selected = ch;
      if (go && go !== 'sel') {
        const row = OVERVIEW_ROWS.find((r) => r.tab === go);
        if (row) d.ui.tab = row.tab;
        d.ui.screen = 'processing';
      }
    });
  });

  // ---- State -> DOM ------------------------------------------------------------------
  let shownLayer = 0;
  let barKey = '';
  function update(state: Readonly<AppState>): void {
    const m = overviewModel(state);
    shownLayer = m.ref.layer;
    const keys = bankKeys(state, m.ref.layer);
    const bk = JSON.stringify([m.layerLabel, m.ref.bank, keys]);
    if (bk !== barKey) {
      barKey = bk;
      layerLbl.textContent = m.layerLabel;
      keys.forEach((k, i) => {
        const b = bankBtns[i]!;
        b.textContent = k.label;
        b.disabled = k.empty;
        const on = k.bank === m.ref.bank;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', String(on));
        b.setAttribute('aria-label', `Bank ${k.label}`);
      });
    }
    m.columns.forEach((mc, i) => {
      const col = cols[i]!;
      const c = mc.channel === null ? undefined : state.mix.channels[mc.channel];
      col.model = mc;
      const tk = JSON.stringify(mc);
      if (tk !== col.textKey) {
        const channelChanged = col.channelShown !== mc.channel;
        col.channelShown = mc.channel;
        col.textKey = tk;
        const empty = mc.channel === null;
        col.root.classList.toggle('is-empty', empty);
        col.root.classList.toggle('is-dim', !mc.live);
        col.root.classList.toggle('is-sel', mc.selected);
        col.root.dataset['channel'] = empty ? '' : String(mc.channel);
        col.head.style.setProperty('--ch', mc.color || 'transparent');
        col.num.textContent = mc.num;
        col.name.textContent = mc.name;
        col.head.setAttribute('aria-pressed', String(mc.selected));
        const who = empty ? `Strip ${m.ref.bank * BANK_SIZE + i + 1}, empty` : `channel ${mc.num} ${mc.name}`;
        col.head.setAttribute('aria-label', empty ? who : `Sel ${who}`);
        for (const r of OVERVIEW_ROWS) {
          const b = col.cells.get(r.id)!;
          b.disabled = empty;
          b.setAttribute('aria-label', empty ? `${r.label}: ${who}` : `${r.label} page, ${who}`);
        }
        col.head.disabled = empty;
        col.gain.textContent = mc.gain;
        col.pad.classList.toggle('is-on', mc.pad);
        col.hpfVal.textContent = mc.hpf;
        col.hpfIn.classList.toggle('is-on', mc.hpfOn);
        col.gateIn.classList.toggle('is-on', mc.gateOn);
        col.peqIn.classList.toggle('is-on', mc.peqOn);
        col.compIn.classList.toggle('is-on', mc.compOn);
        col.cells.get('hpf')!.classList.toggle('is-out', !mc.hpfOn);
        col.cells.get('gate')!.classList.toggle('is-out', !mc.gateOn);
        col.cells.get('peq')!.classList.toggle('is-out', !mc.peqOn);
        col.cells.get('comp')!.classList.toggle('is-out', !mc.compOn);
        if (channelChanged) {
          // New channel in this strip: live parts start again from nothing.
          col.peak = NaN;
          col.gateShown = NaN;
          col.gateGrShown = NaN;
          col.compGrShown = NaN;
          col.meter.render();
        }
      }
      const ck = c ? JSON.stringify([c.id, c.peq, c.hpf]) : 'none';
      if (ck !== col.curveKey) {
        col.curveKey = ck;
        if (c) computeCurve(col, c);
        col.curve.invalidate();
      }
    });
  }

  // ---- Live meters: drawn only when a value moves -----------------------------------
  function frame(meters: MeterSnapshot): void {
    for (const col of cols) {
      const id = col.model?.channel;
      if (id === null || id === undefined) continue;
      const m = meters.channels[id];
      if (!m) continue;
      const pk = Math.round(m.inPeakDb * 2) / 2;
      const hd = Math.round(m.inHoldDb * 2) / 2;
      if (pk !== col.peak || hd !== col.hold) {
        col.peak = pk;
        col.hold = hd;
        col.meter.render();
      }
      const gateOn = col.model!.gateOn;
      const open = gateOn ? (m.gateOpen ? 1 : 0) : -1;
      if (open !== col.gateShown) {
        col.gateShown = open;
        col.gateLamp.classList.toggle('is-open', open === 1);
        col.gateLamp.classList.toggle('is-closed', open === 0);
      }
      const ggr = gateOn ? Math.round(Math.min(0, m.gateGrDb)) : 0;
      if (ggr !== col.gateGrShown) {
        col.gateGrShown = ggr;
        col.gateGr.textContent = ggr <= -1 ? String(ggr) : '';
      }
      const cgr = col.model!.compOn ? Math.round(Math.min(0, m.compGrDb) * 2) / 2 : 0;
      if (cgr !== col.compGrShown) {
        col.compGrShown = cgr;
        col.compFill.style.transform = `scaleX(${Math.min(1, -cgr / GR_FULL)})`;
        col.compGr.textContent = cgr <= -1 ? cgr.toFixed(0) : '';
      }
    }
  }

  const view: TabView = {
    el: root,
    update,
    frame,
    destroy() {
      for (const col of cols) {
        col.curve.destroy();
        col.meter.destroy();
      }
      root.remove();
    },
  };
  update(ctx.store.get());
  return view;
}
