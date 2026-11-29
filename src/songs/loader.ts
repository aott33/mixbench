// Fetch song packs and download stems: progress in bytes (per stem and total),
// a few downloads at a time, cancel with an AbortSignal, one retry on network
// or server errors, offline copies in Cache Storage (cache.ts). Decoding and
// channel assignment stay with main.ts (ctx.loadFiles with placement hints), so
// the engine is untouched: downloaded bytes are wrapped in File objects.
import type { UiContext } from '../ui/context';
import type { LoadFilesOptions, StemHint } from './assign';
import { cachedResponse, putCached } from './cache';
import {
  isAudioUrl,
  isZipUrl,
  ManifestError,
  parseManifestText,
  singleFilePack,
  urlFileName,
  type Song,
  type SongPack,
  type SongStem,
} from './manifest';
import { setNowLoaded } from './nowloaded';
import { extractEntries, groupByFolder, listStems, mimeFor, ZipError, type ZipGroup } from './zip';

export const CORS_MESSAGE = "This site doesn't allow Mixbench to download from it (CORS). Download the files and drop them in instead.";
export const OFFLINE_MESSAGE = 'Could not reach the site. Check the link and your connection.';

export type SongLoadErrorKind = 'cors' | 'network' | 'http' | 'manifest' | 'aborted' | 'zip' | 'empty';

export class SongLoadError extends Error {
  readonly kind: SongLoadErrorKind;
  constructor(kind: SongLoadErrorKind, message: string) {
    super(message);
    this.name = 'SongLoadError';
    this.kind = kind;
  }
}

export type LinkKind = 'pack' | 'zip' | 'audio';

/** What a link points at, by its extension: a manifest (default), a zip of stems or one audio file. */
export function linkKind(url: string): LinkKind {
  if (isZipUrl(url)) return 'zip';
  if (isAudioUrl(url)) return 'audio';
  return 'pack';
}

function isCrossOrigin(url: string): boolean {
  if (typeof location === 'undefined') return true;
  try {
    return new URL(url).origin !== location.origin;
  } catch {
    return true;
  }
}

