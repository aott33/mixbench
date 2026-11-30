// Load errors, test signals, undo/redo, block Reset, export/import, PAFL chip, toasts and the bell.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/** Tiny generated 16-bit mono WAV (sine) so no audio files are committed. */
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

type Ch = { name: string; source: string; stemId: string | null; pafl: boolean; fader: number; hpf: { on: boolean; freq: number; slope: number }; preamp: { gainDb: number }; comp: { thresholdDb: number } };
type Foh = {
  store: {
    get(): { ui: { selected: number }; transport: { duration: number; playing: boolean }; mix: { channels: Ch[] } };
    update(fn: (d: { ui: { selected: number }; mix: { channels: Ch[] } }) => void): void;
    undo(): boolean;
    redo(): boolean;
  };
};

const state = (page: Page) => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get());
const ch = async (page: Page, i: number): Promise<Ch> => (await state(page)).mix.channels[i]!;

/** Add a test signal through the Songs dialog (the dialog closes itself). */
async function addSignal(page: Page, kind: 'pink' | 'sine' | 'sweep'): Promise<void> {
  await page.getByTestId('songs-open').click();
  await page.getByTestId(`test-signal-${kind}`).click();
  await expect(page.getByTestId('songs-dialog')).toHaveCount(0);
}

async function openEmpty(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.locator('.welcome-close').click();
  await expect(page.locator('.welcome')).toHaveCount(0);
}

