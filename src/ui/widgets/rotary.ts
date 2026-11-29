// Big touch-and-turn knob beside the screen. Edits whichever value box is
// focused (see valuebox.ts). Drag or wheel to turn; arrow keys nudge the
// focused value (Shift = fine). Shows "Touch a value" when nothing is focused.
import type { UiContext } from '../context';
import { dragPixelsForRange, getFocusedValueBox, onValueBoxFocus, RESET_HINT, wheelSteps, type ValueBox, type WheelAcc } from './valuebox';
import '../screen/screen.css';

const KNOB_PX = 108;
const FINE_FACTOR = 0.1;
const START_ANGLE = (135 * Math.PI) / 180; // 7:30 o'clock
const SWEEP = (270 * Math.PI) / 180;

function cssVar(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

function isTextInput(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export function mountRotary(el: HTMLElement, ctx: UiContext): void {
  el.innerHTML = '';
  const root = document.createElement('div');
  root.className = 'rotary is-idle';
  root.tabIndex = -1;

  const label = document.createElement('div');
  label.className = 'rotary-label';
  const canvas = document.createElement('canvas');
  canvas.className = 'rotary-knob';
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'slider');
  canvas.setAttribute('aria-label', 'Rotary');
  const value = document.createElement('div');
  value.className = 'rotary-value';
  const hint = document.createElement('div');
  hint.className = 'rotary-hint';
  hint.textContent = `Drag or scroll to turn. Arrows nudge, Shift = fine. ${RESET_HINT}.`;
  canvas.title = `Drag up or down or scroll to turn the focused value. ${RESET_HINT}.`;

  root.appendChild(label);
  root.appendChild(canvas);
  root.appendChild(value);
  root.appendChild(hint);
  el.appendChild(root);

  const g = canvas.getContext("2d");
  if (!g) return;
  const cx: CanvasRenderingContext2D = g;

  let dpr = 1;
  const resize = (): void => {
    dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(KNOB_PX * dpr);
    canvas.height = Math.round(KNOB_PX * dpr);
    canvas.style.width = `${KNOB_PX}px`;
    canvas.style.height = `${KNOB_PX}px`;
    draw();
  };

  const colours = {
    track: cssVar('--panel-3', '#2c313a'),
    arc: cssVar('--accent', '#3ec7c1'),
    body: cssVar('--panel-2', '#23272e'),
    bodyEdge: cssVar('--line', '#363c46'),
    pointer: cssVar('--text', '#e6e8eb'),
    dim: cssVar('--text-dim', '#9aa1ab'),
  };

  let box: ValueBox | null = getFocusedValueBox();
  let lastT = -1;
  let lastIdle = !box;

  function draw(): void {
    const w = KNOB_PX;
    const c = w / 2;
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cx.clearRect(0, 0, w, w);
    const idle = !box;
    const t = box ? box.normalized() : 0;
    lastT = t;
    lastIdle = idle;

    const rTrack = c - 5;
    // Track
    cx.lineWidth = 5;
    cx.lineCap = 'round';
    cx.strokeStyle = colours.track;
    cx.beginPath();
    cx.arc(c, c, rTrack, START_ANGLE, START_ANGLE + SWEEP);
    cx.stroke();
    // Value arc
    if (!idle && t > 0) {
      cx.strokeStyle = colours.arc;
      cx.beginPath();
      cx.arc(c, c, rTrack, START_ANGLE, START_ANGLE + SWEEP * t);
      cx.stroke();
    }
    // Knob body
    const rBody = c - 14;
    const grad = cx.createRadialGradient(c - rBody * 0.3, c - rBody * 0.4, rBody * 0.1, c, c, rBody);
    grad.addColorStop(0, '#343a44');
    grad.addColorStop(1, colours.body);
    cx.fillStyle = grad;
    cx.beginPath();
    cx.arc(c, c, rBody, 0, Math.PI * 2);
    cx.fill();
    cx.lineWidth = 1;
    cx.strokeStyle = colours.bodyEdge;
    cx.stroke();
    // Grip ring
    cx.strokeStyle = 'rgba(0,0,0,0.35)';
    cx.beginPath();
    cx.arc(c, c, rBody - 6, 0, Math.PI * 2);
    cx.stroke();
    // Pointer
    const a = START_ANGLE + SWEEP * (idle ? 0.5 : t);
    cx.lineWidth = 3;
    cx.lineCap = 'round';
    cx.strokeStyle = idle ? colours.dim : colours.pointer;
    cx.beginPath();
    cx.moveTo(c + Math.cos(a) * (rBody - 22), c + Math.sin(a) * (rBody - 22));
    cx.lineTo(c + Math.cos(a) * (rBody - 5), c + Math.sin(a) * (rBody - 5));
    cx.stroke();
  }

  function refreshText(): void {
    if (!box) {
      root.classList.add('is-idle');
      label.textContent = 'Rotary';
      value.textContent = 'Touch a value';
      canvas.setAttribute('aria-valuetext', 'No value selected');
      return;
    }
    root.classList.remove('is-idle');
    label.textContent = box.desc.label;
    const { text, unit } = box.display();
    value.textContent = '';
    value.appendChild(document.createTextNode(text));
    if (unit) {
      const u = document.createElement('span');
      u.className = 'vb-unit';
      u.textContent = unit;
      value.appendChild(u);
    }
    canvas.setAttribute('aria-label', `Rotary: ${box.desc.label}`);
    canvas.setAttribute('aria-valuetext', `${text} ${unit}`.trim());
  }

  function refreshAll(): void {
    refreshText();
    draw();
  }

  onValueBoxFocus((b) => {
    box = b;
    refreshAll();
  });
  ctx.store.subscribe(() => {
    if (!box) return;
    refreshText();
    const t = box.normalized();
    if (t !== lastT || lastIdle) draw();
  });

  // ---- Pointer: vertical drag turns the knob --------------------------------
  let dragging = false;
  let startY = 0;
  let startT = 0;
  let pid = -1;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    canvas.focus({ preventScroll: true });
    if (!box) return;
    if (e.altKey) {
      box.reset();
      return;
    }
    dragging = true;
    startY = e.clientY;
    startT = box.normalized();
    pid = e.pointerId;
    canvas.setPointerCapture(e.pointerId);
    ctx.store.beginGesture();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging || e.pointerId !== pid || !box) return;
    const dy = startY - e.clientY;
    const scale = e.shiftKey ? FINE_FACTOR : 1;
    box.setNormalized(startT + (dy / dragPixelsForRange(box.desc)) * scale, e.shiftKey);
    startY = e.clientY;
    startT = box.normalized();
  });
  const end = (e: PointerEvent): void => {
    if (!dragging || e.pointerId !== pid) return;
    dragging = false;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    ctx.store.endGesture();
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  // Double-click the knob resets the focused value, like a console knob press-and-hold; Alt-click too.
  canvas.addEventListener('dblclick', () => box?.reset());

  const wheelAcc: WheelAcc = { v: 0 };
  root.addEventListener(
    'wheel',
    (e) => {
      if (!box) return;
      e.preventDefault();
      for (let i = wheelSteps(e, wheelAcc); i > 0; i--) box.nudge(e.deltaY > 0 ? -1 : 1, e.shiftKey);
    },
    { passive: false },
  );

  // ---- Keyboard: arrows nudge the focused value anywhere on the page --------
  document.addEventListener('keydown', (e) => {
    if (!box || isTextInput(e.target)) return;
    if (e.metaKey || e.ctrlKey) return;
    let dir = 0;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') dir = 1;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') dir = -1;
    else if (e.key === 'PageUp') dir = 10;
    else if (e.key === 'PageDown') dir = -10;
    else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      box.setNormalized(e.key === 'Home' ? 0 : 1);
      return;
    } else if (e.key === 'Escape' && document.activeElement === canvas) {
      box.blur();
      return;
    } else return;
    e.preventDefault();
    const n = Math.abs(dir);
    for (let i = 0; i < n; i++) box.nudge(Math.sign(dir), e.shiftKey);
  });

  window.addEventListener('resize', resize);
  resize();
  refreshAll();
}
