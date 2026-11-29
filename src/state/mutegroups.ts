// Mute groups, like the console's soft-key mute groups (e.g. VOX, BAND, FX).
// Pure; the engine ORs a channel's own mute with any active group it belongs to.

export interface MuteGroup {
  name: string;
  channels: number[]; // channel ids
  on: boolean;
}

export interface HasMuteGroups {
  muteGroups?: readonly MuteGroup[];
}

/** True when any active mute group contains this channel. */
export function isGroupMuted(mix: HasMuteGroups, channel: number): boolean {
  const groups = mix.muteGroups;
  if (!groups) return false;
  for (const g of groups) if (g.on && g.channels.includes(channel)) return true;
  return false;
}

/** Effective mute = channel mute OR any active group mute. */
export function effectiveMute(mix: HasMuteGroups, channel: number, ownMute: boolean): boolean {
  return ownMute || isGroupMuted(mix, channel);
}
