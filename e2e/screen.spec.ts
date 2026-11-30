// Processing screen laid out like the desk: title bar, chain column, PEQ page
// with RTA, screen keys (Processing / Meters), and the Main LR meter column.
import { expect, test, type Page } from '@playwright/test';

type Foh = {
  store: {
    get(): { ui: { tab: string; screen: string; rta: boolean; selected: number }; mix: { channels: { pafl: boolean; peq: { on: boolean; bands: { type: string }[] } }[] } };
    update(fn: (d: { ui: { tab: string; screen: string; rta: boolean; selected: number }; mix: { channels: { pafl: boolean; source: string }[] } }) => void): void;
  };
  engine: { meters: { paflActive: boolean; paflPeakDb: number[]; mainPeakDb: number[] } };
};
type Rta = { bandsHz: number[]; levels: number[]; loudest: number; active: boolean };

async function open(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByText('Try test signals').click();
  await expect(page.locator('.welcome')).toHaveCount(0);
}
const ui = (page: Page) => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get().ui);

test('title bar, chain blocks and page keys', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await open(page);
  await expect(page.getByTestId('screen-channel')).toContainText('Ip');
  await expect(page.getByTestId('screen-channel')).toContainText('Pink');
  await expect(page.getByTestId('screen-page')).toHaveText('Preamp');
  await expect(page.locator('.scr-scenes')).toHaveText('');
  await expect(page.locator('.scr-mix')).toContainText('MainLR');

  // Chain column in signal order; touching a block opens its page.
  const blocks = page.locator('.chain-blk');
  await expect(blocks).toHaveCount(8);
  expect(await blocks.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset['block']))).toEqual([
    'name', 'source', 'hpf', 'gate', 'insert', 'peq', 'comp', 'pan',
  ]);
  await expect(page.locator('.chain-source')).toHaveClass(/is-active/);
  await page.locator('.chain-peq').click();
  expect((await ui(page)).tab).toBe('peq');
  await expect(page.getByTestId('screen-page')).toHaveText('PEQ');
  await expect(page.locator('.chain-peq')).toHaveClass(/is-active/);
  await expect(page.locator('.chain-source')).not.toHaveClass(/is-active/);
  // Blocks that are switched out are dimmed; HPF is out by default, PEQ is in.
  await expect(page.locator('.chain-hpf')).toHaveClass(/is-out/);
  await expect(page.locator('.chain-peq')).not.toHaveClass(/is-out/);
  await expect(page.locator('.chain-hpf')).toContainText('80');
  // Insert and Pan are display-only.
  await expect(page.locator('.chain-insert')).toHaveAttribute('aria-disabled', 'true');
  await expect(page.locator('.chain-pan')).toContainText('MainLR');
  // Keyboard still works; there is no Library page for now (Y does nothing).
  await page.keyboard.press('w');
  expect((await ui(page)).tab).toBe('hpf');
  await page.keyboard.press('y');
  expect((await ui(page)).tab).toBe('hpf');
  await expect(page.locator('.chain-blk.is-active')).toHaveCount(1);
});

test('PEQ page: band columns, type icons, In key, position bars and RTA with a 1 kHz sine', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await open(page);
  // Channel 2 is the 1 kHz sine test signal.
  await page.keyboard.press('2');
  await page.keyboard.press('r');
  expect((await ui(page)).selected).toBe(1);
  const bands = page.locator('.peq-band');
  await expect(bands).toHaveCount(4);
  await expect(bands.nth(0).locator('.peq-band-head')).toHaveText('LF');
  await expect(bands.nth(3).locator('.peq-band-head')).toHaveText('HF');
  await expect(bands.nth(1).locator('.vb')).toHaveCount(3);
  await expect(bands.nth(1).locator('.vb-bar')).toHaveCount(3);
  await expect(bands.nth(0).locator('.peq-type')).toHaveCount(3);
  await expect(bands.nth(1).locator('.peq-type')).toHaveCount(0);
  await expect(bands.nth(0).locator('.peq-type[data-type="shelf"]')).toHaveAttribute('aria-checked', 'true');
  await bands.nth(0).locator('.peq-type[data-type="hpf"]').click();
  expect((await page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get().mix.channels[1]!.peq.bands[0]!.type))).toBe('hpf');
  // Gain and width are not editable for a filter band.
  await expect(bands.nth(0).locator('.vb[data-param="peq.0.gain"]')).toHaveClass(/is-disabled/);
  await page.keyboard.press('Control+z');
  // Position bar follows the value: LF freq 100 Hz sits a bit under a quarter of the way (log 20..20k).
  const freqBar = bands.nth(0).locator('.vb[data-param="peq.0.freq"] .vb-bar-fill');
  const width = await freqBar.evaluate((e) => parseFloat((e as HTMLElement).style.width));
  expect(width).toBeGreaterThan(20);
  expect(width).toBeLessThan(27);
  // Round In key, green when in.
  const inKey = page.getByTestId('peq-in');
  await expect(inKey).toHaveClass(/tg-round/);
  await expect(inKey).toHaveAttribute('aria-pressed', 'true');
  await inKey.click();
  expect((await page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get().mix.channels[1]!.peq.on))).toBe(false);
  await inKey.click();

  // RTA: on by default; the loudest 1/3-octave band of a 1 kHz sine is 1 kHz.
  const rta = page.getByTestId('rta-toggle');
  await expect(rta).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __fohRta?: Rta }).__fohRta?.loudest ?? -1), { timeout: 8000 })
    .toBe(16);
  const r = await page.evaluate(() => (window as unknown as { __fohRta: Rta }).__fohRta);
  expect(r.bandsHz[r.loudest]).toBe(1000);
  // A -30 dBFS sine reads about -30 on the RTA with the calibration offset.
  expect(r.levels[16]).toBeGreaterThan(-36);
  expect(r.levels[16]).toBeLessThan(-24);
  expect(r.levels[10]).toBeLessThan(-60); // 250 Hz: nothing there
  // Toggling the RTA off stops the analysis.
  await rta.click();
  await expect(rta).toHaveAttribute('aria-pressed', 'false');
  expect((await ui(page)).rta).toBe(false);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __fohRta: Rta }).__fohRta.active)).toBe(false);
});

