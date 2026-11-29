// Local .zip files handed to ctx.loadFiles (file picker, Load folder, drag and
// drop) are unpacked here before the normal flow: progress in a toast with
// Cancel, a folder chooser for zips of several songs, friendly errors.
import { toast } from '../toast';
import { extractEntries, groupByFolder, isZipFile, listStems, ZipError, type ZipEntry } from '../../songs/zip';
import { chooseZipGroup } from './chooser';

export const ZIP_NO_AUDIO_MSG = 'has no audio files in it (WAV, FLAC, MP3, OGG, M4A, AIFF).';

/** "Unzipping 7 of 18: Kick.wav". Pure, for tests. */
export function unzipProgressText(index: number, count: number, fileName: string): string {
  return `Unzipping ${index} of ${count}: ${fileName}`;
}

export interface ExpandZipOptions {
  /** Folder chooser; default is the dialog in chooser.ts. */
  choose?: (groups: ReturnType<typeof groupByFolder>, zipName: string) => Promise<{ entries: ZipEntry[] } | null>;
}

/**
 * Replace every .zip in `files` with the audio files inside it. Other files
 * pass through untouched. A cancelled or broken zip contributes nothing and is
 * reported with a toast; the other files still load.
 */
export async function expandZipFiles(files: File[], opts: ExpandZipOptions = {}): Promise<File[]> {
  if (!files.some(isZipFile)) return files;
  const out: File[] = [];
  const choose = opts.choose ?? chooseZipGroup;
  for (const f of files) {
    if (!isZipFile(f)) {
      out.push(f);
      continue;
    }
    const controller = new AbortController();
    const progress = toast(`Reading ${f.name}…`, {
      duration: null,
      id: `unzip:${f.name}`,
      action: { label: 'Cancel', onClick: () => controller.abort() },
    });
    try {
      let entries = await listStems(f);
      if (entries.length === 0) {
        progress.update(`${f.name} ${ZIP_NO_AUDIO_MSG}`, { variant: 'error', action: undefined });
        continue;
      }
      const groups = groupByFolder(entries);
      if (groups.length > 1) {
        progress.close();
        const g = await choose(groups, f.name);
        if (!g) continue;
        entries = g.entries;
      }
      const shown = toast(unzipProgressText(1, entries.length, entries[0]?.fileName ?? ''), {
        duration: null,
        id: `unzip:${f.name}`,
        action: { label: 'Cancel', onClick: () => controller.abort() },
      });
      const extracted = await extractEntries(f, entries, {
        signal: controller.signal,
        onProgress: (p) => shown.update(unzipProgressText(p.index, p.count, p.fileName)),
      });
      shown.close();
      out.push(...extracted);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        toast(`Stopped unzipping ${f.name}`, { id: `unzip:${f.name}`, duration: 3000 });
      } else if (err instanceof ZipError) {
        toast(`${f.name}: ${err.message}`, { variant: 'error', id: `unzip:${f.name}`, action: undefined });
      } else {
        toast(`${f.name}: could not read this zip (${err instanceof Error ? err.message : String(err)})`, { variant: 'error', id: `unzip:${f.name}`, action: undefined });
      }
    }
  }
  return out;
}
