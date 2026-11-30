// Course progress: which lessons are done and when. localStorage, no personal data.
import { LESSONS, LEVELS, lessonsOf, type LevelDef } from './levels';
import type { ScenarioId } from '../scenarios/types';

/** Every practice scenario id (for tolerant parsing of saved completions). */
// A Record so the compiler flags a scenario id added to the union but missing here.
const SCENARIO_ID_SET: Record<ScenarioId, true> = {
  'hot-inputs': true, 'boomy-room': true, 'vocal-lost': true, 'thin-vocal': true, 'edgy-notes': true, 'quiet-intro': true, 'bright-vocal': true,
  // Level 4
  'muddy-vocal': true, 'snare-spill': true, 'ringing-room': true, 'problem-song': true, 'quick-fixes': true,
};
export const SCENARIO_IDS = Object.keys(SCENARIO_ID_SET) as ScenarioId[];
const isScenarioId = (id: string): id is ScenarioId => (SCENARIO_IDS as readonly string[]).includes(id);

export const PROGRESS_KEY = 'mixbench.course.v1';

export interface CourseProgress {
  v: 1;
  /** lesson id -> ISO date when it was first done. */
  done: Record<string, string>;
  /** Lesson shown when the panel opens next. */
  lesson: string | null;
  /** Practice scenario id -> ISO date when it was first passed (outside the course too). */
  scenarios: Partial<Record<ScenarioId, string>>;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // private windows / blocked site data
  }
}

export function emptyProgress(): CourseProgress {
  return { v: 1, done: {}, lesson: null, scenarios: {} };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Parse a stored document; unknown lessons and bad values are dropped. */
export function parseProgress(text: string | null): CourseProgress {
  const out = emptyProgress();
  if (!text) return out;
  try {
    const raw: unknown = JSON.parse(text);
    if (!isRecord(raw)) return out;
    if (isRecord(raw['done'])) {
      for (const [id, at] of Object.entries(raw['done'])) {
        if (typeof at === 'string' && LESSONS.some((l) => l.id === id)) out.done[id] = at;
      }
    }
    if (isRecord(raw['scenarios'])) {
      for (const [id, at] of Object.entries(raw['scenarios'])) {
        if (typeof at === 'string' && isScenarioId(id)) out.scenarios[id] = at;
      }
    }
    if (typeof raw['lesson'] === 'string' && LESSONS.some((l) => l.id === raw['lesson'])) out.lesson = raw['lesson'];
  } catch {
    // corrupt: start over
  }
  return out;
}

export function loadProgress(storage: StorageLike | null = defaultStorage()): CourseProgress {
  try {
    return parseProgress(storage?.getItem(PROGRESS_KEY) ?? null);
  } catch {
    return emptyProgress();
  }
}

export function saveProgress(p: CourseProgress, storage: StorageLike | null = defaultStorage()): boolean {
  try {
    storage?.setItem(PROGRESS_KEY, JSON.stringify(p));
    return !!storage;
  } catch {
    return false;
  }
}

export function clearStoredProgress(storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.removeItem(PROGRESS_KEY);
  } catch {
    // nothing to do
  }
}

export function isDone(p: CourseProgress, lessonId: string): boolean {
  return lessonId in p.done;
}

/** Mark a lesson done (first time only). Returns true when it was not done before. */
export function markDone(p: CourseProgress, lessonId: string, now: Date = new Date()): boolean {
  if (isDone(p, lessonId)) return false;
  p.done[lessonId] = now.toISOString();
  return true;
}

export function clearDone(p: CourseProgress, lessonId: string): void {
  delete p.done[lessonId];
}

export function isScenarioDone(p: CourseProgress, id: ScenarioId): boolean {
  return id in p.scenarios;
}

/** Mark a practice scenario passed (first time only). Returns true when it was not passed before. */
export function markScenarioDone(p: CourseProgress, id: ScenarioId, now: Date = new Date()): boolean {
  if (isScenarioDone(p, id)) return false;
  p.scenarios[id] = now.toISOString();
  return true;
}

/** Lessons done in a level, out of its total. */
export function levelCount(p: CourseProgress, level: number): { done: number; total: number } {
  const ls = lessonsOf(level);
  return { done: ls.filter((l) => isDone(p, l.id)).length, total: ls.length };
}

/** A level with lessons is complete when every lesson is done. Levels without lessons never are. */
export function levelComplete(p: CourseProgress, level: number): boolean {
  const c = levelCount(p, level);
  return c.total > 0 && c.done === c.total;
}

/** Level 1 is open; each later level opens when the one before is complete. */
export function levelUnlocked(p: CourseProgress, level: number): boolean {
  if (level <= 1) return true;
  return levelComplete(p, level - 1);
}

/** ISO date the level was completed (its last lesson's date), or null. */
export function levelCompletedAt(p: CourseProgress, level: number): string | null {
  if (!levelComplete(p, level)) return null;
  return lessonsOf(level)
    .map((l) => p.done[l.id]!)
    .sort()
    .pop()!;
}

export interface ProgressExport {
  app: 'Mixbench course';
  version: 1;
  exportedAt: string;
  levels: Array<{ level: number; title: string; complete: boolean; completedAt: string | null; done: number; total: number }>;
  lessons: Array<{ id: string; level: number; title: string; done: boolean; doneAt: string | null }>;
  /** Practice scenarios passed: id -> ISO date. */
  scenarios: Partial<Record<ScenarioId, string>>;
}

/** Export document: levels, lessons, dates. No names, no audio, nothing personal. */
export function exportProgress(p: CourseProgress, now: Date = new Date()): ProgressExport {
  return {
    app: 'Mixbench course',
    version: 1,
    exportedAt: now.toISOString(),
    levels: LEVELS.map((lv: LevelDef) => {
      const c = levelCount(p, lv.level);
      return { level: lv.level, title: lv.title, complete: levelComplete(p, lv.level), completedAt: levelCompletedAt(p, lv.level), done: c.done, total: c.total };
    }),
    lessons: LESSONS.map((l) => ({ id: l.id, level: l.level, title: l.title, done: isDone(p, l.id), doneAt: p.done[l.id] ?? null })),
    scenarios: { ...p.scenarios },
  };
}

export function progressFileName(now: Date = new Date()): string {
  return `mixbench-course-${now.toISOString().slice(0, 10)}.json`;
}
