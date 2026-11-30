// Level 5 "Master" checks on fixture state, events, meters and desk (scenes, library).
import { describe, expect, it } from 'vitest';
// levels.ts first: it pulls in level5.ts (which imports it back).
import { LEVELS, lessonById, lessonsOf, lessonTask, type LessonHistory } from '../../src/course/levels';
import {
  backingVocal,
  buildSong1,
  checkHandover,
  checkServiceLayers,
  checkServiceScenes,
  checkSong1,
  checkVocalChain,
  FADER_SHORTCUT_DB,
  HAND_ON_POOL,
  hotGainFor,
  mcChannel,
  pickSoundcheckHot,
  PRECONDITION_CUE,
  RUNTHROUGH_STEPS,
  secondsToOnset,
  selOnLayer,
  serviceScenes,
  songIssue,
  talkIssue,
  walkIssue,
  type Song1Data,
} from '../../src/course/level5';
import type { LessonEvent } from '../../src/course/events';
import type { MeterHistory } from '../../src/course/monitor';
import { advanceRun, BLIND_EXCLUDED, HAND_ON_LIMIT_S, liveLimitS, RUNTHROUGH_FAULT_LIMIT_S, secondsLeft, startRun, withRunLimit, type StepContext } from '../../src/course/steps';
import { defaultAppState, type AppState } from '../../src/state/model';
import { applyPreset, WORSHIP_24 } from '../../src/state/presets';
import { dbToFaderPos } from '../../src/audio/dsp/math';
import { exportMix } from '../../src/state/serialize';
import type { Scene } from '../../src/state/scenes';
import { makeEntry } from '../../src/library/library';
import type { LibraryEntry } from '../../src/library/model';
import { resetProcessing } from '../../src/state/clipboard';

const KICK = 0, SNARE = 1, BASS = 5, VOX1 = 15, VOX2 = 16, MC = 19;
const STEMS = [KICK, SNARE, BASS, VOX1, VOX2];

function desk(stems: number[] = STEMS, playing = true): AppState {
  const st = defaultAppState();
  applyPreset(st, WORSHIP_24);
  for (const id of stems) {
    const c = st.mix.channels[id]!;
    c.source = 'stem';
    c.stemId = `${id}.wav`;
    c.fader = dbToFaderPos(0);
  }
  st.mix.channels[MC]!.fader = dbToFaderPos(0);
  st.transport.playing = playing;
  st.transport.duration = 200;
  return st;
}

interface FakeOpts {
  peaks?: Record<number, number>;
  span?: number;
  change?: Record<number, number>;
  inputChange?: Record<number, number>;
  played?: (sinceMs: number) => number;
}
function meters(o: FakeOpts = {}): MeterHistory {
  const span = o.span ?? 10;
  return {
    maxPeak: (ch) => o.peaks?.[ch] ?? -Infinity,
    hitPk: (ch) => (o.peaks?.[ch] ?? -Infinity) >= 15,
    span: (s) => Math.min(s, span),
    framesIn: () => [],
    framesSeconds: () => 0,
    medianGr: () => NaN,
    levelDb: () => -Infinity,
    bandLevelDb: () => -Infinity,
    lastChangeMs: (ch) => o.change?.[ch] ?? -Infinity,
    lastInputChangeMs: (ch) => o.inputChange?.[ch] ?? -Infinity,
    playedSince: o.played ?? (() => span),
  };
}

const hist = (events: LessonEvent[] = [], desk: Partial<NonNullable<LessonHistory['desk']>> = {}, extra: Partial<LessonHistory> = {}): LessonHistory => ({
  events,
  target: null,
  desk: { scenes: desk.scenes ?? [], currentSceneId: desk.currentSceneId ?? null, library: desk.library ?? [] },
  ...extra,
});

const stepCtx = (o: Partial<StepContext> = {}): StepContext => ({
  index: 0,
  id: '',
  phase: 'live',
  sinceArmed: [],
  sinceFired: [],
  firedMs: 1000,
  elapsedS: 0,
  misses: 0,
  data: undefined,
  runData: {},
  ...o,
});

// ---- course data -----------------------------------------------------------------

