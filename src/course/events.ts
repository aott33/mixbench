// Lesson events: what the tech pressed, derived from store changes. Pure.
import type { AppState } from '../state/model';
import type { LibraryKind } from '../library/model';
import { isDefaultProcessing } from '../state/clipboard';

export type LessonEvent =
  | { type: 'sel'; ch: number }
  | { type: 'layer'; layer: number }
  | { type: 'mute'; ch: number; on: boolean }
  | { type: 'pafl'; ch: number; on: boolean }
  /** A channel's processing went back to factory defaults (Reset key, or Paste of a default channel). */
  | { type: 'reset'; ch: number }
  // From outside the store (src/course/signals.ts):
  /** Store new or Overwrite (Ctrl+S included). */
  | { type: 'scene-store'; id: string; name: string }
  | { type: 'scene-recall'; id: string; name: string }
  /** Export all on the Scenes screen: the names in the file, in list order. */
  | { type: 'scene-export'; names: string[] }
  /** Store new or Overwrite in a library pop-up, from channel `ch`. */
  | { type: 'lib-store'; kind: LibraryKind; entryId: string; ch: number }
  | { type: 'lib-recall'; kind: LibraryKind; entryId: string; ch: number; factory: boolean }
  /** Export in a library pop-up: the user entry ids in the file. */
  | { type: 'lib-export'; entryIds: string[] }
  /** Export progress in the course panel. */
  | { type: 'progress-export' };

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
    if (a !== b && !isDefaultProcessing(a) && isDefaultProcessing(b)) out.push({ type: 'reset', ch: i });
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

/** Events of one type, narrowed. */
export function eventsOf<T extends LessonEvent['type']>(events: readonly LessonEvent[], type: T): Extract<LessonEvent, { type: T }>[] {
  return events.filter((e): e is Extract<LessonEvent, { type: T }> => e.type === type);
}

/** The last event of a type, or undefined. */
export function lastEventOf<T extends LessonEvent['type']>(events: readonly LessonEvent[], type: T): Extract<LessonEvent, { type: T }> | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.type === type) return e as Extract<LessonEvent, { type: T }>;
  }
  return undefined;
}

/** True when scenes matching `wanted` were recalled in that order (other recalls may come between). */
export function recalledInOrder(events: readonly LessonEvent[], wanted: readonly ((name: string) => boolean)[]): boolean {
  let k = 0;
  for (const e of events) {
    if (k >= wanted.length) break;
    if (e.type === 'scene-recall' && wanted[k]!(e.name)) k++;
  }
  return k >= wanted.length;
}
