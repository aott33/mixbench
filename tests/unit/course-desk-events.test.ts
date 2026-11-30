import { describe, expect, it } from 'vitest';
import { defaultAppState } from '../../src/state/model';
import { diffEvents, eventsOf, lastEventOf, recalledInOrder, type LessonEvent } from '../../src/course/events';
import { emitLessonEvent, onLessonEvent, type DeskEvent } from '../../src/course/signals';
import { resetProcessing } from '../../src/state/clipboard';
import { ChangeStamps, MeterMonitor } from '../../src/course/monitor';
import type { MeterSnapshot } from '../../src/audio/types';

describe('reset event', () => {
  it('fires when a channel with processing goes back to defaults, not for channels already flat', () => {
    const a = defaultAppState();
    a.mix.channels[4]!.hpf.on = !a.mix.channels[4]!.hpf.on;
    a.mix.channels[4]!.comp.thresholdDb = -30;
    const b = structuredClone(a);
    resetProcessing(b.mix.channels[4]!);
    resetProcessing(b.mix.channels[6]!); // already flat
    expect(diffEvents(a, b)).toEqual([{ type: 'reset', ch: 4 }]);
  });

  it('does not fire when processing only changes', () => {
    const a = defaultAppState();
    const b = structuredClone(a);
    b.mix.channels[2]!.peq.bands[1]!.gainDb = -4;
    expect(diffEvents(a, b)).toEqual([]);
  });
});

describe('desk event queries', () => {
  const ev: LessonEvent[] = [
    { type: 'scene-store', id: 'w', name: 'Walk-in' },
    { type: 'scene-recall', id: 'w', name: 'Walk-in' },
    { type: 'lib-store', kind: 'channel', entryId: 'e1', ch: 15 },
    { type: 'scene-recall', id: 'x', name: 'Other' },
    { type: 'scene-recall', id: 's', name: 'Song 1' },
    { type: 'lib-recall', kind: 'comp', entryId: 'e2', ch: 16, factory: false },
    { type: 'scene-recall', id: 't', name: 'Talk' },
    { type: 'scene-export', names: ['Walk-in', 'Song 1', 'Talk'] },
    { type: 'lib-export', entryIds: ['e1', 'e2'] },
    { type: 'progress-export' },
  ];

  it('eventsOf narrows by type; lastEventOf finds the latest', () => {
    expect(eventsOf(ev, 'scene-recall').map((e) => e.name)).toEqual(['Walk-in', 'Other', 'Song 1', 'Talk']);
    expect(lastEventOf(ev, 'scene-recall')?.name).toBe('Talk');
    expect(lastEventOf(ev, 'lib-store')?.entryId).toBe('e1');
    expect(lastEventOf(ev, 'reset')).toBeUndefined();
  });

  it('recalledInOrder allows other recalls between', () => {
    const walk = (n: string): boolean => /walk/i.test(n);
    const song = (n: string): boolean => /song/i.test(n);
    const talk = (n: string): boolean => /talk/i.test(n);
    expect(recalledInOrder(ev, [walk, song, talk])).toBe(true);
    expect(recalledInOrder(ev, [song, walk])).toBe(false);
    expect(recalledInOrder(ev, [])).toBe(true);
  });
});

describe('lesson signals', () => {
  it('delivers desk events to listeners until they unsubscribe', () => {
    const got: DeskEvent[] = [];
    const off = onLessonEvent((e) => got.push(e));
    emitLessonEvent({ type: 'progress-export' });
    emitLessonEvent({ type: 'scene-store', id: 'a', name: 'Song' });
    off();
    emitLessonEvent({ type: 'progress-export' });
    expect(got).toEqual([{ type: 'progress-export' }, { type: 'scene-store', id: 'a', name: 'Song' }]);
  });
});

describe('ChangeStamps: Preamp, HPF and Gate', () => {
  it('stamps input changes separately from comp, fader and PEQ', () => {
    let t = 1000;
    const s = new ChangeStamps(() => t);
    const a = defaultAppState();
    const b = structuredClone(a);
    b.mix.channels[1]!.gate.thresholdDb = -20;
    s.observe(b, a);
    expect(s.inputSince(1)).toBe(1000);
    expect(s.since(1)).toBe(-Infinity); // the comp/fader/PEQ checks are unchanged
    t = 2000;
    const c = structuredClone(b);
    c.mix.channels[1]!.hpf.freq = 300;
    c.mix.channels[2]!.preamp.gainDb = 30;
    s.observe(c, b);
    expect(s.inputSince(1)).toBe(2000);
    expect(s.inputSince(2)).toBe(2000);
    t = 3000;
    const d = structuredClone(c);
    d.mix.channels[2]!.fader = 0.3;
    s.observe(d, c);
    expect(s.inputSince(2)).toBe(2000);
    expect(s.since(2)).toBe(3000);
    s.touch(5);
    expect(s.inputSince(5)).toBe(3000);
    s.clear();
    expect(s.inputSince(1)).toBe(-Infinity);
  });

  it('the monitor exposes lastInputChangeMs and playedSince', () => {
    const t = 0;
    const m = new MeterMonitor(4, { now: () => t });
    const snap: MeterSnapshot = { channels: [], main: { peakDb: [-100, -100], holdDb: [-100, -100] } } as unknown as MeterSnapshot;
    for (let i = 0; i < 30; i++) m.sample(i * 0.1, snap, i >= 10, i * 0.1); // 2 s playing from 1.0 s
    expect(m.playedSince(-Infinity)).toBeCloseTo(2, 5);
    expect(m.playedSince(2000)).toBeCloseTo(1, 5);
    expect(m.lastInputChangeMs(0)).toBe(-Infinity);
    m.stamps.touch(0);
    expect(m.lastInputChangeMs(0)).toBe(0);
  });
});
