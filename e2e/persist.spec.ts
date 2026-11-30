// Autosave and restore: the mix survives a reload, the last song's files come
// back from Cache Storage, a corrupt save is ignored, New mix keeps the stems.
import { expect, test, type Page } from '@playwright/test';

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

type Ch = { name: string; source: string; stemId: string | null; fader: number; preamp: { gainDb: number }; hpf: { on: boolean; freq: number } };
type Foh = {
  store: {
    get(): { ui: { selected: number; tab: string; layer: number }; transport: { playing: boolean; duration: number }; mix: { channels: Ch[]; main: { fader: number } } };
    update(fn: (d: { ui: { selected: number; tab: string; layer: number }; transport: { playing: boolean }; mix: { channels: Ch[]; main: { fader: number } } }) => void): void;
    undo(): boolean;
  };
  engine: { meters: { mainPeakDb: number[]; channels: { inPeakDb: number }[] } };
  autosave: { flush(): boolean };
};

const state = (page: Page) => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get());
const ch = async (page: Page, i: number): Promise<Ch> => (await state(page)).mix.channels[i]!;
const FILES = ['01_Kick.wav', '06_Bass.wav', '16_LeadVox.wav'];

async function loadThree(page: Page): Promise<void> {
  await page.getByTestId('load-files').setInputFiles(FILES.map((name, i) => ({ name, mimeType: 'audio/wav', buffer: sineWav(100 * (i + 1), 1, 0.6) })));
  await expect(page.getByTestId('toast').filter({ hasText: 'Loaded 3 stems' })).toBeVisible();
}

test('a fader, gain and the selected tab survive a reload; the welcome card stays away', async ({ page }) => {
  await page.goto('/');
  await page.getByText('Try test signals').click();
  await page.evaluate(() =>
    (window as unknown as { __foh: Foh }).__foh.store.update((d) => {
      d.mix.channels[0]!.fader = 0.33;
      d.mix.channels[0]!.preamp.gainDb = 21;
      d.mix.channels[0]!.hpf.on = true;
      d.mix.channels[0]!.hpf.freq = 123;
      d.mix.main.fader = 0.42;
      d.ui.tab = 'comp';
      d.ui.selected = 1;
    }),
  );
  // pagehide on reload flushes the autosave; nothing else has to be waited for.
  await page.reload();
  await expect(page.locator('.welcome')).toHaveCount(0);
  const st = await state(page);
  expect(st.mix.channels[0]).toMatchObject({ source: 'pink', fader: 0.33, preamp: { gainDb: 21 }, hpf: { on: true, freq: 123 } });
  expect(st.mix.main.fader).toBe(0.42);
  expect(st.ui.tab).toBe('comp');
  expect(st.ui.selected).toBe(1);
  await expect(page.getByTestId('screen-page')).toHaveText('Comp');
  expect(await page.evaluate(() => localStorage.getItem('mixbench.mix.v1'))).toContain('"app":"mixbench"');
});

test('autosave writes within a few seconds without leaving the page', async ({ page }) => {
  await page.goto('/');
  await page.getByText('Try test signals').click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('mixbench.mix.v1') !== null), { timeout: 8000 }).toBe(true);
  await page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.update((d) => (d.mix.channels[2]!.fader = 0.11)));
  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mixbench.mix.v1')!).mix.mix.channels[2].fader), { timeout: 8000 })
    .toBe(0.11);
});

test('stems come back from the last-song cache and play after a reload; Forget last song drops them', async ({ page }) => {
  await page.goto('/');
  await page.locator('.welcome-close').click();
  await loadThree(page);
  await page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.update((d) => (d.mix.channels[0]!.preamp.gainDb = 30)));
  expect((await ch(page, 15)).stemId).toBe('16_LeadVox.wav');

  await page.reload();
  await expect(page.locator('.welcome')).toHaveCount(0);
  await expect(page.getByTestId('toast').filter({ hasText: 'Restored 3 stems from last time.' })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('toast').filter({ hasText: 'Load these stems' })).toHaveCount(0);
  const st = await state(page);
  expect(st.mix.channels.filter((c) => c.source === 'stem').map((c) => c.stemId)).toEqual(FILES);
  expect(st.mix.channels[0]!.preamp.gainDb).toBe(30);
  expect(st.transport.duration).toBeGreaterThan(0.9);
  await expect(page.locator('.region-surface')).toContainText('Kick');
  // Press play: the restored stems are audible.
  await page.keyboard.press(' ');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.engine.meters.mainPeakDb[0]!), { timeout: 5000 }).toBeGreaterThan(-60);

  // Forget the song: the next reload has the mix but asks for the files.
  await page.getByTestId('more-menu').click();
  await page.getByTestId('forget-last-song').click();
  await expect(page.getByTestId('toast').filter({ hasText: 'Last song forgotten' })).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('toast').filter({ hasText: 'Load these stems to hear them: 01_Kick.wav, 06_Bass.wav, 16_LeadVox.wav' })).toBeVisible();
  expect((await ch(page, 0)).source).toBe('stem');
  expect((await ch(page, 0)).preamp.gainDb).toBe(30);
  // Loading the files by hand attaches them to the waiting channels.
  await loadThree(page);
  expect((await ch(page, 0)).stemId).toBe('01_Kick.wav');
});

test('a corrupt save is ignored with a message and the desk starts fresh', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('mixbench.mix.v1', '{"version":1,"mix":{"app":"otherdaw"}}'));
  await page.reload();
  await expect(page.getByTestId('toast').filter({ hasText: 'Saved mix could not be read. Started fresh.' })).toBeVisible();
  await expect(page.getByText('Try test signals')).toBeVisible();
  expect((await ch(page, 0)).name).toBe('Kick');
  await page.evaluate(() => localStorage.setItem('mixbench.mix.v1', 'not json'));
  await page.reload();
  await expect(page.getByTestId('toast').filter({ hasText: 'Saved mix could not be read' })).toBeVisible();
});

test('New mix resets every channel to the desk defaults, keeps the stems, and is one undo step', async ({ page }) => {
  await page.goto('/');
  await page.locator('.welcome-close').click();
  await loadThree(page);
  await page.evaluate(() =>
    (window as unknown as { __foh: Foh }).__foh.store.update((d) => {
      d.mix.channels[0]!.preamp.gainDb = 30;
      d.mix.channels[0]!.name = 'Thump';
      d.mix.channels[5]!.fader = 0.2;
      d.mix.main.fader = 0.1;
    }),
  );
  await page.getByTestId('more-menu').click();
  await page.getByTestId('new-mix').click();
  await page.getByTestId('toast').filter({ hasText: 'Reset every channel' }).getByRole('button', { name: 'Apply' }).click();
  const after = await state(page);
  expect(after.mix.channels[0]).toMatchObject({ name: 'Kick', source: 'stem', stemId: '01_Kick.wav', fader: 0.75, preamp: { gainDb: 0 } });
  expect(after.mix.channels[5]!.fader).toBe(0.75);
  expect(after.mix.main.fader).toBe(0.75);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await ch(page, 0)).name).toBe('Thump');
  expect((await ch(page, 0)).preamp.gainDb).toBe(30);
  expect((await state(page)).mix.main.fader).toBe(0.1);
});
