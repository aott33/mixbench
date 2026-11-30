import { describe, expect, it } from 'vitest';
import { defaultAppState, type AppState } from '../../src/state/model';
import { applyPreset, WORSHIP_24 } from '../../src/state/presets';
import { assignStemsToDesk } from '../../src/state/assign';
import { findBass, findLeadVocal } from '../../src/course/targets';

function desk(files: [string, 1 | 2][]): AppState {
  const st = defaultAppState();
  applyPreset(st, WORSHIP_24);
  assignStemsToDesk(st, files.map(([f, c]) => ({ id: f, fileName: f, channels: c, duration: 30, peakDb: -6 })));
  return st;
}

const NOWHERE: [string, 1 | 2][] = [
  ['01_Kick.wav', 1], ['02_Snare.wav', 1], ['03_HiHat.wav', 1], ['04_Overheads.wav', 2],
  ['05_DrumsRoom.wav', 2], ['06_Bass.wav', 1], ['07_ElecGtr.wav', 2], ['08_ElecGtrDT.wav', 2],
  ['09_Synths.wav', 2], ['10_LeadVox.wav', 1], ['11_BackingVox.wav', 2],
];

describe('findLeadVocal / findBass', () => {
  it('"Nowhere": Bass on ch 6, lead vocal on VOX 1 (ch 16)', () => {
    const st = desk(NOWHERE);
    expect(findBass(st)).toBe(5);
    expect(findLeadVocal(st)).toBe(15);
  });

  it('never falls back to the first channel', () => {
    const st = desk([['01_Kick.wav', 1], ['02_Snare.wav', 1]]);
    expect(findBass(st)).toBeNull();
    expect(findLeadVocal(st)).toBeNull();
  });

  it('a backing-vocals-only song has no lead vocal', () => {
    const st = desk([['01_Kick.wav', 1], ['BackingVox.wav', 2]]);
    expect(findLeadVocal(st)).toBeNull();
  });

  it('VOX 1 by name needs a stem; an empty VOX 1 does not count', () => {
    const st = defaultAppState();
    applyPreset(st, WORSHIP_24);
    expect(findLeadVocal(st)).toBeNull();
    const c = st.mix.channels[15]!;
    c.source = 'pink'; // a test signal is not a stem
    expect(findLeadVocal(st)).toBeNull();
  });

  it('finds the lead by its stem when the desk is renamed', () => {
    const st = desk(NOWHERE);
    st.mix.channels[15]!.name = 'Singer';
    expect(findLeadVocal(st)).toBe(15);
  });

  it('a single channel named like a lead, else null when two are', () => {
    const st = defaultAppState(); // blank desk: Ch 1..48
    const put = (ch: number, name: string, stem: string): void => {
      const c = st.mix.channels[ch]!;
      c.name = name;
      c.source = 'stem';
      c.stemId = stem;
    };
    put(3, 'Lead', 'track3.wav');
    expect(findLeadVocal(st)).toBe(3);
    put(4, 'Ld Vox', 'track4.wav');
    expect(findLeadVocal(st)).toBeNull();
  });

  it('bass: by stem when renamed, else SynBs', () => {
    const st = desk(NOWHERE);
    st.mix.channels[5]!.name = 'Low end';
    expect(findBass(st)).toBe(5);
    const syn = desk([['01_Kick.wav', 1], ['SynthBass.wav', 1]]);
    expect(syn.mix.channels[11]!.name).toBe('SynBs');
    expect(findBass(syn)).toBe(11);
  });
});
