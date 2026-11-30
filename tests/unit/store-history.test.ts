import { describe, expect, it } from 'vitest';
import { COALESCE_MS, diffPaths, MAX_HISTORY, Store } from '../../src/state/store';
import { defaultAppState } from '../../src/state/model';

function makeStore(): { store: Store; clock: { t: number } } {
  const clock = { t: 0 };
  const store = new Store(defaultAppState(), { now: () => clock.t });
  return { store, clock };
}

describe('diffPaths', () => {
  it('lists changed leaves only', () => {
    const a = defaultAppState().mix;
    const b = structuredClone(a);
    b.channels[2]!.fader = 0.5;
    b.channels[2]!.peq.bands[1]!.gainDb = 3;
    expect(diffPaths(a, b).sort()).toEqual(['channels.2.fader', 'channels.2.peq.bands.1.gainDb']);
    expect(diffPaths(a, structuredClone(a))).toEqual([]);
  });
});

describe('Store history', () => {
  it('undoes and redoes the side-chain In keys and Mix', () => {
    const { store, clock } = makeStore();
    store.update((d) => (d.mix.channels[0]!.gate.scHpfOn = true), { coalesce: false });
    clock.t += COALESCE_MS * 2;
    store.update((d) => (d.mix.channels[0]!.comp.mix = 40));
    expect(store.undo()).toBe(true);
    expect(store.get().mix.channels[0]!.comp.mix).toBe(100);
    expect(store.get().mix.channels[0]!.gate.scHpfOn).toBe(true);
    expect(store.undo()).toBe(true);
    expect(store.get().mix.channels[0]!.gate.scHpfOn).toBe(false);
    expect(store.redo()).toBe(true);
    expect(store.redo()).toBe(true);
    expect(store.get().mix.channels[0]!.comp.mix).toBe(40);
  });

  it('records mix changes and undoes/redoes them', () => {
    const { store } = makeStore();
    expect(store.canUndo).toBe(false);
    store.update((d) => (d.mix.channels[0]!.preamp.gainDb = 20));
    expect(store.get().mix.channels[0]!.preamp.gainDb).toBe(20);
    expect(store.canUndo).toBe(true);
    expect(store.undo()).toBe(true);
    expect(store.get().mix.channels[0]!.preamp.gainDb).toBe(0);
    expect(store.canUndo).toBe(false);
    expect(store.canRedo).toBe(true);
    expect(store.redo()).toBe(true);
    expect(store.get().mix.channels[0]!.preamp.gainDb).toBe(20);
    expect(store.redo()).toBe(false);
  });

  it('ignores ui and transport changes', () => {
    const { store } = makeStore();
    store.update((d) => (d.ui.selected = 3));
    store.update((d) => (d.transport.playing = true));
    store.update((d) => (d.ui.tab = 'comp'));
    expect(store.canUndo).toBe(false);
    expect(store.undo()).toBe(false);
  });

  it('undo leaves ui and transport alone', () => {
    const { store } = makeStore();
    store.update((d) => {
      d.mix.channels[1]!.fader = 0.2;
      d.ui.selected = 1;
    });
    store.update((d) => (d.transport.playing = true));
    store.undo();
    expect(store.get().mix.channels[1]!.fader).toBe(0);
    expect(store.get().ui.selected).toBe(1);
    expect(store.get().transport.playing).toBe(true);
  });

  it('coalesces a drag on one parameter into one step', () => {
    const { store, clock } = makeStore();
    for (let i = 1; i <= 20; i++) {
      clock.t += 16;
      store.update((d) => (d.mix.channels[0]!.fader = i / 20));
    }
    expect(store.historyLength).toBe(1);
    store.undo();
    expect(store.get().mix.channels[0]!.fader).toBe(0);
    expect(store.canUndo).toBe(false);
  });

  it('starts a new step after the coalesce window or on another parameter', () => {
    const { store, clock } = makeStore();
    store.update((d) => (d.mix.channels[0]!.fader = 0.3));
    clock.t += COALESCE_MS + 1;
    store.update((d) => (d.mix.channels[0]!.fader = 0.6));
    expect(store.historyLength).toBe(2);
    clock.t += 10;
    store.update((d) => (d.mix.channels[1]!.fader = 0.6)); // different path, right away
    expect(store.historyLength).toBe(3);
    store.undo();
    expect(store.get().mix.channels[1]!.fader).toBe(0);
    store.undo();
    expect(store.get().mix.channels[0]!.fader).toBe(0.3);
    store.undo();
    expect(store.get().mix.channels[0]!.fader).toBe(0);
  });

  it('merges overlapping path sets (PEQ point drag: freq, then freq + gain)', () => {
    const { store, clock } = makeStore();
    store.update((d) => (d.mix.channels[0]!.peq.bands[1]!.freq = 500));
    clock.t += 16;
    store.update((d) => {
      d.mix.channels[0]!.peq.bands[1]!.freq = 520;
      d.mix.channels[0]!.peq.bands[1]!.gainDb = 2;
    });
    clock.t += 16;
    store.update((d) => (d.mix.channels[0]!.peq.bands[1]!.gainDb = 3));
    expect(store.historyLength).toBe(1);
  });

  it('coalesce: false never merges with the previous or the next step', () => {
    const { store } = makeStore();
    store.update((d) => (d.mix.channels[0]!.hpf.freq = 200)); // same instant
    store.update((d) => (d.mix.channels[0]!.hpf.freq = 80), { coalesce: false }); // "Reset"
    store.update((d) => (d.mix.channels[0]!.hpf.freq = 120)); // a nudge right after
    expect(store.historyLength).toBe(3);
    store.undo();
    expect(store.get().mix.channels[0]!.hpf.freq).toBe(80);
    store.undo();
    expect(store.get().mix.channels[0]!.hpf.freq).toBe(200);
    store.undo();
    expect(store.get().mix.channels[0]!.hpf.freq).toBe(80);
  });

  it('beginGesture/endGesture groups slow drags into one step', () => {
    const { store, clock } = makeStore();
    store.beginGesture();
    for (let i = 1; i <= 5; i++) {
      clock.t += 1000; // slower than the coalesce window
      store.update((d) => (d.mix.channels[0]!.peq.bands[0]!.gainDb = i));
    }
    store.endGesture();
    clock.t += 1;
    store.update((d) => (d.mix.channels[0]!.peq.bands[0]!.gainDb = 9)); // not part of the gesture
    expect(store.historyLength).toBe(2);
    store.undo();
    expect(store.get().mix.channels[0]!.peq.bands[0]!.gainDb).toBe(5);
    store.undo();
    expect(store.get().mix.channels[0]!.peq.bands[0]!.gainDb).toBe(0);
  });

  it('a new change clears the redo stack', () => {
    const { store, clock } = makeStore();
    store.update((d) => (d.mix.channels[0]!.fader = 0.5));
    store.undo();
    expect(store.canRedo).toBe(true);
    clock.t += 1000;
    store.update((d) => (d.mix.channels[0]!.fader = 0.9));
    expect(store.canRedo).toBe(false);
  });

  it('history: false records nothing', () => {
    const { store } = makeStore();
    store.update((d) => (d.mix.channels[0]!.fader = 0.5), { history: false });
    expect(store.canUndo).toBe(false);
  });

  it('replace() is one undoable step', () => {
    const { store } = makeStore();
    const next = defaultAppState();
    next.mix.channels[4]!.name = 'Kick';
    next.mix.main.fader = 0.5;
    store.replace(next);
    expect(store.historyLength).toBe(1);
    store.undo();
    expect(store.get().mix.channels[4]!.name).toBe('Ch 5');
    expect(store.get().mix.main.fader).toBe(0.75);
  });

  it('keeps at most MAX_HISTORY steps', () => {
    const { store, clock } = makeStore();
    for (let i = 0; i < MAX_HISTORY + 25; i++) {
      clock.t += COALESCE_MS + 1;
      store.update((d) => (d.mix.channels[0]!.preamp.gainDb = (i % 60) + 1));
    }
    expect(store.historyLength).toBe(MAX_HISTORY);
    let n = 0;
    while (store.undo()) n++;
    expect(n).toBe(MAX_HISTORY);
  });

  it('notifies listeners on undo with the previous state', () => {
    const { store } = makeStore();
    const seen: number[] = [];
    store.subscribe((s, prev) => seen.push(prev.mix.channels[0]!.fader, s.mix.channels[0]!.fader));
    store.update((d) => (d.mix.channels[0]!.fader = 0.4));
    store.undo();
    expect(seen).toEqual([0, 0.4, 0.4, 0]);
  });
});
