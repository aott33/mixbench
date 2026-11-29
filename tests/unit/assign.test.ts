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

// ---- Matching stems onto a labelled desk ---------------------------------------
import { assignStemsToDesk, baseName, stemTarget } from '../../src/state/assign';
import { applyPreset, WORSHIP_24 } from '../../src/state/presets';

function worshipDesk() {
  const st = defaultAppState();
  applyPreset(st, WORSHIP_24);
  return st;
}
const nameOf = (st: ReturnType<typeof defaultAppState>, id: number) => st.mix.channels[id]!.name;
const stemOn = (st: ReturnType<typeof defaultAppState>, name: string): string | null | undefined =>
  st.mix.channels.find((c) => c.name === name)?.stemId;

describe('baseName / stemTarget', () => {
  it('strips extension and track number', () => {
    expect(baseName('01_Kick.wav')).toBe('Kick');
    expect(baseName('12 - Lead Vox.flac')).toBe('Lead Vox');
    expect(baseName('Piano_DI.wav')).toBe('Piano_DI');
  });
  it.each([
    ['01_Kick.wav', ['Kick']],
    ['Kik In.wav', ['Kick']],
    ['BD.wav', ['Kick']],
    ['Bass Drum.wav', ['Kick']],
    ['02_Snare.wav', ['Snare']],
    ['SnrTop.wav', ['Snare']],
    ['03_Toms.wav', ['Tom/OH']],
    ['Tom 2.wav', ['Tom/OH']],
    ['04_OverheadsL.wav', ['OH L']],
    ['05_OverheadsR.wav', ['OH R']],
    ['OH L.wav', ['OH L']],
    ['OH_R.wav', ['OH R']],
    ['Overhead Right.wav', ['OH R']],
    ['Overhead Left.wav', ['OH L']],
    ['Overheads.wav', ['OH L']],
    ['OH.wav', ['OH L']],
    ['06_Bass.wav', ['Bass']],
    ['Bass DI.wav', ['Bass']],
    ['DI.wav', ['Bass']],
    ['Bass Gtr.wav', ['Bass']],
    ['Synth Bass.wav', ['SynBs']],
    ['SynBass.wav', ['SynBs']],
    ['Sub.wav', ['SynBs']],
    ['07_AcGtr.wav', ['Inst 1']],
    ['Acoustic Guitar.wav', ['Inst 1']],
    ['AG.wav', ['Inst 1']],
    ['08_ElecGtr2.wav', ['Gtr 2']],
    ['Guitar 3.wav', ['Gtr 3']],
    ['Electric Guitar 1.wav', ['Gtr 1']],
    ['Piano_DI.wav', ['Piano']],
    ['Pno.wav', ['Piano']],
    ['Keys.wav', ['Piano']],
    ['Synth.wav', ['Synth']],
    ['Pad.wav', ['Synth']],
    ['Organ.wav', ['Synth']],
    ['Tracks.wav', ['Trax']],
    ['Trax L.wav', ['Trax']],
    ['Playback.wav', ['Trax']],
    ['Click.wav', ['Trax']],
    ['Loops.wav', ['Trax']],
    ['12_LeadVox.wav', ['VOX 1']],
    ['Lead Vocal.wav', ['VOX 1']],
    ['Vox 1.wav', ['VOX 1']],
    ['Ld Vox.wav', ['VOX 1']],
    ['MC.wav', ['MC']],
    ['Pastor Mic.wav', ['MC']],
    ['Speech.wav', ['MC']],
    ['Host.wav', ['MC']],
    ['Headset.wav', ['Headst']],
  ])('%s -> fixed %s', (file, names) => {
    const t = stemTarget(file);
    expect(t?.fixed).toBe(true);
    expect(t?.names).toEqual(names);
  });
  it.each([
    ['13_BackingVox1.wav', ['VOX 2', 'VOX 3', 'VOX 4']],
    ['BV2.wav', ['VOX 2', 'VOX 3', 'VOX 4']],
    ['Harmony.wav', ['VOX 2', 'VOX 3', 'VOX 4']],
    ['Choir.wav', ['VOX 2', 'VOX 3', 'VOX 4']],
    ['Vox 2.wav', ['VOX 2', 'VOX 3', 'VOX 4']],
    ['Vocal 3.wav', ['VOX 2', 'VOX 3', 'VOX 4']],
    ['Vox.wav', ['VOX 1', 'VOX 2', 'VOX 3', 'VOX 4']],
    ['Gtr.wav', ['Gtr 1', 'Gtr 2', 'Gtr 3']],
    ['ElecGtr.wav', ['Gtr 1', 'Gtr 2', 'Gtr 3']],
    ['Guitar 4.wav', ['Gtr 1', 'Gtr 2', 'Gtr 3']],
  ])('%s -> pooled %s', (file, names) => {
    const t = stemTarget(file);
    expect(t?.fixed).toBe(false);
    expect(t?.names).toEqual(names);
  });
  it('returns null for files the desk has no channel for', () => {
    expect(stemTarget('Hi-Hat.wav')).toBeNull();
    expect(stemTarget('Room.wav')).toBeNull();
    expect(stemTarget('Perc.wav')).toBeNull();
    expect(stemTarget('weird_thing.wav')).toBeNull();
    expect(stemTarget('01_Track1.wav')).toBeNull(); // "Track1" is not "tracks"
  });
});

