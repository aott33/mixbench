// Practice scenarios: building a run (target, faults, visible setup) and the pure pass checks.
import type { AppState, ChannelState, MixState } from '../state/model';
import { dbToFaderPos, dbfsToConsole, faderPosToDb, qToOctaves } from '../audio/dsp/math';
import { peqResponseDb } from '../audio/dsp/peq';
import type { MeterHistory } from '../course/monitor';
import { findBass, findKick, findLeadVocal, findSnare } from '../course/targets';
import { FADER_LO_DB, FADER_HI_DB, MIN_SPAN_S, WINDOW_S, assignedChannels, channelName, faderInRange } from '../course/levels';
import { scenarioExtraFaults, scenarioFaults, scenarioRoom, scenarioText, type FaultStems } from './catalog';
import type { FaultSpec, GateSimResult, PhraseMap, ScenarioId, ScenarioState, StemFaults } from './types';
import type { GateSimSettings } from '../audio/scenario/gatesim';
import { bankOf } from '../state/layers';

export interface CheckResult {
  done: boolean;
  hint?: string;
}

/** What a check needs besides state and meters. Fixed when the scenario starts. */
export interface ScenarioCheckCtx {
  target: number | null;
  phrases: PhraseMap | null;
  /** Mute and fader (dB) of every channel at start, for the "keep the band up" guard. */
  startMute: boolean[];
  startFaderDb: number[];
  // ---- Level 4 ----
  /** The target's hidden faults (checks judge a cut against them; never shown). */
  faults?: readonly FaultSpec[];
  /** Snare spill: the engine's gate simulation over the spilled stem (null until it is ready). */
  gateSim?: (settings: GateSimSettings) => GateSimResult | null;
  /** Problem song: the channel set over Pk at start, and the bass with the boomy fault. */
  hot?: number | null;
  bass?: number | null;
}

/** Input meter level hot-inputs puts each stem's peak at: over Pk (+15). */
export const HOT_PEAK_METER = 18;
/** Fader level hot-inputs pulls every channel down to. */
export const HOT_FADER_DB = -28;
/** Seconds of loud (or soft) phrase frames a dynamics check needs after the last change. */
export const MIN_PHRASE_S = 3;
/** Vocal lost: VOX 1 at most this far under the loudest other channel on loud phrases. */
export const VOCAL_UNDER_LOUDEST_DB = 3;
/** Quiet intro: soft phrases at most this far under the band. */
export const SOFT_UNDER_BAND_DB = 6;
/** The band may come down this much on average before "keep the band up" fails. */
export const BAND_DROP_DB = 6;
/** Bright vocal: a band counts as a cut below 2 kHz from this much down. */
const CUT_EPS_DB = 0.5;

export type BuildResult =
  | { ok: true; state: ScenarioState; setup?: (mix: MixState) => void; ctx: ScenarioCheckCtx }
  | { ok: false; reason: string };

export interface EngineInfo {
  /** dBFS at the input meter with Preamp Gain at 0 dB. */
  inputPeakAtUnityDb?(stemId: string): number | null;
  /** Snare spill: run the spilled target through these channel settings (EngineApi.scenarioGateSim). */
  scenarioGateSim?(settings: GateSimSettings): GateSimResult | null;
}

/** Target channel for a scenario on this desk, or null. */
export function scenarioTarget(id: ScenarioId, state: Readonly<AppState>): number | null {
  const needs = scenarioText(id).needs;
  if (needs === 'bass') return findBass(state);
  if (needs === 'vocal' || needs === 'vocal-bass') return findLeadVocal(state);
  if (needs === 'snare') return findSnare(state);
  return null;
}

