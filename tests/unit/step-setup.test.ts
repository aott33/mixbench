// Timed step setups and the run-through protection in the scenario controller.
import { describe, expect, it } from 'vitest';
import { defaultAppState, type AppState } from '../../src/state/model';
import { Store } from '../../src/state/store';
import { applyPreset, WORSHIP_24 } from '../../src/state/presets';
import type { ScenarioState } from '../../src/scenarios/types';
import {
  blockedReason,
  BLOCKED_BY_RUN,
  BLOCKED_BY_SCENARIO,
  endScenario,
  endScenarioKeep,
  endStepSetup,
  isProtected,
  mixToSave,
  protectionOrigin,
  startLessonSetup,
  startScenario,
  startStepSetup,
} from '../../src/scenarios/controller';

const KICK = 0;
const VOX1 = 15;

function deskStore(): Store {
  const st: AppState = defaultAppState();
  applyPreset(st, WORSHIP_24);
  for (const [ch, id] of [[KICK, '01_Kick.wav'], [5, '06_Bass.wav'], [VOX1, '10_LeadVox.wav']] as const) {
    const c = st.mix.channels[ch]!;
    c.source = 'stem';
    c.stemId = id;
    c.fader = 0.75;
    c.preamp.gainDb = 20;
  }
  return new Store(st);
}

const edgy: ScenarioState = {
  id: 'edgy-notes',
  origin: 'course',
  target: VOX1,
  stemId: '10_LeadVox.wav',
  faults: [{ kind: 'dyn-peak', freq: 3000, q: 4, maxGainDb: 7 }],
  room: null,
  seed: 1,
};

describe('step setups', () => {
  it('with nothing running: protects, blocks undo, and on end keeps the fix but takes back what was left as set', () => {
    const store = deskStore();
    store.update((d) => (d.mix.channels[3]!.fader = 0.5)); // an undo step before the event
    startStepSetup(
      store,
      (mix) => {
        mix.channels[KICK]!.preamp.gainDb = 50;
        mix.channels[VOX1]!.mute = true;
      },
      { origin: 'runthrough' },
    );
    expect(isProtected(store)).toBe(true);
    expect(protectionOrigin(store)).toBe('runthrough');
    expect(blockedReason(store)).toBe(BLOCKED_BY_RUN);
    expect(store.canUndo).toBe(false);
    // Autosave never keeps the event.
    expect(mixToSave(store).channels[KICK]!.preamp.gainDb).toBe(20);
    expect(mixToSave(store).channels[VOX1]!.mute).toBe(false);
    store.update((d) => (d.mix.channels[KICK]!.preamp.gainDb = 18)); // the fix
    endStepSetup(store);
    expect(isProtected(store)).toBe(false);
    expect(store.get().mix.channels[KICK]!.preamp.gainDb).toBe(18);
    expect(store.get().mix.channels[VOX1]!.mute).toBe(false); // left as set: taken back
  });

  it('a step with no change still blocks undo', () => {
    const store = deskStore();
    startStepSetup(store, null);
    expect(store.canUndo).toBe(false);
    expect(blockedReason(store)).not.toBeNull();
    endStepSetup(store);
    expect(isProtected(store)).toBe(false);
  });

  it('layers on a running scenario and ends without stopping it', () => {
    const store = deskStore();
    startScenario(store, { state: edgy });
    store.update((d) => (d.mix.channels[KICK]!.preamp.gainDb = 25)); // practice edit before the event
    startStepSetup(store, (mix) => (mix.channels[KICK]!.preamp.gainDb = 45));
    expect(store.get().scenario?.id).toBe('edgy-notes');
    expect(store.canUndo).toBe(false);
    endStepSetup(store);
    expect(store.get().scenario?.id).toBe('edgy-notes');
    expect(store.get().mix.channels[KICK]!.preamp.gainDb).toBe(25); // back to the value just before the event
    expect(blockedReason(store)).toBe(BLOCKED_BY_SCENARIO);
    endScenario(store);
    expect(store.get().mix.channels[KICK]!.preamp.gainDb).toBe(20);
  });

  it('a run-through origin on a lesson setup changes the toast', () => {
    const store = deskStore();
    startLessonSetup(store, (mix) => (mix.channels[KICK]!.preamp.gainDb = 50), { origin: 'runthrough' });
    expect(blockedReason(store)).toBe(BLOCKED_BY_RUN);
  });
});

describe('endScenarioKeep', () => {
  it('stops the scenario and keeps the edits made during it', () => {
    const store = deskStore();
    startScenario(store, { state: edgy }, { origin: 'runthrough' });
    expect(blockedReason(store)).toBe(BLOCKED_BY_RUN);
    store.update((d) => {
      const hm = d.mix.channels[VOX1]!.peq.bands[2]!;
      hm.gainDb = -4;
      hm.freq = 3000;
    });
    endScenarioKeep(store);
    expect(store.get().scenario).toBeNull();
    expect(isProtected(store)).toBe(false);
    expect(store.get().mix.channels[VOX1]!.peq.bands[2]!.gainDb).toBe(-4);
    expect(mixToSave(store)).toBe(store.get().mix);
    expect(blockedReason(store)).toBeNull();
  });

  it('takes out a visible setup the tech left alone', () => {
    const store = deskStore();
    startScenario(store, { state: { ...edgy, id: 'thin-vocal', faults: [] }, setup: (mix) => (mix.channels[VOX1]!.hpf.freq = 250) });
    store.update((d) => (d.mix.channels[KICK]!.fader = 0.6));
    endScenarioKeep(store);
    expect(store.get().mix.channels[VOX1]!.hpf.freq).not.toBe(250);
    expect(store.get().mix.channels[KICK]!.fader).toBe(0.6);
  });

  it('leaves a lesson setup alone', () => {
    const store = deskStore();
    startLessonSetup(store, (mix) => (mix.channels[KICK]!.preamp.gainDb = 50));
    endScenarioKeep(store);
    expect(isProtected(store)).toBe(true);
  });
});
