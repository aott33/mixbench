// Practice tab of the Learn panel: the scenario list, the picked scenario's brief and task, Start / Hint /
// Stop, and the live check. The scenario runs through the controller (src/scenarios/controller.ts); the
// engine bakes its faults. Only one thing runs at a time: the course controller ends its lesson while this
// tab is shown and ends a practice scenario when the Course tab comes back. Closing the Learn panel does not
// stop a run: the check keeps going on the course timer.
import './practice.css';
import type { AppState } from '../../state/model';
import type { Store } from '../../state/store';
import type { EngineApi } from '../../audio/types';
import { MeterMonitor, SCENARIO_MONITOR_SECONDS, type MeterHistory } from '../../course/monitor';
import { isScenarioDone, markScenarioDone, saveProgress, type CourseProgress } from '../../course/progress';
import { PRACTICE_SCENARIOS as SCENARIOS, scenarioText, type ScenarioText } from '../../scenarios/catalog';
import { buildScenario, checkScenario, scenarioTarget, unavailableReason, type CheckResult, type ScenarioCheckCtx } from '../../scenarios/checks';
import { endScenario, startScenario } from '../../scenarios/controller';
import type { ScenarioId, ScenarioStatus } from '../../scenarios/types';

// ---- injectable check ------------------------------------------------------------------------------

/** Same shape as checkScenario in src/scenarios/checks.ts (the default); tests may swap it. */
export type ScenarioEvaluator = (id: ScenarioId, state: Readonly<AppState>, meters: MeterHistory, ctx: ScenarioCheckCtx) => CheckResult;

let evaluator: ScenarioEvaluator = checkScenario;

export function setScenarioEvaluator(fn: ScenarioEvaluator): void {
  evaluator = fn;
}

// ---- pure helpers (unit-testable) ------------------------------------------------------------------

/** "{ch}" replaced with the target channel's name (or the usual desk name when there is none yet). */
export function fillCh(text: string, s: ScenarioText, state: Readonly<AppState>, target: number | null): string {
  const name = target !== null ? state.mix.channels[target]?.name : undefined;
  const fallback = s.needs === 'bass' ? 'Bass' : s.needs === 'snare' ? 'Snare' : 'VOX 1';
  return text.split('{ch}').join(name && name.trim() ? name : fallback);
}

// ---- view ------------------------------------------------------------------------------------------

/** Hint shows after this long with no change in the check's hint (as in the course). */
const CHECK_HINT_AFTER_MS = 20_000;

export interface PracticeDeps {
  store: Store;
  engine: EngineApi;
  monitor: MeterMonitor;
  progress(): CourseProgress;
  /** The collapsed panel tab's Not yet / Done. */
  setTabState(done: boolean): void;
  /** The running scenario passed (the controller toasts it while the panel is closed). */
  onPass?(id: ScenarioId): void;
}

