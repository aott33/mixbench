// Reopen last stems folder (File System Access API). Playwright cannot drive the real
// folder picker, so the page gets an in-memory folder of WAVs generated at test time.
import { expect, test, type Page } from '@playwright/test';

const FILES = ['01_Kick.wav', '06_Bass.wav', '16_LeadVox.wav'];
const FOLDER = 'Sunday Set';

/** Runs in the page before the app: fake showDirectoryPicker, handles and drop handles. */
function installFakeFolders(opts: { folder: string; files: string[] }): void {
  type Perm = 'granted' | 'denied' | 'prompt';
  const sineWav = (freq: number, seconds: number, amp: number, sr = 48000): ArrayBuffer => {
    const n = Math.floor(seconds * sr);
    const buf = new ArrayBuffer(44 + n * 2);
    const v = new DataView(buf);
    const str = (o: number, s: string): void => {
      for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
    };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE');
    str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(Math.sin((2 * Math.PI * freq * i) / sr) * amp * 32767), true);
    return buf;
  };
  const folders: Record<string, Record<string, ArrayBuffer>> = {
    [opts.folder]: Object.fromEntries(opts.files.map((name, i) => [name, sineWav(100 * (i + 1), 1, 0.6)])),
  };
  const fs = { folders, query: 'prompt' as Perm, request: 'granted' as Perm, asked: 0, dropDir: '' };
  (window as unknown as { __fakeFs: typeof fs }).__fakeFs = fs;

  class FakeFile {
    readonly kind = 'file';
    constructor(readonly name: string, private readonly bytes: ArrayBuffer) {}
    async getFile(): Promise<File> {
      return new File([this.bytes], this.name, { type: 'audio/wav' });
    }
  }
  class FakeDir {
    readonly kind = 'directory';
    constructor(readonly name: string) {}
    async *values(): AsyncGenerator<FakeFile> {
      const f = fs.folders[this.name];
      if (!f) throw new DOMException('The folder is gone', 'NotFoundError');
      for (const [n, b] of Object.entries(f)) yield new FakeFile(n, b);
    }
    async queryPermission(): Promise<Perm> {
      return fs.query;
    }
    async requestPermission(): Promise<Perm> {
      fs.asked++;
      return fs.request;
    }
  }
  (window as unknown as { showDirectoryPicker: () => Promise<FakeDir> }).showDirectoryPicker = async () => new FakeDir(opts.folder);
  (DataTransferItem.prototype as unknown as { getAsFileSystemHandle: () => Promise<FakeDir | null> }).getAsFileSystemHandle = async () =>
    fs.dropDir ? new FakeDir(fs.dropDir) : null;

  // IndexedDB cannot clone the fake (real handles are cloneable): store a marker and revive it on read.
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
    return put.call(this, value instanceof FakeDir ? { __fakeDir: value.name } : value, key);
  };
  const result = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'result');
  Object.defineProperty(IDBRequest.prototype, 'result', {
    configurable: true,
    get(this: IDBRequest) {
      const r: unknown = result?.get?.call(this);
      const name = r && typeof r === 'object' ? (r as { __fakeDir?: unknown }).__fakeDir : undefined;
      return typeof name === 'string' ? new FakeDir(name) : r;
    },
  });
}

type Ch = { source: string; stemId: string | null; preamp: { gainDb: number } };
type Foh = {
  store: { get(): { mix: { channels: Ch[] } }; update(fn: (d: { mix: { channels: Ch[] } }) => void): void };
  engine: { meters: { mainPeakDb: number[] } };
};
type FakeFs = { query: string; request: string; asked: number; dropDir: string; folders: Record<string, unknown> };

const channels = (page: Page) => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get().mix.channels);
const toastWith = (page: Page, text: string) => page.getByTestId('toast').filter({ hasText: text });

async function setFs(page: Page, patch: Partial<FakeFs>): Promise<void> {
  await page.evaluate((p) => Object.assign((window as unknown as { __fakeFs: FakeFs }).__fakeFs, p), patch);
}
async function deleteFolder(page: Page): Promise<void> {
  await page.evaluate((n) => delete (window as unknown as { __fakeFs: FakeFs }).__fakeFs.folders[n], FOLDER);
}

async function loadViaPicker(page: Page): Promise<void> {
  await page.goto('/');
  await page.locator('.welcome-close').click();
  await page.getByTestId('songs-open').click();
  await page.getByTestId('songs-load-folder').click();
  await expect(toastWith(page, 'Loaded 3 stems')).toBeVisible();
  const loaded = (await channels(page)).filter((c) => c.source === 'stem').map((c) => c.stemId);
  expect(loaded).toEqual(FILES);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(installFakeFolders, { folder: FOLDER, files: FILES });
});

