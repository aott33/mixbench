// Channel and block libraries: the Library key opens the kind for the page shown,
// store / recall / rename / delete, optional recall items, export and import.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

type Ch = {
  name: string;
  color: string;
  preamp: { gainDb: number };
  hpf: { on: boolean; freq: number; slope: number };
  gate: { thresholdDb: number; depthDb: number };
  peq: { bands: { freq: number; gainDb: number }[] };
  comp: { thresholdDb: number; ratio: number; attackMs: number };
  pan: number;
};
type Foh = {
  store: {
    get(): { ui: { selected: number; tab: string }; mix: { channels: Ch[] } };
    update(fn: (d: { ui: { selected: number; tab: string; screen: string }; mix: { channels: Ch[] } }) => void): void;
  };
};

const ch = async (page: Page, i: number): Promise<Ch> => page.evaluate((i) => (window as unknown as { __foh: Foh }).__foh.store.get().mix.channels[i]!, i);
const setTab = (page: Page, tab: string): Promise<void> =>
  page.evaluate((tab) => (window as unknown as { __foh: Foh }).__foh.store.update((d) => void ((d.ui.tab = tab), (d.ui.screen = 'processing'))), tab);

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.getByText('Try test signals').click();
  await expect(page.locator('.welcome')).toHaveCount(0);
}

/** Dial channel 1 (index 0) in so there is something to store. */
async function dialIn(page: Page): Promise<void> {
  await page.evaluate(() =>
    (window as unknown as { __foh: Foh }).__foh.store.update((d) => {
      const c = d.mix.channels[0]!;
      c.name = 'LeadVox';
      c.preamp.gainDb = 30;
      c.hpf = { on: true, freq: 120, slope: 18 };
      c.gate.thresholdDb = -25;
      c.peq.bands[1]!.gainDb = -4;
      c.comp.thresholdDb = -12;
      c.comp.ratio = 4;
      c.pan = -0.3;
    }),
  );
}

test('Library key opens the library for the page shown; Lib keys open their block', async ({ page }) => {
  await open(page);
  const title = page.locator('[data-testid="library"] h2');
  await page.getByTestId('lib-key').click();
  await expect(title).toHaveText('Library: Channel');
  await expect(page.getByTestId('lib-target')).toHaveText('Ch 1 Pink');
  await expect(page.getByTestId('lib-opt-preamp')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('lib-factory').locator('.lib-item')).toHaveCount(9);
  await expect(page.getByTestId('lib-user').locator('.lib-item')).toHaveCount(0);
  await expect(page.getByTestId('lib-recall')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('library')).toHaveCount(0);

  for (const [tab, name, n] of [
    ['hpf', 'Channel', 9],
    ['gate', 'Gate', 2],
    ['peq', 'PEQ', 3],
    ['comp', 'Comp', 4],
  ] as const) {
    await setTab(page, tab);
    await page.getByTestId('lib-key').click();
    await expect(title).toHaveText(`Library: ${name}`);
    await expect(page.getByTestId('lib-factory').locator('.lib-item')).toHaveCount(n);
    await expect(page.getByTestId('lib-opt-preamp')).toHaveCount(name === 'Channel' ? 1 : 0);
    await page.keyboard.press('Escape');
  }

  // Block heads carry a Lib key.
  for (const kind of ['gate', 'peq', 'comp'] as const) {
    await setTab(page, kind);
    await page.getByTestId(`lib-${kind}`).click();
    await expect(title).toHaveText(`Library: ${kind === 'peq' ? 'PEQ' : kind === 'gate' ? 'Gate' : 'Comp'}`);
    await page.locator('.songs-close').click();
    await expect(page.getByTestId('library')).toHaveCount(0);
  }
});