test('screen keys: Meters page, disabled keys, and Q returns to Processing', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await open(page);
  const keys = page.getByTestId('screen-keys').locator('.skey');
  await expect(keys).toHaveCount(8);
  expect(await keys.allTextContents()).toEqual(['Processing', 'Routing', 'Meters', 'FX', 'Scenes', 'Setup', 'Utility', 'I/O']);
  await expect(keys.nth(0)).toHaveClass(/is-lit/);
  await expect(keys.nth(1)).toHaveAttribute('aria-label', 'Routing: Not in Mixbench yet');
  await expect(keys.nth(1)).toHaveAttribute('aria-disabled', 'true');
  await keys.nth(1).click({ force: true }); // no-op (aria-disabled)
  expect((await ui(page)).screen).toBe('processing');

  await keys.nth(2).click();
  expect((await ui(page)).screen).toBe('meters');
  await expect(keys.nth(2)).toHaveClass(/is-lit/);
  await expect(keys.nth(0)).not.toHaveClass(/is-lit/);
  await expect(page.getByTestId('meters-page')).toBeVisible();
  await expect(page.getByTestId('chain')).toBeHidden();
  await expect(page.getByTestId('screen-page')).toHaveText('Meters');
  // One canvas pair, sized to its box (the resize lands a frame after the page mounts).
  const sizes = () =>
    page.evaluate(() => {
      const dpr = window.devicePixelRatio || 1;
      return [...document.querySelectorAll<HTMLCanvasElement>('.meters-wrap canvas')].map((c) => [c.width, Math.round(c.getBoundingClientRect().width * dpr)]);
    });
  await expect.poll(async () => (await sizes()).every(([w, cssW]) => w === cssW && w! > 400)).toBe(true);
  expect(await sizes()).toHaveLength(2);

  await page.keyboard.press('q');
  expect((await ui(page)).screen).toBe('processing');
  await expect(page.getByTestId('meters-page')).toBeHidden();
  await expect(page.getByTestId('chain')).toBeVisible();
});

test('Main LR meter column: labels, PAFL lamp follows the solo and shows the PAFL bus, Talk disabled', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await open(page);
  const col = page.getByTestId('main-meter');
  await expect(col).toBeVisible();
  await expect(col.locator('.mainmeter-title')).toHaveText('Main LR');
  await expect(col.locator('.mainmeter-talk')).toHaveAttribute('aria-label', 'Talk (not in Mixbench yet)');
  await expect(col.locator('.mainmeter-talk')).toHaveAttribute('aria-disabled', 'true');
  const lamp = page.getByTestId('main-pafl-lamp');
  await expect(lamp).not.toHaveClass(/is-on/);
  // The PAFL bus is silent until a key is down.
  expect(await page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.engine.meters.paflPeakDb[0])).toBeLessThan(-80);
  await page.keyboard.press('s');
  await expect(lamp).toHaveClass(/is-on/);
  await expect(col.locator('.mainmeter-title')).toHaveText('PAFL');
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.engine.meters.paflPeakDb[0]), { timeout: 5000 })
    .toBeGreaterThan(-45);
  await expect(lamp).toHaveAttribute('aria-label', 'PAFL active');
  await page.getByTestId('softkey-pfl-clear').click(); // clears every PAFL key
  await expect(lamp).not.toHaveClass(/is-on/);
  expect(await page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get().mix.channels.some((c) => c.pafl))).toBe(false);
  // Column hides in mix view.
  await page.keyboard.press('v');
  await expect(col).toBeHidden();
  await expect(page.getByTestId('screen-keys')).toBeHidden();
});
