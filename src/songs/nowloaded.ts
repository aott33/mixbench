// Which song is on the desk right now, for the attribution line in the Songs
// dialog and the top bar ("Now loaded: Title by Artist (licence)").
import type { Song } from './manifest';

export interface NowLoaded {
  title: string;
  artist: string;
  licence: string;
  licenceUrl?: string;
  attribution: string;
  sourceUrl?: string;
}

let current: NowLoaded | null = null;
const listeners = new Set<(now: NowLoaded | null) => void>();

export function nowLoaded(): NowLoaded | null {
  return current;
}

export function setNowLoaded(song: Song | NowLoaded | null): void {
  current = song
    ? {
        title: song.title,
        artist: song.artist,
        licence: song.licence,
        attribution: song.attribution,
        ...(song.licenceUrl ? { licenceUrl: song.licenceUrl } : {}),
        ...(song.sourceUrl ? { sourceUrl: song.sourceUrl } : {}),
      }
    : null;
  for (const l of listeners) l(current);
}

export function onNowLoadedChange(fn: (now: NowLoaded | null) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** "Now loaded: Title by Artist (CC BY 4.0)" or '' when no song is loaded. Pure. */
export function nowLoadedText(now: NowLoaded | null = current): string {
  if (!now) return '';
  return `Now loaded: ${now.title} by ${now.artist} (${now.licence})`;
}
