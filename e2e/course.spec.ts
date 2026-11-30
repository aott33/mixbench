// Learn panel (course): open, lessons checked live, progress saved, export, top bar still fits.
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

type Ch = { name: string; source: string; preamp: { gainDb: number }; hpf: { on: boolean; freq: number } };
type Foh = {
  store: {
    get(): { ui: { selected: number; layer: number; viewMode: string }; transport: { playing: boolean }; mix: { channels: Ch[] } };
    update(fn: (d: { ui: { selected: number; viewMode: string }; transport: { playing: boolean }; mix: { channels: Ch[] } }) => void): void;
  };
};
type Course = { selectLesson(id: string): void; currentLesson(): string | null; isOpen(): boolean; isCollapsed(): boolean };
type Win = { __foh: Foh; __mixbenchCourse: Course };

const PROGRESS_KEY = 'mixbench.course.v1';
const LEVEL1 = ['l1-find-your-way', 'l1-faders-mute', 'l1-pafl', 'l1-meters'];

const state = (page: Page) => page.evaluate(() => (window as unknown as Win).__foh.store.get());
const stored = (page: Page) => page.evaluate((k) => localStorage.getItem(k), PROGRESS_KEY);

/** Seed saved progress before the app loads. */
async function seedDone(page: Page, ids: string[], lesson?: string): Promise<void> {
  const done: Record<string, string> = {};
  for (const id of ids) done[id] = '2026-11-29T10:00:00.000Z';
  await page.addInitScript(
    ([k, v]) => localStorage.setItem(k!, v!),
    [PROGRESS_KEY, JSON.stringify({ v: 1, done, lesson: lesson ?? null })],
  );
}

async function open(page: Page, size = { width: 1366, height: 768 }): Promise<void> {
  await page.setViewportSize(size);
  await page.goto('/');
  await page.locator('.welcome-close').click();
  await expect(page.locator('.welcome')).toHaveCount(0);
}

async function loadBand(page: Page): Promise<void> {
  await page.getByTestId('load-files').setInputFiles([
    { name: '01_Kick.wav', mimeType: 'audio/wav', buffer: sineWav(60, 1, 0.9) },
    { name: '06_Bass.wav', mimeType: 'audio/wav', buffer: sineWav(110, 1, 0.9) },
    { name: '16_LeadVox.wav', mimeType: 'audio/wav', buffer: sineWav(440, 1, 0.5) },
  ]);
  await expect.poll(async () => (await state(page)).mix.channels.filter((c) => c.source === 'stem').length).toBe(3);
}

test('Learn opens the panel; lesson 1 is done by clicking Sel and the layer keys', async ({ page }) => {
  await open(page);
  const panel = page.getByTestId('course');
  await expect(panel).toBeHidden();
  await page.getByTestId('learn-open').click();
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('learn-open')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('course-lesson-title')).toHaveText('1. Find your way around');
  // The strips are still fully visible beside the panel.
  const panelBox = (await panel.boundingBox())!;
  const strips = (await page.getByTestId('strips').boundingBox())!;
  expect(strips.y).toBeGreaterThanOrEqual(panelBox.y + panelBox.height - 1);

  // No source yet: the lesson offers the Songs dialog and test signals.
  await expect(page.getByTestId('course-missing')).toContainText('Load a song or use test signals.');
  await page.getByTestId('course-test-signals').click();
  await expect.poll(async () => (await state(page)).mix.channels.filter((c) => c.source !== 'none').length).toBe(3);
  await expect(page.getByTestId('course-missing')).toBeHidden();
  await expect(page.getByTestId('course-state')).toHaveText('Not yet');

  await page.locator('.strip[data-strip="1"] .strip-sel').click();
  await page.locator('.strip[data-strip="2"] .strip-sel').click();
  await page.locator('.strip[data-strip="0"] .strip-sel').click();
  await page.locator('.layer-key[data-layer="1"]').click();
  await expect.poll(async () => (await state(page)).ui.layer).toBe(1);
  await expect(page.getByTestId('course-state')).toHaveText('Not yet');
  await page.locator('.layer-key[data-layer="0"]').click();
  await expect(page.getByTestId('course-state')).toHaveText('Done');
  await expect(page.getByTestId('course-step-l1-find-your-way')).toHaveClass(/is-done/);
  expect(JSON.parse((await stored(page))!).done['l1-find-your-way']).toMatch(/^\d{4}-\d{2}-\d{2}T/);

  // Next moves to lesson 2. Level 2 can be opened early: it warns, never blocks.
  await page.getByTestId('course-next').click();
  await expect(page.getByTestId('course-lesson-title')).toHaveText('2. Faders and mute');
  await expect(page.getByTestId('course-skip')).toBeHidden();
  await expect(page.getByTestId('course-level-2')).toHaveClass(/is-ahead/);
  await page.getByTestId('course-level-2').click();
  await expect(page.getByTestId('course-lesson-title')).toHaveText('1. Get a practice song');
  await expect(page.getByTestId('course-skip')).toHaveText('3 earlier lessons are not done yet. They build up to this one, but you can carry on.');
  await page.getByTestId('course-step-l2-hpf').click();
  await expect(page.getByTestId('course-lesson-title')).toHaveText('4. HPF on vocals');
  await page.getByTestId('course-level-1').click();
  await expect(page.getByTestId('course-lesson-title')).toHaveText('2. Faders and mute');

  // Esc collapses to a slim tab, the tab reopens, L closes.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('course-tab')).toBeVisible();
  await expect(page.getByTestId('course-lesson-title')).toBeHidden();
  await page.getByTestId('course-tab').click();
  await expect(page.getByTestId('course-lesson-title')).toBeVisible();
  await page.keyboard.press('l');
  await expect(panel).toBeHidden();
  await expect(page.getByTestId('learn-open')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('?');
  await expect(page.getByTestId('shortcuts')).toContainText('Learn panel');
});

