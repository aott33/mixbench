// Course content: levels and lessons as data, with pure check functions.
import type { AppState, ChannelState } from '../state/model';
import { faderPosToDb, clamp } from '../audio/dsp/math';
import { anyPafl } from '../state/pafl';
import { mutedThenUnmuted, paflSeen, selectedChannels, visitedLayerAndBack, type LessonEvent } from './events';
import { PK_METER, type MeterHistory } from './monitor';
import type { LearnCardId } from '../learn/cards';
import type { ScenarioId } from '../scenarios/types';
import { checkScenario, scenarioTarget, type ScenarioCheckCtx } from '../scenarios/checks';
import type { Scene } from '../state/scenes';
import type { LibraryEntry } from '../library/model';
import { HAND_ON_LIMIT_S, type LessonStep, type StepContext, type StepInfo } from './steps';
import { quickFixSteps } from './quickfixes';
import { findLeadVocal } from './targets';
// Level 5 lessons live in their own module (it imports this one; its lessons only call hoisted functions here).
import { LEVEL5_LESSONS } from './level5';

export interface LevelDef {
  level: number;
  title: string;
  /** One line shown for a level that has no lessons yet. */
  summary: string;
}

export const LEVELS: readonly LevelDef[] = [
  { level: 1, title: 'Newcomer', summary: 'What the desk does: Sel, layers, faders, mute, PAFL, meters.' },
  { level: 2, title: 'Beginner', summary: 'Gain staging, meters, HPF, gain vs fader.' },
  { level: 3, title: 'Intermediate', summary: 'EQ and compression: boomy lows, harsh vocals, a vocal that gets lost.' },
  { level: 4, title: 'Advanced', summary: 'Vocal clarity, the gate, a ringing room, a problem song, quick fixes.' },
  // Level 5 (src/course/level5.ts)
  { level: 5, title: 'Master', summary: 'A Sunday run-through: layers, libraries, scenes, a timed service, training the next tech.' },
];

/** Read-only view of what lives outside the store: scenes and the user's library entries. */
export interface DeskContext {
  scenes: readonly Scene[];
  currentSceneId: string | null;
  /** User library entries (factory ones are never stored). */
  library: readonly LibraryEntry[];
}

export interface LessonHistory {
  events: readonly LessonEvent[];
  /** Channel the lesson's setup picked (lesson 4), or null. */
  target: number | null;
  /** Level 3: the running scenario's check context; null until it starts. */
  scenario?: ScenarioCheckCtx | null;
  /** The scenario the lesson runs now (its own, the blind pick, or a step's); null when none. */
  scenarioId?: ScenarioId | null;
  /** The engine finished preparing the running scenario (baked faults in place). */
  scenarioReady?: boolean;
  /** Lessons with steps: the run as the check sees it. */
  step?: StepContext;
  /** Scenes and library (N2). */
  desk?: DeskContext;
}

export interface CheckResult {
  done: boolean;
  /** One line that moves the tech on. Shown after a while with no progress. */
  hint?: string;
  /** Shown at once, with no hint delay (a timed event's cue, "Too slow that time..."). */
  cue?: string;
  /** Lessons with steps: where the run is. Filled by the course, not by checks. */
  step?: StepInfo;
}