/** Why a scenario cannot start on this desk, or null. */
export function unavailableReason(id: ScenarioId, state: Readonly<AppState>): string | null {
  const stems = state.mix.channels.filter((c) => c.source === 'stem');
  if (stems.length === 0) return 'Load a song first.';
  const needs = scenarioText(id).needs;
  if (needs === 'bass' && findBass(state) === null) return 'Needs a bass channel.';
  if ((needs === 'vocal' || needs === 'vocal-bass') && findLeadVocal(state) === null) return 'Needs a lead vocal channel.';
  if (needs === 'vocal-bass' && findBass(state) === null) return 'Needs a bass channel.';
  if (needs === 'snare' && (findSnare(state) === null || findKick(state) === null)) return 'Needs Kick and Snare channels.';
  return null;
}

export function buildScenario(
  id: ScenarioId,
  state: Readonly<AppState>,
  engine: EngineInfo,
  origin: ScenarioState['origin'],
  seed: number = Math.floor(Math.random() * 2 ** 31),
): BuildResult {
  const reason = unavailableReason(id, state);
  if (reason) return { ok: false, reason };
  const target = scenarioTarget(id, state);
  const ch = target === null ? null : state.mix.channels[target];
  const kick = findKick(state);
  const stems: FaultStems = { kickStemId: kick === null ? null : (state.mix.channels[kick]?.stemId ?? null) };
  const scenario: ScenarioState = {
    id,
    origin,
    target,
    stemId: ch?.stemId ?? null,
    faults: scenarioFaults(id, seed, stems),
    room: scenarioRoom(id),
    seed,
  };
  const extra = resolveExtraFaults(id, state, seed);
  if (extra.length > 0) scenario.extraFaults = extra;
  const ctx: ScenarioCheckCtx = {
    target,
    phrases: null,
    startMute: state.mix.channels.map((c) => c.mute),
    startFaderDb: state.mix.channels.map((c) => faderPosToDb(c.fader)),
  };
  if (scenario.faults.length > 0) ctx.faults = scenario.faults;
  let setup: ((mix: MixState) => void) | undefined;
  if (id === 'hot-inputs') {
    const peaks = state.mix.channels.map((c) => (c.source === 'stem' && c.stemId ? (engine.inputPeakAtUnityDb?.(c.stemId) ?? null) : null));
    setup = (mix) => {
      mix.channels.forEach((c, i) => {
        if (c.source !== 'stem') return;
        const peak = peaks[i];
        // Unknown peak: stems arrive with the loudest at -6, so +24 still lands over Pk.
        const meter = peak === null || peak === undefined || !Number.isFinite(peak) ? -6 : dbfsToConsole(peak);
        c.preamp.gainDb = Math.min(60, Math.max(0, Math.round(HOT_PEAK_METER - meter)));
        c.fader = dbToFaderPos(HOT_FADER_DB);
      });
    };
  } else if (id === 'thin-vocal' && target !== null) {
    setup = (mix) => {
      const c = mix.channels[target]!;
      c.hpf.on = true;
      c.hpf.freq = 250;
      c.hpf.slope = 24;
    };
  } else {
    setup = level4Setup(id, state, engine, ctx, seed);
  }
  return setup ? { ok: true, state: scenario, setup, ctx } : { ok: true, state: scenario, ctx };
}

// ---- checks -----------------------------------------------------------------

const KICK_RE = /kick|kik|\bbd\b/i;
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

function needPlaying(meters: MeterHistory): CheckResult | null {
  if (meters.span(WINDOW_S) <= 0) return { done: false, hint: 'Press Play.' };
  if (meters.span(WINDOW_S) < MIN_SPAN_S) return { done: false, hint: 'Keep playing a few seconds.' };
  return null;
}

/** "Keep the band up": no band channel newly muted, and the band faders not pulled down on average. */
function bandKeptUp(state: Readonly<AppState>, target: number, ctx: ScenarioCheckCtx): boolean {
  let drop = 0;
  let n = 0;
  for (const c of assignedChannels(state)) {
    if (c.id === target) continue;
    if (c.mute && !ctx.startMute[c.id]) return false;
    const was = ctx.startFaderDb[c.id] ?? 0;
    if (!Number.isFinite(was)) continue;
    drop += was - Math.max(faderPosToDb(c.fader), -60);
    n++;
  }
  return n === 0 || drop / n <= BAND_DROP_DB;
}

