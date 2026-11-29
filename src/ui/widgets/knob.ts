// Small rotary knob (pan and similar). Drag vertically, Shift = fine, wheel,
// double-click / Alt-click resets. Draws on a tiny canvas.
import './controls.css';
import { clamp } from '../../audio/dsp/math';
import { WHEEL_HINT, wheelDir, type WheelAcc } from './wheel';

export interface KnobOptions {
  value?: number;
  min?: number; // default -1
  max?: number; // default 1
  resetValue?: number; // default 0
  /** Fill the arc from the centre (pan-style) rather than from the minimum. */
  bipolar?: boolean;
  size?: number; // canvas px, default 34
  label?: string; // small caption above the readout, e.g. "Pan"
  format?: (v: number) => string;
  ariaLabel?: string;
  /** Pixels of drag for the full range (default 160). */
  dragRange?: number;
  onChange: (v: number) => void;
}

export interface Knob {
  el: HTMLElement;
  get(): number;
  set(v: number): void;
}

/** "C", "L35", "R100" */
export function formatPan(v: number): string {
  const n = Math.round(Math.abs(v) * 100);
  if (n === 0) return 'C';
  return (v < 0 ? 'L' : 'R') + n;
}

const START = (-135 * Math.PI) / 180;
const END = (135 * Math.PI) / 180;

export function createKnob(opts: KnobOptions): Knob {
  const min = opts.min ?? -1;
  const max = opts.max ?? 1;
  const reset = opts.resetValue ?? 0;
  const bipolar = opts.bipolar ?? true;
  const size = opts.size ?? 34;
  const fmt = opts.format ?? formatPan;
  const dragRange = opts.dragRange ?? 160;
  let value = clamp(opts.value ?? reset, min, max);

  const el = document.createElement('div');
  el.className = 'knob';
  el.title = WHEEL_HINT;
  el.tabIndex = 0;
  el.setAttribute('role', 'slider');
  el.setAttribute('aria-valuemin', String(min));
  el.setAttribute('aria-valuemax', String(max));
  if (opts.ariaLabel) el.setAttribute('aria-label', opts.ariaLabel);

  if (opts.label) {
    const lab = document.createElement('span');
    lab.className = 'knob-label';
    lab.textContent = opts.label;
    el.appendChild(lab);
  }
  const canvas = document.createElement('canvas');
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(size * dpr);
  canvas.height = Math.round(size * dpr);
  canvas.style.width = `${size}px`;
  canvas.style.height = `${size}px`;
  el.appendChild(canvas);
  const readout = document.createElement('span');
  readout.className = 'knob-readout';
  el.appendChild(readout);

  const g = canvas.getContext('2d');
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#3ec7c1';

  const draw = (): void => {
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size, size);
    const cx = size / 2;
    const cy = size / 2;
    const rOuter = size / 2 - 2;
    const t = (value - min) / (max - min);
    const ang = START + t * (END - START);

    // Track arc.
    g.lineCap = 'round';
    g.lineWidth = 2.5;
    g.strokeStyle = '#30353e';
    g.beginPath();
    g.arc(cx, cy, rOuter, START, END);
    g.stroke();

    // Value arc.
    const from = bipolar ? START + 0.5 * (END - START) : START;
    g.strokeStyle = accent;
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

    readout.textContent = fmt(value);
    el.setAttribute('aria-valuenow', value.toFixed(3));
    el.setAttribute('aria-valuetext', fmt(value));
  };

  const commit = (v: number): void => {
    const c = clamp(v, min, max);
    if (c === value) return;
    value = c;
    draw();
    opts.onChange(value);
  };

  let dragging = false;
  let lastY = 0;
  el.addEventListener('pointerdown', (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    el.focus({ preventScroll: true });
    if (ev.altKey) {
      commit(reset);
      return;
    }
    dragging = true;
    lastY = ev.clientY;
    el.setPointerCapture(ev.pointerId);
  });
  el.addEventListener('pointermove', (ev: PointerEvent) => {
    if (!dragging) return;
    const dy = lastY - ev.clientY;
    lastY = ev.clientY;
    if (dy === 0) return;
    const fine = ev.shiftKey ? 0.2 : 1;
    commit(value + (dy / dragRange) * (max - min) * fine);
  });
  const end = (): void => {
    dragging = false;
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('lostpointercapture', end);
  el.addEventListener('dblclick', (ev) => {
    ev.preventDefault();
    commit(reset);
  });
  // Hover-to-adjust: 5% of range per notch (pan L5, L10...), Shift 1%.
  const wheelAcc: WheelAcc = { v: 0 };
  el.addEventListener(
    'wheel',
    (ev: WheelEvent) => {
      ev.preventDefault();
      const dir = wheelDir(ev, wheelAcc);
      if (dir) commit(value + dir * (max - min) * (ev.shiftKey ? 0.005 : 0.025));
    },
    { passive: false },
  );
  el.addEventListener('keydown', (ev: KeyboardEvent) => {
    const step = (max - min) * (ev.shiftKey ? 0.0025 : 0.01);
    switch (ev.key) {
      case 'ArrowUp':
      case 'ArrowRight':
        commit(value + step);
        break;
      case 'ArrowDown':
      case 'ArrowLeft':
        commit(value - step);
        break;
      case 'Home':
        commit(min);
        break;
      case 'End':
        commit(max);
        break;
      case '0':
        commit(reset);
        break;
      default:
        return;
    }
    ev.preventDefault();
  });

  draw();

  return {
    el,
    get: () => value,
    set(v: number) {
      const c = clamp(v, min, max);
      if (c === value) return;
      value = c;
      draw();
    },
  };
}
