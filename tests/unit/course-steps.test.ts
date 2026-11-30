import { describe, expect, it } from 'vitest';
import {
  advanceRun,
  blindHint,
  blindRevealText,
  BLIND_EXCLUDED,
  failText,
  fireAtS,
  hintDelayMs,
  MISSED_TEXT,
  pickBlindScenario,
  secondsLeft,
  startRun,
  statusLine,
  stepInfo,
  STEP_HINT_AFTER_MS,
  QUICK_FIX_HOT_LIMIT_S,
  QUICK_FIX_MUTE_LIMIT_S,
  QUICK_FIX_CUE_LIMIT_S,
  RUNTHROUGH_FAULT_LIMIT_S,
  HAND_ON_LIMIT_S,
  type LessonStep,
  type RunAction,
  type RunInput,
  type RunState,
  type RunStep,
  type StepContext,
} from '../../src/course/steps';
import { blindFixStep, lessonTask, stepsLesson, type LessonHistory } from '../../src/course/levels';
import type { MeterHistory } from '../../src/course/monitor';
import { defaultAppState } from '../../src/state/model';
import { applyPreset, WORSHIP_24 } from '../../src/state/presets';
import type { ScenarioId } from '../../src/scenarios/types';

/** Drives the runner tick by tick (100 ms) with a song looping over `duration` seconds. */
class Sim {
  run: RunState;
  t = 0;
  pos = 0;
  playing = true;
  events = 0;
  whenOk = true;
  done = false;
  log: RunAction[] = [];
  constructor(
    readonly steps: RunStep[],
    readonly duration = 20,
  ) {
    this.run = startRun(0, 0);
  }
  input(): RunInput {
    return { nowMs: this.t, playing: this.playing, positionS: this.pos, durationS: this.duration, eventCount: this.events, whenOk: this.whenOk, checkDone: this.done };
  }
  tick(n = 1): RunAction[] {
    const out: RunAction[] = [];
    for (let i = 0; i < n; i++) {
      this.t += 100;
      if (this.playing) this.pos = (this.pos + 0.1) % this.duration;
      const r = advanceRun(this.run, this.steps, this.input());
      this.run = r.run;
      out.push(...r.actions);
    }
    this.log.push(...out);
    return out;
  }
  /** Tick until an action of this type (max n ticks). */
  until(type: RunAction['type'], n = 10_000): RunAction | undefined {
    for (let i = 0; i < n; i++) {
      const a = this.tick().find((x) => x.type === type);
      if (a) return a;
    }
    return undefined;
  }
}

describe('timing constants', () => {
  it('match the approved limits', () => {
    expect([QUICK_FIX_HOT_LIMIT_S, QUICK_FIX_MUTE_LIMIT_S, QUICK_FIX_CUE_LIMIT_S]).toEqual([15, 10, 5]);
    expect(RUNTHROUGH_FAULT_LIMIT_S).toBe(90);
    expect(HAND_ON_LIMIT_S).toBe(240);
    expect(STEP_HINT_AFTER_MS).toBe(8000);
  });
});

