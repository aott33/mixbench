// Selected-channel touchscreen: title bar, chain column and the active page.
import { onFrame } from '../frames';
import type { AppState, ScreenPage, ScreenTab } from '../../state/model';
import type { UiContext } from '../context';
import { blurValueBox, getFocusedValueBox, valueBoxOf } from '../widgets/valuebox';
import { el, type TabContext, type TabView } from './common';
import { createChain } from './chain';
import { createPreampTab } from './tab-preamp';
import { createHpfTab } from './tab-hpf';
import { createGateTab } from './tab-gate';
import { createPeqTab } from './tab-peq';
import { createCompTab } from './tab-comp';
import { createOverviewTab } from './tab-overview';
import { createMetersPage } from '../meters/meters';
import { createFxPage } from '../fx/fxpage';
import { createScenesPage, sceneTitle, type ScenesController } from '../scenes/scenes';
import { createSetupPage } from '../setup/setup';
import { canExpandGraph } from '../viewmode';
import { createButton } from '../widgets/button';
import { libraryKindFor, openLibrary } from '../library/library';
import { fmtDbSigned, fmtFreq, freqUnit } from './params';
import './screen.css';

/** Pages: the overview (O), then signal order, keys Q W E R T (keep in step with surface/keyboard.ts TAB_KEYS). */
export const PAGES: ReadonlyArray<{ id: ScreenTab; label: string; key: string }> = [
  { id: 'overview', label: 'Overview', key: 'o' },
  { id: 'preamp', label: 'Preamp', key: 'q' },
  { id: 'hpf', label: 'HPF', key: 'w' },
  { id: 'gate', label: 'Gate', key: 'e' },
  { id: 'peq', label: 'PEQ', key: 'r' },
  { id: 'comp', label: 'Comp', key: 't' },
];

/** Title bar page name for the screens other than Processing. */
const SCREEN_TITLES: Partial<Record<ScreenPage, string>> = { meters: 'Meters', scenes: 'Scenes', fx: 'FX', setup: 'Setup' };

export function pageLabel(tab: ScreenTab): string {
  return PAGES.find((p) => p.id === tab)?.label ?? tab;
}

