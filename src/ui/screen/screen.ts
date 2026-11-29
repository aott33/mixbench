// Selected-channel touchscreen: header, processing tabs and the active tab view.
// Re-renders the tab DOM only when ui.tab or ui.selected changes; otherwise the
// view updates values in place. Live meters are read in requestAnimationFrame.
import type { AppState, ScreenTab, SourceKind } from '../../state/model';
import type { UiContext } from '../context';
import { blurValueBox, getFocusedValueBox, valueBoxOf } from '../widgets/valuebox';
import { el, type TabContext, type TabView } from './common';
import { createPreampTab } from './tab-preamp';
import { createGateTab } from './tab-gate';
import { createPeqTab } from './tab-peq';
import { createCompTab } from './tab-comp';
import './screen.css';

const TABS: ReadonlyArray<{ id: ScreenTab; label: string; key: string }> = [
  { id: 'preamp', label: 'Preamp', key: 'q' },
  { id: 'gate', label: 'Gate', key: 'w' },
  { id: 'peq', label: 'PEQ', key: 'e' },
  { id: 'comp', label: 'Comp', key: 'r' },
  { id: 'library', label: 'Library', key: 't' },
];

function sourceLabel(kind: SourceKind, stemId: string | null): string {
  switch (kind) {
    case 'none':
      return 'No source';
    case 'stem':
      return stemId ? `Stem · ${stemId}` : 'Stem';
    case 'pink':
      return 'Test · pink noise';
    case 'sine':
      return 'Test · sine';
    case 'sweep':
      return 'Test · sweep';
  }
}

/** Which block's in/out state the tab dot reflects. */
function tabOnState(state: Readonly<AppState>, tab: ScreenTab, ch: number): boolean | null {
  const c = state.mix.channels[ch];
  if (!c) return null;
  switch (tab) {
    case 'preamp':
      return c.hpf.on;
    case 'gate':
      return c.gate.on;
    case 'peq':
      return c.peq.on;
    case 'comp':
      return c.comp.on;
    case 'library':
      return null;
  }
}

function createLibraryTab(): TabView {
  const root = el('div', 'screen-body');
  const ph = el('div', 'screen-placeholder', root);
  const h = el('h3', '', ph);
  h.textContent = 'Channel library';
  const p = el('div', 'blk-hint', ph);
  p.textContent = 'Coming in M3: store and recall HPF, gate, PEQ and compressor settings per channel.';
  return {
    el: root,
    update() {
      /* static */
    },
    frame() {
      /* static */
    },
    destroy() {
      root.remove();
    },
  };
}

function isTextInput(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export function mountScreen(host: HTMLElement, ctx: UiContext): void {
  host.innerHTML = '';
  const root = el('div', 'screen', host);

  // ---- Header ---------------------------------------------------------------
  const header = el('div', 'screen-header', root);
  const chNum = el('div', 'screen-chnum', header);
  const swatch = el('div', 'screen-swatch', header);
  const chName = el('div', 'screen-chname', header);
  const source = el('div', 'screen-source', header);
  const stereo = el('div', 'screen-stereo', header);
  let headerKey = '';
  function updateHeader(state: Readonly<AppState>): void {
    const c = state.mix.channels[state.ui.selected];
    if (!c) return;
    const key = `${c.id}|${c.name}|${c.color}|${c.source}|${c.stemId ?? ''}|${c.stereo}`;
    if (key === headerKey) return;
    headerKey = key;
    chNum.textContent = `CH ${c.id + 1}`;
    swatch.style.background = c.color;
    chName.textContent = c.name;
    chName.title = c.name;
    source.textContent = sourceLabel(c.source, c.stemId);
    stereo.textContent = c.stereo ? 'ST' : 'MONO';
  }

  // ---- Tabs -----------------------------------------------------------------
  const tabs = el('div', 'screen-tabs', root);
  const tabButtons = new Map<ScreenTab, { btn: HTMLButtonElement; dot: HTMLElement }>();
  for (const t of TABS) {
    const btn = el('button', 'screen-tab', tabs);
    btn.type = 'button';
    btn.title = `${t.label} (${t.key.toUpperCase()})`;
    const dot = el('span', 'screen-tab-state', btn);
    const txt = el('span', '', btn);
    txt.textContent = t.label;
    if (t.id === 'library') dot.style.visibility = 'hidden';
    btn.addEventListener('click', () => {
      ctx.store.update((d) => {
        d.ui.tab = t.id;
      });
    });
    tabButtons.set(t.id, { btn, dot });
  }
  function updateTabs(state: Readonly<AppState>): void {
    for (const t of TABS) {
      const tb = tabButtons.get(t.id);
      if (!tb) continue;
      tb.btn.classList.toggle('is-active', state.ui.tab === t.id);
      tb.btn.setAttribute('aria-selected', String(state.ui.tab === t.id));
      const on = tabOnState(state, t.id, state.ui.selected);
      if (on !== null) tb.dot.classList.toggle('is-on', on);
    }
  }

  // ---- Body -----------------------------------------------------------------
  let view: TabView | null = null;
  let curTab: ScreenTab | null = null;
  let curSel = -1;

  function build(state: Readonly<AppState>): void {
    const focusedId = getFocusedValueBox()?.desc.id ?? null;
    view?.destroy();
    blurValueBox();
    curTab = state.ui.tab;
    curSel = state.ui.selected;
    const tc: TabContext = { ctx, channel: curSel };
    switch (curTab) {
      case 'preamp':
        view = createPreampTab(tc);
        break;
      case 'gate':
        view = createGateTab(tc);
        break;
      case 'peq':
        view = createPeqTab(tc);
        break;
      case 'comp':
        view = createCompTab(tc);
        break;
      case 'library':
        view = createLibraryTab();
        break;
    }
    root.appendChild(view.el);
    // Keep the rotary on the same parameter when switching channel.
    if (focusedId) {
      const node = view.el.querySelector<HTMLElement>(`.vb[data-param="${focusedId}"]`);
      const box = node ? valueBoxOf(node) : undefined;
      if (box && !box.isDisabled) box.focus();
    }
  }

  function onState(state: Readonly<AppState>): void {
    updateHeader(state);
    updateTabs(state);
    if (state.ui.tab !== curTab || state.ui.selected !== curSel) build(state);
    else view?.update(state);
  }

  ctx.store.subscribe((state) => onState(state));
  onState(ctx.store.get());

  // Q/W/E/R/T switch tabs (SPEC keyboard map).
  document.addEventListener('keydown', (e) => {
    if (isTextInput(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = TABS.find((x) => x.key === e.key.toLowerCase());
    if (!t) return;
    e.preventDefault();
    if (ctx.store.get().ui.tab !== t.id) {
      ctx.store.update((d) => {
        d.ui.tab = t.id;
      });
    }
  });

  // Live meters.
  const tick = (): void => {
    view?.frame(ctx.engine.meters, ctx.store.get());
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
