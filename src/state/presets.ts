// Desk presets: channel names, colours and mute groups laid out like a real
// desk. Pure: operates on a state draft. A preset never touches sources,
// faders, mutes or processing, so it can be applied over a loaded desk (the
// topbar asks first when stems are loaded).
import type { AppState, MixState } from './model';
import { defaultChannel } from './model';
import type { DeskPreset } from '../presets/worship24';
import { WORSHIP_24 } from '../presets/worship24';
import type { MuteGroup } from './mutegroups';

export { WORSHIP_24 };

/** Factory names ("Ch 1".."Ch 48"), factory colours, no mute groups. */
export const BLANK_48: DeskPreset = {
  id: 'blank-48',
  title: 'Blank desk (48 ch)',
  channels: [],
  muteGroups: [],
};

export const DESK_PRESETS: readonly DeskPreset[] = [WORSHIP_24, BLANK_48];

/** Mute groups of a preset as model data (0-based ids, all off). */
export function presetMuteGroups(preset: DeskPreset, numChannels: number): MuteGroup[] {
  return preset.muteGroups.map((g) => ({
    name: g.name,
    channels: g.channels.map((c) => c - 1).filter((c) => c >= 0 && c < numChannels),
    on: false,
  }));
}

/**
 * Apply a preset to the draft: names and colours for the preset's channels,
 * factory names and colours for every other channel, the preset's mute groups
 * (off). Sources, stems, faders, mutes, PAFL and processing are left alone.
 */
export function applyPreset(draft: AppState, preset: DeskPreset): void {
  const byId = new Map<number, { name: string; color: string }>();
  for (const p of preset.channels) byId.set(p.ch - 1, { name: p.name, color: p.color });
  for (const ch of draft.mix.channels) {
    const p = byId.get(ch.id);
    const def = defaultChannel(ch.id);
    ch.name = p?.name ?? def.name;
    ch.color = p?.color ?? def.color;
  }
  draft.mix.muteGroups = presetMuteGroups(preset, draft.mix.channels.length);
}

/** True when every channel of the preset still carries its preset name (blank: every channel has its factory name). */
export function presetMatches(mix: Readonly<MixState>, preset: DeskPreset): boolean {
  if (preset.channels.length === 0) return mix.channels.every((c) => c.name === defaultChannel(c.id).name);
  return preset.channels.every((p) => mix.channels[p.ch - 1]?.name === p.name);
}

/** Id of the preset the desk currently shows, or null when the names have been changed. */
export function currentPresetId(mix: Readonly<MixState>): string | null {
  for (const p of DESK_PRESETS) if (presetMatches(mix, p)) return p.id;
  return null;
}

/** Channels (ids) that currently play a stem; the topbar asks before renaming them. */
export function stemChannels(mix: Readonly<MixState>): number[] {
  return mix.channels.filter((c) => c.source === 'stem').map((c) => c.id);
}