describe('assignStemsToDesk', () => {
  it('puts a Cambridge-MT-style set on the matching named channels and fills the rest', () => {
    const st = worshipDesk();
    const files = [
      '01_Kick.wav', '02_Snare.wav', '03_HiHat.wav', '04_Toms.wav', '05_OverheadsL.wav', '06_OverheadsR.wav',
      '07_Bass.wav', '08_ElecGtr1.wav', '09_ElecGtr2.wav', '10_AcGtr.wav', '11_Piano_DI.wav', '12_LeadVox.wav',
      '13_BackingVox1.wav', '14_BackingVox2.wav', '15_Synth.wav', '16_Room.wav',
    ];
    const r = assignStemsToDesk(st, files.map((f) => stem(f)));
    expect(r.matched).toBe(14);
    expect(r.filled).toBe(2);
    expect(r.dropped).toBe(0);
    expect(stemOn(st, 'Kick')).toBe('01_Kick.wav');
    expect(stemOn(st, 'Snare')).toBe('02_Snare.wav');
    expect(stemOn(st, 'Tom/OH')).toBe('04_Toms.wav');
    expect(stemOn(st, 'OH L')).toBe('05_OverheadsL.wav');
    expect(stemOn(st, 'OH R')).toBe('06_OverheadsR.wav');
    expect(stemOn(st, 'Bass')).toBe('07_Bass.wav');
    expect(stemOn(st, 'Gtr 1')).toBe('08_ElecGtr1.wav');
    expect(stemOn(st, 'Gtr 2')).toBe('09_ElecGtr2.wav');
    expect(stemOn(st, 'Inst 1')).toBe('10_AcGtr.wav');
    expect(stemOn(st, 'Piano')).toBe('11_Piano_DI.wav');
    expect(stemOn(st, 'VOX 1')).toBe('12_LeadVox.wav');
    expect(stemOn(st, 'VOX 2')).toBe('13_BackingVox1.wav');
    expect(stemOn(st, 'VOX 3')).toBe('14_BackingVox2.wav');
    expect(stemOn(st, 'Synth')).toBe('15_Synth.wav');
    // Unmatched stems fill the first empty channels (Inst 2 = ch 8, Gtr 3 = ch 11) with file-derived names.
    expect(st.mix.channels[7]!.stemId).toBe('03_HiHat.wav');
    expect(nameOf(st, 7)).toBe('Hi-Hat');
    expect(st.mix.channels[10]!.stemId).toBe('16_Room.wav');
    expect(nameOf(st, 10)).toBe('Room');
    // Matched channels keep their desk names and get a 0 dB fader.
    expect(nameOf(st, 0)).toBe('Kick');
    expect(st.mix.channels[0]!.fader).toBe(0.75);
    expect(st.mix.channels[0]!.source).toBe('stem');
    // Untouched channels stay empty with their names.
    expect(st.mix.channels[11]!.source).toBe('none');
    expect(nameOf(st, 11)).toBe('SynBs');
    expect(st.mix.channels[18]!.source).toBe('none');
    expect(r.channels).toHaveLength(16);
    expect(st.transport.duration).toBe(10);
  });

  it('gives the lead singer VOX 1 even when a plain "Vox" file sorts first, and pools the others in order', () => {
    const st = worshipDesk();
    assignStemsToDesk(st, [stem('Vox.wav'), stem('Lead Vocal.wav'), stem('BV.wav'), stem('Harmony.wav'), stem('BV3.wav')]);
    expect(stemOn(st, 'VOX 1')).toBe('Lead Vocal.wav');
    expect(stemOn(st, 'VOX 2')).toBe('BV.wav');
    expect(stemOn(st, 'VOX 3')).toBe('BV3.wav');
    expect(stemOn(st, 'VOX 4')).toBe('Harmony.wav');
    // Five singers, four VOX channels: the plain Vox lands on the first empty channel (ch 1), renamed from the file.
    expect(st.mix.channels[0]!.stemId).toBe('Vox.wav');
    expect(nameOf(st, 0)).toBe('Vox');
  });

  it('a channel takes at most one stem; a second kick goes to an empty channel', () => {
    const st = worshipDesk();
    assignStemsToDesk(st, [stem('Kick In.wav'), stem('Kick Out.wav')]);
    expect(stemOn(st, 'Kick')).toBe('Kick In.wav');
    expect(st.mix.channels[1]!.stemId).toBe('Kick Out.wav');
    expect(nameOf(st, 1)).toBe('Kick');
    // Loading more later: used channels are skipped and nothing is replaced, even when no name matches.
    const r = assignStemsToDesk(st, [stem('Snare.wav'), stem('Kick 3.wav')]);
    expect(r.matched).toBe(0);
    expect(r.filled).toBe(2);
    expect(st.mix.channels[0]!.stemId).toBe('Kick In.wav');
    expect(st.mix.channels[2]!.stemId).toBe('Kick 3.wav');
    expect(nameOf(st, 2)).toBe('Kick 3');
    expect(st.mix.channels[3]!.stemId).toBe('Snare.wav');
    expect(nameOf(st, 3)).toBe('Snare');
  });

  it('stereo flag and fader rules follow assignStems; an already-raised fader is kept', () => {
    const st = worshipDesk();
    st.mix.channels[14]!.fader = 0.5;
    assignStemsToDesk(st, [stem('Tracks.wav', 2, 42), stem('Kick.wav')]);
    expect(st.mix.channels[14]!.stereo).toBe(true);
    expect(st.mix.channels[14]!.fader).toBe(0.5);
    expect(st.mix.channels[0]!.stereo).toBe(false);
    expect(st.transport.duration).toBe(42);
  });

  it('falls back to filename order on a blank desk (nothing matches)', () => {
    const st = defaultAppState();
    const r = assignStemsToDesk(st, [stem('02_Snare.wav'), stem('01_Kick.wav'), stem('03_Keys.wav', 2)]);
    expect(r).toEqual({ matched: 0, filled: 3, dropped: 0, channels: [0, 1, 2] });
    expect(st.mix.channels.slice(0, 3).map((c) => c.name)).toEqual(['Kick', 'Snare', 'Keys']);
    expect(st.mix.channels[2]!.stereo).toBe(true);
  });

  it('matches by channel name, so a renamed channel on any desk catches its stem', () => {
    const st = defaultAppState();
    st.mix.channels[30]!.name = 'kick'; // case-insensitive
    const r = assignStemsToDesk(st, [stem('01_Kick.wav'), stem('02_Snare.wav')]);
    expect(r.matched).toBe(1);
    expect(st.mix.channels[30]!.stemId).toBe('01_Kick.wav');
    expect(st.mix.channels[0]!.stemId).toBe('02_Snare.wav');
    expect(nameOf(st, 0)).toBe('Snare');
  });

  it('reports dropped stems when the desk is full', () => {
    const st = worshipDesk();
    for (const c of st.mix.channels) if (c.id > 0) c.source = 'sine';
    const r = assignStemsToDesk(st, [stem('Kick.wav'), stem('Snare.wav')]);
    expect(r.matched).toBe(1);
    expect(r.dropped).toBe(1);
  });
});

