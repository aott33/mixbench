// Parameter value box: label + formatted value. Click to focus (one focused
// globally, so the rotary can edit it), wheel or vertical drag to change,
// Shift = fine, double-click to type, Alt-click resets to default.
// Also a toggle-button helper for on/off and two-way parameters.
//
// Widgets never touch AudioNodes: every change goes through store.update().
import type { AppState } from '../../state/model';
import type { UiContext } from '../context';
import { clamp, invLogScale, logScale } from '../../audio/dsp/math';
import { wheelSteps, type WheelAcc } from './wheel';

export interface ParamDesc {
  /** Stable id such as 'comp.threshold'. Used to keep focus across re-renders. */
  id: string;
  label: string;
  /** Static unit, or a function when the unit depends on the value (Hz / kHz). */
  unit?: string | ((v: number) => string);
  min: number;
  max: number;
  default: number;
  scale: 'lin' | 'log';
  /**
   * Coarse nudge per wheel notch or arrow key. For 'lin' it is in value units;
   * for 'log' it is a fraction of the current value (0.02 = 2 %).
   * Shift divides it by 10. Ignored when `values` is set.
   */
  step: number;
  /**
   * Fine nudge (Shift) for 'lin' params, in value units. Defaults to step / 10.
   * The console's preamp gain moves in 1 dB steps; 0.5 dB is allowed for the mouse.
   */
  fineStep?: number;
  /** Optional stepped list (compressor ratio). Snaps to the nearest entry. */
  values?: readonly number[];
  format(v: number): string;
  /** Parse typed text. Return null when it cannot be parsed. Default handles numbers and a 'k' suffix. */
  parse?(text: string): number | null;
  get(state: Readonly<AppState>): number;
  set(draft: AppState, v: number): void;
  /** Optional colour swatch before the label (EQ bands). */
  color?: string;
}

export interface ValueBoxOptions {
  /** Extra class on the root element. */
  className?: string;
}

// ---- Global focus registry --------------------------------------------------

type FocusListener = (box: ValueBox | null) => void;
let focusedBox: ValueBox | null = null;
const focusListeners = new Set<FocusListener>();

export function getFocusedValueBox(): ValueBox | null {
  return focusedBox;
}

/** Subscribe to focus changes. Returns an unsubscribe function. */
export function onValueBoxFocus(cb: FocusListener): () => void {
  focusListeners.add(cb);
  return () => {
    focusListeners.delete(cb);
  };
}

function setFocused(box: ValueBox | null): void {
  if (focusedBox === box) return;
  const prev = focusedBox;
  focusedBox = box;
  prev?.applyFocusClass(false);
  box?.applyFocusClass(true);
  for (const cb of focusListeners) cb(box);
}

export function blurValueBox(): void {
  setFocused(null);
}

const boxByElement = new WeakMap<HTMLElement, ValueBox>();

/** Look up the ValueBox that owns a `.vb` element (e.g. via `[data-param]`). */
export function valueBoxOf(el: HTMLElement): ValueBox | undefined {
  return boxByElement.get(el);
}

/**
 * Pixels of vertical drag for the full range of a parameter (coarse). Wide
 * ranges (Gain 0..60 in 1 dB steps) need about 480 px so a small hand movement
 * is a small change; short lists (ratio) turn in 160 px. Shift = 1/10.
 */
export function dragPixelsForRange(d: Pick<ParamDesc, 'min' | 'max' | 'step' | 'scale' | 'values'>): number {
  if (d.values) return clamp(d.values.length * 24, 120, 320);
  if (d.scale === 'log') return 450;
  const steps = d.step > 0 ? (d.max - d.min) / d.step : 60;
  return clamp(Math.round(steps * 8), 240, 480);
}
const FINE_FACTOR = 0.1;
/** Tooltip shared by value boxes, the rotary and the knob panels. */
export const RESET_HINT = 'Double-click a knob or fader to reset; double-click a value to type it; Alt-click a value to reset';
export const VALUE_BOX_TITLE = `Drag up or down or scroll to change (Shift = fine). ${RESET_HINT}.`;
export { wheelSteps, type WheelAcc } from './wheel';

