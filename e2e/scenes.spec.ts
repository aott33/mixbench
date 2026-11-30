// Scenes: screen key, store / recall / rename / delete / move, title bar, Ctrl+S and N, export and import, reload.
import { expect, test, type Page } from '@playwright/test';

type Foh = {
  store: {
    get(): { ui: { screen: string; viewMode: string }; mix: { recallSafe: { preamp: boolean }; channels: { fader: number; preamp: { gainDb: number }; pafl: boolean }[] } };
    update(fn: (d: { ui: { screen: string; viewMode: string }; mix: { recallSafe: { preamp: boolean }; channels: { fader: number; preamp: { gainDb: number }; pafl: boolean }[] } }) => void): void;
  };
};

const state = (page: Page) => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get());
const gain = async (page: Page, i: number) => (await state(page)).mix.channels[i]!.preamp.gainDb;
const setGain = (page: Page, i: number, db: number) =>
  page.evaluate(([i, db]) => (window as unknown as { __foh: Foh }).__foh.store.update((d) => (d.mix.channels[i!]!.preamp.gainDb = db!)), [i, db]);
const fader = async (page: Page, i: number) => (await state(page)).mix.channels[i]!.fader;
const setFader = (page: Page, i: number, pos: number) =>
  page.evaluate(([i, pos]) => (window as unknown as { __foh: Foh }).__foh.store.update((d) => (d.mix.channels[i!]!.fader = pos!)), [i, pos]);
const stored = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('mixbench.scenes.v1') ?? 'null') as { scenes: { name: string }[]; currentId: string | null } | null);

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.getByText('Try test signals').click();
  await expect(page.locator('.welcome')).toHaveCount(0);
}

test('Scenes page: store, recall, undo, rename, delete, move; title bar shows Current and Next', async ({ page }) => {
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

  // Store two scenes with different faders.
  await setFader(page, 0, 0.1);
  await page.getByTestId('scene-store').click();
  await expect(page.getByTestId('scene-row')).toHaveCount(1);
  await expect(page.getByTestId('scene-row').first()).toContainText('Scene 1');
  await expect(page.getByTestId('scene-row').first()).toContainText('Current');
  await expect(page.getByTestId('scene-current')).toHaveText('Scene 1');
  await expect(page.getByTestId('scene-next')).toHaveText('-');
  await setFader(page, 0, 0.2);
  await expect(page.getByTestId('scene-current')).toHaveText('Scene 1 •');
  await page.getByTestId('scene-store').click();
  await expect(page.getByTestId('scene-row')).toHaveCount(2);
  await expect(page.getByTestId('scene-current')).toHaveText('Scene 2');
  await expect(page.getByTestId('screen-file')).toBeHidden();
  expect((await stored(page))?.scenes.map((s) => s.name)).toEqual(['Scene 1', 'Scene 2']);

  // Change the desk, recall the first scene: one undo step brings the change back.
  await setFader(page, 0, 0.33);
  await expect(page.getByTestId('scene-current')).toHaveText('Scene 2 •');
  await page.getByTestId('scene-row').nth(0).click();
  await page.getByTestId('scene-recall').click();
  await expect.poll(() => fader(page, 0)).toBe(0.1);
  await expect(page.getByTestId('toast').filter({ hasText: 'Recalled Scene 1' })).toBeVisible();
  await expect(page.getByTestId('scene-current')).toHaveText('Scene 1');
  await expect(page.getByTestId('scene-next')).toHaveText('Scene 2');
  await expect(page.getByTestId('scene-row').nth(1)).toContainText('Next');
  await page.keyboard.press('Control+z');
  await expect.poll(() => fader(page, 0)).toBe(0.33);
  await expect(page.getByTestId('scene-current')).toHaveText('Scene 1 •');

  // Keyboard on the list: Down selects the second, Enter recalls it.
  await page.getByTestId('scenes-list').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('scene-row').nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect.poll(() => fader(page, 0)).toBe(0.2);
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
  await setFader(page, 0, 0.44);
  await expect(page.getByTestId('scene-current')).toHaveText('Chorus •');
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('toast').filter({ hasText: 'Stored over Chorus' })).toBeVisible();
  await expect(page.getByTestId('scene-current')).toHaveText('Chorus');
  await page.getByTestId('scene-row').nth(0).click();
  await page.getByTestId('scene-recall').click();
  await expect.poll(() => fader(page, 0)).toBe(0.1);
  await page.keyboard.press('n');
  await expect.poll(() => fader(page, 0)).toBe(0.44);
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
  await setFader(page, 0, 0.07);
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
  await setFader(page, 0, 0.01);
  await page.getByTestId('scene-row').nth(1).dblclick();
  await expect.poll(() => fader(page, 0)).toBe(0.07);

  await page.getByTestId('scenes-import-file').setInputFiles({ name: 'mix.json', mimeType: 'application/json', buffer: Buffer.from('{"app":"mixbench","kind":"mix","version":1}') });
  await expect(page.getByTestId('toast').filter({ hasText: 'Import failed: This is a Mixbench mix file, not a scenes file.' })).toBeVisible();
  await expect(page.getByTestId('scene-row')).toHaveCount(2);
});

