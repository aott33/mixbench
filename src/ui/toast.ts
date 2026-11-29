// Small toast stack, top centre. Info toasts auto-dismiss after ~4 s; error
// toasts stay until closed. The stack is an aria-live region so screen readers
// announce results (loaded stems, failed files, import/export).
import './toast.css';

export type ToastVariant = 'info' | 'success' | 'error';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  variant?: ToastVariant;
  /** ms before auto-dismiss. null = stay until closed. Default 4000 (errors: null). */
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

export const TOAST_DURATION_MS = 4000;
const MAX_VISIBLE = 5;

let stack: HTMLElement | null = null;
const byId = new Map<string, ToastHandle>();

function ensureStack(): HTMLElement {
  if (stack && stack.isConnected) return stack;
  stack = document.createElement('div');
  stack.className = 'toast-stack';
  stack.setAttribute('role', 'status');
  stack.setAttribute('aria-live', 'polite');
  stack.dataset['testid'] = 'toast-stack';
  document.body.appendChild(stack);
  return stack;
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
  const msg = document.createElement('div');
  msg.className = 'toast-msg';
  const actions = document.createElement('div');
  actions.className = 'toast-actions';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast-close';
  close.setAttribute('aria-label', 'Dismiss');
  close.textContent = '×';
  el.append(msg, actions, close);

  let timer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;
  const handle: ToastHandle = {
    el,
    close() {
      if (closed) return;
      closed = true;
      if (timer) clearTimeout(timer);
      if (opts.id) byId.delete(opts.id);
      el.classList.add('is-leaving');
      const remove = (): void => el.remove();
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
    msg.textContent = text;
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
    if (timer) clearTimeout(timer);
    timer = null;
    const duration = opts.duration === undefined ? (variant === 'error' ? null : TOAST_DURATION_MS) : opts.duration;
    if (duration !== null) timer = setTimeout(() => handle.close(), duration);
  }

  close.addEventListener('click', () => handle.close());
  apply(message);
  if (opts.id) byId.set(opts.id, handle);
  host.appendChild(el);
  // Keep the stack short: drop the oldest non-error toasts.
  const kids = Array.from(host.children) as HTMLElement[];
  const extra = kids.length - MAX_VISIBLE;
  if (extra > 0) {
    for (const k of kids) {
      if (k === el || k.classList.contains('toast-error') || k.classList.contains('is-leaving')) continue;
      k.remove();
      if (host.children.length <= MAX_VISIBLE) break;
    }
  }
  return handle;
}

/** Remove every toast (tests). */
export function clearToasts(): void {
  byId.clear();
  stack?.replaceChildren();
}
