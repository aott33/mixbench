// Selected-channel touchscreen: header, processing tabs and the active tab view.
// Re-renders the tab DOM only when ui.tab or ui.selected changes; otherwise the
// view updates values in place. Live meters are read in requestAnimationFrame.
import type { AppState, ScreenTab, SourceKind } from '../../state/model';
import type { UiContext } from '../context';
import { blurValueBox, getFocusedValueBox, valueBoxOf } from '../widgets/valuebox';
import { el, type TabContext, type TabView } from './common';
import { createPreampTab } from './tab-preamp';
import { createHpfTab } from './tab-hpf';
import { createGateTab } from './tab-gate';
import { createPeqTab } from './tab-peq';
import { createCompTab } from './tab-comp';
import { canExpandGraph } from '../viewmode';
import { fmtDbSigned, fmtFreq, freqUnit } from './params';
import './screen.css';

/** Tabs in signal order, keys Q W E R T Y (keep in step with surface/keyboard.ts TAB_KEYS). */
const TABS: ReadonlyArray<{ id: ScreenTab; label: string; key: string }> = [
  { id: 'preamp', label: 'Preamp', key: 'q' },
  { id: 'hpf', label: 'HPF', key: 'w' },
  { id: 'gate', label: 'Gate', key: 'e' },
  { id: 'peq', label: 'PEQ', key: 'r' },
  { id: 'comp', label: 'Comp', key: 't' },
  { id: 'library', label: 'Library', key: 'y' },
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
      return null;
    case 'hpf':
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

  // ---- Compact readouts (mix view: the screen is a one-line strip) ----------
  const compact = el('div', 'screen-compact', root);
  compact.dataset['testid'] = 'screen-compact';
  const readout = (label: string): { val: HTMLElement; unit: HTMLElement; flag: HTMLElement } => {
    const r = el('div', 'sc-readout', compact);
    const l = el('span', 'sc-label', r);
    l.textContent = label;
    const val = el('span', 'sc-value', r);
    const unit = el('span', 'sc-unit', r);
    const flag = el('span', 'sc-flag', r);
    return { val, unit, flag };
  };
  const scGain = readout('Gain');
  const scHpf = readout('HPF');
  const scGr = readout('Comp GR');
  let compactKey = '';
  function updateCompact(state: Readonly<AppState>): void {
    const c = state.mix.channels[state.ui.selected];
    if (!c) return;
    const key = `${c.preamp.gainDb}|${c.preamp.pad}|${c.hpf.freq}|${c.hpf.on}|${c.comp.on}`;
    if (key === compactKey) return;
    compactKey = key;
    scGain.val.textContent = fmtDbSigned(c.preamp.gainDb - (c.preamp.pad ? 20 : 0), 1);
    scGain.unit.textContent = 'dB';
    scGain.flag.textContent = c.preamp.pad ? 'PAD' : '';
    scHpf.val.textContent = fmtFreq(c.hpf.freq);
    scHpf.unit.textContent = freqUnit(c.hpf.freq);
    scHpf.flag.textContent = c.hpf.on ? 'IN' : 'OUT';
    scHpf.flag.classList.toggle('is-on', c.hpf.on);
    scGr.unit.textContent = 'dB';
    scGr.flag.textContent = c.comp.on ? 'IN' : 'OUT';
    scGr.flag.classList.toggle('is-on', c.comp.on);
  }
  let shownGr = '';
  function updateCompactGr(state: Readonly<AppState>): void {
    const m = ctx.engine.meters.channels[state.ui.selected];
    const gr = m ? Math.min(0, m.compGrDb) : 0;
    const txt = gr <= -0.05 ? gr.toFixed(1) : '0.0';
    if (txt !== shownGr) {
      shownGr = txt;
      scGr.val.textContent = txt;
    }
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
    if (t.id === 'library' || t.id === 'preamp') dot.style.visibility = 'hidden';
    btn.addEventListener('click', () => {
      ctx.store.update((d) => {
        d.ui.tab = t.id;
        // From the mix strip a tab is a jump into the processing view.
        if (d.ui.viewMode === 'mix') d.ui.viewMode = 'process';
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
      case 'hpf':
        view = createHpfTab(tc);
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

  let shownExpanded: boolean | null = null;
  function onState(state: Readonly<AppState>): void {
    updateHeader(state);
    updateCompact(state);
    updateTabs(state);
    const expanded = state.ui.graphExpanded && canExpandGraph(state.ui.tab);
    if (expanded !== shownExpanded) {
      shownExpanded = expanded;
      root.classList.toggle('is-expanded', expanded);
    }
    if (state.ui.tab !== curTab || state.ui.selected !== curSel) build(state);
    else view?.update(state);
  }

  ctx.store.subscribe((state) => onState(state));
  onState(ctx.store.get());

  // Q/W/E/R/T/Y switch tabs (SPEC keyboard map).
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
    const state = ctx.store.get();
    view?.frame(ctx.engine.meters, state);
    if (state.ui.viewMode === 'mix') updateCompactGr(state);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
