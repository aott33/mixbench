// Song pack manifest: a static JSON file that lists songs and the URLs of their
// stems (PRD backlog: built-in song library, zero backend). Pure: parsing and
// validation only; no fetch here (see loader.ts). Unit tested.
//
// {
//   "app": "mixbench", "kind": "songpack", "version": 1, "title": "Pack title",
//   "songs": [{
//     "id": "my-song", "title": "My Song", "artist": "Band", "licence": "CC BY 4.0",
//     "licenceUrl": "https://creativecommons.org/licenses/by/4.0/",
//     "attribution": "My Song by Band, CC BY 4.0", "sourceUrl": "https://...",
//     "bpm": 120, "key": "G", "durationSec": 215,
//     "stems": [{ "file": "my-song/01_Kick.opus", "name": "Kick", "channel": 1, "stereo": false, "bytes": 1234567 }]
//   }]
// }
//
// `file` is resolved against the manifest URL (relative) or used as is (absolute
// http/https). `name` is the desk channel the stem belongs on ("Kick", "VOX 1"),
// `channel` (1-based) pins it to a channel instead.
import { NUM_CHANNELS } from '../state/model';

export const MANIFEST_APP = 'mixbench';
export const MANIFEST_KIND = 'songpack';
export const MANIFEST_VERSION = 1;

export interface SongStem {
  /** The `file` field as written in the manifest. */
  file: string;
  /** Absolute URL of the stem, resolved against the manifest URL. */
  url: string;
  /** Desk channel name hint ("Kick", "VOX 1"). */
  name: string;
  /** 1-based desk channel; when set the stem goes there whatever the name. */
  channel?: number;
  stereo?: boolean;
  /** File size in bytes, for the size column and download progress before headers arrive. */
  bytes?: number;
  /** A .zip of stems (a link to one, not a manifest field): expanded after download. */
  archive?: boolean;
}

export interface Song {
  id: string;
  title: string;
  artist: string;
  licence: string;
  licenceUrl?: string;
  attribution: string;
  sourceUrl?: string;
  bpm?: number;
  key?: string;
  durationSec?: number;
  stems: SongStem[];
  /** URL of the manifest this song came from. */
  packUrl: string;
}

export interface SongPack {
  app: typeof MANIFEST_APP;
  kind: typeof MANIFEST_KIND;
  version: typeof MANIFEST_VERSION;
  title: string;
  songs: Song[];
  /** Absolute URL the manifest was fetched from. */
  url: string;
}

/** A manifest problem with a friendly message and the JSON path it concerns. */
export class ManifestError extends Error {
  readonly path: string;
  constructor(path: string, message: string) {
    super(path ? `${message} (at ${path})` : message);
    this.name = 'ManifestError';
    this.path = path;
  }
}

const MAX_STEMS = NUM_CHANNELS;
const MAX_SONGS = 200;
const ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(obj: Record<string, unknown>, key: string, path: string, opts: { optional?: boolean; max?: number } = {}): string | undefined {
  const v = obj[key];
  if (v === undefined || v === null) {
    if (opts.optional) return undefined;
    throw new ManifestError(`${path}.${key}`, `"${key}" is missing`);
  }
  if (typeof v !== 'string') throw new ManifestError(`${path}.${key}`, `"${key}" must be text`);
  const t = v.trim();
  if (!opts.optional && t === '') throw new ManifestError(`${path}.${key}`, `"${key}" must not be empty`);
  if (t.length > (opts.max ?? 500)) throw new ManifestError(`${path}.${key}`, `"${key}" is too long (max ${opts.max ?? 500} characters)`);
  return t === '' ? undefined : t;
}

