// Course content: levels and lessons as data, with pure check functions over the
// store state, the rolling meter history and the lesson's events.
import type { AppState, ChannelState } from '../state/model';
import { faderPosToDb, clamp } from '../audio/dsp/math';
import { paflChannels } from '../state/pafl';
import { mutedThenUnmuted, paflSeen, selectedChannels, visitedLayerAndBack, type LessonEvent } from './events';
import { PK_METER, type MeterHistory } from './monitor';
import type { LearnCardId } from '../learn/cards';

export interface LevelDef {
  level: number;
  title: string;
  /** One line shown for a level that has no lessons yet. */
  summary: string;
}

export const LEVELS: readonly LevelDef[] = [
  { level: 1, title: 'Newcomer', summary: 'What the desk does: Sel, layers, faders, mute, PAFL, meters.' },
  { level: 2, title: 'Beginner', summary: 'Gain staging, meters, HPF, gain vs fader.' },
  { level: 3, title: 'Intermediate', summary: 'Later: EQ, compression, gate, a balanced mix.' },
  { level: 4, title: 'Advanced', summary: 'Later: problem songs, room issues, vocal clarity, quick fixes.' },
  { level: 5, title: 'Master', summary: 'Later: a full Sunday run-through, scenes, libraries, training others.' },
];

export interface LessonHistory {
  events: readonly LessonEvent[];
  /** Channel the lesson's setup picked (lesson 4), or null. */
  target: number | null;
}

export interface CheckResult {
  done: boolean;
  /** One line that moves the tech on. Shown after a while with no progress. */
  hint?: string;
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

/** Task text with the target channel's name filled in. */
export function lessonTask(lesson: Lesson, state: Readonly<AppState>, history?: LessonHistory): string {
  const target = lesson.hotChannel ? (history?.target ?? null) : (lesson.target?.(state) ?? null);
  return lesson.task.replace('{ch}', channelName(state, target));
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
  intro: 'PAFL (solo in headphones) sends one channel to the headphones.\nThe mix carries on; only you hear the change.\nPFL Clear drops every PAFL key.',
  task: 'Press PAFL on {ch}, listen, then press PFL Clear.',
  needsSong: false,
  learnCards: ['pafl'],
  target: leadVocal,
  check(state, _meters, history) {
    const target = leadVocal(state);
    if (target === null) return { done: false, hint: NO_SOURCE_HINT };
    const name = channelName(state, target);
    if (!paflSeen(history.events, target)) return { done: false, hint: `Press PAFL on ${name}.` };
    if (paflChannels(state).length > 0) return { done: false, hint: 'Press PFL Clear (soft key above the strips).' };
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
  intro: `Practise on a real band recording: [download "Nowhere"](${PRACTICE_SONG_URL}) (33 MB, free for education).\nOpen Songs, press Load song and pick the zip. No need to unzip.\nEach track lands on its channel: Kick, Snare, Bass, VOX 1.`,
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

export const LESSONS: readonly Lesson[] = [findYourWay, fadersAndMute, listenToOne, readTheMeters, getASong, setGain, gainTheBand, hpfOnVocals, gainVsFader];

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
