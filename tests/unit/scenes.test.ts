import { describe, expect, it } from 'vitest';
import { defaultAppState } from '../../src/state/model';
import { exportMix, importMix } from '../../src/state/serialize';
import {
  addScene,
  defaultSceneName,
  deleteScene,
  exportScenes,
  importScenes,
  MAX_SCENES,
  moveScene,
  nextScene,
  overwriteScene,
  readScenesDoc,
  recallMix,
  renameScene,
  sceneDiffers,
  SceneList,
  scenesFileName,
  type Scene,
  type ScenesDoc,
} from '../../src/state/scenes';
import { sceneKeyAction, sceneTimeText } from '../../src/ui/scenes/scenes';
import { Store } from '../../src/state/store';

const NOW = () => new Date('2026-11-30T12:00:00Z');

function mixWith(gain: number) {
  const st = defaultAppState();
  st.mix.channels[0]!.preamp.gainDb = gain;
  st.mix.channels[1]!.source = 'stem';
  st.mix.channels[1]!.stemId = 'Snare.wav';
  return exportMix(st, { now: NOW });
}

function list(seed: Scene[] = [], currentId: string | null = null) {
  const writes: ScenesDoc[] = [];
  const l = new SceneList({ read: () => ({ version: 1, scenes: seed, currentId }), write: (d) => (writes.push(d), true), now: NOW });
  return { l, writes };
}

describe('scene list operations', () => {
  it('names new scenes Scene N without repeats', () => {
    expect(defaultSceneName([])).toBe('Scene 1');
    const a = addScene([], mixWith(1), undefined, NOW)!;
    expect(a.name).toBe('Scene 1');
    expect(a.savedAt).toBe('2026-11-30T12:00:00.000Z');
    const b = addScene([a], mixWith(2), '  ', NOW)!;
    expect(b.name).toBe('Scene 2');
    expect(b.id).not.toBe(a.id);
    const r = renameScene([a, b], a.id, 'Scene 3');
    expect(defaultSceneName(r)).toBe('Scene 4');
    expect(renameScene([a], a.id, '   ')[0]!.name).toBe('Scene 1');
    expect(renameScene([a], a.id, 'x'.repeat(50))[0]!.name).toHaveLength(32);
  });
  it('overwrites, deletes, moves and finds the next scene', () => {
    const a = addScene([], mixWith(1), 'A', NOW)!;
    const b = addScene([a], mixWith(2), 'B', NOW)!;
    const c = addScene([a, b], mixWith(3), 'C', NOW)!;
    const all = [a, b, c];
    const later = () => new Date('2026-11-30T13:00:00Z');
    const ow = overwriteScene(all, b.id, mixWith(9), later);
    expect(ow[1]!.mix.mix.channels[0]!.preamp.gainDb).toBe(9);
    expect(ow[1]!.savedAt).toBe('2026-11-30T13:00:00.000Z');
    expect(ow[0]!.savedAt).toBe(a.savedAt);
    expect(deleteScene(all, b.id).map((s) => s.name)).toEqual(['A', 'C']);
    expect(moveScene(all, c.id, -1).map((s) => s.name)).toEqual(['A', 'C', 'B']);
    expect(moveScene(all, a.id, -1).map((s) => s.name)).toEqual(['A', 'B', 'C']);
    expect(moveScene(all, c.id, 1).map((s) => s.name)).toEqual(['A', 'B', 'C']);
    expect(nextScene(all, null)?.name).toBe('A');
    expect(nextScene(all, a.id)?.name).toBe('B');
    expect(nextScene(all, c.id)).toBeUndefined();
    expect(nextScene([], null)).toBeUndefined();
  });
  it('stops at 50 scenes', () => {
    let scenes: Scene[] = [];
    for (let i = 0; i < MAX_SCENES; i++) scenes = [...scenes, addScene(scenes, mixWith(i), undefined, NOW)!];
    expect(scenes).toHaveLength(50);
    expect(addScene(scenes, mixWith(0), undefined, NOW)).toBeNull();
  });
  it('sceneDiffers ignores PAFL and sees real changes', () => {
    const st = defaultAppState();
    st.mix.channels[0]!.preamp.gainDb = 12;
    const scene = addScene([], exportMix(st), 'S', NOW)!;
    expect(sceneDiffers(st, scene)).toBe(false);
    st.mix.channels[3]!.pafl = true;
    expect(sceneDiffers(st, scene)).toBe(false);
    st.mix.channels[0]!.fader = 0.9;
    expect(sceneDiffers(st, scene)).toBe(true);
  });
});