function defaultParse(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/,/g, '.');
  if (t === 'inf' || t === 'infinity' || t === '∞') return Infinity;
  const m = /^([+-]?\d*\.?\d+)\s*(k)?/.exec(t);
  if (!m || m[1] === undefined) return null;
  let v = parseFloat(m[1]);
  if (!Number.isFinite(v)) return null;
  if (m[2]) v *= 1000;
  return v;
}

function decimalsOf(step: number): number {
  if (step >= 1) return 0;
  return Math.min(6, Math.ceil(-Math.log10(step)));
}

export class ValueBox {
  readonly el: HTMLElement;
  readonly desc: ParamDesc;
  private readonly ctx: UiContext;
  private readonly valueEl: HTMLElement;
  private readonly unitEl: HTMLElement;
  private lastText = '';
  private lastUnit = '';
  private disabled = false;
  private editing = false;
  private destroyed = false;
  private readonly wheelAccRef: WheelAcc = { v: 0 };

  constructor(desc: ParamDesc, ctx: UiContext, opts: ValueBoxOptions = {}) {
    this.desc = desc;
    this.ctx = ctx;
    const el = document.createElement('div');
    el.className = 'vb' + (opts.className ? ' ' + opts.className : '');
    el.tabIndex = 0;
    el.setAttribute('role', 'spinbutton');
    el.setAttribute('aria-label', desc.label);
    el.dataset['param'] = desc.id;
    el.title = VALUE_BOX_TITLE;

    const label = document.createElement('div');
    label.className = 'vb-label';
    if (desc.color) {
      const sw = document.createElement('span');
      sw.className = 'vb-swatch';
      sw.style.background = desc.color;
      label.appendChild(sw);
    }
    label.appendChild(document.createTextNode(desc.label));

    const value = document.createElement('div');
    value.className = 'vb-value';
    const unit = document.createElement('span');
    unit.className = 'vb-unit';
    value.appendChild(document.createTextNode(''));
    value.appendChild(unit);

    el.appendChild(label);
    el.appendChild(value);
    this.el = el;
    this.valueEl = value;
    this.unitEl = unit;
    boxByElement.set(el, this);

    this.bindEvents();
    this.refresh(ctx.store.get());
  }

  // ---- Public API -------------------------------------------------------

  get isFocused(): boolean {
    return focusedBox === this;
  }

  get isDisabled(): boolean {
    return this.disabled;
  }

  value(state: Readonly<AppState> = this.ctx.store.get()): number {
    return this.desc.get(state);
  }

  /** Normalised 0..1 position of the current value (for the rotary arc). */
  normalized(state: Readonly<AppState> = this.ctx.store.get()): number {
    return this.toNorm(this.desc.get(state));
  }

  /** Formatted value and unit for the current state. */
  display(state: Readonly<AppState> = this.ctx.store.get()): { text: string; unit: string } {
    const v = this.desc.get(state);
    return { text: this.desc.format(v), unit: this.unitFor(v) };
  }

  focus(): void {
    if (this.disabled || this.destroyed) return;
    setFocused(this);
  }

  blur(): void {
    if (this.isFocused) setFocused(null);
  }

  setDisabled(d: boolean): void {
    if (this.disabled === d) return;
    this.disabled = d;
    this.el.classList.toggle('is-disabled', d);
    this.el.tabIndex = d ? -1 : 0;
    if (d && this.isFocused) setFocused(null);
  }

  /** Update displayed text from state. Cheap: only writes DOM when text changed. */
  refresh(state: Readonly<AppState>): void {
    if (this.editing) return;
    const v = this.desc.get(state);
    const text = this.desc.format(v);
    const unit = this.unitFor(v);
    if (text !== this.lastText) {
      this.lastText = text;
      (this.valueEl.firstChild as Text).data = text;
    }
    if (unit !== this.lastUnit) {
      this.lastUnit = unit;
      this.unitEl.textContent = unit;
    }
    this.el.setAttribute('aria-valuenow', String(v));
    this.el.setAttribute('aria-valuetext', text + (unit ? ' ' + unit : ''));
  }

