// Turn loaded stems into channel assignments. Pure; unit tested.
//
// Two strategies:
// - assignStems: filename order onto channels 1..N (a blank desk).
// - assignStemsToDesk: each stem goes to the channel whose name fits the file
//   (Kick -> "Kick", 05_OverheadsL -> "OH L", 13_BackingVox1 -> "VOX 2" ...),
//   like patching a stagebox to a desk that is already labelled. Unmatched
//   stems fill the first empty channels and keep a name derived from the file.
//   On a blank desk (factory names "Ch 1" ...) nothing can match and it falls
//   back to plain filename order.
import type { AppState } from './model';
import { defaultChannel, NUM_CHANNELS } from './model';
import type { StemInfo } from '../audio/types';

const NAME_RULES: ReadonlyArray<[RegExp, string]> = [
  [/kick|kik|bd\b|bassdrum/i, 'Kick'],
  [/snare|snr|sd\b/i, 'Snare'],
  [/hi-?hat|hh\b|hat/i, 'Hi-Hat'],
  [/tom/i, 'Tom'],
  [/overhead|\boh\b|cymbal/i, 'OH'],
  [/room/i, 'Room'],
  [/bass|\bdi\b/i, 'Bass'],
  [/acoustic|acgtr|ac_gtr|\bag\b/i, 'Ac Gtr'],
  [/gtr|guitar|elec/i, 'Gtr'],
  [/piano|pno|keys|key|organ|synth|pad/i, 'Keys'],
  [/lead.?vo|ldvox|lead/i, 'Lead Vox'],
  [/back|bv|bgv|harm|choir/i, 'BV'],
  [/vox|vocal|voc|vo\b/i, 'Vox'],
];

/** File name without extension and leading track number: "03_SnareTop.wav" -> "SnareTop". */
export function baseName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '').replace(/^\d+[\s_.-]*/, '');
}

/** Guess a short channel name from a filename, e.g. "03_SnareTop.wav" -> "Snare". */
export function guessName(fileName: string): string {
  const base = baseName(fileName);
  for (const [re, name] of NAME_RULES) {
    if (re.test(base)) {
      const num = base.match(/(\d+)\s*$/);
      if (num) return `${name} ${num[1]}`;
      const side = base.match(/(?:^|[\s_.-])(l|r|left|right)$/i);
      if (side?.[1]) return `${name} ${side[1][0]!.toUpperCase()}`;
      return name;
    }
  }
  return base.replace(/[_-]+/g, ' ').trim().slice(0, 12) || 'Input';
}

/** Natural filename sort so "2 Snare" comes before "10 Bass". */
export function sortStems(stems: StemInfo[]): StemInfo[] {
  return [...stems].sort((a, b) =>
    a.fileName.localeCompare(b.fileName, undefined, { numeric: true, sensitivity: 'base' }),
  );
}

/**
 * Assign stems to channels 1..NUM_CHANNELS in filename order, replacing whatever
 * was there. Fader starts at 0 dB (pos 0.75) so the tech hears something once
 * gain is set; preamp gain stays at 0 dB so stems sit at about -30 dBFS on the
 * input meter. Returns the number of stems assigned (max NUM_CHANNELS, 48).
 */
export function assignStems(draft: AppState, stems: StemInfo[]): number {
  const sorted = sortStems(stems).slice(0, NUM_CHANNELS);
  sorted.forEach((s, i) => {
    const ch = draft.mix.channels[i];
    if (!ch) return;
    ch.name = guessName(s.fileName);
    ch.source = 'stem';
    ch.stemId = s.id;
    ch.stereo = s.channels === 2;
    ch.fader = 0.75;
  });
  draft.transport.duration = Math.max(0, ...sorted.map((s) => s.duration));
  return sorted.length;
}

/**
 * Lowest channel id with no source (for test signals and the like), or -1 when
 * every channel is in use.
 */
export function firstEmptyChannel(state: Readonly<AppState>): number {
  return state.mix.channels.findIndex((c) => c.source === 'none');
}