test('lesson 7 needs a song, then passes when the HPF is set on VOX 1', async ({ page }) => {
  await seedDone(page, LEVEL1);
  await open(page);
  await page.keyboard.press('l');
  await page.evaluate(() => (window as unknown as Win).__mixbenchCourse.selectLesson('l2-hpf'));
  await expect(page.getByTestId('course-lesson-title')).toHaveText('4. HPF on vocals');
  await expect(page.getByTestId('course-missing')).toContainText('Load a song first.');
  await expect(page.getByTestId('course-test-signals')).toBeHidden();
  await page.getByTestId('course-songs').click();
  await expect(page.getByTestId('songs-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await loadBand(page);
  await expect(page.getByTestId('course-missing')).toBeHidden();
  await expect(page.getByTestId('course-task')).toHaveText('Select VOX 1, open the HPF tab, press In and set the cutoff between 80 and 150 Hz.');
  await expect(page.getByTestId('course-state')).toHaveText('Not yet');

  await page.evaluate(() =>
    (window as unknown as Win).__foh.store.update((d) => {
      d.mix.channels[15]!.hpf.on = true;
      d.mix.channels[15]!.hpf.freq = 200;
    }),
  );
  await page.waitForTimeout(150);
  await expect(page.getByTestId('course-state')).toHaveText('Not yet');
  await page.evaluate(() => (window as unknown as Win).__foh.store.update((d) => (d.mix.channels[15]!.hpf.freq = 120)));
  await expect(page.getByTestId('course-state')).toHaveText('Done');
  await expect(page.getByTestId('course-level-2')).toHaveAttribute('aria-selected', 'true');
  // The Learn card link opens the HPF card.
  await page.getByTestId('course-card-hpf').click();
  await expect(page.locator('.learn-card, [data-testid=learn-card]').first()).toBeVisible();
});

test('progress persists across a reload and can be reset', async ({ page }) => {
  await seedDone(page, ['l1-find-your-way', 'l1-faders-mute'], 'l1-pafl');
  await open(page);
  await page.getByTestId('learn-open').click();
  await expect(page.getByTestId('course-lesson-title')).toHaveText('3. Listen to one channel');
  await expect(page.getByTestId('course-step-l1-find-your-way')).toHaveClass(/is-done/);
  await expect(page.getByTestId('course-step-l1-faders-mute')).toHaveClass(/is-done/);
  await expect(page.getByTestId('course-step-l1-pafl')).not.toHaveClass(/is-done/);
  await expect(page.getByTestId('course-level-name')).toHaveText('Newcomer 2/4');

  // Fresh page: the autosaved mix and the kept song would otherwise come back.
  await page.evaluate(() => {
    (window as unknown as { __foh: { autosave: { stop(): void } } }).__foh.autosave.stop();
    localStorage.removeItem('mixbench.mix.v1');
    return caches.delete('mixbench-last-song-v1');
  });
  await page.reload();
  await page.locator('.welcome-close').click();
  await page.getByTestId('learn-open').click();
  await expect(page.getByTestId('course-lesson-title')).toHaveText('3. Listen to one channel');
  await expect(page.getByTestId('course-level-name')).toHaveText('Newcomer 2/4');

  await page.getByTestId('course-reset-progress').click();
  await page.getByTestId('toast').filter({ hasText: 'Reset course progress?' }).getByRole('button', { name: 'Reset' }).click();
  await expect(page.getByTestId('course-level-name')).toHaveText('Newcomer 0/4');
  await expect(page.getByTestId('course-lesson-title')).toHaveText('1. Find your way around');
  expect(await stored(page)).toBeNull();
});

test('Export progress downloads a JSON file with levels, lessons and dates', async ({ page }) => {
  await seedDone(page, ['l1-find-your-way']);
  await open(page);
  await page.getByTestId('learn-open').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('course-export').click()]);
  expect(download.suggestedFilename()).toMatch(/^mixbench-course-\d{4}-\d{2}-\d{2}\.json$/);
  const path = await download.path();
  const doc = JSON.parse(readFileSync(path!, 'utf8'));
  expect(doc.app).toBe('Mixbench course');
  expect(doc.levels[0]).toMatchObject({ level: 1, done: 1, total: 4, complete: false });
  expect(doc.lessons.find((l: { id: string }) => l.id === 'l1-find-your-way')).toMatchObject({ done: true, doneAt: '2026-11-29T10:00:00.000Z' });
  await expect(page.getByTestId('toast').filter({ hasText: 'Exported mixbench-course' })).toBeVisible();
});