  /** Nudge by one coarse (or fine) step in the given direction (+1 / -1). */
  nudge(dir: number, fine = false): void {
    if (this.disabled) return;
    const d = this.desc;
    const cur = d.get(this.ctx.store.get());
    let next: number;
    if (d.values) {
      const idx = this.nearestIndex(cur);
      const n = clamp(idx + Math.sign(dir), 0, d.values.length - 1);
      next = d.values[n] ?? cur;
    } else if (d.scale === 'lin') {
      const step = fine ? this.fineStep() : d.step;
      next = this.quantize(cur + Math.sign(dir) * step, step);
    } else {
      const frac = d.step * (fine ? FINE_FACTOR : 1);
      next = cur * Math.exp(Math.sign(dir) * Math.log(1 + frac));
      next = this.roundLog(next);
    }
    this.commit(next);
  }

  /** Set from a normalised 0..1 position (drag, rotary). */
  setNormalized(t: number, fine = false): void {
    if (this.disabled) return;
    const d = this.desc;
    let v = this.fromNorm(clamp(t, 0, 1));
    if (!d.values) {
      if (d.scale === 'lin') v = this.quantize(v, fine ? this.fineStep() : d.step);
      else v = this.roundLog(v);
    }
    this.commit(v);
  }

  private fineStep(): number {
    return this.desc.fineStep ?? this.desc.step * FINE_FACTOR;
  }

  /** Set a value as a discrete step (typed entry, preset): never merges with a drag. */
  setValue(v: number): void {
    if (this.disabled) return;
    this.commit(v, false);
  }

  reset(): void {
    this.commit(this.desc.default, false);
  }

  /** Open an inline text input to type a value. */
  beginEdit(): void {
    if (this.disabled || this.editing) return;
    this.editing = true;
    this.focus();
    const input = document.createElement('input');
    input.className = 'vb-input';
    input.type = 'text';
    input.value = this.lastText;
    input.setAttribute('aria-label', this.desc.label);
    this.el.appendChild(input);
    input.focus();
    input.select();
    const finish = (commit: boolean): void => {
      if (!this.editing) return;
      this.editing = false;
      input.remove();
      if (commit) {
        const parsed = (this.desc.parse ?? defaultParse)(input.value);
        if (parsed !== null && !Number.isNaN(parsed)) this.commit(parsed, false);
      }
      this.refresh(this.ctx.store.get());
      this.el.focus();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      else if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('pointerdown', (e) => e.stopPropagation());
    input.addEventListener('dblclick', (e) => e.stopPropagation());
    input.addEventListener('wheel', (e) => e.stopPropagation());
  }

  destroy(): void {
    this.destroyed = true;
    if (this.isFocused) setFocused(null);
    this.el.remove();
  }

  /** @internal */
  applyFocusClass(on: boolean): void {
    this.el.classList.toggle('is-focused', on);
  }

  // ---- Mapping ----------------------------------------------------------

  toNorm(v: number): number {
    const d = this.desc;
    if (d.values) {
      const n = d.values.length - 1;
      return n <= 0 ? 0 : this.nearestIndex(v) / n;
    }
    if (d.scale === 'lin') return clamp((v - d.min) / (d.max - d.min), 0, 1);
    return clamp(invLogScale(clamp(v, d.min, d.max), d.min, d.max), 0, 1);
  }

  fromNorm(t: number): number {
    const d = this.desc;
    if (d.values) {
      const n = d.values.length - 1;
      return d.values[Math.round(clamp(t, 0, 1) * n)] ?? d.min;
    }
    if (d.scale === 'lin') return d.min + clamp(t, 0, 1) * (d.max - d.min);
    return logScale(t, d.min, d.max);
  }

  private nearestIndex(v: number): number {
    const vals = this.desc.values;
    if (!vals || vals.length === 0) return 0;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < vals.length; i++) {
      const dist = Math.abs((vals[i] ?? 0) - v);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    }
    return best;
  }

  private quantize(v: number, step: number): number {
    if (step <= 0) return v;
    const q = Math.round(v / step) * step;
    return parseFloat(q.toFixed(decimalsOf(step)));
  }

  /** Round a log-scaled value to 4 significant digits so typed-in-looking values appear. */
  private roundLog(v: number): number {
    if (v <= 0) return v;
    const mag = Math.pow(10, Math.floor(Math.log10(v)) - 3);
    return Math.round(v / mag) * mag;
  }

  private unitFor(v: number): string {
    const u = this.desc.unit;
    if (!u) return '';
    return typeof u === 'function' ? u(v) : u;
  }

