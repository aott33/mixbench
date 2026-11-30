// PEQ page: graph (per-band fills, summed EQ curve, HPF fill, band markers, RTA, level meter), four band columns, RTA and In keys.
// Width is shown in octaves; the model stores Q.
import { hpfResponse } from '../../audio/dsp/hpf';
import type { AppState, BandType, PeqBand } from '../../state/model';
import type { MeterSnapshot } from '../../audio/types';
import { SPECTRUM_BINS } from '../../audio/types';
import { BAND_Q_MAX, BAND_Q_MIN, clamp, invLogScale } from '../../audio/dsp/math';
import { METER_MAX, METER_MIN, PK_DBFS, toMeter } from '../meterscale';
import { Canvas2D, cssVar, drawFreqDbGrid, freqToX, gridStyle, meterColours, plotArea, valToY, xToFreq, yToVal } from './graph';
import { createLearnKey } from '../learn/learn';
import { addExpandButton, addResetButton, channelOf, el, metersOf, outNotice, Widgets, type TabContext, type TabView } from './common';
import * as P from './params';
import { addLibraryKey } from '../library/library';
import type { ParamDesc, ValueBox } from '../widgets/valuebox';
import { RTA_BAND_COUNT, RTA_BANDS_HZ, rtaAggregate, rtaBandEdges, rtaBinRanges, rtaLoudest, RtaPeakHold } from './rta';

const DB_LO = -15;
const DB_HI = 15;
const N_POINTS = 256;
const HIT_RADIUS = 14;
const BAND_COLOUR_VARS = ['--band-1', '--band-2', '--band-3', '--band-4'];
/** Plot padding: dB labels left, the level meter (bar + Pk/dB labels) right, Hz labels below. */
export const PEQ_PAD = { l: 30, r: 46, t: 8, b: 16 };
const METER_TICKS: readonly number[] = [10, 0, -10, -20, -30, -40];
/** Added to AnalyserNode levels so a full-scale sine reads about 0 dBFS (Blackman window, 1/N scaling). */
export const RTA_CAL_DB = 11;

type BandIndex = 0 | 1 | 2 | 3;

/** Debug/e2e hook: the latest RTA band levels of the visible PEQ page. */
export interface RtaDebug {
  bandsHz: readonly number[];
  levels: number[];
  loudest: number;
  active: boolean;
}

/** Icons for the LF/HF band types (shelf, bell, HPF/LPF), as 24x14 polylines. */
const TYPE_ICON: Record<BandType, string> = {
  shelf: 'M2 11 L8 11 C 12 11, 12 3, 16 3 L22 3',
  bell: 'M2 11 C 8 11, 9 3, 12 3 C 15 3, 16 11, 22 11',
  hpf: 'M2 12 C 8 12, 9 3, 14 3 L22 3',
  lpf: 'M2 3 L10 3 C 15 3, 16 12, 22 12',
};
const TYPE_NAME: Record<BandType, string> = { shelf: 'Shelf', bell: 'Bell', hpf: 'High-pass (12 dB/oct)', lpf: 'Low-pass (12 dB/oct)' };

/** Position of a value within its range (0..1), on the descriptor's scale. */
export function paramFraction(d: Pick<ParamDesc, 'min' | 'max' | 'scale'>, v: number): number {
  if (d.scale === 'log') return clamp(invLogScale(v, d.min, d.max), 0, 1);
  return clamp((v - d.min) / (d.max - d.min), 0, 1);
}

