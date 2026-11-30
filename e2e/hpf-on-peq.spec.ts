import { expect, test } from '@playwright/test';

type Foh = { store: { get(): { ui: { tab: string }; mix: { channels: { hpf: { freq: number; on: boolean } }[] } }; update(fn: (d: { ui: { tab: string } }) => void): void } };
const foh = (page: import('@playwright/test').Page) => page.evaluate(() => {
  const s = (window as unknown as { __foh: Foh }).__foh.store.get();
  return { tab: s.ui.tab, hpf: s.mix.channels[0]!.hpf };
});

test('turning the HPF knob on the PEQ page keeps the PEQ page', async ({ page }) => {
  await page.goto('/');
  const welcome = page.locator('.welcome-close');
  if (await welcome.isVisible()) await welcome.click();
  await page.keyboard.press('r'); // PEQ page
  await expect.poll(async () => (await foh(page)).tab).toBe('peq');
  const knob = page.locator('.region-chan [data-param="hpf.freq"]').first();
  const before = (await foh(page)).hpf.freq;
  await knob.hover();
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await foh(page)).hpf.freq).not.toBe(before);
  expect((await foh(page)).tab).toBe('peq');
  // From another page the HPF knob still jumps to the HPF page.
  await page.keyboard.press('q');
  await knob.hover();
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await foh(page)).tab).toBe('hpf');
});
