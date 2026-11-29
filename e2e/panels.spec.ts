// Console-accuracy surface behaviours: PAFL one-at-a-time rule, Additive mode,
// layer keys, and the selected-channel knob panels beside the screen.
import { expect, test, type Page } from '@playwright/test';

type Ch = { pafl: boolean; mute: boolean; pan: number; preamp: { gainDb: number }; hpf: { on: boolean; freq: number }; comp: { thresholdDb: number }; peq: { bands: { freq: number; gainDb: number }[] } };
type Foh = { store: { get(): { ui: { selected: number; layer: number; tab: string; paflAdditive: boolean }; mix: { channels: Ch[] } } } };

const state = (page: Page) => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get());
const pafls = async (page: Page): Promise<number[]> => (await state(page)).mix.channels.map((c, i) => (c.pafl ? i : -1)).filter((i) => i >= 0);

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.getByText('Try test signals').click();
  await expect(page.locator('.welcome')).toHaveCount(0);
}

test('PAFL is one at a time by default, additive when the Add key is lit', async ({ page }) => {
  await open(page);
  const pafl = (strip: number) => page.locator(`.strip[data-strip="${strip}"] .strip-pafl`);
  await pafl(0).click();
  expect(await pafls(page)).toEqual([0]);
  await pafl(2).click();
  expect(await pafls(page)).toEqual([2]);
  await expect(pafl(0)).toHaveAttribute('aria-pressed', 'false');
  await expect(pafl(2)).toHaveAttribute('aria-pressed', 'true');
  await pafl(2).click();
  expect(await pafls(page)).toEqual([]);

  // S key follows the same rule for the selected channel.
  await page.keyboard.press('1');
  await page.keyboard.press('s');
  await page.keyboard.press('4');
  await page.keyboard.press('s');
  expect(await pafls(page)).toEqual([3]);

  // Additive: keys toggle independently.
  await page.getByTestId('pafl-additive').click();
  expect((await state(page)).ui.paflAdditive).toBe(true);
  await pafl(0).click();
  expect(await pafls(page)).toEqual([0, 3]);
  await pafl(3).click();
  expect(await pafls(page)).toEqual([0]);

  // The PFL Clear soft key clears every key; the Main LR PAFL indicator is not a button.
  await expect(page.locator('.master-pafl')).toHaveJSProperty('tagName', 'DIV');
  await page.getByTestId('softkey-pfl-clear').click();
  expect(await pafls(page)).toEqual([]);
});

test('layer keys switch the strips between channels 1-24 and 25-48', async ({ page }) => {
  await open(page);
  await expect(page.locator('.layer-key')).toHaveCount(6);
  await expect(page.locator('.layer-key').nth(0)).toContainText('A');
  await expect(page.locator('.layer-key').nth(0)).toContainText('1-24');
  await expect(page.locator('.layer-key').nth(1)).toContainText('25-48');
  await page.locator('.layer-key').nth(1).click();
  expect((await state(page)).ui.layer).toBe(1);
  await expect(page.locator('.strip[data-strip="0"] .strip-num')).toHaveText('25');
  await page.keyboard.press('[');
  expect((await state(page)).ui.layer).toBe(0);
  await expect(page.locator('.strip[data-strip="0"] .strip-num')).toHaveText('1');
  // Strips carry no pan knob; the keys read Mute, Sel, PAFL top to bottom.
  await expect(page.locator('.strip[data-strip="0"] .knob')).toHaveCount(0);
  const keys = await page.locator('.strip[data-strip="0"] .strip-keys .cbtn').allTextContents();
  expect(keys.map((k) => k.trim())).toEqual(['Mute', 'Sel', 'PAFL']);
});

test('selected-channel knobs edit the selected channel and bring up the matching tab', async ({ page }) => {
  await open(page);
  await page.keyboard.press('2');
  await page.keyboard.press('e'); // start on PEQ
  const ch = async () => (await state(page)).mix.channels[1]!;

  const gain = page.locator('.region-chan .knob[data-param="preamp.gain"]');
  await gain.hover();
  const g0 = (await ch()).preamp.gainDb;
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await ch()).preamp.gainDb).toBe(g0 + 1);
  expect((await state(page)).ui.tab).toBe('preamp');
  await expect(gain).toContainText('+1.0');

  const comp = page.locator('.region-chan .knob[data-param="comp.threshold"]');
  await comp.hover();
  const t0 = (await ch()).comp.thresholdDb;
  await page.mouse.wheel(0, 100);
  await expect.poll(async () => (await ch()).comp.thresholdDb).toBeLessThan(t0);
  expect((await state(page)).ui.tab).toBe('comp');

  await page.locator('.region-chan .cp-key[data-param="hpf.on"]').click();
  expect((await ch()).hpf.on).toBe(true);
  await expect(page.locator('.region-chan .cp-key[data-param="hpf.on"]')).toHaveAttribute('aria-pressed', 'true');

  // Pan knob lives on the panel.
  await page.locator('.region-chan .knob[data-param="pan"]').hover();
  await page.mouse.wheel(0, 100);
  await expect.poll(async () => (await ch()).pan).toBeLessThan(0);

  // Other channels untouched.
  expect((await state(page)).mix.channels[0]!.preamp.gainDb).toBe(0);
});

test('PEQ panel band keys pick the band the Width / Freq / Gain knobs edit', async ({ page }) => {
  await open(page);
  await page.keyboard.press('q');
  const bands = async () => (await state(page)).mix.channels[0]!.peq.bands;
  await page.locator('.ep-band[data-band="3"]').click();
  expect((await state(page)).ui.tab).toBe('peq');
  await expect(page.locator('.ep-band[data-band="3"]')).toHaveAttribute('aria-pressed', 'true');
  const freq = page.locator('.region-eq .knob[data-param="peq.3.freq"]');
  await expect(freq).toHaveCount(1);
  await freq.hover();
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await bands())[3]!.freq).toBeGreaterThan(8000);
  expect((await bands())[2]!.freq).toBe(2500);
  const gain = page.locator('.region-eq .knob[data-param="peq.3.gain"]');
  await gain.hover();
  await page.mouse.wheel(0, 100);
  await expect.poll(async () => (await bands())[3]!.gainDb).toBeLessThan(0);
  // PEQ In key toggles the block.
  await page.locator('.region-eq .cp-key[data-param="peq.on"]').click();
  expect((await state(page)).mix.channels[0]!.peq).toMatchObject({ on: false });
});

test('panels hide in mix view and show in balanced and process views', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('chan-panel')).toBeVisible();
  await expect(page.getByTestId('eq-panel')).toBeVisible();
  await page.keyboard.press('v'); // mix
  await expect(page.getByTestId('chan-panel')).toBeHidden();
  await expect(page.getByTestId('eq-panel')).toBeHidden();
  await page.keyboard.press('v'); // process
  await expect(page.getByTestId('chan-panel')).toBeVisible();
  await expect(page.locator('.region-rotary .rotary')).toBeVisible();
});
