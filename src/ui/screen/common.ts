// Shared bits for the screen tabs: the TabView contract and small DOM helpers.
import type { AppState, ChannelState } from '../../state/model';
import type { MeterSnapshot, ChannelMeters } from '../../audio/types';
import type { UiContext } from '../context';
import { ToggleButton, ValueBox, type ParamDesc, type ToggleDesc } from '../widgets/valuebox';

export interface TabView {
  readonly el: HTMLElement;
  /** State changed while this tab and channel stay the same: update values in place. */
  update(state: Readonly<AppState>): void;
  /** Called every animation frame with live meters. Must not cause layout. */
  frame(meters: MeterSnapshot, state: Readonly<AppState>): void;
  destroy(): void;
}

export interface TabContext {
  ctx: UiContext;
  channel: number;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  parent?: HTMLElement,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  parent?.appendChild(e);
  return e;
}

export interface Block {
  el: HTMLElement;
  head: HTMLElement;
  title: HTMLElement;
}

/** A titled panel. `grow` lets it take the remaining width. */
export function block(parent: HTMLElement, title: string, opts: { grow?: boolean; width?: number } = {}): Block {
  const root = el('div', 'blk' + (opts.grow ? ' blk-grow' : ''), parent);
  if (opts.width !== undefined) {
    root.style.width = `${opts.width}px`;
    root.style.flex = `0 0 ${opts.width}px`;
  }
  const head = el('div', 'blk-head', root);
  const t = el('div', 'blk-title', head);
  t.textContent = title;
  return { el: root, head, title: t };
}

export function channelOf(state: Readonly<AppState>, i: number): ChannelState | undefined {
  return state.mix.channels[i];
}

export function metersOf(m: MeterSnapshot, i: number): ChannelMeters | undefined {
  return m.channels[i];
}

/** Tracks a set of value boxes and toggles so a tab can refresh/destroy them together. */
export class Widgets {
  readonly boxes: ValueBox[] = [];
  readonly toggles: ToggleButton[] = [];
  constructor(private readonly ctx: UiContext) {}

  box(desc: ParamDesc, parent?: HTMLElement, className?: string): ValueBox {
    const b = new ValueBox(desc, this.ctx, className ? { className } : {});
    parent?.appendChild(b.el);
    this.boxes.push(b);
    return b;
  }

  toggle(desc: ToggleDesc, parent?: HTMLElement, className?: string): ToggleButton {
    const t = new ToggleButton(desc, this.ctx, className);
    parent?.appendChild(t.el);
    this.toggles.push(t);
    return t;
  }

  refresh(state: Readonly<AppState>): void {
    for (const b of this.boxes) b.refresh(state);
    for (const t of this.toggles) t.refresh(state);
  }

  destroy(): void {
    for (const b of this.boxes) b.destroy();
    for (const t of this.toggles) t.destroy();
    this.boxes.length = 0;
    this.toggles.length = 0;
  }
}

/** Ring buffer for the GR history strip. */
export class History {
  readonly data: Float32Array;
  private head = 0;
  constructor(readonly size: number, fill = 0) {
    this.data = new Float32Array(size).fill(fill);
  }
  push(v: number): void {
    this.data[this.head] = v;
    this.head = (this.head + 1) % this.size;
  }
  /** i = 0 is the oldest sample. */
  at(i: number): number {
    return this.data[(this.head + i) % this.size] ?? 0;
  }
}
