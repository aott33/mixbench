// Download logic with a stubbed fetch: progress, concurrency, retry, cancel,
// CORS wording, zip links. No Cache Storage in node, so useCache is a no-op.
import { zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CORS_MESSAGE,
  describeFetchError,
  downloadSong,
  fetchPack,
  fetchWithRetry,
  linkKind,
  SongLoadError,
  stemFileNames,
  summarise,
  toFiles,
  type DownloadProgress,
  type StemProgress,
} from '../../src/songs/loader';
import type { Song } from '../../src/songs/manifest';

const PACK_URL = 'https://stems.example.org/pack.json';

function song(n = 3, bytes?: number): Song {
  return {
    id: 's',
    title: 'S',
    artist: 'A',
    licence: 'CC0',
    attribution: 'S by A',
    packUrl: PACK_URL,
    stems: Array.from({ length: n }, (_, i) => ({
      file: `s/${i}.wav`,
      url: `https://stems.example.org/s/${i}.wav`,
      name: ['Kick', 'Snare', 'VOX 1', 'Bass'][i] ?? `T${i}`,
      ...(i === 0 ? { channel: 1 } : {}),
      ...(bytes !== undefined ? { bytes } : {}),
    })),
  };
}

/** A response streamed in `chunks` pieces, optionally without Content-Length. */
function streamed(size: number, chunks = 4, withLength = true): Response {
  const per = Math.ceil(size / chunks);
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(ctrl) {
      if (sent >= size) {
        ctrl.close();
        return;
      }
      const n = Math.min(per, size - sent);
      ctrl.enqueue(new Uint8Array(n).fill(7));
      sent += n;
    },
  });
  const headers: Record<string, string> = { 'content-type': 'audio/wav' };
  if (withLength) headers['content-length'] = String(size);
  return new Response(body, { status: 200, headers });
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('downloadSong', () => {
  it('downloads every stem with byte progress, at most 3 at a time, and keeps hints', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    fetchMock.mockImplementation(async (url: string) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return streamed(url.endsWith('0.wav') ? 4000 : 1000, 4);
    });
    const reports: DownloadProgress[] = [];
    const out = await downloadSong(song(6), { onProgress: (p) => reports.push(p) });
    expect(out).toHaveLength(6);
    expect(out[0]!.file.name).toBe('0.wav');
    expect(out[0]!.file.size).toBe(4000);
    expect(out[0]!.file.type).toBe('audio/wav');
    expect(out[0]!.hint).toEqual({ channel: 1, name: 'Kick' });
    expect(out[1]!.hint).toEqual({ name: 'Snare' });
    expect(maxInFlight).toBeLessThanOrEqual(3);
    expect(maxInFlight).toBeGreaterThan(1);
    const last = reports[reports.length - 1]!;
    expect(last.loadedBytes).toBe(4000 + 5 * 1000);
    expect(last.totalBytes).toBe(9000);
    expect(last.done).toBe(6);
    expect(last.count).toBe(6);
    // Progress grew monotonically and reported partial bytes along the way.
    const loaded = reports.map((r) => r.loadedBytes);
    expect(loaded.some((n) => n > 0 && n < 9000)).toBe(true);
    for (let i = 1; i < loaded.length; i++) expect(loaded[i]!).toBeGreaterThanOrEqual(loaded[i - 1]!);
    // Stems were handed over in manifest order whatever finished first.
    expect(out.map((s) => s.file.name)).toEqual(['0.wav', '1.wav', '2.wav', '3.wav', '4.wav', '5.wav']);
    const { files, options } = toFiles(out);
    expect(files.map((f) => f.name)).toEqual(out.map((s) => s.file.name));
    expect(options.replace).toBe(true);
    expect(options.hints!['0.wav']).toEqual({ channel: 1, name: 'Kick' });
  });

  it('uses the manifest sizes while Content-Length is missing', async () => {
    fetchMock.mockImplementation(async () => streamed(500, 2, false));
    const reports: DownloadProgress[] = [];
    await downloadSong(song(2, 500), { onProgress: (p) => reports.push(p) });
    expect(reports[0]!.totalBytes).toBe(1000);
    expect(reports[reports.length - 1]!.totalBytes).toBe(1000);
  });

  it('total is unknown (null) when neither header nor manifest says', async () => {
    fetchMock.mockImplementation(async () => streamed(500, 2, false));
    const reports: DownloadProgress[] = [];
    await downloadSong(song(2), { onProgress: (p) => reports.push(p) });
    expect(reports[0]!.totalBytes).toBeNull();
    expect(reports[reports.length - 1]!.totalBytes).toBe(1000); // known once downloaded
  });

  it('retries a 500 once, then gives up with the status', async () => {
    fetchMock.mockImplementation(async () => new Response('nope', { status: 500, statusText: 'Server Error' }));
    await expect(downloadSong(song(1), { concurrency: 1 })).rejects.toMatchObject({ kind: 'http', message: /500 Server Error for 0\.wav/ });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('succeeds when the retry works', async () => {
    let n = 0;
    fetchMock.mockImplementation(async () => (n++ === 0 ? new Response('', { status: 503 }) : streamed(100)));
    const out = await downloadSong(song(1));
    expect(out[0]!.file.size).toBe(100);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry a 404', async () => {
    fetchMock.mockImplementation(async () => new Response('', { status: 404, statusText: 'Not Found' }));
    await expect(downloadSong(song(1))).rejects.toMatchObject({ kind: 'http', message: /404/ });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports a cross-origin fetch failure as CORS with the drop-in advice', async () => {
    fetchMock.mockImplementation(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(downloadSong(song(1))).rejects.toMatchObject({ kind: 'cors', message: CORS_MESSAGE });
    expect(fetchMock).toHaveBeenCalledTimes(1); // no point retrying a CORS refusal
  });

  it('cancels: the promise rejects with kind aborted and in-flight stems stop', async () => {
    const ac = new AbortController();
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      await new Promise<void>((resolve, reject) => {
        init.signal!.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        setTimeout(resolve, 200);
      });
      return streamed(100);
    });
    const p = downloadSong(song(5), { signal: ac.signal });
    setTimeout(() => ac.abort(), 20);
    await expect(p).rejects.toMatchObject({ kind: 'aborted' });
  });

  it('one failed stem stops the rest and surfaces that error', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith('1.wav')) return new Response('', { status: 403, statusText: 'Forbidden' });
      await new Promise((r) => setTimeout(r, 10));
      return streamed(100);
    });
    await expect(downloadSong(song(6))).rejects.toMatchObject({ kind: 'http', message: /403/ });
    expect(fetchMock.mock.calls.length).toBeLessThan(6);
  });

  it('expands a zip link into its audio files, asking which folder when there are several', async () => {
    const zipped = zipSync({ 'A/Kick.wav': new Uint8Array(100).fill(1), 'B/Vox.wav': new Uint8Array(50).fill(2), 'B/Bass.wav': new Uint8Array(60).fill(3) });
    fetchMock.mockImplementation(async () => new Response(zipped, { status: 200, headers: { 'content-type': 'application/zip' } }));
    const pack = await fetchPack('https://cdn.example.net/songs/Song.zip');
    expect(pack.songs[0]!.stems[0]!.archive).toBe(true);
    const unzip: string[] = [];
    const out = await downloadSong(pack.songs[0]!, {
      chooseZipGroup: async (groups) => groups.find((g) => g.folder === 'B') ?? null,
      onUnzip: (i, n, name) => unzip.push(`${i}/${n} ${name}`),
    });
    expect(out.map((s) => s.file.name)).toEqual(['Bass.wav', 'Vox.wav']);
    expect(out[0]!.hint).toBeNull();
    expect(unzip).toEqual(['1/2 Bass.wav', '2/2 Vox.wav']);
    // Without a chooser everything is loaded.
    const all = await downloadSong(pack.songs[0]!);
    expect(all.map((s) => s.file.name)).toEqual(['Kick.wav', 'Bass.wav', 'Vox.wav']);
    // A zip with no audio is an error the user can read.
    fetchMock.mockImplementation(async () => new Response(zipSync({ 'a.txt': new Uint8Array(3) }), { status: 200 }));
    await expect(downloadSong(pack.songs[0]!)).rejects.toMatchObject({ kind: 'empty' });
    fetchMock.mockImplementation(async () => new Response(new Uint8Array(300), { status: 200 }));
    await expect(downloadSong(pack.songs[0]!)).rejects.toMatchObject({ kind: 'zip' });
  });
});

