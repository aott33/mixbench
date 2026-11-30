// Processing overview: 8 strips of the selected channel's bank, touch to Sel and open a page.
import { expect, test, type Page } from '@playwright/test';

type Ch = {
  name: string;
  source: string;
  hpf: { on: boolean; freq: number };
  gate: { on: boolean };
  peq: { on: boolean; bands: { gainDb: number; freq: number }[] };
  comp: { on: boolean };
};
type Ui = { tab: string; screen: string; selected: number; layer: number };
type Foh = {
  store: {
    get(): { ui: Ui; mix: { channels: Ch[] } };
    update(fn: (d: { ui: Ui; mix: { channels: Ch[] } }) => void): void;
  };
};

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.getByText('Try test signals').click();
  await expect(page.locator('.welcome')).toHaveCount(0);
}
const ui = (page: Page) => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get().ui);
const columnChannels = (page: Page) =>
  page.locator('.ovw-col').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset['channel']));

test('O opens the overview with the 8 strips of the selected bank; bank keys and Sel change them', async ({ page }) => {
  await open(page);
  await page.keyboard.press('o');
  expect(await ui(page)).toMatchObject({ tab: 'overview', screen: 'processing' });
  await expect(page.getByTestId('screen-page')).toHaveText('Overview');
  await expect(page.locator('.chain-overview')).toHaveClass(/is-active/);
  await expect(page.locator('.chain-overview')).toContainText('A 1-8');
  const ov = page.getByTestId('overview');
  await expect(ov).toBeVisible();
  await expect(page.locator('.ovw-col')).toHaveCount(8);
  expect(await columnChannels(page)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7']);
  await expect(ov.locator('.ovw-layer')).toHaveText('Layer A');
  await expect(page.getByTestId('overview-bank-0')).toHaveClass(/is-active/);
  // Column 1 shows the selected channel; the test signal channels have a source, the rest are dim.
  await expect(page.locator('.ovw-col').nth(0)).toHaveClass(/is-sel/);
  await expect(page.locator('.ovw-col').nth(0)).not.toHaveClass(/is-dim/);
  await expect(page.locator('.ovw-col').nth(7)).toHaveClass(/is-dim/);
  const name0 = await page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get().mix.channels[0]!.name);
  await expect(page.locator('.ovw-col').nth(0).locator('.ovw-head')).toContainText(`1${name0}`);

  // Sel on another bank: the overview follows it, in place.
  await page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.update((d) => (d.ui.selected = 13)));
  expect(await columnChannels(page)).toEqual(['8', '9', '10', '11', '12', '13', '14', '15']);
  await expect(page.locator('.ovw-col.is-sel')).toHaveAttribute('data-channel', '13');
  await expect(page.getByTestId('overview-bank-1')).toHaveClass(/is-active/);
  await expect(page.locator('.chain-overview')).toContainText('A 9-16');

  // Bank keys Sel the first strip of their bank.
  await page.getByTestId('overview-bank-2').click();
  expect((await ui(page)).selected).toBe(16);
  expect(await columnChannels(page)).toEqual(['16', '17', '18', '19', '20', '21', '22', '23']);
  expect((await ui(page)).tab).toBe('overview');

  // Layer B: the bank of the strip selected there.
  await page.keyboard.press(']');
  await page.keyboard.press('1');
  expect(await ui(page)).toMatchObject({ layer: 1, selected: 24 });
  expect(await columnChannels(page)).toEqual(['24', '25', '26', '27', '28', '29', '30', '31']);
  await expect(ov.locator('.ovw-layer')).toHaveText('Layer B');
  await expect(page.getByTestId('overview-bank-0')).toHaveText('25-32');

  // Touching a column's name Sels it and stays on the overview.
  await page.locator('.ovw-col').nth(3).locator('.ovw-head').click();
  expect(await ui(page)).toMatchObject({ selected: 27, tab: 'overview' });
});

