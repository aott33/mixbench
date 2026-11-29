// Lesson events: what the tech pressed, derived from store changes. Pure.
import type { AppState } from '../state/model';

export type LessonEvent =
  | { type: 'sel'; ch: number }
  | { type: 'layer'; layer: number }
  | { type: 'mute'; ch: number; on: boolean }
  | { type: 'pafl'; ch: number; on: boolean };

/** Events that turn `prev` into `next`. Only the keys the lessons watch. */
export function diffEvents(prev: Readonly<AppState>, next: Readonly<AppState>): LessonEvent[] {
  const out: LessonEvent[] = [];
  if (next.ui.selected !== prev.ui.selected) out.push({ type: 'sel', ch: next.ui.selected });
  if (next.ui.layer !== prev.ui.layer) out.push({ type: 'layer', layer: next.ui.layer });
  const n = Math.min(prev.mix.channels.length, next.mix.channels.length);
  for (let i = 0; i < n; i++) {
    const a = prev.mix.channels[i]!;
    const b = next.mix.channels[i]!;
    if (a.mute !== b.mute) out.push({ type: 'mute', ch: i, on: b.mute });
    if (a.pafl !== b.pafl) out.push({ type: 'pafl', ch: i, on: b.pafl });
  }
  return out;
}

/** Distinct channels Sel was pressed on. */
export function selectedChannels(events: readonly LessonEvent[]): number[] {
  const seen = new Set<number>();
  for (const e of events) if (e.type === 'sel') seen.add(e.ch);
  return [...seen];
}

/** True when a layer other than A was shown and A came back after it. */
export function visitedLayerAndBack(events: readonly LessonEvent[]): boolean {
  let away = false;
  for (const e of events) {
    if (e.type !== 'layer') continue;
    if (e.layer !== 0) away = true;
    else if (away) return true;
  }
  return false;
}

/** True when some channel was muted and later unmuted. */
export function mutedThenUnmuted(events: readonly LessonEvent[]): boolean {
  const muted = new Set<number>();
  for (const e of events) {
    if (e.type !== 'mute') continue;
    if (e.on) muted.add(e.ch);
    else if (muted.has(e.ch)) return true;
  }
  return false;
}

/** True when PAFL was switched on for `ch` at some point. */
export function paflSeen(events: readonly LessonEvent[], ch: number): boolean {
  return events.some((e) => e.type === 'pafl' && e.ch === ch && e.on);
}