describe('Level 5 data', () => {
  it('has five lessons in the approved order and a summary', () => {
    expect(lessonsOf(5).map((l) => l.id)).toEqual(['l5-service-layers', 'l5-vocal-chain', 'l5-service-scenes', 'l5-sunday-run', 'l5-hand-on']);
    expect(LEVELS.find((l) => l.level === 5)?.summary).toBe('A Sunday run-through: layers, libraries, scenes, a timed service, training the next tech.');
  });

  it('keeps intros to three lines, with no exclamation marks, and fills every {ch}', () => {
    const st = desk();
    for (const l of lessonsOf(5)) {
      expect(l.intro.split('\n').length).toBeLessThanOrEqual(3);
      expect(l.intro + l.task).not.toMatch(/!/);
      expect(lessonTask(l, st)).not.toContain('{ch}');
      for (const s of l.steps ?? []) expect(s.task).not.toMatch(/!/);
    }
    expect(lessonTask(lessonById('l5-vocal-chain')!, st)).toBe(
      'Store VOX 1 in the Channel library and its Comp in the Comp library, Reset VOX 1, recall your entry, set Gain, then recall your Comp on VOX 2.',
    );
  });

  it('run-through: six timed steps that fail on a miss; hand it on: blind, pool without Boomy room', () => {
    const run = lessonById('l5-sunday-run')!;
    expect(run.runthrough).toBe(true);
    expect(run.steps?.map((s) => s.label)).toEqual(['Soundcheck', 'Store the fix', 'Walk-in', 'Song 1', 'Talk', 'Song 2']);
    expect(run.steps?.every((s) => s.limitS !== undefined && s.onMiss === 'fail')).toBe(true);
    expect(RUNTHROUGH_STEPS.find((s) => s.id === 'song-1')?.limitS).toBe(RUNTHROUGH_FAULT_LIMIT_S);
    const hand = lessonById('l5-hand-on')!;
    expect(hand.blind).toBe(true);
    expect(hand.scenarioPool).toEqual(HAND_ON_POOL);
    for (const id of BLIND_EXCLUDED) expect(HAND_ON_POOL).not.toContain(id);
    expect(hand.steps?.[0]?.limitS).toBe(HAND_ON_LIMIT_S);
    expect(hand.steps?.[0]?.onMiss).toBe('fail');
  });
});

// ---- lesson 1 ---------------------------------------------------------------------

describe('Layers for the service', () => {
  const m = meters();
  const withLayer = (slots: (number | null)[], layer = 2): AppState => {
    const st = desk();
    st.mix.layers[layer] = [...slots, ...Array<null>(24 - slots.length).fill(null)];
    return st;
  };

  it('asks for a layer C to F that holds the lead vocal', () => {
    expect(checkServiceLayers(desk(), m, hist()).hint).toBe('Open Setup > Layers, press layer key C and put VOX 1 on a strip.');
  });

  it('offers the copy shortcut while the layer holds only VOX 1 and MC, then counts what is missing', () => {
    expect(checkServiceLayers(withLayer([VOX1, MC]), m, hist()).hint).toBe('Copy layer on A, Paste layer on C, then move strips.');
    expect(checkServiceLayers(withLayer([KICK, VOX1, MC], 4), m, hist()).hint).toBe('3 channels with a song are not on layer E yet.');
  });

  it('needs MC on the layer, next to VOX 1 in one bank of 8', () => {
    expect(checkServiceLayers(withLayer([KICK, SNARE, BASS, VOX1, VOX2]), m, hist()).hint).toBe('Put MC on layer C.');
    expect(checkServiceLayers(withLayer([KICK, SNARE, BASS, VOX1, VOX2, MC]), m, hist()).hint).toMatch(/next to each other in one bank of 8/);
    // Slots 8 and 9 (strips 8 and 9) straddle banks 1 and 2: not neighbours.
    const split = withLayer([KICK, SNARE, BASS, VOX2, null, null, null, VOX1, MC]);
    expect(checkServiceLayers(split, m, hist()).hint).toMatch(/one bank of 8/);
  });

  it('passes after a layer key to that layer and Sel on VOX 1 there', () => {
    const st = withLayer([KICK, SNARE, BASS, VOX2, VOX1, MC]);
    st.ui.layer = 2;
    expect(checkServiceLayers(st, m, hist([{ type: 'sel', ch: VOX1 }])).hint).toBe('Press layer key C, then Sel on VOX 1.');
    expect(checkServiceLayers(st, m, hist([{ type: 'sel', ch: VOX1 }, { type: 'layer', layer: 2 }])).done).toBe(false);
    expect(checkServiceLayers(st, m, hist([{ type: 'layer', layer: 2 }, { type: 'sel', ch: VOX1 }])).done).toBe(true);
    st.ui.layer = 0;
    expect(checkServiceLayers(st, m, hist([{ type: 'layer', layer: 2 }, { type: 'sel', ch: VOX1 }])).done).toBe(false);
  });

  it('selOnLayer tracks the layer the surface was on at each Sel', () => {
    expect(selOnLayer([{ type: 'layer', layer: 3 }, { type: 'layer', layer: 0 }, { type: 'sel', ch: 15 }], 3, 15)).toBe(false);
    expect(selOnLayer([{ type: 'layer', layer: 3 }, { type: 'sel', ch: 15 }], 3, 15)).toBe(true);
  });
});

