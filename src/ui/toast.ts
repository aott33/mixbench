// Toast stack under the top bar, plus the message history the bell shows.
import './toast.css';

export type ToastVariant = 'info' | 'success' | 'error';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  variant?: ToastVariant;
  /** ms before auto-dismiss. null = stay until closed. Default 5000 (errors: null). */
  duration?: number | null;
  action?: ToastAction;
  /** Replaces an existing toast with the same id. */
  id?: string;
}

export interface ToastHandle {
  readonly el: HTMLElement;
  close(): void;
  /** Change the message in place (e.g. "Loading…" -> "Loaded 8 stems"). */
  update(message: string, opts?: ToastOptions): void;
}

export interface ToastRecord {
  readonly seq: number;
  variant: ToastVariant;
  text: string;
  at: number;
  read: boolean;
}

export const TOAST_DURATION_MS = 5000;
export const MAX_VISIBLE = 3;
export const HISTORY_SIZE = 10;

const ICON: Record<ToastVariant, string> = {
  success:
    '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  error:
    '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 4.5v4.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="8" cy="11.4" r="1" fill="currentColor"/></svg>',
  info:
    '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 7v4.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="8" cy="4.6" r="1" fill="currentColor"/></svg>',
};

/** Icon markup for a variant (also used by the history list). */
export function toastIcon(variant: ToastVariant): string {
  return ICON[variant];
}

let stack: HTMLElement | null = null;
const byId = new Map<string, ToastHandle>();
let anchorObserver: ResizeObserver | null = null;

// ---- history ----
const history: ToastRecord[] = [];
let seq = 0;
const listeners = new Set<() => void>();

function notify(): void {
  for (const l of listeners) l();
}

function record(variant: ToastVariant, text: string): ToastRecord {
  const r: ToastRecord = { seq: ++seq, variant, text, at: Date.now(), read: false };
  history.unshift(r);
  if (history.length > HISTORY_SIZE) history.length = HISTORY_SIZE;
  notify();
  return r;
}

/** Last messages, newest first. */
export function toastHistory(): readonly ToastRecord[] {
  return history;
}

export function unreadToastCount(): number {
  return history.reduce((n, r) => n + (r.read ? 0 : 1), 0);
}

export function markToastsRead(): void {
  let changed = false;
  for (const r of history) if (!r.read) (r.read = true), (changed = true);
  if (changed) notify();
}

export function clearToastHistory(): void {
  if (history.length === 0) return;
  history.length = 0;
  notify();
}

