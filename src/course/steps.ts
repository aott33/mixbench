// Timed lesson steps: one mechanism for Level 4 "Quick fixes" and the Level 5 "Sunday run-through".
// A lesson with `steps` runs them in order. Each step waits ("armed") until it fires: at a song position
// and/or when its `when` test holds. Firing applies its setup (a timed event: a hot channel, a muted vocal,
// a cue, a scenario) and starts its clock. The step passes when its check is done (held `holdS`), or misses
// when its limit runs out: 'repeat' takes the event back and fires it again on the next pass of the song,
// 'fail' stops the run. The runner below is pure; src/ui/course/index.ts applies its actions to the store.
import type { AppState, MixState } from '../state/model';
import type { MeterHistory } from './monitor';
import type { LessonEvent } from './events';
import type { CheckResult, LessonHistory } from './levels';
import type { EngineInfo, ScenarioCheckCtx } from '../scenarios/checks';
import type { ScenarioId, ScenarioState } from '../scenarios/types';
import { clamp } from '../audio/dsp/math';

// ---- timing constants ---------------------------------------------------------

/** Inside a live timed step, a check hint shows after this long with no progress (the usual delay is 20 s). */
export const STEP_HINT_AFTER_MS = 8_000;
/** Level 4 "Quick fixes" limits, playing seconds: a channel over Pk, a vocal that drops out, the cue. */
export const QUICK_FIX_HOT_LIMIT_S = 15;
export const QUICK_FIX_MUTE_LIMIT_S = 10;
export const QUICK_FIX_CUE_LIMIT_S = 5;
/** Level 5 run-through: playing seconds to fix the Song 1 fault from its onset. */
export const RUNTHROUGH_FAULT_LIMIT_S = 90;
/** Level 5 "Hand it on": playing seconds for the blind fix (4 minutes). */
export const HAND_ON_LIMIT_S = 240;
/** A tick gap longer than this (tab hidden, debugger) counts as this much. */
export const MAX_TICK_S = 0.5;

/** Shown while a missed 'repeat' step waits for the next pass. */
export const MISSED_TEXT = 'Too slow that time. It comes back on the next pass of the song.';

// ---- the step a lesson declares -------------------------------------------------

/** What a step's `enter` sees when it fires. */
export interface StepEnv {
  state: Readonly<AppState>;
  engine: EngineInfo;
  history: LessonHistory;
  /** Random in [0, 1). */
  rnd: () => number;
  /** Transport position when the step fired, seconds (NaN or undefined when unknown). */
  positionS?: number;
}

/** What firing a step does. All optional: a step with no effect still blocks undo past its start. */
export interface StepEffect {
  /** A visible change to the mix (a hot channel, a muted vocal). Taken back on a miss; the tech's fix stays on a pass. */
  mix?: (mix: MixState) => void;
  /** Start a practice scenario (hidden faults). Its check context becomes history.scenario. */
  scenario?: { state: ScenarioState; setup?: (mix: MixState) => void; ctx: ScenarioCheckCtx };
  /** Shown at once while the step is live (no hint delay). */
  cue?: string;
  /** Anything the check needs later (the channel picked, its gain before): history.step.data. */
  data?: unknown;
  /**
   * This firing's limit in place of the step's `limitS`, on the step's clock. The run-through uses it to time
   * the fix from a mid-song fault's onset: playing seconds to the onset plus the fix time.
   */
  limitS?: number;
}

/** What happens to the step's setup (and any carried from earlier steps) when it passes. */
export type StepFinish =
  /** Keep the tech's edits: a scenario ends with endScenarioKeep, a mix setup with only its untouched values taken back. */
  | 'keep'
  /** A scenario ends and the user's mix comes back (as Level 3 does); a mix setup as 'keep'. */
  | 'restore'
  /** Leave it running into the next step. */
  | 'carry';