function num(obj: Record<string, unknown>, key: string, path: string, opts: { min?: number; max?: number; integer?: boolean } = {}): number | undefined {
  const v = obj[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new ManifestError(`${path}.${key}`, `"${key}" must be a number`);
  if (opts.integer && !Number.isInteger(v)) throw new ManifestError(`${path}.${key}`, `"${key}" must be a whole number`);
  if (opts.min !== undefined && v < opts.min) throw new ManifestError(`${path}.${key}`, `"${key}" must be at least ${opts.min}`);
  if (opts.max !== undefined && v > opts.max) throw new ManifestError(`${path}.${key}`, `"${key}" must be at most ${opts.max}`);
  return v;
}

function bool(obj: Record<string, unknown>, key: string, path: string): boolean | undefined {
  const v = obj[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'boolean') throw new ManifestError(`${path}.${key}`, `"${key}" must be true or false`);
  return v;
}

/** http(s) URL check for licence/source links; anything else is dropped rather than rendered as a link. */
export function isHttpUrl(s: string): boolean {
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Resolve a stem's `file` against the manifest URL. Absolute http(s) URLs pass
 * through; relative paths resolve like a link on that page would. Other schemes
 * (data:, javascript:, blob:) are refused.
 */
export function resolveStemUrl(file: string, manifestUrl: string): string {
  let u: URL;
  try {
    u = new URL(file, manifestUrl);
  } catch {
    throw new ManifestError('', `"${file}" is not a valid URL or path`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new ManifestError('', `"${file}" must be an http(s) URL or a path relative to the manifest`);
  }
  return u.href;
}

function parseStem(raw: unknown, path: string, manifestUrl: string): SongStem {
  if (!isRecord(raw)) throw new ManifestError(path, 'each stem must be an object with "file" and "name"');
  const file = str(raw, 'file', path, { max: 2000 })!;
  let url: string;
  try {
    url = resolveStemUrl(file, manifestUrl);
  } catch (e) {
    throw new ManifestError(`${path}.file`, e instanceof Error ? e.message : String(e));
  }
  const stem: SongStem = { file, url, name: str(raw, 'name', path, { max: 40 })! };
  const channel = num(raw, 'channel', path, { integer: true, min: 1, max: NUM_CHANNELS });
  if (channel !== undefined) stem.channel = channel;
  const stereo = bool(raw, 'stereo', path);
  if (stereo !== undefined) stem.stereo = stereo;
  const bytes = num(raw, 'bytes', path, { integer: true, min: 0 });
  if (bytes !== undefined) stem.bytes = bytes;
  return stem;
}

function parseSong(raw: unknown, path: string, manifestUrl: string): Song {
  if (!isRecord(raw)) throw new ManifestError(path, 'each song must be an object');
  const id = str(raw, 'id', path, { max: 64 })!;
  if (!ID_RE.test(id)) throw new ManifestError(`${path}.id`, `"id" may only use letters, digits, ".", "_" and "-"`);
  const stemsRaw = raw['stems'];
  if (!Array.isArray(stemsRaw) || stemsRaw.length === 0) throw new ManifestError(`${path}.stems`, '"stems" must be a list with at least one stem');
  if (stemsRaw.length > MAX_STEMS) throw new ManifestError(`${path}.stems`, `a song can have at most ${MAX_STEMS} stems`);
  const stems = stemsRaw.map((s, i) => parseStem(s, `${path}.stems[${i}]`, manifestUrl));
  const seenCh = new Map<number, number>();
  stems.forEach((s, i) => {
    if (s.channel === undefined) return;
    const prev = seenCh.get(s.channel);
    if (prev !== undefined) throw new ManifestError(`${path}.stems[${i}].channel`, `channel ${s.channel} is used twice (stems ${prev + 1} and ${i + 1})`);
    seenCh.set(s.channel, i);
  });
  const song: Song = {
    id,
    title: str(raw, 'title', path, { max: 200 })!,
    artist: str(raw, 'artist', path, { max: 200 })!,
    licence: str(raw, 'licence', path, { max: 120 })!,
    attribution: str(raw, 'attribution', path, { max: 1000 })!,
    stems,
    packUrl: manifestUrl,
  };
  const licenceUrl = str(raw, 'licenceUrl', path, { optional: true, max: 2000 });
  if (licenceUrl !== undefined) {
    if (!isHttpUrl(licenceUrl)) throw new ManifestError(`${path}.licenceUrl`, '"licenceUrl" must be an http(s) link');
    song.licenceUrl = licenceUrl;
  }
  const sourceUrl = str(raw, 'sourceUrl', path, { optional: true, max: 2000 });
  if (sourceUrl !== undefined) {
    if (!isHttpUrl(sourceUrl)) throw new ManifestError(`${path}.sourceUrl`, '"sourceUrl" must be an http(s) link');
    song.sourceUrl = sourceUrl;
  }
  const bpm = num(raw, 'bpm', path, { min: 1, max: 999 });
  if (bpm !== undefined) song.bpm = bpm;
  const key = str(raw, 'key', path, { optional: true, max: 12 });
  if (key !== undefined) song.key = key;
  const durationSec = num(raw, 'durationSec', path, { min: 0 });
  if (durationSec !== undefined) song.durationSec = durationSec;
  return song;
}

/**
 * Validate a parsed JSON document as a song pack. Throws ManifestError with a
 * message a user can act on ("songs[2].stems[0].name is missing").
 */
export function parseManifest(json: unknown, manifestUrl: string): SongPack {
  if (!isRecord(json)) throw new ManifestError('', 'The file is not a song pack: expected a JSON object');
  if (json['app'] !== MANIFEST_APP || json['kind'] !== MANIFEST_KIND) {
    throw new ManifestError('', 'The file is not a Mixbench song pack ("app" must be "mixbench" and "kind" "songpack")');
  }
  if (json['version'] !== MANIFEST_VERSION) {
    throw new ManifestError('version', `Unsupported song pack version ${String(json['version'])}; this Mixbench reads version ${MANIFEST_VERSION}`);
  }
  if (!isHttpUrl(manifestUrl)) throw new ManifestError('', 'The manifest URL must be an http(s) link');
  const title = str(json, 'title', '', { max: 200 })!;
  const songsRaw = json['songs'];
  if (!Array.isArray(songsRaw)) throw new ManifestError('songs', '"songs" must be a list');
  if (songsRaw.length === 0) throw new ManifestError('songs', 'The pack has no songs');
  if (songsRaw.length > MAX_SONGS) throw new ManifestError('songs', `A pack can list at most ${MAX_SONGS} songs`);
  const songs = songsRaw.map((s, i) => parseSong(s, `songs[${i}]`, manifestUrl));
  const ids = new Set<string>();
  songs.forEach((s, i) => {
    if (ids.has(s.id)) throw new ManifestError(`songs[${i}].id`, `song id "${s.id}" is used twice`);
    ids.add(s.id);
  });
  return { app: MANIFEST_APP, kind: MANIFEST_KIND, version: MANIFEST_VERSION, title, songs, url: manifestUrl };
}

/** Parse manifest text (JSON) with a friendlier error for broken JSON. */
export function parseManifestText(text: string, manifestUrl: string): SongPack {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ManifestError('', 'The file is not valid JSON');
  }
  return parseManifest(json, manifestUrl);
}

/** Total declared size of a song's stems, or null when any stem has no "bytes". */
export function songBytes(song: Pick<Song, 'stems'>): number | null {
  let sum = 0;
  for (const s of song.stems) {
    if (s.bytes === undefined) return null;
    sum += s.bytes;
  }
  return sum;
}

/** "12.3 MB", "640 kB", "0 B". */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 1000) return `${Math.round(n)} B`;
  if (n < 1e6) return `${(n / 1e3).toFixed(n < 1e4 ? 1 : 0)} kB`;
  if (n < 1e9) return `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`;
  return `${(n / 1e9).toFixed(2)} GB`;
}