function loudestOtherDb(state: Readonly<AppState>, target: number, meters: MeterHistory, frames: readonly number[]): number {
  let best = -Infinity;
  for (const c of assignedChannels(state)) {
    if (c.id === target || c.mute) continue;
    best = Math.max(best, meters.levelDb(c.id, frames));
  }
  return best;
}

function checkHot(state: Readonly<AppState>, meters: MeterHistory): CheckResult {
  const wait = needPlaying(meters);
  if (wait) return wait;
  const chans = assignedChannels(state).filter((c) => c.source === 'stem');
  for (const c of chans) {
    if (meters.hitPk(c.id, WINDOW_S)) return { done: false, hint: `${c.name} is hitting Pk; lower its Gain.` };
  }
  for (const c of chans) {
    if (meters.maxPeak(c.id, WINDOW_S) > 12) return { done: false, hint: `${c.name} peaks over +12; lower its Gain a little more.` };
  }
  for (const c of chans) {
    if (meters.maxPeak(c.id, WINDOW_S) < -6) return { done: false, hint: `${c.name} peaks below -6; you went too far, raise its Gain.` };
  }
  const out = chans.filter((c) => !faderInRange(c)).length;
  if (out > 0) return { done: false, hint: `${plural(out, 'fader')} outside ${FADER_LO_DB} to +${FADER_HI_DB}. Balance with faders near 0.` };
  return { done: true };
}

function checkBoomy(state: Readonly<AppState>, ctx: ScenarioCheckCtx): CheckResult {
  const t = ctx.target;
  if (t === null) return { done: false };
  const cut = bassCut(state.mix.channels[t]!);
  if (cut) return cut;
  const missing = assignedChannels(state).filter((c) => c.id !== t && !KICK_RE.test(c.name) && !c.hpf.on).length;
  if (missing > 0) return { done: false, hint: `${plural(missing, 'channel')} still have the HPF out. Press In on the HPF tab.` };
  return { done: true };
}

/** The bass part of Boomy room (also Problem song): a cut of 3 dB or more somewhere in 100 to 250 Hz. Null when it holds. */
function bassCut(bass: ChannelState): CheckResult | null {
  let minDb = Infinity;
  let minF = 0;
  for (let f = 30; f <= 2000; f *= 1.02) {
    const db = peqResponseDb(bass.peq, f);
    if (db < minDb) {
      minDb = db;
      minF = f;
    }
  }
  const inRange = (() => {
    let m = Infinity;
    for (let f = 100; f <= 250; f *= 1.02) m = Math.min(m, peqResponseDb(bass.peq, f));
    return m;
  })();
  if (!bass.peq.on || minDb > -3) return { done: false, hint: `${bass.name} needs a cut of at least 3 dB; deepen the Gain.` };
  if (inRange > -3) {
    return { done: false, hint: minF > 250 ? `The ${bass.name} cut is above 250 Hz; move the Freq lower.` : `The ${bass.name} cut is below 100 Hz; move the Freq higher.` };
  }
  return null;
}

function checkThin(state: Readonly<AppState>, ctx: ScenarioCheckCtx): CheckResult {
  if (ctx.target === null) return { done: false };
  const c = state.mix.channels[ctx.target]!;
  if (!c.hpf.on) return { done: false, hint: `The HPF on ${c.name} is out. Press In and set the Freq.` };
  if (c.hpf.freq > 150) return { done: false, hint: 'The HPF cutoff is above 150 Hz; move the Freq lower.' };
  if (c.hpf.freq < 80) return { done: false, hint: 'The HPF cutoff is below 80 Hz; rumble gets in, move it up a little.' };
  return { done: true };
}

