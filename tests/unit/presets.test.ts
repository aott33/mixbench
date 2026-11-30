import { describe, expect, it } from 'vitest';
import { applyPreset, BLANK_48, currentPresetId, presetMatches, presetMuteGroups, stemChannels, WORSHIP_24 } from '../../src/state/presets';
import { defaultAppState, defaultChannel, NUM_CHANNELS } from '../../src/state/model';

describe('WORSHIP_24 preset data', () => {
  it('names 24 channels with short scribble-strip names and three mute groups (1-based)', () => {
    expect(WORSHIP_24.channels).toHaveLength(24);
    expect(WORSHIP_24.channels.map((c) => c.ch)).toEqual(Array.from({ length: 24 }, (_, i) => i + 1));
    for (const c of WORSHIP_24.channels) {
      expect(c.name.length).toBeLessThanOrEqual(8);
      expect(c.color).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(WORSHIP_24.muteGroups.map((g) => g.name)).toEqual(['VOX', 'BAND', 'FX']);
    expect(WORSHIP_24.muteGroups[0]!.channels).toEqual([16, 17, 18, 19, 20, 21]);
  });
});

describe('applyPreset', () => {
  it('sets names and colours (1-based -> ids), creates the mute groups off, keeps everything else', () => {
    const st = defaultAppState();
    st.mix.channels[0]!.source = 'stem';
    st.mix.channels[0]!.stemId = 'kick.wav';
    st.mix.channels[0]!.fader = 0.6;
    st.mix.channels[5]!.preamp.gainDb = 30;
    st.mix.channels[5]!.mute = true;
    applyPreset(st, WORSHIP_24);
    expect(st.mix.channels[0]!.name).toBe('Kick');
    expect(st.mix.channels[3]!.name).toBe('OH L');
    expect(st.mix.channels[15]!.name).toBe('VOX 1');
    expect(st.mix.channels[23]!.name).toBe('COMP');
    expect(st.mix.channels[0]!.color).toBe(st.mix.channels[4]!.color); // drums share a colour
    expect(st.mix.channels[15]!.color).not.toBe(st.mix.channels[0]!.color);
    // Channels past the preset keep factory names.
    expect(st.mix.channels[24]!.name).toBe('Ch 25');
    expect(st.mix.channels[47]!.name).toBe('Ch 48');
    // Sources, faders, mutes and processing are untouched.
    expect(st.mix.channels[0]!.source).toBe('stem');
    expect(st.mix.channels[0]!.stemId).toBe('kick.wav');
    expect(st.mix.channels[0]!.fader).toBe(0.6);
    expect(st.mix.channels[5]!.preamp.gainDb).toBe(30);
    expect(st.mix.channels[5]!.mute).toBe(true);
    expect(st.mix.channels[1]!.source).toBe('none');
    // Mute groups: 0-based ids, all off.
    expect(st.mix.muteGroups).toEqual([
      { name: 'VOX', channels: [15, 16, 17, 18, 19, 20], on: false },
      { name: 'BAND', channels: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14], on: false },
      { name: 'FX', channels: [21], on: false },
    ]);
  });

  it('BLANK_48 restores factory names and colours and removes mute groups', () => {
    const st = defaultAppState();
    applyPreset(st, WORSHIP_24);
    st.mix.muteGroups[0]!.on = true;
    applyPreset(st, BLANK_48);
    for (const c of st.mix.channels) {
      const def = defaultChannel(c.id);
      expect(c.name).toBe(def.name);
      expect(c.color).toBe(def.color);
    }
    expect(st.mix.muteGroups).toEqual([]);
  });

  it('presetMuteGroups drops out-of-range channels', () => {
    const groups = presetMuteGroups({ id: 'x', title: 'x', channels: [], muteGroups: [{ name: 'G', channels: [1, 49, 0] }] }, NUM_CHANNELS);
    expect(groups).toEqual([{ name: 'G', channels: [0], on: false }]);
  });
});

describe('presetMatches / currentPresetId', () => {
  it('recognises the desk the channels currently show', () => {
    const st = defaultAppState();
    expect(currentPresetId(st.mix)).toBe('blank-48');
    expect(presetMatches(st.mix, BLANK_48)).toBe(true);
    applyPreset(st, WORSHIP_24);
    expect(currentPresetId(st.mix)).toBe('worship-24');
    st.mix.channels[0]!.name = 'Kick In';
    expect(currentPresetId(st.mix)).toBeNull();
    expect(presetMatches(st.mix, WORSHIP_24)).toBe(false);
  });

  it('stemChannels lists the channels that play a stem', () => {
    const st = defaultAppState();
    expect(stemChannels(st.mix)).toEqual([]);
    st.mix.channels[2]!.source = 'stem';
    st.mix.channels[7]!.source = 'pink';
    st.mix.channels[9]!.source = 'stem';
    expect(stemChannels(st.mix)).toEqual([2, 9]);
  });
});
