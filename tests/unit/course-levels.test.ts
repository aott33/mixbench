import { describe, expect, it } from 'vitest';
import { defaultAppState, type AppState } from '../../src/state/model';
import { applyPreset, WORSHIP_24 } from '../../src/state/presets';
import { dbToFaderPos } from '../../src/audio/dsp/math';
import type { LessonEvent } from '../../src/course/events';
import type { MeterHistory } from '../../src/course/monitor';
import {
  assignedChannels,
  hotGain,
  leadVocal,
  lessonById,
  lessonsOf,
  lessonTask,
  LESSONS,
  LEVELS,
  pickHotChannel,
  type LessonHistory,
} from '../../src/course/levels';

/** Desk with the worship names and stems on the given channels (0-based). */
function desk(stems: number[] = [], opts: { playing?: boolean; faderDb?: number } = {}): AppState {
  const st = defaultAppState();
  applyPreset(st, WORSHIP_24);
  for (const id of stems) {
    const c = st.mix.channels[id]!;
    c.source = 'stem';
    c.stemId = `${id}.wav`;
    c.fader = dbToFaderPos(opts.faderDb ?? 0);
  }
  st.transport.playing = opts.playing ?? false;
  return st;
}

/** Meter history from a peak per channel (console units); others never saw signal. */
function meters(peaks: Record<number, number>, span = 10): MeterHistory {
  return {
    maxPeak: (ch) => peaks[ch] ?? -Infinity,
    hitPk: (ch) => (peaks[ch] ?? -Infinity) >= 15,
    span: () => span,
    framesIn: () => [],
    framesSeconds: () => 0,
    medianGr: () => NaN,
    levelDb: () => -Infinity,
    bandLevelDb: () => -Infinity,
    lastChangeMs: () => -Infinity,
    lastInputChangeMs: () => -Infinity,
    playedSince: () => span,
  };
}
const quiet = meters({}, 0);
const hist = (events: LessonEvent[] = [], target: number | null = null): LessonHistory => ({ events, target });
const L = (id: string) => lessonById(id)!;

describe('course data', () => {
  it('has 5 levels, 4 lessons in level 1, 5 in level 2, unique ids', () => {
    expect(LEVELS.map((l) => l.level)).toEqual([1, 2, 3, 4, 5]);
    expect(lessonsOf(1)).toHaveLength(4);
    expect(lessonsOf(2)).toHaveLength(5);
    expect(lessonsOf(3)).toHaveLength(5);
    expect(new Set(LESSONS.map((l) => l.id)).size).toBe(LESSONS.length);
    for (const l of LESSONS) {
      const lines = l.intro.split('\n');
      expect(lines.length, l.id).toBeGreaterThanOrEqual(2);
      expect(lines.length, l.id).toBeLessThanOrEqual(3);
      expect(l.task, l.id).not.toContain('\n');
      expect(l.intro + l.task, l.id).not.toMatch(/!/);
    }
    expect(lessonsOf(2).every((l) => l.needsSong)).toBe(true);
    expect(lessonsOf(1).every((l) => !l.needsSong)).toBe(true);
  });

  it('leadVocal prefers VOX 1, then a vocal-like name, then the first assigned channel', () => {
    expect(leadVocal(desk())).toBeNull();
    expect(leadVocal(desk([0, 15, 16]))).toBe(15);
    const st = desk([0, 16]);
    expect(leadVocal(st)).toBe(16); // VOX 2
    const st2 = desk([0, 5]);
    st2.mix.channels[5]!.name = 'Lead Vocal';
    expect(leadVocal(st2)).toBe(5);
    expect(leadVocal(desk([3, 7]))).toBe(3);
  });

  it('lessonTask fills in the channel name', () => {
    const st = desk([15]);
    expect(lessonTask(L('l1-pafl'), st)).toBe('Press PAFL on VOX 1, listen, then press PFL Clear.');
    expect(lessonTask(L('l1-pafl'), desk())).toContain('PAFL on the channel');
    expect(lessonTask(L('l1-meters'), st, hist([], 15))).not.toContain('{ch}');
    // Every {ch} is filled, not just the first (Boomy room names the channel twice).
    for (const l of LESSONS) expect(lessonTask(l, desk([0, 5, 15])), l.id).not.toContain('{ch}');
  });

  it('pickHotChannel picks among assigned channels; hotGain lands over Pk', () => {
    const st = desk([2, 9, 20]);
    expect(pickHotChannel(st, 0)).toBe(2);
    expect(pickHotChannel(st, 0.5)).toBe(9);
    expect(pickHotChannel(st, 0.99)).toBe(20);
    expect(pickHotChannel(desk(), 0.3)).toBeNull();
    expect(hotGain(0)).toBe(36); // -12 on the meter + 36 = +24, over Pk (+15)
    expect(hotGain(50)).toBe(60);
    expect(assignedChannels(st).map((c) => c.id)).toEqual([2, 9, 20]);
  });
});