// ---- lesson 2 ---------------------------------------------------------------------

describe('Your vocal chain', () => {
  const chainDesk = (): AppState => {
    const st = desk();
    const c = st.mix.channels[VOX1]!;
    c.hpf = { on: true, freq: 100, slope: 18 };
    c.comp.on = true;
    c.comp.ratio = 3;
    c.comp.thresholdDb = -20;
    c.peq.bands[2]!.gainDb = -3;
    c.preamp.gainDb = 20;
    return st;
  };
  const st0 = chainDesk();
  const E = makeEntry('channel', 'My vocal', st0.mix.channels[VOX1]!, { id: 'E' });
  const C = makeEntry('comp', 'Vocal comp', st0.mix.channels[VOX1]!, { id: 'C' });
  const lib: LibraryEntry[] = [E, C];
  const stored: LessonEvent[] = [
    { type: 'lib-store', kind: 'channel', entryId: 'E', ch: VOX1 },
    { type: 'lib-store', kind: 'comp', entryId: 'C', ch: VOX1 },
  ];
  /** The desk after Reset and a recall of E (Preamp left at 0), with a gain of `gain`. */
  const recalledDesk = (gain = 20): AppState => {
    const st = chainDesk();
    const c = st.mix.channels[VOX1]!;
    resetProcessing(c);
    if (E.kind === 'channel') {
      c.hpf = structuredClone(E.data.hpf);
      c.gate = structuredClone(E.data.gate);
      c.peq = structuredClone(E.data.peq);
      c.comp = structuredClone(E.data.comp);
      c.pan = E.data.pan;
    }
    c.preamp.gainDb = gain;
    if (C.kind === 'comp') st.mix.channels[VOX2]!.comp = structuredClone(C.data.comp);
    return st;
  };
  const full: LessonEvent[] = [
    ...stored,
    { type: 'reset', ch: VOX1 },
    { type: 'lib-recall', kind: 'channel', entryId: 'E', ch: VOX1, factory: false },
    { type: 'lib-recall', kind: 'comp', entryId: 'C', ch: VOX2, factory: false },
  ];
  const good = meters({ peaks: { [VOX1]: 6 } });

  it('walks the chain in order: store, comp entry, reset, recall, gain, comp on VOX 2', () => {
    expect(checkVocalChain(chainDesk(), good, hist([], { library: lib })).hint).toBe('Open Preamp or HPF on VOX 1, press Library and Store new.');
    expect(checkVocalChain(chainDesk(), good, hist([stored[0]!], { library: [E] })).hint).toBe('On the Comp page press Lib, then Store new.');
    expect(checkVocalChain(chainDesk(), good, hist(stored, { library: lib })).hint).toMatch(/^Press Reset, then Sel on VOX 1/);
    expect(checkVocalChain(recalledDesk(), good, hist(full.slice(0, 3), { library: lib })).hint).toBe('Open Library on VOX 1 and Recall your entry.');
    expect(checkVocalChain(recalledDesk(), good, hist(full.slice(0, 4), { library: lib })).hint).toBe('Sel VOX 2, open Comp, press Lib and Recall your Comp entry.');
    expect(checkVocalChain(recalledDesk(), good, hist(full, { library: lib })).done).toBe(true);
  });

  it('wants HPF 80 to 150 Hz and the Comp in on the stored entry', () => {
    const st = desk();
    const bad = makeEntry('channel', 'Flat', st.mix.channels[VOX1]!, { id: 'E' });
    expect(checkVocalChain(st, good, hist(stored, { library: [bad, C] })).hint).toBe('Your entry has no HPF at 80 to 150 Hz or no Comp in. Set them, then Overwrite.');
  });

  it('a reset from before the store does not count; a deleted entry does not count', () => {
    const early: LessonEvent[] = [{ type: 'reset', ch: VOX1 }, ...stored];
    expect(checkVocalChain(chainDesk(), good, hist(early, { library: lib })).hint).toMatch(/^Press Reset/);
    expect(checkVocalChain(chainDesk(), good, hist(stored, { library: [C] })).hint).toMatch(/Store new/);
  });

  it('VOX 1 must still match the entry', () => {
    const st = recalledDesk();
    st.mix.channels[VOX1]!.peq.bands[1]!.gainDb = 4;
    expect(checkVocalChain(st, good, hist(full, { library: lib })).hint).toBe('VOX 1 no longer matches your entry. Recall it again.');
  });

  it('judges Gain on what played since the last input change: 0 to +12, no Pk', () => {
    expect(checkVocalChain(recalledDesk(0), meters({ peaks: { [VOX1]: -12 } }), hist(full, { library: lib })).hint).toBe(
      'Raise Gain on VOX 1. The recall left Preamp alone, so it is back at 0.',
    );
    expect(checkVocalChain(recalledDesk(40), meters({ peaks: { [VOX1]: 16 } }), hist(full, { library: lib })).hint).toBe('Lower Gain on VOX 1; it is over +12.');
    expect(checkVocalChain(recalledDesk(), meters({ peaks: { [VOX1]: 6 }, played: () => 1 }), hist(full, { library: lib })).hint).toBe('Keep playing a few seconds.');
    const stopped = recalledDesk();
    stopped.transport.playing = false;
    expect(checkVocalChain(stopped, good, hist(full, { library: lib })).hint).toBe('Press Play.');
  });

  it('skips the VOX 2 step when there is no backing vocal', () => {
    const st = recalledDesk();
    st.mix.channels[VOX2]!.source = 'none';
    st.mix.channels[VOX2]!.stemId = null;
    expect(backingVocal(st)).toBeNull();
    expect(checkVocalChain(st, good, hist(full.slice(0, 4), { library: lib })).done).toBe(true);
  });
});

