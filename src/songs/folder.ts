// The last stems folder, kept as a File System Access handle in IndexedDB so
// one click (plus the browser's permission prompt) loads it again. Chrome and
// Edge only; elsewhere folderApiAvailable() is false and nothing is stored.

/** The parts of FileSystemFileHandle this module uses. */
export interface FileHandleLike {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<File>;
}

/** The parts of FileSystemDirectoryHandle this module uses (permission calls are not in the TS DOM lib yet). */
export interface DirHandleLike {
  readonly kind: 'directory';
  readonly name: string;
  values(): AsyncIterable<FileHandleLike | DirHandleLike>;
  queryPermission(desc: { mode: 'read' }): Promise<PermissionState>;
  requestPermission(desc: { mode: 'read' }): Promise<PermissionState>;
}

/** Where the handle lives. The IndexedDB one is below; tests pass a stub. */
export interface HandleStore {
  get(): Promise<unknown>;
  set(handle: DirHandleLike): Promise<void>;
  clear(): Promise<void>;
}

export const CANT_OPEN_FOLDER_MSG = "Can't open that folder. Load it again.";
/** Same depth limit as a dropped folder. */
export const FOLDER_MAX_DEPTH = 6;

interface PickerWindow {
  showDirectoryPicker?: (opts?: { id?: string; mode?: 'read' }) => Promise<DirHandleLike>;
  indexedDB?: unknown;
}

/** True when the browser can pick a folder and keep its handle (Chrome, Edge). */
export function folderApiAvailable(w: unknown = globalThis): boolean {
  const pw = w as PickerWindow;
  return typeof pw.showDirectoryPicker === 'function' && !!pw.indexedDB;
}

/** Open the browser's folder picker. Rejects with an AbortError when the user cancels. */
export function showFolderPicker(w: unknown = globalThis): Promise<DirHandleLike> {
  const pw = w as PickerWindow;
  if (!pw.showDirectoryPicker) return Promise.reject(new Error('Folder picker not available'));
  return pw.showDirectoryPicker({ id: 'mixbench-stems', mode: 'read' });
}

/** A stored value is only used when it still looks like a directory handle. */
export function isDirHandle(v: unknown): v is DirHandleLike {
  if (!v || typeof v !== 'object') return false;
  const h = v as Partial<DirHandleLike>;
  return (
    h.kind === 'directory' &&
    typeof h.name === 'string' &&
    typeof h.values === 'function' &&
    typeof h.queryPermission === 'function' &&
    typeof h.requestPermission === 'function'
  );
}

/** Read permission, asking only when needed. Call from a click: the prompt needs the user gesture. */
export async function ensureReadPermission(handle: DirHandleLike): Promise<boolean> {
  const desc = { mode: 'read' } as const;
  if ((await handle.queryPermission(desc)) === 'granted') return true;
  return (await handle.requestPermission(desc)) === 'granted';
}

/** Files in the folder (and subfolders, hidden ones skipped) that `accept` takes. Throws when the folder is gone. */
export async function readFolderFiles(dir: DirHandleLike, accept: (f: File) => boolean, depth = 0): Promise<File[]> {
  const out: File[] = [];
  for await (const entry of dir.values()) {
    if (entry.name.startsWith('.')) continue;
    if (entry.kind === 'file') {
      const f = await entry.getFile();
      if (accept(f)) out.push(f);
    } else if (depth < FOLDER_MAX_DEPTH) {
      out.push(...(await readFolderFiles(entry, accept, depth + 1)));
    }
  }
  return out;
}

export type ReopenResult = { ok: true; name: string; files: File[] } | { ok: false; reason: 'none' | 'denied' | 'gone' };

/** The remembered folder: loaded once at startup, kept in memory so a click can ask for permission at once. */
export interface LastFolder {
  /** Read the stored handle (once); resolves with its name or null. */
  ready(): Promise<string | null>;
  /** Folder name, or null when none is kept (or not yet read). */
  name(): string | null;
  remember(handle: DirHandleLike): Promise<void>;
  forget(): Promise<void>;
  /** Permission, then the folder's files. Denied or gone forgets the handle. Call from a click. */
  reopen(accept: (f: File) => boolean): Promise<ReopenResult>;
  onChange(fn: () => void): () => void;
}

export function createLastFolder(store: HandleStore): LastFolder {
  let handle: DirHandleLike | null = null;
  let loading: Promise<string | null> | null = null;
  const listeners = new Set<() => void>();
  const emit = (): void => {
    for (const fn of [...listeners]) fn();
  };
  const set = (h: DirHandleLike | null): void => {
    handle = h;
    emit();
  };
  const forget = async (): Promise<void> => {
    set(null);
    try {
      await store.clear();
    } catch {
      /* best effort */
    }
  };
  return {
    ready() {
      loading ??= (async () => {
        try {
          const v = await store.get();
          if (isDirHandle(v)) {
            if (!handle) set(v);
          } else if (v !== undefined && v !== null) await store.clear();
        } catch {
          /* no IndexedDB: nothing kept */
        }
        return handle?.name ?? null;
      })();
      return loading;
    },
    name: () => handle?.name ?? null,
    async remember(h) {
      set(h);
      try {
        await store.set(h);
      } catch {
        /* kept for this session only */
      }
    },
    forget,
    async reopen(accept) {
      const h = handle;
      if (!h) return { ok: false, reason: 'none' };
      let granted = false;
      try {
        granted = await ensureReadPermission(h);
      } catch {
        granted = false;
      }
      if (!granted) {
        await forget();
        return { ok: false, reason: 'denied' };
      }
      try {
        const files = await readFolderFiles(h, accept);
        return { ok: true, name: h.name, files };
      } catch {
        await forget();
        return { ok: false, reason: 'gone' };
      }
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

// ---- IndexedDB (thin on purpose: the logic above is unit tested with a stub) ----

const DB_NAME = 'mixbench-folders';
const STORE = 'handles';
const KEY = 'last-folder';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = op(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export function idbHandleStore(): HandleStore {
  return {
    get: () => run('readonly', (s) => s.get(KEY)),
    set: async (h) => {
      await run('readwrite', (s) => s.put(h, KEY));
    },
    clear: async () => {
      await run('readwrite', (s) => s.delete(KEY));
    },
  };
}

/** Handle of a dropped folder, where the browser offers it. Call synchronously inside the drop event. */
export function droppedFolderHandle(dt: DataTransfer): Promise<DirHandleLike | null> {
  type Item = DataTransferItem & { getAsFileSystemHandle?: () => Promise<unknown> };
  const items = Array.from(dt.items ?? []).filter((it) => it.kind === 'file') as Item[];
  const only = items.length === 1 ? items[0] : undefined;
  if (!only || typeof only.getAsFileSystemHandle !== 'function') return Promise.resolve(null);
  return only
    .getAsFileSystemHandle()
    .then((h) => (isDirHandle(h) ? h : null))
    .catch(() => null);
}
