// Songs: a song pack served through page.route (no committed audio), loaded
// onto the desk; offline copies; CORS wording; cancel; local zip drops.
import { expect, test, type Page, type Route } from '@playwright/test';
import { zipSync } from 'fflate';

/** Tiny generated 16-bit mono WAV (sine). */
function sineWav(freq: number, seconds: number, amp: number, sr = 48000): Buffer {
  const n = Math.floor(seconds * sr);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / sr) * amp * 32767), 44 + i * 2);
  return buf;
}

const ORIGIN = 'https://stems.test.example';
const PACK_URL = `${ORIGIN}/packs/demo/pack.json`;
const STEMS: Record<string, Buffer> = {
  '01_kick.wav': sineWav(60, 1, 0.9),
  '02_snare.wav': sineWav(200, 1, 0.6),
  '03_voc.wav': sineWav(440, 1, 0.5),
};
const MANIFEST = {
  app: 'mixbench',
  kind: 'songpack',
  version: 1,
  title: 'Test pack',
  songs: [
    {
      id: 'demo-song',
      title: 'Demo Song',
      artist: 'Test Band',
      licence: 'CC BY 4.0',
      licenceUrl: 'https://creativecommons.org/licenses/by/4.0/',
      attribution: 'Demo Song by Test Band, CC BY 4.0',
      stems: [
        { file: 'demo/01_kick.wav', name: 'Kick', channel: 1, bytes: STEMS['01_kick.wav']!.length },
        { file: 'demo/02_snare.wav', name: 'Snare', bytes: STEMS['02_snare.wav']!.length },
        { file: 'demo/03_voc.wav', name: 'VOX 1', bytes: STEMS['03_voc.wav']!.length },
      ],
    },
  ],
};

type Foh = {
  store: { get(): { transport: { playing: boolean; duration: number }; mix: { channels: { name: string; source: string; stemId: string | null }[] } } };
  engine: { meters: { channels: { inPeakDb: number }[]; mainPeakDb: number[] } };
};
type SongsApi = { open(): void };

const loaded = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __foh: Foh }).__foh.store
      .get()
      .mix.channels.map((c, i) => (c.source === 'stem' ? `${i + 1}:${c.name}` : null))
      .filter((x) => x !== null),
  );

interface ServeOptions {
  cors?: boolean;
  /** Delay stem responses (ms). */
  delay?: number;
  onStem?: (url: string) => void;
}

/** Serve the pack from a fake origin; returns the request counters. */
async function servePack(page: Page, opts: ServeOptions = {}): Promise<{ stems: number; manifests: number }> {
  const counts = { stems: 0, manifests: 0 };
  const headers: Record<string, string> = opts.cors === false ? {} : { 'access-control-allow-origin': '*' };
  await page.route(`${ORIGIN}/**`, async (route: Route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('pack.json')) {
      counts.manifests++;
      await route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify(MANIFEST) });
      return;
    }
    const name = url.pathname.split('/').pop() ?? '';
    const body = STEMS[name];
    if (!body) {
      await route.fulfill({ status: 404, headers, body: 'nope' });
      return;
    }
    counts.stems++;
    opts.onStem?.(url.href);
    if (opts.delay) await new Promise((r) => setTimeout(r, opts.delay));
    await route.fulfill({ status: 200, contentType: 'audio/wav', headers, body });
  });
  return counts;
}

async function openDialog(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __mixbenchSongs: SongsApi }).__mixbenchSongs.open());
  await expect(page.getByTestId('songs-dialog')).toBeVisible();
}

async function addLink(page: Page, url = PACK_URL): Promise<void> {
  await page.getByTestId('songs-url').fill(url);
  await page.getByTestId('songs-link-load').click();
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.locator('.welcome-close').click();
});