test('a folder loaded with the picker is reopened after a reload, onto the waiting channels', async ({ page }) => {
  await loadViaPicker(page);
  await page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.update((d) => (d.mix.channels[0]!.preamp.gainDb = 30)));
  // Forget the cached copy, so only the folder can bring the stems back.
  await page.getByTestId('more-menu').click();
  await page.getByTestId('forget-last-song').click();
  await expect(toastWith(page, 'Last song forgotten')).toBeVisible();
  await page.reload();
  await expect(page.locator('.welcome')).toHaveCount(0);
  const waiting = toastWith(page, 'Load these stems to hear them');
  await expect(waiting).toBeVisible();
  await expect(waiting.getByRole('button', { name: `Reopen ${FOLDER}` })).toBeVisible();
  expect((await channels(page)).filter((c) => c.source === 'stem' && c.stemId).length).toBe(3);

  await page.getByTestId('songs-open').click();
  const reopen = page.getByTestId('songs-reopen-folder');
  await expect(reopen).toHaveText(`Reopen ${FOLDER}`);
  await reopen.click();
  await expect(toastWith(page, 'Loaded 3 stems')).toBeVisible();
  await expect(page.getByTestId('songs-dialog')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __fakeFs: FakeFs }).__fakeFs.asked)).toBe(1);
  const chs = await channels(page);
  // Same channels as before the reload, no duplicates, the mix kept.
  expect(chs.filter((c) => c.source === 'stem').map((c) => c.stemId)).toEqual(FILES);
  expect(chs[0]!.stemId).toBe('01_Kick.wav');
  expect(chs[0]!.preamp.gainDb).toBe(30);
  await page.keyboard.press(' ');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.engine.meters.mainPeakDb[0]!), { timeout: 5000 }).toBeGreaterThan(-60);
});

test('permission denied shows the toast and forgets the folder', async ({ page }) => {
  await loadViaPicker(page);
  await page.reload();
  await setFs(page, { request: 'denied' });
  await page.getByTestId('songs-open').click();
  await page.getByTestId('songs-reopen-folder').click();
  await expect(toastWith(page, "Can't open that folder. Load it again.")).toBeVisible();
  await page.getByTestId('songs-open').click();
  await expect(page.getByTestId('songs-reopen-folder')).toBeHidden();
  await expect(page.getByTestId('songs-load-folder')).toBeVisible();
  await page.reload();
  await page.getByTestId('songs-open').click();
  await expect(page.getByTestId('songs-load-folder')).toBeVisible();
  await expect(page.getByTestId('songs-reopen-folder')).toBeHidden();
});

test('a folder that is gone shows the toast and forgets the folder', async ({ page }) => {
  await loadViaPicker(page);
  await page.reload();
  await deleteFolder(page);
  await setFs(page, { query: 'granted' });
  await page.getByTestId('songs-open').click();
  await page.getByTestId('songs-reopen-folder').click();
  await expect(toastWith(page, "Can't open that folder. Load it again.")).toBeVisible();
  await page.getByTestId('songs-open').click();
  await expect(page.getByTestId('songs-reopen-folder')).toBeHidden();
});

test('a dropped folder is remembered too; the welcome card offers it on a fresh desk', async ({ page }) => {
  await page.goto('/');
  await page.locator('.welcome-close').click();
  await setFs(page, { dropDir: FOLDER });
  await page.evaluate((name) => {
    // The fake folder's bytes, as a real WAV for the drop.
    const fs = (window as unknown as { __fakeFs: { folders: Record<string, Record<string, ArrayBuffer>> } }).__fakeFs;
    const bytes = Object.values(fs.folders)[0]![name]!;
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], name, { type: 'audio/wav' }));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, FILES[0]!);
  await expect(toastWith(page, 'Loaded 1 stem')).toBeVisible();
  // A fresh desk (no saved mix, no kept song) shows the welcome card with the folder.
  await page.evaluate(async () => {
    await caches.delete('mixbench-last-song-v1');
    // After the autosave's own pagehide write.
    window.addEventListener('pagehide', () => localStorage.removeItem('mixbench.mix.v1'));
  });
  await page.reload();
  const key = page.getByTestId('welcome-reopen-folder');
  await expect(key).toHaveText(`Reopen ${FOLDER}`);
  await key.click();
  await expect(page.locator('.welcome')).toHaveCount(0);
  await expect(toastWith(page, 'Loaded 3 stems')).toBeVisible();
  expect((await channels(page)).filter((c) => c.source === 'stem').map((c) => c.stemId)).toEqual(FILES);
});

test('without the File System Access API nothing new shows', async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker;
  });
  await page.goto('/');
  await expect(page.getByTestId('welcome-reopen-folder')).toHaveCount(0);
  await page.locator('.welcome-close').click();
  await page.getByTestId('songs-open').click();
  await expect(page.getByTestId('songs-load-files')).toBeVisible();
  await expect(page.getByTestId('songs-load-folder')).toHaveCount(0);
  await expect(page.getByTestId('songs-reopen-folder')).toHaveCount(0);
  await expect(page.getByTestId('songs-local')).toContainText('For a folder, drag it onto the page.');
});
