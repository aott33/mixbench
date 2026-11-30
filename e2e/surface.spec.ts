// Surface with 48 inputs: 24 strips per layer scroll sideways when they don't
// fit, the overview bar and the selection bring strips into view, layer keys A-F,
// and the page itself never scrolls.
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
    get(): { ui: { selected: number; layer: number; viewMode: string }; mix: { channels: { source: string; name: string }[]; layers: (number | null)[][] } };
    update(fn: (d: { ui: { selected: number; layer: number; viewMode: string } }) => void): void;
  };
};

const state = (page: Page) => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get());

/** Load 24 generated stems. */
async function openWith24(page: Page, size = { width: 1366, height: 768 }): Promise<void> {
  await page.setViewportSize(size);
  await page.goto('/');
  const files = Array.from({ length: 24 }, (_, i) => ({
    name: `${String(i + 1).padStart(2, '0')}_Track${i + 1}.wav`,
    mimeType: 'audio/wav',
    buffer: sineWav(100 + i * 20, 0.3, 0.5),
  }));
  await page.locator('.welcome-close').click();
  await page.getByTestId('load-files').setInputFiles(files);
  await expect
    .poll(async () => (await state(page)).mix.channels.filter((c) => c.source === 'stem').length)
    .toBe(24);
}

function stripsMetrics() {
  const s = document.querySelector<HTMLElement>('.strips')!;
  const sr = s.getBoundingClientRect();
  const strip = (i: number) => s.querySelector<HTMLElement>(`.strip[data-strip="${i}"]`)!.getBoundingClientRect();
  const inView = (i: number): boolean => {
    const r = strip(i);
    return r.left >= sr.left - 1 && r.right <= sr.right + 1;
  };
  return {
    scrollW: s.scrollWidth,
    clientW: s.clientWidth,
    scrollLeft: s.scrollLeft,
    fits: s.scrollWidth <= s.clientWidth + 1,
    first: inView(0),
    last: inView(23),
    stripW: Math.round(strip(0).width),
    pageScrollH: document.documentElement.scrollHeight,
    innerH: window.innerHeight,
    pageScrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
  };
}

test('1366x768: 24 strips scroll sideways; overview bar brings strip 24 into view; page never scrolls', async ({ page }) => {
  await openWith24(page);
  await expect(page.locator('.strip')).toHaveCount(24);
  const m0 = await page.evaluate(stripsMetrics);
  expect(m0.fits).toBe(false);
  expect(m0.first).toBe(true);
  expect(m0.last).toBe(false);
  expect(m0.stripW).toBeGreaterThanOrEqual(64);
  expect(m0.pageScrollH).toBeLessThanOrEqual(m0.innerH);
  expect(m0.pageScrollW).toBeLessThanOrEqual(m0.innerW);
  // Strip 24 is rendered with channel 24's name even while out of view.
  await expect(page.locator('.strip[data-strip="23"] .strip-num')).toHaveText('24');

  // Overview bar: 24 unnumbered segments (the numbers are on the strips); click the last one.
  await expect(page.locator('.minimap')).toBeVisible();
  await expect(page.locator('.minimap')).toHaveAttribute('aria-label', 'Strip overview: click or drag to scroll');
  await expect(page.locator('.mm-cell')).toHaveCount(24);
  await expect(page.locator('.mm-cell').nth(23)).toHaveText('');
  await expect(page.locator('.minimap-window')).toBeVisible();
  await page.locator('.mm-cell').nth(23).click();
  await expect.poll(async () => (await page.evaluate(stripsMetrics)).last, { timeout: 3000 }).toBe(true);
  const m1 = await page.evaluate(stripsMetrics);
  expect(m1.first).toBe(false);
  expect(m1.pageScrollH).toBeLessThanOrEqual(m1.innerH);

  // Dragging the overview window back to the left scrolls to strip 1 (the drop is not a click).
  const win = page.locator('.minimap-window');
  const box = (await win.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 600, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await page.evaluate(stripsMetrics)).scrollLeft).toBe(0);

  // Wheel over a strip head (not a fader) scrolls the row; plain wheel on a
  // fader still moves the fader.
  await page.locator('.strip[data-strip="2"] .strip-head').hover();
  await page.mouse.wheel(0, 300);
  await expect.poll(async () => (await page.evaluate(stripsMetrics)).scrollLeft).toBeGreaterThan(100);
  const f0 = (await state(page)).mix.channels[2]!;
  await page.locator('.strip[data-strip="2"] .fader').hover();
  const before = await page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get().mix.channels[2] as unknown as { fader: number });
  await page.mouse.wheel(0, -100);
  await expect
    .poll(() => page.evaluate(() => ((window as unknown as { __foh: Foh }).__foh.store.get().mix.channels[2] as unknown as { fader: number }).fader))
    .toBeGreaterThan(before.fader);
  expect(f0.source).toBe('stem');
});

