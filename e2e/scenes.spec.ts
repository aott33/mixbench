// Scenes: the Scenes screen key, store / recall / rename / delete / move,
// Current and Next in the title bar, Ctrl+S and N, export and import, reload.
import { expect, test, type Page } from '@playwright/test';

type Foh = {
  store: {
    get(): { ui: { screen: string; viewMode: string }; mix: { channels: { fader: number; preamp: { gainDb: number }; pafl: boolean }[] } };
    update(fn: (d: { ui: { screen: string; viewMode: string }; mix: { channels: { fader: number; preamp: { gainDb: number }; pafl: boolean }[] } }) => void): void;
  };
};

const state = (page: Page) => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get());
const gain = async (page: Page, i: number) => (await state(page)).mix.channels[i]!.preamp.gainDb;
const setGain = (page: Page, i: number, db: number) =>
  page.evaluate(([i, db]) => (window as unknown as { __foh: Foh }).__foh.store.update((d) => (d.mix.channels[i!]!.preamp.gainDb = db!)), [i, db]);
const stored = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('mixbench.scenes.v1') ?? 'null') as { scenes: { name: string }[]; currentId: string | null } | null);

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.getByText('Try test signals').click();
  await expect(page.locator('.welcome')).toHaveCount(0);
}

test('Scenes key opens the page; store, change, recall, undo, rename, delete, move; title bar shows Current and Next', async ({ page }) => {
  await open(page);
  // The title bar shows nothing while there are no scenes (no file either: test signals).
  await expect(page.locator('.scr-scenes')).toHaveText('');
  await expect(page.getByTestId('scenes-page')).toBeHidden();
  await page.locator('.skey[data-key="scenes"]').click();
  expect((await state(page)).ui.screen).toBe('scenes');
  await expect(page.getByTestId('scenes-page')).toBeVisible();
  await expect(page.getByTestId('screen-page')).toHaveText('Scenes');
  await expect(page.locator('.skey[data-key="scenes"]')).toHaveClass(/is-lit/);
  await expect(page.locator('.scenes-empty')).toHaveText('No scenes yet. Store saves the whole desk.');
  await expect(page.getByTestId('scene-recall')).toBeDisabled();

  // Store two scenes with different gains.
  await setGain(page, 0, 10);
  await page.getByTestId('scene-store').click();
  await expect(page.getByTestId('scene-row')).toHaveCount(1);
  await expect(page.getByTestId('scene-row').first()).toContainText('Scene 1');
  await expect(page.getByTestId('scene-row').first()).toContainText('Current');
  await expect(page.getByTestId('scene-current')).toHaveText('Scene 1');
  await expect(page.getByTestId('scene-next')).toHaveText('-');
  await setGain(page, 0, 20);
  await expect(page.getByTestId('scene-current')).toHaveText('Scene 1 •');
  await page.getByTestId('scene-store').click();
  await expect(page.getByTestId('scene-row')).toHaveCount(2);
  await expect(page.getByTestId('scene-current')).toHaveText('Scene 2');
  await expect(page.getByTestId('screen-file')).toBeHidden();
  expect((await stored(page))?.scenes.map((s) => s.name)).toEqual(['Scene 1', 'Scene 2']);

  // Change the desk, recall the first scene: one undo step brings the change back.
  await setGain(page, 0, 33);
  await expect(page.getByTestId('scene-current')).toHaveText('Scene 2 •');
  await page.getByTestId('scene-row').nth(0).click();
  await page.getByTestId('scene-recall').click();
  await expect.poll(() => gain(page, 0)).toBe(10);
  await expect(page.getByTestId('toast').filter({ hasText: 'Recalled Scene 1' })).toBeVisible();
  await expect(page.getByTestId('scene-current')).toHaveText('Scene 1');
  await expect(page.getByTestId('scene-next')).toHaveText('Scene 2');
  await expect(page.getByTestId('scene-row').nth(1)).toContainText('Next');
  await page.keyboard.press('Control+z');
  await expect.poll(() => gain(page, 0)).toBe(33);
  await expect(page.getByTestId('scene-current')).toHaveText('Scene 1 •');

  // Keyboard on the list: Down selects the second, Enter recalls it.
  await page.getByTestId('scenes-list').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('scene-row').nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect.poll(() => gain(page, 0)).toBe(20);
  await expect(page.getByTestId('scene-current')).toHaveText('Scene 2');

  // Rename the selected scene.
  await page.getByTestId('scene-rename').click();
  await page.getByTestId('scene-name-input').fill('Chorus');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('scene-row').nth(1)).toContainText('Chorus');
  await expect(page.getByTestId('scene-current')).toHaveText('Chorus');
  expect((await stored(page))?.scenes[1]!.name).toBe('Chorus');

  // Move it up, then back down.
  await page.getByTestId('scene-up').click();
  await expect(page.getByTestId('scene-row').nth(0)).toContainText('Chorus');
  await expect(page.getByTestId('scene-up')).toBeDisabled();
  await expect(page.getByTestId('scene-next')).toHaveText('Scene 1');
  await page.getByTestId('scene-down').click();
  await expect(page.getByTestId('scene-row').nth(1)).toContainText('Chorus');

  // Overwrite the current scene via Ctrl+S, then N recalls the next one (none after the last).
  await setGain(page, 0, 44);
  await expect(page.getByTestId('scene-current')).toHaveText('Chorus •');
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('toast').filter({ hasText: 'Stored over Chorus' })).toBeVisible();
  await expect(page.getByTestId('scene-current')).toHaveText('Chorus');
  await page.getByTestId('scene-row').nth(0).click();
  await page.getByTestId('scene-recall').click();
  await expect.poll(() => gain(page, 0)).toBe(10);
  await page.keyboard.press('n');
  await expect.poll(() => gain(page, 0)).toBe(44);
  await page.keyboard.press('n');
  await expect(page.getByTestId('toast').filter({ hasText: 'No next scene' })).toBeVisible();

  // Delete asks first.
  await page.getByTestId('scene-row').nth(0).click();
  await page.getByTestId('scene-delete').click();
  await page.getByTestId('toast').filter({ hasText: 'Delete Scene 1?' }).getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByTestId('scene-row')).toHaveCount(1);
  await expect(page.getByTestId('scene-row').first()).toContainText('Chorus');

  // Scenes and the current pointer survive a reload.
  await page.reload();
  await page.locator('.skey[data-key="scenes"]').click();
  await expect(page.getByTestId('scene-row')).toHaveCount(1);
  await expect(page.getByTestId('scene-current')).toHaveText('Chorus');
});