describe('Preamp recall safe', () => {
  /** A scene with channel 0 at Gain 10 and fader 0.5, and a desk moved on from it. */
  function setup(safe: boolean) {
    const then = defaultAppState();
    then.mix.channels[0]!.preamp = { gainDb: 10, trimDb: 2, pad: false, polarity: false };
    then.mix.channels[0]!.fader = 0.5;
    then.mix.recallSafe.preamp = !safe; // the scene's own safe never matters
    const scene = addScene([], exportMix(then), 'S', NOW)!;
    const desk = defaultAppState();
    desk.mix.recallSafe.preamp = safe;
    desk.mix.channels[0]!.preamp = { gainDb: 30, trimDb: -4, pad: true, polarity: true };
    desk.mix.channels[0]!.fader = 0.9;
    const recalled = importMix(scene.mix, desk).state.mix;
    return { scene, desk, out: recallMix(desk.mix, recalled) };
  }

  it('on: a recall keeps every Preamp and sets everything else', () => {
    const { out } = setup(true);
    expect(out.channels[0]!.preamp).toEqual({ gainDb: 30, trimDb: -4, pad: true, polarity: true });
    expect(out.channels[0]!.fader).toBe(0.5);
    expect(out.recallSafe).toEqual({ preamp: true });
  });

  it('off: a recall sets the Preamp from the scene', () => {
    const { out } = setup(false);
    expect(out.channels[0]!.preamp).toEqual({ gainDb: 10, trimDb: 2, pad: false, polarity: false });
    expect(out.channels[0]!.fader).toBe(0.5);
    expect(out.recallSafe).toEqual({ preamp: false });
  });

  it('store still stores the Preamp', () => {
    const { scene } = setup(true);
    expect(scene.mix.mix.channels[0]!.preamp.gainDb).toBe(10);
  });

  it('the changed marker ignores Preamp only while the safe is on, and never looks at the safe itself', () => {
    const st = defaultAppState();
    const scene = addScene([], exportMix(st), 'S', NOW)!;
    st.mix.channels[0]!.preamp.gainDb = 24;
    st.mix.channels[2]!.preamp.polarity = true;
    expect(sceneDiffers(st, scene)).toBe(false);
    st.mix.recallSafe.preamp = false;
    expect(sceneDiffers(st, scene)).toBe(true);
    st.mix.channels[0]!.preamp.gainDb = 0;
    st.mix.channels[2]!.preamp.polarity = false;
    expect(sceneDiffers(st, scene)).toBe(false); // safe off vs the scene's on: not a change
    st.mix.recallSafe.preamp = true;
    st.mix.channels[0]!.fader = 0.3;
    expect(sceneDiffers(st, scene)).toBe(true);
  });

  it('a recall with the safe on is one undo step and matches the scene afterwards', () => {
    const { scene, desk, out } = setup(true);
    const store = new Store(desk);
    store.update((d) => (d.mix = out), { coalesce: false });
    expect(store.historyLength).toBe(1);
    expect(sceneDiffers(store.get(), scene)).toBe(false);
    store.undo();
    expect(store.get().mix.channels[0]!.fader).toBe(0.9);
    expect(store.get().mix.channels[0]!.preamp.gainDb).toBe(30);
  });
});

