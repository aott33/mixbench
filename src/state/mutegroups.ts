// Mute groups (soft keys). Pure; the engine ORs a channel's own mute (and the FX return's) with any active group it belongs to.

export interface MuteGroup {
  name: string;
  channels: number[]; // channel ids
  on: boolean;
  /**
   * The group also mutes the FX return. Only present when true, so groups saved
   * before the FX return existed (and every group without it) read the same.
   */
  fx?: true;
}

export interface HasMuteGroups {
  muteGroups?: readonly MuteGroup[];
}

/** Soft keys on the console: at most 8 mute groups in Mixbench. */
export const MAX_MUTE_GROUPS = 8;
/** Scribble-strip length for a group name. */
export const MUTE_GROUP_NAME_MAX = 12;

/** True when any active mute group contains this channel. */
export function isGroupMuted(mix: HasMuteGroups, channel: number): boolean {
  const groups = mix.muteGroups;
  if (!groups) return false;
  for (const g of groups) if (g.on && g.channels.includes(channel)) return true;
  return false;
}

/** True when any active mute group includes the FX return. */
export function isFxGroupMuted(mix: HasMuteGroups): boolean {
  for (const g of mix.muteGroups ?? []) if (g.on && g.fx === true) return true;
  return false;
}

/** Names of the active groups muting the FX return. */
export function groupsMutingFx(mix: HasMuteGroups): string[] {
  const out: string[] = [];
  for (const g of mix.muteGroups ?? []) if (g.on && g.fx === true) out.push(g.name);
  return out;
}

/** Effective mute = channel mute OR any active group mute. */
export function effectiveMute(mix: HasMuteGroups, channel: number, ownMute: boolean): boolean {
  return ownMute || isGroupMuted(mix, channel);
}

/** Names of the active groups muting this channel (for assistive tech). */
export function groupsMuting(mix: HasMuteGroups, channel: number): string[] {
  const out: string[] = [];
  for (const g of mix.muteGroups ?? []) if (g.on && g.channels.includes(channel)) out.push(g.name);
  return out;
}

// ---- Editing (operate on a draft's mute group list) -------------------------

/** Toggle a group's mute key. Returns the new state, or null when there is no such group. */
export function toggleMuteGroup(groups: MuteGroup[], index: number): boolean | null {
  const g = groups[index];
  if (!g) return null;
  g.on = !g.on;
  return g.on;
}

/** Add an empty group (off). Returns its index, or -1 when the desk already has MAX_MUTE_GROUPS. */
export function addMuteGroup(groups: MuteGroup[], name = ''): number {
  if (groups.length >= MAX_MUTE_GROUPS) return -1;
  groups.push({ name: cleanGroupName(name) || `Group ${groups.length + 1}`, channels: [], on: false });
  return groups.length - 1;
}

export function removeMuteGroup(groups: MuteGroup[], index: number): boolean {
  if (index < 0 || index >= groups.length) return false;
  groups.splice(index, 1);
  return true;
}

export function renameMuteGroup(groups: MuteGroup[], index: number, name: string): boolean {
  const g = groups[index];
  if (!g) return false;
  const clean = cleanGroupName(name);
  if (!clean) return false;
  g.name = clean;
  return true;
}

/** Put a channel in or out of a group; the list stays sorted and free of duplicates. */
export function setGroupChannel(groups: MuteGroup[], index: number, channel: number, member: boolean): boolean {
  const g = groups[index];
  if (!g || !Number.isInteger(channel) || channel < 0) return false;
  const has = g.channels.includes(channel);
  if (member && !has) g.channels = [...g.channels, channel].sort((a, b) => a - b);
  else if (!member && has) g.channels = g.channels.filter((c) => c !== channel);
  return true;
}

/** Put the FX return in or out of a group. */
export function setGroupFx(groups: MuteGroup[], index: number, member: boolean): boolean {
  const g = groups[index];
  if (!g) return false;
  if (member) g.fx = true;
  else delete g.fx;
  return true;
}

/** "VOX: mute 6 channels (16-21). Undoable.": the soft key's accessible name. */
export function muteGroupTitle(g: Readonly<MuteGroup>): string {
  const ids = [...g.channels].sort((a, b) => a - b);
  const fx = g.fx === true;
  if (ids.length === 0) return fx ? `${g.name}: mute the FX return. Undoable.` : `${g.name}: no channels yet (More menu: Edit mute groups)`;
  const first = ids[0]! + 1;
  const last = ids[ids.length - 1]! + 1;
  const contiguous = ids.every((id, i) => id === ids[0]! + i);
  const range = contiguous ? (ids.length === 1 ? `${first}` : `${first}-${last}`) : ids.map((i) => i + 1).join(', ');
  return `${g.name}: mute ${ids.length} channel${ids.length === 1 ? '' : 's'} (${range})${fx ? ' and the FX return' : ''}. Undoable.`;
}

/** Trim and cap a group name the way import does. */
export function cleanGroupName(name: string): string {
  return name.trim().slice(0, MUTE_GROUP_NAME_MAX);
}