describe('step runner', () => {
  it('fires a step without a position at once, passes on its check, then completes', () => {
    const sim = new Sim([{ id: 'a' }, { id: 'b' }]);
    expect(sim.tick()).toEqual([{ type: 'fire', step: 0 }]);
    expect(sim.run.phase).toBe('live');
    sim.done = true;
    expect(sim.tick()).toEqual([{ type: 'pass', step: 0, finish: 'keep' }]);
    expect(sim.run.index).toBe(1);
    expect(sim.run.phase).toBe('armed');
    sim.done = false;
    expect(sim.tick()).toEqual([{ type: 'fire', step: 1 }]);
    sim.done = true;
    expect(sim.tick()).toEqual([
      { type: 'pass', step: 1, finish: 'keep' },
      { type: 'complete' },
    ]);
    expect(sim.run.phase).toBe('complete');
    expect(sim.tick()).toEqual([]);
  });

  it('waits for `when`', () => {
    const sim = new Sim([{ id: 'a' }]);
    sim.whenOk = false;
    expect(sim.tick(20)).toEqual([]);
    sim.whenOk = true;
    expect(sim.tick()).toEqual([{ type: 'fire', step: 0 }]);
  });

  it('fires at a song position only when the song reaches it while playing', () => {
    const sim = new Sim([{ id: 'a', at: 0.25 }], 20); // 5 s
    sim.playing = false;
    expect(sim.tick(100)).toEqual([]);
    sim.playing = true;
    const fire = sim.until('fire');
    expect(fire).toEqual({ type: 'fire', step: 0 });
    expect(sim.pos).toBeGreaterThanOrEqual(5);
    expect(sim.pos).toBeLessThan(5.2);
  });

  it('started past the fire point, waits for the next pass', () => {
    const sim = new Sim([{ id: 'a', at: 0.25 }], 20);
    sim.pos = 10;
    sim.until('fire');
    // fired on the next lap: 10 s to the end, then 5 s in
    expect(sim.t).toBeGreaterThanOrEqual(15_000);
  });

  it('accepts a position as a function of the duration (seconds)', () => {
    expect(fireAtS({ id: 'x', at: (d) => d - 5 }, 60)).toBe(55);
    expect(fireAtS({ id: 'x', at: 0.5 }, 60)).toBe(30);
    expect(fireAtS({ id: 'x', at: 0.5 }, 0)).toBeNull();
    expect(fireAtS({ id: 'x' }, 60)).toBeNull();
  });

  it('counts playing time against the limit; a pause stops the clock', () => {
    const sim = new Sim([{ id: 'a', limitS: 3 }]);
    sim.tick(); // fire
    sim.tick(20); // 2 s
    expect(sim.run.elapsedS).toBeCloseTo(2, 5);
    expect(secondsLeft(sim.run, sim.steps)).toBeCloseTo(1, 5);
    sim.playing = false;
    expect(sim.tick(100)).toEqual([]);
    expect(sim.run.elapsedS).toBeCloseTo(2, 5);
    sim.playing = true;
    expect(sim.until('miss', 15)).toEqual({ type: 'miss', step: 0 });
  });

  it('a wall-clock step counts while stopped too', () => {
    const sim = new Sim([{ id: 'a', limitS: 3, clock: 'wall', onMiss: 'fail' }]);
    sim.playing = false;
    sim.tick();
    expect(sim.until('fail', 40)).toEqual({ type: 'fail', step: 0 });
    expect(sim.run.phase).toBe('failed');
    expect(sim.run.failedId).toBe('a');
  });

  it('a long gap between ticks counts as at most half a second', () => {
    const sim = new Sim([{ id: 'a', limitS: 10 }]);
    sim.tick();
    sim.t += 60_000;
    sim.tick();
    expect(sim.run.elapsedS).toBeLessThanOrEqual(0.6);
  });

  it('a missed event comes back on the next pass of the song, and can then pass', () => {
    const sim = new Sim([{ id: 'hot', at: 0.25, limitS: 3 }, { id: 'next' }], 20);
    sim.until('fire');
    const firstFire = sim.t;
    expect(sim.until('miss')).toEqual({ type: 'miss', step: 0 });
    expect(sim.run.phase).toBe('armed');
    expect(sim.run.index).toBe(0);
    expect(sim.run.missed).toEqual(['hot']);
    expect(sim.run.lastMissId).toBe('hot');
    // Not again on this pass: only once the song comes round to 5 s again.
    expect(sim.until('fire')).toEqual({ type: 'fire', step: 0 });
    expect(sim.t - firstFire).toBeGreaterThanOrEqual(19_000);
    expect(sim.run.lastMissId).toBeNull();
    sim.done = true;
    expect(sim.tick()[0]).toEqual({ type: 'pass', step: 0, finish: 'keep' });
    expect(sim.run.passed).toEqual([{ id: 'hot', tookS: expect.any(Number), misses: 1 }]);
    expect(sim.run.index).toBe(1);
  });

  it('a fail step ends the run', () => {
    const sim = new Sim([{ id: 'a', limitS: 1, onMiss: 'fail' }, { id: 'b' }]);
    sim.until('fail');
    expect(sim.run.phase).toBe('failed');
    expect(sim.tick(50)).toEqual([]);
  });

  it('reports each step finish: keep (default), restore, carry', () => {
    const sim = new Sim([{ id: 'a' }, { id: 'b', finish: 'carry' }, { id: 'c', finish: 'restore' }]);
    sim.done = true;
    sim.tick(6);
    const passes = sim.log.filter((a) => a.type === 'pass');
    expect(passes).toEqual([
      { type: 'pass', step: 0, finish: 'keep' },
      { type: 'pass', step: 1, finish: 'carry' },
      { type: 'pass', step: 2, finish: 'restore' },
    ]);
  });

  it('holds the check for holdS before passing; a lapse starts the hold again', () => {
    const sim = new Sim([{ id: 'talk', holdS: 3 }]);
    sim.tick();
    sim.done = true;
    sim.tick(20);
    sim.done = false;
    sim.tick();
    sim.done = true;
    expect(sim.tick(25).some((a) => a.type === 'pass')).toBe(false);
    expect(sim.until('pass', 10)?.type).toBe('pass');
  });

  it('a check that holds before the step fires does not count', () => {
    const sim = new Sim([{ id: 'a', at: 0.5 }], 20);
    sim.done = true;
    const fire = sim.until('fire');
    expect(fire).toBeDefined();
    expect(sim.run.passed).toEqual([]);
  });

  it('records the event counts at arm and fire', () => {
    const sim = new Sim([{ id: 'a' }, { id: 'b' }]);
    sim.events = 4;
    sim.tick();
    expect(sim.run.firedEvents).toBe(4);
    sim.events = 7;
    sim.done = true;
    sim.tick();
    expect(sim.run.armedEvents).toBe(7);
  });

  it('stepInfo gives n of m, the label and the time left', () => {
    const steps = [
      { id: 'a', label: 'One', limitS: 15 },
      { id: 'b', label: 'Two' },
    ];
    let run = startRun(0);
    expect(stepInfo(run, steps)).toEqual({ n: 1, of: 2, label: 'One', secondsLeft: null, phase: 'armed' });
    run = advanceRun(run, steps, { nowMs: 0, playing: true, positionS: 0, durationS: 10, eventCount: 0, whenOk: true, checkDone: false }).run;
    run = advanceRun(run, steps, { nowMs: 400, playing: true, positionS: 0.4, durationS: 10, eventCount: 0, whenOk: true, checkDone: false }).run;
    expect(stepInfo(run, steps)?.secondsLeft).toBeCloseTo(14.6, 5);
  });
});