  private commit(v: number, coalesce = true): void {
    const d = this.desc;
    let next: number;
    if (d.values) {
      next = d.values[this.nearestIndex(v)] ?? d.min;
    } else {
      next = clamp(v, d.min, d.max);
    }
    if (!Number.isFinite(next)) return;
    const cur = d.get(this.ctx.store.get());
    if (next === cur) return;
    this.ctx.store.update((draft) => d.set(draft, next), { coalesce });
  }

  // ---- Events -----------------------------------------------------------

  private bindEvents(): void {
    const el = this.el;
    let dragging = false;
    let moved = false;
    let startY = 0;
    let startT = 0;
    let pointerId = -1;

    el.addEventListener('pointerdown', (e) => {
      if (this.disabled || this.editing) return;
      if (e.button !== 0) return;
      e.preventDefault();
      this.focus();
      el.focus({ preventScroll: true });
      dragging = true;
      moved = false;
      startY = e.clientY;
      startT = this.normalized();
      pointerId = e.pointerId;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!dragging || e.pointerId !== pointerId) return;
      const dy = startY - e.clientY;
      if (!moved && Math.abs(dy) < 3) return;
      moved = true;
      const scale = e.shiftKey ? FINE_FACTOR : 1;
      const t = startT + (dy / dragPixelsForRange(this.desc)) * scale;
      this.setNormalized(t, e.shiftKey);
      // Re-anchor so toggling Shift mid-drag does not jump.
      startY = e.clientY;
      startT = this.normalized();
    });
    const end = (e: PointerEvent): void => {
      if (!dragging || e.pointerId !== pointerId) return;
      dragging = false;
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      if (!moved && e.type === 'pointerup' && e.altKey) this.reset();
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('dblclick', (e) => {
      e.preventDefault();
      if (e.altKey) return;
      this.beginEdit();
    });
    el.addEventListener(
      'wheel',
      (e) => {
        if (this.disabled || this.editing) return;
        e.preventDefault();
        this.focus();
        for (let i = wheelSteps(e, this.wheelAccRef); i > 0; i--) this.nudge(e.deltaY > 0 ? -1 : 1, e.shiftKey);
      },
      { passive: false },
    );
    el.addEventListener('keydown', (e) => {
      if (this.disabled || this.editing) return;
      if (e.key === 'Enter' || e.key === 'F2') {
        e.preventDefault();
        this.beginEdit();
      } else if (e.key === 'Backspace' && e.altKey) {
        e.preventDefault();
        this.reset();
      }
      // Arrow keys are handled globally by the rotary for the focused box.
    });
    el.addEventListener('focus', () => {
      if (!this.disabled) this.focus();
    });
  }
}

// ---- Toggle button helper ---------------------------------------------------

export interface ToggleDesc {
  id: string;
  /** Text on the button (single style) or caption above (segment style). */
  label: string;
  /**
   * When given, renders a two-way segmented control [offLabel, onLabel]
   * (e.g. ['Hard', 'Soft'], ['Peak', 'RMS'], ['Bell', 'Shelf']).
   */
  segments?: readonly [string, string];
  /** Show the label as a caption above a segmented control. */
  caption?: boolean;
  /** Optional tooltip. */
  title?: string;
  get(state: Readonly<AppState>): boolean;
  set(draft: AppState, on: boolean): void;
}

export class ToggleButton {
  readonly el: HTMLElement;
  readonly desc: ToggleDesc;
  private readonly ctx: UiContext;
  private readonly segButtons: HTMLButtonElement[] = [];
  private readonly button: HTMLButtonElement | null = null;
  private last: boolean | null = null;
  private disabled = false;

