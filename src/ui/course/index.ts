// Course controller: the panel, the lesson in progress, its events and meter history, saved progress.
import type { UiContext } from '../context';
import type { AppState } from '../../state/model';
import { diffEvents, type LessonEvent } from '../../course/events';
import {
  assignedChannels,
  hasSong,
  type CheckResult,
  hotGain,
  LEVELS,
  LESSONS,
  lessonById,
  lessonsOf,
  lessonTask,
  stepsCheck,
  levelDef,
  pickHotChannel,
  type Lesson,
  type LessonHistory,
} from '../../course/levels';
import { MeterMonitor, MONITOR_SECONDS, SCENARIO_MONITOR_SECONDS } from '../../course/monitor';
import {
  clearDone,
  clearStoredProgress,
  emptyProgress,
  exportProgress,
  isDone,
  levelComplete,
  levelCount,
  levelUnlocked,
  loadProgress,
  markDone,
  progressFileName,
  saveProgress,
  type CourseProgress,
} from '../../course/progress';
import { toast } from '../toast';
import { openSongsDialog } from '../songs';
import { addTestSignal } from '../testsignal';
import { openLearnCard } from '../learn/learn';
import { createPanel, type PanelMode, type PanelModel, type PanelView } from './panel';
import { createPractice } from '../practice/practice';
import {
  endLessonSetup,
  endScenario,
  isProtected,
  endScenarioKeep,
  endStepSetup,
  startLessonSetup,
  startScenario,
  startStepSetup,
  type ProtectOptions,
} from '../../scenarios/controller';
import { buildScenario, unavailableReason, type ScenarioCheckCtx } from '../../scenarios/checks';
import { scenarioText } from '../../scenarios/catalog';
import type { ScenarioId } from '../../scenarios/types';
import {
  advanceRun,
  blindRevealText,
  failText,
  hintDelayMs,
  liveLimitS,
  MISSED_TEXT,
  pickBlindScenario,
  startRun,
  statusLine,
  stepInfo,
  type RunAction,
  type RunState,
  type StepContext,
  type StepFinish,
  withRunLimit,
} from '../../course/steps';
import { emitLessonEvent, onLessonEvent } from '../../course/signals';
import { libraryStore } from '../../library/store';
import type { Scene } from '../../state/scenes';
import { RUN_CHIP_DONE_MS, runChipDetail, runChipTitle, type RunChip } from './runchip';

/** Hint shows after this long with no progress on the lesson. */
export const HINT_AFTER_MS = 20_000;
const TICK_MS = 100;

interface HotChannel {
  ch: number;
  orig: number;
  set: number;
}

export interface CourseApi {
  open(): void;
  close(): void;
  toggle(): void;
  collapse(collapsed: boolean): void;
  isOpen(): boolean;
  isCollapsed(): boolean;
  selectLesson(id: string): void;
  currentLesson(): string | null;
  progress(): CourseProgress;
  /** Run the check now (tests). */
  evaluate(): void;
  /** Hint from the last check, '' when done or none (tests). */
  lastHint(): string;
  /** The last check result, with `cue` and `step` filled in (tests, and the panel once it shows steps). */
  lastResult(): CheckResult | null;
  /** A practice scenario or a lesson's setup, scenario or timed steps is running (open or closed). */
  running(): boolean;
  /** Test hook: run a lesson that is not in LESSONS (e2e drives a tiny timed lesson). Not used by the app. */
  startTestLesson(lesson: Omit<Lesson, 'check'> & Partial<Pick<Lesson, 'check'>>): void;
}

/** The scene list as the course reads it (N2). */
export interface CourseScenes {
  readonly scenes: readonly Scene[];
  readonly currentId: string | null;
}

type OpenListener = (lit: boolean) => void;
const openListeners = new Set<OpenListener>();
type RunListener = (chip: RunChip | null) => void;
const runListeners = new Set<RunListener>();
let api: CourseApi | null = null;

/** Lights the top bar key: the panel is open, or something runs with it closed. Returns an unsubscribe function. */
export function onCourseOpen(fn: OpenListener): () => void {
  openListeners.add(fn);
  return () => openListeners.delete(fn);
}

/** The top bar run chip: what runs while the panel is closed, or null. Returns an unsubscribe function. */
export function onCourseRun(fn: RunListener): () => void {
  runListeners.add(fn);
  return () => runListeners.delete(fn);
}