/** "3:35" from seconds. */
export function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '';
  const m = Math.floor(sec / 60);
  const s = Math.round(sec - m * 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

const AUDIO_EXT = ['wav', 'wave', 'flac', 'mp3', 'ogg', 'oga', 'opus', 'aif', 'aiff', 'aifc', 'm4a', 'mp4', 'webm', 'caf'];

/** Lower-case extension of a URL's path, without the dot ("" when none). */
export function urlExtension(url: string): string {
  try {
    const p = new URL(url).pathname;
    const m = /\.([a-z0-9]+)$/i.exec(p);
    return m?.[1]?.toLowerCase() ?? '';
  } catch {
    return '';
  }
}

export function isAudioUrl(url: string): boolean {
  return AUDIO_EXT.includes(urlExtension(url));
}

export function isZipUrl(url: string): boolean {
  return urlExtension(url) === 'zip';
}

/** Last path segment of a URL, decoded ("01_Kick.wav"). */
export function urlFileName(url: string): string {
  try {
    const p = new URL(url).pathname;
    const seg = p.split('/').filter(Boolean).pop() ?? '';
    try {
      return decodeURIComponent(seg);
    } catch {
      return seg;
    }
  } catch {
    return url;
  }
}

/**
 * A one-song pack for a direct link to a single audio file. The stem name is
 * the file name without extension; the desk's name matching does the rest.
 */
export function singleFilePack(url: string): SongPack {
  if (!isHttpUrl(url)) throw new ManifestError('', 'The link must be an http(s) URL');
  const fileName = urlFileName(url) || 'audio';
  const title = fileName.replace(/\.[^.]+$/, '');
  const song: Song = {
    id: title.replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'audio',
    title,
    artist: new URL(url).hostname,
    licence: 'Unknown licence',
    attribution: `${fileName} from ${new URL(url).hostname}`,
    sourceUrl: url,
    stems: [{ file: url, url, name: title }],
    packUrl: url,
  };
  return { app: MANIFEST_APP, kind: MANIFEST_KIND, version: MANIFEST_VERSION, title, songs: [song], url };
}