describe('level 1 checks', () => {
  it('1 Find your way around: three Sels and a layer trip', () => {
    const l = L('l1-find-your-way');
    const st = desk();
    expect(l.check(st, quiet, hist())).toEqual({ done: false, hint: 'Press Sel on 3 more channels.' });
    const sels: LessonEvent[] = [
      { type: 'sel', ch: 0 },
      { type: 'sel', ch: 1 },
      { type: 'sel', ch: 1 },
    ];
    expect(l.check(st, quiet, hist(sels)).hint).toBe('Press Sel on 1 more channel.');
    sels.push({ type: 'sel', ch: 4 });
    expect(l.check(st, quiet, hist(sels))).toEqual({ done: false, hint: 'Press layer key B, then A.' });
    sels.push({ type: 'layer', layer: 1 });
    expect(l.check(st, quiet, hist(sels)).done).toBe(false);
    sels.push({ type: 'layer', layer: 0 });
    expect(l.check(st, quiet, hist(sels))).toEqual({ done: true });
  });

  it('2 Faders and mute: six faders in range (or every assigned one), one mute round trip', () => {
    const l = L('l1-faders-mute');
    expect(l.check(desk(), quiet, hist()).hint).toBe('Load a song or add test signals.');
    const st = desk([0, 1, 2, 3, 4, 5, 6, 7], { faderDb: -20 });
    expect(l.check(st, quiet, hist()).hint).toBe('6 more faders between -10 and +5.');
    for (const id of [0, 1, 2, 3, 4]) st.mix.channels[id]!.fader = dbToFaderPos(-3);
    expect(l.check(st, quiet, hist()).hint).toBe('1 more fader between -10 and +5.');
    st.mix.channels[5]!.fader = dbToFaderPos(4.9);
    expect(l.check(st, quiet, hist()).hint).toBe('Mute a channel, then unmute it.');
    const ev: LessonEvent[] = [{ type: 'mute', ch: 3, on: true }];
    expect(l.check(st, quiet, hist(ev)).done).toBe(false);
    ev.push({ type: 'mute', ch: 3, on: false });
    expect(l.check(st, quiet, hist(ev))).toEqual({ done: true });
    // +6 dB is out of range.
    st.mix.channels[5]!.fader = dbToFaderPos(6);
    expect(l.check(st, quiet, hist(ev)).done).toBe(false);
    // Three test signals: all three count.
    const small = desk([0, 1, 2], { faderDb: 0 });
    expect(l.check(small, quiet, hist(ev))).toEqual({ done: true });
  });

  it('3 Listen to one channel: PAFL VOX 1, then nothing in PAFL', () => {
    const l = L('l1-pafl');
    const st = desk([0, 15]);
    expect(l.check(st, quiet, hist()).hint).toBe('Press PAFL on VOX 1.');
    const ev: LessonEvent[] = [{ type: 'pafl', ch: 0, on: true }];
    expect(l.check(st, quiet, hist(ev)).hint).toBe('Press PAFL on VOX 1.');
    ev.push({ type: 'pafl', ch: 15, on: true });
    st.mix.channels[15]!.pafl = true;
    expect(l.check(st, quiet, hist(ev))).toEqual({ done: false, hint: 'Press PFL Clear (soft key above the strips).' });
    st.mix.channels[15]!.pafl = false;
    expect(l.check(st, quiet, hist(ev))).toEqual({ done: true });
  });

  it('4 Read the meters: the hot channel selected while playing', () => {
    const l = L('l1-meters');
    expect(l.hotChannel).toBe(true);
    const st = desk([0, 5, 15]);
    expect(l.check(st, quiet, hist([], null)).hint).toBe('Load a song or add test signals.');
    expect(l.check(st, quiet, hist([], 5)).hint).toBe('Press Play.');
    st.transport.playing = true;
    st.ui.selected = 0;
    expect(l.check(st, quiet, hist([], 5)).hint).toBe('Look for a lit Pk lamp. It may be on layer B.');
    st.ui.selected = 5;
    expect(l.check(st, quiet, hist([], 5))).toEqual({ done: true });
  });
});