test('a broken file reports an error, the others load, and the duration is kept', async ({ page }) => {
  await openEmpty(page);
  const files = page.getByTestId('load-files');
  await files.setInputFiles([
    { name: '01_Kick.wav', mimeType: 'audio/wav', buffer: sineWav(60, 2, 0.9) },
    { name: '02_Snare.wav', mimeType: 'audio/wav', buffer: sineWav(200, 1, 0.5) },
  ]);
  await expect(page.getByTestId('toast').filter({ hasText: 'Loaded 2 stems' })).toBeVisible();
  await expect.poll(async () => (await state(page)).transport.duration).toBeCloseTo(2, 1);

  // A file that cannot be decoded: error toast, no success toast, duration unchanged, channels unchanged.
  await files.setInputFiles([{ name: 'broken.wav', mimeType: 'audio/wav', buffer: Buffer.from('this is not audio at all') }]);
  await expect(page.getByTestId('toast').filter({ hasText: 'broken.wav: could not read this file' })).toBeVisible();
  await expect(page.getByTestId('toast').filter({ hasText: 'Loaded 1 stem' })).toHaveCount(0);
  expect((await state(page)).transport.duration).toBeCloseTo(2, 1);
  expect((await ch(page, 0)).name).toBe('Kick');
  expect((await ch(page, 1)).name).toBe('Snare');

  // Mixed batch: the good file loads, the bad one is named.
  await files.setInputFiles([
    { name: 'bad.wav', mimeType: 'audio/wav', buffer: Buffer.alloc(100) },
    { name: '03_Vox.wav', mimeType: 'audio/wav', buffer: sineWav(440, 1, 0.5) },
  ]);
  await expect(page.getByTestId('toast').filter({ hasText: 'Loaded 1 stem' })).toBeVisible();
  await expect(page.getByTestId('toast').filter({ hasText: 'bad.wav: could not read this file' })).toBeVisible();
  expect((await state(page)).transport.duration).toBeCloseTo(2, 1); // not lowered to 1 s by the failed file

  // Non-audio files: one clear message.
  await files.setInputFiles([{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') }]);
  await expect(page.getByTestId('toast').filter({ hasText: 'No audio files found. Mixbench accepts WAV, FLAC, MP3, OGG, M4A, AIFF, or a zip of them.' })).toBeVisible();
  // Success toasts go after 5 s; errors stay until closed.
  await expect(page.getByTestId('toast').filter({ hasText: 'Loaded 1 stem' })).toHaveCount(0, { timeout: 7000 });
  await page.waitForTimeout(5500);
  await expect(page.getByTestId('toast').filter({ hasText: 'No audio files' })).toBeVisible();
  await page.getByTestId('toast').filter({ hasText: 'No audio files' }).locator('.toast-close').click();
  await expect(page.getByTestId('toast').filter({ hasText: 'No audio files' })).toHaveCount(0);
});

test('the bell lists recent messages, marks them read and clears', async ({ page }) => {
  await openEmpty(page);
  await expect(page.getByTestId('bell-dot')).toBeHidden();
  await addSignal(page, 'pink');
  await expect(page.getByTestId('toast').filter({ hasText: 'Pink noise on channel 1' })).toBeVisible();
  await page.getByTestId('load-files').setInputFiles([{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') }]);
  await expect(page.getByTestId('bell-dot')).toBeVisible();

  await page.getByTestId('bell').click();
  const history = page.getByTestId('history');
  await expect(history).toBeVisible();
  await expect(page.getByTestId('bell')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('bell-dot')).toBeHidden();
  const items = history.locator('.tb-history-item');
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText('No audio files');
  await expect(items.nth(0)).toContainText('just now');
  await expect(items.nth(1)).toContainText('Pink noise on channel 1');
  await page.keyboard.press('Escape');
  await expect(history).toBeHidden();

  await page.getByTestId('bell').click();
  await page.getByTestId('history-clear').click();
  await expect(history).toContainText('No messages yet.');
});

test('Add test signal goes to the first empty channel and selects it', async ({ page }) => {
  await openEmpty(page);
  await page.evaluate(() =>
    (window as unknown as { __foh: Foh }).__foh.store.update((d) => {
      d.mix.channels[0]!.source = 'pink';
      d.mix.channels[1]!.source = 'sine';
      d.ui.selected = 5;
    }),
  );
  await addSignal(page, 'sweep');
  await expect.poll(async () => (await ch(page, 2)).source).toBe('sweep');
  expect((await state(page)).ui.selected).toBe(2);
  expect((await ch(page, 2)).name).toBe('Sweep');
  await expect(page.getByTestId('toast').filter({ hasText: 'Sweep on channel 3' })).toBeVisible();

  // Full desk: a toast, nothing changed.
  await page.evaluate(() =>
    (window as unknown as { __foh: Foh }).__foh.store.update((d) => {
      for (const c of d.mix.channels) c.source = 'sine';
    }),
  );
  await addSignal(page, 'pink');
  await expect(page.getByTestId('toast').filter({ hasText: 'No empty channel' })).toBeVisible();
  expect((await state(page)).mix.channels.every((c) => c.source === 'sine')).toBe(true);
});

test('welcome "Try test signals" uses the same first-empty path', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.getByText('Try test signals').click();
  await expect.poll(async () => (await state(page)).mix.channels.slice(0, 3).map((c) => c.source)).toEqual(['pink', 'sine', 'sweep']);
  expect((await state(page)).ui.selected).toBe(0);
});

test('undo and redo a fader move and a block reset', async ({ page }) => {
  await openEmpty(page);
  await addSignal(page, 'pink'); // channel 1, fader at 0.75
  await expect.poll(async () => (await ch(page, 0)).fader).toBeCloseTo(0.75, 3);

  // Fader: click on the track well below the cap moves the fader (one step).
  const track = page.locator('.strip[data-strip="0"] .fader-track');
  const box = (await track.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.6);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.8, { steps: 6 });
  await page.mouse.up();
  const moved = (await ch(page, 0)).fader;
  expect(moved).toBeLessThan(0.5);

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await ch(page, 0)).fader).toBeCloseTo(0.75, 3);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(async () => (await ch(page, 0)).fader).toBeCloseTo(moved, 3);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+y');
  await expect.poll(async () => (await ch(page, 0)).fader).toBeCloseTo(moved, 3);

  // Block reset: type an HPF frequency, switch it in, reset the block, undo.
  await page.keyboard.press('w'); // HPF tab
  const freqBox = page.locator('.region-screen .vb[data-param="hpf.freq"]');
  await freqBox.dblclick();
  await page.keyboard.type('200');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await ch(page, 0)).hpf.freq).toBe(200);
  await page.locator('.region-screen .tg[data-param="hpf.on"]').click();
  expect((await ch(page, 0)).hpf.on).toBe(true);
  await page.getByTestId('reset-hpf').click();
  expect((await ch(page, 0)).hpf).toEqual({ on: false, freq: 80, slope: 12 });
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await ch(page, 0)).hpf).toEqual({ on: true, freq: 200, slope: 12 });
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await ch(page, 0)).hpf.on).toBe(false);
  expect((await ch(page, 0)).hpf.freq).toBe(200);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await ch(page, 0)).hpf.freq).toBe(80);

  // Undo is ignored while typing in a text field.
  await page.keyboard.press('Control+Shift+z'); // freq back to 200
  await expect.poll(async () => (await ch(page, 0)).hpf.freq).toBe(200);
  await freqBox.dblclick();
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Escape');
  expect((await ch(page, 0)).hpf.freq).toBe(200);
});

