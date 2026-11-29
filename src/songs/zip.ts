// Stems from a .zip (a multitrack download). fflate's unzipSync is loaded on
// demand so the main bundle does not carry it (about 3 kB gzipped).
import { isAudioUrl } from './manifest';

export interface ZipEntry {
  /** File name inside the archive, without folders. */
  fileName: string;
  data: ArrayBuffer;
}

/** Audio entries worth loading: not folders, not macOS sidecars, not hidden files. */
export function isStemEntry(path: string): boolean {
  if (path.endsWith('/')) return false;
  const parts = path.split('/');
  if (parts.some((p) => p === '__MACOSX' || p.startsWith('.'))) return false;
  const name = parts[parts.length - 1] ?? '';
  return name !== '' && isAudioUrl(`https://x/${encodeURIComponent(name)}`);
}

function toArrayBuffer(u8: Uint8Array): ArrayBuffer {
  if (u8.byteOffset === 0 && u8.byteLength === u8.buffer.byteLength && u8.buffer instanceof ArrayBuffer) return u8.buffer;
  return u8.slice().buffer as ArrayBuffer;
}

/** Audio files inside a zip, in natural name order. Throws on a broken archive. */
export async function unzipStems(zip: ArrayBuffer): Promise<ZipEntry[]> {
  const { unzipSync } = await import('fflate');
  const files = unzipSync(new Uint8Array(zip), { filter: (f) => isStemEntry(f.name) });
  const out: ZipEntry[] = [];
  for (const [path, data] of Object.entries(files)) {
    const fileName = path.split('/').pop() ?? path;
    out.push({ fileName, data: toArrayBuffer(data) });
  }
  out.sort((a, b) => a.fileName.localeCompare(b.fileName, undefined, { numeric: true, sensitivity: 'base' }));
  return out;
}
