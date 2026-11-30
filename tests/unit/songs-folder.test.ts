import { describe, expect, it } from 'vitest';
import {
  createLastFolder,
  ensureReadPermission,
  folderApiAvailable,
  isDirHandle,
  readFolderFiles,
  type DirHandleLike,
  type FileHandleLike,
  type HandleStore,
} from '../../src/songs/folder';

type Tree = { [name: string]: Tree | number };

/** In-memory directory handle; `perm` drives the permission calls, `gone` makes reading throw. */
function dir(name: string, tree: Tree, perm: { query: PermissionState; request: PermissionState; asked: number; gone?: boolean }): DirHandleLike {
  return {
    kind: 'directory',
    name,
    async *values() {
      if (perm.gone) throw new DOMException('gone', 'NotFoundError');
      for (const [n, v] of Object.entries(tree)) {
        if (typeof v === 'number') {
          const fh: FileHandleLike = { kind: 'file', name: n, getFile: async () => new File([new Uint8Array(v)], n) };
          yield fh;
        } else yield dir(n, v, perm);
      }
    },
    queryPermission: async () => perm.query,
    requestPermission: async () => {
      perm.asked++;
      return perm.request;
    },
  };
}

function stubStore(initial: unknown = undefined): HandleStore & { value: unknown; clears: number } {
  const s = {
    value: initial,
    clears: 0,
    get: async () => s.value,
    set: async (h: DirHandleLike) => {
      s.value = h;
    },
    clear: async () => {
      s.value = undefined;
      s.clears++;
    },
  };
  return s;
}

const isWav = (f: File): boolean => f.name.endsWith('.wav');
const perm = (query: PermissionState, request: PermissionState = 'granted') => ({ query, request, asked: 0 });

describe('folder handle helpers', () => {
  it('feature-detects the picker and IndexedDB', () => {
    expect(folderApiAvailable({})).toBe(false);
    expect(folderApiAvailable({ showDirectoryPicker: () => null })).toBe(false);
    expect(folderApiAvailable({ showDirectoryPicker: () => null, indexedDB: {} })).toBe(true);
  });

  it('accepts only values that look like a directory handle', () => {
    expect(isDirHandle(dir('A', {}, perm('granted')))).toBe(true);
    expect(isDirHandle(null)).toBe(false);
    expect(isDirHandle({ kind: 'file', name: 'x' })).toBe(false);
    expect(isDirHandle({ kind: 'directory', name: 'x' })).toBe(false);
  });

  it('asks for permission only when it is not granted yet', async () => {
    const p = perm('granted');
    expect(await ensureReadPermission(dir('A', {}, p))).toBe(true);
    expect(p.asked).toBe(0);
    const q = perm('prompt', 'granted');
    expect(await ensureReadPermission(dir('A', {}, q))).toBe(true);
    expect(q.asked).toBe(1);
    expect(await ensureReadPermission(dir('A', {}, perm('prompt', 'denied')))).toBe(false);
  });

  it('reads accepted files from the folder and its subfolders, skipping hidden ones', async () => {
    const tree: Tree = { '01_Kick.wav': 4, 'notes.txt': 3, '._01_Kick.wav': 2, Sub: { '02_Bass.wav': 5 }, '.git': { 'x.wav': 1 } };
    const files = await readFolderFiles(dir('Song', tree, perm('granted')), isWav);
    expect(files.map((f) => f.name).sort()).toEqual(['01_Kick.wav', '02_Bass.wav']);
  });
});

describe('last folder', () => {
  it('starts empty, remembers a folder and tells listeners', async () => {
    const store = stubStore();
    const lf = createLastFolder(store);
    expect(await lf.ready()).toBeNull();
    let changes = 0;
    lf.onChange(() => changes++);
    await lf.remember(dir('Sunday', {}, perm('granted')));
    expect(lf.name()).toBe('Sunday');
    expect(isDirHandle(store.value)).toBe(true);
    expect(changes).toBe(1);
  });

  it('reads the stored handle once on startup', async () => {
    const store = stubStore(dir('Kept', {}, perm('granted')));
    const lf = createLastFolder(store);
    expect(lf.name()).toBeNull();
    expect(await lf.ready()).toBe('Kept');
    expect(lf.name()).toBe('Kept');
  });

  it('clears a stored value that is not a handle', async () => {
    const store = stubStore({ kind: 'directory', name: 'broken' });
    const lf = createLastFolder(store);
    expect(await lf.ready()).toBeNull();
    expect(store.clears).toBe(1);
  });

  it('survives a store that throws', async () => {
    const lf = createLastFolder({
      get: () => Promise.reject(new Error('no idb')),
      set: () => Promise.reject(new Error('no idb')),
      clear: () => Promise.reject(new Error('no idb')),
    });
    expect(await lf.ready()).toBeNull();
    await lf.remember(dir('Session', {}, perm('granted')));
    expect(lf.name()).toBe('Session');
    await lf.forget();
    expect(lf.name()).toBeNull();
  });

  it('reopens with permission and returns the files', async () => {
    const p = perm('prompt', 'granted');
    const store = stubStore(dir('Song', { 'a.wav': 2, 'b.wav': 2 }, p));
    const lf = createLastFolder(store);
    await lf.ready();
    const r = await lf.reopen(isWav);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.files.map((f) => f.name).sort()).toEqual(['a.wav', 'b.wav']);
    expect(p.asked).toBe(1);
    expect(lf.name()).toBe('Song');
  });

  it('forgets the folder when permission is denied', async () => {
    const store = stubStore(dir('Song', { 'a.wav': 2 }, perm('prompt', 'denied')));
    const lf = createLastFolder(store);
    await lf.ready();
    expect(await lf.reopen(isWav)).toEqual({ ok: false, reason: 'denied' });
    expect(lf.name()).toBeNull();
    expect(store.value).toBeUndefined();
  });

  it('forgets the folder when it is gone', async () => {
    const p = { ...perm('granted'), gone: true };
    const store = stubStore(dir('Song', { 'a.wav': 2 }, p));
    const lf = createLastFolder(store);
    await lf.ready();
    expect(await lf.reopen(isWav)).toEqual({ ok: false, reason: 'gone' });
    expect(lf.name()).toBeNull();
    expect(store.value).toBeUndefined();
  });

  it('does nothing without a remembered folder', async () => {
    const lf = createLastFolder(stubStore());
    await lf.ready();
    expect(await lf.reopen(isWav)).toEqual({ ok: false, reason: 'none' });
  });
});