export interface LessonStep {
  id: string;
  /** Short name: "Soundcheck", "Hot channel". */
  label: string;
  /** One line; "{ch}" is the lesson target's name. Shown in place of the lesson task while this step runs. */
  task: string;
  /** Time limit from firing; none = untimed. */
  limitS?: number;
  /** What the limit counts: 'playing' seconds (default) or 'wall' seconds. */
  clock?: 'playing' | 'wall';
  /** Fire at a song position: a fraction (0..1) of the song, or a function of the duration returning seconds. */
  at?: number | ((durationS: number) => number);
  /** Fire only when this holds (e.g. a Song recall since the step was armed: history.step.sinceArmed). */
  when?(state: Readonly<AppState>, meters: MeterHistory, history: LessonHistory): boolean;
  /** Setup applied when the step fires. */
  enter?(env: StepEnv): StepEffect | null;
  /** Judged only while the step is live. */
  check(state: Readonly<AppState>, meters: MeterHistory, history: LessonHistory): CheckResult;
  /** Hint while the step waits to fire (default "Keep playing."). Shown at once. */
  waitHint?: string;
  /** The check must hold this long (wall seconds) before the step passes. */
  holdS?: number;
  /** Limit ran out: 'repeat' (default) takes the setup back and fires again next pass; 'fail' ends the run. */
  onMiss?: 'repeat' | 'fail';
  /** Default 'keep'. */
  finish?: StepFinish;
}

// ---- runner state ---------------------------------------------------------------

export type RunPhase = 'armed' | 'live' | 'complete' | 'failed';

export interface StepRecord {
  id: string;
  /** Seconds on the step's clock from firing to passing. */
  tookS: number;
  /** Misses before it passed. */
  misses: number;
}

export interface RunState {
  index: number;
  phase: RunPhase;
  /** ms (performance.now()) the current step was armed, and the event count then. */
  armedMs: number;
  armedEvents: number;
  firedMs: number | null;
  firedEvents: number;
  /** Seconds on the step's clock since it fired. */
  elapsedS: number;
  lastMs: number | null;
  /** The position was seen before the fire point since arming (so a fire needs the song to reach it). */
  belowAt: boolean;
  holdSinceMs: number | null;
  /** Misses on the current step. */
  misses: number;
  /** The live step's limit set by its enter (StepEffect.limitS), else null (the step's own). */
  limitS: number | null;
  /** Step ids missed at least once in this run. */
  missed: string[];
  /** The step whose miss text shows until it fires again. */
  lastMissId: string | null;
  passed: StepRecord[];
  failedId: string | null;
}

/** One tick's inputs. */
export interface RunInput {
  nowMs: number;
  playing: boolean;
  /** Transport position, seconds (NaN when unknown). */
  positionS: number;
  /** Song duration, seconds (0 when none). */
  durationS: number;
  /** Total lesson events so far (a counter that never goes back). */
  eventCount: number;
  /** The current step's `when` (true when it has none). Ignored unless armed. */
  whenOk: boolean;
  /** The current step's check result `done`. Ignored unless live. */
  checkDone: boolean;
}

export type RunAction =
  | { type: 'fire'; step: number }
  | { type: 'pass'; step: number; finish: StepFinish }
  /** Limit ran out on a 'repeat' step: take its setup back; it is armed again. */
  | { type: 'miss'; step: number }
  /** Limit ran out on a 'fail' step: the run is over. */
  | { type: 'fail'; step: number }
  | { type: 'complete' };

/** The subset of LessonStep the runner reads. */
export type RunStep = Pick<LessonStep, 'id' | 'limitS' | 'clock' | 'at' | 'holdS' | 'onMiss' | 'finish'>;

export function startRun(nowMs: number, eventCount = 0): RunState {
  return {
    index: 0,
    phase: 'armed',
    armedMs: nowMs,
    armedEvents: eventCount,
    firedMs: null,
    firedEvents: eventCount,
    elapsedS: 0,
    lastMs: null,
    belowAt: false,
    holdSinceMs: null,
    misses: 0,
    limitS: null,
    missed: [],
    lastMissId: null,
    passed: [],
    failedId: null,
  };
}

