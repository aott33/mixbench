// Rotary knob on a small canvas: drag, wheel, arrow keys, double-click / Alt-click reset.
// User changes quantise to `step` (Shift: step/10); set() from state does not.
import './controls.css';
import { clamp, invLogScale, logScale } from '../../audio/dsp/math';
import { wheelDir, type WheelAcc } from './wheel';

export type KnobScale = 'lin' | 'log';

/** The parts of a knob that can be rebound at runtime (see Knob.configure). */
export interface KnobRange {
  min: number;
  max: number;
  resetValue: number;
  scale: KnobScale;
  /** lin: value units per notch. log: fraction of the current value per notch (0.03 = 3 %). */
  step: number;
  format: (v: number) => string;
  /** Static unit, or a function when it depends on the value (Hz / kHz). */
  unit?: string | ((v: number) => string);
  label?: string;
  ariaLabel?: string;
  /** Fill the arc from the centre (pan-style). Default: lin ranges spanning 0. */
  bipolar?: boolean;
}

export interface KnobOptions extends Partial<KnobRange> {
  value?: number;
  size?: number; // canvas px, default 34
  /** Pixels of drag for the full range (default 160). */
  dragRange?: number;
  /** Extra class on the root element. */
  className?: string;
  onChange: (v: number) => void;
  /** User started interacting (pointer down, wheel, keyboard). */
  onTouch?: () => void;
}

export interface Knob {
  el: HTMLElement;
  get(): number;
  /** Update display from state; does not fire onChange. */
  set(v: number): void;
  /** Rebind range / formatting (e.g. when the knob edits a different band). Redraws. */
  configure(range: Partial<KnobRange>): void;
  setDisabled(d: boolean): void;
  /** Change the canvas diameter (css px) and redraw crisply at the device pixel ratio. */
  setSize(px: number): void;
}

/** "C", "L35", "R100" */
export function formatPan(v: number): string {
  const n = Math.round(Math.abs(v) * 100);
  if (n === 0) return 'C';
  return (v < 0 ? 'L' : 'R') + n;
}

const START = (-135 * Math.PI) / 180;
const END = (135 * Math.PI) / 180;
const FINE = 0.1;

function decimalsOf(step: number): number {
  if (step >= 1) return 0;
  return Math.min(6, Math.ceil(-Math.log10(step)));
}
function quantize(v: number, step: number): number {
  if (step <= 0) return v;
  return parseFloat((Math.round(v / step) * step).toFixed(decimalsOf(step)));
}
/** 4 significant digits so log values read like typed numbers. */
function roundLog(v: number): number {
  if (v <= 0) return v;
  const mag = Math.pow(10, Math.floor(Math.log10(v)) - 3);
  return Math.round(v / mag) * mag;
}

