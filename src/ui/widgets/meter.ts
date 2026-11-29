// Canvas peak meter on the console scale (see ui/meterscale.ts): the bar reads
// 0 at -18 dBFS, zones are green below 0, yellow 0..+12, red above, and a Pk
// lamp latches when the level reaches -3 dBFS. The engine feeds dBFS; this
// widget converts for display only.
import './controls.css';
import { clamp } from '../../audio/dsp/math';
import { METER_MAX, METER_MIN, METER_TICKS, PK_DBFS, ZONE_RED, ZONE_YELLOW, toMeter } from '../meterscale';

interface MeterColors {
  green: string;
  yellow: string;
  red: string;
  greenDim: string;
  yellowDim: string;
  redDim: string;
  hold: string;
  bg: string;
  tick: string;
  text: string;
}

let colors: MeterColors | null = null;

function cssVar(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

function withAlpha(hex: string, a: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1]!, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** Resolve theme tokens once (call again if the theme changes). */
export function refreshMeterColors(): MeterColors {
  const green = cssVar('--meter-green', '#46a758');
  const yellow = cssVar('--meter-yellow', '#f2c94c');
  const red = cssVar('--meter-red', '#e5484d');
  colors = {
    green,
    yellow,
    red,
    greenDim: withAlpha(green, 0.16),
    yellowDim: withAlpha(yellow, 0.14),
    redDim: withAlpha(red, 0.16),
    hold: '#e6e8eb',
    bg: '#07080a',
    tick: '#4d5460',
    text: cssVar('--text-dim', '#9aa1ab'),
  };
  return colors;
}

function getColors(): MeterColors {
  return colors ?? refreshMeterColors();
}

/**
 * Tick marks printed beside the Main LR meter, as on the console's main meter:
 * Pk, +12, +6, +3, 0, -3, -6, -9, -12, -16, -20, -40 (console units).
 */
export const MAIN_METER_TICKS: readonly number[] = [12, 6, 3, 0, -3, -6, -9, -12, -16, -20, -40];

/** Signal LED threshold (dBFS): lit when the input shows any real level. */
export const SIGNAL_DBFS = -48;

/** Pure: does a dBFS level light the signal LED? */
export function signalLit(dbfs: number): boolean {
  return dbfs >= SIGNAL_DBFS;
}

/** Pure: does a dBFS level light the Pk lamp? */
export function pkLit(dbfs: number): boolean {
  return dbfs >= PK_DBFS;
}

/** Pure: colour zone for a level in console meter units. */
export function zoneOf(meterUnits: number): 'green' | 'yellow' | 'red' {
  if (meterUnits > ZONE_RED) return 'red';
  if (meterUnits > ZONE_YELLOW) return 'yellow';
  return 'green';
}

/** Tick label as printed beside the master meter: "+12", "0", "-20". */
export function tickLabel(m: number): string {
  return m > 0 ? `+${m}` : String(m);
}

/**
 * Shared low-level helper: draw one vertical bar (zones, lit level, hold line)
 * into an existing 2D context. Levels are in console meter units; `y`..`y+h`
 * maps METER_MAX..METER_MIN. Allocation-free.
 */
export function drawMeterBar(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  peak: number,
  hold: number,
  min: number = METER_MIN,
  max: number = METER_MAX,
): void {
  const c = getColors();
  const span = max - min;
  const toY = (m: number): number => y + h - ((clamp(m, min, max) - min) / span) * h;
  const yYellow = toY(ZONE_YELLOW);
  const yRed = toY(ZONE_RED);

  // Unlit zones so the meter reads as a scale when silent.
  g.fillStyle = c.greenDim;
  g.fillRect(x, yYellow, w, y + h - yYellow);
  g.fillStyle = c.yellowDim;
  g.fillRect(x, yRed, w, yYellow - yRed);
  g.fillStyle = c.redDim;
  g.fillRect(x, y, w, yRed - y);

  if (peak > min) {
    const top = toY(peak);
    const gTop = Math.max(top, yYellow);
    g.fillStyle = c.green;
    g.fillRect(x, gTop, w, y + h - gTop);
    if (peak > ZONE_YELLOW) {
      const yTop = Math.max(top, yRed);
      g.fillStyle = c.yellow;
      g.fillRect(x, yTop, w, yYellow - yTop);
    }
    if (peak > ZONE_RED) {
      g.fillStyle = c.red;
      g.fillRect(x, top, w, yRed - top);
    }
  }

  if (hold > min) {
    const hy = Math.round(toY(hold));
    const z = zoneOf(hold);
    g.fillStyle = z === 'red' ? c.red : z === 'yellow' ? c.yellow : c.hold;
    g.fillRect(x, Math.min(hy, y + h - 2), w, 2);
  }
}

/** Draw tick marks (and optional labels) beside a bar region. Ticks in meter units. */
export function drawMeterTicks(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  h: number,
  labels: boolean,
  min: number = METER_MIN,
  max: number = METER_MAX,
  ticks: readonly number[] = METER_TICKS,
): void {
  const c = getColors();
  const span = max - min;
  g.fillStyle = c.tick;
  for (const m of ticks) {
    if (m < min || m > max) continue;
    const ty = Math.round(y + h - ((m - min) / span) * h);
    g.fillRect(x, ty, 3, 1);
  }
  if (labels) {
    g.font = '9px ui-monospace, Menlo, Consolas, monospace';
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    // Short meters: drop labels that would overprint a neighbour (0 always wins).
    const yOf = (m: number): number => clamp(y + h - ((m - min) / span) * h, y + 4, y + h - 4);
    const y0 = yOf(0);
    let lastY = Infinity;
    for (const m of ticks) {
      if (m < min || m > max) continue;
      const ty = yOf(m);
      if (m !== 0 && (Math.abs(ty - lastY) < 9 || Math.abs(ty - y0) < 9)) continue;
      lastY = ty;
      g.fillStyle = m === 0 ? c.hold : c.text;
      g.fillText(tickLabel(m), x + 5, ty);
    }
  }
}

export interface MeterOptions {
  channels: 1 | 2;
  /** Draw tick marks on the right. */
  ticks?: boolean;
  /** Draw scale labels next to the ticks (needs ~24 px extra width). */
  labels?: boolean;
  /** Tick positions in console meter units (default METER_TICKS). */
  tickValues?: readonly number[];
  /** How long the Pk lamp stays lit after a peak at or above PK_DBFS. */
  pkHoldMs?: number;
  /** Hide the Pk lamp at the top (post-fader strip meters). */
  noPk?: boolean;
  ariaLabel?: string;
}

/** Height of the Pk lamp block plus its gap, in CSS px. */
const PK_H = 7;
const PK_GAP = 3;

/**
 * A vertical peak meter on its own canvas. Redraws only when the quantised
 * values change, so dozens of meters can be driven from one rAF loop cheaply.
 */
export class Meter {
  readonly el: HTMLDivElement;
  readonly canvas: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D;
  private readonly n: number;
  private readonly pkHoldMs: number;
  private readonly ro: ResizeObserver | null;
  private cssW = 0;
  private cssH = 0;
  private dpr = 1;
  private dirty = true;
  // Quantised meter-unit values (x4) last drawn.
  private readonly lastPeak: Float64Array;
  private readonly lastHold: Float64Array;
  private readonly pkUntil: Float64Array;
  private readonly lastPk: Uint8Array;

  constructor(private readonly opts: MeterOptions) {
    this.n = opts.channels;
    this.pkHoldMs = opts.pkHoldMs ?? 1000;
    this.lastPeak = new Float64Array(this.n).fill(NaN);
    this.lastHold = new Float64Array(this.n).fill(NaN);
    this.pkUntil = new Float64Array(this.n);
    this.lastPk = new Uint8Array(this.n);

    this.el = document.createElement('div');
    this.el.className = 'meter';
    this.el.setAttribute('role', 'img');
    if (opts.ariaLabel) this.el.setAttribute('aria-label', opts.ariaLabel);
    this.canvas = document.createElement('canvas');
    this.el.appendChild(this.canvas);
    const g = this.canvas.getContext('2d');
    if (!g) throw new Error('2D canvas unavailable');
    this.g = g;

    this.ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => this.resize()) : null;
    this.ro?.observe(this.el);
  }

  /** Resize the backing store to the element's CSS size. Called automatically. */
  resize(): void {
    const r = this.el.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(r.width));
    const h = Math.max(1, Math.round(r.height));
    if (w === this.cssW && h === this.cssH && dpr === this.dpr) return;
    this.cssW = w;
    this.cssH = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.dirty = true;
  }

  /** Clear the Pk lamps (e.g. when the strip shows a different channel). */
  resetPk(): void {
    this.pkUntil.fill(0);
    this.dirty = true;
  }

  /** Is the Pk lamp of channel i currently lit? */
  isPk(i = 0): boolean {
    return this.lastPk[i] === 1;
  }

  /** Feed the latest values in dBFS. Call every animation frame. */
  draw(peakDb: ArrayLike<number>, holdDb: ArrayLike<number>, now: number = performance.now()): void {
    if (this.cssW === 0) this.resize();
    let changed = this.dirty;
    const floor = METER_MIN - 1;
    for (let i = 0; i < this.n; i++) {
      const p = peakDb[i] ?? -Infinity;
      const hd = holdDb[i] ?? -Infinity;
      if (pkLit(p)) this.pkUntil[i] = now + this.pkHoldMs;
      const pk = now < (this.pkUntil[i] ?? 0) ? 1 : 0;
      const qp = Math.round(Math.max(toMeter(p), floor) * 4);
      const qh = Math.round(Math.max(toMeter(hd), floor) * 4);
      if (qp !== this.lastPeak[i] || qh !== this.lastHold[i] || pk !== this.lastPk[i]) {
        this.lastPeak[i] = qp;
        this.lastHold[i] = qh;
        this.lastPk[i] = pk;
        changed = true;
      }
    }
    if (!changed) return;
    this.dirty = false;
    this.render();
  }

  private render(): void {
    const g = this.g;
    const c = getColors();
    const W = this.cssW;
    const H = this.cssH;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, W, H);

    const labelW = this.opts.labels ? 24 : 0;
    const tickW = this.opts.ticks || this.opts.labels ? 4 : 0;
    const pkH = this.opts.noPk ? 0 : PK_H;
    const gap = this.n > 1 ? 2 : 0;
    const barsW = Math.max(2, W - labelW - tickW);
    const barW = Math.floor((barsW - gap * (this.n - 1)) / this.n);
    const x0 = 0;
    const barY = pkH ? pkH + PK_GAP : 0;
    const barH = H - barY;
    const allBarsW = barW * this.n + gap * (this.n - 1);

    // Background groove behind the bars.
    g.fillStyle = c.bg;
    g.fillRect(x0, 0, allBarsW, H);

    for (let i = 0; i < this.n; i++) {
      const x = x0 + i * (barW + gap);
      drawMeterBar(g, x, barY, barW, barH, this.lastPeak[i]! / 4, this.lastHold[i]! / 4);
      if (pkH) {
        g.fillStyle = this.lastPk[i] ? c.red : '#2a1416';
        g.fillRect(x, 0, barW, pkH);
      }
    }
    if (tickW) {
      const tx = x0 + allBarsW + 1;
      drawMeterTicks(g, tx, barY, barH, !!this.opts.labels, METER_MIN, METER_MAX, this.opts.tickValues ?? METER_TICKS);
      if (pkH && this.opts.labels) {
        g.font = '9px ui-monospace, Menlo, Consolas, monospace';
        g.textBaseline = 'middle';
        g.textAlign = 'left';
        g.fillStyle = this.lastPk.some((v) => v === 1) ? c.red : c.text;
        g.fillText('Pk', tx + 5, pkH / 2 + 0.5);
      }
    }
  }

  dispose(): void {
    this.ro?.disconnect();
    this.el.remove();
  }
}