  constructor(desc: ToggleDesc, ctx: UiContext, className = '') {
    this.desc = desc;
    this.ctx = ctx;
    if (desc.segments) {
      const wrap = document.createElement('div');
      wrap.className = 'tg-seg' + (className ? ' ' + className : '');
      wrap.dataset['param'] = desc.id;
      desc.segments.forEach((text, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = text;
        b.addEventListener('click', () => this.setOn(i === 1));
        wrap.appendChild(b);
        this.segButtons.push(b);
      });
      if (desc.caption) {
        const outer = document.createElement('div');
        outer.className = 'tg-labelled';
        const cap = document.createElement('div');
        cap.className = 'vb-label';
        cap.textContent = desc.label;
        outer.appendChild(cap);
        outer.appendChild(wrap);
        this.el = outer;
      } else {
        this.el = wrap;
      }
    } else {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tg' + (className ? ' ' + className : '');
      b.textContent = desc.label;
      b.dataset['param'] = desc.id;
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => this.setOn(!this.desc.get(this.ctx.store.get())));
      this.button = b;
      this.el = b;
    }
    if (desc.title) this.el.title = desc.title;
    this.refresh(ctx.store.get());
  }

  setOn(on: boolean): void {
    if (this.disabled) return;
    if (this.desc.get(this.ctx.store.get()) === on) return;
    this.ctx.store.update((d) => this.desc.set(d, on), { coalesce: false });
  }

  setDisabled(d: boolean): void {
    if (this.disabled === d) return;
    this.disabled = d;
    this.el.classList.toggle('is-disabled', d);
  }

  refresh(state: Readonly<AppState>): void {
    const on = this.desc.get(state);
    if (on === this.last) return;
    this.last = on;
    if (this.button) {
      this.button.classList.toggle('is-on', on);
      this.button.setAttribute('aria-pressed', String(on));
    } else {
      this.segButtons[0]?.classList.toggle('is-on', !on);
      this.segButtons[1]?.classList.toggle('is-on', on);
    }
  }

  destroy(): void {
    this.el.remove();
  }
}

// ---- Multi-way choice (segmented) --------------------------------------------

export interface ChoiceOption<T extends string = string> {
  value: T;
  label: string;
}

/** A 2+ way exclusive choice (band type, HPF slope) stored as a string. */
export interface ChoiceDesc<T extends string = string> {
  id: string;
  label: string;
  options: readonly ChoiceOption<T>[];
  /** Show the label as a caption above the buttons. */
  caption?: boolean;
  title?: string;
  get(state: Readonly<AppState>): T;
  set(draft: AppState, v: T): void;
}

export class SegmentedChoice<T extends string = string> {
  readonly el: HTMLElement;
  readonly desc: ChoiceDesc<T>;
  private readonly ctx: UiContext;
  private readonly buttons: HTMLButtonElement[] = [];
  private last: T | null = null;
  private disabled = false;

  constructor(desc: ChoiceDesc<T>, ctx: UiContext, className = '') {
    this.desc = desc;
    this.ctx = ctx;
    const wrap = document.createElement('div');
    wrap.className = 'tg-seg' + (className ? ' ' + className : '');
    wrap.dataset['param'] = desc.id;
    wrap.setAttribute('role', 'radiogroup');
    wrap.setAttribute('aria-label', desc.label);
    for (const o of desc.options) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = o.label;
      b.dataset['value'] = o.value;
      b.setAttribute('role', 'radio');
      b.addEventListener('click', () => this.select(o.value));
      wrap.appendChild(b);
      this.buttons.push(b);
    }
    if (desc.caption) {
      const outer = document.createElement('div');
      outer.className = 'tg-labelled';
      const cap = document.createElement('div');
      cap.className = 'vb-label';
      cap.textContent = desc.label;
      outer.appendChild(cap);
      outer.appendChild(wrap);
      this.el = outer;
    } else {
      this.el = wrap;
    }
    if (desc.title) this.el.title = desc.title;
    this.refresh(ctx.store.get());
  }

  select(v: T): void {
    if (this.disabled) return;
    if (this.desc.get(this.ctx.store.get()) === v) return;
    this.ctx.store.update((d) => this.desc.set(d, v), { coalesce: false });
  }

  setDisabled(d: boolean): void {
    if (this.disabled === d) return;
    this.disabled = d;
    this.el.classList.toggle('is-disabled', d);
  }

  refresh(state: Readonly<AppState>): void {
    const v = this.desc.get(state);
    if (v === this.last) return;
    this.last = v;
    this.desc.options.forEach((o, i) => {
      const on = o.value === v;
      this.buttons[i]?.classList.toggle('is-on', on);
      this.buttons[i]?.setAttribute('aria-checked', String(on));
    });
  }

  destroy(): void {
    this.el.remove();
  }
}
