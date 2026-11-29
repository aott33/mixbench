// Zips are built in memory with fflate's zipSync; nothing is committed.
import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  extractEntries,
  extractEntry,
  groupByFolder,
  isStemEntry,
  isZipFile,
  listStems,
  listZipEntries,
  mimeFor,
  ZipError,
} from '../../src/songs/zip';

/** Minimal 16-bit mono WAV with a recognisable payload. */
function wav(seed: number, samples = 2000): Uint8Array {
  const buf = new ArrayBuffer(44 + samples * 2);
  const dv = new DataView(buf);
  const w = (o: number, s: string): void => {
    for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i));
  };
  w(0, 'RIFF'); dv.setUint32(4, 36 + samples * 2, true); w(8, 'WAVE');
  w(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, 48000, true); dv.setUint32(28, 96000, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  w(36, 'data'); dv.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++) dv.setInt16(44 + i * 2, Math.round(Math.sin(i * seed * 0.01) * 12000), true);
  return new Uint8Array(buf);
}

const bytes = async (f: File): Promise<Uint8Array> => new Uint8Array(await f.arrayBuffer());
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

describe('zip reading', () => {
  const kick = wav(1);
  const snare = wav(2);
  const vox = wav(3);
  const zipped = zipSync({
    'Song/01_Kick.wav': kick,
    'Song/02_Snare.wav': [snare, { level: 0 }], // stored, not deflated
    'Song/Vox/LeadVox.wav': vox,
    'Song/notes.txt': new TextEncoder().encode('hello'),
    '__MACOSX/Song/._01_Kick.wav': wav(9, 10),
    'Song/.DS_Store': new Uint8Array([1, 2, 3]),
  });
  const file = new File([zipped], 'Song.zip', { type: 'application/zip' });

  it('lists entries from the central directory with sizes and methods', async () => {
    const all = await listZipEntries(file);
    const kickE = all.find((e) => e.path === 'Song/01_Kick.wav')!;
    expect(kickE.size).toBe(kick.length);
    expect(kickE.method).toBe(8);
    expect(kickE.folder).toBe('Song');
    expect(kickE.fileName).toBe('01_Kick.wav');
    const snareE = all.find((e) => e.path === 'Song/02_Snare.wav')!;
    expect(snareE.method).toBe(0);
    expect(snareE.compressedSize).toBe(snare.length);
  });

  it('keeps audio only, skipping __MACOSX, dotfiles and text', async () => {
    const stems = await listStems(file);
    expect(stems.map((e) => e.path)).toEqual(['Song/01_Kick.wav', 'Song/02_Snare.wav', 'Song/Vox/LeadVox.wav']);
  });

  it('extracts deflated and stored entries byte for byte, one at a time with progress', async () => {
    const stems = await listStems(file);
    const seen: string[] = [];
    const files = await extractEntries(file, stems, { onProgress: (p) => seen.push(`${p.index}/${p.count}:${p.fileName}:${p.loaded}/${p.total}`) });
    expect(files.map((f) => f.name)).toEqual(['01_Kick.wav', '02_Snare.wav', 'LeadVox.wav']);
    expect(files[0]!.type).toBe('audio/wav');
    expect(same(await bytes(files[0]!), kick)).toBe(true);
    expect(same(await bytes(files[1]!), snare)).toBe(true);
    expect(same(await bytes(files[2]!), vox)).toBe(true);
    expect(seen[0]).toBe(`1/3:01_Kick.wav:0/${kick.length}`);
    expect(seen).toContain(`3/3:LeadVox.wav:${vox.length}/${vox.length}`);
  });

  it('groups by holding folder for the chooser', async () => {
    const groups = groupByFolder(await listStems(file));
    expect(groups.map((g) => [g.folder, g.label, g.entries.length])).toEqual([
      ['Song', 'Song', 2],
      ['Song/Vox', 'Vox', 1],
    ]);
    expect(groups[0]!.bytes).toBe(kick.length + snare.length);
    const root = groupByFolder([{ path: 'a.wav', fileName: 'a.wav', folder: '', size: 1, compressedSize: 1, method: 0, headerOffset: 0, encrypted: false }]);
    expect(root[0]!.label).toBe('Files at the top of the zip');
  });

  it('cancels between chunks', async () => {
    const stems = await listStems(file);
    const ac = new AbortController();
    ac.abort();
    await expect(extractEntries(file, stems, { signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('refuses unsupported compression and encrypted entries with a friendly message', async () => {
    const stems = await listStems(file);
    const e = stems[0]!;
    await expect(extractEntry(file, { ...e, method: 14 })).rejects.toThrow(/uses LZMA, which Mixbench cannot read/);
    await expect(extractEntry(file, { ...e, method: 99 })).rejects.toThrow(/AES encryption/);
    await expect(extractEntry(file, { ...e, encrypted: true })).rejects.toThrow(/password protected/);
  });

  it('reports a corrupt archive', async () => {
    await expect(listZipEntries(new File([new Uint8Array(100)], 'x.zip'))).rejects.toThrow(ZipError);
    await expect(listZipEntries(new File([new Uint8Array(5)], 'x.zip'))).rejects.toThrow(/damaged or not a zip/);
    // Damage the compressed data of the first entry: inflate must fail cleanly.
    const broken = zipped.slice();
    const stems = await listStems(file);
    const kickE = stems[0]!;
    for (let i = 0; i < 40; i++) {
      const at = kickE.headerOffset + 30 + 16 + 10 + i;
      broken[at] = (broken[at] ?? 0) ^ 0xff;
    }
    await expect(extractEntry(new File([broken], 'b.zip'), kickE)).rejects.toThrow(ZipError);
  });

  it('isStemEntry / isZipFile / mimeFor', () => {
    expect(isStemEntry('a/b/Kick.WAV')).toBe(true);
    expect(isStemEntry('a/b/')).toBe(false);
    expect(isStemEntry('__MACOSX/a/Kick.wav')).toBe(false);
    expect(isStemEntry('a/.hidden.wav')).toBe(false);
    expect(isStemEntry('a/readme.txt')).toBe(false);
    expect(isStemEntry('Mix.flac')).toBe(true);
    expect(isZipFile(new File([], 'Song.ZIP'))).toBe(true);
    expect(isZipFile(new File([], 'song', { type: 'application/x-zip-compressed' }))).toBe(true);
    expect(isZipFile(new File([], 'Kick.wav', { type: 'audio/wav' }))).toBe(false);
    expect(mimeFor('a.mp3')).toBe('audio/mpeg');
    expect(mimeFor('a.xyz')).toBe('');
  });
});