/** Called whenever the history changes. Returns an unsubscribe function. */
export function onToastHistory(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** "just now", "2 min ago", "1 hr ago", "3 days ago". */
export function relativeTime(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

// ---- stack ----

/** Place the stack 8 px under the top bar, or near the top of the window without one. */
function anchorStack(host: HTMLElement): void {
  const bar = document.querySelector<HTMLElement>('.region-topbar');
  const top = bar && bar.checkVisibility() ? bar.getBoundingClientRect().bottom + 8 : 12;
  host.style.top = `${Math.round(top)}px`;
}

function ensureStack(): HTMLElement {
  if (stack && stack.isConnected) return stack;
  stack = document.createElement('div');
  stack.className = 'toast-stack';
  stack.setAttribute('aria-live', 'polite');
  stack.dataset['testid'] = 'toast-stack';
  document.body.appendChild(stack);
  const host = stack;
  anchorStack(host);
  window.addEventListener('resize', () => anchorStack(host));
  if (typeof ResizeObserver !== 'undefined') {
    anchorObserver?.disconnect();
    anchorObserver = new ResizeObserver(() => anchorStack(host));
    const bar = document.querySelector('.region-topbar');
    if (bar) anchorObserver.observe(bar);
  }
  return stack;
}

/** Newest on top; at most MAX_VISIBLE showing. Older info toasts go, errors wait their turn. */
function trim(host: HTMLElement): void {
  const live = (): HTMLElement[] => (Array.from(host.children) as HTMLElement[]).filter((k) => !k.classList.contains('is-leaving'));
  let kids = live();
  for (let i = kids.length - 1; i >= 0 && kids.length > MAX_VISIBLE; i--) {
    const k = kids[i]!;
    if (k.classList.contains('toast-error')) continue;
    k.remove();
    kids = live();
  }
  kids.forEach((k, i) => k.classList.toggle('is-hidden', i >= MAX_VISIBLE));
}

/** Show a toast. Returns a handle to close or update it. */
export function toast(message: string, opts: ToastOptions = {}): ToastHandle {
  if (opts.id) {
    const existing = byId.get(opts.id);
    if (existing) {
      existing.update(message, opts);
      return existing;
    }
  }
  const host = ensureStack();
  const el = document.createElement('div');
  el.dataset['testid'] = 'toast';
  const icon = document.createElement('span');
  icon.className = 'toast-icon';
  const msg = document.createElement('div');
  msg.className = 'toast-msg';
  const actions = document.createElement('div');
  actions.className = 'toast-actions';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast-close';
  close.setAttribute('aria-label', 'Dismiss');
  close.textContent = '×';
  el.append(icon, msg, actions, close);

  const rec = record(opts.variant ?? 'info', message);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let remaining: number | null = null;
  let startedAt = 0;
  let paused = false;
  let closed = false;

  const stopTimer = (): void => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const startTimer = (): void => {
    stopTimer();
    if (remaining === null || paused) return;
    startedAt = performance.now();
    timer = setTimeout(() => handle.close(), remaining);
  };
  // Hover or focus holds the toast; it gets at least a second once the pointer leaves.
  const pause = (): void => {
    if (paused) return;
    paused = true;
    if (timer && remaining !== null) remaining = Math.max(1000, remaining - (performance.now() - startedAt));
    stopTimer();
  };
  const resume = (): void => {
    if (!paused) return;
    paused = false;
    startTimer();
  };
  el.addEventListener('mouseenter', pause);
  el.addEventListener('mouseleave', resume);
  el.addEventListener('focusin', pause);
  el.addEventListener('focusout', (e) => {
    if (!el.contains(e.relatedTarget as Node | null)) resume();
  });

  const handle: ToastHandle = {
    el,
    close() {
      if (closed) return;
      closed = true;
      stopTimer();
      if (opts.id) byId.delete(opts.id);
      el.classList.add('is-leaving');
      const remove = (): void => {
        el.remove();
        trim(host);
      };
      el.addEventListener('animationend', remove, { once: true });
      setTimeout(remove, 250); // in case animations are disabled
    },
    update(text, next = {}) {
      opts = { ...opts, ...next };
      apply(text);
    },
  };

  function apply(text: string): void {
    const variant = opts.variant ?? 'info';
    el.className = `toast toast-${variant}`;
    el.setAttribute('role', variant === 'error' ? 'alert' : 'status');
    icon.innerHTML = ICON[variant];
    msg.textContent = text;
    rec.variant = variant;
    rec.text = text;
    rec.at = Date.now();
    rec.read = false;
    notify();
    actions.innerHTML = '';
    if (opts.action) {
      const a = document.createElement('button');
      a.type = 'button';
      a.className = 'toast-action';
      a.textContent = opts.action.label;
      const run = opts.action.onClick;
      a.addEventListener('click', () => {
        run();
        handle.close();
      });
      actions.appendChild(a);
    }
    const duration = opts.duration === undefined ? (variant === 'error' ? null : TOAST_DURATION_MS) : opts.duration;
    remaining = duration;
    startTimer();
  }

  close.addEventListener('click', () => handle.close());
  apply(message);
  if (opts.id) byId.set(opts.id, handle);
  host.prepend(el);
  anchorStack(host);
  trim(host);
  return handle;
}

/** Remove every toast (tests). */
export function clearToasts(): void {
  byId.clear();
  stack?.replaceChildren();
}