function isAbort(err: unknown): boolean {
  return (err instanceof Error && err.name === 'AbortError') || (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError');
}

/** Turn a fetch failure into a SongLoadError with a message for the dialog. */
export function describeFetchError(err: unknown, url: string): SongLoadError {
  if (err instanceof SongLoadError) return err;
  if (isAbort(err)) return new SongLoadError('aborted', 'Cancelled');
  // fetch() rejects with a TypeError both for CORS refusals and for an
  // unreachable host; a cross-origin failure while online is almost always CORS.
  if (err instanceof TypeError) {
    const online = typeof navigator === 'undefined' || navigator.onLine !== false;
    if (isCrossOrigin(url) && online) return new SongLoadError('cors', CORS_MESSAGE);
    return new SongLoadError('network', OFFLINE_MESSAGE);
  }
  return new SongLoadError('network', err instanceof Error ? err.message : String(err));
}

const RETRY_DELAY_MS = 400;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new SongLoadError('aborted', 'Cancelled'));
      return;
    }
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(t);
      reject(new SongLoadError('aborted', 'Cancelled'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** fetch() with one retry on network errors and 5xx / 429 responses. */
export async function fetchWithRetry(url: string, signal?: AbortSignal, retries = 1): Promise<Response> {
  let attempt = 0;
  for (;;) {
    try {
      const res = await fetch(url, { signal, mode: 'cors', credentials: 'omit' });
      if (res.ok) return res;
      const retryable = res.status >= 500 || res.status === 429 || res.status === 408;
      if (!retryable || attempt >= retries) {
        throw new SongLoadError('http', `${res.status} ${res.statusText || 'error'} for ${urlFileName(url) || url}`);
      }
    } catch (err) {
      const e = describeFetchError(err, url);
      if (e.kind === 'aborted' || e.kind === 'cors' || e.kind === 'http' || attempt >= retries) throw e;
    }
    attempt++;
    await sleep(RETRY_DELAY_MS, signal);
  }
}

/**
 * Load a pack from a link: a manifest (JSON), or a zip / single audio file,
 * which become a one-song pack whose stems are downloaded later.
 */
export async function fetchPack(url: string, signal?: AbortSignal): Promise<SongPack> {
  const kind = linkKind(url);
  if (kind === 'audio') return singleFilePack(url);
  if (kind === 'zip') {
    const pack = singleFilePack(url);
    const song = pack.songs[0]!;
    song.stems = [{ file: url, url, name: song.title, archive: true }];
    song.attribution = `${urlFileName(url)} (zip) from ${new URL(url).hostname}`;
    return pack;
  }
  const res = await fetchWithRetry(url, signal);
  let text: string;
  try {
    text = await res.text();
  } catch (err) {
    throw describeFetchError(err, url);
  }
  try {
    return parseManifestText(text, res.url || url);
  } catch (err) {
    if (err instanceof ManifestError) throw new SongLoadError('manifest', err.message);
    throw err;
  }
}

// ---- stem downloads ------------------------------------------------------------

export type StemStatus = 'waiting' | 'downloading' | 'cached' | 'done' | 'failed';

export interface StemProgress {
  name: string;
  fileName: string;
  loaded: number;
  /** Known from Content-Length or the manifest; null while unknown. */
  total: number | null;
  status: StemStatus;
}

export interface DownloadProgress {
  loadedBytes: number;
  /** null when any stem's size is still unknown. */
  totalBytes: number | null;
  /** Stems finished (downloaded or from cache). */
  done: number;
  count: number;
  stems: StemProgress[];
  /** True when at least one stem came from Cache Storage. */
  fromCache: boolean;
}

export interface DownloadedStem {
  file: File;
  hint: StemHint | null;
  fromCache: boolean;
}

export interface DownloadOptions {
  signal?: AbortSignal;
  onProgress?: (p: DownloadProgress) => void;
  /** Parallel downloads (default 3). */
  concurrency?: number;
  /** Read from and write to Cache Storage (default true). */
  useCache?: boolean;
  /**
   * A zip whose audio sits in several folders: pick the folder to load (null
   * cancels). Without it everything in the zip is loaded.
   */
  chooseZipGroup?: (groups: ZipGroup[]) => Promise<ZipGroup | null>;
  /** Unzip progress for a zip link ("Unzipping 7 of 18: Kick.wav"). */
  onUnzip?: (index: number, count: number, fileName: string) => void;
}

/** Stem file names inside one song, made unique ("Kick.wav", "Kick (2).wav"). */
export function stemFileNames(stems: ReadonlyArray<Pick<SongStem, 'url' | 'name'>>): string[] {
  const seen = new Map<string, number>();
  return stems.map((s) => {
    let name = urlFileName(s.url) || `${s.name}.wav`;
    const n = seen.get(name.toLowerCase()) ?? 0;
    seen.set(name.toLowerCase(), n + 1);
    if (n > 0) name = name.replace(/(\.[^.]+)?$/, ` (${n + 1})$1`);
    return name;
  });
}

/** Sum progress of the stems into the totals (pure; unit tested). */
export function summarise(stems: StemProgress[], fromCache: boolean): DownloadProgress {
  let loaded = 0;
  let total: number | null = 0;
  let done = 0;
  for (const s of stems) {
    loaded += s.loaded;
    if (total !== null) total = s.total === null ? null : total + s.total;
    if (s.status === 'done' || s.status === 'cached') done++;
  }
  return { loadedBytes: loaded, totalBytes: total, done, count: stems.length, stems, fromCache };
}

/** Read a response body in chunks, reporting bytes as they arrive. */
async function readBody(res: Response, onBytes: (loaded: number, total: number | null) => void, signal?: AbortSignal): Promise<ArrayBuffer> {
  const lenHeader = res.headers.get('content-length');
  const total = lenHeader && /^\d+$/.test(lenHeader) ? Number(lenHeader) : null;
  const reader = res.body?.getReader();
  if (!reader) {
    const buf = await res.arrayBuffer();
    onBytes(buf.byteLength, buf.byteLength);
    return buf;
  }
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    if (signal?.aborted) {
      await reader.cancel().catch(() => undefined);
      throw new SongLoadError('aborted', 'Cancelled');
    }
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onBytes(loaded, total);
  }
  const out = new Uint8Array(loaded);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out.buffer;
}

async function runPool<T>(items: T[], concurrency: number, work: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      await work(items[i]!, i);
    }
  });
  await Promise.all(workers);
}

/**
 * Download every stem of a song (cache first). Resolves with the bytes in stem
 * order; rejects with a SongLoadError (kind 'aborted' when cancelled). A zip
 * "archive" stem is expanded into its audio files.
 */
