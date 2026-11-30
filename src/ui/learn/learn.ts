// Learn popover: a small "?" key opens a short card anchored to it. Esc, an outside click or the close key closes it.
import './learn.css';
import { getLearnCard, type LearnCardId } from '../../learn/cards';

export { LEARN_CARDS, getLearnCard, type LearnCard, type LearnCardId } from '../../learn/cards';

const LINES: ReadonlyArray<[key: 'what' | 'why' | 'start' | 'mistake' | 'how', label: string]> = [
  ['what', 'What'],
  ['why', 'Why'],
  ['start', 'Start'],
  ['mistake', 'Avoid'],
  ['how', 'Screen'],
];

const POP_W = 320;
const GAP = 6;
const MARGIN = 8;

let pop: HTMLElement | null = null;
let popAnchor: HTMLElement | null = null;
let popId: LearnCardId | null = null;
let popClose: (() => void) | null = null;
let seq = 0;

export function closeLearnCard(): void {
  popClose?.();
}

/** The card currently open, for tests and the course. */
export function openLearnCardId(): LearnCardId | null {
  return popId;
}

function place(card: HTMLElement, anchor: HTMLElement | null): void {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const ch = card.offsetHeight;
  if (!anchor) {
    card.style.left = `${Math.max(MARGIN, (vw - POP_W) / 2)}px`;
    card.style.top = `${Math.max(MARGIN, (vh - ch) / 3)}px`;
    return;
  }
  const r = anchor.getBoundingClientRect();
  // Prefer below and left-aligned; flip above or to the other side when it would not fit.
  let left = r.left;
  if (left + POP_W > vw - MARGIN) left = r.right - POP_W;
  left = Math.min(Math.max(MARGIN, left), Math.max(MARGIN, vw - POP_W - MARGIN));
  let top = r.bottom + GAP;
  if (top + ch > vh - MARGIN) top = r.top - GAP - ch;
  top = Math.min(Math.max(MARGIN, top), Math.max(MARGIN, vh - ch - MARGIN));
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
}

/** Open the card for `id`, anchored to `anchor` (centred when omitted). Opening the same card from the same key again closes it. */
export function openLearnCard(id: LearnCardId, anchor?: HTMLElement | null): void {
  const same = pop !== null && popId === id && popAnchor === (anchor ?? null);
  const opener = anchor ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  closeLearnCard();
  if (same) return;
  const data = getLearnCard(id);

  const card = document.createElement('div');
  card.className = 'learn-pop';
  card.dataset['testid'] = 'learn-card';
  card.dataset['card'] = id;
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-labelledby', `learn-title-${++seq}`);
  card.tabIndex = -1;
  card.style.width = `${POP_W}px`;

  const head = document.createElement('div');
  head.className = 'learn-head phead';
  const h = document.createElement('h2');
  h.id = `learn-title-${seq}`;
  h.className = 'learn-title phead-title';
  h.textContent = data.title;
  const x = document.createElement('button');
  x.type = 'button';
  x.className = 'cbtn cbtn-plain phead-key learn-x';
  x.setAttribute('aria-label', 'Close');
  x.textContent = '×';
  head.append(h, x);
  card.appendChild(head);

  const dl = document.createElement('dl');
  dl.className = 'learn-lines';
  for (const [k, label] of LINES) {
    const text = data[k];
    if (!text) continue;
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = text;
    dl.append(dt, dd);
  }
  card.appendChild(dl);

  document.body.appendChild(card);
  pop = card;
  popAnchor = anchor ?? null;
  popId = id;
  anchor?.setAttribute('aria-expanded', 'true');
  place(card, anchor ?? null);

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation(); // do not also disarm Copy or collapse a graph
      close(true);
    } else if (e.key === 'Tab') {
      // One focusable thing in the card: keep focus on it.
      e.preventDefault();
      x.focus();
    }
  };
  const onDown = (e: Event): void => {
    const t = e.target;
    if (t instanceof Node && (card.contains(t) || (anchor && anchor.contains(t)))) return;
    close(false);
  };
  const onResize = (): void => close(false);
  // A page rebuild (channel change) can remove the anchor: close then.
  const timer = window.setInterval(() => {
    if (anchor && !anchor.isConnected) close(false);
  }, 400);
  function close(restoreFocus: boolean): void {
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('resize', onResize);
    window.clearInterval(timer);
    anchor?.removeAttribute('aria-expanded');
    card.remove();
    if (pop === card) {
      pop = null;
      popAnchor = null;
      popId = null;
      popClose = null;
    }
    if (restoreFocus && opener?.isConnected) opener.focus();
  }
  popClose = () => close(false);
  x.addEventListener('click', () => close(true));
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('pointerdown', onDown, true);
  window.addEventListener('resize', onResize);
  x.focus();
}

export interface LearnKeyOptions {
  /** Extra class, for placement by the host's CSS. */
  className?: string;
}

/** Point an existing ? key at another card: one key can serve several blocks. */
export function setLearnKeyCard(key: HTMLButtonElement, id: LearnCardId): void {
  key.dataset['testid'] = `learn-${id}`;
  key.dataset['learn'] = id;
  key.setAttribute('aria-label', `Learn: ${getLearnCard(id).title}`);
}

/** Small round "?" key that opens the card for `id`. */
export function createLearnKey(id: LearnCardId, opts: LearnKeyOptions = {}): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `learn-key${opts.className ? ' ' + opts.className : ''}`;
  b.textContent = '?';
  b.setAttribute('aria-haspopup', 'dialog');
  setLearnKeyCard(b, id);
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    // Read at click time: a key can be re-aimed at another card (see setLearnKeyCard).
    openLearnCard((b.dataset['learn'] as LearnCardId | undefined) ?? id, b);
  });
  // Keys are global shortcuts (Space plays); keep them from firing while this key has focus.
  b.addEventListener('keydown', (e) => {
    if (e.key === ' ' || e.key === 'Enter') e.stopPropagation();
  });
  b.addEventListener('pointerdown', (e) => e.stopPropagation());
  b.addEventListener('dblclick', (e) => e.stopPropagation());
  return b;
}
