// Course Level 5 "Master": layers for the service, a vocal chain in the library, service scenes, the Sunday
// run-through (six timed steps) and Hand it on (a blind fix, then the handover pack). Pure checks.
// Imported through levels.ts (which lists these lessons in LESSONS); import levels.ts first.
import { FX_SEND_OFF_DB, type AppState, type MixState } from '../state/model';
import type { MuteGroup } from '../state/mutegroups';
import { effectiveMute, isFxGroupMuted } from '../state/mutegroups';
import { layerName, slotOf } from '../state/layers';
import { clamp, dbfsToConsole, faderPosToDb } from '../audio/dsp/math';
import { peqResponseDb } from '../audio/dsp/peq';
import type { Scene } from '../state/scenes';
import type { LibraryEntry } from '../library/model';
import type { LessonEvent } from './events';
import type { MeterHistory } from './monitor';
import { findBass, findLeadVocal } from './targets';
import { checkScenario, HOT_PEAK_METER, type ScenarioCheckCtx } from '../scenarios/checks';
import { runThroughFault } from '../scenarios/catalog';
import type { ScenarioId, ScenarioState } from '../scenarios/types';
import { HAND_ON_LIMIT_S, RUNTHROUGH_FAULT_LIMIT_S, type LessonStep, type StepEnv } from './steps';
import {
  blindFixStep,
  channelName,
  FADER_HI_DB,
  FADER_LO_DB,
  MIN_SPAN_S,
  stepsLesson,
  WINDOW_S,
  type CheckResult,
  type Lesson,
  type LessonHistory,
} from './levels';

// ---- constants ------------------------------------------------------------------

/** Run-through limits (wall seconds unless noted). Guesses from the review; tune after volunteers try them. */
export const SOUNDCHECK_LIMIT_S = 180;
export const STORE_FIX_LIMIT_S = 30;
export const WALK_IN_LIMIT_S = 30;
export const TALK_LIMIT_S = 20;
export const TALK_HOLD_S = 3;
export const SONG2_RECALL_LIMIT_S = 20;
/** Song 2 plays this long (wall seconds while playing) with no Pk after the recall. */
export const SONG2_PLAY_S = 20;
/** Slack on Song 2 so a recall right at its limit can still finish the hold. */
const SONG2_SLACK_S = 2;
/** Fader may move this far from its value at the start of Song 1 before it counts as pulling the fader. */
export const FADER_SHORTCUT_DB = 6;
/** Average band fader drop that counts as pulling the band down. */
const BAND_DROP_DB = 6;
/** Hints after the onset switch from "listen" to "PAFL" after this many playing seconds. */
export const FAULT_HINT_PAFL_S = 30;
/** How many band stems the soundcheck heats. */
const SOUNDCHECK_HOT = 2;

/** The blind pool for Hand it on. Boomy room stays out (BLIND_EXCLUDED). */
export const HAND_ON_POOL: readonly ScenarioId[] = ['hot-inputs', 'thin-vocal', 'bright-vocal', 'edgy-notes', 'vocal-lost', 'quiet-intro'];

// ---- channel roles ----------------------------------------------------------------

const VOCAL_RE = /vox|voc|vocal|sing|lead/i;
const norm = (s: string): string => s.trim().toLowerCase();

/** Channels playing a stem. */
export function stemIds(state: Readonly<AppState>): number[] {
  return state.mix.channels.filter((c) => c.source === 'stem').map((c) => c.id);
}

/** The talk mic: the channel named MC, else Headst; null when the desk has neither. Checked by fader and mute only. */
export function mcChannel(state: Readonly<AppState>): number | null {
  const chs = state.mix.channels;
  return (chs.find((c) => norm(c.name) === 'mc') ?? chs.find((c) => norm(c.name) === 'headst'))?.id ?? null;
}

/** The backing vocal: VOX 2 with a stem, else another stem channel named like a vocal; null when none. */
export function backingVocal(state: Readonly<AppState>): number | null {
  const lead = findLeadVocal(state);
  const stems = state.mix.channels.filter((c) => c.source === 'stem' && c.id !== lead);
  return (stems.find((c) => norm(c.name) === 'vox 2') ?? stems.find((c) => VOCAL_RE.test(c.name)))?.id ?? null;
}

interface Roles {
  stems: number[];
  vocals: number[];
  band: number[];
  lead: number | null;
  mc: number | null;
}

