// Strict target finders for practice scenarios. Unlike leadVocal() in levels.ts they never fall back to
// "the first assigned channel": no fitting channel means null, and the scenario says it cannot run.
import type { AppState, ChannelState } from '../state/model';
import { stemTarget } from '../state/assign';

const norm = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** Channels playing a stem (scenarios bake their faults into stem audio, so test signals do not count). */
function stemChannels(state: Readonly<AppState>): ChannelState[] {
  return state.mix.channels.filter((c) => c.source === 'stem' && !!c.stemId);
}

const named = (chs: ChannelState[], name: string): ChannelState | undefined => chs.find((c) => norm(c.name) === norm(name));
const byStem = (chs: ChannelState[], deskName: string): ChannelState | undefined =>
  chs.find((c) => stemTarget(c.stemId!)?.names[0] === deskName);

/**
 * The lead vocal: the channel named VOX 1 with a stem, else a channel whose stem file belongs on VOX 1,
 * else the one channel named like a lead (/lead|ld vox/). Two or more lead-like names, or none: null.
 */
export function findLeadVocal(state: Readonly<AppState>): number | null {
  const chs = stemChannels(state);
  const hit = named(chs, 'VOX 1') ?? byStem(chs, 'VOX 1');
  if (hit) return hit.id;
  const leads = chs.filter((c) => /lead|ld\s*vox/i.test(c.name));
  return leads.length === 1 ? leads[0]!.id : null;
}

/** The bass: the channel named Bass with a stem, else a stem that belongs on Bass, else SynBs (by name, then stem), else null. */
export function findBass(state: Readonly<AppState>): number | null {
  const chs = stemChannels(state);
  const hit = named(chs, 'Bass') ?? byStem(chs, 'Bass') ?? named(chs, 'SynBs') ?? byStem(chs, 'SynBs');
  return hit ? hit.id : null;
}

// ---- Level 4: the snare gate ----

const TOM_RE = /tom/i;

/** The kick: the channel named Kick with a stem, else a stem that belongs on Kick, else null. */
export function findKick(state: Readonly<AppState>): number | null {
  const chs = stemChannels(state);
  const hit = named(chs, 'Kick') ?? byStem(chs, 'Kick');
  return hit ? hit.id : null;
}

/**
 * The drum the gate lesson works on: the channel named Snare with a stem, else a stem that belongs on
 * Snare, else Tom/OH (by name or stem) when its stem file is a tom, else null. Never the kick.
 */
export function findSnare(state: Readonly<AppState>): number | null {
  const chs = stemChannels(state);
  const hit = named(chs, 'Snare') ?? byStem(chs, 'Snare');
  if (hit) return hit.id;
  const tom = chs.find((c) => TOM_RE.test(c.stemId!) && (norm(c.name) === norm('Tom/OH') || stemTarget(c.stemId!)?.names[0] === 'Tom/OH'));
  return tom ? tom.id : null;
}