describe('real song layout: Cambridge MT "Nowhere" excerpt', () => {
  it('lands each stem on a sensible worship-band channel', () => {
    const st = defaultAppState();
    applyPreset(st, WORSHIP_24);
    const files: [string, 1 | 2][] = [
      ['01_Kick.wav', 1], ['02_Snare.wav', 1], ['03_HiHat.wav', 1], ['04_Overheads.wav', 2],
      ['05_DrumsRoom.wav', 2], ['06_Bass.wav', 1], ['07_ElecGtr.wav', 2], ['08_ElecGtrDT.wav', 2],
      ['09_Synths.wav', 2], ['10_LeadVox.wav', 1], ['11_BackingVox.wav', 2],
    ];
    assignStemsToDesk(st, files.map(([f, c]) => ({ id: f, fileName: f, channels: c, duration: 30, peakDb: -6 })));
    const at = (ch: number): string => `${st.mix.channels[ch - 1]!.name}=${st.mix.channels[ch - 1]!.stemId}`;
    expect(at(1)).toBe('Kick=01_Kick.wav');
    expect(at(2)).toBe('Snare=02_Snare.wav');
    expect(at(4)).toBe('OH L=04_Overheads.wav');
    expect(at(6)).toBe('Bass=06_Bass.wav');
    expect(at(9)).toBe('Gtr 1=07_ElecGtr.wav');
    expect(at(10)).toBe('Gtr 2=08_ElecGtrDT.wav');
    expect(at(14)).toBe('Synth=09_Synths.wav');
    expect(at(16)).toBe('VOX 1=10_LeadVox.wav');
    expect(at(17)).toBe('VOX 2=11_BackingVox.wav');
    expect(st.mix.channels.filter((c) => c.source === 'stem')).toHaveLength(11);
  });
});