test('lesson 4 heats one channel, restores it on leaving, and finishing level 1 unlocks level 2', async ({ page }) => {
  await seedDone(page, ['l1-find-your-way', 'l1-faders-mute', 'l1-pafl'], 'l1-meters');
  await open(page);
  await loadBand(page);
  const gains = async (): Promise<number[]> => (await state(page)).mix.channels.filter((c) => c.source === 'stem').map((c) => c.preamp.gainDb);
  expect(await gains()).toEqual([0, 0, 0]);
  await page.getByTestId('learn-open').click();
  await expect(page.getByTestId('course-lesson-title')).toHaveText('4. Read the meters');
  const hotGains = await gains();
  expect(hotGains.filter((g) => g === 36)).toHaveLength(1);
  const hot = (await state(page)).mix.channels.findIndex((c) => c.preamp.gainDb === 36);

  // Not playing: no pass even with the right Sel.
  await page.evaluate((ch) => (window as unknown as Win).__foh.store.update((d) => (d.ui.selected = ch)), hot);
  await page.waitForTimeout(150);
  await expect(page.getByTestId('course-state')).toHaveText('Not yet');
  await page.evaluate((ch) => (window as unknown as Win).__foh.store.update((d) => (d.ui.selected = ch === 0 ? 5 : 0)), hot);
  await page.keyboard.press(' ');
  await expect.poll(async () => (await state(page)).transport.playing).toBe(true);
  // The hot channel really hits Pk on the input meter.
  await expect
    .poll(() => page.evaluate((ch) => (window as unknown as { __foh: { engine: { meters: { channels: { inHoldDb: number }[] } } } }).__foh.engine.meters.channels[ch]!.inHoldDb, hot), { timeout: 5000 })
    .toBeGreaterThan(-3);
  await page.locator(`.strip[data-channel="${hot}"] .strip-sel`).click();
  await expect(page.getByTestId('course-state')).toHaveText('Done');
  await expect(page.getByTestId('toast').filter({ hasText: 'Level 1 complete' })).toBeVisible();
  await expect(page.getByTestId('course-level-2')).not.toHaveClass(/is-ahead/);

  // Leaving the lesson puts the gain back.
  await page.getByTestId('course-next').click();
  await expect(page.getByTestId('course-lesson-title')).toHaveText('1. Get a practice song');
  expect(await gains()).toEqual([0, 0, 0]);
});

for (const width of [1100, 1366, 1920]) {
  test(`the top bar with the Learn key fits at ${width}`, async ({ page }) => {
    await open(page, { width, height: 768 });
    await page.locator('.strip[data-strip="0"] .strip-pafl').click();
    await expect(page.getByTestId('pafl-chip')).toBeVisible();
    await page.getByTestId('learn-open').click();
    await expect(page.getByTestId('course')).toBeVisible();
    const m = await page.evaluate(() => ({
      docScroll: document.documentElement.scrollWidth,
      inner: window.innerWidth,
      bar: Math.round(document.querySelector('.topbar')!.getBoundingClientRect().right),
      region: Math.round(document.querySelector('.region-topbar')!.getBoundingClientRect().right),
      learn: document.querySelector<HTMLElement>('[data-testid=learn-open]')!.getBoundingClientRect(),
      songs: document.querySelector<HTMLElement>('[data-testid=songs-open]')!.getBoundingClientRect(),
    }));
    expect(m.docScroll).toBeLessThanOrEqual(m.inner);
    expect(m.bar).toBeLessThanOrEqual(m.region);
    expect(m.learn.left).toBeGreaterThanOrEqual(m.songs.right);
    expect(Math.abs(m.learn.height - m.songs.height)).toBeLessThanOrEqual(1);
  });
}
