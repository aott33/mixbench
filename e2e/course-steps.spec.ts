// Timed lesson steps in the app: a tiny 2-step test lesson (test hook only, not in LESSONS) proves the runner
// fires an event at a song position, shows its cue at once, blocks undo and scenes, takes a missed event back
// and fires it again on the next pass, keeps the fix, moves to the next step and completes.
import { expect, test, type Page } from '@playwright/test';

const SR = 48000;
function sineWav(freq: number, seconds: number, amp: number): Buffer {
  const n = Math.floor(seconds * SR);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / SR) * amp * 32767), 44 + i * 2);
  return buf;
}

type Ch = { name: string; source: string; mute: boolean };
type St = { ui: { selected: number }; mix: { channels: Ch[] }; transport: { playing: boolean } };
type Step = { n: number; of: number; label: string; secondsLeft: number | null; phase: string };
type Res = { done: boolean; hint?: string; cue?: string; step?: Step };
type Win = {
  __foh: { store: { get(): St; update(fn: (d: St) => void): void; canUndo: boolean }; scenes: { storeNew(): unknown } };
  __mixbenchCourse: { startTestLesson(l: unknown): void; lastResult(): Res | null };
};

const VOX1 = 15;
const state = (page: Page) => page.evaluate(() => (window as unknown as Win).__foh.store.get());
const result = (page: Page) => page.evaluate(() => (window as unknown as Win).__mixbenchCourse.lastResult());

test('a 2-step timed test lesson: event, cue, miss and repeat, keep the fix, next step, done', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.locator('.welcome-close').click();
  await page.getByTestId('load-files').setInputFiles([
    { name: '01_Kick.wav', mimeType: 'audio/wav', buffer: sineWav(60, 4, 0.5) },
    { name: '16_LeadVox.wav', mimeType: 'audio/wav', buffer: sineWav(440, 4, 0.3) },
  ]);
  await expect.poll(async () => (await state(page)).mix.channels.filter((c) => c.source === 'stem').length).toBe(2);
  await page.getByTestId('learn-open').click();

  await page.evaluate((vox) => {
    type S = { mix: { channels: { mute: boolean }[] }; ui: { selected: number } };
    (window as unknown as Win).__mixbenchCourse.startTestLesson({
      id: 'test-timed',
      level: 1,
      title: 'Timed test',
      intro: 'Test only.',
      task: 'Whole lesson.',
      needsSong: false,
      learnCards: [],
      runthrough: true,
      target: () => vox,
      steps: [
        {
          id: 'drop',
          label: 'Vocal drops',
          task: 'Unmute {ch} when it drops out.',
          at: 0.5,
          limitS: 1.5,
          waitHint: 'Keep playing. Watch the mute keys.',
          enter: () => ({ mix: (m: S['mix']) => (m.channels[vox]!.mute = true), cue: 'VOX 1 dropped out.', data: { ch: vox } }),
          check: (st: S) => (st.mix.channels[vox]!.mute ? { done: false, hint: 'A vocal has gone quiet. Find it.' } : { done: true }),
        },
        {
          id: 'sel',
          label: 'Select',
          task: 'Press Sel on {ch}.',
          check: (st: S) => (st.ui.selected === vox ? { done: true } : { done: false, hint: 'Press Sel.' }),
        },
      ],
    });
  }, VOX1);

  await expect(page.getByTestId('course-lesson-title')).toContainText('Timed test');
  await expect(page.getByTestId('course-task')).toHaveText('Unmute VOX 1 when it drops out.');
  await expect.poll(async () => (await result(page))?.step).toEqual({ n: 1, of: 2, label: 'Vocal drops', secondsLeft: null, phase: 'armed' });
  // The wait line shows at once (a cue), without the hint delay.
  await expect(page.getByTestId('course-hint')).toHaveText('Keep playing. Watch the mute keys.');

  // Play: at half the song the event fires.
  await page.keyboard.press('Space');
  await expect.poll(async () => (await state(page)).transport.playing).toBe(true);
  await expect.poll(async () => (await result(page))?.step?.phase, { timeout: 10_000 }).toBe('live');
  expect((await state(page)).mix.channels[VOX1]!.mute).toBe(true);
  await expect(page.getByTestId('course-hint')).toHaveText('VOX 1 dropped out.');
  // Undo cannot step back past the event; scenes are blocked with the run-through toast.
  expect(await page.evaluate(() => (window as unknown as Win).__foh.store.canUndo)).toBe(false);
  expect(await page.evaluate(() => (window as unknown as Win).__foh.scenes.storeNew())).toBeNull();
  await expect(page.getByTestId('toast').filter({ hasText: 'Finish this part of the run first.' })).toBeVisible();

  // Too slow: the event is taken back and comes again on the next pass.
  await expect.poll(async () => (await result(page))?.cue, { timeout: 10_000 }).toMatch(/Too slow that time/);
  expect((await state(page)).mix.channels[VOX1]!.mute).toBe(false);
  expect((await result(page))?.step?.phase).toBe('armed');
  await expect.poll(async () => (await result(page))?.step?.phase, { timeout: 10_000 }).toBe('live');
  expect((await state(page)).mix.channels[VOX1]!.mute).toBe(true);
  const left = (await result(page))?.step?.secondsLeft ?? 0;
  expect(left).toBeGreaterThan(0);
  expect(left).toBeLessThanOrEqual(1.5);

  // Fix it in time: the fix stays, the next step's task shows.
  await page.evaluate((v) => (window as unknown as Win).__foh.store.update((d) => (d.mix.channels[v]!.mute = false)), VOX1);
  await expect.poll(async () => (await result(page))?.step?.n).toBe(2);
  await expect(page.getByTestId('course-task')).toHaveText('Press Sel on VOX 1.');
  expect((await state(page)).mix.channels[VOX1]!.mute).toBe(false);
  expect(await page.evaluate(() => (window as unknown as Win).__foh.scenes.storeNew())).not.toBeNull(); // nothing held now

  await page.evaluate((v) => (window as unknown as Win).__foh.store.update((d) => (d.ui.selected = v)), VOX1);
  await expect.poll(async () => (await result(page))?.done).toBe(true);
  await expect(page.getByTestId('course-state')).toHaveText('Done');
  expect((await result(page))?.step).toEqual({ n: 2, of: 2, label: 'Select', secondsLeft: null, phase: 'complete' });
});

