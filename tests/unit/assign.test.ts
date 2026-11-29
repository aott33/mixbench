import { describe, expect, it } from 'vitest';
import { assignStems, firstEmptyChannel, guessName, sortStems } from '../../src/state/assign';
import { defaultAppState } from '../../src/state/model';
import type { StemInfo } from '../../src/audio/types';

const stem = (fileName: string, channels: 1 | 2 = 1, duration = 10): StemInfo => ({
  id: fileName, fileName, channels, duration, peakDb: -3,
});

describe('guessName', () => {
  it.each([
    ['01_Kick.wav', 'Kick'],
    ['02_SnareTop.wav', 'Snare'],
    ['Bass DI.wav', 'Bass'],
    ['LeadVox.flac', 'Lead Vox'],
    ['BV2.wav', 'BV 2'],
    ['ElecGtr1.wav', 'Gtr 1'],
    ['Piano.wav', 'Keys'],
    ['04_OH L.wav', 'OH L'],
    ['Overhead Right.wav', 'OH R'],
    ['weird_thing.wav', 'weird thing'],
  ])('%s -> %s', (f, n) => expect(guessName(f)).toBe(n));
});

describe('assignStems', () => {
  it('sorts naturally and assigns in order', () => {
    expect(sortStems([stem('10 Bass.wav'), stem('2 Snare.wav')]).map((s) => s.fileName)).toEqual([
      '2 Snare.wav', '10 Bass.wav',
    ]);
    const st = defaultAppState();
    const n = assignStems(st, [stem('2 Snare.wav'), stem('1 Kick.wav'), stem('3 Keys.wav', 2, 30)]);
    expect(n).toBe(3);
    expect(st.mix.channels.slice(0, 3).map((c) => c.name)).toEqual(['Kick', 'Snare', 'Keys']);
    expect(st.mix.channels[2]?.stereo).toBe(true);
    expect(st.mix.channels[0]?.preamp.gainDb).toBe(0);
    expect(st.transport.duration).toBe(30);
  });
  it('assigns up to 48 stems in order to channels 1..48 and caps there', () => {
    const st = defaultAppState();
    const stems = Array.from({ length: 52 }, (_, i) => stem(`${String(i + 1).padStart(2, '0')} Track${i + 1}.wav`));
    expect(assignStems(st, stems)).toBe(48);
    expect(st.mix.channels.every((c) => c.source === 'stem')).toBe(true);
    expect(st.mix.channels[47]?.stemId).toBe('48 Track48.wav');
    expect(st.mix.channels[24]?.stemId).toBe('25 Track25.wav');
  });
});

describe('firstEmptyChannel', () => {
  it('is the lowest channel without a source, or -1 when full', () => {
    const st = defaultAppState();
    expect(firstEmptyChannel(st)).toBe(0);
    assignStems(st, [stem('a.wav'), stem('b.wav'), stem('c.wav')]);
    expect(firstEmptyChannel(st)).toBe(3);
    st.mix.channels[3]!.source = 'pink';
    expect(firstEmptyChannel(st)).toBe(4);
    for (const c of st.mix.channels) c.source = 'sine';
    expect(firstEmptyChannel(st)).toBe(-1);
  });
});