// ---- Name matching against a labelled desk -------------------------------------

/**
 * Where a stem wants to go on a labelled desk. `names` are tried in order and
 * the first free channel with that name wins, so pooled targets (VOX 2..4,
 * Gtr 1..3) list every slot of the pool. `fixed` targets are placed before
 * pooled ones so "LeadVox" always gets VOX 1 even when "Vox.wav" sorts first.
 */
export interface StemTarget {
  names: string[];
  fixed: boolean;
}

const OH_SIDE_WORD = /(left|right)$/i;
const OH_SIDE_UPPER = /[LR]$/;
const OH_SIDE_SEP = /[\s_.-][lr]$/i;

function ohSide(base: string): 'L' | 'R' {
  const w = base.match(OH_SIDE_WORD);
  if (w) return w[1]!.toLowerCase() === 'left' ? 'L' : 'R';
  const u = base.match(OH_SIDE_UPPER);
  if (u) return u[0] as 'L' | 'R';
  const s = base.match(OH_SIDE_SEP);
  if (s) return s[0].slice(-1).toUpperCase() as 'L' | 'R';
  return 'L'; // a plain "OH" / "Overheads" (stereo file) goes to the left slot
}

/** Trailing or embedded instrument number: "ElecGtr2" -> 2, "Guitar 3" -> 3, "Vox" -> null. */
function trailingNumber(base: string): number | null {
  const m = base.match(/(\d+)\s*$/);
  return m ? Number(m[1]) : null;
}

const VOX_POOL = ['VOX 1', 'VOX 2', 'VOX 3', 'VOX 4'];
const BV_POOL = ['VOX 2', 'VOX 3', 'VOX 4'];
const GTR_POOL = ['Gtr 1', 'Gtr 2', 'Gtr 3'];

/**
 * Channel name(s) a stem file belongs on, on the worship-band desk layout, or
 * null when the file names nothing the desk has a channel for.
 */
export function stemTarget(fileName: string): StemTarget | null {
  const base = baseName(fileName);
  const fixed = (name: string): StemTarget => ({ names: [name], fixed: true });
  const pool = (names: string[]): StemTarget => ({ names, fixed: false });

  // Order matters: "synth bass" before bass and synth, "piano DI" before DI.
  if (/synth\s*bass|syn\s*bs|synbass|\bsub\s*bass|\bsub\b/i.test(base)) return fixed('SynBs');
  if (/kick|\bkik|\bbd\b|bass\s*drum/i.test(base)) return fixed('Kick');
  if (/snare|\bsnr|\bsd\b/i.test(base)) return fixed('Snare');
  if (/overhead|\boh\b|\boh[\s_-]?[lr]\b|^oh|cymbal/i.test(base)) return fixed(`OH ${ohSide(base)}`);
  if (/\btoms?\b|tom/i.test(base)) return fixed('Tom/OH');
  if (/piano|\bpno\b|\bkeys?\b/i.test(base)) return fixed('Piano');
  if (/bass|\bdi\b/i.test(base)) return fixed('Bass');
  if (/acoustic|\bac[\s_-]?gtr|\bag\b|\bacgtr/i.test(base)) return fixed('Inst 1');
  if (/electric|elec|gtr|guitar/i.test(base)) {
    const n = trailingNumber(base);
    if (n !== null && n >= 1 && n <= GTR_POOL.length) return fixed(GTR_POOL[n - 1]!);
    return pool(GTR_POOL);
  }
  if (/synth|\bpad\b|organ|hammond|\brhodes\b|\bwurli/i.test(base)) return fixed('Synth');
  if (/\btracks?\b|trax|playback|\bloops?\b|\bstems?\b|click|\bprogram/i.test(base)) return fixed('Trax');
  if (/headset|\bhs\b/i.test(base)) return fixed('Headst');
  if (/\bmc\b|host|pastor|speech|\btalk|spoken|announce|lectern|pulpit/i.test(base)) return fixed('MC');
  if (/lead|\bld\b|\bvox\s*1\b|\bvocal\s*1\b|\bvoc\s*1\b|\bvo\s*1\b/i.test(base)) return fixed('VOX 1');
  if (/back|\bbv|bgv|harm|choir/i.test(base)) return pool(BV_POOL);
  if (/vox|vocal|\bvoc\b|\bvo\b|\bsinger/i.test(base)) {
    // "Vox 2", "Vocal 3": numbered singers after the first are backing slots, in order.
    const n = trailingNumber(base);
    return pool(n !== null && n >= 2 ? BV_POOL : VOX_POOL);
  }
  return null;
}

