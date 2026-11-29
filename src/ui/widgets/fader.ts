// Vertical fader. Position 0..1 with the console-style taper from dsp/math.
// Mouse/pointer drag (Shift = fine), wheel, keyboard, double-click / Alt-click reset.
import './controls.css';
import { clamp, dbToFaderPos, faderPosToDb } from '../../audio/dsp/math';
import { WHEEL_HINT, wheelDir, type WheelAcc } from './wheel';

export const UNITY_POS = dbToFaderPos(0); // 0.75

/** "+3.5", "-12.0", "0.0", "-inf" style readout. */
export function formatDb(db: number, digits = 1): string {
  if (!Number.isFinite(db) || db <= -90) return '-∞';
  const r = Number(db.toFixed(digits));
  if (r === 0) return (0).toFixed(digits);
  return (r > 0 ? '+' : '') + r.toFixed(digits);
}

export interface FaderOptions {
  value?: number; // 0..1, default 0
  resetValue?: number; // default UNITY_POS
  scale?: boolean; // dB marks beside the track (default true)
  readout?: boolean; // dB text below (default true)
  ariaLabel?: string;
  /** Called on every user change (not when set() is called). */
  onChange: (pos: number) => void;
}

export interface Fader {
  el: HTMLElement;
  get(): number;
  /** Update display from state; does not fire onChange. */
  set(pos: number): void;
}

const SCALE_DB: readonly number[] = [10, 5, 0, -5, -10, -20, -30, -40, -Infinity];

export function createFader(opts: FaderOptions): Fader {
  const el = document.createElement('div');
  el.className = 'fader';
  el.title = WHEEL_HINT;

  const body = document.createElement('div');
  body.className = 'fader-body';
  el.appendChild(body);

  if (opts.scale !== false) {
    const scale = document.createElement('div');
    scale.className = 'fader-scale';
    const inner = document.createElement('div');
    inner.className = 'fader-scale-inner';
    scale.appendChild(inner);
    for (const db of SCALE_DB) {
      const m = document.createElement('span');
      m.className = 'fader-mark' + (db === 0 ? ' is-unity' : '');
      // Printed like the desk's fader scale: 10 5 0 5 10 20 30 40 ∞, no signs.
      m.textContent = Number.isFinite(db) ? String(Math.abs(db)) : '∞';
      m.style.top = `${(1 - dbToFaderPos(db)) * 100}%`;
      inner.appendChild(m);
    }
    body.appendChild(scale);
  }

  const track = document.createElement('div');
  track.className = 'fader-track';
  track.tabIndex = 0;
  track.setAttribute('role', 'slider');
  track.setAttribute('aria-orientation', 'vertical');
  track.setAttribute('aria-valuemin', '0');
  track.setAttribute('aria-valuemax', '1');
  if (opts.ariaLabel) track.setAttribute('aria-label', opts.ariaLabel);
  const travel = document.createElement('div');
  travel.className = 'fader-travel';
  const cap = document.createElement('div');
  cap.className = 'fader-cap';
  travel.appendChild(cap);
  track.appendChild(travel);
  body.appendChild(track);

  let readout: HTMLDivElement | null = null;
  if (opts.readout !== false) {
    readout = document.createElement('div');
    readout.className = 'fader-readout';
    el.appendChild(readout);
  }

  const resetValue = opts.resetValue ?? UNITY_POS;
  let pos = clamp(opts.value ?? 0, 0, 1);
  let shownPct = -1;

  const render = (): void => {
    const pct = Math.round((1 - pos) * 10000) / 100;
    if (pct !== shownPct) {
      shownPct = pct;
      cap.style.top = `${pct}%`;
      const db = faderPosToDb(pos);
      const txt = formatDb(db);
      track.setAttribute('aria-valuenow', pos.toFixed(4));
      track.setAttribute('aria-valuetext', `${txt} dB`);
      if (readout) {
        readout.textContent = txt;
        readout.classList.toggle('is-inf', !Number.isFinite(db));
        readout.classList.toggle('is-boost', db > 0.05);
      }
    }
  };

  const commit = (next: number): void => {
    const v = clamp(next, 0, 1);
    if (v === pos) return;
    pos = v;
    render();
    opts.onChange(pos);
  };

  // ---- pointer drag ----
  let dragging = false;
  let lastY = 0;
  let travelH = 1;

  const posFromClientY = (clientY: number): number => {
    const r = travel.getBoundingClientRect();
    travelH = Math.max(1, r.height);
    return 1 - (clientY - r.top) / travelH;
  };

  track.addEventListener('pointerdown', (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    track.focus({ preventScroll: true });
    if (ev.altKey) {
      commit(resetValue);
      return;
    }
    dragging = true;
    el.classList.add('is-dragging');
    track.setPointerCapture(ev.pointerId);
    lastY = ev.clientY;
    const r = travel.getBoundingClientRect();
    travelH = Math.max(1, r.height);
    if (ev.target !== cap) commit(posFromClientY(ev.clientY));
  });
  track.addEventListener('pointermove', (ev: PointerEvent) => {
    if (!dragging) return;
    const dy = ev.clientY - lastY;
    lastY = ev.clientY;
    if (dy === 0) return;
    const fine = ev.shiftKey ? 0.2 : 1;
    commit(pos - (dy / travelH) * fine);
  });
  const endDrag = (): void => {
    if (!dragging) return;
    dragging = false;
    el.classList.remove('is-dragging');
  };
  track.addEventListener('pointerup', endDrag);
  track.addEventListener('pointercancel', endDrag);
  track.addEventListener('lostpointercapture', endDrag);

  track.addEventListener('dblclick', (ev) => {
    ev.preventDefault();
    commit(resetValue);
  });

  // Hover-to-adjust anywhere on the fader (track, scale or readout).
  // 0.025 of travel is 1 dB between -10 and +10; Shift is 0.1 dB.
  // A horizontal-dominant wheel (trackpad swipe) is not ours: it bubbles so the
  // strip area can scroll sideways.
  const wheelAcc: WheelAcc = { v: 0 };
  el.addEventListener(
    'wheel',
    (ev: WheelEvent) => {
      if (Math.abs(ev.deltaX) > Math.abs(ev.deltaY)) return;
      ev.preventDefault();
      const dir = wheelDir(ev, wheelAcc);
      if (dir) commit(pos + dir * (ev.shiftKey ? 0.0025 : 0.025));
    },
    { passive: false },
  );

  track.addEventListener('keydown', (ev: KeyboardEvent) => {
    const step = ev.shiftKey ? 0.0025 : 0.01;
    switch (ev.key) {
      case 'ArrowUp':
      case 'ArrowRight':
        commit(pos + step);
        break;
      case 'ArrowDown':
      case 'ArrowLeft':
        commit(pos - step);
        break;
      case 'PageUp':
        commit(pos + 0.1);
        break;
      case 'PageDown':
        commit(pos - 0.1);
        break;
      case 'Home':
        commit(1);
        break;
      case 'End':
        commit(0);
        break;
      case '0':
        commit(resetValue);
        break;
      default:
        return;
    }
    ev.preventDefault();
  });

  render();

  return {
    el,
    get: () => pos,
    set(next: number) {
      const v = clamp(next, 0, 1);
      if (v === pos) return;
      pos = v;
      render();
    },
  };
}
