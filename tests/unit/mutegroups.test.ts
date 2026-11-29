import { describe, expect, it } from 'vitest';
import { effectiveMute, isGroupMuted } from '../../src/state/mutegroups';
import { exportMix, importMix } from '../../src/state/serialize';
import { defaultAppState } from '../../src/state/model';

describe('mute groups', () => {
  const mix = { muteGroups: [{ name: 'VOX', channels: [15, 16], on: true }, { name: 'BAND', channels: [5], on: false }] };
  it('mutes members of active groups only', () => {
    expect(isGroupMuted(mix, 15)).toBe(true);
    expect(isGroupMuted(mix, 5)).toBe(false);
    expect(isGroupMuted({}, 15)).toBe(false);
    expect(effectiveMute(mix, 5, true)).toBe(true);
    expect(effectiveMute(mix, 0, false)).toBe(false);
  });
  it('round-trips through export/import and sanitises bad input', () => {
    const st = defaultAppState();
    st.mix.muteGroups = [{ name: 'VOX', channels: [15, 16], on: true }];
    const back = importMix(JSON.parse(JSON.stringify(exportMix(st))), defaultAppState());
    expect(back.state.mix.muteGroups).toEqual([{ name: 'VOX', channels: [15, 16], on: true }]);
    const file = JSON.parse(JSON.stringify(exportMix(st)));
    file.mix.muteGroups = [{ name: 'A very long group name', channels: [1, 1, 999, -1, 2.5], on: 'yes' }];
    const bad = importMix(file, defaultAppState());
    expect(bad.state.mix.muteGroups).toEqual([{ name: 'A very long ', channels: [1], on: false }]);
  });
});