/** The fire point of a step in seconds, or null when it has none (or the duration is unknown). */
export function fireAtS(step: RunStep, durationS: number): number | null {
  if (step.at === undefined) return null;
  if (!(durationS > 0)) return null;
  const s = typeof step.at === 'number' ? step.at * durationS : step.at(durationS);
  return clamp(s, 0, durationS);
}

function arm(run: RunState, input: RunInput): void {
  run.phase = 'armed';
  run.armedMs = input.nowMs;
  run.armedEvents = input.eventCount;
  run.firedMs = null;
  run.elapsedS = 0;
  run.belowAt = false;
  run.holdSinceMs = null;
  run.limitS = null;
}

/** The live step's limit: its firing's override (StepEffect.limitS), else its own. */
export function liveLimitS(run: Readonly<RunState>, step: RunStep | undefined): number | undefined {
  return run.limitS ?? step?.limitS;
}

/** Apply a firing's StepEffect.limitS to the run (the caller does this right after enter()). */
export function withRunLimit(run: Readonly<RunState>, limitS: number | undefined): RunState {
  return { ...run, limitS: limitS !== undefined && Number.isFinite(limitS) ? Math.max(0, limitS) : null };
}

/** Advance the run by one tick. Returns a new state and what the caller must do, in order. */
export function advanceRun(prev: Readonly<RunState>, steps: readonly RunStep[], input: RunInput): { run: RunState; actions: RunAction[] } {
  const run: RunState = { ...prev, missed: [...prev.missed], passed: [...prev.passed] };
  const actions: RunAction[] = [];
  const dt = run.lastMs === null ? 0 : clamp((input.nowMs - run.lastMs) / 1000, 0, MAX_TICK_S);
  run.lastMs = input.nowMs;
  if (run.phase === 'complete' || run.phase === 'failed') return { run, actions };
  if (steps.length === 0) {
    run.phase = 'complete';
    actions.push({ type: 'complete' });
    return { run, actions };
  }
  const step = steps[run.index]!;

  if (run.phase === 'armed') {
    const at = fireAtS(step, input.durationS);
    let posOk = true;
    if (step.at !== undefined) {
      posOk = false;
      const pos = input.positionS;
      if (at !== null && input.playing && Number.isFinite(pos)) {
        if (pos < at) run.belowAt = true;
        else if (run.belowAt) posOk = true;
      }
    }
    if (posOk && input.whenOk) {
      run.phase = 'live';
      run.firedMs = input.nowMs;
      run.firedEvents = input.eventCount;
      run.elapsedS = 0;
      run.holdSinceMs = null;
      run.limitS = null;
      if (run.lastMissId === step.id) run.lastMissId = null;
      actions.push({ type: 'fire', step: run.index });
    }
    return { run, actions };
  }

  // live
  if ((step.clock ?? 'playing') === 'wall' || input.playing) run.elapsedS += dt;
  if (input.checkDone) {
    run.holdSinceMs ??= input.nowMs;
    if ((input.nowMs - run.holdSinceMs) / 1000 >= (step.holdS ?? 0)) {
      run.passed.push({ id: step.id, tookS: run.elapsedS, misses: run.misses });
      actions.push({ type: 'pass', step: run.index, finish: step.finish ?? 'keep' });
      run.misses = 0;
      if (run.index + 1 >= steps.length) {
        run.phase = 'complete';
        actions.push({ type: 'complete' });
      } else {
        run.index++;
        arm(run, input);
      }
      return { run, actions };
    }
  } else {
    run.holdSinceMs = null;
  }
  const limit = liveLimitS(run, step);
  if (limit !== undefined && run.elapsedS >= limit) {
    if ((step.onMiss ?? 'repeat') === 'fail') {
      run.phase = 'failed';
      run.failedId = step.id;
      actions.push({ type: 'fail', step: run.index });
    } else {
      run.misses++;
      if (!run.missed.includes(step.id)) run.missed.push(step.id);
      run.lastMissId = step.id;
      arm(run, input);
      actions.push({ type: 'miss', step: run.index });
    }
  }
  return { run, actions };
}

