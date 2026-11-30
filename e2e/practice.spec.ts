// Learn panel Practice tab: scenario list, Start gated on the song, visible setup, hints one by one,
// Stop gives the mix back, the Room sim chip, and only one of course / practice runs at a time.
import { expect, test, type Page } from '@playwright/test';
import { zipSync } from 'fflate';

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

type Ch = { name: string; source: string; stemId: string | null; hpf: { on: boolean; freq: number; slope: number } };
type St = { scenario: { id: string; origin: string; room: unknown } | null; mix: { channels: Ch[] } };
type Win = { __foh: { store: { get(): St; update(fn: (d: St) => void): void } } };

const state = (page: Page) => page.evaluate(() => (window as unknown as Win).__foh.store.get());
const VOX1 = 15;
const IDS = ['hot-inputs', 'boomy-room', 'vocal-lost', 'thin-vocal', 'edgy-notes', 'quiet-intro', 'bright-vocal', 'muddy-vocal', 'snare-spill', 'ringing-room', 'problem-song'];

async function open(page: Page, size = { width: 1366, height: 768 }): Promise<void> {
  await page.setViewportSize(size);
  await page.goto('/');
  await page.locator('.welcome-close').click();
  await expect(page.locator('.welcome')).toHaveCount(0);
}

async function loadZip(page: Page): Promise<void> {
  const zipped = zipSync({
    'Band_Song/01_Kick.wav': new Uint8Array(sineWav(60, 1, 0.9)),
    'Band_Song/06_Bass.wav': new Uint8Array(sineWav(110, 1, 0.9)),
    'Band_Song/LeadVox.wav': new Uint8Array(sineWav(440, 1, 0.5)),
  });
  await page.getByTestId('load-files').setInputFiles([{ name: 'Band_Song.zip', mimeType: 'application/zip', buffer: Buffer.from(zipped) }]);
  await expect.poll(async () => (await state(page)).mix.channels.filter((c) => c.source === 'stem').length).toBe(3);
}

async function openPractice(page: Page): Promise<void> {
  await page.getByTestId('learn-open').click();
  await page.getByTestId('course-tab-practice').click();
  await expect(page.getByTestId('course-tab-practice')).toHaveClass(/is-shown/);
  await expect(page.getByTestId('practice')).toBeVisible();
}

test('Start waits for a song and says why', async ({ page }) => {
  await open(page);
  await openPractice(page);
  await expect(page.locator('.practice-item')).toHaveCount(11); // quick-fixes is course only
  for (const id of IDS) await expect(page.getByTestId(`practice-item-${id}`)).toBeVisible();
  await page.getByTestId('practice-item-thin-vocal').click();
  await expect(page.getByTestId('practice-start')).toBeDisabled();
  await expect(page.getByTestId('practice-reason')).toHaveText('Load a song first.');
  // The course text is out of the way on this tab, and comes back on Course.
  await expect(page.getByTestId('course-lesson-title')).toBeHidden();
  await page.getByTestId('course-tab-course').click();
  await expect(page.getByTestId('course-lesson-title')).toBeVisible();
  await expect(page.getByTestId('practice')).toBeHidden();
});

