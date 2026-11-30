// Load a stems folder with the browser's folder picker and reopen the last one (Chrome, Edge).
import type { UiContext } from '../context';
import { toast } from '../toast';
import { isLoadableFile, NO_AUDIO_FILES_MSG } from '../surface/topbar';
import {
  CANT_OPEN_FOLDER_MSG,
  createLastFolder,
  folderApiAvailable,
  idbHandleStore,
  readFolderFiles,
  showFolderPicker,
  type DirHandleLike,
  type LastFolder,
} from '../../songs/folder';

/** The remembered folder; null in browsers without the File System Access API. */
export const lastFolder: LastFolder | null = folderApiAvailable() ? createLastFolder(idbHandleStore()) : null;

export const reopenLabel = (name: string): string => `Reopen ${name}`;

async function loadFromFolder(ctx: UiContext, dir: DirHandleLike, files: File[]): Promise<void> {
  if (files.length === 0) {
    toast(NO_AUDIO_FILES_MSG, { variant: 'error' });
    return;
  }
  const res = await ctx.loadFiles(files);
  if (res && res.loaded > 0) await lastFolder?.remember(dir);
}

/** Folder picker, then the normal load. A cancelled picker does nothing. */
export async function pickFolder(ctx: UiContext): Promise<void> {
  let dir: DirHandleLike;
  try {
    dir = await showFolderPicker();
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') return;
    toast(`Could not open the folder: ${err instanceof Error ? err.message : String(err)}`, { variant: 'error' });
    return;
  }
  let files: File[];
  try {
    files = await readFolderFiles(dir, isLoadableFile);
  } catch {
    toast(CANT_OPEN_FOLDER_MSG, { variant: 'error' });
    return;
  }
  await loadFromFolder(ctx, dir, files);
}

/** Remember a dropped folder after it loaded. */
export function rememberDroppedFolder(dir: DirHandleLike | null, loaded: number): void {
  if (dir && loaded > 0) void lastFolder?.remember(dir);
}

/** Reopen the remembered folder. Must start inside a click so the permission prompt can show. */
export async function reopenLastFolder(ctx: UiContext): Promise<void> {
  if (!lastFolder) return;
  const r = await lastFolder.reopen(isLoadableFile);
  if (!r.ok) {
    if (r.reason !== 'none') toast(CANT_OPEN_FOLDER_MSG, { variant: 'error' });
    return;
  }
  if (r.files.length === 0) {
    toast(NO_AUDIO_FILES_MSG, { variant: 'error' });
    return;
  }
  await ctx.loadFiles(r.files);
}