/** Open the Learn panel on the tab that runs (the run chip). */
export function openCoursePanel(): void {
  api?.open();
}

export function toggleCoursePanel(): void {
  api?.toggle();
}

export function isCourseOpen(): boolean {
  return api?.isOpen() ?? false;
}

function downloadJson(fileName: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function isTextTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/** Mount the panel as the last column of the middle row. Returns the controller (also on window.__mixbenchCourse). */
export function mountCourse(root: HTMLElement, ctx: UiContext, deps: { scenes?: CourseScenes } = {}): CourseApi {
  const { store, engine } = ctx;
  const middle = root.querySelector<HTMLElement>('.region-middle') ?? root;
  const region = document.createElement('div');
  region.className = 'region-course';
  middle.appendChild(region);

  let progress = loadProgress();
  const monitor = new MeterMonitor(store.get().mix.channels.length);
  let open = false;
  let collapsed = false;
  let lessonId: string | null = progress.lesson ?? LESSONS[0]!.id;
  let viewLevel = lessonById(lessonId)?.level ?? 1;
  let events: LessonEvent[] = [];
  /** Events trimmed off the front of `events`, so event counts never go back (steps index by them). */
  let eventBase = 0;
  let hot: HotChannel | null = null;
  let restoring = false;
  let hintSince = 0;
  let lastHint = '';
  let lastCheckHint = '';
  let renderKey = '';
  /** The current lesson has begun (beginLesson) and not ended. */
  let courseActive = false;
  /** This lesson run has passed (toasts once). */
  let passedRun = false;
  /** Show Done on the run chip until this time (ms), after a pass with the panel closed. */
  let doneUntil = 0;

  const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  let testLesson: Lesson | null = null;
  const findLesson = (id: string): Lesson | undefined => (testLesson?.id === id ? testLesson : lessonById(id));
  const lesson = (): Lesson | null => (lessonId ? (findLesson(lessonId) ?? null) : null);
  // Level 3: the scenario the lesson started, with its check context.
  let courseCtx: ScenarioCheckCtx | null = null;
  /** The scenario the lesson runs now (its own, the blind pick, or a step's). */
  let scenarioId: ScenarioId | null = null;
  /** Blind lessons: the pick for this lesson run, and the one before (Reset lesson picks another). */
  let blindPick: ScenarioId | null = null;
  let blindPrev: ScenarioId | null = null;
  /** A step ended the lesson's scenario: do not start it again. */
  let scenarioClosed = false;
  // Timed steps (src/course/steps.ts).
  let run: RunState | null = null;
  let runData: Record<string, unknown> = {};
  /** Practice changes the steps hold now (a step's own, or carried from an earlier step). */
  let stepFx = { setup: false, scenario: false };
  let stepCue: string | null = null;
  let lastResult: CheckResult | null = null;
  let evaluating = false;
  const eventCount = (): number => eventBase + events.length;
  const eventsFrom = (abs: number): LessonEvent[] => events.slice(Math.max(0, abs - eventBase));
  const pushEvents = (es: readonly LessonEvent[]): void => {
    events.push(...es);
    if (events.length > 2000) {
      const cut = events.length - 2000;
      events.splice(0, cut);
      eventBase += cut;
    }
  };
  const stepContext = (): StepContext | undefined => {
    const steps = lesson()?.steps;
    if (!run || !steps) return undefined;
    const step = steps[Math.min(run.index, steps.length - 1)];
    return {
      index: run.index,
      id: step?.id ?? '',
      phase: run.phase,
      sinceArmed: eventsFrom(run.armedEvents),
      sinceFired: run.firedMs === null ? [] : eventsFrom(run.firedEvents),
      firedMs: run.firedMs,
      elapsedS: run.elapsedS,
      misses: run.misses,
      data: step ? runData[step.id] : undefined,
      runData,
    };
  };
  const history = (): LessonHistory => ({
    events,
    target: hot?.ch ?? null,
    scenario: courseCtx ? { ...courseCtx, phrases: engine.scenarioPhrases?.() ?? null } : null,
    scenarioId: courseCtx ? scenarioId : null,
    scenarioReady: engine.scenarioStatus === undefined ? undefined : engine.scenarioStatus === 'ready',
    step: stepContext(),
    desk: {
      scenes: deps.scenes?.scenes ?? [],
      currentSceneId: deps.scenes?.currentId ?? null,
      library: libraryStore.get(),
    },
  });

  /** The lesson holds something that runs on its own: a setup, a scenario or timed steps. */
  const holds = (l: Lesson | null): boolean => !!l && !!(l.hotChannel || l.scenario || l.scenarioPool || l.steps);
  /** The course lesson keeps running (and checking) with the panel closed. */
  const courseLive = (): boolean => mode === 'course' && courseActive && holds(lesson());
  /** Something runs now: a practice scenario, or the lesson's setup, scenario or a timed step not yet over. */
  const runningNow = (): boolean => {
    if (mode === 'practice') return practice.running();
    if (!courseLive()) return false;
    if (isProtected(store) || store.get().scenario !== null) return true;
    return !!run && (run.phase === 'armed' || run.phase === 'live');
  };
  const runChip = (): RunChip | null => {
    if (open) return null;
    const flash = now() < doneUntil;
    if (mode === 'practice') {
      const id = store.get().scenario?.id;
      if (!practice.running() || !id) return null;
      const done = practice.passed();
      if (done && !flash) return null;
      return { mode, title: runChipTitle(mode, scenarioText(id).title), detail: runChipDetail(done), done };
    }
    const l = lesson();
    if (!l || (!runningNow() && !flash)) return null;
    if (run?.phase === 'failed') return null;
    if (passedRun && !flash) return null;
    return { mode, title: runChipTitle(mode, l.title), detail: runChipDetail(passedRun, lastResult?.step), done: passedRun };
  };
  let shownLit: boolean | null = null;
  let shownChip = '';
  /** Light the Learn key and update the run chip when either changed. */
  const emitOpen = (): void => {
    const lit = open || runningNow();
    if (lit !== shownLit) {
      shownLit = lit;
      for (const l of openListeners) l(lit);
    }
    const chip = runChip();
    const k = JSON.stringify(chip);
    if (k !== shownChip) {
      shownChip = k;
      for (const l of runListeners) l(chip);
    }
  };
  /** A cue, a miss or a pass the panel would show, as a toast while it is out of sight. */
  const tell = (text: string, variant: 'info' | 'success' = 'info'): void => {
    toast(text, { variant, id: 'learn-run', duration: 6000 });
  };

  // ---- lesson setup: one hot channel (Read the meters) ----
  // Runs through the scenario controller, so autosave keeps the user's own gain and a reload never brings
  // the hot channel back; ending it takes the boost out unless the tech changed that gain.
  const setupHot = (): void => {
    const l = lesson();
    if (!l?.hotChannel || hot) return;
    const st = store.get();
    const ch = pickHotChannel(st);
    if (ch === null) return;
    const orig = st.mix.channels[ch]!.preamp.gainDb;
    const set = hotGain(orig);
    hot = { ch, orig, set };
    startLessonSetup(store, (mix) => (mix.channels[ch]!.preamp.gainDb = set));
  };
  const restoreHot = (): void => {
    if (!hot) return;
    hot = null;
    restoring = true; // the store listener must not heat a new channel on this change
    try {
      endLessonSetup(store);
    } finally {
      restoring = false;
    }
  };

  // ---- lesson setup: Level 3 runs its practice scenario (needs a song; retried when one loads) ----
  const setupScenario = (): void => {
    const l = lesson();
    if (!l || courseCtx || scenarioClosed) return;
    if (!l.scenario && !l.scenarioPool) return;
    const st = store.get();
    if (!hasSong(st)) return;
    if (l.scenarioPool && !blindPick) {
      blindPick = pickBlindScenario(l.scenarioPool, (id) => unavailableReason(id, st) === null, Math.random(), blindPrev);
    }
    const id = l.scenario ?? blindPick;
    if (!id) return;
    if (st.scenario) endScenario(store);
    const built = buildScenario(id, store.get(), engine, 'course');
    if (!built.ok) return;
    courseCtx = built.ctx;
    scenarioId = id;
    startScenario(store, built.setup ? { state: built.state, setup: built.setup } : { state: built.state });
    if (built.ctx.target !== null) monitor.stamps.touch(built.ctx.target);
  };

  const beginLesson = (): void => {
    courseActive = true;
    passedRun = false;
    doneUntil = 0;
    events = [];
    eventBase = 0;
    hintSince = now();
    lastHint = '';
    lastResult = null;
    scenarioClosed = false;
    blindPick = null;
    runData = {};
    stepFx = { setup: false, scenario: false };
    stepCue = null;
    run = lesson()?.steps ? startRun(now(), 0) : null;
    // Scenario checks look at dynamics over several phrases; the other lessons keep the short window.
    const l0 = lesson();
    const seconds = l0?.scenario || l0?.scenarioPool || l0?.steps ? SCENARIO_MONITOR_SECONDS : MONITOR_SECONDS;
    if (monitor.seconds !== seconds) monitor.resize(seconds);
    setupHot();
    setupScenario();
  };
  let leaving = false;
  const endLesson = (): void => {
    courseActive = false;
    restoreHot();
    // A scenario the course started ends with its lesson (a practice one started elsewhere stays).
    // `leaving` stops the store listener from starting it again before the lesson changes.
    leaving = true;
    try {
      endStepSetup(store);
      if (store.get().scenario?.origin === 'course') endScenario(store);
    } finally {
      leaving = false;
      courseCtx = null;
      scenarioId = null;
      run = null;
      stepFx = { setup: false, scenario: false };
      stepCue = null;
    }
  };

  // ---- timed steps: apply the runner's actions to the store ----
  /** End what the steps hold. A blind lesson's scenario belongs to its run and ends with the step too. */
  const endStepEffects = (mode: StepFinish): void => {
    if (mode === 'carry') return;
    const l = lesson();
    if (stepFx.setup) endStepSetup(store);
    const ownsScenario = stepFx.scenario || (!!l?.blind && courseCtx !== null);
    if (ownsScenario && store.get().scenario) {
      if (mode === 'keep') endScenarioKeep(store);
      else endScenario(store);
      courseCtx = null;
      scenarioClosed = true;
    }
    stepFx = { setup: false, scenario: false };
    stepCue = null;
  };
  const applyRunAction = (l: Lesson, a: RunAction): void => {
    const steps = l.steps ?? [];
    const opts: ProtectOptions = l.runthrough ? { origin: 'runthrough' } : {};
    if (a.type === 'fire') {
      const step = steps[a.step];
      if (!step) return;
      const eff = step.enter?.({ state: store.get(), engine, history: history(), rnd: Math.random, positionS: engine.position() }) ?? null;
      runData[step.id] = eff?.data;
      if (run && eff?.limitS !== undefined) run = withRunLimit(run, eff.limitS);
      stepCue = eff?.cue ?? null;
      if (eff?.scenario) {
        startScenario(store, eff.scenario.setup ? { state: eff.scenario.state, setup: eff.scenario.setup } : { state: eff.scenario.state }, opts);
        courseCtx = eff.scenario.ctx;
        scenarioId = eff.scenario.state.id;
        stepFx = { setup: false, scenario: true };
        if (eff.scenario.ctx.target !== null) monitor.stamps.touch(eff.scenario.ctx.target);
      }
      if (eff?.mix) {
        startStepSetup(store, eff.mix, opts);
        stepFx.setup = true;
      } else if (!eff?.scenario) {
        store.clearHistory(); // undo cannot step back past a timed event
      }
    } else if (a.type === 'pass') {
      endStepEffects(a.finish);
    } else if (a.type === 'miss' || a.type === 'fail') {
      endStepEffects('restore');
    }
  };
  /** Run one step tick: judge, advance, apply. Returns the check result with cue and step filled in. */
  const tickSteps = (l: Lesson, st: Readonly<AppState>, t: number): CheckResult => {
    const steps = l.steps ?? [];
    if (!run) run = startRun(t, eventCount());
    const h = history();
    let res = l.check(st, monitor, h);
    const step = steps[run.index];
    const whenOk = run.phase === 'armed' && step?.when ? step.when(st, monitor, h) : true;
    const { run: next, actions } = advanceRun(run, steps, {
      nowMs: t,
      playing: st.transport.playing,
      positionS: engine.position(),
      durationS: st.transport.duration,
      eventCount: eventCount(),
      whenOk,
      checkDone: run.phase === 'live' && res.done,
    });
    run = next;
    const told = { fire: false, miss: false, fail: false };
    for (const a of actions) if (a.type === 'fire' || a.type === 'miss' || a.type === 'fail') told[a.type] = true;
    if (actions.length > 0) {
      leaving = true;
      try {
        for (const a of actions) applyRunAction(l, a);
      } finally {
        leaving = false;
      }
      res = l.check(store.get(), monitor, history());
    }
    const cur = steps[Math.min(run.index, steps.length - 1)];
    let cue = res.cue;
    if (run.phase === 'failed') {
      const failedId = run.failedId;
      const failed = steps.find((x) => x.id === failedId);
      cue = l.blind && blindPick ? blindRevealText(scenarioText(blindPick).title) : failText(failed?.label ?? 'this step');
    } else if (run.phase === 'live' && !cue && stepCue) {
      cue = stepCue;
    } else if (run.phase === 'armed' && cur && run.lastMissId === cur.id) {
      cue = MISSED_TEXT;
    }
    // Out of sight (closed or folded), the panel's cues come as toasts so the tech is not left blind.
    if (!open || collapsed) {
      if (told.fail && cue) tell(cue);
      else if (told.miss) tell(MISSED_TEXT);
      else if (told.fire && stepCue) tell(stepCue);
    }
    const out: CheckResult = { ...res, done: run.phase === 'complete' };
    if (cue) out.cue = cue;
    else delete out.cue;
    const info = stepInfo(run, steps);
    if (info) out.step = info;
    return out;
  };

  // ---- model ----
  const missingFor = (l: Lesson, st: Readonly<AppState>): PanelModel['missing'] => {
    if (l.needsSong && !hasSong(st)) return 'song';
    if (assignedChannels(st).length === 0) return 'source';
    return null;
  };
  const neighbour = (dir: 1 | -1): Lesson | null => {
    const l = lesson();
    if (!l) return null;
    const i = LESSONS.indexOf(l) + dir;
    const n = LESSONS[i];
    if (!n) return null;
    return n;
  };
  // Every lesson can be opened; earlier lessons not done yet only raise a warning.
  const hasLessons = (level: number): boolean => lessonsOf(level).length > 0;
  const skippedBefore = (l: Lesson | null): number => {
    if (!l) return 0;
    return LESSONS.slice(0, LESSONS.indexOf(l)).filter((x) => !isDone(progress, x.id)).length;
  };
  const model = (st: Readonly<AppState>): PanelModel => {
    const l = lesson();
    const lv = levelDef(viewLevel) ?? LEVELS[0]!;
    const unlocked = hasLessons(viewLevel);
    const rows = lessonsOf(viewLevel).map((x) => ({ id: x.id, title: x.title, done: isDone(progress, x.id), current: x.id === l?.id }));
    const shownLesson = l && l.level === viewLevel ? l : null;
    return {
      levels: LEVELS.map((d) => ({ level: d.level, title: d.title, ...levelCount(progress, d.level), unlocked: levelUnlocked(progress, d.level), shown: d.level === viewLevel })),
      level: lv,
      unlocked,
      skipped: shownLesson ? skippedBefore(shownLesson) : 0,
      rows,
      lesson: shownLesson,
      index: shownLesson ? lessonsOf(shownLesson.level).indexOf(shownLesson) + 1 : 0,
      task: shownLesson ? lessonTask(shownLesson, st, history()) : '',
      missing: shownLesson ? missingFor(shownLesson, st) : null,
      canBack: neighbour(-1) !== null,
      canNext: neighbour(1) !== null,
    };
  };

  const view: PanelView = createPanel({
    onCollapse: (c) => ctl.collapse(c),
    onClose: () => ctl.close(),
    onLevel: (level) => {
      viewLevel = level;
      if (hasLessons(level) && lesson()?.level !== level) {
        const ls = lessonsOf(level);
        const first = ls.find((x) => !isDone(progress, x.id)) ?? ls[0];
        if (first) ctl.selectLesson(first.id);
      }
      renderFull();
    },
    onLesson: (id) => ctl.selectLesson(id),
    onBack: () => {
      const n = neighbour(-1);
      if (n) ctl.selectLesson(n.id);
    },
    onNext: () => {
      const n = neighbour(1);
      if (n) ctl.selectLesson(n.id);
    },
    onResetLesson: () => {
      const l = lesson();
      if (!l) return;
      blindPrev = blindPick;
      clearDone(progress, l.id);
      saveProgress(progress);
      endLesson();
      beginLesson();
      renderFull();
    },
    onSongs: () => openSongsDialog(ctx),
    onTestSignals: () => {
      const first = addTestSignal(ctx, 'pink', { quiet: true });
      addTestSignal(ctx, 'sine', { quiet: true });
      addTestSignal(ctx, 'sweep', { quiet: true });
      if (first >= 0) store.update((d) => (d.ui.selected = first), { history: false });
    },
    onCard: (id, anchor) => openLearnCard(id, anchor),
    onExport: () => {
      const name = progressFileName();
      downloadJson(name, exportProgress(progress));
      emitLessonEvent({ type: 'progress-export' });
      toast(`Exported ${name}`, { variant: 'success' });
    },
    onMode: (m) => setMode(m),
    onResetProgress: () => {
      toast('Reset course progress?', {
        duration: null,
        id: 'course-reset',
        action: {
          label: 'Reset',
          onClick: () => {
            progress = emptyProgress();
            clearStoredProgress();
            endLesson();
            lessonId = LESSONS[0]!.id;
            viewLevel = 1;
            beginLesson();
            renderFull();
            toast('Course progress reset', { variant: 'success', id: 'course-reset' });
          },
        },
      });
    },
  });
  region.appendChild(view.el);

  // ---- Course / Practice tabs: one runs at a time ----
  let mode: PanelMode = 'course';
  const practice = createPractice({
    store,
    engine,
    monitor,
    progress: () => progress,
    setTabState: (d) => view.setTabState(d),
    onPass: (id) => {
      if (open) return;
      doneUntil = now() + RUN_CHIP_DONE_MS;
      tell(`Practice passed: ${scenarioText(id).title}.`, 'success');
    },
  });
  view.practiceHost.appendChild(practice.el);
  function setMode(m: PanelMode): void {
    if (m === mode) return;
    mode = m;
    view.setMode(m);
    if (m === 'practice') {
      endLesson();
      practice.setShown(open);
    } else {
      practice.stop(); // one runs at a time: the Course tab ends a running practice scenario
      practice.setShown(false);
      if (open) {
        beginLesson();
        renderFull();
      }
    }
  }

  const renderFull = (): void => {
    const st = store.get();
    const m = model(st);
    renderKey = JSON.stringify([m.lesson?.id, m.task, m.missing, m.canBack, m.canNext, m.rows.map((r) => r.done), viewLevel]);
    view.render(m);
    evaluate(true);
  };
  /** Re-render only when something the panel shows has changed. */
  const renderIfChanged = (): void => {
    const st = store.get();
    const m = model(st);
    const k = JSON.stringify([m.lesson?.id, m.task, m.missing, m.canBack, m.canNext, m.rows.map((r) => r.done), viewLevel]);
    if (k === renderKey) return;
    renderKey = k;
    view.render(m);
    evaluate(true);
  };

  // ---- the live check ----
  function evaluate(force = false): void {
    if (mode !== 'course' || (!open && !force && !courseLive()) || evaluating) return;
    evaluating = true; // step actions change the store, whose listener evaluates again
    try {
      evaluateNow();
    } finally {
      evaluating = false;
    }
  }
  function evaluateNow(): void {
    const l = lesson();
    if (!l) return;
    const st = store.get();
    if (missingFor(l, st) !== null) {
      view.setStatus(isDone(progress, l.id), '');
      return;
    }
    const t = now();
    const res = l.steps ? tickSteps(l, st, t) : l.check(st, monitor, history());
    lastResult = res;
    if (l.steps) renderIfChanged(); // a new step shows its own task
    lastCheckHint = res.done ? '' : (res.hint ?? '');
    const hint = res.done ? '' : (res.hint ?? '');
    if (hint !== lastHint) {
      lastHint = hint;
      hintSince = t; // a new hint means the tech moved on; give them time again
    }
    if (res.done && !passedRun) {
      passedRun = true;
      if (!open && courseActive) {
        doneUntil = t + RUN_CHIP_DONE_MS;
        tell(`Lesson done: ${l.title}.`, 'success');
      }
    }
    if (res.done && markDone(progress, l.id)) {
      saveProgress(progress);
      if (levelComplete(progress, l.level)) toast(`Level ${l.level} complete`, { variant: 'success', id: 'course-level' });
      renderIfChanged(); // tick the step, unlock Next
    }
    const done = isDone(progress, l.id);
    const timedLive = !!run && run.phase === 'live' && liveLimitS(run, l.steps?.[run.index]) !== undefined;
    const line = statusLine(res, { hintAgeMs: t - hintSince, delayMs: hintDelayMs(timedLive, HINT_AFTER_MS), blind: l.blind });
    view.setStatus(done, done ? '' : line, res.step);
  }

  const ctl: CourseApi = {
    open() {
      if (open) {
        if (collapsed) ctl.collapse(false);
        return;
      }
      open = true;
      collapsed = false;
      // Mix view has a one-line middle row; the panel needs the full row.
      if (store.get().ui.viewMode === 'mix') store.update((d) => (d.ui.viewMode = 'balanced'), { history: false });
      root.classList.add('course-open');
      root.classList.remove('course-collapsed');
      view.setCollapsed(false);
      if (mode === 'course') {
        if (!courseActive) beginLesson(); // a lesson that kept running while closed carries on
      } else practice.setShown(true);
      renderFull();
      emitOpen();
    },
    close() {
      if (!open) return;
      open = false;
      // A practice scenario, or a lesson's setup, scenario or timed steps, keeps running while closed.
      // A lesson with nothing of its own running ends as before.
      practice.setShown(false);
      if (!courseLive()) endLesson();
      root.classList.remove('course-open', 'course-collapsed');
      emitOpen();
    },
    toggle() {
      if (open) ctl.close();
      else ctl.open();
    },
    collapse(c) {
      if (!open || c === collapsed) return;
      collapsed = c;
      root.classList.toggle('course-collapsed', c);
      view.setCollapsed(c);
    },
    isOpen: () => open,
    isCollapsed: () => collapsed,
    selectLesson(id) {
      const l = findLesson(id);
      if (!l) return;
      if (mode === 'practice') setMode('course');
      if (l.id !== lessonId) {
        endLesson();
        lessonId = l.id;
        progress.lesson = l.id;
        saveProgress(progress);
        if (open) beginLesson();
      }
      viewLevel = l.level;
      if (open) renderFull();
    },
    currentLesson: () => lessonId,
    progress: () => progress,
    evaluate: () => evaluate(true),
    lastHint: () => lastCheckHint,
    lastResult: () => lastResult,
    running: () => runningNow(),
    startTestLesson(l) {
      testLesson = l.steps ? { ...l, check: stepsCheck(l.steps) } : { check: () => ({ done: false }), ...l };
      if (lessonId === l.id) {
        endLesson();
        lessonId = null;
      }
      ctl.selectLesson(l.id);
    },
  };
  api = ctl;

  // Events and re-renders follow the store while a lesson is open.
  store.subscribe((st, prev) => {
    monitor.stamps.observe(st, prev); // "since" for scenario checks: only frames after the last comp/fader/PEQ move
    if (!(open || courseLive()) || mode !== 'course') return;
    pushEvents(diffEvents(prev, st));
    if (!hot && !restoring && lesson()?.hotChannel) setupHot();
    // A course scenario that ended on its own (new song) starts again on the new desk.
    if (!leaving) {
      if (courseCtx && !st.scenario) {
        courseCtx = null;
        stepFx.scenario = false;
      }
      const l = lesson();
      if (!courseCtx && (l?.scenario || l?.scenarioPool)) setupScenario();
    }
    renderIfChanged();
    evaluate();
  });

  // Scene, library and export actions (outside the store) are lesson events too.
  onLessonEvent((e) => {
    if (!(open || courseLive()) || mode !== 'course') return;
    pushEvents([e]);
    evaluate();
  });

  // Meter history at ~10 Hz, and the check with it.
  setInterval(() => {
    monitor.sample(now() / 1000, engine.meters, store.get().transport.playing, engine.position());
    if (mode === 'practice') practice.evaluate();
    else evaluate();
    emitOpen(); // Learn key and run chip (seconds left, Done fading)
  }, TICK_MS);

  // L toggles the panel; Esc collapses it (after the other Esc jobs).
  window.addEventListener('keydown', (ev) => {
    if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (isTextTarget(ev.target)) return;
    if (ev.key === 'l' || ev.key === 'L') {
      ctl.toggle();
      ev.preventDefault();
    } else if (ev.key === 'Escape' && open && !collapsed) {
      ctl.collapse(true);
    }
  });

  (window as unknown as { __mixbenchCourse: CourseApi }).__mixbenchCourse = ctl;
  return ctl;
}