test('out-block notice appears when a bypassed block is edited, In key has a tooltip', async ({ page }) => {
  await openEmpty(page);
  await addSignal(page, 'pink');
  await page.keyboard.press('w');
  await expect(page.locator('.region-screen .tg[data-param="hpf.on"]')).toHaveAttribute('title', 'Switch this block in (on) or out (bypassed)');
  const notice = page.getByTestId('out-notice');
  await expect(notice).toBeHidden();
  const freqBox = page.locator('.region-screen .vb[data-param="hpf.freq"]');
  await freqBox.hover();
  await page.mouse.wheel(0, -100);
  await expect(notice).toBeVisible();
  await expect(notice).toHaveText('HPF is out. Press In to hear it.');
  await page.locator('.region-screen .tg[data-param="hpf.on"]').click();
  await expect(notice).toBeHidden();
});

test('HPF cutoff is draggable on the graph', async ({ page }) => {
  await openEmpty(page);
  await addSignal(page, 'pink');
  await page.keyboard.press('w');
  const graph = page.locator('.hpf-graph canvas.graph');
  await expect(page.locator('.hpf-graph')).toHaveAttribute('title', /Drag left or right/);
  const b = (await graph.boundingBox())!;
  await page.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.5 + 80, b.y + b.height * 0.5, { steps: 8 });
  await page.mouse.up();
  const f = (await ch(page, 0)).hpf.freq;
  expect(f).toBeGreaterThan(100);
  // The whole drag is one undo step.
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await ch(page, 0)).hpf.freq).toBe(80);
});

test('export then import round trip, with missing-stem notice and a single undo step', async ({ page }) => {
  await openEmpty(page);
  await page.getByTestId('load-files').setInputFiles([
    { name: '01_Kick.wav', mimeType: 'audio/wav', buffer: sineWav(60, 1, 0.9) },
  ]);
  // The preset already names channel 1 "Kick": wait for the stem itself.
  await expect.poll(async () => (await ch(page, 0)).stemId).toBe('01_Kick.wav');
  await page.evaluate(() =>
    (window as unknown as { __foh: Foh }).__foh.store.update((d) => {
      d.mix.channels[0]!.preamp.gainDb = 30;
      d.mix.channels[0]!.hpf = { on: true, freq: 120, slope: 18 };
      d.mix.channels[0]!.comp.thresholdDb = -12;
      d.mix.channels[3]!.name = 'Keys';
      d.mix.channels[3]!.fader = 0.5;
    }),
  );
  const before = (await state(page)).mix.channels;

  await page.getByTestId('more-menu').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-mix').click()]);
  expect(download.suggestedFilename()).toMatch(/^mixbench-mix-\d{4}-\d{2}-\d{2}\.json$/);
  const path = await download.path();
  const text = readFileSync(path!, 'utf8');
  const file = JSON.parse(text) as { app: string; kind: string; version: number; stems: Record<string, string>; mix: { channels: unknown[] } };
  expect(file.app).toBe('mixbench');
  expect(file.kind).toBe('mix');
  expect(file.stems).toEqual({ '0': '01_Kick.wav' });
  await expect(page.getByTestId('toast').filter({ hasText: 'Exported mixbench-mix-' })).toBeVisible();

  // Change things, then import: everything comes back; the stem is still attached.
  await page.evaluate(() =>
    (window as unknown as { __foh: Foh }).__foh.store.update((d) => {
      d.mix.channels[0]!.preamp.gainDb = 0;
      d.mix.channels[0]!.hpf.on = false;
      d.mix.channels[3]!.name = 'Nope';
    }),
  );
  await page.getByTestId('import-file').setInputFiles({ name: 'mix.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await expect(page.getByTestId('toast').filter({ hasText: 'Imported mix.json' })).toBeVisible();
  const after = (await state(page)).mix.channels;
  expect(after[0]!.preamp.gainDb).toBe(30);
  expect(after[0]!.hpf).toEqual({ on: true, freq: 120, slope: 18 });
  expect(after[0]!.comp.thresholdDb).toBe(-12);
  expect(after[0]!.stemId).toBe(before[0]!.stemId);
  expect(after[3]!.name).toBe('Keys');
  expect(after[3]!.fader).toBe(0.5);
  await expect(page.getByTestId('toast').filter({ hasText: 'Load these stems' })).toHaveCount(0);

  // One undo step brings the pre-import mix back.
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await ch(page, 3)).name).toBe('Nope');
  expect((await ch(page, 0)).preamp.gainDb).toBe(0);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(async () => (await ch(page, 3)).name).toBe('Keys');

  // Import in a fresh page: the stem is not loaded, so the user is told which file to load.
  // Fresh page: the autosaved mix and the kept song would otherwise come back.
  await page.evaluate(() => {
    (window as unknown as { __foh: { autosave: { stop(): void } } }).__foh.autosave.stop();
    localStorage.removeItem('mixbench.mix.v1');
    return caches.delete('mixbench-last-song-v1');
  });
  await page.reload();
  await page.locator('.welcome-close').click();
  await page.getByTestId('import-file').setInputFiles({ name: 'mix.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await expect(page.getByTestId('toast').filter({ hasText: 'Load these stems to hear them: 01_Kick.wav' })).toBeVisible();
  expect((await ch(page, 0)).source).toBe('stem');
  expect((await ch(page, 0)).name).toBe('Kick');
  // Loading that file attaches it to the imported channel without re-assigning the layout.
  await page.getByTestId('load-files').setInputFiles([{ name: '01_Kick.wav', mimeType: 'audio/wav', buffer: sineWav(60, 1, 0.9) }]);
  await expect(page.getByTestId('toast').filter({ hasText: 'Loaded 1 stem' })).toBeVisible();
  expect((await ch(page, 0)).preamp.gainDb).toBe(30);
  expect((await ch(page, 3)).name).toBe('Keys');

  // Wrong file: clear error, state untouched.
  await page.getByTestId('import-file').setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from('{"app":"otherdaw","kind":"mix"}') });
  await expect(page.getByTestId('toast').filter({ hasText: 'Import failed' })).toBeVisible();
  expect((await ch(page, 3)).name).toBe('Keys');
});