// ---- lesson 3 and the run-through rules ------------------------------------------------

function scene(id: string, name: string, st: AppState): Scene {
  return { id, name, savedAt: '2026-11-29T10:00:00.000Z', mix: exportMix(st) };
}
const FX_GROUP = 2, BAND_GROUP = 1;
function walkDesk(): AppState {
  const st = desk();
  st.mix.channels[VOX1]!.mute = true;
  st.mix.channels[VOX2]!.mute = true;
  st.mix.muteGroups[FX_GROUP]!.on = true;
  return st;
}
function songDesk(): AppState {
  const st = desk();
  st.mix.channels[VOX1]!.fxSendDb = -12;
  return st;
}
function talkDesk(): AppState {
  const st = desk();
  st.mix.muteGroups[BAND_GROUP]!.on = true;
  st.mix.channels[VOX1]!.mute = true;
  st.mix.channels[VOX2]!.mute = true;
  st.mix.muteGroups[FX_GROUP]!.on = true;
  return st;
}
const threeScenes = (): Scene[] => [scene('w', 'Walk-in', walkDesk()), scene('s', 'Song', songDesk()), scene('t', 'Talk', talkDesk())];
const storeAll: LessonEvent[] = [
  { type: 'scene-store', id: 'w', name: 'Walk-in' },
  { type: 'scene-store', id: 's', name: 'Song' },
  { type: 'scene-store', id: 't', name: 'Talk' },
];
const recallAll: LessonEvent[] = [
  { type: 'scene-recall', id: 'w', name: 'Walk-in' },
  { type: 'scene-recall', id: 'x', name: 'Other' },
  { type: 'scene-recall', id: 's', name: 'Song' },
  { type: 'scene-recall', id: 't', name: 'Talk' },
];

describe('service rules', () => {
  const r = (st: AppState) => ({ stems: STEMS, vocals: [VOX1, VOX2], band: [KICK, SNARE, BASS], lead: VOX1, mc: mcChannel(st) });

  it('Walk-in: vocals muted, FX muted, some band open', () => {
    expect(walkIssue(walkDesk().mix, r(desk()))).toBeNull();
    expect(walkIssue(desk().mix, r(desk()))).toBe('vocal');
    const noFx = walkDesk();
    noFx.mix.muteGroups[FX_GROUP]!.on = false;
    expect(walkIssue(noFx.mix, r(desk()))).toBe('fx');
    noFx.mix.fx.returnMute = true; // the return's own mute counts here
    expect(walkIssue(noFx.mix, r(desk()))).toBeNull();
    const band = walkDesk();
    band.mix.muteGroups[BAND_GROUP]!.on = true;
    expect(walkIssue(band.mix, r(desk()))).toBe('band');
  });

  it('Song: nothing muted, FX open, a send and the fader in range on VOX 1', () => {
    expect(songIssue(songDesk().mix, r(desk()))).toBeNull();
    expect(songIssue(desk().mix, r(desk()))).toBe('send');
    const low = songDesk();
    low.mix.channels[VOX1]!.fader = dbToFaderPos(-20);
    expect(songIssue(low.mix, r(desk()))).toBe('fader');
    const grp = songDesk();
    grp.mix.muteGroups[0]!.on = true; // VOX group
    expect(songIssue(grp.mix, r(desk()))).toBe('muted');
  });

  it('Talk: every stem muted, FX muted by a group, MC open; the VOX group takes MC with it', () => {
    expect(talkIssue(talkDesk().mix, r(desk()))).toBeNull();
    const own = talkDesk();
    own.mix.muteGroups[FX_GROUP]!.on = false;
    own.mix.fx.returnMute = true;
    expect(talkIssue(own.mix, r(desk()))).toBe('fx');
    const vox = talkDesk();
    vox.mix.muteGroups[0]!.on = true;
    expect(talkIssue(vox.mix, r(desk()))).toBe('mc');
    const open = talkDesk();
    open.mix.channels[VOX2]!.mute = false;
    expect(talkIssue(open.mix, r(desk()))).toBe('open');
  });

  it('finds the scenes by name, first match in list order', () => {
    const s = serviceScenes([scene('a', 'Song 1', desk()), scene('b', 'Walk in', desk()), scene('c', 'Sermon', desk()), scene('d', 'Song 2', desk())]);
    expect([s.walk?.id, s.song?.id, s.talk?.id]).toEqual(['b', 'a', 'c']);
  });
});