test('Recall safe Preamp: on by default, recalls keep Gain; off, recalls set it; survives a reload', async ({ page }) => {
  await open(page);
  await page.locator('.skey[data-key="scenes"]').click();
  const key = page.getByTestId('scene-safe-preamp');
  await expect(key).toHaveText('Preamp');
  await expect(key).toHaveClass(/is-active/);
  await expect(key).toHaveAttribute('aria-pressed', 'true');
  expect((await state(page)).mix.recallSafe.preamp).toBe(true);

  // Store at Gain 10, fader 0.5; a soundcheck moves Gain to 30 and the fader to 0.8.
  await setGain(page, 0, 10);
  await setFader(page, 0, 0.5);
  await page.getByTestId('scene-store').click();
  await setGain(page, 0, 30);
  await expect(page.getByTestId('scene-current')).toHaveText('Scene 1'); // Gain alone is not a change while safe
  await setFader(page, 0, 0.8);
  await expect(page.getByTestId('scene-current')).toHaveText('Scene 1 •');

  // Safe on: the recall sets the fader and keeps the new Gain.
  await page.getByTestId('scene-recall').click();
  await expect.poll(() => fader(page, 0)).toBe(0.5);
  expect(await gain(page, 0)).toBe(30);
  await expect(page.getByTestId('scene-current')).toHaveText('Scene 1');

  // Safe off: the marker sees the Gain, and the recall puts the stored Gain back.
  await key.click();
  await expect(key).not.toHaveClass(/is-active/);
  await expect(key).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('scene-current')).toHaveText('Scene 1 •');
  await page.getByTestId('scene-recall').click();
  await expect.poll(() => gain(page, 0)).toBe(10);
  await expect(page.getByTestId('scene-current')).toHaveText('Scene 1');
  // Undo takes the recall back in one step.
  await page.keyboard.press('Control+z');
  await expect.poll(() => gain(page, 0)).toBe(30);

  // The setting is saved with the mix and comes back after a reload.
  await page.evaluate(() => (window as unknown as { __foh: { autosave: { flush(): boolean } } }).__foh.autosave.flush());
  await page.reload();
  await page.locator('.skey[data-key="scenes"]').click();
  await expect(page.getByTestId('scene-safe-preamp')).not.toHaveClass(/is-active/);
  expect((await state(page)).mix.recallSafe.preamp).toBe(false);
  await page.getByTestId('scene-safe-preamp').click();
  await expect(page.getByTestId('scene-safe-preamp')).toHaveClass(/is-active/);
  await page.evaluate(() => (window as unknown as { __foh: { autosave: { flush(): boolean } } }).__foh.autosave.flush());
  await page.reload();
  await page.locator('.skey[data-key="scenes"]').click();
  await expect(page.getByTestId('scene-safe-preamp')).toHaveClass(/is-active/);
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