function checkEdgy(state: Readonly<AppState>, ctx: ScenarioCheckCtx): CheckResult {
  if (ctx.target === null) return { done: false };
  const c = state.mix.channels[ctx.target]!;
  const hm = c.peq.bands[2];
  if (!c.peq.on) return { done: false, hint: `Press In on the PEQ tab for ${c.name}.` };
  if (hm.gainDb > 0) return { done: false, hint: 'HM is boosting. Turn its Gain below 0 for a cut.' };
  if (hm.gainDb > -2) return { done: false, hint: 'The HM cut is under 2 dB; deepen the Gain.' };
  if (hm.freq < 2500 || hm.freq > 4000) return { done: false, hint: 'The HM cut is outside 2.5 to 4 kHz; sweep the Freq to find the edge.' };
  if (qToOctaves(hm.q) > 0.5 + 1e-3) return { done: false, hint: 'The HM cut is too wide; narrow the Width to 1/2 oct or less.' };
  return { done: true };
}

function isCut(b: ChannelState['peq']['bands'][number]): boolean {
  return b.type !== 'hpf' && b.type !== 'lpf';
}

function checkBright(state: Readonly<AppState>, ctx: ScenarioCheckCtx): CheckResult {
  if (ctx.target === null) return { done: false };
  const c = state.mix.channels[ctx.target]!;
  if (!c.peq.on) return { done: false, hint: `Press In on the PEQ tab for ${c.name}.` };
  const low = c.peq.bands.some((b) => isCut(b) && b.gainDb <= -CUT_EPS_DB && b.freq < 2000);
  const cands = [c.peq.bands[2], c.peq.bands[3]].filter((b) => isCut(b) && b.gainDb < 0);
  if (cands.length === 0) return { done: false, hint: `Cut with HM or HF on ${c.name}.` };
  const inFreq = cands.filter((b) => b.freq >= 4000 && b.freq <= 8000);
  if (inFreq.length === 0) return { done: false, hint: 'The cut is outside 4 to 8 kHz; move the Freq.' };
  const best = Math.min(...inFreq.map((b) => b.gainDb));
  if (best > -2) return { done: false, hint: 'The cut is under 2 dB; deepen the Gain a little.' };
  if (inFreq.every((b) => b.gainDb < -4)) return { done: false, hint: 'The cut is over 4 dB; the vocal will go dull, back it off.' };
  if (low) return { done: false, hint: "There is a cut below 2 kHz; set that band's Gain back to 0." };
  return { done: true };
}

function grHint(gr: number): CheckResult | null {
  // medianGr is 0 or negative; GR 3 to 8 dB means -8 <= gr <= -3.
  if (!Number.isFinite(gr) || gr > -3) return { done: false, hint: 'GR is under 3 dB on loud phrases; lower the Threshold.' };
  if (gr < -8) return { done: false, hint: 'GR is over 8 dB on loud phrases; raise the Threshold or lower the Ratio.' };
  return null;
}

function checkVocalLost(state: Readonly<AppState>, meters: MeterHistory, ctx: ScenarioCheckCtx): CheckResult {
  const t = ctx.target;
  if (t === null || !ctx.phrases) return { done: false };
  const c = state.mix.channels[t]!;
  if (!c.comp.on) return { done: false, hint: `The Comp on ${c.name} is out. Press In.` };
  const wait = needPlaying(meters);
  if (wait) return wait;
  const loud = meters.framesIn(ctx.phrases.loud, meters.lastChangeMs(t));
  if (meters.framesSeconds(loud) < MIN_PHRASE_S) return { done: false, hint: 'Keep playing through a few loud phrases.' };
  const gr = grHint(meters.medianGr(t, loud));
  if (gr) return gr;
  if (!bandKeptUp(state, t, ctx)) return { done: false, hint: 'Keep the band up. Lift the vocal instead of pulling the band down.' };
  const under = loudestOtherDb(state, t, meters, loud) - meters.levelDb(t, loud);
  if (!(under <= VOCAL_UNDER_LOUDEST_DB)) return { done: false, hint: 'The vocal is still under the band; add Comp Gain or raise its fader.' };
  return { done: true };
}

