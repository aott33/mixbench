// Crisp Canvas 2D helpers for the screen: DPR-aware canvas, axis mapping,
// grid drawing and a vertical zone meter. No audio here.
import { clamp } from '../../audio/dsp/math';
import { METER_MAX, METER_MIN, METER_TICKS, PK_DBFS, toMeter, ZONE_RED, ZONE_YELLOW } from '../meterscale';

export function cssVar(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/**
 * A canvas that tracks its CSS box via ResizeObserver and keeps the backing
 * store at devicePixelRatio. The draw callback receives CSS-pixel dimensions;
 * the context is already scaled, so draw in CSS pixels.
 */
export class Canvas2D {
  readonly el: HTMLCanvasElement;
  readonly g: CanvasRenderingContext2D;
  width = 0;
  height = 0;
  private dpr = 1;
  private readonly ro: ResizeObserver | null;
  private draw: (g: CanvasRenderingContext2D, w: number, h: number) => void = () => undefined;
  private frame = 0;
  /** The wrapper has no size (display: none somewhere above): nothing to draw. */
  private hidden = false;

  constructor(parent: HTMLElement, className = 'graph') {
    this.el = document.createElement('canvas');
    this.el.className = className;
    parent.appendChild(this.el);
    const g = this.el.getContext('2d');
    if (!g) throw new Error('Canvas 2D not available');
    this.g = g;
    this.ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver((entries) => {
            const r = entries[entries.length - 1]?.contentRect;
            this.hidden = r !== undefined && (r.width === 0 || r.height === 0);
            if (this.hidden) return;
            this.resize();
            this.render();
          })
        : null;
    this.ro?.observe(parent);
    this.resize();
  }

  onDraw(fn: (g: CanvasRenderingContext2D, w: number, h: number) => void): void {
    this.draw = fn;
  }

  /** Re-check the CSS size and DPR; returns true if the backing store changed. */
  resize(): boolean {
    // Content box of the wrapper (excludes its border), which is the canvas's CSS size.
    const parent = this.el.parentElement;
    const w = Math.max(1, Math.round(parent?.clientWidth ?? this.el.clientWidth));
    const h = Math.max(1, Math.round(parent?.clientHeight ?? this.el.clientHeight));
    const dpr = window.devicePixelRatio || 1;
    if (w === this.width && h === this.height && dpr === this.dpr) return false;
    this.width = w;
    this.height = h;
    this.dpr = dpr;
    this.el.width = Math.round(w * dpr);
    this.el.height = Math.round(h * dpr);
    return true;
  }

  /** Draw now (nothing while the canvas is hidden). */
  render(): void {
    if (this.hidden) return;
    if (this.width === 0 || this.height === 0) this.resize();
    const g = this.g;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, this.width, this.height);
    this.draw(g, this.width, this.height);
  }

  /** Coalesce draws into one per animation frame. */
  invalidate(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.render();
    });
  }

  destroy(): void {
    this.ro?.disconnect();
    if (this.frame) cancelAnimationFrame(this.frame);
    this.el.remove();
  }
}

// ---- Axis mapping -----------------------------------------------------------

export const FREQ_MIN = 20;
export const FREQ_MAX = 20000;

export function freqToX(f: number, x0: number, x1: number, fMin = FREQ_MIN, fMax = FREQ_MAX): number {
  const t = Math.log(clamp(f, fMin, fMax) / fMin) / Math.log(fMax / fMin);
  return x0 + t * (x1 - x0);
}
export function xToFreq(x: number, x0: number, x1: number, fMin = FREQ_MIN, fMax = FREQ_MAX): number {
  const t = clamp((x - x0) / (x1 - x0), 0, 1);
  return fMin * Math.pow(fMax / fMin, t);
}
/** Linear mapping of a value in [lo, hi] to y, hi at top. */
export function valToY(v: number, lo: number, hi: number, y0: number, y1: number): number {
  const t = (clamp(v, lo, hi) - lo) / (hi - lo);
  return y1 - t * (y1 - y0);
}
export function yToVal(y: number, lo: number, hi: number, y0: number, y1: number): number {
  const t = clamp((y1 - y) / (y1 - y0), 0, 1);
  return lo + t * (hi - lo);
}
/** Linear mapping of a value in [lo, hi] to x. */
export function valToX(v: number, lo: number, hi: number, x0: number, x1: number): number {
  const t = (clamp(v, lo, hi) - lo) / (hi - lo);
  return x0 + t * (x1 - x0);
}

export function fmtFreqTick(f: number): string {
  if (f >= 1000) return (f / 1000).toFixed(f % 1000 === 0 ? 0 : 1) + 'k';
  return String(Math.round(f));
}

