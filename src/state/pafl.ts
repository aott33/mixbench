// PAFL (listen) key rule. Pure: operates on a state draft, no DOM or audio.
//
// Console default (ui.paflAdditive = false): PAFL is one-at-a-time. Pressing
// PAFL on a channel clears PAFL on every other channel; pressing it again on
// the lit channel clears it. In additive mode each key toggles independently.
import type { AppState } from './model';

/** Apply a PAFL key press for channel `ch` to the draft. Returns the new PAFL state of that channel. */
export function togglePafl(draft: AppState, ch: number): boolean {
  const target = draft.mix.channels[ch];
  if (!target) return false;
  const next = !target.pafl;
  if (!draft.ui.paflAdditive && next) {
    for (const c of draft.mix.channels) if (c.id !== target.id) c.pafl = false;
  }
  target.pafl = next;
  return next;
}

/** Clear every PAFL key (console "clear all" on the PAFL indicator). */
export function clearAllPafl(draft: AppState): void {
  for (const c of draft.mix.channels) c.pafl = false;
}

/** Ids of channels currently in PAFL. */
export function paflChannels(state: Readonly<AppState>): number[] {
  return state.mix.channels.filter((c) => c.pafl).map((c) => c.id);
}
