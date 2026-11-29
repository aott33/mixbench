import { expect, test } from '@playwright/test';

type Foh = { store: { get(): { mix: { channels: { fader: number; pan: number; preamp: { gainDb: number } }[] } } } };
const state = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get().mix.channels[0]!);

test('hovering a control and scrolling adjusts it', async ({ page }) => {
  await page.goto('/');
  await page.click('.welcome-close');

  // Fader: hover the first strip's fader; each notch up is +0.025 travel (1 dB near unity).
  const fader = page.locator('.region-surface .fader').first();
  await fader.hover();
  const f0 = (await state(page)).fader;
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await state(page)).fader).toBeCloseTo(f0 + 0.1, 3);

  // Trackpad-size deltas accumulate instead of jumping per event.
  const f1 = (await state(page)).fader;
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 10);
  expect((await state(page)).fader).toBeCloseTo(f1, 5);

  // Pan knob on the selected-channel panel (strips have no pan knob, like the console).
  await page.locator('.region-chan .knob[data-param="pan"]').hover();
  await page.mouse.wheel(0, 100);
  await expect.poll(async () => (await state(page)).pan).toBeLessThan(0);

  // Value box on the screen (Preamp gain).
  await page.locator('.region-screen .vb').first().hover();
  const g0 = (await state(page)).preamp.gainDb;
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await state(page)).preamp.gainDb).toBeGreaterThan(g0);
});