function normName(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, ' ');
}

export interface DeskAssignment {
  /** Stems placed on a channel whose name fit the file. */
  matched: number;
  /** Stems placed on empty channels in filename order (file-derived name). */
  filled: number;
  /** Stems that found no free channel at all. */
  dropped: number;
  /** Ids of the channels that received a stem, in placement order. */
  channels: number[];
}

/**
 * Assign stems onto a labelled desk. A channel takes at most one stem and only
 * when it has no source yet. When no stem matches any channel name (a blank
 * desk, or a batch of unrelated files on an already-patched desk) this falls
 * back to assignStems, the plain filename-order behaviour. Faders of the
 * channels that get a stem move to 0 dB when they were at -inf.
 */
export function assignStemsToDesk(draft: AppState, stems: StemInfo[]): DeskAssignment {
  const sorted = sortStems(stems);
  const channels = draft.mix.channels;
  const byName = new Map<string, number[]>();
  for (const ch of channels) {
    if (ch.source !== 'none') continue;
    const k = normName(ch.name);
    const list = byName.get(k);
    if (list) list.push(ch.id);
    else byName.set(k, [ch.id]);
  }
  const taken = new Set<number>();
  const place = new Map<string, number>(); // stem id -> channel id

  const tryPlace = (s: StemInfo, t: StemTarget): boolean => {
    for (const name of t.names) {
      const ids = byName.get(normName(name));
      if (!ids) continue;
      const id = ids.find((i) => !taken.has(i));
      if (id === undefined) continue;
      taken.add(id);
      place.set(s.id, id);
      return true;
    }
    return false;
  };

  const targets = sorted.map((s) => ({ s, t: stemTarget(s.fileName) }));
  for (const { s, t } of targets) if (t?.fixed) tryPlace(s, t);
  for (const { s, t } of targets) if (t && !t.fixed) tryPlace(s, t);

  // A blank desk (every channel still has its factory name) keeps the plain
  // behaviour: filename order onto channels 1..N, replacing what was there.
  const factoryNamed = channels.every((c) => c.name === defaultChannel(c.id).name);
  if (place.size === 0 && factoryNamed) {
    const n = assignStems(draft, sorted);
    return { matched: 0, filled: n, dropped: sorted.length - n, channels: sorted.slice(0, n).map((_, i) => i) };
  }

  const out: DeskAssignment = { matched: 0, filled: 0, dropped: 0, channels: [] };
  const put = (s: StemInfo, id: number, rename: boolean): void => {
    const ch = channels[id];
    if (!ch) return;
    if (rename) ch.name = guessName(s.fileName);
    ch.source = 'stem';
    ch.stemId = s.id;
    ch.stereo = s.channels === 2;
    if (ch.fader === 0) ch.fader = 0.75;
    out.channels.push(id);
  };
  for (const s of sorted) {
    const id = place.get(s.id);
    if (id !== undefined) {
      put(s, id, false);
      out.matched++;
      continue;
    }
    const empty = channels.findIndex((c) => c.source === 'none' && !taken.has(c.id));
    if (empty < 0) {
      out.dropped++;
      continue;
    }
    taken.add(empty);
    put(s, empty, true);
    out.filled++;
  }
  draft.transport.duration = Math.max(draft.transport.duration, ...sorted.map((s) => s.duration));
  return out;
}
