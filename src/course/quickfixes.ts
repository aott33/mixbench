// Level 4 "Quick fixes": three timed events while the song plays (a channel over Pk, a vocal that drops
// out, a "mute the band" cue), each with its own limit. Built on the timed-step runner (steps.ts); the
// checks are pure and read the step's data (the channel picked and its Gain before the event).
import type { AppState, ChannelState } from '../state/model';
import type { MeterHistory } from './monitor';
import type { CheckResult } from './levels';
import { QUICK_FIX_CUE_LIMIT_S, QUICK_FIX_HOT_LIMIT_S, QUICK_FIX_MUTE_LIMIT_S, type LessonStep, type StepEnv } from './steps';
import { findLeadVocal } from './targets';
import { effectiveMute } from '../state/mutegroups';
import { bankOf } from '../state/layers';
import { dbfsToConsole } from '../audio/dsp/math';

/** Song positions (fraction of the song) the three events fire at. */
export const QUICK_FIX_AT = { hot: 0.25, drop: 0.55, cue: 0.85 } as const;
/** The hot channel's Gain goes up at least this much, and far enough to land its peaks over Pk (+18). */
export const QUICK_FIX_HOT_BOOST_DB = 15;
const QUICK_FIX_HOT_METER = 18;
/** The fix: Gain back within this of the value before the event (or lower)... */
export const QUICK_FIX_GAIN_TOL_DB = 3;
/** ...and no Pk over this many playing seconds after the last Gain change. */
export const QUICK_FIX_CLEAN_S = 3;

export const QUICK_FIX_CUE = 'Cue: the song ends here and a spoken prayer starts. Mute the band, keep the vocals open.';

const VOCAL_RE = /vox|voc|vocal|sing|lead/i;

/** Assigned channels that are not vocals: the band the cue mutes, and where the hot channel comes from. */
export function bandChannels(state: Readonly<AppState>): ChannelState[] {
  return state.mix.channels.filter((c) => c.source !== 'none' && !VOCAL_RE.test(c.name));
}

/**
 * The channel the first event heats: a band channel playing a stem, outside the bank of the selected
 * channel (the tech must look beyond the page in front of them); any band stem when all share that bank.
 */
export function pickQuickHot(state: Readonly<AppState>, rnd: number): number | null {
  const cands = bandChannels(state).filter((c) => c.source === 'stem' && !!c.stemId);
  if (cands.length === 0) return null;
  const { layers } = state.mix;
  const sel = bankOf(layers, state.ui.layer, state.ui.selected);
  const away = cands.filter((c) => {
    const b = bankOf(layers, state.ui.layer, c.id);
    return b.layer !== sel.layer || b.bank !== sel.bank;
  });
  const from = away.length > 0 ? away : cands;
  return from[Math.min(from.length - 1, Math.floor(Math.max(0, Math.min(0.999999, rnd)) * from.length))]!.id;
}

interface HotData {
  ch: number;
  before: number;
}

function enterHot(env: StepEnv) {
  const ch = pickQuickHot(env.state, env.rnd());
  if (ch === null) return { data: null };
  const c = env.state.mix.channels[ch]!;
  const before = c.preamp.gainDb;
  const peak = c.stemId ? (env.engine.inputPeakAtUnityDb?.(c.stemId) ?? null) : null;
  const overPk = peak === null || !Number.isFinite(peak) ? before + QUICK_FIX_HOT_BOOST_DB : QUICK_FIX_HOT_METER - dbfsToConsole(peak);
  const set = Math.round(Math.min(60, Math.max(0, before + QUICK_FIX_HOT_BOOST_DB, overPk)));
  const data: HotData = { ch, before };
  return { mix: (m: AppState['mix']) => (m.channels[ch]!.preamp.gainDb = set), data };
}