export interface Lesson {
  id: string;
  level: number;
  title: string;
  /** Two or three short lines, separated by \n. */
  intro: string;
  /** One line. "{ch}" is replaced with the target channel's name. */
  task: string;
  needsSong: boolean;
  /** Learn cards (src/learn/cards.ts) this lesson links to. */
  learnCards: LearnCardId[];
  /** Channel the task is about, for the task text; null when none fits. */
  target?: (state: Readonly<AppState>) => number | null;
  /** The lesson raises one channel's Gain over Pk when it starts (see pickHotChannel). */
  hotChannel?: boolean;
  /** The lesson runs this practice scenario (Level 3); the course starts it on entry and ends it on exit. */
  scenario?: ScenarioId;
  /**
   * Blind lesson: the course picks one scenario from this pool on entry (and a new one on Reset lesson),
   * never boomy-room. Use with `blind`.
   */
  scenarioPool?: readonly ScenarioId[];
  /** Hide the scenario and every check hint except the wait lines ("Press Play.", "Keep playing..."). */
  blind?: boolean;
  /** Timed steps, run in order (src/course/steps.ts). Build the lesson with stepsLesson(). */
  steps?: readonly LessonStep[];
  /** Step setups hold the mix as a run-through: blocked actions say "Finish this part of the run first." */
  runthrough?: boolean;
  check(state: Readonly<AppState>, meters: MeterHistory, history: LessonHistory): CheckResult;
}

// ---- helpers ----------------------------------------------------------------

export const FADER_LO_DB = -10;
export const FADER_HI_DB = 5;
export const MAIN_TOL_DB = 3;
/** Seconds of playing the level checks look back over. */
export const WINDOW_S = 10;
/** Playing time the level checks need before they judge. */
export const MIN_SPAN_S = 3;
/** Gain added to the hot channel in lesson 4 (stems arrive at -12 on the meter; +36 lands at +24). */
export const HOT_GAIN_BOOST_DB = 36;

export function assignedChannels(state: Readonly<AppState>): ChannelState[] {
  return state.mix.channels.filter((c) => c.source !== 'none');
}

export function faderInRange(ch: ChannelState): boolean {
  const db = faderPosToDb(ch.fader);
  return db >= FADER_LO_DB && db <= FADER_HI_DB;
}

const VOCAL_RE = /vox|voc|vocal|sing|lead/i;

/** VOX 1 when it has a source, else the first assigned channel named like a vocal, else the first assigned channel. */
export function leadVocal(state: Readonly<AppState>): number | null {
  const assigned = assignedChannels(state);
  if (assigned.length === 0) return null;
  const vox1 = assigned.find((c) => c.name.trim().toLowerCase() === 'vox 1');
  if (vox1) return vox1.id;
  const vocal = assigned.find((c) => VOCAL_RE.test(c.name));
  return (vocal ?? assigned[0]!).id;
}

/** Pick the channel lesson 4 heats up: a random assigned channel. `rnd` is in [0, 1). */
export function pickHotChannel(state: Readonly<AppState>, rnd: number = Math.random()): number | null {
  const assigned = assignedChannels(state);
  if (assigned.length === 0) return null;
  const i = Math.min(assigned.length - 1, Math.floor(clamp(rnd, 0, 0.999999) * assigned.length));
  return assigned[i]!.id;
}

/** Gain that puts the channel over Pk, from its current gain. */
export function hotGain(gainDb: number): number {
  return clamp(gainDb + HOT_GAIN_BOOST_DB, 0, 60);
}

export function channelName(state: Readonly<AppState>, ch: number | null): string {
  if (ch === null) return 'the channel';
  return state.mix.channels[ch]?.name ?? `Ch ${ch + 1}`;
}

/** Task text with the target channel's name filled in; a lesson with steps shows the current step's task. */
export function lessonTask(lesson: Lesson, state: Readonly<AppState>, history?: LessonHistory): string {
  const target = lesson.hotChannel ? (history?.target ?? null) : (lesson.target?.(state) ?? null);
  const stepTask = lesson.steps && history?.step ? lesson.steps[history.step.index]?.task : undefined;
  return (stepTask ?? lesson.task).split('{ch}').join(channelName(state, target)); // every {ch}, not just the first
}

const NO_SOURCE_HINT = 'Load a song or add test signals.';
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

// ---- Level 1: Newcomer --------------------------------------------------------