function checkQuietIntro(state: Readonly<AppState>, meters: MeterHistory, ctx: ScenarioCheckCtx): CheckResult {
  const t = ctx.target;
  if (t === null || !ctx.phrases) return { done: false };
  const c = state.mix.channels[t]!;
  if (!c.comp.on) return { done: false, hint: `The Comp on ${c.name} is out. Press In.` };
  const wait = needPlaying(meters);
  if (wait) return wait;
  const since = meters.lastChangeMs(t);
  const loud = meters.framesIn(ctx.phrases.loud, since);
  if (meters.framesSeconds(loud) < MIN_PHRASE_S) return { done: false, hint: 'Keep playing through a few loud phrases.' };
  const gr = meters.medianGr(t, loud);
  if (!Number.isFinite(gr) || gr > -3) return { done: false, hint: 'No GR on loud phrases yet; lower the Threshold.' };
  if (gr < -8) return { done: false, hint: 'GR is over 8 dB on loud phrases; raise the Threshold or lower the Ratio.' };
  if (c.comp.makeupDb < 3) return { done: false, hint: 'Comp Gain is under +3 dB. Add make-up Gain to lift the soft phrases.' };
  const soft = meters.framesIn(ctx.phrases.soft, since);
  if (meters.framesSeconds(soft) < MIN_PHRASE_S) return { done: false, hint: 'Keep playing through the soft phrases.' };
  if (!bandKeptUp(state, t, ctx)) return { done: false, hint: 'Keep the band up. Lift the vocal instead of pulling the band down.' };
  const under = meters.bandLevelDb(t, soft, state) - meters.levelDb(t, soft);
  if (!(under <= SOFT_UNDER_BAND_DB)) return { done: false, hint: 'The soft phrases are still under the band; add a little more Comp Gain.' };
  return { done: true };
}

// ---- Level 4: setup and checks --------------------------------------------------

/** Clear vocal: the PEQ response at the hidden mud peak must be this far down (leaves at most +3.5 of +6). */
export const MUD_CUT_DB = -2.5;
/** Clear vocal: no point from 150 to 600 Hz cut deeper than this (the vocal keeps its body). */
export const MUD_MAX_CUT_DB = -8;
/** Clear vocal: power mean of the PEQ response over 2.5 to 5 kHz, dB. */
export const PRESENCE_MIN_DB = 1.5;
export const PRESENCE_MAX_DB = 6;
/** Ringing room: response at the ring, and the most an octave either side may be cut. */
export const RING_CUT_DB = -5;
export const RING_SIDE_DB = -1.5;
/** Ringing room: the vocal fader may come down at most this far from where it started. */
export const RING_FADER_DROP_DB = 3;
/** Snare spill: gate Depth, playing seconds after the last Preamp/HPF/Gate change, and the open shares. */
export const GATE_MIN_DEPTH_DB = 15;
export const GATE_PLAYED_S = 3;
export const GATE_KICK_OPEN_MAX = 0.1;
export const GATE_SNARE_OPEN_MIN = 0.9;
/** Problem song: VOX 1 starts this far under its fader position, not below the floor. */
export const PROBLEM_VOCAL_DROP_DB = 8;
export const PROBLEM_VOCAL_FLOOR_DB = -40;

const VOCAL_NAME_RE = /vox|voc|vocal|sing|lead/i;

/** Pinned channels and stems for the scenario's faults on other channels (problem-song: the bass). */
function resolveExtraFaults(id: ScenarioId, state: Readonly<AppState>, seed: number): StemFaults[] {
  const out: StemFaults[] = [];
  for (const p of scenarioExtraFaults(id, seed)) {
    const t = p.needs === 'bass' ? findBass(state) : findLeadVocal(state);
    const stemId = t === null ? null : (state.mix.channels[t]?.stemId ?? null);
    if (t !== null && stemId) out.push({ target: t, stemId, faults: p.faults });
  }
  return out;
}