function isTextInput(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export interface ScreenOptions {
  /** Scenes: title bar Current / Next and the Scenes page. Without it the title bar shows the file. */
  scenes?: ScenesController;
}

export function mountScreen(host: HTMLElement, ctx: UiContext, opts: ScreenOptions = {}): void {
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
  // Current / Next scene once scenes exist; until then the loaded file name.
  // Children are swapped, not hidden, so the bar's text is exactly what shows.
  const scenesBar = el('div', 'scr-scenes', title);
  scenesBar.dataset['testid'] = 'screen-scenes';
  const sceneSpan = (label: string): HTMLElement => {
    const wrap = el('span', 'scr-scene');
    el('span', 'scr-scene-k', wrap).textContent = label;
    return el('span', 'scr-scene-v', wrap);
  };
  const curScene = sceneSpan('Current');
  curScene.dataset['testid'] = 'scene-current';
  const nextScene = sceneSpan('Next');
  nextScene.dataset['testid'] = 'scene-next';
  const fileName = el('span', 'scr-file');
  fileName.dataset['testid'] = 'screen-file';
  let scenesKey = '';
  function updateScenes(state: Readonly<AppState>): void {
    const t = opts.scenes ? sceneTitle(opts.scenes, state) : null;
    const c = state.mix.channels[state.ui.selected];
    const file = t || !c?.stemId ? '' : `File: ${c.stemId}`;
    const key = t ? `${t.current}|${t.next}|${t.changed}` : `f|${file}`;
    if (key === scenesKey) return;
    scenesKey = key;
    if (t) {
      curScene.textContent = t.changed ? `${t.current} •` : t.current;
      curScene.classList.toggle('is-changed', t.changed);
      nextScene.textContent = t.next;
      scenesBar.replaceChildren(curScene.parentElement!, nextScene.parentElement!);
    } else {
      fileName.textContent = file;
      scenesBar.replaceChildren(fileName);
    }
  }
  // Library key for when the knob panel (which holds it on the desk) is hidden by the docked Learn panel.
  const libKey = createButton('Library', {
    className: 'scr-lib',
    onClick: () => {
      const st = ctx.store.get();
      openLibrary(ctx, libraryKindFor(st.ui.tab, st.ui.screen));
    },
  });
  libKey.el.dataset['testid'] = 'screen-lib-key';
  title.appendChild(libKey.el);
  const mixTab = el('div', 'scr-mix', title);
  const mixKind = el('span', 'scr-mix-kind', mixTab);
  mixKind.textContent = 'Main';
  const mixName = el('span', 'scr-mix-name', mixTab);
  mixName.textContent = 'MainLR';

  let headerKey = '';
  function updateHeader(state: Readonly<AppState>): void {
    const c = state.mix.channels[state.ui.selected];
    if (!c) return;
    const page = SCREEN_TITLES[state.ui.screen] ?? pageLabel(state.ui.tab);
    const key = `${c.id}|${c.name}|${c.color}|${c.source}|${c.stemId ?? ''}|${c.stereo}|${page}`;
    if (key === headerKey) return;
    headerKey = key;
    chTab.style.setProperty('--ch', c.color);
    chName.textContent = c.name;
    chNum.textContent = `${c.id + 1}${c.stereo ? ' ST' : ''}`;
    chTab.setAttribute('aria-label', `Channel ${c.id + 1}: ${c.name}${c.stemId ? ` (${c.stemId})` : ''}`);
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

  // ---- FX screen (screen key) --------------------------------------------------
  const fxPage = createFxPage(ctx);
  fxPage.el.hidden = true;
  root.appendChild(fxPage.el);

  // ---- Scenes screen (screen key) ----------------------------------------------
  const scenesPage = opts.scenes ? createScenesPage(opts.scenes, () => ctx.store.get()) : null;
  if (scenesPage) {
    scenesPage.el.hidden = true;
    root.appendChild(scenesPage.el);
  }

  // ---- Setup screen (screen key): Layers view -----------------------------------
  const setupPage = createSetupPage(ctx);
  setupPage.el.hidden = true;
  root.appendChild(setupPage.el);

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
      case 'overview':
        view = createOverviewTab(tc);
        break;
      case 'library': // not a page: the Library key opens a pop-up
        view = createPreampTab(tc);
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
    updateScenes(state);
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
      const scenes = state.ui.screen === 'scenes' && scenesPage !== null;
      const setup = state.ui.screen === 'setup';
      const fx = state.ui.screen === 'fx';
      body.hidden = meters || scenes || setup || fx;
      metersPage.el.hidden = !meters;
      setupPage.el.hidden = !setup;
      fxPage.el.hidden = !fx;
      if (setup) setupPage.focus();
      else setupPage.blur();
      if (scenesPage) {
        scenesPage.el.hidden = !scenes;
        if (scenes) scenesPage.focus();
      }
      root.classList.toggle('is-meters', meters);
      root.classList.toggle('is-scenes', scenes);
      root.classList.toggle('is-setup', setup);
      root.classList.toggle('is-fx', fx);
    }
    if (state.ui.screen === 'meters') metersPage.update(state);
    if (state.ui.screen === 'scenes') scenesPage?.update(state);
    if (state.ui.screen === 'setup') setupPage.update(state);
    if (state.ui.screen === 'fx') fxPage.update(state);
    // The overview shows a whole bank, so a new Sel updates it in place instead of rebuilding it.
    if (state.ui.tab !== curTab || (state.ui.selected !== curSel && curTab !== 'overview')) build(state);
    else view?.update(state);
  }

  ctx.store.subscribe((state) => onState(state));
  onState(ctx.store.get());
  opts.scenes?.list.subscribe(() => {
    scenesKey = '';
    updateScenes(ctx.store.get());
  });

  // Q W E R T switch pages and bring the processing screen back.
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

  // Live meters: only what is on screen is drawn.
  onFrame(() => {
    const state = ctx.store.get();
    if (state.ui.viewMode === 'mix') {
      updateCompactGr(state);
    } else if (state.ui.screen === 'meters') {
      metersPage.frame(ctx.engine.meters, state);
    } else if (state.ui.screen === 'fx') {
      fxPage.frame(ctx.engine.meters);
    } else if (state.ui.screen === 'processing') {
      view?.frame(ctx.engine.meters, state);
      chain.frame(ctx.engine.meters, state);
    }
  });
}