describe('fetchPack', () => {
  it('fetches and validates a manifest, resolving stems against the final URL', async () => {
    const manifest = { app: 'mixbench', kind: 'songpack', version: 1, title: 'P', songs: [{ id: 'a', title: 'A', artist: 'B', licence: 'CC0', attribution: 'x', stems: [{ file: 'a/k.wav', name: 'Kick' }] }] };
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(manifest), { status: 200 }));
    const pack = await fetchPack(PACK_URL);
    expect(pack.songs[0]!.stems[0]!.url).toBe('https://stems.example.org/a/k.wav');
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ mode: 'cors', credentials: 'omit' });
  });

  it('turns manifest problems into a SongLoadError of kind manifest', async () => {
    fetchMock.mockImplementation(async () => new Response('{"app":"x"}', { status: 200 }));
    await expect(fetchPack(PACK_URL)).rejects.toMatchObject({ kind: 'manifest', message: /not a Mixbench song pack/ });
    fetchMock.mockImplementation(async () => new Response('<html>', { status: 200 }));
    await expect(fetchPack(PACK_URL)).rejects.toMatchObject({ kind: 'manifest', message: /not valid JSON/ });
  });

  it('a direct audio link needs no fetch', async () => {
    const pack = await fetchPack('https://cdn.example.net/x/Vox.mp3');
    expect(pack.songs[0]!.stems[0]!.url).toBe('https://cdn.example.net/x/Vox.mp3');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('linkKind by extension', () => {
    expect(linkKind('https://x/a.zip')).toBe('zip');
    expect(linkKind('https://x/a.flac')).toBe('audio');
    expect(linkKind('https://x/pack.json')).toBe('pack');
    expect(linkKind('https://x/pack')).toBe('pack');
  });
});

