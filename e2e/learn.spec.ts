// Learn cards: a "?" key opens a popover card; Esc closes it.
import { expect, test, type Page } from '@playwright/test';

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.getByText('Try test signals').click();
  await expect(page.locator('.welcome')).toHaveCount(0);
}

test('the ? key on the Comp page opens the Comp card and Esc closes it', async ({ page }) => {
  await open(page);
  await page.keyboard.press('t');
  await expect(page.getByTestId('screen-page')).toHaveText('Comp');
  const key = page.locator('.scr-page-host').getByTestId('learn-comp');
  await key.click();
  const card = page.getByTestId('learn-card');
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute('data-card', 'comp');
  await expect(card).toContainText('Compressor');
  for (const label of ['What', 'Why', 'Start', 'Avoid']) await expect(card).toContainText(label);
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await expect(key).toBeFocused();
});

test('an outside click and the close key close the card; the key toggles it', async ({ page }) => {
  await open(page);
  const key = page.locator('.scr-page-host').getByTestId('learn-preamp');
  await key.click();
  await expect(page.getByTestId('learn-card')).toBeVisible();
  await key.click();
  await expect(page.getByTestId('learn-card')).toHaveCount(0);
  await key.click();
  await page.mouse.click(700, 400);
  await expect(page.getByTestId('learn-card')).toHaveCount(0);
  await key.click();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('learn-card')).toHaveCount(0);
});

test('every surface ? key opens its card and the card stays inside the window', async ({ page }) => {
  await open(page);
  // The knob panel's one ? key follows the screen's page (Q W E T) or the Pan knob when it is touched.
  const bring: Record<string, () => Promise<void>> = {
    preamp: () => page.keyboard.press('q'),
    hpf: () => page.keyboard.press('w'),
    gate: () => page.keyboard.press('e'),
    comp: () => page.keyboard.press('t'),
    pan: () => page.locator('.region-chan .knob[data-param="pan"]').focus(),
    meters: () => page.keyboard.press('q'), // the Meters card hangs off the Preamp page
  };
  const ids = ['preamp', 'hpf', 'gate', 'comp', 'pan', 'layers', 'fader', 'mute', 'pafl', 'mainlr', 'meters'];
  for (const id of ids) {
    await bring[id]?.();
    const key = page.getByTestId(`learn-${id}`).first();
    await key.click();
    const card = page.getByTestId('learn-card');
    await expect(card, id).toHaveAttribute('data-card', id);
    const b = await card.boundingBox();
    expect(b!.x, id).toBeGreaterThanOrEqual(0);
    expect(b!.y, id).toBeGreaterThanOrEqual(0);
    expect(b!.x + b!.width, id).toBeLessThanOrEqual(1366);
    expect(b!.y + b!.height, id).toBeLessThanOrEqual(768);
    await page.keyboard.press('Escape');
    await expect(card).toHaveCount(0);
  }
});