export function createPeqTab(tc: TabContext): TabView {
  const { ctx, channel } = tc;
  const root = el('div', 'screen-body peq-page');
  const w = new Widgets(ctx);
  const st = gridStyle();
  const mc = meterColours();
  const curveCol = cssVar('--scr-curve', '#e9c84a');
  const hpfCol = cssVar('--scr-hpf', '#3fb950');
  const rtaCol = cssVar('--rta-bar', '#b9d64a');
  const rtaHot = cssVar('--rta-hot', '#e5484d');
  const rtaHold = cssVar('--rta-hold', '#e6e8eb');
  const bandCols = BAND_COLOUR_VARS.map((v, i) => cssVar(v, ['#d957c9', '#3fc8d8', '#4d8ef7', '#e5484d'][i] ?? '#fff'));

  // ---- Curve data -----------------------------------------------------------
  const freqs = new Float32Array(N_POINTS);
  const outDb = new Float32Array(N_POINTS);
  const hpfDb = new Float32Array(N_POINTS);
  const bandDb = [0, 1, 2, 3].map(() => new Float32Array(N_POINTS));
  for (let i = 0; i < N_POINTS; i++) freqs[i] = 20 * Math.pow(1000, i / (N_POINTS - 1));
  let curveKey = '';
  let hpfKey = '';
  let hpfOn = false;
  let bands: PeqBand[] = [];
  let peqOn = true;
  let hover: BandIndex | -1 = -1;
  let dragging: BandIndex | -1 = -1;

  // ---- RTA data -------------------------------------------------------------
  const spectrum = new Float32Array(SPECTRUM_BINS);
  const rtaLevels = new Float32Array(RTA_BAND_COUNT).fill(-120);
  const rtaHoldState = new RtaPeakHold(RTA_BAND_COUNT);
  let rtaRanges = rtaBinRanges(ctx.engine.spectrumBinHz(), SPECTRUM_BINS);
  let rtaBinHz = ctx.engine.spectrumBinHz();
  let rtaOn = false;
  let rtaHasData = false;
  let rtaLoud = -1;
  // Level meter on the graph's right edge (channel input, console units).
  let meterPeak = -120;
  let meterHold = -120;
  const debug: RtaDebug = { bandsHz: RTA_BANDS_HZ, levels: Array.from(rtaLevels), loudest: -1, active: false };
  (window as unknown as { __fohRta?: RtaDebug }).__fohRta = debug;

  function recompute(state: Readonly<AppState>): void {
    const c = channelOf(state, channel);
    if (!c) return;
    bands = c.peq.bands;
    peqOn = c.peq.on;
    let dirty = false;
    const key = JSON.stringify(c.peq);
    if (key !== curveKey) {
      curveKey = key;
      try {
        ctx.engine.getEqResponse(channel, freqs, outDb);
        bandDb.forEach((arr, i) => ctx.engine.getBandResponse(channel, i, freqs, arr));
      } catch {
        outDb.fill(0);
        for (const arr of bandDb) arr.fill(0);
      }
      dirty = true;
    }
    const hk = JSON.stringify(c.hpf);
    if (hk !== hpfKey) {
      hpfKey = hk;
      hpfOn = c.hpf.on;
      try {
        if (c.hpf.on) ctx.engine.getHpfResponse(channel, freqs, hpfDb);
        // Out: still draw where the cutoff sits, as an outline, so turning it is visible.
        else hpfResponse(true, c.hpf.freq, c.hpf.slope, freqs, hpfDb);
      } catch {
        hpfDb.fill(0);
      }
      dirty = true;
    }
    if (dirty) graph.invalidate();
  }

  // ---- Graph ----------------------------------------------------------------
  const top = el('div', 'peq-top', root);
  const gw = el('div', 'graph-wrap peq-graph', top);
  const graph = new Canvas2D(gw, 'graph');
  const expandBtn = addExpandButton(gw, ctx);
  const notice = outNotice(gw, 'PEQ');
  // Per-band readout over the graph while expanded (the band columns are hidden then).
  const bandLegend = el('div', 'peq-legend', gw);
  const bandLegendItems = [0, 1, 2, 3].map((i) => {
    const item = el('span', 'peq-legend-band', bandLegend);
    item.style.setProperty('--band', bandCols[i] ?? '#fff');
    return item;
  });
  let legendKey = '';
  function updateLegend(c: { peq: { bands: PeqBand[] } }, expanded: boolean): void {
    if (!expanded) return;
    const key = JSON.stringify(c.peq.bands);
    if (key === legendKey) return;
    legendKey = key;
    c.peq.bands.forEach((b, i) => {
      const item = bandLegendItems[i];
      if (!item) return;
      const width = b.type === 'bell' ? `${P.fmtWidthFromQ(b.q)} oct` : b.type.toUpperCase();
      const gain = P.isFilterBand(b.type) ? '' : ` ${P.fmtDbSigned(b.gainDb)} dB`;
      item.textContent = `${P.BAND_NAMES[i] ?? ''} ${P.fmtFreq(b.freq)} ${P.freqUnit(b.freq)}${gain} ${width}`;
    });
  }

  /** Gain shown for a band's marker: filters (HPF/LPF) have none, so they sit on 0 dB. */
  function pointGain(b: PeqBand): number {
    return P.isFilterBand(b.type) ? 0 : b.gainDb;
  }
  function pointXY(b: PeqBand, p: { x0: number; x1: number; y0: number; y1: number }): [number, number] {
    return [freqToX(b.freq, p.x0, p.x1), valToY(pointGain(b), DB_LO, DB_HI, p.y0, p.y1)];
  }
  /** Traces a response curve (dB per point) across the plot as a path. */
  function tracePath(g: CanvasRenderingContext2D, db: Float32Array, p: { x0: number; x1: number; y0: number; y1: number }): void {
    for (let i = 0; i < N_POINTS; i++) {
      const x = p.x0 + ((p.x1 - p.x0) * i) / (N_POINTS - 1);
      const y = valToY(db[i] ?? 0, DB_LO, DB_HI, p.y0, p.y1);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
  }
  /** y for an RTA / meter level in console units, spanning the whole plot height. */
  function levelY(meterUnits: number, p: { y0: number; y1: number }): number {
    return valToY(meterUnits, METER_MIN, METER_MAX, p.y0, p.y1);
  }

  graph.onDraw((g, cw, ch) => {
    const p = plotArea(cw, ch, PEQ_PAD);
    drawFreqDbGrid(g, p, DB_LO, DB_HI, 6, st, 20, 20000, { label: new Set([50, 100, 200, 500, 1000, 2000, 5000, 10000]), dbLines: [-12, -6, 0, 6, 12], dbLabels: new Set([-12, -6, 6, 12]) });
    g.save();
    g.beginPath();
    g.rect(p.x0, p.y0, p.x1 - p.x0, p.y1 - p.y0);
    g.clip();
    const zeroY = valToY(0, DB_LO, DB_HI, p.y0, p.y1);

    // RTA bars (behind everything), 1/3-octave, console units on the meter scale.
    if (rtaOn && rtaHasData) {
      for (let b = 0; b < RTA_BAND_COUNT; b++) {
        const [lo, hi] = rtaBandEdges(b);
        const x0 = freqToX(lo, p.x0, p.x1) + 1;
        const x1 = freqToX(hi, p.x0, p.x1) - 1;
        const lvl = toMeter(rtaLevels[b]!);
        if (lvl > METER_MIN) {
          const y = levelY(lvl, p);
          g.fillStyle = b === rtaLoud ? rtaHot : rtaCol;
          g.globalAlpha = 0.55;
          g.fillRect(x0, y, Math.max(1, x1 - x0), p.y1 - y);
        }
        const hold = toMeter(rtaHoldState.hold[b]!);
        if (hold > METER_MIN) {
          const hy = Math.round(levelY(hold, p));
          g.globalAlpha = 0.9;
          g.fillStyle = rtaHold;
          g.fillRect(x0, hy - 1, Math.max(1, x1 - x0), 2);
        }
      }
      g.globalAlpha = 1;
    }

    // Each band's own response: a translucent fill between 0 dB and its curve, so overlaps blend.
    if (peqOn) {
      g.globalAlpha = 0.45;
      bandDb.forEach((db, i) => {
        g.beginPath();
        tracePath(g, db, p);
        g.lineTo(p.x1, zeroY);
        g.lineTo(p.x0, zeroY);
        g.closePath();
        g.fillStyle = bandCols[i] ?? '#fff';
        g.fill();
      });
      g.globalAlpha = 1;
    }

    // HPF: its own block. Shade what it removes: between its curve and 0 dB.
    if (hpfOn) {
      g.save();
      g.beginPath();
      g.rect(p.x0, p.y0, p.x1 - p.x0, p.y1 - p.y0);
      g.clip();
      g.beginPath();
      tracePath(g, hpfDb, p);
      g.lineTo(p.x1, zeroY);
      g.lineTo(p.x0, zeroY);
      g.closePath();
      g.fillStyle = hpfCol;
      g.globalAlpha = 0.6;
      g.fill();
      g.restore();
    } else {
      g.beginPath();
      tracePath(g, hpfDb, p);
      g.setLineDash([4, 4]);
      g.lineWidth = 1.5;
      g.strokeStyle = hpfCol;
      g.globalAlpha = 0.6;
      g.stroke();
      g.setLineDash([]);
      g.globalAlpha = 1;
    }

    // Summed PEQ curve (without the HPF).
    g.beginPath();
    tracePath(g, outDb, p);
    g.lineWidth = 2.5;
    g.strokeStyle = peqOn ? curveCol : st.text;
    g.globalAlpha = peqOn ? 1 : 0.5;
    if (!peqOn) g.setLineDash([5, 4]);
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 1;

    // Band markers: small squares in the band colour.
    bands.forEach((b, i) => {
      const [x, y] = pointXY(b, p);
      const col = bandCols[i] ?? '#fff';
      const active = i === dragging || i === hover;
      const s = active ? 7 : 5;
      g.fillStyle = col;
      g.fillRect(Math.round(x) - s, Math.round(y) - s, 2 * s, 2 * s);
      g.lineWidth = active ? 2 : 1;
      g.strokeStyle = active ? '#fff' : 'rgba(0,0,0,0.7)';
      g.strokeRect(Math.round(x) - s + 0.5, Math.round(y) - s + 0.5, 2 * s - 1, 2 * s - 1);
    });
    g.restore();

    // Level meter on the right edge (channel input, console units).
    const mx = p.x1 + 6;
    const mw = 8;
    g.fillStyle = mc.bg;
    g.fillRect(mx, p.y0, mw, p.y1 - p.y0);
    const lvl = toMeter(meterPeak);
    if (lvl > METER_MIN) {
      const y = levelY(clamp(lvl, METER_MIN, METER_MAX), p);
      g.fillStyle = lvl > 12 ? mc.red : lvl > 0 ? mc.yellow : mc.green;
      g.fillRect(mx, y, mw, p.y1 - y);
    }
    const hold = toMeter(meterHold);
    if (hold > METER_MIN) {
      const hy = Math.round(levelY(clamp(hold, METER_MIN, METER_MAX), p));
      g.fillStyle = hold > 12 ? mc.red : hold > 0 ? mc.yellow : '#e6e8eb';
      g.fillRect(mx, hy - 1, mw, 2);
    }
    g.font = mc.font;
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    const pk = meterHold >= PK_DBFS;
    g.fillStyle = pk ? mc.red : mc.text;
    g.fillText('Pk', mx + mw + 4, p.y0 + 5);
    g.fillStyle = mc.text;
    for (const t of METER_TICKS) {
      const y = levelY(t, p);
      if (y < p.y0 + 14) continue;
      g.fillText(String(t), mx + mw + 4, y);
    }
    if (!peqOn) {
      g.font = `bold 11px ${cssVar('--font', 'sans-serif')}`;
      g.fillStyle = st.text;
      g.textAlign = 'right';
      g.textBaseline = 'top';
      g.fillText('PEQ OUT', p.x1 - 4, p.y0 + 4);
    }
  });

  // ---- Interaction ----------------------------------------------------------
  function plot(): { x0: number; x1: number; y0: number; y1: number } {
    return plotArea(graph.width, graph.height, PEQ_PAD);
  }
  function hitTest(px: number, py: number): BandIndex | -1 {
    const p = plot();
    let best: BandIndex | -1 = -1;
    let bestD = HIT_RADIUS;
    bands.forEach((b, i) => {
      const [x, y] = pointXY(b, p);
      const d = Math.hypot(px - x, py - y);
      if (d <= bestD) {
        bestD = d;
        best = i as BandIndex;
      }
    });
    return best;
  }
  function local(e: PointerEvent | MouseEvent | WheelEvent): [number, number] {
    const r = graph.el.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }
  function setBand(b: BandIndex, fn: (band: PeqBand) => void, coalesce = true): void {
    ctx.store.update(
      (d) => {
        const c = d.mix.channels[channel];
        if (c) fn(c.peq.bands[b]);
      },
      { coalesce },
    );
  }

  let pid = -1;
  let lastX = 0;
  let lastY = 0;
  graph.el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const [x, y] = local(e);
    const b = hitTest(x, y);
    if (b === -1) return;
    e.preventDefault();
    dragging = b;
    pid = e.pointerId;
    lastX = x;
    lastY = y;
    graph.el.setPointerCapture(e.pointerId);
    gw.classList.add('is-dragging');
    gainBoxes[b]?.focus();
    ctx.store.beginGesture();
    graph.invalidate();
  });
  graph.el.addEventListener('pointermove', (e) => {
    const [x, y] = local(e);
    if (dragging === -1) {
      const h = hitTest(x, y);
      if (h !== hover) {
        hover = h;
        gw.classList.toggle('is-draggable', h >= 0);
        graph.invalidate();
      }
      return;
    }
    if (e.pointerId !== pid) return;
    const p = plot();
    const fine = e.shiftKey ? 0.1 : 1;
    const dx = (x - lastX) * fine;
    const dy = (y - lastY) * fine;
    lastX = x;
    lastY = y;
    const b: BandIndex = dragging;
    const band = bands[b];
    if (!band) return;
    const curX = freqToX(band.freq, p.x0, p.x1);
    const curY = valToY(band.gainDb, DB_LO, DB_HI, p.y0, p.y1);
    const freq = xToFreq(curX + dx, p.x0, p.x1);
    const filter = P.isFilterBand(band.type); // HPF/LPF: frequency only
    let gain = filter ? band.gainDb : yToVal(curY + dy, DB_LO, DB_HI, p.y0, p.y1);
    gain = Math.round(gain * 10) / 10;
    const f = Math.round(freq * 10) / 10;
    if (f === band.freq && gain === band.gainDb) return;
    setBand(b, (bb) => {
      bb.freq = clamp(f, 20, 20000);
      if (!filter) bb.gainDb = clamp(gain, DB_LO, DB_HI);
    });
  });
  const endDrag = (e: PointerEvent): void => {
    if (dragging < 0 || e.pointerId !== pid) return;
    dragging = -1;
    if (graph.el.hasPointerCapture(e.pointerId)) graph.el.releasePointerCapture(e.pointerId);
    gw.classList.remove('is-dragging');
    ctx.store.endGesture();
    graph.invalidate();
  };
  graph.el.addEventListener('pointerup', endDrag);
  graph.el.addEventListener('pointercancel', endDrag);
  graph.el.addEventListener('pointerleave', () => {
    if (dragging < 0 && hover >= 0) {
      hover = -1;
      graph.invalidate();
    }
  });
  graph.el.addEventListener('dblclick', (e) => {
    const [x, y] = local(e);
    const b = hitTest(x, y);
    e.preventDefault();
    if (b === -1) {
      // Empty graph area: toggle the expanded view.
      ctx.store.update((d) => {
        d.ui.graphExpanded = !d.ui.graphExpanded;
      });
      return;
    }
    if (P.isFilterBand(bands[b]?.type ?? 'bell')) return;
    setBand(b, (bb) => {
      bb.gainDb = 0;
    }, false);
  });
  graph.el.addEventListener(
    'wheel',
    (e) => {
      const [x, y] = local(e);
      const b: BandIndex | -1 = dragging === -1 ? hitTest(x, y) : dragging;
      if (b === -1) return;
      e.preventDefault();
      const band = bands[b];
      if (!band || P.hasNoWidth(band.type)) return;
      // Wheel up = narrower (higher Q), within the console's 1.5 .. 1/9 octave range.
      const factor = Math.pow(e.shiftKey ? 1.01 : 1.08, e.deltaY > 0 ? -1 : 1);
      const q = clamp(Math.round(band.q * factor * 1000) / 1000, BAND_Q_MIN, BAND_Q_MAX);
      if (q !== band.q) setBand(b, (bb) => {
        bb.q = q;
      });
    },
    { passive: false },
  );

  // ---- Band columns ------------------------------------------------------------
  const bottom = el('div', 'peq-bottom', root);
  const bandIdx: BandIndex[] = [0, 1, 2, 3];
  const gainBoxes: ValueBox[] = [];
  const qBoxes: ValueBox[] = [];
  const bars: Array<{ fill: HTMLElement; desc: ParamDesc }> = [];
  const typeButtons: Array<{ band: BandIndex; type: BandType; btn: HTMLButtonElement }> = [];

  function boxWithBar(desc: ParamDesc, parent: HTMLElement, label: string): ValueBox {
    const box = w.box(desc, parent, 'vb-compact');
    const lbl = box.el.querySelector('.vb-label');
    if (lbl) lbl.textContent = label;
    const bar = el('div', 'vb-bar', box.el);
    const fill = el('div', 'vb-bar-fill', bar);
    bars.push({ fill, desc });
    return box;
  }

  for (const b of bandIdx) {
    const col = el('div', 'peq-band', bottom);
    col.style.setProperty('--band', bandCols[b] ?? '#fff');
    col.dataset['band'] = String(b);
    const head = el('div', 'peq-band-head', col);
    head.textContent = P.BAND_NAMES[b] ?? '';
    qBoxes.push(boxWithBar(P.peqQ(channel, b, P.bandColor(b)), col, 'Width'));
    boxWithBar(P.peqFreq(channel, b, P.bandColor(b)), col, 'Freq');
    gainBoxes.push(boxWithBar(P.peqGain(channel, b, P.bandColor(b)), col, 'Gain'));
    if (b === 0 || b === 3) {
      const types = el('div', 'peq-types', col);
      types.setAttribute('role', 'radiogroup');
      types.setAttribute('aria-label', `${P.BAND_NAMES[b]} type`);
      types.dataset['param'] = `peq.${b}.type`;
      const options: BandType[] = ['shelf', 'bell', b === 0 ? 'hpf' : 'lpf'];
      for (const type of options) {
        const btn = el('button', 'peq-type', types);
        btn.type = 'button';
        btn.dataset['type'] = type;
        btn.setAttribute('role', 'radio');
        btn.setAttribute('aria-label', TYPE_NAME[type]);
        const path = TYPE_ICON[type];
        // HF shelf is the mirror image of the LF shelf.
        const transform = type === 'shelf' && b === 3 ? ' transform="translate(24 0) scale(-1 1)"' : '';
        btn.innerHTML = `<svg viewBox="0 0 24 14" width="24" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"${transform}/></svg>`;
        btn.addEventListener('click', () => {
          ctx.store.update(
            (d) => {
              const c = d.mix.channels[channel];
              if (c) c.peq.bands[b].type = type;
            },
            { coalesce: false },
          );
        });
        typeButtons.push({ band: b, type, btn });
      }
    }
  }

  // ---- Side keys: RTA and In ----------------------------------------------------
  const side = el('div', 'peq-side', bottom);
  side.appendChild(createLearnKey('peq', { className: 'is-corner peq-learn' }));
  const rtaBtn = el('button', 'tg peq-rta', side);
  rtaBtn.type = 'button';
  rtaBtn.textContent = 'RTA';
  rtaBtn.dataset['testid'] = 'rta-toggle';
  rtaBtn.setAttribute('aria-pressed', 'false');
  rtaBtn.addEventListener('click', () => {
    ctx.store.update((d) => {
      d.ui.rta = !d.ui.rta;
    }, { history: false });
  });
  const inBtn = w.toggle(P.peqOn(channel), side, 'tg-round');
  inBtn.el.dataset['testid'] = 'peq-in';
  const resetHost = el('div', 'peq-reset', side);
  addLibraryKey(resetHost, ctx, 'peq');
  addResetButton({ el: resetHost, head: resetHost, title: resetHost }, ctx, channel, 'peq');

  function updateBars(state: Readonly<AppState>): void {
    for (const bar of bars) {
      const f = paramFraction(bar.desc, bar.desc.get(state));
      bar.fill.style.width = `${(f * 100).toFixed(1)}%`;
    }
  }

  const view: TabView = {
    el: root,
    update(state: Readonly<AppState>) {
      w.refresh(state);
      const c = channelOf(state, channel);
      if (!c) return;
      for (const b of bandIdx) {
        const t = c.peq.bands[b].type;
        qBoxes[b]?.setDisabled(P.hasNoWidth(t));
        gainBoxes[b]?.setDisabled(P.isFilterBand(t));
      }
      for (const tb of typeButtons) {
        const on = c.peq.bands[tb.band].type === tb.type;
        tb.btn.classList.toggle('is-on', on);
        tb.btn.setAttribute('aria-checked', String(on));
      }
      updateBars(state);
      if (rtaOn !== state.ui.rta) {
        rtaOn = state.ui.rta;
        rtaBtn.classList.toggle('is-on', rtaOn);
        rtaBtn.setAttribute('aria-pressed', String(rtaOn));
        if (!rtaOn) {
          rtaHasData = false;
          rtaHoldState.reset();
          ctx.engine.releaseSpectrum();
        }
        debug.active = rtaOn;
        graph.invalidate();
      }
      expandBtn.refresh(state);
      notice.update(c.peq);
      updateLegend(c, state.ui.graphExpanded);
      recompute(state);
    },
    frame(meters: MeterSnapshot) {
      const now = performance.now();
      const m = metersOf(meters, channel);
      if (m) {
        meterPeak = m.inPeakDb;
        meterHold = m.inHoldDb;
      }
      if (rtaOn) {
        const binHz = ctx.engine.spectrumBinHz();
        if (binHz !== rtaBinHz) {
          rtaBinHz = binHz;
          rtaRanges = rtaBinRanges(binHz, SPECTRUM_BINS);
        }
        if (ctx.engine.getSpectrum(channel, spectrum)) {
          rtaAggregate(spectrum, rtaRanges, rtaLevels, RTA_CAL_DB);
          rtaHoldState.update(rtaLevels, now);
          rtaLoud = rtaLoudest(rtaLevels);
          rtaHasData = true;
          for (let i = 0; i < RTA_BAND_COUNT; i++) debug.levels[i] = rtaLevels[i]!;
          debug.loudest = rtaLoud;
        } else if (rtaHasData) {
          rtaHasData = false;
          rtaHoldState.reset();
          debug.loudest = -1;
        }
      }
      graph.render();
    },
    destroy() {
      w.destroy();
      notice.destroy();
      expandBtn.destroy();
      graph.destroy();
      debug.active = false;
      if (rtaOn) ctx.engine.releaseSpectrum();
      root.remove();
    },
  };
  view.update(ctx.store.get());
  return view;
}