test("changing a channel's HPF or PEQ updates its column", async ({ page }) => {
  await open(page);
  await page.keyboard.press('o');
  const col = page.locator('.ovw-col').nth(2);
  const hpf = col.locator('.ovw-hpf');
  await expect(hpf.locator('.ovw-in')).not.toHaveClass(/is-on/);
  await expect(hpf).toContainText('80Hz');
  const canvas = col.locator('.ovw-peq canvas');
  const before = await canvas.evaluate((c) => (c as HTMLCanvasElement).toDataURL());

  await page.evaluate(() =>
    (window as unknown as { __foh: Foh }).__foh.store.update((d) => {
      const c = d.mix.channels[2]!;
      c.hpf.on = true;
      c.hpf.freq = 150;
    }),
  );
  await expect(hpf.locator('.ovw-in')).toHaveClass(/is-on/);
  await expect(hpf).toContainText('150Hz');
  await expect.poll(() => canvas.evaluate((c) => (c as HTMLCanvasElement).toDataURL())).not.toBe(before);
  const withHpf = await canvas.evaluate((c) => (c as HTMLCanvasElement).toDataURL());

  await page.evaluate(() =>
    (window as unknown as { __foh: Foh }).__foh.store.update((d) => {
      const b = d.mix.channels[2]!.peq.bands[2]!;
      b.gainDb = 9;
      b.freq = 3000;
    }),
  );
  await expect.poll(() => canvas.evaluate((c) => (c as HTMLCanvasElement).toDataURL())).not.toBe(withHpf);
  // Other columns are left alone.
  await expect(page.locator('.ovw-col').nth(3).locator('.ovw-hpf')).toContainText('80Hz');

  // Gate and Comp In keys light green.
  await page.evaluate(() =>
    (window as unknown as { __foh: Foh }).__foh.store.update((d) => {
      d.mix.channels[2]!.gate.on = true;
      d.mix.channels[2]!.comp.on = true;
    }),
  );
  await expect(col.locator('.ovw-gate .ovw-in')).toHaveClass(/is-on/);
  await expect(col.locator('.ovw-comp .ovw-in')).toHaveClass(/is-on/);
  const bg = await col.locator('.ovw-comp .ovw-in').evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(bg).toBe('rgb(70, 167, 88)');
});

test("tapping a column's PEQ curve opens that channel's PEQ page", async ({ page }) => {
  await open(page);
  await page.keyboard.press('o');
  await page.locator('.ovw-col').nth(4).locator('.ovw-peq').click();
  expect(await ui(page)).toMatchObject({ selected: 4, tab: 'peq', screen: 'processing' });
  await expect(page.getByTestId('screen-page')).toHaveText('PEQ');
  await expect(page.locator('.chain-peq')).toHaveClass(/is-active/);
  // Back with O, then a Comp block opens the Comp page for its channel.
  await page.keyboard.press('o');
  await page.locator('.ovw-col').nth(1).locator('.ovw-comp').click();
  expect(await ui(page)).toMatchObject({ selected: 1, tab: 'comp' });
  // From the Meters screen, O comes back to the overview.
  await page.getByTestId('screen-keys').locator('[data-key="meters"]').click();
  await page.keyboard.press('o');
  expect(await ui(page)).toMatchObject({ tab: 'overview', screen: 'processing' });
  await expect(page.getByTestId('overview')).toBeVisible();
});

test('overview: chain key, Learn card, shortcuts sheet, no tooltips', async ({ page }) => {
  await open(page);
  await page.locator('.chain-overview').click();
  expect((await ui(page)).tab).toBe('overview');
  await expect(page.locator('.chain-overview')).toHaveAttribute('aria-label', 'Overview page (O)');
  expect(await page.evaluate(() => document.querySelectorAll('[title]').length + document.querySelectorAll('svg title').length)).toBe(0);
  // Every block has an accessible name.
  const unnamed = await page
    .locator('.ovw button')
    .evaluateAll((els) => els.filter((e) => !(e.getAttribute('aria-label') || e.textContent?.trim())).length);
  expect(unnamed).toBe(0);

  await page.getByTestId('overview').getByTestId('learn-overview').click();
  const card = page.getByTestId('learn-card');
  await expect(card).toHaveAttribute('data-card', 'overview');
  await expect(card).toContainText('8 channels side by side');
  await page.keyboard.press('Escape');

  await page.keyboard.press('?');
  await expect(page.getByTestId('shortcuts')).toContainText('Overview: 8 channels of the bank');
});

test('the overview page is saved with the mix and comes back after a reload', async ({ page }) => {
  await open(page);
  await page.keyboard.press('o');
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await page.reload();
  await expect.poll(async () => (await ui(page)).tab).toBe('overview');
  await expect(page.getByTestId('overview')).toBeVisible();
});