const findYourWay: Lesson = {
  id: 'l1-find-your-way',
  level: 1,
  title: 'Find your way around',
  intro: 'Each strip is one input: name, Mute, Sel, PAFL, fader.\nSel (select) puts that channel on the screen.\nLayer keys A to F swap which 24 channels the strips show.',
  task: 'Press Sel on three different channels, then layer key B and back to A.',
  needsSong: false,
  learnCards: ['layers', 'fader'],
  check(_state, _meters, history) {
    const sels = selectedChannels(history.events).length;
    const layers = visitedLayerAndBack(history.events);
    if (sels < 3) return { done: false, hint: `Press Sel on ${plural(3 - sels, 'more channel')}.` };
    if (!layers) return { done: false, hint: 'Press layer key B, then A.' };
    return { done: true };
  },
};

const fadersAndMute: Lesson = {
  id: 'l1-faders-mute',
  level: 1,
  title: 'Faders and mute',
  intro: 'The fader sets how loud a channel is in the mix. 0 is the unity mark.\nMute silences a channel without moving its fader.',
  task: 'Bring six faders up to between -10 and +5, then mute and unmute one channel.',
  needsSong: false,
  learnCards: ['fader', 'mute'],
  check(state, _meters, history) {
    const assigned = assignedChannels(state);
    if (assigned.length === 0) return { done: false, hint: NO_SOURCE_HINT };
    const need = Math.min(6, assigned.length);
    const up = assigned.filter(faderInRange).length;
    if (up < need) return { done: false, hint: `${plural(need - up, 'more fader')} between -10 and +5.` };
    if (!mutedThenUnmuted(history.events)) return { done: false, hint: 'Mute a channel, then unmute it.' };
    return { done: true };
  },
};

const listenToOne: Lesson = {
  id: 'l1-pafl',
  level: 1,
  title: 'Listen to one channel',
  intro: 'PAFL (solo) sends one channel to the headphones.\nThe mix carries on; only you hear the change.\nPFL Clear drops every PAFL key.',
  task: 'Press PAFL on {ch}, listen, then press PFL Clear.',
  needsSong: false,
  learnCards: ['pafl'],
  target: leadVocal,
  check(state, _meters, history) {
    const target = leadVocal(state);
    if (target === null) return { done: false, hint: NO_SOURCE_HINT };
    const name = channelName(state, target);
    if (!paflSeen(history.events, target)) return { done: false, hint: `Press PAFL on ${name}.` };
    if (anyPafl(state)) return { done: false, hint: 'Press PFL Clear (soft key above the strips).' };
    return { done: true };
  },
};

const readTheMeters: Lesson = {
  id: 'l1-meters',
  level: 1,
  title: 'Read the meters',
  intro: 'Strip meters read in console units: 0 is healthy, +12 is hot.\nPk lights when a channel is about to clip.\nOne channel is too hot right now.',
  task: 'Play the song, find the channel hitting Pk and press its Sel.',
  needsSong: false,
  learnCards: ['meters'],
  hotChannel: true,
  check(state, _meters, history) {
    if (history.target === null) return { done: false, hint: NO_SOURCE_HINT };
    if (!state.transport.playing) return { done: false, hint: 'Press Play.' };
    if (state.ui.selected !== history.target) return { done: false, hint: 'Look for a lit Pk lamp. It may be on layer B.' };
    return { done: true };
  },
};

// ---- Level 2: Beginner --------------------------------------------------------

/** A free multitrack from the Cambridge MT library (education use only). Linked, never rehosted. */
export const PRACTICE_SONG_URL = 'https://multitracks.cambridge-mt.com/BillyMorganAndFriends_Nowhere.zip';

const getASong: Lesson = {
  id: 'l2-get-song',
  level: 2,
  title: 'Get a practice song',
  intro: `Practise on a real band recording: [download "Nowhere"](${PRACTICE_SONG_URL}) (33 MB, free for education).\nOpen Songs, press Load song and pick the zip. No need to unzip.\nEach track lands on its channel (Kick, Snare, VOX 1).`,
  task: 'Download the zip, load it with Songs, then press Play.',
  needsSong: true,
  learnCards: ['layers'],
  check(state) {
    const stems = state.mix.channels.filter((c) => c.source === 'stem').length;
    if (stems < 5) return { done: false, hint: 'Open Songs, press Load song and pick the zip.' };
    if (!state.transport.playing) return { done: false, hint: 'Press Play.' };
    return { done: true };
  },
};