test('PAFL chip names the listened channel and PFL Clear turns PAFL off', async ({ page }) => {
  await openEmpty(page);
  await addSignal(page, 'pink');
  await addSignal(page, 'sine');
  const chip = page.getByTestId('pafl-chip');
  await expect(chip).toBeHidden();
  await page.locator('.strip[data-strip="0"] .strip-pafl').click();
  await expect(chip).toBeVisible();
  await expect(chip).toContainText('PAFL: Pink');
  await page.getByTestId('pafl-additive').click();
  await page.locator('.strip[data-strip="1"] .strip-pafl').click();
  await expect(chip).toContainText('PAFL: 2');
  await page.getByTestId('softkey-pfl-clear').click();
  await expect(chip).toBeHidden();
  expect((await state(page)).mix.channels.some((c) => c.pafl)).toBe(false);
});

test('quiet first play hint shows once, top bar fits at 1100, shortcuts sheet', async ({ page }) => {
  await openEmpty(page);
  await page.getByTestId('load-files').setInputFiles([{ name: '01_Kick.wav', mimeType: 'audio/wav', buffer: sineWav(60, 1, 0.9) }]);
  await expect.poll(async () => (await ch(page, 0)).stemId).toBe('01_Kick.wav');
  await page.keyboard.press(' ');
  await expect(page.getByTestId('toast').filter({ hasText: 'Inputs start quiet' })).toBeVisible();
  await page.getByTestId('toast').filter({ hasText: 'Inputs start quiet' }).locator('.toast-close').click();
  await page.keyboard.press(' ');
  await page.keyboard.press(' ');
  await page.waitForTimeout(100);
  await expect(page.getByTestId('toast').filter({ hasText: 'Inputs start quiet' })).toHaveCount(0);

  await page.setViewportSize({ width: 1100, height: 768 });
  await page.locator('.strip[data-strip="0"] .strip-pafl').click();
  await page.waitForTimeout(50);
  const fit = () =>
    page.evaluate(() => ({
      docScroll: document.documentElement.scrollWidth,
      inner: window.innerWidth,
      bar: Math.round(document.querySelector('.topbar')!.getBoundingClientRect().right),
      region: Math.round(document.querySelector('.region-topbar')!.getBoundingClientRect().right),
    }));
  let m = await fit();
  expect(m.docScroll, 'page width at 1100').toBeLessThanOrEqual(m.inner);
  expect(m.bar).toBeLessThanOrEqual(m.region);
  await expect(page.getByTestId('pafl-chip')).toBeVisible();
  await page.getByTestId('more-menu').click();
  await expect(page.locator('.tb-menu')).toBeVisible();
  await expect(page.locator('.tb-menu')).toContainText('Export mix');
  await expect(page.locator('.tb-menu')).toContainText('Keyboard shortcuts');
  await page.keyboard.press('Escape');
  await expect(page.locator('.tb-menu')).toBeHidden();
  // ? opens the shortcuts sheet; Esc closes it.
  await page.keyboard.press('?');
  await expect(page.getByTestId('shortcuts')).toBeVisible();
  await expect(page.getByTestId('shortcuts')).toContainText('Play / pause');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('shortcuts')).toHaveCount(0);
  await page.setViewportSize({ width: 1366, height: 768 });
  m = await fit();
  expect(m.docScroll, 'page width at 1366').toBeLessThanOrEqual(m.inner);
});