export function checkQuickHot(state: Readonly<AppState>, meters: MeterHistory, data: unknown): CheckResult {
  const d = data as HotData | null | undefined;
  if (!d) return { done: true }; // no band stem to heat: nothing to fix
  const c = state.mix.channels[d.ch]!;
  if (c.preamp.gainDb > d.before + QUICK_FIX_GAIN_TOL_DB) return { done: false, hint: 'Something is hitting Pk. Find it and lower its Gain.' };
  if (meters.playedSince(meters.lastInputChangeMs(d.ch)) < QUICK_FIX_CLEAN_S || meters.hitPk(d.ch, QUICK_FIX_CLEAN_S)) {
    return { done: false, hint: 'Keep playing a few seconds.' };
  }
  return { done: true };
}

export function checkQuickDrop(state: Readonly<AppState>, vox: number | null): CheckResult {
  if (vox === null) return { done: true };
  const c = state.mix.channels[vox]!;
  if (effectiveMute(state.mix, vox, c.mute)) return { done: false, hint: 'A vocal has gone quiet. Find it.' };
  return { done: true };
}

export function checkQuickCue(state: Readonly<AppState>, vox: number | null): CheckResult {
  const mix = state.mix;
  if (vox !== null && effectiveMute(mix, vox, mix.channels[vox]!.mute)) return { done: false, cue: 'Keep the vocals open; only the band should be muted.' };
  const open = bandChannels(state).filter((c) => !effectiveMute(mix, c.id, c.mute));
  if (open.length > 0) {
    const group = mix.muteGroups.some((g) => g.name.trim().toUpperCase() === 'BAND');
    return { done: false, hint: group ? 'Mute the band now. The BAND mute group does it with one key.' : 'Mute every band channel now.' };
  }
  return { done: true };
}

/** The three timed steps. Limits: QUICK_FIX_HOT/MUTE/CUE_LIMIT_S (15, 10, 5 playing seconds). */
export function quickFixSteps(): LessonStep[] {
  return [
    {
      id: 'hot',
      label: 'Channel over Pk',
      task: 'A channel will start hitting Pk. Find it and lower its Gain within 15 s.',
      at: QUICK_FIX_AT.hot,
      limitS: QUICK_FIX_HOT_LIMIT_S,
      waitHint: 'Keep playing. Keep your eyes moving across the meters, not on one channel.',
      enter: enterHot,
      check: (state, meters, history) => checkQuickHot(state, meters, history.step?.data),
    },
    {
      id: 'drop',
      label: 'Vocal drops out',
      task: 'A vocal will drop out. Bring it back within 10 s.',
      at: QUICK_FIX_AT.drop,
      limitS: QUICK_FIX_MUTE_LIMIT_S,
      waitHint: 'Keep playing. A lit Mute key or a red edge tab stands out on the strips.',
      enter: (env) => {
        const vox = findLeadVocal(env.state);
        return vox === null ? { data: null } : { mix: (m) => (m.channels[vox]!.mute = true), data: vox };
      },
      check: (state, _meters, history) => checkQuickDrop(state, typeof history.step?.data === 'number' ? history.step.data : null),
    },
    {
      id: 'cue',
      label: 'Cue',
      task: 'Act on the cue within 5 s.',
      at: QUICK_FIX_AT.cue,
      limitS: QUICK_FIX_CUE_LIMIT_S,
      waitHint: 'Keep playing. Act on the cue the moment it shows.',
      enter: (env) => {
        // The band starts open, so the cue always asks for a move (after a late fix it stays muted otherwise).
        const band = bandChannels(env.state).map((c) => c.id);
        return {
          cue: QUICK_FIX_CUE,
          data: findLeadVocal(env.state),
          mix: (m) => {
            for (const id of band) m.channels[id]!.mute = false;
            for (const g of m.muteGroups) if (g.on && g.channels.some((id) => band.includes(id))) g.on = false;
          },
        };
      },
      check: (state, _meters, history) => checkQuickCue(state, typeof history.step?.data === 'number' ? history.step.data : null),
    },
  ];
}
