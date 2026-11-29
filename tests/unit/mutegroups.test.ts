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

describe('mute group editing', () => {
  it('toggles, adds (max 8), removes, renames and sets membership', async () => {
    const { addMuteGroup, cleanGroupName, MAX_MUTE_GROUPS, groupsMuting, muteGroupTitle, removeMuteGroup, renameMuteGroup, setGroupChannel, toggleMuteGroup } =
      await import('../../src/state/mutegroups');
    const groups: { name: string; channels: number[]; on: boolean }[] = [];
    expect(addMuteGroup(groups, 'VOX')).toBe(0);
    expect(addMuteGroup(groups)).toBe(1);
    expect(groups[1]).toEqual({ name: 'Group 2', channels: [], on: false });
    expect(toggleMuteGroup(groups, 0)).toBe(true);
    expect(toggleMuteGroup(groups, 0)).toBe(false);
    expect(toggleMuteGroup(groups, 9)).toBeNull();
    expect(setGroupChannel(groups, 0, 17, true)).toBe(true);
    expect(setGroupChannel(groups, 0, 15, true)).toBe(true);
    expect(setGroupChannel(groups, 0, 15, true)).toBe(true); // no duplicate
    expect(groups[0]!.channels).toEqual([15, 17]);
    expect(setGroupChannel(groups, 0, 17, false)).toBe(true);
    expect(groups[0]!.channels).toEqual([15]);
    expect(setGroupChannel(groups, 5, 1, true)).toBe(false);
    expect(setGroupChannel(groups, 0, -1, true)).toBe(false);
    expect(renameMuteGroup(groups, 1, '  band ')).toBe(true);
    expect(groups[1]!.name).toBe('band');
    expect(renameMuteGroup(groups, 1, '   ')).toBe(false);
    expect(cleanGroupName('A very long group name')).toBe('A very long ');
    groups[0]!.on = true;
    expect(groupsMuting({ muteGroups: groups }, 15)).toEqual(['VOX']);
    expect(groupsMuting({ muteGroups: groups }, 16)).toEqual([]);
    expect(muteGroupTitle({ name: 'VOX', channels: [20, 15, 16, 17, 18, 19], on: false })).toBe('VOX: mute 6 channels (16-21). Undoable.');
    expect(muteGroupTitle({ name: 'FX', channels: [0, 5], on: false })).toBe('FX: mute 2 channels (1, 6). Undoable.');
    expect(muteGroupTitle({ name: 'MC', channels: [19], on: false })).toBe('MC: mute 1 channel (20). Undoable.');
    expect(muteGroupTitle({ name: 'New', channels: [], on: false })).toContain('no channels yet');
    expect(removeMuteGroup(groups, 0)).toBe(true);
    expect(groups.map((g) => g.name)).toEqual(['band']);
    expect(removeMuteGroup(groups, 4)).toBe(false);
    while (groups.length < MAX_MUTE_GROUPS) expect(addMuteGroup(groups)).toBeGreaterThanOrEqual(0);
    expect(addMuteGroup(groups)).toBe(-1);
    expect(groups).toHaveLength(8);
  });
});
