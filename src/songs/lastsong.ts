// The last song's source files, kept in Cache Storage so the restored mix can
// hear its stems after a reload. One song at a time; the original bytes, not
// decoded audio. Cache Storage can be missing (private windows, plain http):
// every call then does nothing and reports it.
import { cacheAvailable, requestPersistence, sumBytes } from './cache';

export const LAST_SONG_CACHE_NAME = 'mixbench-last-song-v1';
/** Songs bigger than this are not kept (a 24-track WAV album side is ~1 GB). */
export const LAST_SONG_MAX_BYTES = 1.5e9;

const NAME_HEADER = 'x-mixbench-name';
const BYTES_HEADER = 'x-mixbench-bytes';
const MTIME_HEADER = 'x-mixbench-mtime';
const KEY_PREFIX = '/__mixbench/last-song/';

/** Cache key for the i-th file; the name travels in a header (it may hold any character). */
export function lastSongKey(index: number): string {
  return `${KEY_PREFIX}${index}`;
}

/** Index out of a key, or -1 for a key that is not ours. */
export function lastSongIndex(url: string): number {
  const i = url.indexOf(KEY_PREFIX);
  if (i < 0) return -1;
  const n = Number(url.slice(i + KEY_PREFIX.length));
  return Number.isInteger(n) && n >= 0 ? n : -1;
}

/** True when a song of this size may be kept. */
export function fitsLastSong(files: ReadonlyArray<{ size: number }>, max = LAST_SONG_MAX_BYTES): boolean {
  return files.length > 0 && sumBytes(files.map((f) => f.size)) <= max;
}

/** The file names the saved mix needs that the cached song has. Pure; names match ignoring case. */
export function cachedMatches(wanted: readonly string[], cachedNames: readonly string[]): string[] {
  const have = new Set(cachedNames.map((n) => n.toLowerCase()));
  return wanted.filter((w) => have.has(w.toLowerCase()));
}

async function openIfExists(create: boolean): Promise<Cache | null> {
  if (!cacheAvailable()) return null;
  try {
    if (!create && !(await caches.has(LAST_SONG_CACHE_NAME))) return null;
    return await caches.open(LAST_SONG_CACHE_NAME);
  } catch {
    return null;
  }
}

/**
 * Replace the kept song with these files. Returns false when nothing was kept
 * (too big, storage missing or full); the previous song is then gone too, so a
 * stale song is never restored over a new mix.
 */
export async function rememberLastSong(files: File[]): Promise<boolean> {
  if (!cacheAvailable()) return false;
  await forgetLastSong();
  if (!fitsLastSong(files)) return false;
  const c = await openIfExists(true);
  if (!c) return false;
  try {
    for (let i = 0; i < files.length; i++) {
      const f = files[i]!;
      const res = new Response(f, {
        headers: {
          'content-type': f.type || 'application/octet-stream',
          'content-length': String(f.size),
          [BYTES_HEADER]: String(f.size),
          [NAME_HEADER]: encodeURIComponent(f.name),
          [MTIME_HEADER]: String(f.lastModified || 0),
        },
      });
      await c.put(lastSongKey(i), res);
    }
    void requestPersistence();
    return true;
  } catch {
    // Quota exceeded part way: drop the half song.
    await forgetLastSong();
    return false;
  }
}

/** The kept song as File objects in load order; [] when none. */
export async function loadLastSong(): Promise<File[]> {
  const c = await openIfExists(false);
  if (!c) return [];
  try {
    const keys = await c.keys();
    const out: Array<{ index: number; file: File }> = [];
    for (const req of keys) {
      const index = lastSongIndex(req.url);
      if (index < 0) continue;
      const res = await c.match(req);
      if (!res) continue;
      const name = decodeURIComponent(res.headers.get(NAME_HEADER) ?? '');
      if (!name) continue;
      const blob = await res.blob();
      const mtime = Number(res.headers.get(MTIME_HEADER) ?? 0) || Date.now();
      out.push({ index, file: new File([blob], name, { type: res.headers.get('content-type') ?? '', lastModified: mtime }) });
    }
    out.sort((a, b) => a.index - b.index);
    return out.map((o) => o.file);
  } catch {
    return [];
  }
}

/** Names of the kept files without reading their bytes. */
export async function lastSongNames(): Promise<string[]> {
  const c = await openIfExists(false);
  if (!c) return [];
  try {
    const names: string[] = [];
    for (const req of await c.keys()) {
      const res = await c.match(req);
      const name = decodeURIComponent(res?.headers.get(NAME_HEADER) ?? '');
      if (name) names.push(name);
    }
    return names;
  } catch {
    return [];
  }
}

export async function forgetLastSong(): Promise<void> {
  if (!cacheAvailable()) return;
  try {
    await caches.delete(LAST_SONG_CACHE_NAME);
  } catch {
    /* best effort */
  }
}