const setGain: Lesson = {
  id: 'l2-set-gain',
  level: 2,
  title: 'Set gain',
  intro: 'Gain is the first control in the chain: how much signal comes in.\nAim for peaks between 0 and +12 on the input meter.\nToo low is noisy, too high clips.',
  task: 'Play, select {ch} and set Gain on the Preamp tab so its peaks sit between 0 and +12.',
  needsSong: true,
  learnCards: ['preamp', 'meters'],
  target: leadVocal,
  check(state, meters, _history) {
    const target = leadVocal(state);
    if (target === null) return { done: false, hint: NO_SOURCE_HINT };
    const name = channelName(state, target);
    if (!state.transport.playing) return { done: false, hint: 'Press Play.' };
    if (meters.span(WINDOW_S) < MIN_SPAN_S) return { done: false, hint: 'Keep playing a few seconds.' };
    const peak = meters.maxPeak(target, WINDOW_S);
    if (peak > 12 || meters.hitPk(target, WINDOW_S)) return { done: false, hint: `Lower Gain on ${name}; it is over +12.` };
    if (peak < 0) return { done: false, hint: `Raise Gain on ${name}.` };
    return { done: true };
  },
};

const gainTheBand: Lesson = {
  id: 'l2-gain-band',
  level: 2,
  title: 'Gain the band',
  intro: 'Every channel needs its own gain.\nCheck the peak, set Gain, move to the next one.',
  task: 'Set Gain on four more channels so they peak between -6 and +12, none hitting Pk.',
  needsSong: true,
  learnCards: ['preamp'],
  check(state, meters, _history) {
    const assigned = assignedChannels(state);
    if (assigned.length === 0) return { done: false, hint: NO_SOURCE_HINT };
    if (!state.transport.playing) return { done: false, hint: 'Press Play.' };
    if (meters.span(WINDOW_S) < MIN_SPAN_S) return { done: false, hint: 'Keep playing a few seconds.' };
    const vocal = leadVocal(state);
    const hot = assigned.find((c) => meters.hitPk(c.id, WINDOW_S));
    if (hot) return { done: false, hint: `${hot.name} is hitting Pk; lower its Gain.` };
    const others = assigned.filter((c) => c.id !== vocal);
    const need = Math.min(4, others.length);
    const inRange = others.filter((c) => {
      const p = meters.maxPeak(c.id, WINDOW_S);
      return p >= -6 && p <= 12;
    }).length;
    if (inRange < need) return { done: false, hint: `${plural(need - inRange, 'more channel')} between -6 and +12.` };
    return { done: true };
  },
};

const hpfOnVocals: Lesson = {
  id: 'l2-hpf',
  level: 2,
  title: 'HPF on vocals',
  intro: 'HPF (high-pass filter) cuts everything below its cutoff.\nA vocal has nothing useful under 100 Hz, only rumble and stage bleed.',
  task: 'Select {ch}, open the HPF tab, press In and set the cutoff between 80 and 150 Hz.',
  needsSong: true,
  learnCards: ['hpf'],
  target: leadVocal,
  check(state, _meters, _history) {
    const target = leadVocal(state);
    if (target === null) return { done: false, hint: NO_SOURCE_HINT };
    const ch = state.mix.channels[target]!;
    if (!ch.hpf.on) return { done: false, hint: `Press In on the HPF tab for ${ch.name}.` };
    if (ch.hpf.freq < 80 || ch.hpf.freq > 150) return { done: false, hint: 'Set the HPF cutoff between 80 and 150 Hz.' };
    return { done: true };
  },
};

