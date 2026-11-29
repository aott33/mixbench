// Stems out of a .zip (a multitrack download such as a Cambridge MT song)
// without unzipping first, for local files and downloaded bytes alike.
//
// The archive is read in place: the central directory at the end of the file
// lists the entries, then each wanted entry is inflated on its own from a
// Blob slice with fflate's streaming Inflate, a megabyte at a time, so peak
// memory is about one stem, not the whole archive (Cambridge zips run to 1 GB).
// fflate is imported on demand so the main bundle does not carry it.
import { isAudioUrl } from './manifest';

export class ZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipError';
  }
}

export interface ZipEntry {
  /** Path inside the archive ("Song/Drums/Kick.wav"). */
  path: string;
  /** Last path segment. */
  fileName: string;
  /** Folder that holds the file ("Song/Drums", "" at the root). */
  folder: string;
  size: number;
  compressedSize: number;
  /** Zip compression method: 0 stored, 8 deflate; anything else is unsupported. */
  method: number;
  /** Offset of the local file header. */
  headerOffset: number;
  encrypted: boolean;
}

export interface ZipGroup {
  /** Folder path ("" for the root). */
  folder: string;
  /** Short label for a chooser ("Drums", "root"). */
  label: string;
  entries: ZipEntry[];
  bytes: number;
}

export interface UnzipProgress {
  /** 1-based index of the entry being extracted. */
  index: number;
  count: number;
  fileName: string;
  /** Bytes of this entry written so far / its size. */
  loaded: number;
  total: number;
}

const SIG_EOCD = 0x06054b50;
const SIG_EOCD64_LOC = 0x07064b50;
const SIG_EOCD64 = 0x06064b50;
const SIG_CEN = 0x02014b50;
const SIG_LOC = 0x04034b50;
const MAX_COMMENT = 0xffff;
const MAX_ENTRIES = 5000;
const INFLATE_CHUNK = 1 << 20;

export const ZIP_CORRUPT_MESSAGE = 'This zip is damaged or not a zip file. Try downloading it again.';

/** Audio entries worth loading: not folders, not macOS sidecars, not hidden files. */
export function isStemEntry(path: string): boolean {
  if (path.endsWith('/')) return false;
  const parts = path.split('/');
  if (parts.some((p) => p === '__MACOSX' || p.startsWith('.'))) return false;
  const name = parts[parts.length - 1] ?? '';
  return name !== '' && isAudioUrl(`https://x/${encodeURIComponent(name)}`);
}