export interface Plot {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function plotArea(w: number, h: number, pad: { l: number; r: number; t: number; b: number }): Plot {
  return { x0: pad.l, y0: pad.t, x1: w - pad.r, y1: h - pad.b };
}

const FREQ_TICKS = [20, 30, 50, 100, 200, 300, 500, 1000, 2000, 3000, 5000, 10000, 20000];
const FREQ_LABELS = new Set([20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]);

export interface GridStyle {
  grid: string;
  gridStrong: string;
  text: string;
  font: string;
}

export function gridStyle(): GridStyle {
  return {
    grid: cssVar('--scr-grid', '#1f242b'),
    gridStrong: cssVar('--scr-grid-strong', '#2e3542'),
    text: cssVar('--text-dim', '#9aa1ab'),
    font: `11px ${cssVar('--mono', 'monospace')}`,
  };
}

export interface FreqGridOpts {
  /** Frequencies that get a label (default: 20, 50, 100 ... 20k). */
  label?: ReadonlySet<number>;
  /** dB lines that get a label (default: every line except the two edges). */
  dbLabels?: ReadonlySet<number>;
  /** Explicit dB lines instead of dbLo..dbHi in dbStep steps. */
  dbLines?: readonly number[];
}

/** Log frequency grid with dB lines. */
export function drawFreqDbGrid(
  g: CanvasRenderingContext2D,
  p: Plot,
  dbLo: number,
  dbHi: number,
  dbStep: number,
  st: GridStyle,
  fMin = FREQ_MIN,
  fMax = FREQ_MAX,
  opts: FreqGridOpts = {},
): void {
  const labels = opts.label ?? FREQ_LABELS;
  g.save();
  g.lineWidth = 1;
  g.font = st.font;
  g.textBaseline = 'top';
  g.textAlign = 'center';
  for (const f of FREQ_TICKS) {
    if (f < fMin || f > fMax) continue;
    const x = Math.round(freqToX(f, p.x0, p.x1, fMin, fMax)) + 0.5;
    const strong = f === 100 || f === 1000 || f === 10000;
    g.strokeStyle = strong ? st.gridStrong : st.grid;
    g.beginPath();
    g.moveTo(x, p.y0);
    g.lineTo(x, p.y1);
    g.stroke();
    if (labels.has(f) && f > fMin && f < fMax) {
      g.fillStyle = st.text;
      g.fillText(fmtFreqTick(f), x, p.y1 + 3);
    }
  }
  g.textAlign = 'right';
  g.textBaseline = 'middle';
  const lines: number[] = [];
  if (opts.dbLines) lines.push(...opts.dbLines);
  else for (let db = dbLo; db <= dbHi + 1e-6; db += dbStep) lines.push(db);
  for (const db of lines) {
    const y = Math.round(valToY(db, dbLo, dbHi, p.y0, p.y1)) + 0.5;
    g.strokeStyle = Math.abs(db) < 1e-6 ? st.gridStrong : st.grid;
    g.beginPath();
    g.moveTo(p.x0, y);
    g.lineTo(p.x1, y);
    g.stroke();
    const show = opts.dbLabels ? opts.dbLabels.has(db) : db !== dbLo && db !== dbHi;
    if (show) {
      g.fillStyle = st.text;
      g.fillText((db > 0 ? '+' : '') + db, p.x0 - 4, y);
    }
  }
  g.restore();
}

/** Linear x/y grid (compressor and gate transfer curves). */
export function drawLinGrid(
  g: CanvasRenderingContext2D,
  p: Plot,
  lo: number,
  hi: number,
  step: number,
  st: GridStyle,
  labelEvery = 2,
  yRange: [number, number] = [lo, hi],
): void {
  g.save();
  g.lineWidth = 1;
  g.font = st.font;
  let i = 0;
  for (let v = lo; v <= hi + 1e-6; v += step, i++) {
    const x = Math.round(valToX(v, lo, hi, p.x0, p.x1)) + 0.5;
    g.strokeStyle = Math.abs(v) < 1e-6 ? st.gridStrong : st.grid;
    g.beginPath();
    g.moveTo(x, p.y0);
    g.lineTo(x, p.y1);
    g.stroke();
    if (i % labelEvery === 0 && v !== lo && v !== hi) {
      g.fillStyle = st.text;
      g.textAlign = 'center';
      g.textBaseline = 'top';
      g.fillText(String(v), x, p.y1 + 3);
    }
  }
  const [ylo, yhi] = yRange;
  i = 0;
  for (let v = ylo; v <= yhi + 1e-6; v += step, i++) {
    const y = Math.round(valToY(v, ylo, yhi, p.y0, p.y1)) + 0.5;
    g.strokeStyle = Math.abs(v) < 1e-6 ? st.gridStrong : st.grid;
    g.beginPath();
    g.moveTo(p.x0, y);
    g.lineTo(p.x1, y);
    g.stroke();
    if (i % labelEvery === 0 && v !== ylo && v !== yhi) {
      g.fillStyle = st.text;
      g.textAlign = 'right';
      g.textBaseline = 'middle';
      g.fillText(String(v), p.x0 - 4, y);
    }
  }
  g.restore();
}

// ---- Meters -----------------------------------------------------------------

export interface MeterColours {
  green: string;
  yellow: string;
  red: string;
  bg: string;
  text: string;
  font: string;
}

export function meterColours(): MeterColours {
  return {
    green: cssVar('--meter-green', '#46a758'),
    yellow: cssVar('--meter-yellow', '#f2c94c'),
    red: cssVar('--meter-red', '#e5484d'),
    bg: cssVar('--panel-3', '#2c313a'),
    text: cssVar('--text-dim', '#9aa1ab'),
    font: `11px ${cssVar('--mono', 'monospace')}`,
  };
}

export interface ZoneMeterOpts {
  min: number; // dB at bottom
  max: number; // dB at top
  yellowFrom: number;
  redFrom: number;
  ticks?: number[];
  showScale?: boolean;
}

/**
 * Vertical level meter with green/yellow/red zones, a peak-hold line and an
 * optional dB scale on the right.
 */
export function drawZoneMeter(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  peakDb: number,
  holdDb: number,
  c: MeterColours,
  o: ZoneMeterOpts,
): void {
  const barW = o.showScale ? Math.max(8, w - 26) : w;
  const yFor = (db: number): number => valToY(db, o.min, o.max, y, y + h);
  g.save();
  // Background segments (dim zones)
  g.fillStyle = c.bg;
  g.fillRect(x, y, barW, h);
  const segs: Array<[number, number, string]> = [
    [o.min, o.yellowFrom, c.green],
    [o.yellowFrom, o.redFrom, c.yellow],
    [o.redFrom, o.max, c.red],
  ];
  const lvl = clamp(peakDb, o.min, o.max);
  for (const [lo, hi, col] of segs) {
    const top = yFor(Math.min(hi, lvl));
    const bot = yFor(lo);
    g.fillStyle = col;
    g.globalAlpha = 0.18;
    g.fillRect(x, yFor(hi), barW, bot - yFor(hi));
    g.globalAlpha = 1;
    if (lvl > lo) g.fillRect(x, top, barW, bot - top);
  }
  // Peak hold line
  if (holdDb > o.min) {
    const hy = Math.round(yFor(clamp(holdDb, o.min, o.max)));
    g.fillStyle = holdDb >= o.redFrom ? c.red : holdDb >= o.yellowFrom ? c.yellow : '#e6e8eb';
    g.fillRect(x, hy - 1, barW, 2);
  }
  // Scale
  if (o.showScale) {
    g.font = c.font;
    g.fillStyle = c.text;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    const ticks = o.ticks ?? [0, -6, -12, -18, -24, -30, -40, -50, -60];
    for (const t of ticks) {
      if (t < o.min || t > o.max) continue;
      g.fillText(String(t), x + barW + 4, yFor(t));
    }
  }
  g.restore();
}

/**
 * Vertical console-scale meter: takes dBFS levels, draws in console units
 * (-40..+18, 0 = -18 dBFS) with the shared zone colours, a peak-hold line,
 * tick labels and a Pk lamp above the bar (lit while the hold is >= -3 dBFS).
 */
export function drawConsoleMeter(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  peakDbfs: number,
  holdDbfs: number,
  c: MeterColours,
  opts: { showScale?: boolean; pkLamp?: boolean } = {},
): void {
  const lampH = opts.pkLamp === false ? 0 : 16;
  const barW = opts.showScale === false ? w : Math.max(8, w - 26);
  if (lampH) {
    const lit = holdDbfs >= PK_DBFS;
    g.save();
    g.font = `bold 11px ${cssVar('--font', 'sans-serif')}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = lit ? c.red : c.bg;
    g.fillRect(x, y, barW, lampH - 4);
    g.fillStyle = lit ? '#fff' : c.text;
    g.fillText('Pk', x + barW / 2, y + (lampH - 4) / 2 + 0.5);
    g.restore();
  }
  drawZoneMeter(g, x, y + lampH, w, h - lampH, toMeter(peakDbfs), toMeter(holdDbfs), c, {
    min: METER_MIN,
    max: METER_MAX,
    yellowFrom: ZONE_YELLOW,
    redFrom: ZONE_RED,
    ticks: [...METER_TICKS, METER_MAX],
    showScale: opts.showScale !== false,
  });
}

/** Console-units readout for a dBFS level, e.g. "+3.2" or "-inf". */
export function fmtMeter(dbfs: number): string {
  const m = toMeter(dbfs);
  if (m <= METER_MIN) return '-inf';
  return (m > 0 ? '+' : '') + m.toFixed(1);
}