const gainVsFader: Lesson = {
  id: 'l2-gain-vs-fader',
  level: 2,
  title: 'Gain vs fader',
  intro: 'Gain sets the level into the channel; the fader sets the level into the mix.\nWith gains right, faders sit near 0 and the mix keeps headroom.',
  task: 'With no channel hitting Pk, balance the band with faders between -10 and +5 and Main at 0.',
  needsSong: true,
  learnCards: ['fader', 'mainlr'],
  check(state, meters, _history) {
    const assigned = assignedChannels(state);
    if (assigned.length === 0) return { done: false, hint: NO_SOURCE_HINT };
    if (!state.transport.playing) return { done: false, hint: 'Press Play.' };
    if (meters.span(WINDOW_S) < MIN_SPAN_S) return { done: false, hint: 'Keep playing a few seconds.' };
    const hot = assigned.find((c) => meters.hitPk(c.id, WINDOW_S));
    if (hot) return { done: false, hint: `${hot.name} is hitting Pk; lower its Gain.` };
    const out = assigned.filter((c) => !faderInRange(c)).length;
    if (out > 0) return { done: false, hint: `${plural(out, 'fader')} outside -10 to +5.` };
    const main = faderPosToDb(state.mix.main.fader);
    if (!(Math.abs(main) <= MAIN_TOL_DB)) return { done: false, hint: 'Set the Main fader to 0.' };
    return { done: true };
  },
};

// ---- Lessons with timed steps (src/course/steps.ts) ------------------------------

/** The check of a lesson with steps: the current step's check while it is live. The course runs the steps. */
export function stepsCheck(steps: readonly LessonStep[]): Lesson['check'] {
  return (state, meters, history) => {
    const run = history.step;
    if (!run) return { done: false, hint: 'Preparing...' };
    if (run.phase === 'complete') return { done: true };
    if (run.phase === 'failed') return { done: false };
    const step = steps[run.index];
    if (!step) return { done: false };
    if (run.phase === 'armed') return { done: false, cue: step.waitHint ?? 'Keep playing.' };
    return step.check(state, meters, history);
  };
}

/** A lesson run as timed steps. Its task shows the current step's task. */
export function stepsLesson(l: Omit<Lesson, 'check' | 'steps'> & { steps: readonly LessonStep[] }): Lesson {
  return { ...l, check: stepsCheck(l.steps) };
}

/**
 * The blind fix step (Level 5 "Hand it on"): the clock starts when the picked scenario is ready, the check is
 * the scenario's own, and on a time-out the run fails and the course names the problem. The fix ends the
 * scenario and the user's mix comes back.
 */
export function blindFixStep(opts: { id?: string; label?: string; task: string; limitS?: number }): LessonStep {
  return {
    id: opts.id ?? 'blind-fix',
    label: opts.label ?? 'Blind fix',
    task: opts.task,
    limitS: opts.limitS ?? HAND_ON_LIMIT_S,
    when: (_s, _m, h) => !!h.scenario && !!h.scenarioId && h.scenarioReady !== false,
    waitHint: 'Preparing...',
    onMiss: 'fail',
    finish: 'restore',
    check(state, meters, history) {
      if (!history.scenario || !history.scenarioId) return { done: false, hint: 'Preparing...' };
      return checkScenario(history.scenarioId, state, meters, history.scenario);
    },
  };
}

// ---- Level 3: each lesson runs a practice scenario (src/scenarios/) ------------

/** A lesson that runs one practice scenario; its check is the scenario's. Levels 3 and 4. */
export function scenarioLesson(l: Omit<Lesson, 'needsSong' | 'check' | 'target'> & { scenario: ScenarioId }): Lesson {
  const id = l.scenario;
  return {
    ...l,
    needsSong: true,
    target: (state) => scenarioTarget(id, state),
    check(state, meters, history) {
      if (!history.scenario) return { done: false, hint: 'Preparing...' };
      return checkScenario(id, state, meters, history.scenario);
    },
  };
}