export function createKnob(opts: KnobOptions): Knob {
  const r: KnobRange = {
    min: opts.min ?? -1,
    max: opts.max ?? 1,
    resetValue: opts.resetValue ?? 0,
    scale: opts.scale ?? 'lin',
    step: opts.step ?? ((opts.max ?? 1) - (opts.min ?? -1)) * 0.025,
    format: opts.format ?? formatPan,
    ...(opts.unit !== undefined ? { unit: opts.unit } : {}),
    ...(opts.label !== undefined ? { label: opts.label } : {}),
    ...(opts.ariaLabel !== undefined ? { ariaLabel: opts.ariaLabel } : {}),
    ...(opts.bipolar !== undefined ? { bipolar: opts.bipolar } : {}),
  };
  let size = opts.size ?? 34;
  const dragRange = opts.dragRange ?? 160;
  let value = clamp(opts.value ?? r.resetValue, r.min, r.max);
  let disabled = false;

  const isBipolar = (): boolean => r.bipolar ?? (r.scale === 'lin' && r.min < 0 && r.max > 0);
  const toNorm = (v: number): number =>
    r.scale === 'lin' ? clamp((v - r.min) / (r.max - r.min), 0, 1) : clamp(invLogScale(clamp(v, r.min, r.max), r.min, r.max), 0, 1);
  const fromNorm = (t: number): number => (r.scale === 'lin' ? r.min + clamp(t, 0, 1) * (r.max - r.min) : logScale(t, r.min, r.max));
  const unitFor = (v: number): string => (r.unit === undefined ? '' : typeof r.unit === 'function' ? r.unit(v) : r.unit);

  const el = document.createElement('div');
  el.className = 'knob' + (opts.className ? ' ' + opts.className : '');
  el.tabIndex = 0;
  el.setAttribute('role', 'slider');

  const lab = document.createElement('span');
  lab.className = 'knob-label';
  el.appendChild(lab);
  const canvas = document.createElement('canvas');
  const dpr = window.devicePixelRatio || 1;
  const sizeCanvas = (): void => {
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;
  };
  sizeCanvas();
  el.appendChild(canvas);
  const readout = document.createElement('span');
  readout.className = 'knob-readout';
  const readText = document.createTextNode('');
  const readUnit = document.createElement('span');
  readUnit.className = 'knob-unit';
  readout.append(readText, readUnit);
  el.appendChild(readout);

  const g = canvas.getContext('2d');
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#3ec7c1';

  const applyMeta = (): void => {
    lab.textContent = r.label ?? '';
    lab.style.display = r.label ? '' : 'none';
    if (r.ariaLabel) el.setAttribute('aria-label', r.ariaLabel);
    else if (r.label) el.setAttribute('aria-label', r.label);
    el.setAttribute('aria-valuemin', String(r.min));
    el.setAttribute('aria-valuemax', String(r.max));
  };

  const draw = (): void => {
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size, size);
    const cx = size / 2;
    const cy = size / 2;
    const rOuter = size / 2 - 2;
    const t = toNorm(value);
    const ang = START + t * (END - START);

    // Track arc.
    g.lineCap = 'round';
    g.lineWidth = 2.5;
    g.strokeStyle = '#30353e';
    g.beginPath();
    g.arc(cx, cy, rOuter, START, END);
    g.stroke();

    // Value arc.
    const from = isBipolar() ? START + 0.5 * (END - START) : START;
    g.strokeStyle = disabled ? '#4d5460' : accent;
    g.beginPath();
    if (ang >= from) g.arc(cx, cy, rOuter, from, ang);
    else g.arc(cx, cy, rOuter, ang, from);
    g.stroke();

    // Knob body.
    const rBody = rOuter - 5;
    const grad = g.createLinearGradient(0, cy - rBody, 0, cy + rBody);
    grad.addColorStop(0, '#4a505c');
    grad.addColorStop(1, '#262a31');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(cx, cy, rBody, 0, Math.PI * 2);
    g.fill();
    g.lineWidth = 1;
    g.strokeStyle = '#111317';
    g.stroke();

    // Pointer.
    const a = ang - Math.PI / 2;
    g.lineWidth = 2;
    g.strokeStyle = '#e6e8eb';
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * (rBody - 7), cy + Math.sin(a) * (rBody - 7));
    g.lineTo(cx + Math.cos(a) * (rBody - 1.5), cy + Math.sin(a) * (rBody - 1.5));
    g.stroke();

    const text = r.format(value);
    const unit = unitFor(value);
    if (readText.data !== text) readText.data = text;
    if (readUnit.textContent !== unit) readUnit.textContent = unit;
    el.setAttribute('aria-valuenow', value.toFixed(3));
    el.setAttribute('aria-valuetext', unit ? `${text} ${unit}` : text);
  };

  const touch = (): void => opts.onTouch?.();

  /** Quantise a candidate user value the way the screen's value boxes do. */
  const snap = (v: number, fine: boolean): number => {
    if (r.scale === 'lin') return quantize(v, r.step * (fine ? FINE : 1));
    return roundLog(v);
  };

  const commit = (v: number): void => {
    if (disabled) return;
    const c = clamp(v, r.min, r.max);
    if (!Number.isFinite(c) || c === value) return;
    value = c;
    draw();
    opts.onChange(value);
  };
  const nudge = (dir: number, fine: boolean): void => {
    if (r.scale === 'lin') commit(snap(value + dir * r.step * (fine ? FINE : 1), fine));
    else commit(roundLog(value * Math.exp(dir * Math.log(1 + r.step * (fine ? FINE : 1)))));
  };

  let dragging = false;
  let lastY = 0;
  let startT = 0;
  el.addEventListener('pointerdown', (ev: PointerEvent) => {
    if (ev.button !== 0 || disabled) return;
    ev.preventDefault();
    el.focus({ preventScroll: true });
    touch();
    if (ev.altKey) {
      commit(r.resetValue);
      return;
    }
    dragging = true;
    lastY = ev.clientY;
    startT = toNorm(value);
    el.setPointerCapture(ev.pointerId);
  });
  el.addEventListener('pointermove', (ev: PointerEvent) => {
    if (!dragging) return;
    const dy = lastY - ev.clientY;
    if (dy === 0) return;
    lastY = ev.clientY;
    const fine = ev.shiftKey;
    startT = clamp(startT + (dy / dragRange) * (fine ? FINE : 1), 0, 1);
    commit(snap(fromNorm(startT), fine));
  });
  const end = (): void => {
    dragging = false;
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('lostpointercapture', end);
  el.addEventListener('dblclick', (ev) => {
    ev.preventDefault();
    commit(r.resetValue);
  });
  const wheelAcc: WheelAcc = { v: 0 };
  el.addEventListener(
    'wheel',
    (ev: WheelEvent) => {
      if (disabled) return;
      ev.preventDefault();
      touch();
      const dir = wheelDir(ev, wheelAcc);
      if (dir) nudge(dir, ev.shiftKey);
    },
    { passive: false },
  );
  el.addEventListener('keydown', (ev: KeyboardEvent) => {
    if (disabled) return;
    switch (ev.key) {
      case 'ArrowUp':
      case 'ArrowRight':
        nudge(1, ev.shiftKey);
        break;
      case 'ArrowDown':
      case 'ArrowLeft':
        nudge(-1, ev.shiftKey);
        break;
      case 'PageUp':
        commit(snap(fromNorm(toNorm(value) + 0.1), false));
        break;
      case 'PageDown':
        commit(snap(fromNorm(toNorm(value) - 0.1), false));
        break;
      case 'Home':
        commit(r.min);
        break;
      case 'End':
        commit(r.max);
        break;
      case '0':
        commit(r.resetValue);
        break;
      default:
        return;
    }
    touch();
    ev.preventDefault();
    ev.stopPropagation();
  });
  el.addEventListener('focus', touch);

  applyMeta();
  draw();

  return {
    el,
    get: () => value,
    set(v: number) {
      const c = clamp(v, r.min, r.max);
      if (c === value) return;
      value = c;
      draw();
    },
    configure(range: Partial<KnobRange>) {
      Object.assign(r, range);
      value = clamp(value, r.min, r.max);
      applyMeta();
      draw();
    },
    setDisabled(d: boolean) {
      if (d === disabled) return;
      disabled = d;
      dragging = false;
      el.classList.toggle('is-disabled', d);
      el.tabIndex = d ? -1 : 0;
      draw();
    },
    setSize(px: number) {
      if (px === size) return;
      size = px;
      sizeCanvas();
      draw();
    },
  };
}