test('store a channel entry from ch 1, recall onto ch 2 (preamp unchanged), undo; preamp and name on request', async ({ page }) => {
  await open(page);
  await dialIn(page);
  await page.getByTestId('lib-key').click();
  await page.getByTestId('lib-store').click();
  const name = page.getByTestId('lib-name');
  await expect(name).toHaveValue('LeadVox');
  await expect(name).toBeFocused();
  await name.fill('My vocal');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('toast').filter({ hasText: 'Stored My vocal' })).toBeVisible();
  const userItems = page.getByTestId('lib-user').locator('.lib-item');
  await expect(userItems).toHaveCount(1);
  await expect(userItems.first()).toHaveClass(/is-selected/);
  await expect(userItems.first()).toContainText('My vocal');
  await expect(page.getByTestId('lib-count')).toContainText('1 user entry');
  await page.keyboard.press('Escape');

  // Recall onto channel 2.
  await page.keyboard.press('2');
  const before = await ch(page, 1);
  expect(before.preamp.gainDb).not.toBe(30);
  await page.getByTestId('lib-key').click();
  await expect(page.getByTestId('lib-target')).toHaveText('Ch 2 Sine 1k');
  await page.getByTestId('lib-user').locator('.lib-item', { hasText: 'My vocal' }).click();
  await expect(page.getByTestId('lib-recall')).toBeEnabled();
  await page.getByTestId('lib-recall').click();
  await expect(page.getByTestId('library')).toHaveCount(0);
  await expect(page.getByTestId('toast').filter({ hasText: 'Recalled My vocal to Sine 1k' })).toBeVisible();
  const after = await ch(page, 1);
  expect(after.hpf).toEqual({ on: true, freq: 120, slope: 18 });
  expect(after.gate.thresholdDb).toBe(-25);
  expect(after.peq.bands[1]!.gainDb).toBe(-4);
  expect(after.comp).toMatchObject({ thresholdDb: -12, ratio: 4 });
  expect(after.pan).toBe(-0.3);
  expect(after.preamp.gainDb).toBe(before.preamp.gainDb);
  expect(after.name).toBe('Sine 1k');
  expect(after.color).toBe(before.color);

  // One undo step.
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await ch(page, 1)).comp.thresholdDb).toBe(before.comp.thresholdDb);
  expect((await ch(page, 1)).hpf).toEqual(before.hpf);

  // Preamp and Name toggles apply those items too.
  await page.getByTestId('lib-key').click();
  await page.getByTestId('lib-opt-preamp').click();
  await page.getByTestId('lib-opt-name').click();
  await expect(page.getByTestId('lib-opt-preamp')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('lib-user').locator('.lib-item', { hasText: 'My vocal' }).dblclick();
  await expect(page.getByTestId('library')).toHaveCount(0);
  const withPreamp = await ch(page, 1);
  expect(withPreamp.preamp.gainDb).toBe(30);
  expect(withPreamp.name).toBe('LeadVox');
  expect(withPreamp.color).toBe(before.color);

  // Entries survive a reload.
  await page.reload();
  const welcome = page.locator('.welcome-close');
  if (await welcome.isVisible()) await welcome.click();
  await page.getByTestId('lib-key').click();
  await expect(page.getByTestId('lib-user').locator('.lib-item', { hasText: 'My vocal' })).toHaveCount(1);
});

test('factory PEQ recall changes the PEQ (with its HPF) and nothing else', async ({ page }) => {
  await open(page);
  await dialIn(page);
  await setTab(page, 'peq');
  const before = await ch(page, 0);
  await page.getByTestId('lib-peq').click();
  await page.getByTestId('lib-factory').locator('.lib-item', { hasText: 'Vocal clarity' }).click();
  await expect(page.getByTestId('lib-overwrite')).toBeDisabled();
  await expect(page.getByTestId('lib-delete')).toBeDisabled();
  await page.getByTestId('lib-recall').click();
  await expect(page.getByTestId('toast').filter({ hasText: 'Recalled Vocal clarity to LeadVox' })).toBeVisible();
  const after = await ch(page, 0);
  expect(after.peq.bands[1]).toMatchObject({ freq: 300, gainDb: -3 });
  expect(after.peq.bands[2]).toMatchObject({ freq: 3000, gainDb: 2 });
  expect(after.hpf).toEqual({ on: true, freq: 100, slope: 18 });
  expect(after.comp).toEqual(before.comp);
  expect(after.gate).toEqual(before.gate);
  expect(after.preamp).toEqual(before.preamp);
  expect(after.pan).toBe(before.pan);
  expect(after.name).toBe('LeadVox');
});