test('loads a song pack from a link, assigns and plays, then reads the offline copy', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const counts = await servePack(page);
  await openDialog(page);
  await expect(page.getByTestId('songs-howto')).toContainText('How to get songs');
  await addLink(page);
  const row = page.getByTestId('song-row');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Demo Song');
  await expect(row).toContainText('Test Band');
  await expect(row.locator('.songs-badge')).toHaveAttribute('href', 'https://creativecommons.org/licenses/by/4.0/');
  await expect(row.locator('.songs-row-meta')).toContainText('3 stems');
  await expect(page.getByTestId('song-download')).toBeVisible(); // Cache Storage is on in Chromium

  await page.getByTestId('song-load').click();
  // Kick is pinned to channel 1; Snare and VOX 1 are matched by name on the worship desk.
  await expect.poll(() => loaded(page)).toEqual(['1:Kick', '2:Snare', '16:VOX 1']);
  expect(counts.stems).toBe(3);
  await expect(page.getByTestId('songs-attrib')).toContainText('Now loaded: Demo Song');
  await expect(page.getByTestId('songs-attrib')).toContainText('CC BY 4.0');
  await expect(page.getByTestId('song-cached')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __mixbenchSongs: { nowLoadedText(): string } }).__mixbenchSongs.nowLoadedText())).toBe(
    'Now loaded: Demo Song by Test Band (CC BY 4.0)',
  );

  // Second load: nothing fetched from the network, stems come from the cache.
  await page.getByTestId('song-load').click();
  await expect(page.getByTestId('song-progress')).toHaveCount(0, { timeout: 10_000 });
  await expect.poll(() => loaded(page)).toEqual(['1:Kick', '2:Snare', '16:VOX 1']);
  expect(counts.stems).toBe(3);
  await expect(page.getByTestId('songs-cache-note')).toContainText('Offline copies in this browser');

  // Play: the kick channel's input meter rises.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('songs-dialog')).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get().transport.playing)).toBe(true);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.engine.meters.channels[0]!.inPeakDb), { timeout: 5000 })
    .toBeGreaterThan(-45);

  // Remove the copy: the tick goes away and the next load fetches again.
  await openDialog(page);
  await page.getByTestId('song-remove').click();
  await expect(page.getByTestId('song-cached')).toHaveCount(0);
  await page.getByTestId('song-load').click();
  await expect(page.getByTestId('song-progress')).toHaveCount(0, { timeout: 10_000 });
  expect(counts.stems).toBe(6);
  expect(errors).toEqual([]);
});

test('remembers the link, and Remove forgets it', async ({ page }) => {
  await servePack(page);
  await openDialog(page);
  await addLink(page);
  await expect(page.getByTestId('songs-pack')).toHaveCount(1);
  await page.reload();
  await page.locator('.welcome-close').click();
  await servePack(page);
  await openDialog(page);
  await expect(page.getByTestId('songs-pack')).toHaveCount(1);
  await expect(page.getByTestId('song-row')).toContainText('Demo Song');
  await page.getByTestId('pack-remove').click();
  await expect(page.getByTestId('songs-pack')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('mixbench.songPacks.v1'))).toBe('[]');
});

test('rejects a non-link and a broken manifest with readable messages', async ({ page }) => {
  await page.route(`${ORIGIN}/**`, (route) => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: '{"app":"x"}' }));
  await openDialog(page);
  await addLink(page, 'not a link');
  await expect(page.getByTestId('songs-link-error')).toContainText('not a web link');
  await addLink(page, PACK_URL);
  await expect(page.getByTestId('songs-link-error')).toContainText('not a Mixbench song pack');
  await expect(page.getByTestId('songs-pack')).toHaveCount(0);
});

test('a site without CORS headers gets the download-and-drop message', async ({ page }) => {
  // Manifest with CORS so the pack appears; stems without, like a plain file host.
  await page.route(`${ORIGIN}/**`, async (route) => {
    const url = route.request().url();
    if (url.endsWith('pack.json')) {
      await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(MANIFEST) });
    } else {
      await route.fulfill({ status: 200, contentType: 'audio/wav', body: STEMS['01_kick.wav']! });
    }
  });
  await openDialog(page);
  await addLink(page);
  await page.getByTestId('song-load').click();
  await expect(page.getByTestId('song-error')).toContainText("This site doesn't allow Mixbench to download from it (CORS). Download the files and drop them in instead.");
  expect(await loaded(page)).toEqual([]);

  // The manifest itself blocked: the message appears under the link box.
  await page.unroute(`${ORIGIN}/**`);
  await page.route('https://other.test.example/**', (route) => route.fulfill({ status: 200, body: JSON.stringify(MANIFEST) }));
  await addLink(page, 'https://other.test.example/pack.json');
  await expect(page.getByTestId('songs-link-error')).toContainText('(CORS)');
});