const boomyRoom = scenarioLesson({
  level: 3,
  id: 'l3-boomy-room',
  scenario: 'boomy-room',
  title: 'Boomy room',
  intro:
    'Low mids, around 100 to 250 Hz, build up in a room and make the mix boomy. Room sim ON means this lesson adds a room.\nThe bass has extra low mid too, though its PEQ curve looks flat. PAFL it, open PEQ with RTA on and look for low bands that stand out.\nCut there with LM. The HPF on the other channels keeps their lows out of the build-up.',
  task: 'Cut {ch} by 3 dB or more between 100 and 250 Hz, then put the HPF in on every channel except {ch} and Kick.',
  learnCards: ['peq', 'hpf'],
});

const brightVocal = scenarioLesson({
  level: 3,
  id: 'l3-bright-vocal',
  scenario: 'bright-vocal',
  title: 'Bright vocal',
  intro:
    'Highs give a vocal air and clarity. Too much makes it bright and tiring.\nA Shelf turns down everything above its Freq; a Bell turns down a band around it.\nPAFL the vocal and listen for a hard, glassy top. Cut a little with HM or HF, then press PEQ In off and on to compare.',
  task: 'Tame the brightness on {ch} with a 2 to 4 dB HM or HF cut between 4 and 8 kHz, leaving everything below 2 kHz alone.',
  learnCards: ['peq', 'pafl'],
});

const edgyNotes = scenarioLesson({
  level: 3,
  id: 'l3-edgy-notes',
  scenario: 'edgy-notes',
  title: 'Edgy loud notes',
  intro:
    'Some notes turn harsh and edgy, but only when the vocal gets loud.\nTo find the frequency, boost HM about 8 dB, set Width narrow, and sweep Freq until the edge jumps out. The RTA shows a band that spikes.\nThen turn the boost into a cut. A narrow cut takes out the edge and keeps the rest of the vocal.',
  task: 'Find the edgy frequency on {ch} and cut it at least 2 dB with HM at 1/2 oct or narrower.',
  learnCards: ['peq', 'pafl'],
});

const vocalLost = scenarioLesson({
  level: 3,
  id: 'l3-vocal-lost',
  scenario: 'vocal-lost',
  title: 'Vocal gets lost',
  intro:
    'A compressor turns the vocal down when it goes over Threshold, by the Ratio. GR shows how many dB it takes off.\nLoud phrases come down closer to soft ones, so the vocal can sit higher and stay above the band.\nOn the Comp tab, set Ratio about 3:1 and lower Threshold until GR reads 3 to 8 dB on loud phrases.',
  task: 'Compress {ch} for 3 to 8 dB of GR on loud phrases, then bring it up so it sits above the band.',
  learnCards: ['comp', 'fader'],
});

const quietIntro = scenarioLesson({
  level: 3,
  id: 'l3-quiet-intro',
  scenario: 'quiet-intro',
  title: 'Quiet intro',
  intro:
    'The vocal is clear in full sections but drops under the band in soft ones.\nThe comp brings loud phrases down. Make-up Gain on the Comp tab then lifts the whole vocal, soft phrases too.\nWatch the GR history: it should move on loud phrases and rest near 0 on soft ones.',
  task: 'Even out {ch} with the comp and add make-up Gain so the soft phrases are clear against the band.',
  learnCards: ['comp'],
});

// ---- Level 4: Advanced ------------------------------------------------------------
// Lessons 1 to 4 run a practice scenario each; lesson 5 runs timed steps (src/course/quickfixes.ts).

const clearVocal = scenarioLesson({
  level: 4,
  id: 'l4-clear-vocal',
  scenario: 'muddy-vocal',
  title: 'Clear vocal',
  intro:
    'A clear vocal usually needs three small moves, in this order.\nHPF first, to take out what sits under the voice. Then a cut in the low mids where it sounds boxy or muddy.\nLast, a small lift in the upper mids for presence. Cut more than you boost.',
  task: 'Put the HPF in on {ch} at 80 to 150 Hz, cut the muddy low mids, then add a little presence.',
  learnCards: ['hpf', 'peq'],
});

