// Turn loaded stems into channel assignments. Pure; unit tested.
import type { AppState } from './model';
import { NUM_CHANNELS } from './model';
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

/** Guess a short channel name from a filename, e.g. "03_SnareTop.wav" -> "Snare". */
export function guessName(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, '').replace(/^\d+[\s_.-]*/, '');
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
