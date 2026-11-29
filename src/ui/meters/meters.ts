// Meters screen: a bar meter for every input channel by layer, plus Main L/R.
// Static layer (names, scale) and a dynamic layer (bars, redrawn every frame, allocation-free).
import './meters.css';
import type { AppState } from '../../state/model';
import type { MeterSnapshot } from '../../audio/types';
import type { UiContext } from '../context';
import { channelAt, layerName, NUM_LAYERS, STRIPS_PER_LAYER } from '../../state/layers';
import { METER_MAX, METER_MIN, PK_DBFS, toMeter } from '../meterscale';
import { drawMeterBar, drawMeterTicks, MAIN_METER_TICKS } from '../widgets/meter';
import { Canvas2D, cssVar } from '../screen/graph';

export interface MetersPage {
  readonly el: HTMLElement;
  update(state: Readonly<AppState>): void;
  frame(meters: MeterSnapshot, state: Readonly<AppState>): void;
  destroy(): void;
}

interface Cell {
  channel: number;
  x: number;
  w: number;
  row: number;
}

export interface MetersLayout {
  rows: Array<{ layer: number; label: string }>;
  cells: Cell[];
}

/**
 * Pure layout: one row per layer that has at least one channel with a source
 * (Layer A always shows), 24 cells per row. Cells carry the channel id they meter.
 */
export function metersLayout(state: Readonly<AppState>): MetersLayout {
  const rows: MetersLayout['rows'] = [];
  const cells: Cell[] = [];
  for (let l = 0; l < NUM_LAYERS; l++) {
    const slots = state.mix.layers[l];
    if (!slots) continue;
    const used = slots.some((id) => id !== null && state.mix.channels[id]?.source !== 'none');
    if (!used && l !== 0) continue;
    const row = rows.length;
    rows.push({ layer: l, label: `Layer ${layerName(l)}` });
    for (let i = 0; i < STRIPS_PER_LAYER; i++) {
      const id = channelAt(state.mix.layers, l, i);
      if (id !== null) cells.push({ channel: id, x: i, w: 1, row });
    }
  }
  return { rows, cells };
}

const PK_H = 6;
const NAME_H = 28;
const ROT_MAX = 96;
const ROW_LABEL_W = 56;
const MAIN_W = 72;
const SCALE_W = 30;
const PAD = 8;
const GAP = 3;