describe('status line: cues and the hint delay', () => {
  it('shows a cue at once, a hint only after the delay', () => {
    expect(statusLine({ done: false, cue: 'Mute the band.', hint: 'h' }, { hintAgeMs: 0, delayMs: 8000 })).toBe('Mute the band.');
    expect(statusLine({ done: false, hint: 'h' }, { hintAgeMs: 7999, delayMs: 8000 })).toBe('');
    expect(statusLine({ done: false, hint: 'h' }, { hintAgeMs: 8000, delayMs: 8000 })).toBe('h');
    expect(statusLine({ done: true, cue: 'x' }, { hintAgeMs: 1e9, delayMs: 0 })).toBe('');
  });

  it('uses 8 s inside a live timed step and the normal delay elsewhere', () => {
    expect(hintDelayMs(true, 20_000)).toBe(8000);
    expect(hintDelayMs(false, 20_000)).toBe(20_000);
  });

  it('blind lessons show only the wait lines (cues still show)', () => {
    expect(blindHint('Press Play.')).toBe('Press Play.');
    expect(blindHint('Keep playing a few seconds.')).toBe('Keep playing a few seconds.');
    expect(blindHint('Keep playing through a few loud phrases.')).toBe('Keep playing through a few loud phrases.');
    expect(blindHint('Preparing...')).toBe('Preparing...');
    expect(blindHint('The HM cut is too wide; narrow the Width to 1/2 oct or less.')).toBe('');
    expect(blindHint('Bass needs a cut of at least 3 dB; deepen the Gain.')).toBe('');
    expect(statusLine({ done: false, hint: 'The Comp on VOX 1 is out. Press In.' }, { hintAgeMs: 1e9, delayMs: 0, blind: true })).toBe('');
    expect(statusLine({ done: false, cue: blindRevealText('Edgy loud notes') }, { hintAgeMs: 0, delayMs: 0, blind: true })).toBe(
      'Time is up. It was "Edgy loud notes". Reset lesson for another.',
    );
  });

  it('fail and miss texts', () => {
    expect(failText('Song 1')).toBe('Time ran out on Song 1. Reset lesson to run it again.');
    expect(MISSED_TEXT).toMatch(/next pass/);
  });
});