describe('Scenes for the service', () => {
  const st = desk();
  const m = meters();

  it('passes with three good scenes stored, in order, recalled in order', () => {
    expect(checkServiceScenes(st, m, hist([...storeAll, ...recallAll], { scenes: threeScenes() })).done).toBe(true);
  });

  it('names what is still to store, and wants each stored in this lesson', () => {
    expect(checkServiceScenes(st, m, hist([], { scenes: [] })).hint).toBe('Open the Scenes screen and press Store, then Rename. Walk-in, Song and Talk still to go.');
    expect(checkServiceScenes(st, m, hist([], { scenes: threeScenes().slice(0, 2) })).hint).toMatch(/Talk still to go/);
    expect(checkServiceScenes(st, m, hist(storeAll.slice(0, 2), { scenes: threeScenes() })).hint).toMatch(/^Select Talk and press Overwrite/);
  });

  it('checks each scene against its rules', () => {
    const bad = threeScenes();
    bad[0] = scene('w', 'Walk-in', desk());
    expect(checkServiceScenes(st, m, hist(storeAll, { scenes: bad })).hint).toBe('Walk-in has a vocal open. Set it, then Overwrite.');
    const noSend = threeScenes();
    noSend[1] = scene('s', 'Song', desk());
    expect(checkServiceScenes(st, m, hist(storeAll, { scenes: noSend })).hint).toBe('Song has no reverb on VOX 1; set its FX Send. Set it, then Overwrite.');
    const vox = talkDesk();
    vox.mix.muteGroups[0]!.on = true;
    const t = threeScenes();
    t[2] = scene('t', 'Talk', vox);
    expect(checkServiceScenes(st, m, hist(storeAll, { scenes: t })).hint).toBe('Talk needs MC up and unmuted. Set it, then Overwrite.');
  });

  it('wants the list order Walk-in, Song, Talk, then recalls after the stores in that order', () => {
    const s = threeScenes();
    expect(checkServiceScenes(st, m, hist(storeAll, { scenes: [s[1]!, s[0]!, s[2]!] })).hint).toBe('Use Up and Down so the list runs Walk-in, Song, Talk.');
    expect(checkServiceScenes(st, m, hist([...recallAll, ...storeAll], { scenes: s })).hint).toBe('Recall Walk-in, then press N for each next part.');
    const outOfOrder: LessonEvent[] = [recallAll[2]!, recallAll[0]!, recallAll[3]!];
    expect(checkServiceScenes(st, m, hist([...storeAll, ...outOfOrder], { scenes: s })).done).toBe(false);
  });
});

// ---- lesson 4 ---------------------------------------------------------------------