test('a timed lesson runs on with the Learn panel closed: the cue toasts, a pass toasts and saves', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.locator('.welcome-close').click();
  await page.getByTestId('load-files').setInputFiles([
    { name: '01_Kick.wav', mimeType: 'audio/wav', buffer: sineWav(60, 4, 0.5) },
    { name: '16_LeadVox.wav', mimeType: 'audio/wav', buffer: sineWav(440, 4, 0.3) },
  ]);
  await expect.poll(async () => (await state(page)).mix.channels.filter((c) => c.source === 'stem').length).toBe(2);
  await page.getByTestId('learn-open').click();
  await page.evaluate((vox) => {
    type S = { mix: { channels: { mute: boolean }[] } };
    (window as unknown as Win).__mixbenchCourse.startTestLesson({
      id: 'test-closed',
      level: 1,
      title: 'Closed test',
      intro: 'Test only.',
      task: 'Whole lesson.',
      needsSong: false,
      learnCards: [],
      target: () => vox,
      steps: [
        {
          id: 'drop',
          label: 'Vocal drops',
          task: 'Unmute {ch}.',
          at: 0.5,
          limitS: 30,
          enter: () => ({ mix: (m: S['mix']) => (m.channels[vox]!.mute = true), cue: 'VOX 1 dropped out.' }),
          check: (st: S) => (st.mix.channels[vox]!.mute ? { done: false } : { done: true }),
        },
      ],
    });
  }, VOX1);
  await expect(page.getByTestId('course-lesson-title')).toContainText('Closed test');

  // Esc folds the panel: no chip (the slim tab is the cue). Closed: the chip, and the run carries on.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('course-tab')).toBeVisible();
  await expect(page.getByTestId('run-chip')).toBeHidden();
  await page.getByTestId('course-tab').click();
  await page.getByTestId('course-close').click();
  const chip = page.getByTestId('run-chip');
  await expect(chip).toHaveText('Lesson: Closed test');
  await page.keyboard.press('Space');
  await expect.poll(async () => (await result(page))?.step?.phase, { timeout: 10_000 }).toBe('live');
  await expect(page.getByTestId('toast').filter({ hasText: 'VOX 1 dropped out.' })).toBeVisible();
  await expect(chip.locator('.tb-run-detail')).toHaveText(/^\d+ s$/);

  await page.evaluate((v) => (window as unknown as Win).__foh.store.update((d) => (d.mix.channels[v]!.mute = false)), VOX1);
  await expect(page.getByTestId('toast').filter({ hasText: 'Lesson done: Closed test.' })).toBeVisible();
  await expect(chip).toContainText('Done');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mixbench.course.v1') ?? '{}').done?.['test-closed'] ?? null)).not.toBeNull();
  await expect(chip).toBeHidden({ timeout: 6_000 });
  await expect(page.getByTestId('learn-open')).toHaveAttribute('aria-pressed', 'false'); // nothing held now
  await page.getByTestId('learn-open').click();
  await expect(page.getByTestId('course-state')).toHaveText('Done');
});