function decodeName(bytes: Uint8Array, utf8: boolean): string {
  try {
    return new TextDecoder(utf8 ? 'utf-8' : 'windows-1252', { fatal: utf8 }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

async function slice(blob: Blob, start: number, end: number): Promise<DataView> {
  const buf = await blob.slice(start, end).arrayBuffer();
  return new DataView(buf);
}

function u64(dv: DataView, off: number): number {
  const lo = dv.getUint32(off, true);
  const hi = dv.getUint32(off + 4, true);
  if (hi > 0x1fffff) throw new ZipError('This zip is too large for Mixbench to read');
  return hi * 0x1_0000_0000 + lo;
}

interface Directory {
  offset: number;
  size: number;
  count: number;
}

/** Find the end-of-central-directory record (and its zip64 version when present). */
async function findDirectory(blob: Blob): Promise<Directory> {
  const tailStart = Math.max(0, blob.size - (22 + MAX_COMMENT));
  const tail = await slice(blob, tailStart, blob.size);
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === SIG_EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError(ZIP_CORRUPT_MESSAGE);
  let count = tail.getUint16(eocd + 10, true);
  let size = tail.getUint32(eocd + 12, true);
  let offset = tail.getUint32(eocd + 16, true);
  if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff) {
    // Zip64: a locator sits just before the EOCD and points at the big record.
    const locPos = eocd - 20;
    if (locPos < 0 || tail.getUint32(locPos, true) !== SIG_EOCD64_LOC) throw new ZipError(ZIP_CORRUPT_MESSAGE);
    const rec64 = u64(tail, locPos + 8);
    const rec = await slice(blob, rec64, Math.min(blob.size, rec64 + 56));
    if (rec.byteLength < 56 || rec.getUint32(0, true) !== SIG_EOCD64) throw new ZipError(ZIP_CORRUPT_MESSAGE);
    count = u64(rec, 32);
    size = u64(rec, 40);
    offset = u64(rec, 48);
  }
  if (offset + size > blob.size) throw new ZipError(ZIP_CORRUPT_MESSAGE);
  if (count > MAX_ENTRIES) throw new ZipError(`This zip has ${count} files; Mixbench reads zips of up to ${MAX_ENTRIES}.`);
  return { offset, size, count };
}

/** Every file entry of the archive, in directory order. */
export async function listZipEntries(blob: Blob): Promise<ZipEntry[]> {
  if (blob.size < 22) throw new ZipError(ZIP_CORRUPT_MESSAGE);
  const dir = await findDirectory(blob);
  const cd = await slice(blob, dir.offset, dir.offset + dir.size);
  const bytes = new Uint8Array(cd.buffer, cd.byteOffset, cd.byteLength);
  const out: ZipEntry[] = [];
  let p = 0;
  for (let n = 0; n < dir.count; n++) {
    if (p + 46 > cd.byteLength || cd.getUint32(p, true) !== SIG_CEN) throw new ZipError(ZIP_CORRUPT_MESSAGE);
    const flags = cd.getUint16(p + 8, true);
    const method = cd.getUint16(p + 10, true);
    let compressedSize = cd.getUint32(p + 20, true);
    let size = cd.getUint32(p + 24, true);
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    let headerOffset = cd.getUint32(p + 42, true);
    const nameStart = p + 46;
    const path = decodeName(bytes.subarray(nameStart, nameStart + nameLen), (flags & 0x800) !== 0);
    // Zip64 extra field: 64-bit sizes / offset for the fields that overflowed.
    let e = nameStart + nameLen;
    const extraEnd = e + extraLen;
    while (e + 4 <= extraEnd) {
      const id = cd.getUint16(e, true);
      const len = cd.getUint16(e + 2, true);
      if (id === 0x0001) {
        let q = e + 4;
        if (size === 0xffffffff && q + 8 <= e + 4 + len) {
          size = u64(cd, q);
          q += 8;
        }
        if (compressedSize === 0xffffffff && q + 8 <= e + 4 + len) {
          compressedSize = u64(cd, q);
          q += 8;
        }
        if (headerOffset === 0xffffffff && q + 8 <= e + 4 + len) headerOffset = u64(cd, q);
      }
      e += 4 + len;
    }
    p = extraEnd + commentLen;
    if (path.endsWith('/')) continue;
    const parts = path.split('/');
    out.push({
      path,
      fileName: parts[parts.length - 1] ?? path,
      folder: parts.slice(0, -1).join('/'),
      size,
      compressedSize,
      method,
      headerOffset,
      encrypted: (flags & 0x1) !== 0,
    });
  }
  return out;
}

/** Audio entries of the archive in natural name order (see isStemEntry). */
export async function listStems(blob: Blob): Promise<ZipEntry[]> {
  const all = await listZipEntries(blob);
  return all
    .filter((e) => isStemEntry(e.path))
    .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' }));
}

/**
 * Group audio entries by the folder that holds them. One group means one song
 * and no question to ask; several (a zip of several songs, or stems sorted into
 * Drums/ and Vocals/) are offered to the user with an "everything" option.
 */
export function groupByFolder(entries: ZipEntry[]): ZipGroup[] {
  const map = new Map<string, ZipEntry[]>();
  for (const e of entries) {
    const list = map.get(e.folder);
    if (list) list.push(e);
    else map.set(e.folder, [e]);
  }
  const groups: ZipGroup[] = [];
  for (const [folder, list] of map) {
    const label = folder === '' ? 'Files at the top of the zip' : (folder.split('/').pop() ?? folder);
    groups.push({ folder, label, entries: list, bytes: list.reduce((n, e) => n + e.size, 0) });
  }
  groups.sort((a, b) => a.folder.localeCompare(b.folder, undefined, { numeric: true, sensitivity: 'base' }));
  return groups;
}

const MIME: Record<string, string> = {
  wav: 'audio/wav', wave: 'audio/wav', flac: 'audio/flac', mp3: 'audio/mpeg', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg',
  aif: 'audio/aiff', aiff: 'audio/aiff', aifc: 'audio/aiff', m4a: 'audio/mp4', mp4: 'audio/mp4', webm: 'audio/webm', caf: 'audio/x-caf',
};

export function mimeFor(fileName: string): string {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  return MIME[ext] ?? '';
}

function methodName(m: number): string {
  switch (m) {
    case 9: return 'Deflate64';
    case 12: return 'bzip2';
    case 14: return 'LZMA';
    case 93: return 'Zstandard';
    case 95: return 'XZ';
    case 98: return 'PPMd';
    case 99: return 'AES encryption';
    default: return `method ${m}`;
  }
}

function yieldToUi(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const e = new Error('Cancelled');
    e.name = 'AbortError';
    throw e;
  }
}

/**
 * Extract one entry to a File, reporting bytes written. Stored entries are
 * copied; deflated ones are inflated a chunk at a time.
 */
export async function extractEntry(
  blob: Blob,
  entry: ZipEntry,
  onBytes?: (loaded: number, total: number) => void,
  signal?: AbortSignal,
): Promise<File> {
  if (entry.encrypted) throw new ZipError(`${entry.fileName} is password protected. Unzip it first.`);
  if (entry.method !== 0 && entry.method !== 8) {
    throw new ZipError(`${entry.fileName} uses ${methodName(entry.method)}, which Mixbench cannot read. Unzip it first.`);
  }
  const head = await slice(blob, entry.headerOffset, Math.min(blob.size, entry.headerOffset + 30));
  if (head.byteLength < 30 || head.getUint32(0, true) !== SIG_LOC) throw new ZipError(ZIP_CORRUPT_MESSAGE);
  const dataStart = entry.headerOffset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > blob.size) throw new ZipError(ZIP_CORRUPT_MESSAGE);
  const type = mimeFor(entry.fileName);
  checkAbort(signal);

  if (entry.method === 0) {
    onBytes?.(entry.size, entry.size);
    return new File([blob.slice(dataStart, dataEnd)], entry.fileName, { type });
  }

  const { Inflate } = await import('fflate');
  const parts: Uint8Array[] = [];
  let written = 0;
  const inflater = new Inflate((chunk) => {
    parts.push(chunk);
    written += chunk.byteLength;
  });
  try {
    for (let pos = dataStart; pos < dataEnd; ) {
      checkAbort(signal);
      const end = Math.min(dataEnd, pos + INFLATE_CHUNK);
      const buf = await blob.slice(pos, end).arrayBuffer();
      inflater.push(new Uint8Array(buf), end >= dataEnd);
      pos = end;
      onBytes?.(Math.min(written, entry.size), entry.size);
      await yieldToUi();
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw err;
    throw new ZipError(`${entry.fileName} could not be unpacked: ${ZIP_CORRUPT_MESSAGE}`);
  }
  if (written !== entry.size) throw new ZipError(`${entry.fileName} came out the wrong size: ${ZIP_CORRUPT_MESSAGE}`);
  onBytes?.(entry.size, entry.size);
  return new File(parts as BlobPart[], entry.fileName, { type });
}

export interface ExtractOptions {
  signal?: AbortSignal;
  onProgress?: (p: UnzipProgress) => void;
}

/** Extract the given entries one at a time, in order. */
export async function extractEntries(blob: Blob, entries: ZipEntry[], opts: ExtractOptions = {}): Promise<File[]> {
  const out: File[] = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    checkAbort(opts.signal);
    const report = (loaded: number, total: number): void =>
      opts.onProgress?.({ index: i + 1, count: entries.length, fileName: e.fileName, loaded, total });
    report(0, e.size);
    out.push(await extractEntry(blob, e, report, opts.signal));
  }
  return out;
}

/** True for a file the user handed over that looks like a zip. */
export function isZipFile(f: File): boolean {
  if (f.name.startsWith('.')) return false;
  const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
  return ext === 'zip' || f.type === 'application/zip' || f.type === 'application/x-zip-compressed';
}