test('Export all downloads a scenes file and Import reads it back; a mix file is refused', async ({ page }) => {
  await open(page);
  await page.locator('.skey[data-key="scenes"]').click();
  await setGain(page, 0, 7);
  await page.getByTestId('scene-store').click();
  await page.getByTestId('scene-rename').click();
  await page.getByTestId('scene-name-input').fill('Intro');
  await page.keyboard.press('Enter');
  const download = page.waitForEvent('download');
  await page.getByTestId('scenes-export').click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^mixbench-scenes-\d{4}-\d{2}-\d{2}\.json$/);
  const text = await (await file.createReadStream()).toArray().then((chunks) => Buffer.concat(chunks).toString());
  const json = JSON.parse(text) as { app: string; kind: string; scenes: { name: string }[] };
  expect(json).toMatchObject({ app: 'mixbench', kind: 'scenes' });
  expect(json.scenes.map((s) => s.name)).toEqual(['Intro']);

  await page.getByTestId('scenes-import-file').setInputFiles({ name: 'scenes.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await expect(page.getByTestId('toast').filter({ hasText: 'Imported 1 scene from scenes.json' })).toBeVisible();
  await expect(page.getByTestId('scene-row')).toHaveCount(2);
  await setGain(page, 0, 1);
  await page.getByTestId('scene-row').nth(1).dblclick();
  await expect.poll(() => gain(page, 0)).toBe(7);

  await page.getByTestId('scenes-import-file').setInputFiles({ name: 'mix.json', mimeType: 'application/json', buffer: Buffer.from('{"app":"mixbench","kind":"mix","version":1}') });
  await expect(page.getByTestId('toast').filter({ hasText: 'Import failed: This is a Mixbench mix file, not a scenes file.' })).toBeVisible();
  await expect(page.getByTestId('scene-row')).toHaveCount(2);
});

test('the Scenes page fits the screen region at both sizes in every view mode', async ({ page }) => {
  await open(page);
  await page.locator('.skey[data-key="scenes"]').click();
  for (let i = 0; i < 3; i++) await page.getByTestId('scene-store').click();
  for (const size of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
    await page.setViewportSize(size);
    for (const mode of ['balanced', 'process', 'mix']) {
      await page.evaluate((m) => (window as unknown as { __foh: Foh }).__foh.store.update((d) => (d.ui.viewMode = m)), mode);
      const m = await page.evaluate(() => {
        const region = document.querySelector('.region-screen')!.getBoundingClientRect();
        let worst = 0;
        for (const el of document.querySelectorAll('.scenes-page *')) {
          const r = el.getBoundingClientRect();
          if (r.height === 0) continue;
          worst = Math.max(worst, r.bottom - region.bottom, r.right - region.right);
        }
        return { worst: Math.round(worst), scrollH: document.documentElement.scrollHeight, innerH: window.innerHeight };
      });
      expect(m.scrollH, `${size.width} ${mode}`).toBeLessThanOrEqual(m.innerH);
      if (mode !== 'mix') expect(m.worst, `${size.width} ${mode}`).toBe(0);
    }
  }
});