describe('SceneList', () => {
  it('persists every change and tracks the current scene', () => {
    const { l, writes } = list();
    expect(l.scenes).toEqual([]);
    const a = l.add(mixWith(1))!;
    expect(l.currentId).toBe(a.id);
    expect(l.current?.name).toBe('Scene 1');
    const b = l.add(mixWith(2), 'Verse')!;
    expect(l.currentId).toBe(b.id);
    expect(l.next).toBeUndefined();
    l.setCurrent(a.id);
    expect(l.next?.id).toBe(b.id);
    l.rename(b.id, 'Chorus');
    expect(l.scenes[1]!.name).toBe('Chorus');
    l.move(b.id, -1);
    expect(l.scenes.map((s) => s.name)).toEqual(['Chorus', 'Scene 1']);
    expect(l.overwrite(a.id, mixWith(5))).toBe(true);
    expect(l.currentId).toBe(a.id);
    expect(l.overwrite('nope', mixWith(5))).toBe(false);
    l.delete(a.id);
    expect(l.currentId).toBeNull();
    expect(l.scenes).toHaveLength(1);
    expect(writes).toHaveLength(7);
    expect(writes.at(-1)).toEqual({ version: 1, scenes: l.scenes, currentId: null });
    let n = 0;
    l.subscribe(() => n++);
    l.setCurrent('nope');
    expect(n).toBe(0);
    l.setCurrent(b.id);
    expect(n).toBe(1);
  });
  it('reads a stored document back, keeping ids and the current pointer', () => {
    const { l } = list();
    const a = l.add(mixWith(1), 'A')!;
    const b = l.add(mixWith(2), 'B')!;
    l.setCurrent(a.id);
    const stored = JSON.parse(JSON.stringify({ version: 1, scenes: l.scenes, currentId: a.id })) as unknown;
    const again = new SceneList({ read: () => stored, write: () => true });
    expect(again.scenes.map((s) => s.id)).toEqual([a.id, b.id]);
    expect(again.currentId).toBe(a.id);
    expect(again.scenes[1]!.mix.mix.channels[0]!.preamp.gainDb).toBe(2);
    expect(again.scenes[1]!.mix.stems).toEqual({ '1': 'Snare.wav' });
  });
  it('survives corrupt storage', () => {
    for (const bad of [null, 'x', 42, { scenes: 'no' }, { scenes: [1, null, { name: 'bare' }] }, { version: 1, scenes: [], currentId: 'ghost' }]) {
      const l = new SceneList({ read: () => bad, write: () => true });
      expect(l.scenes).toEqual([]);
      expect(l.currentId).toBeNull();
    }
    expect(readScenesDoc({ scenes: [{ id: 'k', name: 'Keep', mix: mixWith(1) }], currentId: 'k' }).currentId).toBe('k');
    expect(() => new SceneList({ read: () => { throw new Error('blocked'); }, write: () => true })).toThrow();
  });
  it('addAll takes only what fits', () => {
    const { l } = list();
    for (let i = 0; i < 48; i++) l.add(mixWith(i));
    const extra = [addScene([], mixWith(1), 'x', NOW)!, addScene([], mixWith(2), 'y', NOW)!, addScene([], mixWith(3), 'z', NOW)!];
    expect(l.addAll(extra)).toBe(2);
    expect(l.scenes).toHaveLength(50);
    expect(l.isFull).toBe(true);
    expect(l.add(mixWith(0))).toBeNull();
  });
});