describe('blind pick', () => {
  const all: ScenarioId[] = ['hot-inputs', 'boomy-room', 'thin-vocal', 'bright-vocal', 'edgy-notes', 'vocal-lost', 'quiet-intro'];

  it('never picks boomy-room', () => {
    expect(BLIND_EXCLUDED).toContain('boomy-room');
    for (let i = 0; i < 100; i++) expect(pickBlindScenario(all, () => true, i / 100)).not.toBe('boomy-room');
    expect(pickBlindScenario(['boomy-room'], () => true, 0.5)).toBeNull();
  });

  it('picks only what can run here, by the random number, avoiding the last pick', () => {
    const vocalOnly = (id: ScenarioId): boolean => id !== 'hot-inputs';
    expect(pickBlindScenario(['hot-inputs', 'thin-vocal'], vocalOnly, 0)).toBe('thin-vocal');
    expect(pickBlindScenario(['thin-vocal', 'edgy-notes'], () => true, 0)).toBe('thin-vocal');
    expect(pickBlindScenario(['thin-vocal', 'edgy-notes'], () => true, 0.99)).toBe('edgy-notes');
    expect(pickBlindScenario(['thin-vocal', 'edgy-notes'], () => true, 0, 'thin-vocal')).toBe('edgy-notes');
    expect(pickBlindScenario(['thin-vocal'], () => true, 0, 'thin-vocal')).toBe('thin-vocal'); // nothing else to pick
    expect(pickBlindScenario(['thin-vocal'], () => false, 0)).toBeNull();
  });
});

describe('lessons with steps', () => {
  const quiet: MeterHistory = {
    maxPeak: () => -Infinity,
    hitPk: () => false,
    span: () => 0,
    framesIn: () => [],
    framesSeconds: () => 0,
    medianGr: () => NaN,
    levelDb: () => -Infinity,
    bandLevelDb: () => -Infinity,
    lastChangeMs: () => -Infinity,
    lastInputChangeMs: () => -Infinity,
    playedSince: () => 0,
  };
  const ctx = (phase: StepContext['phase'], index = 0): StepContext => ({
    index,
    id: '',
    phase,
    sinceArmed: [],
    sinceFired: [],
    firedMs: null,
    elapsedS: 0,
    misses: 0,
    data: undefined,
    runData: {},
  });
  const steps: LessonStep[] = [
    { id: 'a', label: 'A', task: 'Unmute {ch}.', waitHint: 'Watch the meters.', check: () => ({ done: false, hint: 'Find it.' }) },
    { id: 'b', label: 'B', task: 'Sel {ch}.', check: () => ({ done: true }) },
  ];
  const lesson = stepsLesson({
    id: 'test-steps',
    level: 4,
    title: 'Test',
    intro: 'x',
    task: 'Whole lesson.',
    needsSong: false,
    learnCards: [],
    target: () => 15,
    steps,
  });
  const st = defaultAppState();
  applyPreset(st, WORSHIP_24);
  const h = (step?: StepContext): LessonHistory => ({ events: [], target: null, ...(step ? { step } : {}) });

  it('waits, then judges the live step, then is done when the run completes', () => {
    expect(lesson.check(st, quiet, h())).toEqual({ done: false, hint: 'Preparing...' });
    expect(lesson.check(st, quiet, h(ctx('armed')))).toEqual({ done: false, cue: 'Watch the meters.' });
    expect(lesson.check(st, quiet, h(ctx('live')))).toEqual({ done: false, hint: 'Find it.' });
    expect(lesson.check(st, quiet, h(ctx('live', 1)))).toEqual({ done: true });
    expect(lesson.check(st, quiet, h(ctx('complete', 1)))).toEqual({ done: true });
    expect(lesson.check(st, quiet, h(ctx('failed')))).toEqual({ done: false });
  });

  it('shows the current step task with {ch} filled in', () => {
    expect(lessonTask(lesson, st, h())).toBe('Whole lesson.');
    expect(lessonTask(lesson, st, h(ctx('live', 1)))).toBe('Sel VOX 1.');
  });

  it('the blind fix step waits for a ready scenario and fails on time-out, restoring the mix', () => {
    const b = blindFixStep({ task: 'Fix it.' });
    expect(b.limitS).toBe(HAND_ON_LIMIT_S);
    expect(b.onMiss).toBe('fail');
    expect(b.finish).toBe('restore');
    expect(b.when!(st, quiet, h())).toBe(false);
    const sc = { target: 15, phrases: null, startMute: [], startFaderDb: [] };
    expect(b.when!(st, quiet, { ...h(), scenario: sc, scenarioId: 'thin-vocal', scenarioReady: false })).toBe(false);
    expect(b.when!(st, quiet, { ...h(), scenario: sc, scenarioId: 'thin-vocal', scenarioReady: true })).toBe(true);
    // thin-vocal: HPF at 80..150 Hz passes
    const fixed = structuredClone(st);
    fixed.mix.channels[15]!.hpf = { on: true, freq: 100, slope: 24 };
    expect(b.check(fixed, quiet, { ...h(), scenario: sc, scenarioId: 'thin-vocal' }).done).toBe(true);
    expect(b.check(st, quiet, h()).hint).toBe('Preparing...');
  });
});
