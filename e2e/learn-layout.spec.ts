// Learn panel layout: Course / Practice tabs in the header, and a lesson or scenario with its hints fits the
// panel with no scrolling at laptop and desktop sizes.
import { expect, test, type Page } from '@playwright/test';
import { zipSync } from 'fflate';

const SR = 48000;

function wav(fn: (t: number) => number, seconds: number): Uint8Array {
  const n = Math.floor(seconds * SR);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, fn(i / SR))) * 32767), 44 + i * 2);
  return new Uint8Array(buf);
}

/** Generated band: kick, snare, bass and a vocal in loud and soft phrases (nothing real is loaded). */
function song(): Buffer {
  const vocal = (t: number): number => (t % 2 > 1.6 ? 0 : (Math.floor(t / 2) % 2 ? 0.36 : 0.9) * Math.sin(2 * Math.PI * 300 * t));
  const kick = (t: number): number => 0.5 * Math.sin(2 * Math.PI * 60 * (t % 0.5)) * Math.exp(-(t % 0.5) * 12);
  const bass = (t: number): number => 0.2 * Math.sin(2 * Math.PI * 82 * t);
  const snare = (t: number): number => {
    const p = (t + 0.5) % 1;
    return 0.4 * Math.sin(2 * Math.PI * 190 * p + 40 * Math.sin(9000 * p)) * Math.exp(-p * 20);
  };
  return Buffer.from(
    zipSync({ 'Song/01_Kick.wav': wav(kick, 8), 'Song/02_Snare.wav': wav(snare, 8), 'Song/06_Bass.wav': wav(bass, 8), 'Song/LeadVox.wav': wav(vocal, 8) }),
  );
}

type Win = {
  __foh: { store: { get(): { mix: { channels: { source: string }[] }; scenario: { id: string } | null } } };
  __mixbenchCourse: { selectLesson(id: string): void; lastHint(): string };
};

async function openWithSong(page: Page, size: { width: number; height: number }): Promise<void> {
  // A fake clock so the 20 s "no progress" hints can be brought on without waiting.
  await page.clock.install();
  await page.setViewportSize(size);
  await page.goto('/');
  await page.locator('.welcome-close').click();
  await page.getByTestId('load-files').setInputFiles([{ name: 'Song.zip', mimeType: 'application/zip', buffer: song() }]);
  await expect.poll(() => page.evaluate(() => (window as unknown as Win).__foh.store.get().mix.channels.filter((c) => c.source === 'stem').length)).toBe(4);
  await page.getByTestId('learn-open').click();
}

/** The shown panel body (course or practice) has nothing to scroll. */
async function bodyFits(page: Page, what: string): Promise<void> {
  const m = await page.evaluate(() => {
    const b = [...document.querySelectorAll<HTMLElement>('[data-testid="course"] .course-body')].find((e) => e.offsetParent !== null)!;
    return { sh: b.scrollHeight, ch: b.clientHeight };
  });
  expect(m.sh, `${what}: scrollHeight ${m.sh} vs clientHeight ${m.ch}`).toBeLessThanOrEqual(m.ch + 1);
}

test('Course and Practice are tabs in the panel header', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.locator('.welcome-close').click();
  await page.getByTestId('learn-open').click();
  const head = page.locator('[data-testid="course"] .phead');
  const course = head.getByTestId('course-tab-course');
  const practice = head.getByTestId('course-tab-practice');
  await expect(head.getByRole('tablist', { name: 'Learn mode' })).toBeVisible();
  await expect(course).toHaveAttribute('aria-selected', 'true');
  await expect(practice).toHaveAttribute('aria-selected', 'false');
  // Title, tabs, collapse and close share one row.
  const h = (await head.boundingBox())!;
  for (const id of ['course-tab-course', 'course-tab-practice', 'course-collapse', 'course-close']) {
    const b = (await page.getByTestId(id).boundingBox())!;
    expect(b.y, id).toBeGreaterThanOrEqual(h.y);
    expect(b.y + b.height, id).toBeLessThanOrEqual(h.y + h.height);
  }
  // The level keys sit right under the header.
  const level = (await page.getByTestId('course-level-1').boundingBox())!;
  expect(level.y - (h.y + h.height)).toBeLessThanOrEqual(10);

  await practice.click();
  await expect(practice).toHaveClass(/is-shown/);
  await expect(practice).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('practice')).toBeVisible();
  await expect(page.getByTestId('course-lesson-title')).toBeHidden();
  await course.click();
  await expect(course).toHaveClass(/is-shown/);
  await expect(page.getByTestId('practice')).toBeHidden();
  await expect(page.getByTestId('course-lesson-title')).toBeVisible();

  // Collapse keeps working from the header; the tab brings the panel back on the same tab.
  await page.getByTestId('course-collapse').click();
  await expect(head).toBeHidden();
  await page.getByTestId('course-tab').click();
  await expect(course).toHaveClass(/is-shown/);
});