describe('level 2 checks', () => {
  it('5 Set gain: VOX 1 peaks in 0..+12 over the window while playing', () => {
    const l = L('l2-set-gain');
    expect(l.check(desk(), quiet, hist()).hint).toBe('Load a song or add test signals.');
    const st = desk([0, 15]);
    expect(l.check(st, quiet, hist()).hint).toBe('Press Play.');
    st.transport.playing = true;
    expect(l.check(st, meters({ 15: 6 }, 1), hist()).hint).toBe('Keep playing a few seconds.');
    expect(l.check(st, meters({ 15: -4 }), hist()).hint).toBe('Raise Gain on VOX 1.');
    expect(l.check(st, meters({ 15: 12.5 }), hist()).hint).toBe('Lower Gain on VOX 1; it is over +12.');
    expect(l.check(st, meters({ 15: 16 }), hist()).done).toBe(false);
    expect(l.check(st, meters({ 15: 0 }), hist())).toEqual({ done: true });
    expect(l.check(st, meters({ 15: 12 }), hist())).toEqual({ done: true });
    expect(l.check(st, meters({}), hist()).hint).toBe('Raise Gain on VOX 1.'); // no signal yet
  });

  it('6 Gain the band: four other channels in -6..+12, none at Pk', () => {
    const l = L('l2-gain-band');
    const st = desk([0, 1, 2, 3, 4, 5, 15], { playing: true });
    expect(l.check(st, meters({}), hist()).hint).toBe('4 more channels between -6 and +12.');
    expect(l.check(st, meters({ 0: 3, 1: 3, 2: 3, 15: 5 }), hist()).hint).toBe('1 more channel between -6 and +12.');
    // The vocal does not count as one of the four.
    expect(l.check(st, meters({ 0: 3, 1: 3, 2: 3, 15: 5 }), hist()).done).toBe(false);
    expect(l.check(st, meters({ 0: 3, 1: -6, 2: 12, 3: 0 }), hist())).toEqual({ done: true });
    expect(l.check(st, meters({ 0: 3, 1: 3, 2: 3, 3: 3, 4: 15 }), hist())).toEqual({ done: false, hint: 'OH R is hitting Pk; lower its Gain.' });
    expect(l.check(st, meters({ 0: 3, 1: 3, 2: 3, 3: -7, 4: 2 }), hist())).toEqual({ done: true });
    st.transport.playing = false;
    expect(l.check(st, meters({ 0: 3, 1: 3, 2: 3, 3: 0 }), hist()).hint).toBe('Press Play.');
  });

  it('7 HPF on vocals: In and 80..150 Hz on VOX 1', () => {
    const l = L('l2-hpf');
    const st = desk([0, 15]);
    const vox = st.mix.channels[15]!;
    expect(l.check(st, quiet, hist()).hint).toBe('Press In on the HPF tab for VOX 1.');
    vox.hpf.on = true;
    vox.hpf.freq = 60;
    expect(l.check(st, quiet, hist()).hint).toBe('Set the HPF cutoff between 80 and 150 Hz.');
    vox.hpf.freq = 200;
    expect(l.check(st, quiet, hist()).done).toBe(false);
    vox.hpf.freq = 80;
    expect(l.check(st, quiet, hist())).toEqual({ done: true });
    vox.hpf.freq = 150;
    expect(l.check(st, quiet, hist())).toEqual({ done: true });
    // The kick's HPF does not count.
    vox.hpf.on = false;
    st.mix.channels[0]!.hpf.on = true;
    st.mix.channels[0]!.hpf.freq = 100;
    expect(l.check(st, quiet, hist()).done).toBe(false);
  });

  it('8 Gain vs fader: no Pk, faders in -10..+5, Main at 0 within 3 dB', () => {
    const l = L('l2-gain-vs-fader');
    const st = desk([0, 1, 15], { playing: true, faderDb: 0 });
    const ok = meters({ 0: 4, 1: 2, 15: 6 });
    expect(l.check(st, ok, hist())).toEqual({ done: true });
    expect(l.check(st, meters({ 0: 4, 1: 2, 15: 6 }, 2), hist()).hint).toBe('Keep playing a few seconds.');
    expect(l.check(st, meters({ 0: 4, 1: 15.2, 15: 6 }), hist()).hint).toBe('Snare is hitting Pk; lower its Gain.');
    st.mix.channels[1]!.fader = dbToFaderPos(-12);
    st.mix.channels[15]!.fader = dbToFaderPos(7);
    expect(l.check(st, ok, hist()).hint).toBe('2 faders outside -10 to +5.');
    st.mix.channels[1]!.fader = dbToFaderPos(-10);
    st.mix.channels[15]!.fader = dbToFaderPos(5);
    expect(l.check(st, ok, hist())).toEqual({ done: true });
    st.mix.main.fader = dbToFaderPos(-4);
    expect(l.check(st, ok, hist()).hint).toBe('Set the Main fader to 0.');
    st.mix.main.fader = dbToFaderPos(2.5);
    expect(l.check(st, ok, hist())).toEqual({ done: true });
    st.transport.playing = false;
    expect(l.check(st, ok, hist()).hint).toBe('Press Play.');
  });
});

describe('practice song lesson', () => {
  it('links the Cambridge MT zip and is done once stems are loaded and playing', async () => {
    const { LESSONS, PRACTICE_SONG_URL } = await import('../../src/course/levels');
    const { defaultAppState } = await import('../../src/state/model');
    const l = LESSONS.find((x) => x.id === 'l2-get-song')!;
    expect(l.intro).toContain(`](${PRACTICE_SONG_URL})`);
    const st = defaultAppState();
    const noHistory = { events: [], target: null };
    expect(l.check(st, {} as never, noHistory).done).toBe(false);
    for (const c of st.mix.channels.slice(0, 6)) c.source = 'stem';
    expect(l.check(st, {} as never, noHistory).hint).toBe('Press Play.');
    st.transport.playing = true;
    expect(l.check(st, {} as never, noHistory).done).toBe(true);
  });
});