/** Preamp Gain that lands a stem's peak at HOT_PEAK_METER (as hot-inputs does). */
function gainOverPk(c: ChannelState, engine: EngineInfo): number {
  const peak = c.stemId ? (engine.inputPeakAtUnityDb?.(c.stemId) ?? null) : null;
  // Unknown peak: stems arrive with the loudest at -6, so +24 still lands over Pk.
  const meter = peak === null || !Number.isFinite(peak) ? -6 : dbfsToConsole(peak);
  return Math.min(60, Math.max(0, Math.round(HOT_PEAK_METER - meter)));
}

/**
 * Problem song's hot channel: a stem channel that is not the vocal, the bass or another vocal, outside the
 * bank that holds the vocal (so the Overview or the strip meters are needed). Any such channel when every
 * one shares the vocal's bank; null when there is none.
 */
export function pickProblemHot(state: Readonly<AppState>, vocal: number | null, bass: number | null, rnd: number): number | null {
  const cands = state.mix.channels.filter((c) => c.source === 'stem' && !!c.stemId && c.id !== vocal && c.id !== bass && !VOCAL_NAME_RE.test(c.name));
  if (cands.length === 0) return null;
  const layers = state.mix.layers;
  const layer = state.ui.layer;
  const vb = vocal === null ? null : bankOf(layers, layer, vocal);
  const away = cands.filter((c) => {
    if (!vb) return true;
    const b = bankOf(layers, layer, c.id);
    return b.layer !== vb.layer || b.bank !== vb.bank;
  });
  const from = away.length > 0 ? away : cands;
  return from[Math.min(from.length - 1, Math.floor(Math.max(0, Math.min(0.999999, rnd)) * from.length))]!.id;
}

/** The visible setup (and check context) of a Level 4 scenario, or undefined when it has none. */
function level4Setup(id: ScenarioId, state: Readonly<AppState>, engine: EngineInfo, ctx: ScenarioCheckCtx, seed: number): ((mix: MixState) => void) | undefined {
  const target = ctx.target;
  if (id === 'muddy-vocal' && target !== null) {
    return (mix) => {
      mix.channels[target]!.hpf.on = false;
    };
  }
  if (id === 'snare-spill') {
    ctx.gateSim = (s) => engine.scenarioGateSim?.(s) ?? null;
    return undefined;
  }
  if (id === 'problem-song' && target !== null) {
    const bass = findBass(state);
    const rnd = (((seed >>> 0) * 2654435761) >>> 0) / 2 ** 32;
    const hot = pickProblemHot(state, target, bass, rnd);
    ctx.bass = bass;
    ctx.hot = hot;
    const hotGain = hot === null ? null : gainOverPk(state.mix.channels[hot]!, engine);
    const was = faderPosToDb(state.mix.channels[target]!.fader);
    const from = Number.isFinite(was) ? was : PROBLEM_VOCAL_FLOOR_DB;
    const voxDb = Math.min(from, Math.max(PROBLEM_VOCAL_FLOOR_DB, from - PROBLEM_VOCAL_DROP_DB));
    return (mix) => {
      if (hot !== null && hotGain !== null) mix.channels[hot]!.preamp.gainDb = hotGain;
      mix.channels[target]!.fader = dbToFaderPos(voxDb);
    };
  }
  return undefined;
}

const respDb = (c: ChannelState, f: number): number => peqResponseDb(c.peq, f);

/** Lowest PEQ response over [lo, hi] Hz, log steps of 2 %. */
function minRespDb(c: ChannelState, lo: number, hi: number): number {
  let m = Infinity;
  for (let f = lo; f <= hi; f *= 1.02) m = Math.min(m, respDb(c, f));
  return m;
}

/** Power mean of the PEQ response over [lo, hi] Hz, log steps of 2 %, dB. */
function meanRespDb(c: ChannelState, lo: number, hi: number): number {
  let p = 0;
  let n = 0;
  for (let f = lo; f <= hi; f *= 1.02) {
    p += Math.pow(10, respDb(c, f) / 10);
    n++;
  }
  return 10 * Math.log10(p / n);
}