describe('scenes file', () => {
  it('exports and imports, normalising each mix and giving fresh ids', () => {
    const a = addScene([], mixWith(1), 'A', NOW)!;
    const b = addScene([a], mixWith(2), 'B', NOW)!;
    const file = exportScenes([a, b], NOW);
    expect(file).toMatchObject({ app: 'mixbench', kind: 'scenes', version: 1, savedAt: '2026-11-30T12:00:00.000Z' });
    const json = JSON.parse(JSON.stringify(file)) as unknown;
    const res = importScenes(json, MAX_SCENES, NOW);
    expect(res.warnings).toEqual([]);
    expect(res.scenes.map((s) => s.name)).toEqual(['A', 'B']);
    expect(res.scenes[0]!.id).not.toBe(a.id);
    expect(res.scenes[1]!.mix.mix.channels[0]!.preamp.gainDb).toBe(2);
    expect(res.scenes[1]!.mix.stems).toEqual({ '1': 'Snare.wav' });
    expect(res.scenes[0]!.savedAt).toBe(a.savedAt);
    expect(scenesFileName(new Date(2026, 10, 30))).toBe('mixbench-scenes-2026-11-30.json');
  });
  it('carries the side-chain filters and Mix through a scene and back', () => {
    const st = defaultAppState();
    st.mix.channels[2]!.gate = { ...st.mix.channels[2]!.gate, scHpfOn: true, scHpfFreq: 220 };
    st.mix.channels[2]!.comp = { ...st.mix.channels[2]!.comp, scHpfOn: true, scHpfFreq: 140, mix: 30 };
    const scene = addScene([], exportMix(st, { now: NOW }), 'SC', NOW)!;
    const res = importScenes(JSON.parse(JSON.stringify(exportScenes([scene], NOW))) as unknown, MAX_SCENES, NOW);
    const back = importMix(res.scenes[0]!.mix, defaultAppState(), []).state.mix.channels[2]!;
    expect(back.gate).toEqual(st.mix.channels[2]!.gate);
    expect(back.comp).toEqual(st.mix.channels[2]!.comp);
    expect(sceneDiffers(st, res.scenes[0]!)).toBe(false);
  });

  it('rejects foreign files and skips bad entries with warnings', () => {
    expect(() => importScenes(null)).toThrow(/not a Mixbench scenes file/);
    expect(() => importScenes({ app: 'otherdaw', kind: 'scenes' })).toThrow(/not a Mixbench scenes file/);
    expect(() => importScenes({ app: 'mixbench', kind: 'mix' })).toThrow(/mix file, not a scenes file/);
    const res = importScenes({
      app: 'mixbench',
      kind: 'scenes',
      version: 7,
      scenes: [{ name: 'Good', savedAt: 'not a date', mix: mixWith(3) }, { name: 'Bad', mix: { app: 'mixbench', kind: 'mix', version: 1 } }, 'junk', { name: 'NoMix' }],
    }, MAX_SCENES, NOW);
    expect(res.scenes.map((s) => s.name)).toEqual(['Good', 'Bad']);
    expect(res.scenes[0]!.savedAt).toBe('2026-11-30T12:00:00.000Z');
    expect(res.warnings.some((w) => /newer Mixbench/.test(w))).toBe(true);
    expect(res.warnings.some((w) => /2 entries were not a scene/.test(w))).toBe(true);
    // A mix with no mix section still imports (defaults) because importMix repairs it.
    expect(res.scenes[1]!.mix.mix.channels).toHaveLength(defaultAppState().mix.channels.length);
    const noList = importScenes({ app: 'mixbench', kind: 'scenes', version: 1 });
    expect(noList.scenes).toEqual([]);
    expect(noList.warnings).toEqual(['File has no scenes.']);
  });
  it('respects the room left in the list', () => {
    const scenes = [0, 1, 2].map((i) => ({ name: `S${i}`, mix: mixWith(i) }));
    const res = importScenes({ app: 'mixbench', kind: 'scenes', version: 1, scenes }, 2, NOW);
    expect(res.scenes).toHaveLength(2);
    expect(res.warnings[0]).toMatch(/Only 2 more scenes fit/);
    // Clamping happened inside each mix.
    const hot = importScenes({ app: 'mixbench', kind: 'scenes', version: 1, scenes: [{ name: 'Hot', mix: { ...mixWith(0), mix: { ...mixWith(0).mix, channels: [{ preamp: { gainDb: 500 } }] } } }] });
    expect(hot.scenes[0]!.mix.mix.channels[0]!.preamp.gainDb).toBe(60);
  });
  it('a recalled scene mix imports cleanly into the app state', () => {
    const scene = addScene([], mixWith(4), 'S', NOW)!;
    const res = importMix(scene.mix, defaultAppState(), [{ id: 'snare#1', fileName: 'Snare.wav', channels: 1 }]);
    expect(res.state.mix.channels[0]!.preamp.gainDb).toBe(4);
    expect(res.state.mix.channels[1]!.stemId).toBe('snare#1');
    expect(res.missingStems).toEqual([]);
  });
});

describe('scene keys and time text', () => {
  const k = (key: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) =>
    sceneKeyAction({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });
  it('Ctrl/Cmd+S stores, N goes to the next scene, nothing else', () => {
    expect(k('s', { ctrlKey: true })).toBe('store');
    expect(k('S', { metaKey: true })).toBe('store');
    expect(k('s')).toBeNull(); // plain S is PAFL
    expect(k('s', { ctrlKey: true, shiftKey: true })).toBeNull();
    expect(k('n')).toBe('next');
    expect(k('N', { shiftKey: true })).toBeNull();
    expect(k('n', { ctrlKey: true })).toBeNull(); // the browser's new window
    expect(k('n', { altKey: true })).toBeNull();
  });
  it('shows the time today and the date otherwise', () => {
    const now = new Date(2026, 10, 30, 15, 0);
    expect(sceneTimeText(new Date(2026, 10, 30, 14, 2).toISOString(), now)).toMatch(/14:02|2:02/);
    expect(sceneTimeText(new Date(2026, 10, 29, 14, 2).toISOString(), now)).toMatch(/29/);
    expect(sceneTimeText('garbage', now)).toBe('');
  });
});
