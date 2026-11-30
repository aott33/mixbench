import { describe, expect, it } from 'vitest';
import { defaultAppState, type AppState } from '../../src/state/model';
import { Store } from '../../src/state/store';
import { applyPreset, WORSHIP_24 } from '../../src/state/presets';
import { installAutosave, restore, snapshot, type SavedMix } from '../../src/state/persist';
import type { ScenarioState } from '../../src/scenarios/types';
import {
  blockedReason,
  BLOCKED_BY_LESSON,
  BLOCKED_BY_SCENARIO,
  endLessonSetup,
  endScenario,
  isProtected,
  isScenarioRunning,
  mixToSave,
  preScenarioMix,
  startLessonSetup,
  startScenario,
  stateToSave,
} from '../../src/scenarios/controller';

const VOX1 = 15;

function deskStore(): Store {
  const st: AppState = defaultAppState();
  applyPreset(st, WORSHIP_24);
  for (const [ch, id] of [[0, '01_Kick.wav'], [5, '06_Bass.wav'], [VOX1, '10_LeadVox.wav']] as const) {
    const c = st.mix.channels[ch]!;
    c.source = 'stem';
    c.stemId = id;
    c.fader = 0.75;
    c.preamp.gainDb = 20;
  }
  return new Store(st);
}

const thinVocal = (target: number | null = VOX1, stemId: string | null = '10_LeadVox.wav'): ScenarioState => ({
  id: 'thin-vocal',
  origin: 'practice',
  target,
  stemId,
  faults: [],
  room: null,
  seed: 1,
});
const hpf250 = (mix: AppState['mix']): void => {
  mix.channels[VOX1]!.hpf = { on: true, freq: 250, slope: 24 };
};
const flush = (): Promise<void> => new Promise((r) => queueMicrotask(r));

describe('scenario controller', () => {
  it('start sets the scenario, applies the setup with no undo step, and clears history', () => {
    const store = deskStore();
    store.update((d) => (d.mix.channels[0]!.fader = 0.5));
    expect(store.canUndo).toBe(true);
    startScenario(store, { state: thinVocal(), setup: hpf250 });
    const st = store.get();
    expect(isScenarioRunning(st)).toBe(true);
    expect(st.scenario?.id).toBe('thin-vocal');
    expect(st.mix.channels[VOX1]!.hpf).toEqual({ on: true, freq: 250, slope: 24 });
    expect(store.canUndo).toBe(false);
    expect(preScenarioMix(store)?.channels[VOX1]!.hpf.on).toBe(false);
    expect(preScenarioMix(store)?.channels[0]!.fader).toBe(0.5);
  });

  it('end restores the user mix whole, sets scenario null and clears history', () => {
    const store = deskStore();
    startScenario(store, { state: thinVocal(), setup: hpf250 });
    store.update((d) => (d.mix.channels[VOX1]!.hpf.freq = 100));
    store.update((d) => (d.mix.channels[0]!.fader = 0.2));
    endScenario(store);
    const st = store.get();
    expect(st.scenario).toBeNull();
    expect(st.mix.channels[VOX1]!.hpf.on).toBe(false);
    expect(st.mix.channels[0]!.fader).toBe(0.75);
    expect(store.canUndo).toBe(false);
    expect(preScenarioMix(store)).toBeNull();
    expect(isProtected(store)).toBe(false);
  });

  it('undo inside a scenario cannot reach the mix from before the setup', () => {
    const store = deskStore();
    startScenario(store, { state: thinVocal(), setup: hpf250 });
    expect(store.undo()).toBe(false);
    expect(store.get().mix.channels[VOX1]!.hpf.freq).toBe(250);
  });

  it('ends itself when the target channel gets another stem, keeping the new stem', async () => {
    const store = deskStore();
    startScenario(store, { state: thinVocal(), setup: hpf250 });
    store.update((d) => (d.mix.channels[VOX1]!.stemId = 'other.wav'));
    await flush();
    const st = store.get();
    expect(st.scenario).toBeNull();
    expect(st.mix.channels[VOX1]!.stemId).toBe('other.wav');
    expect(st.mix.channels[VOX1]!.hpf.on).toBe(false); // the setup is taken out
  });

  it('ends itself when a new song loads (any stem change), even with no target', async () => {
    const store = deskStore();
    const hot = { ...thinVocal(null, null), id: 'hot-inputs' as const };
    startScenario(store, {
      state: hot,
      setup: (mix) => {
        for (const c of mix.channels) if (c.source === 'stem') c.preamp.gainDb = 50;
      },
    });
    store.update((d) => {
      d.mix.channels[1]!.source = 'stem';
      d.mix.channels[1]!.stemId = 'new_Snare.wav';
    });
    await flush();
    const st = store.get();
    expect(st.scenario).toBeNull();
    expect(st.mix.channels[1]!.stemId).toBe('new_Snare.wav');
    expect(st.mix.channels[0]!.preamp.gainDb).toBe(20);
  });

  it('does not end on ordinary edits', async () => {
    const store = deskStore();
    startScenario(store, { state: thinVocal(), setup: hpf250 });
    store.update((d) => (d.mix.channels[VOX1]!.comp.on = true));
    await flush();
    expect(isScenarioRunning(store.get())).toBe(true);
  });

  it('autosave writes the user mix and never the scenario while one runs', () => {
    const store = deskStore();
    const writes: SavedMix[] = [];
    const auto = installAutosave(store, {}, { write: (d) => (writes.push(d), true), setInterval: () => 0, clearInterval: () => {}, doc: null, win: null, source: () => stateToSave(store) });
    startScenario(store, { state: thinVocal(), setup: hpf250 });
    store.update((d) => (d.mix.channels[VOX1]!.fader = 0.1));
    expect(auto.flush()).toBe(true);
    const doc = JSON.parse(JSON.stringify(writes[0])) as SavedMix;
    expect(JSON.stringify(doc)).not.toContain('thin-vocal');
    const back = restore(doc, defaultAppState(), []);
    expect(back.state.scenario).toBeNull();
    expect(back.state.mix.channels[VOX1]!.hpf.on).toBe(false);
    expect(back.state.mix.channels[VOX1]!.fader).toBe(0.75);
    auto.stop();
  });

  it('stateToSave is the live state when nothing runs', () => {
    const store = deskStore();
    expect(stateToSave(store)).toBe(store.get());
    expect(blockedReason(store)).toBeNull();
  });

  it('guards name what to do', () => {
    const store = deskStore();
    startScenario(store, { state: thinVocal(), setup: hpf250 });
    expect(blockedReason(store)).toBe(BLOCKED_BY_SCENARIO);
    endScenario(store);
    startLessonSetup(store, (mix) => (mix.channels[0]!.preamp.gainDb = 56));
    expect(blockedReason(store)).toBe(BLOCKED_BY_LESSON);
  });
});