describe('Sunday run-through', () => {
  const lesson = lessonById('l5-sunday-run')!;
  const step = (id: string) => RUNTHROUGH_STEPS.find((s) => s.id === id)!;

  it('will not start without the three scenes', () => {
    const h = hist([], { scenes: [] }, { step: stepCtx({ phase: 'armed' }) });
    expect(lesson.check(desk(), meters(), h)).toEqual({ done: false, cue: PRECONDITION_CUE });
    const ok = hist([], { scenes: threeScenes() }, { step: stepCtx({ phase: 'armed' }) });
    expect(lesson.check(desk(), meters(), ok).cue).toBe('Recall Song on the Scenes screen.');
  });

  it('soundcheck fires on a Song recall and heats two band stems over Pk', () => {
    const sc = step('soundcheck');
    const h = (ev: LessonEvent[]) => hist([], { scenes: threeScenes() }, { step: stepCtx({ phase: 'armed', sinceArmed: ev }) });
    expect(sc.when!(desk(), meters(), h([recallAll[0]!]))).toBe(false);
    expect(sc.when!(desk(), meters(), h([recallAll[2]!]))).toBe(true);
    let k = 0;
    const seq = [0.9, 0.1];
    expect(pickSoundcheckHot(desk(), () => seq[k++]!)).toEqual([KICK, BASS]);
    expect(hotGainFor(-24)).toBe(24); // a stem at -6 on the meter goes to +18
    expect(hotGainFor(null)).toBe(24);
    const eff = sc.enter!({ state: desk(), engine: { inputPeakAtUnityDb: () => -30 }, history: h([]), rnd: () => 0 })!;
    const mix = desk().mix;
    eff.mix!(mix);
    const hot = (eff.data as { hot: number[] }).hot;
    expect(hot).toHaveLength(2);
    for (const id of hot) {
      expect([KICK, SNARE, BASS]).toContain(id);
      expect(mix.channels[id]!.preamp.gainDb).toBe(30);
    }
  });

  it('soundcheck passes with every stem at -6 to +12, no Pk, faders in range', () => {
    const sc = step('soundcheck');
    const peaks = Object.fromEntries(STEMS.map((id) => [id, 4]));
    expect(sc.check(desk(), meters({ peaks }), hist()).done).toBe(true);
    expect(sc.check(desk(), meters({ peaks: { ...peaks, [BASS]: 18 } }), hist()).hint).toBe('Bass is hitting Pk; lower its Gain.');
    expect(sc.check(desk(), meters({ peaks: { ...peaks, [KICK]: -10 } }), hist()).hint).toBe('Kick peaks below -6; raise its Gain.');
    expect(sc.check(desk(STEMS, false), meters({ peaks }), hist()).hint).toBe('Press Play.');
  });

  it('store wants a store over Song after the step fired', () => {
    const s = step('store');
    const h = (ev: LessonEvent[]) => hist([], { scenes: threeScenes() }, { step: stepCtx({ sinceFired: ev }) });
    expect(s.check(desk(), meters(), h([storeAll[0]!])).done).toBe(false);
    expect(s.check(desk(), meters(), h([storeAll[1]!])).done).toBe(true);
  });

  it('walk-in wants the recall, the song playing and the Walk-in rules live', () => {
    const s = step('walk-in');
    const h = (ev: LessonEvent[]) => hist([], { scenes: threeScenes() }, { step: stepCtx({ sinceFired: ev }) });
    expect(s.check(walkDesk(), meters(), h([])).hint).toBe('Recall Walk-in.');
    expect(s.check(desk(), meters(), h([recallAll[0]!])).hint).toBe('A vocal is still open.');
    expect(s.check(walkDesk(), meters(), h([recallAll[0]!])).done).toBe(true);
  });

  it('talk holds 3 s within 20 s; Song 2 holds 20 s with nothing muted and no Pk', () => {
    const t = step('talk');
    expect([t.limitS, t.holdS, t.clock]).toEqual([23, 3, 'wall']);
    expect(t.check(talkDesk(), meters(), hist()).done).toBe(true);
    expect(t.check(desk(), meters(), hist()).hint).toBe('Recall Talk, or use the mute group keys.');
    const s2 = step('song-2');
    expect(s2.holdS).toBe(20);
    const h = (ev: LessonEvent[]) => hist([], { scenes: threeScenes() }, { step: stepCtx({ sinceFired: ev }) });
    expect(s2.check(songDesk(), meters(), h([])).hint).toBe('Recall Song.');
    expect(s2.check(talkDesk(), meters(), h([recallAll[2]!])).hint).toBe('A channel is still muted from the talk.');
    expect(s2.check(songDesk(), meters({ peaks: { [SNARE]: 16 } }), h([recallAll[2]!])).hint).toBe('Snare is hitting Pk.');
    expect(s2.check(songDesk(), meters(), h([recallAll[2]!])).done).toBe(true);
  });

  it('times the Song 1 fault from its onset on a looping song', () => {
    expect(secondsToOnset(10, 80, 200)).toBe(70);
    expect(secondsToOnset(150, 80, 200)).toBe(130);
    expect(secondsToOnset(NaN, 80, 200)).toBe(80);
    const env = { state: desk(), engine: {}, history: hist(), rnd: () => 0.5, positionS: 150 };
    const built = buildSong1(env, 12345)!;
    expect(built.state.room).toBeNull();
    expect(built.state.faults[0]!.fromS).toBe(80);
    expect(built.data.toOnsetS).toBe(130);
    expect([VOX1, BASS]).toContain(built.data.target);
    expect(built.state.id).toBe(built.data.kind === 'vocal' ? 'edgy-notes' : 'boomy-room');
    // Both kinds show up across seeds; never values in the data the panel sees.
    const kinds = new Set(Array.from({ length: 20 }, (_, i) => buildSong1(env, i + 1)!.data.kind));
    expect(kinds).toEqual(new Set(['vocal', 'bass']));
    const eff = step('song-1').enter!(env)!;
    expect(eff.limitS).toBe((eff.data as Song1Data).toOnsetS + RUNTHROUGH_FAULT_LIMIT_S);
  });

  describe('Song 1 check', () => {
    const base = (kind: 'vocal' | 'bass'): Song1Data => ({
      kind,
      target: kind === 'vocal' ? VOX1 : BASS,
      fromS: 80,
      toOnsetS: 20,
      startFaderDb: 0,
      startMute: desk().mix.channels.map(() => false),
      startFaderDbs: desk().mix.channels.map(() => 0),
    });
    const ctx = { target: VOX1, phrases: null, startMute: [], startFaderDb: [] };
    const h = (data: Song1Data, elapsedS: number) => hist([], {}, { step: stepCtx({ data, elapsedS, firedMs: 1000 }), scenario: { ...ctx, target: data.target }, scenarioReady: true });
    const edgyFix = (st: AppState): AppState => {
      const c = st.mix.channels[VOX1]!;
      c.peq.on = true;
      c.peq.bands[2] = { ...c.peq.bands[2]!, freq: 3200, gainDb: -4, q: 4 };
      return st;
    };
    // Changed at fire + 25 playing seconds (5 s after the onset): elapsed 30, played since the change 5.
    const after = meters({ change: { [VOX1]: 26_000, [BASS]: 26_000 }, played: () => 5 });

    it('waits for the onset, then hints by time without naming the fault', () => {
      expect(checkSong1(desk(), meters(), h(base('vocal'), 10)).hint).toBe('Keep playing. Listen to the mix as a whole.');
      expect(checkSong1(desk(), meters(), h(base('vocal'), 25)).hint).toBe('Something changed partway through the song. What stands out now?');
      expect(checkSong1(desk(), meters(), h(base('vocal'), 55)).hint).toBe('PAFL the lead vocal, then the bass. Open PEQ with RTA on.');
    });

    it('a cut from before the onset does not pass; the same cut after it does', () => {
      const before = meters({ change: { [VOX1]: 500 }, played: () => 30 }); // before the step fired
      expect(checkSong1(edgyFix(desk()), before, h(base('vocal'), 30)).done).toBe(false);
      const early = meters({ change: { [VOX1]: 5000 }, played: () => 25 }); // after firing, 5 s into the clean part
      expect(checkSong1(edgyFix(desk()), early, h(base('vocal'), 30)).done).toBe(false);
      expect(checkSong1(edgyFix(desk()), after, h(base('vocal'), 30)).done).toBe(true);
    });

    it('edgy: the scenario hint after a wrong move', () => {
      const st = desk();
      st.mix.channels[VOX1]!.peq.on = true;
      st.mix.channels[VOX1]!.peq.bands[2] = { ...st.mix.channels[VOX1]!.peq.bands[2]!, freq: 3200, gainDb: -4, q: 0.7 };
      expect(checkSong1(st, after, h(base('vocal'), 30)).hint).toBe('The HM cut is too wide; narrow the Width to 1/2 oct or less.');
    });

    it('boomy: a 3 dB cut in 100 to 250 Hz on the bass, no HPF rule', () => {
      const st = desk();
      const c = st.mix.channels[BASS]!;
      c.peq.on = true;
      expect(checkSong1(st, after, h(base('bass'), 30)).hint).toBe('Bass needs a cut of at least 3 dB; deepen the Gain.');
      c.peq.bands[1] = { ...c.peq.bands[1]!, freq: 400, gainDb: -6 };
      expect(checkSong1(st, after, h(base('bass'), 30)).hint).toBe('The Bass cut is above 250 Hz; move the Freq lower.');
      c.peq.bands[1] = { ...c.peq.bands[1]!, freq: 160, gainDb: -5 };
      expect(checkSong1(st, after, h(base('bass'), 30)).done).toBe(true);
    });

    it('no shortcut: muting or pulling the target, pulling the band, or a Pk', () => {
      const muted = edgyFix(desk());
      muted.mix.channels[VOX1]!.mute = true;
      expect(checkSong1(muted, after, h(base('vocal'), 30)).hint).toBe('VOX 1 is muted. Fix the sound with PEQ, not the mute.');
      const pulled = edgyFix(desk());
      pulled.mix.channels[VOX1]!.fader = dbToFaderPos(-(FADER_SHORTCUT_DB + 2));
      expect(checkSong1(pulled, after, h(base('vocal'), 30)).hint).toMatch(/fader moved more than 6 dB/);
      const band = edgyFix(desk());
      band.mix.channels[KICK]!.mute = true;
      expect(checkSong1(band, after, h(base('vocal'), 30)).hint).toBe('Keep the band up. A channel is muted.');
      const pk = meters({ change: { [VOX1]: 26_000 }, played: () => 5, peaks: { [SNARE]: 16 } });
      expect(checkSong1(edgyFix(desk()), pk, h(base('vocal'), 30)).hint).toBe('Snare is hitting Pk; lower its Gain.');
    });

    it('waits for Play and for the scenario to be ready', () => {
      expect(checkSong1(desk(STEMS, false), meters(), h(base('vocal'), 30)).hint).toBe('Press Play.');
      const notReady = { ...h(base('vocal'), 30), scenarioReady: false };
      expect(checkSong1(desk(), meters(), notReady).hint).toBe('Preparing...');
      // A desk with neither a lead vocal nor a bass gets no fault: the step just passes.
      expect(checkSong1(desk(), meters(), hist([], {}, { step: stepCtx() })).done).toBe(true);
    });
  });
});