const L3 = ['l3-boomy-room', 'l3-bright-vocal', 'l3-edgy-notes', 'l3-vocal-lost', 'l3-quiet-intro'];
const L4 = ['l4-clear-vocal', 'l4-snare-gate', 'l4-ringing-room', 'l4-problem-song'];
const SCENARIOS = ['hot-inputs', 'boomy-room', 'vocal-lost', 'thin-vocal', 'edgy-notes', 'quiet-intro', 'bright-vocal'];
const SCENARIOS_L4 = ['muddy-vocal', 'snare-spill', 'ringing-room', 'problem-song'];

for (const size of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
  test(`${size.width}x${size.height}: Level 3 and 4 lessons with their hint fit with no scroll`, async ({ page }) => {
    await openWithSong(page, size);
    // Strips stay clear of the panel.
    const panel = (await page.getByTestId('course').boundingBox())!;
    const strips = (await page.getByTestId('strips').boundingBox())!;
    expect(strips.y).toBeGreaterThanOrEqual(panel.y + panel.height - 1);
    for (const id of [...L3, ...L4]) {
      await page.evaluate((l) => (window as unknown as Win).__mixbenchCourse.selectLesson(l), id);
      await expect(page.getByTestId('course-task')).not.toContainText('{ch}');
      // Twice: the first jump can land while the hint still reads Preparing, which restarts its wait.
      await page.clock.fastForward(25_000);
      await page.waitForTimeout(300);
      await page.clock.fastForward(25_000);
      const hint = await page.evaluate(() => (window as unknown as Win).__mixbenchCourse.lastHint());
      expect(hint, id).not.toBe('');
      await expect(page.getByTestId('course-hint'), id).toHaveText(hint);
      await bodyFits(page, id);
    }
    // Quick fixes: the step line and its wait line show at once.
    await page.evaluate(() => (window as unknown as Win).__mixbenchCourse.selectLesson('l4-quick-fixes'));
    await expect(page.getByTestId('course-stepinfo')).toHaveText('Step 1 of 3: Channel over Pk');
    await expect(page.getByTestId('course-hint')).not.toHaveText('');
    await bodyFits(page, 'l4-quick-fixes');
  });

  test(`${size.width}x${size.height}: a running scenario with all three hints fits with no scroll`, async ({ page }) => {
    await openWithSong(page, size);
    await page.getByTestId('course-tab-practice').click();
    // Quick fixes runs as timed course steps only.
    await expect(page.getByTestId('practice-item-quick-fixes')).toHaveCount(0);
    for (const id of [...SCENARIOS, ...SCENARIOS_L4]) {
      await page.getByTestId(`practice-item-${id}`).click();
      await page.getByTestId('practice-start').click();
      await expect.poll(() => page.evaluate(() => (window as unknown as Win).__foh.store.get().scenario?.id)).toBe(id);
      for (let i = 0; i < 3; i++) await page.getByTestId('practice-hint').click();
      await expect(page.getByTestId('practice-hints').locator('li')).toHaveCount(3);
      await expect(page.getByTestId('practice-hint')).toBeDisabled();
      await page.clock.fastForward(25_000);
      await page.waitForTimeout(300);
      await page.clock.fastForward(25_000);
      await expect(page.getByTestId('practice-status-hint'), id).not.toHaveText('');
      await bodyFits(page, id);
      await expect(page.getByTestId('practice-stop')).toBeVisible();
    }
  });
}
