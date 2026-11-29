// Offline copies of downloaded stems, in Cache Storage keyed by stem URL.
// Cache Storage is unavailable in some private windows and on plain http
// (not localhost); then nothing is cached and the dialog says so.
// The pure helpers (cacheKey, sumBytes) are unit tested; the browser parts are
// covered by the Playwright spec in Chromium.
import type { Song } from './manifest';

export const SONG_CACHE_NAME = 'mixbench-songs-v1';
/** Response header the cache adds so cachedBytes() needs no body reads. */
const BYTES_HEADER = 'x-mixbench-bytes';

export function cacheAvailable(): boolean {
  try {
    return typeof caches !== 'undefined' && typeof caches.open === 'function';
  } catch {
    return false;
  }
}

/** Cache key for a stem URL: the URL without its fragment. */
export function cacheKey(url: string): string {
  const i = url.indexOf('#');
  return i >= 0 ? url.slice(0, i) : url;
}

/** Sum of byte counts, ignoring unknowns. */
export function sumBytes(sizes: ReadonlyArray<number | null | undefined>): number {
  let n = 0;
  for (const s of sizes) if (typeof s === 'number' && Number.isFinite(s) && s > 0) n += s;
  return n;
}

async function open(): Promise<Cache | null> {
  if (!cacheAvailable()) return null;
  try {
    return await caches.open(SONG_CACHE_NAME);
  } catch {
    return null;
  }
}

let persistAsked = false;
/**
 * Ask the browser to keep this origin's storage when space runs low. Called the
 * first time something is cached; harmless where unsupported.
 */
export async function requestPersistence(): Promise<boolean> {
  if (persistAsked) return false;
  persistAsked = true;
  try {
    const st = navigator.storage;
    if (!st || typeof st.persist !== 'function') return false;
    if (typeof st.persisted === 'function' && (await st.persisted())) return true;
    return await st.persist();
  } catch {
    return false;
  }
}

/** Cached bytes of a stem URL, or null when not cached. */
export async function cachedResponse(url: string): Promise<Response | null> {
  const c = await open();
  if (!c) return null;
  try {
    return (await c.match(cacheKey(url))) ?? null;
  } catch {
    return null;
  }
}

/** Store downloaded bytes for a stem URL. Returns false when nothing could be cached. */
export async function putCached(url: string, data: ArrayBuffer, contentType = 'application/octet-stream'): Promise<boolean> {
  const c = await open();
  if (!c) return false;
  try {
    const res = new Response(data, {
      headers: { 'content-type': contentType, 'content-length': String(data.byteLength), [BYTES_HEADER]: String(data.byteLength) },
    });
    await c.put(cacheKey(url), res);
    void requestPersistence();
    return true;
  } catch {
    // Quota exceeded or storage blocked: play on without a cache.
    return false;
  }
}

/** True when every stem of the song is cached. */
export async function isCached(song: Pick<Song, 'stems'>): Promise<boolean> {
  const c = await open();
  if (!c) return false;
  try {
    for (const s of song.stems) if (!(await c.match(cacheKey(s.url)))) return false;
    return true;
  } catch {
    return false;
  }
}

/** How many of the song's stems are cached. */
export async function cachedStemCount(song: Pick<Song, 'stems'>): Promise<number> {
  const c = await open();
  if (!c) return 0;
  let n = 0;
  try {
    for (const s of song.stems) if (await c.match(cacheKey(s.url))) n++;
  } catch {
    /* counted so far */
  }
  return n;
}

async function responseBytes(res: Response): Promise<number | null> {
  const h = res.headers.get(BYTES_HEADER) ?? res.headers.get('content-length');
  if (h !== null && /^\d+$/.test(h)) return Number(h);
  try {
    return (await res.clone().arrayBuffer()).byteLength;
  } catch {
    return null;
  }
}

/** Bytes held in the song cache (sum over every cached stem). */
export async function cachedBytes(): Promise<number> {
  const c = await open();
  if (!c) return 0;
  try {
    const keys = await c.keys();
    const sizes: Array<number | null> = [];
    for (const req of keys) {
      const res = await c.match(req);
      sizes.push(res ? await responseBytes(res) : null);
    }
    return sumBytes(sizes);
  } catch {
    return 0;
  }
}

/** Bytes cached for one song. */
export async function cachedSongBytes(song: Pick<Song, 'stems'>): Promise<number> {
  const c = await open();
  if (!c) return 0;
  const sizes: Array<number | null> = [];
  try {
    for (const s of song.stems) {
      const res = await c.match(cacheKey(s.url));
      if (res) sizes.push(await responseBytes(res));
    }
  } catch {
    /* summed so far */
  }
  return sumBytes(sizes);
}

/** Remove a song's stems from the cache. */
export async function deleteSong(song: Pick<Song, 'stems'>): Promise<void> {
  const c = await open();
  if (!c) return;
  try {
    for (const s of song.stems) await c.delete(cacheKey(s.url));
  } catch {
    /* best effort */
  }
}

/** Drop the whole song cache. */
export async function clearSongCache(): Promise<void> {
  if (!cacheAvailable()) return;
  try {
    await caches.delete(SONG_CACHE_NAME);
  } catch {
    /* best effort */
  }
}
