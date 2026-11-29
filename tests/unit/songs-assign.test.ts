import { describe, expect, it } from 'vitest';
import { clearStemChannels, hintFileName, placeSongStems } from '../../src/songs/assign';
import { defaultAppState } from '../../src/state/model';
import { applyPreset, WORSHIP_24 } from '../../src/state/presets';
import type { StemInfo } from '../../src/audio/types';

const stem = (fileName: string, channels: 1 | 2 = 1, duration = 10): StemInfo => ({ id: fileName, fileName, channels, duration, peakDb: -3 });

function worshipDesk() {
  const st = defaultAppState();
  applyPreset(st, WORSHIP_24);
  return st;
}

const loaded = (st: ReturnType<typeof defaultAppState>) =>
  st.mix.channels.filter((c) => c.source === 'stem').map((c) => `${c.id + 1}:${c.name}=${c.stemId}`);

describe('placeSongStems', () => {
  it('pins stems with a channel hint, even over a channel that has a source', () => {
    const st = worshipDesk();
    st.mix.channels[4]!.source = 'pink';
    const out = placeSongStems(st, [stem('a.opus'), stem('b.opus', 2)], { 'a.opus': { channel: 5, name: 'Loop' }, 'b.opus': { channel: 47 } });
    expect(out.pinned).toBe(2);
    expect(out.channels).toEqual([4, 46]);
    expect(st.mix.channels[4]!.source).toBe('stem');
    expect(st.mix.channels[4]!.name).toBe('Loop');
    expect(st.mix.channels[4]!.fader).toBe(0.75);
    expect(st.mix.channels[46]!.stereo).toBe(true);
    expect(st.mix.channels[46]!.name).toBe('Ch 47'); // no name hint: the desk name stays
  });

  it('matches name hints against the labelled desk, whatever the file is called', () => {
    const st = worshipDesk();
    const out = placeSongStems(st, [stem('track07.opus'), stem('track01.opus'), stem('track03.opus')], {
      'track07.opus': { name: 'LeadVox' },
      'track01.opus': { name: 'Kick' },
      'track03.opus': { name: 'OH R' },
    });
    expect(out.matched).toBe(3);
    expect(out.pinned).toBe(0);
    expect(loaded(st)).toEqual(['1:Kick=track01.opus', '5:OH R=track03.opus', '16:VOX 1=track07.opus']);
  });

  it('uses the pack spelling for stems that fill an empty channel', () => {
    const st = worshipDesk();
    const out = placeSongStems(st, [stem('x.opus')], { 'x.opus': { name: 'Djembe' } });
    expect(out.filled).toBe(1);
    const ch = st.mix.channels[out.channels[0]!]!;
    expect(ch.name).toBe('Djembe');
    expect(ch.stemId).toBe('x.opus');
  });

  it('stems without hints behave like dropped files', () => {
    const st = worshipDesk();
    const out = placeSongStems(st, [stem('02_Snare.wav'), stem('06_Bass.wav')], {});
    expect(out.matched).toBe(2);
    expect(loaded(st)).toEqual(['2:Snare=02_Snare.wav', '6:Bass=06_Bass.wav']);
  });

  it('mixes pinned and matched stems and extends the transport', () => {
    const st = worshipDesk();
    st.transport.duration = 3;
    const out = placeSongStems(st, [stem('k.opus', 1, 200), stem('v.opus', 1, 180)], { 'k.opus': { channel: 24 }, 'v.opus': { name: 'VOX 1' } });
    expect(out.pinned).toBe(1);
    expect(out.matched).toBe(1);
    expect(st.transport.duration).toBe(200);
    expect(st.mix.channels[23]!.stemId).toBe('k.opus');
    expect(st.mix.channels[15]!.stemId).toBe('v.opus');
  });

  it('stereo hint overrides the decoded channel count', () => {
    const st = worshipDesk();
    placeSongStems(st, [stem('a.opus', 2)], { 'a.opus': { channel: 1, stereo: false } });
    expect(st.mix.channels[0]!.stereo).toBe(false);
  });

  it('hintFileName gives the matcher a file name', () => {
    expect(hintFileName(' VOX 1 ')).toBe('VOX 1.wav');
  });
});

describe('clearStemChannels', () => {
  it('frees every stem channel, returns their ids and zeroes the transport when nothing is left', () => {
    const st = worshipDesk();
    placeSongStems(st, [stem('a.opus'), stem('b.opus')], { 'a.opus': { channel: 1 }, 'b.opus': { channel: 2 } });
    st.transport.duration = 10;
    const ids = clearStemChannels(st);
    expect(ids.sort()).toEqual(['a.opus', 'b.opus']);
    expect(st.mix.channels.every((c) => c.source === 'none' && c.stemId === null)).toBe(true);
    expect(st.transport.duration).toBe(0);
    expect(st.mix.channels[0]!.name).toBe('Kick'); // names and processing stay
  });

  it('keeps the transport when a test signal remains', () => {
    const st = worshipDesk();
    st.mix.channels[3]!.source = 'sine';
    placeSongStems(st, [stem('a.opus')], { 'a.opus': { channel: 1 } });
    clearStemChannels(st);
    expect(st.mix.channels[3]!.source).toBe('sine');
    expect(st.transport.duration).toBe(10);
  });
});