export async function downloadSong(song: Song, opts: DownloadOptions = {}): Promise<DownloadedStem[]> {
  const { signal, onProgress, concurrency = 3, useCache = true, chooseZipGroup, onUnzip } = opts;
  const fileNames = stemFileNames(song.stems);
  const progress: StemProgress[] = song.stems.map((s, i) => ({
    name: s.name,
    fileName: fileNames[i]!,
    loaded: 0,
    total: s.bytes ?? null,
    status: 'waiting',
  }));
  let fromCache = false;
  const report = (): void => onProgress?.(summarise(progress, fromCache));
  report();

  const results: Array<DownloadedStem[] | null> = song.stems.map(() => null);
  let failure: SongLoadError | null = null;
  const controller = new AbortController();
  const stop = (): void => controller.abort();
  signal?.addEventListener('abort', stop, { once: true });
  if (signal?.aborted) stop();
  const inner = controller.signal;

  const finish = async (i: number, stem: SongStem, data: ArrayBuffer, contentType: string, cached: boolean): Promise<void> => {
    const p = progress[i]!;
    p.loaded = data.byteLength;
    p.total = data.byteLength;
    p.status = cached ? 'cached' : 'done';
    if (stem.archive) {
      results[i] = await expandArchive(data, p.fileName, cached, inner, chooseZipGroup, onUnzip);
      return;
    }
    const hint: StemHint = {};
    if (stem.channel !== undefined) hint.channel = stem.channel;
    if (stem.name) hint.name = stem.name;
    if (stem.stereo !== undefined) hint.stereo = stem.stereo;
    const type = contentType.startsWith('audio/') ? contentType : mimeFor(p.fileName);
    results[i] = [{ file: new File([data], p.fileName, { type }), hint: Object.keys(hint).length ? hint : null, fromCache: cached }];
  };

  await runPool(song.stems, concurrency, async (stem, i) => {
    if (failure || inner.aborted) return;
    const p = progress[i]!;
    try {
      if (useCache) {
        const hit = await cachedResponse(stem.url);
        if (hit) {
          const data = await hit.arrayBuffer();
          fromCache = true;
          await finish(i, stem, data, hit.headers.get('content-type') ?? 'application/octet-stream', true);
          report();
          return;
        }
      }
      p.status = 'downloading';
      report();
      const res = await fetchWithRetry(stem.url, inner);
      const data = await readBody(
        res,
        (loaded, total) => {
          p.loaded = loaded;
          if (total !== null) p.total = total;
          report();
        },
        inner,
      );
      const contentType = res.headers.get('content-type') ?? 'application/octet-stream';
      if (useCache) await putCached(stem.url, data, contentType);
      await finish(i, stem, data, contentType, false);
      report();
    } catch (err) {
      p.status = 'failed';
      const e = describeFetchError(err, stem.url);
      if (!failure) failure = e;
      // One failure cancels the rest: a song with a missing stem is not useful.
      controller.abort();
      report();
    }
  });
  signal?.removeEventListener('abort', stop);
  if (signal?.aborted && !failure) failure = new SongLoadError('aborted', 'Cancelled');
  if (failure) throw failure;
  const out: DownloadedStem[] = [];
  for (const r of results) if (r) out.push(...r);
  if (out.length === 0) throw new SongLoadError('empty', 'Nothing to load');
  return out;
}

// ---- onto the desk -------------------------------------------------------------

/** Files and placement hints for ctx.loadFiles, from downloaded stems. */
export function toFiles(stems: DownloadedStem[]): { files: File[]; options: LoadFilesOptions } {
  const hints: Record<string, StemHint> = {};
  for (const s of stems) if (s.hint) hints[s.file.name] = s.hint;
  return { files: stems.map((s) => s.file), options: { hints, replace: true } };
}

/** Audio files out of a downloaded zip, one folder of it when the user picks one. */
async function expandArchive(
  data: ArrayBuffer,
  zipName: string,
  cached: boolean,
  signal: AbortSignal,
  choose?: (groups: ZipGroup[]) => Promise<ZipGroup | null>,
  onUnzip?: (index: number, count: number, fileName: string) => void,
): Promise<DownloadedStem[]> {
  const blob = new Blob([data]);
  let entries;
  try {
    entries = await listStems(blob);
  } catch (err) {
    throw new SongLoadError('zip', err instanceof ZipError ? err.message : `${zipName} is not a zip Mixbench can open`);
  }
  if (entries.length === 0) throw new SongLoadError('empty', `${zipName} has no audio files in it`);
  const groups = groupByFolder(entries);
  if (groups.length > 1 && choose) {
    const g = await choose(groups);
    if (!g) throw new SongLoadError('aborted', 'Cancelled');
    entries = g.entries;
  }
  try {
    let lastIndex = 0;
    const files = await extractEntries(blob, entries, {
      signal,
      onProgress: (p) => {
        if (p.index === lastIndex) return;
        lastIndex = p.index;
        onUnzip?.(p.index, p.count, p.fileName);
      },
    });
    return files.map((file) => ({ file, hint: null, fromCache: cached }));
  } catch (err) {
    if (err instanceof ZipError) throw new SongLoadError('zip', err.message);
    throw describeFetchError(err, zipName);
  }
}

export interface LoadSongOptions extends DownloadOptions {
  /** Called when the download is complete and decoding starts. */
  onDecoding?: () => void;
}

/**
 * Download (or read from the cache), decode and assign a song. Replaces the
 * stems already on the desk. Rejects with SongLoadError; cancelled downloads
 * reject with kind 'aborted'.
 */
export async function loadSongIntoDesk(ctx: UiContext, song: Song, opts: LoadSongOptions = {}): Promise<void> {
  const stems = await downloadSong(song, opts);
  if (opts.signal?.aborted) throw new SongLoadError('aborted', 'Cancelled');
  opts.onDecoding?.();
  const { files, options } = toFiles(stems);
  const result = await ctx.loadFiles(files, options);
  if (!result || result.loaded > 0) setNowLoaded(song);
}