function roles(state: Readonly<AppState>): Roles {
  const stems = stemIds(state);
  const isVocal = (id: number): boolean => VOCAL_RE.test(state.mix.channels[id]!.name);
  return { stems, vocals: stems.filter(isVocal), band: stems.filter((id) => !isVocal(id)), lead: findLeadVocal(state), mc: mcChannel(state) };
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
const andList = (xs: string[]): string => (xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

// ---- Lesson 1: layers for the service --------------------------------------------------

/** The first of layers C to F that holds `ch`, or null. */
export function serviceLayer(layers: MixState['layers'], ch: number): number | null {
  for (let l = 2; l <= 5; l++) if (slotOf(layers, l, ch) >= 0) return l;
  return null;
}

/** True when Sel was pressed on `ch` after a layer key took the surface to `layer` (and it stayed there). */
export function selOnLayer(events: readonly LessonEvent[], layer: number, ch: number): boolean {
  let cur: number | null = null;
  for (const e of events) {
    if (e.type === 'layer') cur = e.layer;
    else if (e.type === 'sel' && e.ch === ch && cur === layer) return true;
  }
  return false;
}

export function checkServiceLayers(state: Readonly<AppState>, _meters: MeterHistory, history: LessonHistory): CheckResult {
  const vox = findLeadVocal(state);
  if (vox === null) return { done: false, hint: 'Load a song with a lead vocal.' };
  const name = channelName(state, vox);
  const layers = state.mix.layers;
  const L = serviceLayer(layers, vox);
  if (L === null) return { done: false, hint: `Open Setup > Layers, press layer key C and put ${name} on a strip.` };
  const letter = layerName(L);
  const mc = mcChannel(state);
  const missing = stemIds(state).filter((id) => slotOf(layers, L, id) < 0);
  if (missing.length > 0) {
    const onlyVoxMc = layers[L]!.every((s) => s === null || s === vox || s === mc);
    if (onlyVoxMc) return { done: false, hint: `Copy layer on A, Paste layer on ${letter}, then move strips.` };
    return { done: false, hint: `${plural(missing.length, 'channel')} with a song ${missing.length === 1 ? 'is' : 'are'} not on layer ${letter} yet.` };
  }
  if (mc !== null) {
    const sm = slotOf(layers, L, mc);
    if (sm < 0) return { done: false, hint: `Put ${channelName(state, mc)} on layer ${letter}.` };
    // Neighbours: next to each other on some pair of slots, in one bank of 8.
    const voxSlots = layers[L]!.flatMap((s, i) => (s === vox ? [i] : []));
    const mcSlots = layers[L]!.flatMap((s, i) => (s === mc ? [i] : []));
    const side = voxSlots.some((a) => mcSlots.some((b) => Math.abs(a - b) === 1 && Math.floor(a / 8) === Math.floor(b / 8)));
    if (!side) return { done: false, hint: `Move ${name} and ${channelName(state, mc)} onto strips next to each other in one bank of 8.` };
  }
  if (!selOnLayer(history.events, L, vox) || state.ui.layer !== L) return { done: false, hint: `Press layer key ${letter}, then Sel on ${name}.` };
  return { done: true };
}

// ---- Lesson 2: your vocal chain ---------------------------------------------------------

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The latest lib-store event of `kind` (optionally from `ch`) whose entry is still in the user library, with its index. */
function lastStored(history: LessonHistory, kind: LibraryEntry['kind'], ch?: number): { entry: LibraryEntry; at: number } | null {
  const lib = history.desk?.library ?? [];
  const ev = history.events;
  for (let i = ev.length - 1; i >= 0; i--) {
    const e = ev[i]!;
    if (e.type !== 'lib-store' || e.kind !== kind || (ch !== undefined && e.ch !== ch)) continue;
    const entry = lib.find((x) => x.id === e.entryId && x.kind === kind && !x.factory);
    if (entry) return { entry, at: i };
  }
  return null;
}

function indexAfter(events: readonly LessonEvent[], from: number, test: (e: LessonEvent) => boolean): number {
  for (let i = from + 1; i < events.length; i++) if (test(events[i]!)) return i;
  return -1;
}

export function checkVocalChain(state: Readonly<AppState>, meters: MeterHistory, history: LessonHistory): CheckResult {
  const vox = findLeadVocal(state);
  if (vox === null) return { done: false, hint: 'Load a song with a lead vocal.' };
  const name = channelName(state, vox);
  const E = lastStored(history, 'channel', vox);
  if (!E) return { done: false, hint: `Open Preamp or HPF on ${name}, press Library and Store new.` };
  if (E.entry.kind !== 'channel') return { done: false };
  const d = E.entry.data;
  if (!d.hpf.on || d.hpf.freq < 80 || d.hpf.freq > 150 || !d.comp.on) {
    return { done: false, hint: 'Your entry has no HPF at 80 to 150 Hz or no Comp in. Set them, then Overwrite.' };
  }
  const C = lastStored(history, 'comp');
  if (!C) return { done: false, hint: 'On the Comp page press Lib, then Store new.' };
  const ev = history.events;
  const reset = indexAfter(ev, E.at, (e) => e.type === 'reset' && e.ch === vox);
  if (reset < 0) return { done: false, hint: `Press Reset, then Sel on ${name}. This is the desk on a new Sunday.` };
  const recall = indexAfter(ev, reset, (e) => e.type === 'lib-recall' && e.entryId === E.entry.id && e.ch === vox);
  if (recall < 0) return { done: false, hint: `Open Library on ${name} and Recall your entry.` };
  const c = state.mix.channels[vox]!;
  if (!same(c.hpf, d.hpf) || !same(c.peq, d.peq) || !same(c.comp, d.comp) || c.pan !== d.pan) {
    return { done: false, hint: `${name} no longer matches your entry. Recall it again.` };
  }
  if (!state.transport.playing || meters.span(WINDOW_S) <= 0) return { done: false, hint: 'Press Play.' };
  // Judge Gain only on what played since the last Preamp change (the recall and Reset count too).
  const win = Math.min(WINDOW_S, meters.playedSince(meters.lastInputChangeMs(vox)));
  if (win < MIN_SPAN_S || meters.span(win) < MIN_SPAN_S) return { done: false, hint: 'Keep playing a few seconds.' };
  const peak = meters.maxPeak(vox, win);
  if (peak > 12 || meters.hitPk(vox, win)) return { done: false, hint: `Lower Gain on ${name}; it is over +12.` };
  if (peak < 0) return { done: false, hint: `Raise Gain on ${name}. The recall left Preamp alone, so it is back at 0.` };
  const bv = backingVocal(state);
  if (bv !== null && C.entry.kind === 'comp') {
    const cid = C.entry.id;
    const ok = ev.some((e) => e.type === 'lib-recall' && e.kind === 'comp' && e.entryId === cid && e.ch === bv);
    if (!ok || !same(state.mix.channels[bv]!.comp, C.entry.data.comp)) {
      return { done: false, hint: `Sel ${channelName(state, bv)}, open Comp, press Lib and Recall your Comp entry.` };
    }
  }
  return { done: true };
}

// ---- Lesson 3: scenes for the service ------------------------------------------------------

export const WALK_RE = /walk/i;
export const SONG_RE = /song/i;
export const TALK_RE = /talk|mc|speak|sermon/i;

export interface ServiceScenes {
  walk: Scene | null;
  song: Scene | null;
  talk: Scene | null;
}

/** Walk-in, Song and Talk by name, the first match in list order each. */
export function serviceScenes(scenes: readonly Scene[]): ServiceScenes {
  const find = (re: RegExp): Scene | null => scenes.find((s) => re.test(s.name)) ?? null;
  return { walk: find(WALK_RE), song: find(SONG_RE), talk: find(TALK_RE) };
}

/** What the rules read from a mix: the live MixState or a scene's MixFile body. */
export interface MixLike {
  channels: readonly { mute: boolean; fader: number; fxSendDb: number }[];
  muteGroups?: readonly MuteGroup[];
  fx?: { returnMute: boolean };
}

const isMuted = (m: MixLike, id: number): boolean => effectiveMute(m, id, m.channels[id]?.mute ?? false);
const fxMuted = (m: MixLike): boolean => !!m.fx?.returnMute || isFxGroupMuted(m);
const faderOk = (m: MixLike, id: number): boolean => {
  const c = m.channels[id];
  if (!c) return false;
  const db = faderPosToDb(c.fader);
  return db >= FADER_LO_DB && db <= FADER_HI_DB;
};

export type WalkIssue = 'vocal' | 'fx' | 'band' | null;
export type SongIssue = 'muted' | 'fx' | 'send' | 'fader' | null;
export type TalkIssue = 'open' | 'fx' | 'mc' | null;

/** Walk-in: every vocal stem muted, FX muted, at least one band stem open. */
export function walkIssue(m: MixLike, r: Roles): WalkIssue {
  if (r.vocals.some((id) => !isMuted(m, id))) return 'vocal';
  if (!fxMuted(m)) return 'fx';
  if (r.band.length > 0 && r.band.every((id) => isMuted(m, id))) return 'band';
  return null;
}

/** Song: no stem muted, FX open, the lead vocal sends to the reverb and its fader sits at -10 to +5. */
export function songIssue(m: MixLike, r: Roles): SongIssue {
  if (r.stems.some((id) => isMuted(m, id))) return 'muted';
  if (fxMuted(m)) return 'fx';
  if (r.lead !== null) {
    const c = m.channels[r.lead];
    if (!c || !(c.fxSendDb > FX_SEND_OFF_DB)) return 'send';
    if (!faderOk(m, r.lead)) return 'fader';
  }
  return null;
}

/** Talk: every stem muted, FX muted by a mute group, MC open with its fader at -10 to +5. */
export function talkIssue(m: MixLike, r: Roles): TalkIssue {
  if (r.stems.some((id) => !isMuted(m, id))) return 'open';
  if (!isFxGroupMuted(m)) return 'fx';
  if (r.mc !== null && (isMuted(m, r.mc) || !faderOk(m, r.mc))) return 'mc';
  return null;
}

const sceneMix = (s: Scene): MixLike => s.mix.mix;

export function checkServiceScenes(state: Readonly<AppState>, _meters: MeterHistory, history: LessonHistory): CheckResult {
  const scenes = history.desk?.scenes ?? [];
  const sc = serviceScenes(scenes);
  const stored = new Set(history.events.flatMap((e) => (e.type === 'scene-store' ? [e.id] : [])));
  const parts: [keyof ServiceScenes, string][] = [
    ['walk', 'Walk-in'],
    ['song', 'Song'],
    ['talk', 'Talk'],
  ];
  const missing = parts.filter(([k]) => !sc[k]).map(([, n]) => n);
  if (missing.length > 0) return { done: false, hint: `Open the Scenes screen and press Store, then Rename. ${andList(missing)} still to go.` };
  const stale = parts.filter(([k]) => !stored.has(sc[k]!.id)).map(([k]) => sc[k]!.name);
  if (stale.length > 0) return { done: false, hint: `Select ${andList(stale)} and press Overwrite, so the scene holds the mix you set now.` };
  const r = roles(state);
  const lead = channelName(state, r.lead);
  const tail = ' Set it, then Overwrite.';
  const w = walkIssue(sceneMix(sc.walk!), r);
  if (w === 'vocal') return { done: false, hint: `Walk-in has a vocal open.${tail}` };
  if (w === 'fx') return { done: false, hint: `Walk-in has the reverb open; mute FX.${tail}` };
  if (w === 'band') return { done: false, hint: `Walk-in has the band muted too.${tail}` };
  const s = songIssue(sceneMix(sc.song!), r);
  if (s === 'muted' || s === 'fx') return { done: false, hint: `Song has a channel muted.${tail}` };
  if (s === 'send') return { done: false, hint: `Song has no reverb on ${lead}; set its FX Send.${tail}` };
  if (s === 'fader') return { done: false, hint: `Song has ${lead} outside -10 to +5.${tail}` };
  const t = talkIssue(sceneMix(sc.talk!), r);
  if (t === 'open') return { done: false, hint: `Talk still has a song channel open.${tail}` };
  if (t === 'fx') return { done: false, hint: `Mute FX with its mute group key.${tail}` };
  if (t === 'mc') return { done: false, hint: `Talk needs MC up and unmuted.${tail}` };
  const iw = scenes.indexOf(sc.walk!);
  const is = scenes.indexOf(sc.song!);
  const it = scenes.indexOf(sc.talk!);
  if (!(iw < is && is < it)) return { done: false, hint: 'Use Up and Down so the list runs Walk-in, Song, Talk.' };
  // Recalls after the last store of the three, in order (other recalls may come between).
  const ids = [sc.walk!.id, sc.song!.id, sc.talk!.id];
  let from = -1;
  history.events.forEach((e, i) => {
    if (e.type === 'scene-store' && ids.includes(e.id)) from = i;
  });
  let k = 0;
  for (const e of history.events.slice(from + 1)) if (k < 3 && e.type === 'scene-recall' && e.id === ids[k]) k++;
  if (k < 3) return { done: false, hint: 'Recall Walk-in, then press N for each next part.' };
  return { done: true };
}

// ---- Lesson 4: the Sunday run-through ----------------------------------------------------

const recalled = (events: readonly LessonEvent[], scene: Scene | null): boolean =>
  !!scene && events.some((e) => e.type === 'scene-recall' && e.id === scene.id);

const scenesOf = (h: LessonHistory): ServiceScenes => serviceScenes(h.desk?.scenes ?? []);
const haveScenes = (h: LessonHistory): boolean => {
  const s = scenesOf(h);
  return !!(s.walk && s.song && s.talk);
};

/** Soundcheck: the stems it heats, chosen by `rnd`: band stems first, then any. */
export function pickSoundcheckHot(state: Readonly<AppState>, rnd: () => number, n = SOUNDCHECK_HOT): number[] {
  const r = roles(state);
  const pool = [...(r.band.length >= n ? r.band : r.stems)];
  const out: number[] = [];
  while (out.length < n && pool.length > 0) out.push(pool.splice(Math.min(pool.length - 1, Math.floor(clamp(rnd(), 0, 0.999999) * pool.length)), 1)[0]!);
  return out.sort((a, b) => a - b);
}

/** Gain that puts a stem's peak at HOT_PEAK_METER (+18, over Pk), the hot-inputs maths. */
export function hotGainFor(peakAtUnityDbfs: number | null | undefined): number {
  const meter = peakAtUnityDbfs === null || peakAtUnityDbfs === undefined || !Number.isFinite(peakAtUnityDbfs) ? -6 : dbfsToConsole(peakAtUnityDbfs);
  return Math.min(60, Math.max(0, Math.round(HOT_PEAK_METER - meter)));
}

export interface SoundcheckData {
  hot: number[];
}

export interface Song1Data {
  kind: 'vocal' | 'bass';
  target: number;
  /** Song position where the fault starts. */
  fromS: number;
  /** Playing seconds from the step firing to the fault onset. */
  toOnsetS: number;
  /** Target fader (dB) when the step fired. */
  startFaderDb: number;
  startMute: boolean[];
  startFaderDbs: number[];
}

/** Playing seconds from `posS` to `fromS` on a looping song of `durationS`. */
export function secondsToOnset(posS: number, fromS: number, durationS: number): number {
  const p = Number.isFinite(posS) ? clamp(posS, 0, Math.max(0, durationS)) : 0;
  if (p <= fromS) return fromS - p;
  return Math.max(0, durationS - p) + fromS;
}

/** Song 1's scenario: a mid-song edgy vocal or boomy bass, values hidden. Null when the desk has neither. */
export function buildSong1(env: StepEnv, seed: number = Math.floor(env.rnd() * 2 ** 31)): { state: ScenarioState; ctx: ScenarioCheckCtx; data: Song1Data } | null {
  const st = env.state;
  const vox = findLeadVocal(st);
  const bass = findBass(st);
  const duration = st.transport.duration;
  const preset = runThroughFault(seed, duration, { vocal: vox !== null, bass: bass !== null });
  if (!preset) return null;
  const target = preset.needs === 'vocal' ? vox! : bass!;
  const ch = st.mix.channels[target]!;
  const fromS = preset.faults[0]?.fromS ?? 0;
  const startFaderDbs = st.mix.channels.map((c) => faderPosToDb(c.fader));
  const startMute = st.mix.channels.map((c) => c.mute);
  return {
    state: {
      id: preset.needs === 'vocal' ? 'edgy-notes' : 'boomy-room',
      origin: 'course',
      target,
      stemId: ch.stemId,
      faults: preset.faults,
      room: null,
      seed,
    },
    ctx: { target, phrases: null, startMute, startFaderDb: startFaderDbs },
    data: {
      kind: preset.needs,
      target,
      fromS,
      toOnsetS: secondsToOnset(env.positionS ?? NaN, fromS, duration),
      startFaderDb: startFaderDbs[target]!,
      startMute,
      startFaderDbs,
    },
  };
}

/** The PEQ half of the boomy check: response 3 dB down or more somewhere in 100 to 250 Hz. */
function boomyFixed(state: Readonly<AppState>, t: number): CheckResult {
  const c = state.mix.channels[t]!;
  let minDb = Infinity;
  let minF = 0;
  for (let f = 30; f <= 2000; f *= 1.02) {
    const db = peqResponseDb(c.peq, f);
    if (db < minDb) {
      minDb = db;
      minF = f;
    }
  }
  let inRange = Infinity;
  for (let f = 100; f <= 250; f *= 1.02) inRange = Math.min(inRange, peqResponseDb(c.peq, f));
  if (!c.peq.on || minDb > -3) return { done: false, hint: `${c.name} needs a cut of at least 3 dB; deepen the Gain.` };
  if (inRange > -3) return { done: false, hint: minF > 250 ? `The ${c.name} cut is above 250 Hz; move the Freq lower.` : `The ${c.name} cut is below 100 Hz; move the Freq higher.` };
  return { done: true };
}

/** No shortcut: the target open and its fader near where it was, the band up, nothing on Pk. */
function noShortcut(state: Readonly<AppState>, meters: MeterHistory, d: Song1Data): CheckResult {
  const mix = state.mix;
  const c = mix.channels[d.target]!;
  if (effectiveMute(mix, d.target, c.mute)) return { done: false, hint: `${c.name} is muted. Fix the sound with PEQ, not the mute.` };
  if (Math.abs(faderPosToDb(c.fader) - d.startFaderDb) > FADER_SHORTCUT_DB) {
    return { done: false, hint: `The ${c.name} fader moved more than ${FADER_SHORTCUT_DB} dB. Put it back and fix the sound with PEQ.` };
  }
  let drop = 0;
  let n = 0;
  for (const ch of mix.channels) {
    if (ch.id === d.target || ch.source === 'none') continue;
    if (effectiveMute(mix, ch.id, ch.mute) && !d.startMute[ch.id]) return { done: false, hint: 'Keep the band up. A channel is muted.' };
    const was = d.startFaderDbs[ch.id] ?? 0;
    if (!Number.isFinite(was)) continue;
    drop += was - Math.max(faderPosToDb(ch.fader), -60);
    n++;
  }
  if (n > 0 && drop / n > BAND_DROP_DB) return { done: false, hint: 'Keep the band up. Fix the sound, not the level.' };
  const hot = mix.channels.find((ch) => ch.source !== 'none' && meters.hitPk(ch.id, WINDOW_S));
  if (hot) return { done: false, hint: `${hot.name} is hitting Pk; lower its Gain.` };
  return { done: true };
}

export function checkSong1(state: Readonly<AppState>, meters: MeterHistory, history: LessonHistory): CheckResult {
  const step = history.step;
  const d = step?.data as Song1Data | undefined;
  if (!step) return { done: false, hint: 'Recall Song.' };
  if (!d) return { done: true }; // no lead vocal or bass on this desk: nothing to break, the song just plays
  if (!state.transport.playing) return { done: false, hint: 'Press Play.' };
  if (history.scenarioReady === false) return { done: false, hint: 'Preparing...' };
  const sinceOnset = step.elapsedS - d.toOnsetS;
  if (sinceOnset < 0) return { done: false, hint: 'Keep playing. Listen to the mix as a whole.' };
  // A change to the target after the onset: a cut made before the fault (or carried in) does not count.
  const last = meters.lastChangeMs(d.target);
  const changedAt = step.elapsedS - meters.playedSince(last);
  const changedAfter = step.firedMs !== null && last >= step.firedMs && changedAt >= d.toOnsetS - 0.5;
  if (!changedAfter) {
    return {
      done: false,
      hint: sinceOnset < FAULT_HINT_PAFL_S ? 'Something changed partway through the song. What stands out now?' : 'PAFL the lead vocal, then the bass. Open PEQ with RTA on.',
    };
  }
  const fixed = d.kind === 'vocal' ? (history.scenario ? checkScenario('edgy-notes', state, meters, history.scenario) : { done: false }) : boomyFixed(state, d.target);
  if (!fixed.done) return fixed;
  return noShortcut(state, meters, d);
}

const sinceFired = (h: LessonHistory): readonly LessonEvent[] => h.step?.sinceFired ?? [];

export const RUNTHROUGH_STEPS: readonly LessonStep[] = [
  {
    id: 'soundcheck',
    label: 'Soundcheck',
    task: 'Recall Song, press Play and set every channel so peaks sit between -6 and +12 with no Pk.',
    clock: 'wall',
    limitS: SOUNDCHECK_LIMIT_S,
    onMiss: 'fail',
    waitHint: 'Recall Song on the Scenes screen.',
    when: (_s, _m, h) => haveScenes(h) && recalled(h.step?.sinceArmed ?? [], scenesOf(h).song),
    enter(env) {
      const hot = pickSoundcheckHot(env.state, env.rnd);
      const gains = hot.map((id) => hotGainFor(env.engine.inputPeakAtUnityDb?.(env.state.mix.channels[id]!.stemId ?? '') ?? null));
      const data: SoundcheckData = { hot };
      return {
        mix: (mix) => hot.forEach((id, i) => (mix.channels[id]!.preamp.gainDb = gains[i]!)),
        data,
      };
    },
    check(state, meters) {
      if (!state.transport.playing) return { done: false, hint: 'Press Play.' };
      const res = checkScenario('hot-inputs', state, meters, { target: null, phrases: null, startMute: [], startFaderDb: [] });
      if (res.done) return res;
      return { done: false, hint: (res.hint ?? '').replace('; you went too far, raise its Gain.', '; raise its Gain.') };
    },
  },
  {
    id: 'store',
    label: 'Store the fix',
    task: 'Store over Song so the new gains are in the scene (Ctrl+S or Overwrite).',
    clock: 'wall',
    limitS: STORE_FIX_LIMIT_S,
    onMiss: 'fail',
    check(_s, _m, h) {
      const song = scenesOf(h).song;
      const ok = !!song && sinceFired(h).some((e) => e.type === 'scene-store' && e.id === song.id);
      return ok ? { done: true } : { done: false, hint: 'Press Ctrl+S, or select Song and press Overwrite.' };
    },
  },
  {
    id: 'walk-in',
    label: 'Walk-in',
    task: 'Doors are open: recall Walk-in with the song playing.',
    clock: 'wall',
    limitS: WALK_IN_LIMIT_S,
    onMiss: 'fail',
    check(state, _m, h) {
      if (!recalled(sinceFired(h), scenesOf(h).walk)) return { done: false, hint: 'Recall Walk-in.' };
      if (!state.transport.playing) return { done: false, hint: 'Press Play.' };
      const w = walkIssue(state.mix, roles(state));
      if (w === 'vocal') return { done: false, hint: 'A vocal is still open.' };
      if (w === 'fx') return { done: false, hint: 'The reverb is still open; mute FX.' };
      if (w === 'band') return { done: false, hint: 'The band is muted too; open it.' };
      return { done: true };
    },
  },
  {
    id: 'song-1',
    label: 'Song 1',
    task: 'Song 1: something changes partway through the song. Find it and fix it before the end of the next lap.',
    limitS: RUNTHROUGH_FAULT_LIMIT_S, // from the onset: enter sets the playing seconds to the onset plus this
    onMiss: 'fail',
    finish: 'keep',
    waitHint: 'Recall Song.',
    when: (_s, _m, h) => recalled(h.step?.sinceArmed ?? [], scenesOf(h).song),
    enter(env) {
      const built = buildSong1(env);
      if (!built) return null;
      return { scenario: { state: built.state, ctx: built.ctx }, data: built.data, limitS: built.data.toOnsetS + RUNTHROUGH_FAULT_LIMIT_S };
    },
    check: checkSong1,
  },
  {
    id: 'talk',
    label: 'Talk',
    task: 'The talk is next: open MC, close the band and vocals, and mute the reverb with its mute group.',
    clock: 'wall',
    limitS: TALK_LIMIT_S + TALK_HOLD_S,
    holdS: TALK_HOLD_S,
    onMiss: 'fail',
    check(state) {
      const t = talkIssue(state.mix, roles(state));
      if (t === 'open') return { done: false, hint: 'Recall Talk, or use the mute group keys.' };
      if (t === 'fx') return { done: false, hint: 'The reverb is still open; press the FX mute group key.' };
      if (t === 'mc') return { done: false, hint: 'MC is muted or down.' };
      return { done: true };
    },
  },
  {
    id: 'song-2',
    label: 'Song 2',
    task: 'Song 2: recall Song and let it play.',
    clock: 'wall',
    limitS: SONG2_RECALL_LIMIT_S + SONG2_PLAY_S + SONG2_SLACK_S,
    holdS: SONG2_PLAY_S,
    onMiss: 'fail',
    check(state, meters, h) {
      if (!recalled(sinceFired(h), scenesOf(h).song)) return { done: false, hint: 'Recall Song.' };
      if (!state.transport.playing) return { done: false, hint: 'Press Play.' };
      const s = songIssue(state.mix, roles(state));
      if (s === 'muted' || s === 'fx') return { done: false, hint: 'A channel is still muted from the talk.' };
      const hot = state.mix.channels.find((c) => c.source !== 'none' && meters.hitPk(c.id, WINDOW_S));
      if (hot) return { done: false, hint: `${hot.name} is hitting Pk.` };
      return { done: true };
    },
  },
];

const runthroughBase = stepsLesson({
  id: 'l5-sunday-run',
  level: 5,
  title: 'Sunday run-through',
  intro:
    'A whole service in order, against the clock: soundcheck, walk-in, a song, the talk, a second song.\nOne thing in the first song changes partway through. Find it by ear and fix it while the song plays.\nEach part has a time limit. If one runs out, Reset lesson starts the run again.',
  task: 'Run the service in order: each step shows its own task and time.',
  needsSong: true,
  learnCards: ['meters', 'mute', 'fx', 'pafl', 'scenes'],
  target: findLeadVocal,
  runthrough: true,
  steps: RUNTHROUGH_STEPS,
});

/** The run-through needs the three scenes from lesson 3 before it starts. */
export const PRECONDITION_CUE = 'Store Walk-in, Song and Talk first (lesson 3).';

const sundayRun: Lesson = {
  ...runthroughBase,
  check(state, meters, history) {
    const run = history.step;
    if (run && run.index === 0 && run.phase === 'armed' && !haveScenes(history)) return { done: false, cue: PRECONDITION_CUE };
    return runthroughBase.check(state, meters, history);
  },
};

// ---- Lesson 5: hand it on -------------------------------------------------------------------

/** The handover pack: scenes (with Walk-in, Song and Talk), a library with a user Channel entry, progress. */
export function checkHandover(_state: Readonly<AppState>, _meters: MeterHistory, history: LessonHistory): CheckResult {
  const ev = history.events;
  const lib = history.desk?.library ?? [];
  const sceneOk = ev.some((e) => e.type === 'scene-export' && [WALK_RE, SONG_RE, TALK_RE].every((re) => e.names.some((n) => re.test(n))));
  if (!sceneOk) return { done: false, cue: 'On the Scenes screen press Export all.' };
  const libOk = ev.some((e) => e.type === 'lib-export' && e.entryIds.some((id) => lib.some((x) => x.id === id && x.kind === 'channel' && !x.factory)));
  if (!libOk) return { done: false, cue: 'Open Library and press Export.' };
  if (!ev.some((e) => e.type === 'progress-export')) return { done: false, cue: 'Press Export progress at the bottom of this panel.' };
  return { done: true };
}

export const HAND_ON_STEPS: readonly LessonStep[] = [
  blindFixStep({ task: 'Find and fix what is wrong in this mix within 4 minutes.', limitS: HAND_ON_LIMIT_S }),
  {
    id: 'handover',
    label: 'Handover pack',
    task: 'Export your scenes, your library and your progress for the next tech.',
    check: checkHandover,
  },
];

// ---- the lessons ------------------------------------------------------------------------------

const serviceLayers: Lesson = {
  id: 'l5-service-layers',
  level: 5,
  title: 'Layers for the service',
  intro:
    'On Sunday the hand should not hunt across layers for the vocal or the talk mic.\nSetup > Layers sets which channel each strip shows. A channel can sit on more than one layer.\nBuild one layer that holds the whole service, with the lead vocal and MC side by side.',
  task: 'On layer C, D, E or F, put every channel with a song on it plus MC, with {ch} and MC next to each other, then Sel {ch} from that layer.',
  needsSong: true,
  learnCards: ['setup-layers', 'layers', 'overview'],
  target: findLeadVocal,
  check: checkServiceLayers,
};

const vocalChain: Lesson = {
  id: 'l5-vocal-chain',
  level: 5,
  title: 'Your vocal chain',
  intro:
    'Set a vocal chain once and keep it. The Channel library stores HPF, Gate, PEQ, Comp and pan.\nPreamp is a Recall also item and off by default: every voice and mic needs its own Gain.\nA Comp entry is a block library: it changes only the Comp of the channel you recall it to.',
  task: 'Store {ch} in the Channel library and its Comp in the Comp library, Reset {ch}, recall your entry, set Gain, then recall your Comp on VOX 2.',
  needsSong: true,
  learnCards: ['library', 'peq', 'comp', 'preamp'],
  target: findLeadVocal,
  check: checkVocalChain,
};

const serviceScenesLesson: Lesson = {
  id: 'l5-service-scenes',
  level: 5,
  title: 'Scenes for the service',
  intro:
    'A scene stores the whole desk: faders, mutes, mute groups, processing, FX and layers.\nStore one scene for each part of the service, then step through them with Recall or N.\nWalk-in: band only, no reverb. Song: everything up with reverb on the vocal. Talk: only the MC open.',
  task: 'Store scenes named Walk-in, Song and Talk in that order, then recall them one after another.',
  needsSong: true,
  learnCards: ['scenes', 'mute', 'fx'],
  target: findLeadVocal,
  check: checkServiceScenes,
};

const handOn = stepsLesson({
  id: 'l5-hand-on',
  level: 5,
  title: 'Hand it on',
  intro:
    'Before you train someone, fix a mix with no label: no title, no hints, a time limit.\nThen pack what you built for the next tech: the scenes, your vocal chain and your progress.\nThey import the files and start where you are.',
  task: 'Find and fix what is wrong in this mix within 4 minutes, then export your scenes, library and progress.',
  needsSong: true,
  learnCards: ['pafl', 'peq', 'comp', 'library'],
  blind: true,
  scenarioPool: HAND_ON_POOL,
  steps: HAND_ON_STEPS,
});

/** Level 5 in order: layers, vocal chain, scenes, run-through, hand it on. */
export const LEVEL5_LESSONS: readonly Lesson[] = [serviceLayers, vocalChain, serviceScenesLesson, sundayRun, handOn];