export function createMetersPage(ctx: UiContext): MetersPage {
  const root = document.createElement('div');
  root.className = 'meters-page';
  root.dataset['testid'] = 'meters-page';
  const wrap = document.createElement('div');
  wrap.className = 'meters-wrap';
  root.appendChild(wrap);
  const staticCanvas = new Canvas2D(wrap, 'meters-static');
  const liveCanvas = new Canvas2D(wrap, 'meters-live');

  let layout: MetersLayout = { rows: [], cells: [] };
  let staticKey = '';
  let names: string[] = [];
  let colours: string[] = [];
  let lastState: Readonly<AppState> | null = null;

  const measure = document.createElement('canvas').getContext('2d');
  /** Names that do not fit the cell width are drawn vertically; the name area grows to fit. */
  function nameArea(cellW: number): { rotated: boolean; h: number } {
    if (!measure) return { rotated: false, h: NAME_H };
    measure.font = `11px ${cssVar('--font', 'sans-serif')}`;
    let widest = 0;
    for (const c of layout.cells) widest = Math.max(widest, measure.measureText(names[c.channel] ?? '').width);
    if (widest <= cellW - 4) return { rotated: false, h: NAME_H };
    return { rotated: true, h: Math.min(ROT_MAX, Math.ceil(widest) + 26) };
  }

  /** Geometry shared by both layers (CSS px). */
  function geom(w: number, h: number) {
    const rows = Math.max(1, layout.rows.length);
    const rowH = (h - PAD * 2 - GAP * (rows - 1)) / rows;
    const x0 = PAD + ROW_LABEL_W;
    const x1 = w - PAD - MAIN_W - SCALE_W;
    const cellW = (x1 - x0) / STRIPS_PER_LAYER;
    const na = nameArea(cellW);
    return { rows, rowH, x0, x1, cellW, rotated: na.rotated, nameH: na.h, barH: rowH - na.h - PK_H - 2 };
  }
  function cellRect(c: Cell, g: ReturnType<typeof geom>) {
    const x = g.x0 + c.x * g.cellW;
    const y = PAD + c.row * (g.rowH + GAP);
    const barW = Math.max(4, Math.floor(g.cellW * 0.5));
    const bx = Math.round(x + (g.cellW - barW) / 2);
    return { x, y, barW, bx, barY: y + PK_H + 2, barH: g.barH, nameY: y + g.rowH - g.nameH };
  }

  staticCanvas.onDraw((g, w, h) => {
    const G = geom(w, h);
    const font = cssVar('--font', 'sans-serif');
    const mono = cssVar('--mono', 'monospace');
    const dim = cssVar('--text-dim', '#9aa1ab');
    g.font = `bold 11px ${font}`;
    g.textBaseline = 'middle';
    // Row labels
    layout.rows.forEach((r, i) => {
      const y = PAD + i * (G.rowH + GAP);
      g.fillStyle = dim;
      g.textAlign = 'left';
      g.fillText(r.label, PAD, y + G.rowH / 2 - 8);
      g.font = `11px ${mono}`;
      g.fillText(`${(layout.cells.filter((c) => c.row === i).length)} ch`, PAD, y + G.rowH / 2 + 8);
      g.font = `bold 11px ${font}`;
    });
    // Scale (console units) beside each row's bars, right of the input block.
    for (let i = 0; i < G.rows; i++) {
      const y = PAD + i * (G.rowH + GAP) + PK_H + 2;
      drawMeterTicks(g, G.x1 + 2, y, G.barH, true, METER_MIN, METER_MAX, [12, 6, 0, -6, -12, -20, -30, -40]);
    }
    // Names and colour tabs
    g.font = `11px ${font}`;
    g.textAlign = 'center';
    for (const c of layout.cells) {
      const r = cellRect(c, G);
      const name = names[c.channel] ?? '';
      const col = colours[c.channel] ?? '#888';
      g.fillStyle = col;
      g.fillRect(Math.round(r.x + 2), Math.round(r.nameY + 2), Math.round(G.cellW - 4), 3);
      g.fillStyle = '#e6e8eb';
      g.textBaseline = 'top';
      if (G.rotated) {
        // Name reads bottom to top, number under it.
        g.save();
        g.translate(r.x + G.cellW / 2 - 6, r.nameY + G.nameH - 18);
        g.rotate(-Math.PI / 2);
        g.textAlign = 'left';
        g.fillText(name, 0, 0);
        g.restore();
        g.textAlign = 'center';
      } else {
        g.fillText(fitText(g, name, G.cellW - 4), r.x + G.cellW / 2, r.nameY + 7);
      }
      g.fillStyle = dim;
      g.font = `11px ${mono}`;
      g.fillText(String(c.channel + 1), r.x + G.cellW / 2, r.nameY + G.nameH - 14);
      g.font = `11px ${font}`;
      g.textBaseline = 'middle';
    }
    // Main LR block (first row height, right side)
    const mx = w - PAD - MAIN_W + 8;
    g.fillStyle = dim;
    g.textAlign = 'center';
    g.textBaseline = 'top';
    g.font = `bold 11px ${font}`;
    g.fillText('Main LR', mx + 20, PAD + G.rowH - G.nameH + 7);
    g.font = `11px ${mono}`;
    g.fillText('L   R', mx + 20, PAD + G.rowH - G.nameH + 18);
    drawMeterTicks(g, mx + 44, PAD + PK_H + 2, G.barH, true, METER_MIN, METER_MAX, MAIN_METER_TICKS);
  });

  const one: number[] = [0];
  liveCanvas.onDraw((g, w, h) => {
    const G = geom(w, h);
    const m = ctx.engine.meters;
    const red = cssVar('--meter-red', '#e5484d');
    for (const c of layout.cells) {
      const cm = m.channels[c.channel];
      if (!cm) continue;
      const r = cellRect(c, G);
      g.fillStyle = '#07080a';
      g.fillRect(r.bx, r.barY, r.barW, r.barH);
      drawMeterBar(g, r.bx, r.barY, r.barW, r.barH, toMeter(cm.inPeakDb), toMeter(cm.inHoldDb));
      g.fillStyle = cm.inHoldDb >= PK_DBFS ? red : '#2a1416';
      g.fillRect(r.bx, r.y, r.barW, PK_H);
    }
    // Main LR (or PAFL when a solo is active, like the desk's main meter)
    const mx = w - PAD - MAIN_W + 8;
    const peaks = m.paflActive ? m.paflPeakDb : m.mainPeakDb;
    const holds = m.paflActive ? m.paflHoldDb : m.mainHoldDb;
    for (let i = 0; i < 2; i++) {
      const bx = mx + i * 22;
      one[0] = peaks[i as 0 | 1];
      g.fillStyle = '#07080a';
      g.fillRect(bx, PAD + PK_H + 2, 16, G.barH);
      drawMeterBar(g, bx, PAD + PK_H + 2, 16, G.barH, toMeter(peaks[i as 0 | 1]), toMeter(holds[i as 0 | 1]));
      g.fillStyle = holds[i as 0 | 1] >= PK_DBFS ? red : '#2a1416';
      g.fillRect(bx, PAD, 16, PK_H);
    }
  });

  function update(state: Readonly<AppState>): void {
    lastState = state;
    const key = JSON.stringify([state.mix.layers, state.mix.channels.map((c) => [c.name, c.color, c.source !== 'none'])]);
    if (key === staticKey) return;
    staticKey = key;
    layout = metersLayout(state);
    names = state.mix.channels.map((c) => c.name);
    colours = state.mix.channels.map((c) => c.color);
    staticCanvas.invalidate();
  }

  let lastFrame = 0;
  function frame(): void {
    const now = performance.now();
    if (now - lastFrame < 33) return; // ~30 fps is plenty for 50 bars
    lastFrame = now;
    if (lastState) liveCanvas.render();
  }

  return {
    el: root,
    update,
    frame,
    destroy() {
      staticCanvas.destroy();
      liveCanvas.destroy();
      root.remove();
    },
  };
}

/** Trim text with an ellipsis so it fits in `maxW` px. */
function fitText(g: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (g.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && g.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}
