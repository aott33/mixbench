// Strip numbers sit on the strips (so they scroll and line up with them) and the
// overview bar above only shows while the strips overflow sideways.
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

type Foh = {
  store: {
    get(): { mix: { channels: { source: string }[] } };
    update(fn: (d: { ui: { viewMode: string; layer: number; selected: number } }) => void): void;
  };
};

async function openWith24(page: Page, size: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(size);
  await page.goto('/');
  await page.locator('.welcome-close').click();
  const files = Array.from({ length: 24 }, (_, i) => ({
    name: `${String(i + 1).padStart(2, '0')}_Track${i + 1}.wav`,
    mimeType: 'audio/wav',
    buffer: sineWav(100 + i * 20, 0.3, 0.5),
  }));
  await page.getByTestId('load-files').setInputFiles(files);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get().mix.channels.filter((c) => c.source === 'stem').length))
    .toBe(24);
}

const setMode = (page: Page, mode: string): Promise<void> =>
  page.evaluate((m) => (window as unknown as { __foh: Foh }).__foh.store.update((d) => (d.ui.viewMode = m)), mode);

/** Every strip in view: its number cell's text, and whether the cell sits inside the strip horizontally. */
function visibleNumbers(): { fits: boolean; barShown: boolean; strips: { channel: number; text: string; inside: boolean; shown: boolean }[] } {
  const s = document.querySelector<HTMLElement>('.strips')!;
  const sr = s.getBoundingClientRect();
  const strips: { channel: number; text: string; inside: boolean; shown: boolean }[] = [];
  for (const el of s.querySelectorAll<HTMLElement>('.strip')) {
    const r = el.getBoundingClientRect();
    if (r.left < sr.left - 1 || r.right > sr.right + 1) continue;
    const num = el.querySelector<HTMLElement>('.strip-num')!;
    const nr = num.getBoundingClientRect();
    const cx = (nr.left + nr.right) / 2;
    // The cell spills half the 4 px strip gap on each side so a group's tops meet.
    strips.push({
      channel: Number(el.dataset['channel']),
      text: (num.textContent ?? '').trim(),
      inside: nr.width > 0 && cx > r.left && cx < r.right && nr.left >= r.left - 3 && nr.right <= r.right + 3,
      shown: num.checkVisibility(),
    });
  }
  return {
    fits: s.scrollWidth <= s.clientWidth + 1,
    barShown: document.querySelector<HTMLElement>('.minimap')!.checkVisibility(),
    strips,
  };
}

for (const size of [{ width: 1366, height: 768 }, { width: 2000, height: 1000 }]) {
  test(`process view at ${size.width}x${size.height}: each visible strip carries its own number`, async ({ page }) => {
    await openWith24(page, size);
    await setMode(page, 'process');
    await page.waitForTimeout(100);
    const check = async (where: string): Promise<void> => {
      const r = await page.evaluate(visibleNumbers);
      expect(r.strips.length, `${where}: strips in view`).toBeGreaterThan(8);
      for (const s of r.strips) {
        expect(s.shown, `${where}: number of strip ${s.channel + 1} shown`).toBe(true);
        expect(s.inside, `${where}: number of strip ${s.channel + 1} inside its strip`).toBe(true);
        expect(s.text, `${where}: strip ${s.channel + 1}`).toBe(String(s.channel + 1));
      }
      expect(r.barShown, `${where}: overview bar shown only when the strips overflow`).toBe(!r.fits);
    };
    await check('start');
    // Scrolled to the end, the numbers moved with the strips.
    await page.evaluate(() => {
      const s = document.querySelector<HTMLElement>('.strips')!;
      s.scrollLeft = s.scrollWidth;
    });
    await page.waitForTimeout(100);
    await check('end');
    await expect(page.locator('.strip[data-strip="23"] .strip-num')).toHaveText('24');
  });
}

test('overview bar: hidden when all 24 strips fit (1920 balanced), shown when they overflow (1366), unassigned slots keep their number', async ({ page }) => {
  await openWith24(page, { width: 1920, height: 1080 });
  expect((await page.evaluate(visibleNumbers)).fits).toBe(true);
  await expect(page.locator('.minimap')).toBeHidden();
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect.poll(async () => (await page.evaluate(visibleNumbers)).fits).toBe(false);
  await expect(page.locator('.minimap')).toBeVisible();
  const bar = await page.locator('.minimap').evaluate((el) => el.getBoundingClientRect().height);
  expect(bar).toBeLessThanOrEqual(8);
  // Layer F has no channels: the slot number stays, dimmed.
  await page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.update((d) => (d.ui.layer = 5)));
  await expect(page.locator('.strip[data-strip="5"]')).toHaveClass(/is-unassigned/);
  await expect(page.locator('.strip[data-strip="5"] .strip-num')).toHaveText('6');
  const dim = await page.locator('.strip[data-strip="5"] .strip-num').evaluate((el) => getComputedStyle(el).color);
  await page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.update((d) => (d.ui.layer = 0)));
  await expect(page.locator('.strip[data-strip="5"] .strip-num')).toHaveText('6');
  const lit = await page.locator('.strip[data-strip="5"] .strip-num').evaluate((el) => getComputedStyle(el).color);
  expect(dim).not.toBe(lit);
});
