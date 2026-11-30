import { describe, expect, it } from 'vitest';
import { defaultAppState, defaultChannel } from '../../src/state/model';
import { Store } from '../../src/state/store';
import { installAutosave, newMix, restore, snapshot, type SavedMix } from '../../src/state/persist';
import { applyPreset, WORSHIP_24 } from '../../src/state/presets';

function richState() {
  const st = defaultAppState();
  const c0 = st.mix.channels[0]!;
  c0.name = 'Kick';
  c0.source = 'stem';
  c0.stemId = '01_Kick.wav';
  c0.preamp.gainDb = 30;
  c0.fader = 0.6;
  c0.hpf = { on: true, freq: 90, slope: 24 };
  c0.gate = { ...c0.gate, scHpfOn: true, scHpfFreq: 400, scLpfOn: true, scLpfFreq: 5000 };
  c0.comp = { ...c0.comp, scHpfOn: true, scHpfFreq: 200, mix: 45 };
  st.mix.channels[5]!.source = 'pink';
  st.mix.channels[5]!.fader = 0.5;
  st.mix.main.fader = 0.4;
  st.ui.selected = 5;
  st.ui.layer = 1;
  st.ui.tab = 'comp';
  st.ui.viewMode = 'process';
  return st;
}

describe('snapshot / restore', () => {
  it('round-trips the mix and the ui essentials through JSON', () => {
    const doc = JSON.parse(JSON.stringify(snapshot(richState(), { now: () => new Date('2026-11-30T10:00:00Z') }))) as SavedMix;
    expect(doc.version).toBe(1);
    expect(doc.mix.app).toBe('mixbench');
    expect(doc.mix.stems).toEqual({ '0': '01_Kick.wav' });
    expect(doc.ui).toEqual({ selected: 5, layer: 1, tab: 'comp', viewMode: 'process' });
    const res = restore(doc, defaultAppState(), []);
    const c0 = res.state.mix.channels[0]!;
    expect(c0.name).toBe('Kick');
    expect(c0.preamp.gainDb).toBe(30);
    expect(c0.fader).toBe(0.6);
    expect(c0.hpf).toEqual({ on: true, freq: 90, slope: 24 });
    expect(c0.gate).toMatchObject({ scHpfOn: true, scHpfFreq: 400, scLpfOn: true, scLpfFreq: 5000 });
    expect(c0.comp).toMatchObject({ scHpfOn: true, scHpfFreq: 200, mix: 45 });
    // The stem is not loaded yet: the channel keeps the file name so the last-song cache can attach it.
    expect(c0.source).toBe('stem');
    expect(c0.stemId).toBe('01_Kick.wav');
    expect(res.missingStems).toEqual(['01_Kick.wav']);
    expect(res.state.mix.channels[5]!.source).toBe('pink');
    expect(res.state.mix.main.fader).toBe(0.4);
    expect(res.state.ui).toMatchObject({ selected: 5, layer: 1, tab: 'comp', viewMode: 'process' });
  });
  it('attaches loaded stems by file name', () => {
    const doc = snapshot(richState());
    const res = restore(doc, defaultAppState(), [{ id: '01_Kick.wav#2', fileName: '01_kick.wav', channels: 2 }]);
    expect(res.state.mix.channels[0]!.stemId).toBe('01_Kick.wav#2');
    expect(res.state.mix.channels[0]!.stereo).toBe(true);
    expect(res.missingStems).toEqual([]);
  });
  it('keeps the overview page and still loads saves from before it existed', () => {
    const st = richState();
    st.ui.tab = 'overview';
    const doc = JSON.parse(JSON.stringify(snapshot(st))) as SavedMix;
    expect(doc.ui.tab).toBe('overview');
    expect(restore(doc, defaultAppState(), []).state.ui.tab).toBe('overview');
    // An older save: the ui block names a page from before the overview, or none at all.
    const old = JSON.parse(JSON.stringify(snapshot(richState()))) as Record<string, unknown>;
    expect(restore(old, defaultAppState(), []).state.ui.tab).toBe('comp');
    old['ui'] = { selected: 5, layer: 1 };
    expect(restore(old, defaultAppState(), []).state.ui).toMatchObject({ selected: 5, layer: 1, tab: 'preamp' });
    delete old['ui'];
    expect(restore(old, defaultAppState(), []).state.ui.tab).toBe('preamp');
  });
  it('ignores bad ui fields and clamps values', () => {
    const doc = snapshot(richState()) as unknown as Record<string, unknown>;
    doc['ui'] = { selected: 999, layer: -1, tab: 'nope', viewMode: 'huge' };
    (doc['mix'] as { mix: { channels: { fader: number }[] } }).mix.channels[0]!.fader = 9;
    const res = restore(doc, defaultAppState(), []);
    expect(res.state.ui).toMatchObject({ selected: 0, layer: 0, tab: 'preamp', viewMode: 'balanced' });
    expect(res.state.mix.channels[0]!.fader).toBe(1);
  });
  it('throws on corrupt or foreign documents', () => {
    expect(() => restore(null, defaultAppState())).toThrow();
    expect(() => restore('garbage', defaultAppState())).toThrow();
    expect(() => restore({ version: 1 }, defaultAppState())).toThrow();
    expect(() => restore({ version: 1, mix: { app: 'otherdaw', kind: 'mix' } }, defaultAppState())).toThrow(/not a Mixbench mix/);
    expect(() => restore({ version: 1, mix: { app: 'mixbench', kind: 'scenes' } }, defaultAppState())).toThrow(/scenes/);
  });
});