test('selecting a channel scrolls its strip into view; off-layer selection does not switch layers', async ({ page }) => {
  await openWith24(page);
  await page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.update((d) => (d.ui.selected = 22)));
  await expect.poll(async () => (await page.evaluate(stripsMetrics)).scrollLeft, { timeout: 3000 }).toBeGreaterThan(200);
  await expect(page.locator('.strip[data-strip="22"]')).toHaveClass(/is-selected/);
  await expect(page.locator('.mm-cell').nth(22)).toHaveClass(/is-selected/);
  // , and . step the selection along the layer and the strip follows.
  await page.keyboard.press('.');
  expect((await state(page)).ui.selected).toBe(23);
  await expect.poll(async () => (await page.evaluate(stripsMetrics)).last, { timeout: 3000 }).toBe(true);
  await page.keyboard.press('.');
  expect((await state(page)).ui.selected).toBe(23); // no wrap
  for (let i = 0; i < 23; i++) await page.keyboard.press(',');
  expect((await state(page)).ui.selected).toBe(0);
  await expect.poll(async () => (await page.evaluate(stripsMetrics)).first, { timeout: 3000 }).toBe(true);

  // Select channel 30 (on layer B) while showing layer A: the layer stays put.
  await page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.update((d) => (d.ui.selected = 29)));
  expect((await state(page)).ui.layer).toBe(0);
  await expect(page.locator('.strip.is-selected')).toHaveCount(0);
  await page.keyboard.press(']');
  expect((await state(page)).ui.layer).toBe(1);
  await expect(page.locator('.strip[data-strip="5"]')).toHaveClass(/is-selected/);
  await expect(page.locator('.strip[data-strip="5"] .strip-num')).toHaveText('30');
});

test('layer keys A-F: B shows 25-48 as dimmed empty channels, C-F are unassigned slots', async ({ page }) => {
  await openWith24(page);
  const keys = page.locator('.layer-key');
  await expect(keys).toHaveCount(6);
  await expect(keys.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await keys.nth(1).click();
  expect((await state(page)).ui.layer).toBe(1);
  await expect(page.locator('.strip[data-strip="0"] .strip-num')).toHaveText('25');
  await expect(page.locator('.strip[data-strip="0"]')).toHaveClass(/is-empty/);
  await expect(page.locator('.strip-tag')).toHaveCount(0);
  await expect(page.locator('.strip.is-unassigned')).toHaveCount(0);
  // A channel without a source is still usable: Sel works.
  await page.locator('.strip[data-strip="3"] .strip-sel').click();
  expect((await state(page)).ui.selected).toBe(27);

  await keys.nth(5).click();
  expect((await state(page)).ui.layer).toBe(5);
  await expect(keys.nth(5)).toContainText('F');
  await expect(page.locator('.strip.is-unassigned')).toHaveCount(24);
  await expect(page.locator('.strip[data-strip="0"] .strip-placeholder')).toHaveText('Unassigned');
  await expect(page.locator('.strip[data-strip="0"] .strip-sel')).toBeDisabled();
  await page.keyboard.press(']'); // clamps at F
  expect((await state(page)).ui.layer).toBe(5);
  for (let i = 0; i < 7; i++) await page.keyboard.press('[');
  expect((await state(page)).ui.layer).toBe(0);
  // 1-8 pick the first eight strips of the current layer.
  await page.keyboard.press('8');
  expect((await state(page)).ui.selected).toBe(7);
  await page.keyboard.press(']');
  await page.keyboard.press('3');
  expect((await state(page)).ui.selected).toBe(26);
});

test('1920x1080: all 24 strips fit without scrolling in balanced and mix view', async ({ page }) => {
  await openWith24(page, { width: 1920, height: 1080 });
  for (const mode of ['balanced', 'mix', 'process']) {
    await page.evaluate((m) => (window as unknown as { __foh: Foh }).__foh.store.update((d) => (d.ui.viewMode = m)), mode);
    await page.waitForTimeout(100);
    const m = await page.evaluate(stripsMetrics);
    expect(m.fits, `${mode} fits`).toBe(true);
    expect(m.last, `${mode} strip 24 in view`).toBe(true);
    expect(m.stripW, `${mode} strip width`).toBeGreaterThanOrEqual(64);
    expect(m.pageScrollH).toBeLessThanOrEqual(m.innerH);
    expect(m.pageScrollW).toBeLessThanOrEqual(m.innerW);
    await expect(page.locator('.minimap')).toHaveClass(/is-full/);
    await expect(page.locator('.minimap'), `${mode} overview bar hidden`).toBeHidden();
  }
});

test('meters are only drawn for visible strips', async ({ page }) => {
  await openWith24(page);
  await page.keyboard.press(' ');
  await page.waitForTimeout(800);
  // Strip 24 is out of view: its canvas stays blank while strip 1's meter has lit pixels.
  const lit = (slot: number) =>
    page.evaluate((i) => {
      const c = document.querySelector<HTMLCanvasElement>(`.strip[data-strip="${i}"] .strip-meter-in canvas`)!;
      const g = c.getContext('2d')!;
      const d = g.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let k = 0; k < d.length; k += 4) if (d[k + 1]! > 120 && d[k + 3]! > 200) n++;
      return n;
    }, slot);
  await expect.poll(() => lit(0), { timeout: 5000 }).toBeGreaterThan(20);
  expect(await lit(23)).toBe(0);
  await page.locator('.mm-cell').nth(23).click();
  await expect.poll(() => lit(23), { timeout: 5000 }).toBeGreaterThan(20);
});