export interface PracticeApi {
  el: HTMLElement;
  /** Called when the Practice tab shows or hides. A running scenario keeps running while hidden. */
  setShown(shown: boolean): void;
  /** Run the check now (the course timer calls this while Practice is the panel's tab, open or closed). */
  evaluate(): void;
  select(id: ScenarioId): void;
  selected(): ScenarioId;
  start(): void;
  stop(): void;
  running(): boolean;
  /** The running scenario has passed. */
  passed(): boolean;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function key(label: string, cls: string, testid: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', `cbtn cbtn-plain course-key ${cls}`, label);
  b.type = 'button';
  b.dataset['testid'] = testid;
  b.addEventListener('click', onClick);
  return b;
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export function createPractice(deps: PracticeDeps): PracticeApi {
  const { store, engine, monitor } = deps;
  /** Passed in this session when the progress object has no scenarios map (older saves). */
  const passedHere = new Set<ScenarioId>();

  let shown = false;
  let selectedId: ScenarioId = SCENARIOS.find((s) => !isPassed(s.id))?.id ?? SCENARIOS[0]!.id;
  let hintsShown = 0;
  let runDone = false;
  let runCtx: ScenarioCheckCtx | null = null;
  let checkHint = '';
  let checkHintSince = 0;

  function isPassed(id: ScenarioId): boolean {
    const p = deps.progress();
    // Tolerate a progress object without the scenarios map.
    return passedHere.has(id) || (p.scenarios ? isScenarioDone(p, id) : false);
  }
  const running = (st: Readonly<AppState> = store.get()): boolean => st.scenario?.origin === 'practice';
  const runningId = (st: Readonly<AppState> = store.get()): ScenarioId | null => (running(st) ? st.scenario!.id : null);
  const status = (): ScenarioStatus => engine.scenarioStatus ?? 'ready';

  // ---- DOM ----
  const root = el('div', 'practice');
  const body = el('div', 'course-body practice-body');
  const list = el('div', 'practice-list');
  list.setAttribute('role', 'tablist');
  list.setAttribute('aria-label', 'Scenarios');
  const items = new Map<ScenarioId, { b: HTMLButtonElement; tick: HTMLSpanElement }>();
  SCENARIOS.forEach((s, i) => {
    const b = el('button', 'practice-item');
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.dataset['testid'] = `practice-item-${s.id}`;
    const num = el('span', 'practice-item-num', String(i + 1));
    const name = el('span', 'practice-item-title', s.title);
    const tick = el('span', 'practice-item-tick', '');
    b.append(num, name, tick);
    b.addEventListener('click', () => api.select(s.id));
    items.set(s.id, { b, tick });
    list.appendChild(b);
  });

  const box = el('div', 'course-lesson practice-scenario');
  const title = el('h3', 'course-lesson-title');
  title.dataset['testid'] = 'practice-title';
  const brief = el('p', 'course-intro');
  brief.dataset['testid'] = 'practice-brief';
  const taskP = el('p', 'course-task');
  const taskText = el('span', '');
  taskText.dataset['testid'] = 'practice-task';
  taskP.append(el('b', '', 'Task'), ' ', taskText);
  const hintList = el('ol', 'practice-hints');
  hintList.dataset['testid'] = 'practice-hints';
  box.append(title, brief, taskP, hintList);
  body.append(list, box);

  const live = el('div', 'course-live');
  const statusRow = el('div', 'course-status');
  const state = el('span', 'course-state', 'Not yet');
  state.dataset['testid'] = 'practice-state';
  const hint = el('span', 'course-hint', '');
  hint.dataset['testid'] = 'practice-status-hint';
  statusRow.append(state, hint);
  const reason = el('div', 'practice-reason');
  reason.dataset['testid'] = 'practice-reason';
  const actions = el('div', 'course-actions');
  const startKey = key('Start', 'course-key-next', 'practice-start', () => api.start());
  const hintKey = key('Hint', '', 'practice-hint', () => revealHint());
  const stopKey = key('Stop', '', 'practice-stop', () => api.stop());
  actions.append(startKey, hintKey, stopKey);
  live.append(actions, statusRow, reason); // one row: keys, then Not yet / Done and the status line
  root.append(body, live);

  // ---- render ----
  let renderKey = '';
  const render = (force = false): void => {
    const st = store.get();
    const s = scenarioText(selectedId);
    const isRun = runningId(st) === selectedId;
    const target = isRun ? st.scenario!.target : scenarioTarget(selectedId, st);
    const block = isRun ? null : unavailableReason(selectedId, st);
    const preparing = isRun && status() === 'preparing';
    const failed = isRun && status() === 'error';
    const k = JSON.stringify([
      selectedId,
      isRun,
      running(st),
      target,
      target !== null ? st.mix.channels[target]?.name : '',
      block,
      hintsShown,
      runDone,
      preparing,
      failed,
      SCENARIOS.map((x) => isPassed(x.id)),
    ]);
    if (!force && k === renderKey) return;
    renderKey = k;

    for (const [id, { b, tick }] of items) {
      const on = id === selectedId;
      b.classList.toggle('is-current', on);
      b.setAttribute('aria-selected', String(on));
      const passed = isPassed(id);
      b.classList.toggle('is-done', passed);
      tick.textContent = passed ? '✓' : '';
      b.classList.toggle('is-running', runningId(st) === id);
      b.setAttribute('aria-label', `${scenarioText(id).title}${passed ? ' (done)' : ''}`);
    }

    title.textContent = s.title;
    brief.textContent = s.brief;
    taskText.textContent = fillCh(s.task, s, st, target);
    hintList.innerHTML = '';
    for (const h of s.hints.slice(0, hintsShown)) hintList.appendChild(el('li', '', fillCh(h, s, st, target)));
    hintList.hidden = hintsShown === 0;

    startKey.disabled = isRun || block !== null;
    startKey.hidden = isRun;
    stopKey.hidden = !isRun;
    hintKey.disabled = hintsShown >= s.hints.length;
    reason.textContent = block ?? '';
    reason.hidden = block === null;

    const done = isRun ? runDone : isPassed(selectedId);
    state.textContent = done ? 'Done' : 'Not yet';
    state.classList.toggle('is-done', done);
    deps.setTabState(done);
    paintHint();
  };

  /** Status line text: Preparing, the pass line, or the check's hint after a while. */
  const paintHint = (): void => {
    const st = store.get();
    const s = scenarioText(selectedId);
    const isRun = runningId(st) === selectedId;
    let text = '';
    if (isRun && status() === 'preparing') text = 'Preparing...';
    else if (isRun && status() === 'error') text = 'Could not prepare the audio. Stop and try again.';
    else if (isRun && runDone) text = s.pass;
    else if (isRun && checkHint && now() - checkHintSince >= CHECK_HINT_AFTER_MS) text = fillCh(checkHint, s, st, st.scenario!.target);
    if (hint.textContent !== text) hint.textContent = text;
    hint.hidden = text === '';
  };

  const revealHint = (): void => {
    const s = scenarioText(selectedId);
    if (hintsShown < s.hints.length) hintsShown++;
    render();
    hintList.lastElementChild?.scrollIntoView?.({ block: 'nearest' }); // short screens: keep the new hint in view
  };

  const resetRun = (): void => {
    hintsShown = 0;
    runDone = false;
    checkHint = '';
    checkHintSince = now();
  };

  const api: PracticeApi = {
    el: root,
    setShown(v) {
      if (v === shown) return;
      shown = v;
      if (v) render(true);
    },
    evaluate() {
      const st = store.get();
      const id = runningId(st);
      if (id === null || id !== selectedId || runDone || status() !== 'ready') {
        render();
        paintHint();
        return;
      }
      if (!runCtx) return;
      // The phrase map arrives once the engine has analysed the target stem.
      const res = evaluator(id, st, monitor, { ...runCtx, phrases: engine.scenarioPhrases?.() ?? runCtx.phrases });
      const h = res.done ? '' : (res.hint ?? '');
      if (h !== checkHint) {
        checkHint = h;
        checkHintSince = now();
      }
      if (res.done) {
        runDone = true;
        const p = deps.progress();
        if (p.scenarios) {
          if (markScenarioDone(p, id)) saveProgress(p);
        } else {
          passedHere.add(id);
        }
        deps.onPass?.(id);
      }
      render();
      paintHint();
    },
    select(id) {
      if (id === selectedId) return;
      if (running()) api.stop(); // picking another scenario ends the one running, as lessons do
      selectedId = id;
      resetRun();
      render();
    },
    selected: () => selectedId,
    start() {
      const st = store.get();
      const built = buildScenario(selectedId, st, engine, 'practice');
      if (!built.ok) return;
      resetRun();
      if (monitor.seconds !== SCENARIO_MONITOR_SECONDS) monitor.resize(SCENARIO_MONITOR_SECONDS);
      startScenario(store, { state: built.state, setup: built.setup });
      runCtx = built.ctx;
      if (built.state.target !== null) monitor.stamps.touch(built.state.target);
      render(true);
    },
    stop() {
      if (!running()) return;
      endScenario(store);
      runDone = false;
      runCtx = null;
      render(true);
    },
    running: () => running(),
    passed: () => running() && runDone,
  };

  store.subscribe((st, prev) => {
    if (!running(st) && running(prev)) {
      // Ended elsewhere (a new song, the target stem changed): the run is over.
      runDone = false;
      runCtx = null;
    }
    if (shown) render();
  });
  engine.onScenarioStatus?.(() => render());

  render(true);
  return api;
}
