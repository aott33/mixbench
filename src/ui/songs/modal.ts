// Small modal helper for the Songs feature: overlay + card, Esc closes, focus is
// trapped in the card and returned to the opener. Styles in songs.css.
import './songs.css';

export interface Modal {
  overlay: HTMLElement;
  card: HTMLElement;
  head: HTMLElement;
  body: HTMLElement;
  foot: HTMLElement;
  close(): void;
  /** Called once when the modal closes (Esc, close key, overlay click or close()). */
  onClose(fn: () => void): void;
}

export interface ModalOptions {
  title: string;
  className?: string;
  testid?: string;
  /** Keep the overlay click from closing (a chooser that needs an answer). */
  sticky?: boolean;
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

let titleSeq = 0;

export function openModal(opts: ModalOptions): Modal {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const overlay = document.createElement('div');
  overlay.className = `songs-overlay${opts.className ? ' ' + opts.className : ''}`;
  if (opts.testid) overlay.dataset['testid'] = opts.testid;
  const card = document.createElement('div');
  card.className = 'songs-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  const titleId = `songs-title-${++titleSeq}`;
  card.setAttribute('aria-labelledby', titleId);
  card.tabIndex = -1;
  const head = document.createElement('div');
  head.className = 'songs-head phead';
  const h = document.createElement('h2');
  h.className = 'phead-title';
  h.id = titleId;
  h.textContent = opts.title;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'cbtn cbtn-plain phead-key songs-close';
  closeBtn.setAttribute('aria-label', 'Close');
  closeBtn.textContent = '×';
  head.append(h, closeBtn);
  const body = document.createElement('div');
  body.className = 'songs-body';
  const foot = document.createElement('div');
  foot.className = 'songs-foot';
  card.append(head, body, foot);
  overlay.appendChild(card);
  document.body.appendChild(overlay);

  const closers: Array<() => void> = [];
  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey, true);
    overlay.remove();
    for (const fn of closers) fn();
    if (opener && opener.isConnected) opener.focus();
  };
  const focusables = (): HTMLElement[] =>
    Array.from(card.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement);
  const onKey = (e: KeyboardEvent): void => {
    if (!overlay.isConnected) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      close();
      return;
    }
    if (e.key === 'Tab') {
      const list = focusables();
      if (list.length === 0) {
        e.preventDefault();
        card.focus();
        return;
      }
      const first = list[0]!;
      const last = list[list.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !card.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !card.contains(active))) {
        e.preventDefault();
        first.focus();
      }
      return;
    }
    // Keep single-key console shortcuts (1-9, Q W E...) from firing while the dialog is up.
    if (card.contains(e.target as Node)) e.stopPropagation();
  };
  document.addEventListener('keydown', onKey, true);
  closeBtn.addEventListener('click', close);
  if (!opts.sticky) {
    overlay.addEventListener('pointerdown', (e) => {
      if (e.target === overlay) close();
    });
  }
  // Focus the first control once the caller has filled the body.
  queueMicrotask(() => {
    if (closed) return;
    const first = focusables().find((el) => el !== closeBtn) ?? closeBtn;
    first.focus();
  });

  return {
    overlay,
    card,
    head,
    body,
    foot,
    close,
    onClose(fn) {
      closers.push(fn);
    },
  };
}

/** A key with the shared look (cbtn from ui/widgets/controls.css). */
export function key(label: string, opts: { accent?: boolean; danger?: boolean; className?: string; ariaLabel?: string; testid?: string; onClick?: () => void } = {}): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `cbtn ${opts.accent ? 'cbtn-accent songs-key-accent' : 'cbtn-plain'}${opts.danger ? ' songs-key-danger' : ''}${opts.className ? ' ' + opts.className : ''}`;
  b.textContent = label;
  if (opts.ariaLabel) b.setAttribute('aria-label', opts.ariaLabel);
  if (opts.testid) b.dataset['testid'] = opts.testid;
  if (opts.onClick) b.addEventListener('click', opts.onClick);
  return b;
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}