/** Seconds left on the live step's limit, or null (untimed, or not live). */
export function secondsLeft(run: Readonly<RunState>, steps: readonly RunStep[]): number | null {
  const step = steps[run.index];
  const limit = liveLimitS(run, step);
  if (!step || run.phase !== 'live' || limit === undefined) return null;
  return Math.max(0, limit - run.elapsedS);
}

// ---- what checks and the panel see ----------------------------------------------

/** history.step: the run as a check sees it. */
export interface StepContext {
  /** 0-based index of the current step. */
  index: number;
  id: string;
  phase: RunPhase;
  /** Events since the step was armed (entered, or re-armed after a miss). */
  sinceArmed: readonly LessonEvent[];
  /** Events since it fired; empty while armed. */
  sinceFired: readonly LessonEvent[];
  /** performance.now() ms it fired, or null. */
  firedMs: number | null;
  /** Seconds on its clock since it fired. */
  elapsedS: number;
  misses: number;
  /** What its enter() returned as data (undefined before it fires). */
  data: unknown;
  /** Data of every step that fired in this run, by step id. */
  runData: Readonly<Record<string, unknown>>;
}

/** CheckResult.step: for the panel ("Step 2 of 6", the label, the time left). */
export interface StepInfo {
  /** 1-based. */
  n: number;
  of: number;
  label: string;
  /** Seconds left on a live timed step, else null. */
  secondsLeft: number | null;
  phase: RunPhase;
}

export function stepInfo(run: Readonly<RunState>, steps: readonly (RunStep & { label: string })[]): StepInfo | undefined {
  const step = steps[Math.min(run.index, steps.length - 1)];
  if (!step) return undefined;
  return { n: Math.min(run.index, steps.length - 1) + 1, of: steps.length, label: step.label, secondsLeft: secondsLeft(run, steps), phase: run.phase };
}

/** Status text when the run failed on a step. */
export function failText(label: string): string {
  return `Time ran out on ${label}. Reset lesson to run it again.`;
}

/** Blind lesson time-out: names the problem, never its values. */
export function blindRevealText(title: string): string {
  return `Time is up. It was "${title}". Reset lesson for another.`;
}

// ---- hints ------------------------------------------------------------------------

/** The only check hints a blind lesson shows: the wait lines. */
const BLIND_OK = /^(Preparing\.\.\.|Press Play\.|Keep playing\b.*)$/;

export function blindHint(hint: string): string {
  return BLIND_OK.test(hint) ? hint : '';
}

/** Hint delay for the current check: shorter inside a live timed step. */
export function hintDelayMs(timedLive: boolean, normalMs: number): number {
  return timedLive ? STEP_HINT_AFTER_MS : normalMs;
}

/**
 * The line the status shows: a cue at once; otherwise the hint once it has stood for the delay
 * (blind lessons: only wait lines). '' when done.
 */
export function statusLine(res: Readonly<CheckResult>, opts: { hintAgeMs: number; delayMs: number; blind?: boolean }): string {
  if (res.done) return '';
  if (res.cue) return res.cue;
  const hint = opts.blind ? blindHint(res.hint ?? '') : (res.hint ?? '');
  return opts.hintAgeMs >= opts.delayMs ? hint : '';
}

// ---- blind pool -------------------------------------------------------------------

/** Never in a blind pool: its room chip gives it away, and its pass needs the HPF on every other channel. */
export const BLIND_EXCLUDED: readonly ScenarioId[] = ['boomy-room'];

/**
 * Pick a scenario for a blind lesson: one from `pool` that can run on this desk (`available`), not excluded,
 * preferably not `avoid` (the last one). Null when none can run.
 */
export function pickBlindScenario(
  pool: readonly ScenarioId[],
  available: (id: ScenarioId) => boolean,
  rnd: number,
  avoid: ScenarioId | null = null,
): ScenarioId | null {
  const ok = pool.filter((id) => !BLIND_EXCLUDED.includes(id) && available(id));
  const fresh = ok.filter((id) => id !== avoid);
  const from = fresh.length > 0 ? fresh : ok;
  if (from.length === 0) return null;
  return from[Math.min(from.length - 1, Math.floor(clamp(rnd, 0, 0.999999) * from.length))]!;
}