test('rename, overwrite and delete user entries; export and import round-trip', async ({ page }) => {
  await open(page);
  await dialIn(page);
  await setTab(page, 'comp');
  await page.getByTestId('lib-comp').click();
  await page.getByTestId('lib-store').click();
  await page.getByTestId('lib-name').fill('Comp A');
  await page.getByTestId('lib-ok').click();
  const item = page.getByTestId('lib-user').locator('.lib-item');
  await expect(item).toHaveCount(1);

  // Rename.
  await page.getByTestId('lib-rename').click();
  await expect(page.getByTestId('lib-name')).toHaveValue('Comp A');
  await page.getByTestId('lib-name').fill('Comp B');
  await page.getByTestId('lib-ok').click();
  await expect(item.first()).toContainText('Comp B');

  // Overwrite takes the channel's current comp.
  await page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.update((d) => void (d.mix.channels[0]!.comp.ratio = 8)));
  await page.getByTestId('lib-overwrite').click();
  await expect(page.getByTestId('toast').filter({ hasText: 'Overwrote Comp B' })).toBeVisible();

  // Export.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('lib-export').click()]);
  expect(download.suggestedFilename()).toMatch(/^mixbench-library-\d{4}-\d{2}-\d{2}\.json$/);
  const text = readFileSync((await download.path())!, 'utf8');
  const file = JSON.parse(text) as { app: string; kind: string; version: number; entries: { kind: string; name: string; data: { comp: { ratio: number } } }[] };
  expect(file).toMatchObject({ app: 'mixbench', kind: 'library', version: 1 });
  expect(file.entries).toHaveLength(1);
  expect(file.entries[0]).toMatchObject({ kind: 'comp', name: 'Comp B' });
  expect(file.entries[0]!.data.comp.ratio).toBe(8);

  // Delete asks first; Cancel keeps it.
  await page.getByTestId('lib-delete').click();
  await expect(page.locator('.lib-prompt-label')).toHaveText('Delete Comp B?');
  await page.getByTestId('lib-cancel').click();
  await expect(item).toHaveCount(1);
  await page.getByTestId('lib-delete').click();
  await page.getByTestId('lib-ok').click();
  await expect(item).toHaveCount(0);
  await expect(page.getByTestId('toast').filter({ hasText: 'Deleted Comp B' })).toBeVisible();
  await expect(page.getByTestId('lib-recall')).toBeDisabled();

  // Import brings it back.
  await page.getByTestId('lib-import-file').setInputFiles({ name: 'lib.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await expect(page.getByTestId('toast').filter({ hasText: 'Imported 1 entry from lib.json' })).toBeVisible();
  await expect(item).toHaveCount(1);
  await expect(item.first()).toContainText('Comp B');

  // Other files are refused with a plain message.
  await page.getByTestId('lib-import-file').setInputFiles({ name: 'mix.json', mimeType: 'application/json', buffer: Buffer.from('{"app":"mixbench","kind":"mix"}') });
  await expect(page.getByTestId('toast').filter({ hasText: 'mix file, not a library file' })).toBeVisible();
  await expect(item).toHaveCount(1);
});

test('pop-up fits 1366x768 and has no tooltips', async ({ page }) => {
  await open(page);
  await page.getByTestId('lib-key').click();
  const card = page.locator('.lib-modal .songs-card');
  const box = (await card.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(768);
  expect(await page.locator('.lib-modal [title]').count()).toBe(0);
  expect(await page.locator('[data-testid="lib-key"][title], .blk-lib[title]').count()).toBe(0);
});