function faultOf<K extends FaultSpec['kind']>(ctx: ScenarioCheckCtx, kind: K): Extract<FaultSpec, { kind: K }> | undefined {
  return ctx.faults?.find((f): f is Extract<FaultSpec, { kind: K }> => f.kind === kind);
}

function checkMuddy(state: Readonly<AppState>, ctx: ScenarioCheckCtx): CheckResult {
  if (ctx.target === null) return { done: false };
  const c = state.mix.channels[ctx.target]!;
  if (!c.hpf.on) return { done: false, hint: `The HPF on ${c.name} is out. Press In on the HPF tab.` };
  if (c.hpf.freq > 150) return { done: false, hint: 'The HPF cutoff is above 150 Hz; the vocal will go thin, move it lower.' };
  if (c.hpf.freq < 80) return { done: false, hint: 'The HPF cutoff is below 80 Hz; move it up a little.' };
  if (!c.peq.on) return { done: false, hint: `Press In on the PEQ tab for ${c.name}.` };
  const mud = faultOf(ctx, 'peak')?.freq ?? 330;
  if (respDb(c, mud) > MUD_CUT_DB) return { done: false, hint: 'The mud is still there. Cut a little deeper, or sweep LM to find it.' };
  if (minRespDb(c, 150, 600) < MUD_MAX_CUT_DB) return { done: false, hint: 'The low mid cut is too deep; the vocal loses its body. Keep it under 8 dB.' };
  const presence = meanRespDb(c, 2500, 5000);
  if (presence < PRESENCE_MIN_DB) return { done: false, hint: 'The vocal still sounds dull. Lift HM a little between 2.5 and 5 kHz.' };
  if (presence > PRESENCE_MAX_DB) return { done: false, hint: 'The presence lift is too much; it will turn harsh. Keep it under 6 dB.' };
  return { done: true };
}

function checkSnareSpill(state: Readonly<AppState>, meters: MeterHistory, ctx: ScenarioCheckCtx): CheckResult {
  const t = ctx.target;
  if (t === null) return { done: false };
  const c = state.mix.channels[t]!;
  if (!c.gate.on) return { done: false, hint: `The Gate on ${c.name} is out. Press In.` };
  if (c.gate.depthDb < GATE_MIN_DEPTH_DB) return { done: false, hint: 'Depth is under 15 dB; the spill is still there between hits. Raise Depth.' };
  const wait = needPlaying(meters);
  if (wait) return wait;
  if (meters.playedSince(meters.lastInputChangeMs(t)) < GATE_PLAYED_S) return { done: false, hint: 'Keep playing a few seconds after your last change.' };
  const sim = ctx.gateSim?.(c) ?? null;
  if (!sim) return { done: false, hint: 'Preparing...' };
  if (sim.kickOpenShare > GATE_KICK_OPEN_MAX) {
    return {
      done: false,
      hint: c.gate.scHpfOn ? 'Kick hits still open the gate. Raise SC HPF Freq or Threshold a little.' : 'Kick hits still open the gate. Press SC HPF In and raise its Freq.',
    };
  }
  if (sim.snareOpenShare < GATE_SNARE_OPEN_MIN) return { done: false, hint: 'Some snare hits do not open the gate. Lower Threshold.' };
  if (!sim.tailOk) return { done: false, hint: 'The snare tail is cut short. Raise Hold or Release.' };
  return { done: true };
}

