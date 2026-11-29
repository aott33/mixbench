// Selected-channel touchscreen, laid out like the console's processing screen:
// a title bar (channel tab, page name, Current/Next scene, mix being edited),
// the signal-chain block column on the left and the active page in the main
// area. The screen keys under the screen can swap the whole area for the
// Meters page. Re-renders the page DOM only when ui.tab or ui.selected changes;
// otherwise the view updates values in place. Live meters are read in rAF.
import type { AppState, ScreenTab } from '../../state/model';
import type { UiContext } from '../context';
import { blurValueBox, getFocusedValueBox, valueBoxOf } from '../widgets/valuebox';
import { el, type TabContext, type TabView } from './common';
import { createChain } from './chain';
import { createPreampTab } from './tab-preamp';
import { createHpfTab } from './tab-hpf';
import { createGateTab } from './tab-gate';
import { createPeqTab } from './tab-peq';
import { createCompTab } from './tab-comp';
import { createMetersPage } from '../meters/meters';
import { canExpandGraph } from '../viewmode';
import { fmtDbSigned, fmtFreq, freqUnit } from './params';
import './screen.css';

/** Pages in signal order, keys Q W E R T Y (keep in step with surface/keyboard.ts TAB_KEYS). */
export const PAGES: ReadonlyArray<{ id: ScreenTab; label: string; key: string }> = [
  { id: 'preamp', label: 'Preamp', key: 'q' },
  { id: 'hpf', label: 'HPF', key: 'w' },
  { id: 'gate', label: 'Gate', key: 'e' },
  { id: 'peq', label: 'PEQ', key: 'r' },
  { id: 'comp', label: 'Comp', key: 't' },
  { id: 'library', label: 'Library', key: 'y' },
];

export function pageLabel(tab: ScreenTab): string {
  return PAGES.find((p) => p.id === tab)?.label ?? tab;
}

function createLibraryTab(): TabView {
  const root = el('div', 'screen-body');
  const ph = el('div', 'screen-placeholder', root);
  const h = el('h3', '', ph);
  h.textContent = 'Channel library';
  const p = el('div', 'blk-hint', ph);
  p.textContent = 'Channel libraries are coming soon.';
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

  // ---- Title bar -------------------------------------------------------------
  const title = el('div', 'scr-title', root);
  const chTab = el('div', 'scr-ch', title);
  chTab.dataset['testid'] = 'screen-channel';
  const chKind = el('span', 'scr-ch-kind', chTab);
  chKind.textContent = 'Ip';
  const chName = el('span', 'scr-ch-name', chTab);
  const chNum = el('span', 'scr-ch-num', chTab);
  const pageName = el('div', 'scr-page', title);
  pageName.dataset['testid'] = 'screen-page';
  const scenes = el('div', 'scr-scenes', title);
  const cur = el('span', 'scr-scene', scenes);
  cur.innerHTML = '<span class="scr-scene-k">Current:</span> none';
  cur.title = 'Scenes are not in Mixbench yet';
  const next = el('span', 'scr-scene', scenes);
  next.innerHTML = '<span class="scr-scene-k">Next:</span> none';
  next.title = cur.title;
  const mixTab = el('div', 'scr-mix', title);
  mixTab.title = 'The mix being edited: Main LR (the only mix in Mixbench)';
  const mixKind = el('span', 'scr-mix-kind', mixTab);
  mixKind.textContent = 'Main';
  const mixName = el('span', 'scr-mix-name', mixTab);
  mixName.textContent = 'MainLR';

  let headerKey = '';
  function updateHeader(state: Readonly<AppState>): void {
    const c = state.mix.channels[state.ui.selected];
    if (!c) return;
    const page = state.ui.screen === 'meters' ? 'Meters' : pageLabel(state.ui.tab);
    const key = `${c.id}|${c.name}|${c.color}|${c.source}|${c.stemId ?? ''}|${c.stereo}|${page}`;
    if (key === headerKey) return;
    headerKey = key;
    chTab.style.setProperty('--ch', c.color);
    chName.textContent = c.name;
    chNum.textContent = `${c.id + 1}${c.stereo ? ' ST' : ''}`;
    chTab.title = `Channel ${c.id + 1}: ${c.name}${c.stemId ? ` (${c.stemId})` : ''}`;
    pageName.textContent = page;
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

  // ---- Body: chain column + page ---------------------------------------------
  const body = el('div', 'scr-body', root);
  const chain = createChain(ctx);
  body.appendChild(chain.el);
  const pageHost = el('div', 'scr-page-host', body);

  // ---- Meters screen (screen key) ----------------------------------------------
  const metersPage = createMetersPage(ctx);
  metersPage.el.hidden = true;
  root.appendChild(metersPage.el);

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
    view.el.dataset['page'] = curTab;
    pageHost.appendChild(view.el);
    // Keep the rotary on the same parameter when switching channel.
    if (focusedId) {
      const node = view.el.querySelector<HTMLElement>(`.vb[data-param="${focusedId}"]`);
      const box = node ? valueBoxOf(node) : undefined;
      if (box && !box.isDisabled) box.focus();
    }
  }

  let shownExpanded: boolean | null = null;
  let shownScreen = '';
  function onState(state: Readonly<AppState>): void {
    updateHeader(state);
    updateCompact(state);
    chain.update(state);
    const expanded = state.ui.graphExpanded && canExpandGraph(state.ui.tab);
    if (expanded !== shownExpanded) {
      shownExpanded = expanded;
      root.classList.toggle('is-expanded', expanded);
    }
    if (state.ui.screen !== shownScreen) {
      shownScreen = state.ui.screen;
      const meters = state.ui.screen === 'meters';
      body.hidden = meters;
      metersPage.el.hidden = !meters;
      root.classList.toggle('is-meters', meters);
    }
    if (state.ui.screen === 'meters') metersPage.update(state);
    if (state.ui.tab !== curTab || state.ui.selected !== curSel) build(state);
    else view?.update(state);
  }

  ctx.store.subscribe((state) => onState(state));
  onState(ctx.store.get());

  // Q/W/E/R/T/Y switch pages (SPEC keyboard map) and bring the processing screen back.
  document.addEventListener('keydown', (e) => {
    if (isTextInput(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = PAGES.find((x) => x.key === e.key.toLowerCase());
    if (!t) return;
    e.preventDefault();
    const ui = ctx.store.get().ui;
    if (ui.tab !== t.id || ui.screen !== 'processing') {
      ctx.store.update((d) => {
        d.ui.tab = t.id;
        d.ui.screen = 'processing';
      });
    }
  });

  // Live meters.
  const tick = (): void => {
    const state = ctx.store.get();
    if (state.ui.viewMode === 'mix') {
      updateCompactGr(state);
    } else if (state.ui.screen === 'meters') {
      metersPage.frame(ctx.engine.meters, state);
    } else {
      view?.frame(ctx.engine.meters, state);
      chain.frame(ctx.engine.meters, state);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
