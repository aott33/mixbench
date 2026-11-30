// Put a song's stems on the desk. Pure; unit tested.
//
// A song pack can say where each stem belongs: `channel` pins it to a desk
// channel (1-based), `name` is a channel-name hint ("Kick", "VOX 1") that goes
// through the same matching as a dropped file called Kick.wav. main.ts calls
// placeSongStems from ctx.loadFiles when the caller passes hints.
import type { AppState } from '../state/model';
import { assignStemsToDesk, guessName } from '../state/assign';
import type { StemInfo } from '../audio/types';

/** Where a loaded file wants to go. Keyed by file name in LoadFilesOptions.hints. */
export interface StemHint {
  /** 1-based desk channel. Takes the channel even when it already has a source. */
  channel?: number;
  /** Channel-name hint used instead of the file name for matching and naming. */
  name?: string;
  stereo?: boolean;
}

/** Options the Songs feature passes to ctx.loadFiles (hook in ui/context.ts). */
export interface LoadFilesOptions {
  /** Placement hints by file name. */
  hints?: Record<string, StemHint>;
  /** Clear every stem channel first (a new song replaces the old one). */
  replace?: boolean;
  /** Skip the "Loading…" / "Loaded" toasts (the caller reports progress itself). */
  quiet?: boolean;
  /** false: do not keep these files as the last song (they came out of that cache). Default true. */
  remember?: boolean;
}

export interface SongPlacement {
  /** Stems pinned by `channel`. */
  pinned: number;
  /** Stems placed on a channel whose name fit the hint or file name. */
  matched: number;
  /** Stems placed on empty channels with a derived name. */
  filled: number;
  /** Stems that found no channel. */
  dropped: number;
  /** Ids of the channels that received a stem, in placement order. */
  channels: number[];
}

/** Set every stem channel back to no source (buffers stay in the engine until it drops them). */
export function clearStemChannels(draft: AppState): string[] {
  const ids: string[] = [];
  for (const ch of draft.mix.channels) {
    if (ch.source !== 'stem') continue;
    if (ch.stemId) ids.push(ch.stemId);
    ch.source = 'none';
    ch.stemId = null;
    ch.stereo = false;
  }
  if (draft.mix.channels.every((c) => c.source === 'none')) draft.transport.duration = 0;
  return ids;
}

/** A file name the desk matcher understands for a channel-name hint ("VOX 1" -> "VOX 1.wav"). */
export function hintFileName(hint: string): string {
  return `${hint.trim()}.wav`;
}

/**
 * Place stems using their hints: pinned channels first, then name matching on
 * the labelled desk (assignStemsToDesk), which also fills empty channels.
 * Stems with no hint behave like dropped files.
 */
export function placeSongStems(draft: AppState, stems: StemInfo[], hints: Record<string, StemHint>): SongPlacement {
  const out: SongPlacement = { pinned: 0, matched: 0, filled: 0, dropped: 0, channels: [] };
  const rest: StemInfo[] = [];
  const nameById = new Map<string, string>();
  for (const s of stems) {
    const h = hints[s.fileName];
    const ch = h?.channel !== undefined ? draft.mix.channels[h.channel - 1] : undefined;
    if (h && ch) {
      ch.source = 'stem';
      ch.stemId = s.id;
      ch.stereo = h.stereo ?? s.channels === 2;
      if (h.name) ch.name = h.name;
      if (ch.fader === 0) ch.fader = 0.75;
      out.pinned++;
      out.channels.push(ch.id);
      continue;
    }
    if (h?.name) {
      // Match and name by the hint, not the file name; keep the real id.
      rest.push({ ...s, fileName: hintFileName(h.name) });
      nameById.set(s.id, h.name);
    } else rest.push(s);
  }
  if (rest.length > 0) {
    const placed = assignStemsToDesk(draft, rest);
    out.matched = placed.matched;
    out.filled = placed.filled;
    out.dropped = placed.dropped;
    out.channels.push(...placed.channels);
    // Filled channels got guessName("VOX 1.wav") = "Vox 1"; prefer the pack's own spelling.
    for (const id of placed.channels) {
      const ch = draft.mix.channels[id];
      const hint = ch?.stemId ? nameById.get(ch.stemId) : undefined;
      if (ch && hint && ch.name === guessName(hintFileName(hint))) ch.name = hint;
    }
  }
  draft.transport.duration = Math.max(draft.transport.duration, ...stems.map((s) => s.duration));
  return out;
}
