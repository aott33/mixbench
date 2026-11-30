// PAFL key rule: one-at-a-time by default (console), additive when ui.paflAdditive. Channels and the FX return share it. Pure.
import type { AppState } from './model';

/** Apply a PAFL key press for channel `ch` to the draft. Returns the new PAFL state of that channel. */
export function togglePafl(draft: AppState, ch: number): boolean {
  const target = draft.mix.channels[ch];
  if (!target) return false;
  const next = !target.pafl;
  if (!draft.ui.paflAdditive && next) {
    for (const c of draft.mix.channels) if (c.id !== target.id) c.pafl = false;
    draft.mix.fx.returnPafl = false;
  }
  target.pafl = next;
  return next;
}

/** PAFL key on the FX return strip. Same rule as a channel key. Returns the new state. */
export function toggleFxPafl(draft: AppState): boolean {
  const next = !draft.mix.fx.returnPafl;
  if (!draft.ui.paflAdditive && next) for (const c of draft.mix.channels) c.pafl = false;
  draft.mix.fx.returnPafl = next;
  return next;
}

/** Clear every PAFL key (console "clear all" on the PAFL indicator). */
export function clearAllPafl(draft: AppState): void {
  for (const c of draft.mix.channels) c.pafl = false;
  draft.mix.fx.returnPafl = false;
}

/** Ids of channels currently in PAFL (the FX return is not a channel: see anyPafl). */
export function paflChannels(state: Readonly<AppState>): number[] {
  return state.mix.channels.filter((c) => c.pafl).map((c) => c.id);
}

/** True when any listen key is down, channel or FX return. */
export function anyPafl(state: Readonly<AppState>): boolean {
  return state.mix.fx.returnPafl || state.mix.channels.some((c) => c.pafl);
}
