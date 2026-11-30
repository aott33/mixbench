// Practice scenarios: building a run (target, faults, visible setup) and the pure pass checks.
import type { AppState, ChannelState, MixState } from '../state/model';
import { dbToFaderPos, dbfsToConsole, faderPosToDb, qToOctaves } from '../audio/dsp/math';
import { peqResponseDb } from '../audio/dsp/peq';
import type { MeterHistory } from '../course/monitor';
import { findBass, findLeadVocal } from '../course/targets';
import { FADER_LO_DB, FADER_HI_DB, MIN_SPAN_S, WINDOW_S, assignedChannels, channelName, faderInRange } from '../course/levels';
import { scenarioFaults, scenarioRoom, scenarioText } from './catalog';
import type { PhraseMap, ScenarioId, ScenarioState } from './types';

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
}

/** Target channel for a scenario on this desk, or null. */
export function scenarioTarget(id: ScenarioId, state: Readonly<AppState>): number | null {
  const needs = scenarioText(id).needs;
  if (needs === 'bass') return findBass(state);
  if (needs === 'vocal') return findLeadVocal(state);
  return null;
}

/** Why a scenario cannot start on this desk, or null. */
export function unavailableReason(id: ScenarioId, state: Readonly<AppState>): string | null {
  const stems = state.mix.channels.filter((c) => c.source === 'stem');
  if (stems.length === 0) return 'Load a song first.';
  const needs = scenarioText(id).needs;
  if (needs === 'bass' && findBass(state) === null) return 'Needs a bass channel.';
  if (needs === 'vocal' && findLeadVocal(state) === null) return 'Needs a lead vocal channel.';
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
  const scenario: ScenarioState = {
    id,
    origin,
    target,
    stemId: ch?.stemId ?? null,
    faults: scenarioFaults(id, seed),
    room: scenarioRoom(id),
    seed,
  };
  const ctx: ScenarioCheckCtx = {
    target,
    phrases: null,
    startMute: state.mix.channels.map((c) => c.mute),
    startFaderDb: state.mix.channels.map((c) => faderPosToDb(c.fader)),
  };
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
  const bass = state.mix.channels[t]!;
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
  const missing = assignedChannels(state).filter((c) => c.id !== t && !KICK_RE.test(c.name) && !c.hpf.on).length;
  if (missing > 0) return { done: false, hint: `${plural(missing, 'channel')} still have the HPF out. Press In on the HPF tab.` };
  return { done: true };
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
  }
}

/** Task line with {ch} filled in. */
export function scenarioTask(id: ScenarioId, state: Readonly<AppState>, target: number | null): string {
  return scenarioText(id).task.split('{ch}').join(channelName(state, target));
}