describe('lesson setup (hot channel)', () => {
  it('protects autosave and takes only the setup out at the end', () => {
    const store = deskStore();
    startLessonSetup(store, (mix) => (mix.channels[0]!.preamp.gainDb = 56));
    expect(store.get().scenario).toBeNull();
    expect(store.get().mix.channels[0]!.preamp.gainDb).toBe(56);
    store.update((d) => (d.mix.channels[5]!.fader = 0.3)); // the tech's own edit
    const saved = mixToSave(store);
    expect(saved.channels[0]!.preamp.gainDb).toBe(20);
    expect(saved.channels[5]!.fader).toBe(0.3);
    endLessonSetup(store);
    expect(store.get().mix.channels[0]!.preamp.gainDb).toBe(20);
    expect(store.get().mix.channels[5]!.fader).toBe(0.3);
    expect(isProtected(store)).toBe(false);
  });

  it('leaves a gain the tech changed', () => {
    const store = deskStore();
    startLessonSetup(store, (mix) => (mix.channels[0]!.preamp.gainDb = 56));
    store.update((d) => (d.mix.channels[0]!.preamp.gainDb = 30));
    expect(mixToSave(store).channels[0]!.preamp.gainDb).toBe(30);
    endLessonSetup(store);
    expect(store.get().mix.channels[0]!.preamp.gainDb).toBe(30);
  });

  it('endLessonSetup leaves a running scenario alone', () => {
    const store = deskStore();
    startScenario(store, { state: thinVocal(), setup: hpf250 });
    endLessonSetup(store);
    expect(isScenarioRunning(store.get())).toBe(true);
  });
});

describe('restore', () => {
  it('a saved mix (older ones have no scenario) always restores with scenario null', () => {
    const st = defaultAppState();
    const doc = JSON.parse(JSON.stringify(snapshot(st))) as SavedMix;
    const current = defaultAppState();
    current.scenario = thinVocal();
    expect(restore(doc, current, []).state.scenario).toBeNull();
  });
});
