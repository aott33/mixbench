import { describe, expect, it } from 'vitest';
import { LESSONS, lessonsOf } from '../../src/course/levels';
import {
  clearDone,
  emptyProgress,
  exportProgress,
  isDone,
  levelComplete,
  levelCount,
  levelUnlocked,
  loadProgress,
  markDone,
  parseProgress,
  PROGRESS_KEY,
  progressFileName,
  saveProgress,
} from '../../src/course/progress';

function memStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

describe('progress', () => {
  it('marks a lesson done once, with a date', () => {
    const p = emptyProgress();
    const at = new Date('2026-11-29T10:00:00Z');
    expect(markDone(p, 'l1-pafl', at)).toBe(true);
    expect(markDone(p, 'l1-pafl', new Date('2026-12-01T10:00:00Z'))).toBe(false);
    expect(p.done['l1-pafl']).toBe(at.toISOString());
    expect(isDone(p, 'l1-pafl')).toBe(true);
    clearDone(p, 'l1-pafl');
    expect(isDone(p, 'l1-pafl')).toBe(false);
  });

  it('level 2 unlocks when every level 1 lesson is done', () => {
    const p = emptyProgress();
    expect(levelUnlocked(p, 1)).toBe(true);
    expect(levelUnlocked(p, 2)).toBe(false);
    for (const l of lessonsOf(1)) markDone(p, l.id);
    expect(levelCount(p, 1)).toEqual({ done: 4, total: 4 });
    expect(levelComplete(p, 1)).toBe(true);
    expect(levelUnlocked(p, 2)).toBe(true);
    expect(levelUnlocked(p, 3)).toBe(false);
    expect(levelComplete(p, 3)).toBe(false); // no lessons yet
  });

  it('round-trips through storage and drops unknown lessons', () => {
    const s = memStorage();
    const p = emptyProgress();
    markDone(p, 'l1-find-your-way');
    p.lesson = 'l1-faders-mute';
    expect(saveProgress(p, s)).toBe(true);
    expect(s.map.has(PROGRESS_KEY)).toBe(true);
    const back = loadProgress(s);
    expect(back).toEqual(p);
    expect(parseProgress('{"v":1,"done":{"nope":"2026-01-01","l1-pafl":3},"lesson":"zzz"}')).toEqual(emptyProgress());
    expect(parseProgress('not json')).toEqual(emptyProgress());
    expect(loadProgress(null)).toEqual(emptyProgress());
  });

  it('survives a storage that throws', () => {
    const bad = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(loadProgress(bad)).toEqual(emptyProgress());
    expect(saveProgress(emptyProgress(), bad)).toBe(false);
  });

  it('exports levels, lessons and dates only', () => {
    const p = emptyProgress();
    for (const l of lessonsOf(1)) markDone(p, l.id, new Date('2026-11-29T10:00:00Z'));
    const now = new Date('2026-11-30T12:00:00Z');
    const doc = exportProgress(p, now);
    expect(doc.app).toBe('Mixbench course');
    expect(doc.exportedAt).toBe(now.toISOString());
    expect(doc.levels).toHaveLength(5);
    expect(doc.levels[0]).toMatchObject({ level: 1, title: 'Newcomer', complete: true, completedAt: '2026-11-29T10:00:00.000Z', done: 4, total: 4 });
    expect(doc.levels[1]).toMatchObject({ level: 2, complete: false, completedAt: null, done: 0, total: 5 });
    expect(doc.lessons).toHaveLength(LESSONS.length);
    expect(doc.lessons[0]).toEqual({ id: 'l1-find-your-way', level: 1, title: 'Find your way around', done: true, doneAt: '2026-11-29T10:00:00.000Z' });
    expect(JSON.stringify(doc)).not.toMatch(/name|email|user/i);
    expect(progressFileName(now)).toBe('mixbench-course-2026-11-30.json');
  });
});

import { isScenarioDone, markScenarioDone, SCENARIO_IDS } from '../../src/course/progress';

describe('scenario completions', () => {
  it('marks a scenario once and keeps it through save and load', () => {
    const s = memStorage();
    const p = emptyProgress();
    expect(p.scenarios).toEqual({});
    expect(markScenarioDone(p, 'boomy-room', new Date('2026-11-30T10:00:00Z'))).toBe(true);
    expect(markScenarioDone(p, 'boomy-room')).toBe(false);
    saveProgress(p, s);
    const back = loadProgress(s);
    expect(isScenarioDone(back, 'boomy-room')).toBe(true);
    expect(back.scenarios['boomy-room']).toBe('2026-11-30T10:00:00.000Z');
  });

  it('parsing is tolerant: older documents and bad entries', () => {
    expect(parseProgress(JSON.stringify({ v: 1, done: {}, lesson: null })).scenarios).toEqual({});
    const p = parseProgress(JSON.stringify({ v: 1, done: {}, scenarios: { 'thin-vocal': '2026-01-01', nope: '2026-01-01', 'hot-inputs': 3 } }));
    expect(p.scenarios).toEqual({ 'thin-vocal': '2026-01-01' });
    expect(parseProgress(JSON.stringify({ v: 1, scenarios: [1, 2] })).scenarios).toEqual({});
    expect(parseProgress(JSON.stringify({ scenarios: { 'thin-vocal': 'x' } })).v).toBe(1);
  });

  it('the export carries them', () => {
    const p = emptyProgress();
    markScenarioDone(p, 'vocal-lost', new Date('2026-11-30T10:00:00Z'));
    expect(exportProgress(p).scenarios).toEqual({ 'vocal-lost': '2026-11-30T10:00:00.000Z' });
    expect(exportProgress(p).version).toBe(1);
  });

  it('knows every scenario id', () => {
    expect(SCENARIO_IDS).toHaveLength(12);
  });
});