test('cancel stops a download', async ({ page }) => {
  const counts = await servePack(page, { delay: 1500 });
  await openDialog(page);
  await addLink(page);
  await page.getByTestId('song-load').click();
  await expect(page.getByTestId('song-progress')).toBeVisible();
  await expect(page.getByTestId('song-progress')).toContainText('0/3 stems');
  await page.getByTestId('song-cancel').click();
  await expect(page.getByTestId('song-progress')).toHaveCount(0);
  await expect(page.getByTestId('song-load')).toBeVisible();
  await expect(page.getByTestId('toast-stack')).toContainText('cancelled');
  await page.waitForTimeout(2000);
  expect(await loaded(page)).toEqual([]);
  expect(counts.stems).toBeLessThanOrEqual(3);
});

test('dialog is keyboard accessible: focus trapped, Esc closes, focus returns', async ({ page }) => {
  await page.getByTestId('more-menu').focus();
  await openDialog(page);
  await expect(page.getByTestId('songs-url')).toBeFocused();
  // Tab around: focus never leaves the card.
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('.songs-card'))).toBe(true);
  }
  await page.keyboard.press('Shift+Tab');
  expect(await page.evaluate(() => !!document.activeElement?.closest('.songs-card'))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('songs-dialog')).toHaveCount(0);
  await expect(page.getByTestId('more-menu')).toBeFocused();
});

test('a dropped zip of stems is unpacked and assigned', async ({ page }) => {
  const zipped = zipSync({
    'Band_Song/01_Kick.wav': new Uint8Array(STEMS['01_kick.wav']!),
    'Band_Song/02_Snare.wav': new Uint8Array(STEMS['02_snare.wav']!),
    'Band_Song/LeadVox.wav': new Uint8Array(STEMS['03_voc.wav']!),
    'Band_Song/README.txt': new TextEncoder().encode('notes'),
    '__MACOSX/Band_Song/._01_Kick.wav': new Uint8Array(20),
  });
  // Same entry point as a drop: the file picker's input hands files to ctx.loadFiles.
  await page.getByTestId('load-files').setInputFiles([{ name: 'Band_Song.zip', mimeType: 'application/zip', buffer: Buffer.from(zipped) }]);
  await expect.poll(() => loaded(page)).toEqual(['1:Kick', '2:Snare', '16:VOX 1']);
  await expect(page.getByTestId('toast-stack')).toContainText('Loaded 3 stems');
});

test('a zip with several folders asks which one to load', async ({ page }) => {
  const zipped = zipSync({
    'Song A/Kick.wav': new Uint8Array(STEMS['01_kick.wav']!),
    'Song A/Snare.wav': new Uint8Array(STEMS['02_snare.wav']!),
    'Song B/LeadVox.wav': new Uint8Array(STEMS['03_voc.wav']!),
  });
  await page.getByTestId('load-files').setInputFiles([{ name: 'Two.zip', mimeType: 'application/zip', buffer: Buffer.from(zipped) }]);
  const chooser = page.getByTestId('zip-chooser');
  await expect(chooser).toBeVisible();
  await expect(chooser.locator('.songs-group')).toHaveCount(2);
  await expect(chooser).toContainText('Song B');
  await chooser.locator('.songs-group[data-folder="Song B"]').click();
  await expect.poll(() => loaded(page)).toEqual(['16:VOX 1']);
});

test('a broken zip is reported, other files still load', async ({ page }) => {
  await page.getByTestId('load-files').setInputFiles([
    { name: 'broken.zip', mimeType: 'application/zip', buffer: Buffer.alloc(300) },
    { name: '06_Bass.wav', mimeType: 'audio/wav', buffer: STEMS['02_snare.wav']! },
  ]);
  await expect(page.getByTestId('toast-stack')).toContainText('damaged or not a zip');
  await expect.poll(() => loaded(page)).toEqual(['6:Bass']);
});