const snareGate = scenarioLesson({
  level: 4,
  id: 'l4-snare-gate',
  scenario: 'snare-spill',
  title: 'Snare gate',
  intro:
    'A gate closes a channel between hits. Threshold sets how loud a hit must be to open it; Depth sets how far it closes.\nThe kick spills into the snare mic and opens the gate too. Raising Threshold until the kick stops also loses soft snare hits.\nSC HPF filters only what the gate listens to. Raise it and the kick no longer opens the gate; the snare sound is untouched.',
  task: 'Gate {ch} so every snare hit opens it and the kick does not. Use SC HPF.',
  learnCards: ['gate'],
});

const ringingRoom = scenarioLesson({
  level: 4,
  id: 'l4-ringing-room',
  scenario: 'ringing-room',
  title: 'Ringing room',
  intro:
    'A hard, live room can ring on one note: a tone that hangs on after a word ends, the first sign of feedback.\nPAFL each vocal to find the ring, then sweep for the note as in Level 3.\nCut it narrow and deep. A wide cut, or pulling the fader down, takes the vocal away with it.',
  task: 'Find the ringing note on the vocal that carries it and cut it narrow, keeping the vocal level up.',
  learnCards: ['peq', 'pafl'],
});

const problemSong = scenarioLesson({
  level: 4,
  id: 'l4-problem-song',
  scenario: 'problem-song',
  title: 'Problem song',
  intro:
    'Some songs go wrong in several ways at once. Fix the worst first.\n1 Anything hitting Pk (distortion). 2 Words you cannot hear. 3 Tone, such as a muddy low end.\nThe Overview shows a whole bank at a glance: a lit Pk, a meter too high, a channel left out.',
  task: 'Fix this song in priority order: clear every Pk, bring {ch} above the band, then clean up the boomy bass.',
  learnCards: ['overview', 'preamp', 'peq'],
});

const quickFixes = stepsLesson({
  level: 4,
  id: 'l4-quick-fixes',
  title: 'Quick fixes',
  intro:
    'In a service you have seconds, not minutes. Three things go wrong while the song plays.\nKeep the Overview open and your eyes on the meters and mute lamps. Edge tabs point to muted strips off screen.\nWhen a cue appears, act on it at once. A mute group handles the whole band with one key.',
  task: 'Play the song and fix each problem as it happens: a channel hitting Pk, a vocal that drops out, and the cue.',
  needsSong: true,
  learnCards: ['overview', 'mute', 'meters'],
  target: findLeadVocal,
  runthrough: true,
  steps: quickFixSteps(),
});

const LEVEL4: readonly Lesson[] = [clearVocal, snareGate, ringingRoom, problemSong, quickFixes];

export const LESSONS: readonly Lesson[] = [
  findYourWay, fadersAndMute, listenToOne, readTheMeters, getASong, setGain, gainTheBand, hpfOnVocals, gainVsFader, boomyRoom, brightVocal, edgyNotes, vocalLost, quietIntro,
  ...LEVEL4,
  // Level 5: Master
  ...LEVEL5_LESSONS,
];

export function lessonsOf(level: number): Lesson[] {
  return LESSONS.filter((l) => l.level === level);
}

export function lessonById(id: string): Lesson | undefined {
  return LESSONS.find((l) => l.id === id);
}

export function levelDef(level: number): LevelDef | undefined {
  return LEVELS.find((l) => l.level === level);
}

/** True when the lesson can be judged now: it needs no song, or stems are loaded. */
export function hasSong(state: Readonly<AppState>): boolean {
  return state.mix.channels.some((c) => c.source === 'stem');
}

export { PK_METER };