test('Vocal sounds thin: setup, hints one at a time, Stop gives the mix back', async ({ page }) => {
  await open(page);
  await loadZip(page);
  const before = (await state(page)).mix.channels[VOX1]!.hpf;
  await openPractice(page);
  await page.getByTestId('practice-item-thin-vocal').click();
  await expect(page.getByTestId('practice-title')).toHaveText('Vocal sounds thin');
  await expect(page.getByTestId('practice-task')).toHaveText('Set the HPF on VOX 1 so its cutoff sits between 80 and 150 Hz.');
  await expect(page.getByTestId('practice-reason')).toBeHidden();
  await expect(page.getByTestId('practice-stop')).toBeHidden();

  await page.getByTestId('practice-start').click();
  await expect.poll(async () => (await state(page)).scenario?.id).toBe('thin-vocal');
  expect((await state(page)).scenario?.origin).toBe('practice');
  await expect.poll(async () => (await state(page)).mix.channels[VOX1]!.hpf).toMatchObject({ on: true, freq: 250 });
  await expect(page.getByTestId('practice-state')).toHaveText('Not yet');
  await expect(page.getByTestId('practice-stop')).toBeVisible();
  await expect(page.getByTestId('room-chip')).toBeHidden();

  const hints = page.getByTestId('practice-hints').locator('li');
  await expect(hints).toHaveCount(0);
  await page.getByTestId('practice-hint').click();
  await expect(hints).toHaveCount(1);
  await expect(hints.nth(0)).toHaveText('Body in a vocal sits in the low mids and upper bass. What removes lows?');
  await page.getByTestId('practice-hint').click();
  await expect(hints).toHaveCount(2);
  await expect(hints.nth(1)).toHaveText('Sel VOX 1 and check the HPF tab.');
  await page.getByTestId('practice-hint').click();
  await expect(hints).toHaveCount(3);
  await expect(page.getByTestId('practice-hint')).toBeDisabled();

  // The fix passes the check: Done, and the list ticks it.
  await page.evaluate((vox) => (window as unknown as Win).__foh.store.update((d) => (d.mix.channels[vox]!.hpf.freq = 100)), VOX1);
  await expect(page.getByTestId('practice-state')).toHaveText('Done');
  await expect(page.getByTestId('practice-status-hint')).toHaveText('The vocal has its body back and rumble stays out.');
  await expect(page.getByTestId('practice-item-thin-vocal')).toHaveClass(/is-done/);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mixbench.course.v1') ?? '{}').scenarios?.['thin-vocal'] ?? null)).not.toBeNull();

  await page.getByTestId('practice-stop').click();
  await expect.poll(async () => (await state(page)).scenario).toBeNull();
  expect((await state(page)).mix.channels[VOX1]!.hpf).toEqual(before);
  await expect(page.getByTestId('practice-start')).toBeEnabled();
});

test('Boomy room lights the Room sim chip; the Course tab ends the practice', async ({ page }) => {
  await open(page);
  await loadZip(page);
  await openPractice(page);
  await page.getByTestId('practice-item-boomy-room').click();
  await expect(page.getByTestId('practice-task')).toContainText('Cut Bass by at least 3 dB');
  await page.getByTestId('practice-start').click();
  await expect(page.getByTestId('room-chip')).toBeVisible();
  await expect(page.getByTestId('room-chip')).toHaveText('Room sim ON');
  await page.getByTestId('course-tab-course').click();
  await expect.poll(async () => (await state(page)).scenario).toBeNull();
  await expect(page.getByTestId('room-chip')).toBeHidden();
});

test('a song with no bass: Start says it needs one', async ({ page }) => {
  await open(page);
  const zipped = zipSync({ 'Drums/01_Kick.wav': new Uint8Array(sineWav(60, 1, 0.9)) });
  await page.getByTestId('load-files').setInputFiles([{ name: 'Drums.zip', mimeType: 'application/zip', buffer: Buffer.from(zipped) }]);
  await expect.poll(async () => (await state(page)).mix.channels.filter((c) => c.source === 'stem').length).toBe(1);
  await openPractice(page);
  await page.getByTestId('practice-item-boomy-room').click();
  await expect(page.getByTestId('practice-start')).toBeDisabled();
  await expect(page.getByTestId('practice-reason')).toHaveText('Needs a bass channel.');
  await page.getByTestId('practice-item-vocal-lost').click();
  await expect(page.getByTestId('practice-reason')).toHaveText('Needs a lead vocal channel.');
  await page.getByTestId('practice-item-hot-inputs').click();
  await expect(page.getByTestId('practice-start')).toBeEnabled();
});