describe('helpers', () => {
  it('fetchWithRetry passes the signal and surfaces abort', async () => {
    const ac = new AbortController();
    ac.abort();
    fetchMock.mockImplementation(async () => {
      throw Object.assign(new Error('x'), { name: 'AbortError' });
    });
    await expect(fetchWithRetry('https://x/y', ac.signal)).rejects.toMatchObject({ kind: 'aborted' });
  });

  it('describeFetchError', () => {
    expect(describeFetchError(new SongLoadError('http', 'm'), 'https://x').kind).toBe('http');
    expect(describeFetchError(new TypeError('Failed to fetch'), 'https://x').kind).toBe('cors');
    expect(describeFetchError(new Error('boom'), 'https://x')).toMatchObject({ kind: 'network', message: 'boom' });
  });

  it('stemFileNames makes duplicate names unique', () => {
    expect(stemFileNames([{ url: 'https://x/a/Kick.wav', name: 'Kick' }, { url: 'https://x/b/kick.wav', name: 'Kick 2' }, { url: 'https://x/', name: 'Vox' }])).toEqual([
      'Kick.wav',
      'kick (2).wav',
      'Vox.wav',
    ]);
  });

  it('summarise totals and done counts', () => {
    const stems: StemProgress[] = [
      { name: 'a', fileName: 'a', loaded: 10, total: 100, status: 'downloading' },
      { name: 'b', fileName: 'b', loaded: 50, total: 50, status: 'done' },
      { name: 'c', fileName: 'c', loaded: 5, total: 5, status: 'cached' },
    ];
    expect(summarise(stems, true)).toMatchObject({ loadedBytes: 65, totalBytes: 155, done: 2, count: 3, fromCache: true });
    stems[0]!.total = null;
    expect(summarise(stems, false).totalBytes).toBeNull();
  });
});