// ---- lesson 5 ---------------------------------------------------------------------

describe('Hand it on: the handover pack', () => {
  const st = desk();
  const E = makeEntry('channel', 'My vocal', st.mix.channels[VOX1]!, { id: 'E' });
  const C = makeEntry('comp', 'Comp', st.mix.channels[VOX1]!, { id: 'C' });
  const sceneEx: LessonEvent = { type: 'scene-export', names: ['Walk-in', 'Song', 'Talk'] };
  const libEx: LessonEvent = { type: 'lib-export', entryIds: ['E', 'C'] };
  const prog: LessonEvent = { type: 'progress-export' };

  it('asks for each export as a cue (blind lessons hide hints), in any order', () => {
    const lib = { library: [E, C] };
    expect(checkHandover(st, meters(), hist([], lib)).cue).toBe('On the Scenes screen press Export all.');
    expect(checkHandover(st, meters(), hist([{ type: 'scene-export', names: ['Walk-in', 'Song'] }], lib)).cue).toBe('On the Scenes screen press Export all.');
    expect(checkHandover(st, meters(), hist([sceneEx], lib)).cue).toBe('Open Library and press Export.');
    expect(checkHandover(st, meters(), hist([sceneEx, { type: 'lib-export', entryIds: ['C'] }], lib)).cue).toBe('Open Library and press Export.');
    expect(checkHandover(st, meters(), hist([libEx, sceneEx], lib)).cue).toBe('Press Export progress at the bottom of this panel.');
    expect(checkHandover(st, meters(), hist([prog, libEx, sceneEx], lib)).done).toBe(true);
  });

  it('the blind fix step uses the scenario check and waits for it to be ready', () => {
    const fix = lessonById('l5-hand-on')!.steps![0]!;
    expect(fix.when!(st, meters(), hist())).toBe(false);
    const ready = hist([], {}, { scenario: { target: VOX1, phrases: null, startMute: [], startFaderDb: [] }, scenarioId: 'thin-vocal', scenarioReady: true });
    expect(fix.when!(st, meters(), ready)).toBe(true);
    const thin = desk();
    thin.mix.channels[VOX1]!.hpf = { on: true, freq: 250, slope: 24 };
    expect(fix.check(thin, meters(), ready).done).toBe(false);
    thin.mix.channels[VOX1]!.hpf.freq = 100;
    expect(fix.check(thin, meters(), ready).done).toBe(true);
  });
});

describe('a firing can set its own limit (StepEffect.limitS)', () => {
  it('the override times the live step, shows in secondsLeft and clears on the next arm', () => {
    const steps = [{ id: 'a', limitS: 5, onMiss: 'fail' as const }];
    let run = startRun(0, 0);
    const input = (t: number, done = false) => ({ nowMs: t, playing: true, positionS: 0, durationS: 20, eventCount: 0, whenOk: true, checkDone: done });
    let r = advanceRun(run, steps, input(0));
    expect(r.actions).toEqual([{ type: 'fire', step: 0 }]);
    run = withRunLimit(r.run, 12);
    expect(liveLimitS(run, steps[0])).toBe(12);
    for (let t = 100; t <= 8000; t += 100) {
      r = advanceRun(run, steps, input(t));
      run = r.run;
    }
    expect(run.phase).toBe('live'); // past the step's own 5 s, inside the 12 s override
    expect(secondsLeft(run, steps)).toBeCloseTo(12 - run.elapsedS, 5);
    for (let t = 8100; t <= 13000 && run.phase === 'live'; t += 100) run = advanceRun(run, steps, input(t)).run;
    expect(run.phase).toBe('failed');
    expect(withRunLimit(startRun(0), undefined).limitS).toBeNull();
  });
});
