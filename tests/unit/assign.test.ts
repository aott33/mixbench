import { describe, expect, it } from 'vitest';
import { assignStems, guessName, sortStems } from '../../src/state/assign';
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
  it('caps at 16 channels', () => {
    const st = defaultAppState();
    const stems = Array.from({ length: 20 }, (_, i) => stem(`${i}.wav`));
    expect(assignStems(st, stems)).toBe(16);
  });
});