function checkRinging(state: Readonly<AppState>, ctx: ScenarioCheckCtx): CheckResult {
  const t = ctx.target;
  const ring = faultOf(ctx, 'ring');
  if (t === null || !ring) return { done: false };
  const c = state.mix.channels[t]!;
  if (!c.peq.on) return { done: false, hint: `Press In on the PEQ tab for ${c.name}.` };
  const f = ring.freq;
  if (respDb(c, f) > RING_CUT_DB) {
    const near = c.peq.bands.some((b) => isCut(b) && b.gainDb < 0 && Math.abs(Math.log2(b.freq / f)) <= 1 / 3);
    return { done: false, hint: near ? 'Close. Cut a little deeper on that note.' : 'The ring is still there. Sweep a narrow cut to find the note, then deepen it.' };
  }
  if (respDb(c, f * 2) < RING_SIDE_DB || respDb(c, f / 2) < RING_SIDE_DB) {
    return { done: false, hint: "The cut is too wide; it takes the vocal's tone with it. Narrow the Width." };
  }
  const was = ctx.startFaderDb[t] ?? 0;
  if (Number.isFinite(was) && faderPosToDb(c.fader) < was - RING_FADER_DROP_DB) return { done: false, hint: 'Keep the vocal up. Fix the ring with EQ, not the fader.' };
  return { done: true };
}

function checkProblemSong(state: Readonly<AppState>, meters: MeterHistory, ctx: ScenarioCheckCtx): CheckResult {
  const t = ctx.target;
  if (t === null || !ctx.phrases) return { done: false };
  const c = state.mix.channels[t]!;
  const wait = needPlaying(meters);
  if (wait) return wait;
  // 1 distortion, 2 words, 3 tone: only the first open problem is reported, so the hints teach the order.
  const chans = assignedChannels(state).filter((x) => x.source === 'stem');
  for (const x of chans) {
    if (meters.hitPk(x.id, WINDOW_S)) return { done: false, hint: `${x.name} is hitting Pk; lower its Gain.` };
  }
  const hot = ctx.hot ?? null;
  if (hot !== null) {
    const h = state.mix.channels[hot]!;
    const peak = meters.maxPeak(hot, WINDOW_S);
    if (peak > 12) return { done: false, hint: `${h.name} peaks over +12; lower its Gain a little more.` };
    if (peak < -6) return { done: false, hint: `${h.name} peaks below -6; raise its Gain.` };
  }
  const loud = meters.framesIn(ctx.phrases.loud, meters.lastChangeMs(t));
  if (meters.framesSeconds(loud) < MIN_PHRASE_S) return { done: false, hint: 'Keep playing through a few loud phrases.' };
  if (!bandKeptUp(state, t, ctx)) return { done: false, hint: 'Keep the band up. Lift the vocal instead of pulling the band down.' };
  const under = loudestOtherDb(state, t, meters, loud) - meters.levelDb(t, loud);
  if (!(under <= VOCAL_UNDER_LOUDEST_DB)) return { done: false, hint: `The vocal is still under the band; raise ${c.name}.` };
  const bass = ctx.bass ?? null;
  if (bass !== null) {
    const cut = bassCut(state.mix.channels[bass]!);
    if (cut) return cut;
  }
  return { done: true };
}

export function checkScenario(id: ScenarioId, state: Readonly<AppState>, meters: MeterHistory, ctx: ScenarioCheckCtx): CheckResult {
  switch (id) {
    case 'hot-inputs':
      return checkHot(state, meters);
    case 'boomy-room':
      return checkBoomy(state, ctx);
    case 'thin-vocal':
      return checkThin(state, ctx);
    case 'edgy-notes':
      return checkEdgy(state, ctx);
    case 'bright-vocal':
      return checkBright(state, ctx);
    case 'vocal-lost':
      return checkVocalLost(state, meters, ctx);
    case 'quiet-intro':
      return checkQuietIntro(state, meters, ctx);
    // ---- Level 4 ----
    case 'muddy-vocal':
      return checkMuddy(state, ctx);
    case 'snare-spill':
      return checkSnareSpill(state, meters, ctx);
    case 'ringing-room':
      return checkRinging(state, ctx);
    case 'problem-song':
      return checkProblemSong(state, meters, ctx);
    case 'quick-fixes':
      return { done: false }; // course only: the lesson's timed steps judge it (src/course/quickfixes.ts)
  }
}

/** Task line with {ch} filled in. */
export function scenarioTask(id: ScenarioId, state: Readonly<AppState>, target: number | null): string {
  return scenarioText(id).task.split('{ch}').join(channelName(state, target));
}
