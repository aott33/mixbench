// Desk signals for the course: scene, library and export actions live outside the store, so diffEvents cannot
// see them. The scenes controller, the library pop-up and the course panel emit here after an action succeeds
// (never when it was blocked); the course appends what it hears to the lesson's events.
import type { LessonEvent } from './events';

/** The events that come from outside the store. */
export type DeskEvent = Extract<
  LessonEvent,
  { type: 'scene-store' | 'scene-recall' | 'scene-export' | 'lib-store' | 'lib-recall' | 'lib-export' | 'progress-export' }
>;

type Listener = (e: DeskEvent) => void;
const listeners = new Set<Listener>();

export function emitLessonEvent(e: DeskEvent): void {
  for (const l of [...listeners]) l(e);
}

/** Returns an unsubscribe function. */
export function onLessonEvent(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
