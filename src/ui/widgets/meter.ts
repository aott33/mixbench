// Canvas peak meter with hold line, colour zones and a latching clip indicator.
// Reads dB values only; the engine fills the numbers (see MeterSnapshot).
import './controls.css';
import { clamp } from '../../audio/dsp/math';

export const ZONE_YELLOW_DB = -18;
export const ZONE_RED_DB = -6;
export const CLIP_DB = 0;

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

export const DEFAULT_TICKS_DB: readonly number[] = [0, -6, -12, -18, -24, -30, -40, -50];

/**
 * Shared low-level helper: draw one vertical bar (zones, lit level, hold line)
 * into an existing 2D context. `y`..`y+h` maps maxDb..minDb. Allocation-free.
 */
export function drawMeterBar(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  peakDb: number,
  holdDb: number,
  minDb: number,
  maxDb: number,
): void {
  const c = getColors();
  const span = maxDb - minDb;
  const toY = (db: number): number => y + h - ((clamp(db, minDb, maxDb) - minDb) / span) * h;
  const yYellow = toY(ZONE_YELLOW_DB);
  const yRed = toY(ZONE_RED_DB);

  // Unlit zones so the meter reads as a scale when silent.
  g.fillStyle = c.greenDim;
  g.fillRect(x, yYellow, w, y + h - yYellow);
  g.fillStyle = c.yellowDim;
  g.fillRect(x, yRed, w, yYellow - yRed);
  g.fillStyle = c.redDim;
  g.fillRect(x, y, w, yRed - y);

  if (peakDb > minDb) {
    const top = toY(peakDb);
    const gTop = Math.max(top, yYellow);
    g.fillStyle = c.green;
    g.fillRect(x, gTop, w, y + h - gTop);
    if (peakDb > ZONE_YELLOW_DB) {
      const yTop = Math.max(top, yRed);
      g.fillStyle = c.yellow;
      g.fillRect(x, yTop, w, yYellow - yTop);
    }
    if (peakDb > ZONE_RED_DB) {
      g.fillStyle = c.red;
      g.fillRect(x, top, w, yRed - top);
    }
  }

  if (holdDb > minDb) {
    const hy = Math.round(toY(holdDb));
    g.fillStyle = holdDb > ZONE_RED_DB ? c.red : holdDb > ZONE_YELLOW_DB ? c.yellow : c.hold;
    g.fillRect(x, Math.min(hy, y + h - 2), w, 2);
  }
}

/** Draw tick marks (and optional labels) beside a bar region. */
export function drawMeterTicks(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  h: number,
  minDb: number,
  maxDb: number,
  ticks: readonly number[],
  labels: boolean,
): void {
  const c = getColors();
  const span = maxDb - minDb;
  g.fillStyle = c.tick;
  for (const db of ticks) {
    if (db < minDb || db > maxDb) continue;
    const ty = Math.round(y + h - ((db - minDb) / span) * h);
    g.fillRect(x, ty, 3, 1);
  }
  if (labels) {
    g.fillStyle = c.text;
    g.font = '9px ui-monospace, Menlo, Consolas, monospace';
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    for (const db of ticks) {
      if (db < minDb || db > maxDb) continue;
      const ty = y + h - ((db - minDb) / span) * h;
      g.fillText(db === 0 ? '0' : String(db), x + 5, clamp(ty, y + 4, y + h - 4));
    }
  }
}

export interface MeterOptions {
  channels: 1 | 2;
  minDb?: number; // default -60
  maxDb?: number; // default 0 (clip indicator sits above)
  /** Draw tick marks on the right. */
  ticks?: boolean;
  /** Draw dB labels next to the ticks (needs ~24 px extra width). */
  labels?: boolean;
  /** How long the clip indicator stays lit after a >= 0 dBFS peak. */
  clipHoldMs?: number;
  /** Hide the clip indicator block at the top. */
  noClip?: boolean;
  ariaLabel?: string;
}

/**
 * A vertical peak meter on its own canvas. Redraws only when the quantised
 * values change, so dozens of meters can be driven from one rAF loop cheaply.
 */
export class Meter {
  readonly el: HTMLDivElement;
  readonly canvas: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D;
  private readonly n: number;
  private readonly minDb: number;
  private readonly maxDb: number;
  private readonly clipHoldMs: number;
  private readonly ro: ResizeObserver | null;
  private cssW = 0;
  private cssH = 0;
  private dpr = 1;
  private dirty = true;
  private readonly lastPeak: Float64Array;
  private readonly lastHold: Float64Array;
  private readonly clipUntil: Float64Array;
  private readonly lastClip: Uint8Array;

  constructor(private readonly opts: MeterOptions) {
    this.n = opts.channels;
    this.minDb = opts.minDb ?? -60;
    this.maxDb = opts.maxDb ?? 0;
    this.clipHoldMs = opts.clipHoldMs ?? 1000;
    this.lastPeak = new Float64Array(this.n).fill(NaN);
    this.lastHold = new Float64Array(this.n).fill(NaN);
    this.clipUntil = new Float64Array(this.n);
    this.lastClip = new Uint8Array(this.n);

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

  resetClip(): void {
    this.clipUntil.fill(0);
    this.dirty = true;
  }

  /** Feed the latest values (dBFS). Call every animation frame. */
  draw(peakDb: ArrayLike<number>, holdDb: ArrayLike<number>, now: number = performance.now()): void {
    if (this.cssW === 0) this.resize();
    let changed = this.dirty;
    for (let i = 0; i < this.n; i++) {
      const p = peakDb[i] ?? -Infinity;
      const hd = holdDb[i] ?? -Infinity;
      if (p >= CLIP_DB) this.clipUntil[i] = now + this.clipHoldMs;
      const clip = now < (this.clipUntil[i] ?? 0) ? 1 : 0;
      const qp = Math.round(Math.max(p, this.minDb - 1) * 4);
      const qh = Math.round(Math.max(hd, this.minDb - 1) * 4);
      if (qp !== this.lastPeak[i] || qh !== this.lastHold[i] || clip !== this.lastClip[i]) {
        this.lastPeak[i] = qp;
        this.lastHold[i] = qh;
        this.lastClip[i] = clip;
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
    const clipH = this.opts.noClip ? 0 : 7;
    const gap = this.n > 1 ? 2 : 0;
    const barsW = Math.max(2, W - labelW - tickW);
    const barW = Math.floor((barsW - gap * (this.n - 1)) / this.n);
    const x0 = 0;
    const barY = clipH ? clipH + 3 : 0;
    const barH = H - barY;

    // Background groove behind the bars.
    g.fillStyle = c.bg;
    g.fillRect(x0, 0, barW * this.n + gap * (this.n - 1), H);

    for (let i = 0; i < this.n; i++) {
      const x = x0 + i * (barW + gap);
      drawMeterBar(g, x, barY, barW, barH, this.lastPeak[i]! / 4, this.lastHold[i]! / 4, this.minDb, this.maxDb);
      if (clipH) {
        g.fillStyle = this.lastClip[i] ? c.red : '#2a1416';
        g.fillRect(x, 0, barW, clipH);
      }
    }
    if (tickW) {
      const tx = x0 + barW * this.n + gap * (this.n - 1) + 1;
      drawMeterTicks(g, tx, barY, barH, this.minDb, this.maxDb, DEFAULT_TICKS_DB, !!this.opts.labels);
    }
  }

  dispose(): void {
    this.ro?.disconnect();
    this.el.remove();
  }
}