describe('installAutosave', () => {
  function harness() {
    const store = new Store();
    const writes: SavedMix[] = [];
    let tick: (() => void) | null = null;
    const auto = installAutosave(
      store,
      {},
      {
        write: (d) => (writes.push(d), true),
        setInterval: (fn) => ((tick = fn), 1),
        clearInterval: () => undefined,
        doc: null,
        win: null,
      },
    );
    return { store, writes, auto, tick: () => tick?.() };
  }
  it('writes only after the mix or a saved ui field changed', () => {
    const h = harness();
    h.tick();
    expect(h.writes).toHaveLength(0);
    h.store.update((d) => (d.transport.loop = false));
    h.tick();
    expect(h.writes).toHaveLength(0);
    h.store.update((d) => (d.mix.channels[2]!.fader = 0.3));
    h.store.update((d) => (d.mix.channels[2]!.fader = 0.35));
    h.tick();
    expect(h.writes).toHaveLength(1);
    expect(h.writes[0]!.mix.mix.channels[2]!.fader).toBe(0.35);
    h.tick();
    expect(h.writes).toHaveLength(1);
    h.store.update((d) => (d.ui.tab = 'peq'));
    h.tick();
    expect(h.writes).toHaveLength(2);
    expect(h.writes[1]!.ui.tab).toBe('peq');
    h.store.update((d) => (d.ui.tab = 'overview'));
    h.tick();
    expect(h.writes).toHaveLength(3);
    expect(h.writes[2]!.ui.tab).toBe('overview');
    h.store.update((d) => (d.ui.rta = false));
    expect(h.auto.flush()).toBe(false);
  });
  it('flush writes pending changes once, and stop ends it', () => {
    const h = harness();
    h.store.update((d) => (d.mix.main.fader = 0.2));
    expect(h.auto.flush()).toBe(true);
    expect(h.auto.flush()).toBe(false);
    h.auto.stop();
    h.store.update((d) => (d.mix.main.fader = 0.3));
    h.tick();
    expect(h.writes).toHaveLength(1);
  });
});

describe('newMix', () => {
  it('resets settings to the desk defaults and keeps sources on their channels', () => {
    const st = richState();
    applyPreset(st, WORSHIP_24);
    st.mix.channels[0]!.name = 'Thump';
    st.mix.channels[0]!.color = '#123456';
    st.mix.muteGroups = [];
    st.mix.layers[2]![0] = 40;
    newMix(st);
    const c0 = st.mix.channels[0]!;
    expect(c0.source).toBe('stem');
    expect(c0.stemId).toBe('01_Kick.wav');
    expect(c0.preamp.gainDb).toBe(0);
    expect(c0.hpf).toEqual(defaultChannel(0).hpf);
    expect(c0.fader).toBe(0.75);
    expect(c0.name).toBe(WORSHIP_24.channels[0]!.name);
    expect(c0.color).toBe(WORSHIP_24.channels[0]!.color);
    expect(st.mix.channels[5]!.source).toBe('pink');
    expect(st.mix.channels[5]!.fader).toBe(0.75);
    expect(st.mix.channels[7]!.fader).toBe(0);
    expect(st.mix.main).toEqual({ fader: 0.75, mute: false });
    expect(st.mix.muteGroups.length).toBe(WORSHIP_24.muteGroups.length);
    expect(st.mix.layers[2]![0]).toBeNull();
  });
});

describe('recall safe in the autosave', () => {
  it('restores the saved safe, and the default for saves made before it existed', () => {
    const st = defaultAppState();
    st.mix.recallSafe.preamp = false;
    const doc = JSON.parse(JSON.stringify(snapshot(st))) as SavedMix;
    expect(restore(doc, defaultAppState()).state.mix.recallSafe.preamp).toBe(false);
    delete (doc.mix.mix as { recallSafe?: unknown }).recallSafe;
    expect(restore(doc, st).state.mix.recallSafe.preamp).toBe(true);
  });
});
