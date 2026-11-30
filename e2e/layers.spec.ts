// Setup > Layers: assign a channel to a strip slot, the surface follows, undo, Reset / Copy / Paste, reload keeps it.
import { expect, test, type Page } from '@playwright/test';

type Ch = { name: string; fader: number };
type St = { ui: { screen: string; layer: number; viewMode: string }; mix: { channels: Ch[]; layers: Array<Array<number | null>> } };
type Foh = { store: { get(): St; update(fn: (d: St) => void): void; historyLength: number } };

const state = (page: Page) => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get());
const history = (page: Page) => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.historyLength);

async function open(page: Page, width = 1366, height = 768): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.goto('/');
  await page.getByText('Try test signals').click();
  await expect(page.locator('.welcome')).toHaveCount(0);
}

const strip1 = (page: Page) => page.locator('.strip[data-strip="0"]');

test('assign channel 30 to layer A strip 1: the surface shows it, undo restores, reload keeps it', async ({ page }) => {
  await open(page);
  // Give channel 30 a name and a fader so the strip can be told apart.
  await page.evaluate(() =>
    (window as unknown as { __foh: Foh }).__foh.store.update((d) => {
      d.mix.channels[29]!.name = 'Pastor';
      d.mix.channels[29]!.fader = 0.5;
    }),
  );
  const ch1Name = (await state(page)).mix.channels[0]!.name;

  const setupKey = page.locator('.skey[data-key="setup"]');
  await expect(setupKey).not.toHaveAttribute('aria-disabled', 'true');
  await setupKey.click();
  expect((await state(page)).ui.screen).toBe('setup');
  await expect(setupKey).toHaveClass(/is-lit/);
  await expect(page.getByTestId('setup-page')).toBeVisible();
  await expect(page.getByTestId('screen-page')).toHaveText('Setup');
  await expect(page.locator('.setup-title')).toHaveText('Layers?');
  await expect(page.getByTestId('layer-slot')).toHaveCount(24);

  // Layer B on the page lights B and switches the surface; read channel 30's fader there.
  await page.getByTestId('setup-layer-B').click();
  expect((await state(page)).ui.layer).toBe(1);
  await expect(page.getByTestId('setup-layer-B')).toHaveAttribute('aria-pressed', 'true');
  const onB = page.locator('.strip[data-strip="5"]');
  await expect(onB.locator('.strip-name')).toHaveText('Pastor');
  const readout30 = await onB.locator('.fader-readout').textContent();

  await page.getByTestId('setup-layer-A').click();
  expect((await state(page)).ui.layer).toBe(0);
  const slot1 = page.getByTestId('layer-slot').first();
  await expect(slot1.locator('.ls-name')).toHaveText(ch1Name);
  const steps = await history(page);
  await slot1.click();
  await expect(page.getByTestId('layer-picker')).toBeVisible();
  await expect(page.getByTestId('layer-grid')).toBeHidden();
  await expect(page.getByTestId('pick-ch')).toHaveCount(48);
  await expect(page.locator('.lp-title')).toHaveText('Layer A, strip 1');
  await expect(page.locator('.lp-ch[data-ch="1"]')).toHaveClass(/is-current/);
  await page.locator('.lp-ch[data-ch="30"]').click();
  await expect(page.getByTestId('layer-picker')).toBeHidden();

  expect((await state(page)).mix.layers[0]![0]).toBe(29);
  expect(await history(page)).toBe(steps + 1);
  await expect(slot1.locator('.ls-ch')).toHaveText('30');
  await expect(slot1.locator('.ls-name')).toHaveText('Pastor');
  // The surface strip 1 now shows channel 30: number, name and fader.
  await expect(strip1(page)).toHaveAttribute('data-channel', '29');
  await expect(strip1(page).locator('.strip-num')).toHaveText('30');
  await expect(strip1(page).locator('.strip-name')).toHaveText('Pastor');
  await expect(strip1(page).locator('.fader-readout')).toHaveText(readout30!);
  await expect(page.getByTestId('setup-layer-A').locator('.cbtn-sub')).toHaveText('30,2,3…');
  // Moving channel 30's fader moves strip 1.
  await page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.update((d) => (d.mix.channels[29]!.fader = 0)));
  await expect(strip1(page).locator('.fader-readout')).toHaveClass(/is-inf/);

  // Undo the fader move, then the assignment: strip 1 is channel 1 again.
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  expect((await state(page)).mix.layers[0]![0]).toBe(0);
  await expect(strip1(page).locator('.strip-num')).toHaveText('1');
  await expect(strip1(page).locator('.strip-name')).toHaveText(ch1Name);
  await expect(slot1.locator('.ls-ch')).toHaveText('1');

  // Assign again and reload: autosave keeps it.
  await slot1.click();
  await page.locator('.lp-ch[data-ch="30"]').click();
  await expect(strip1(page).locator('.strip-num')).toHaveText('30');
  await page.reload();
  await expect(page.locator('.welcome')).toHaveCount(0);
  expect((await state(page)).mix.layers[0]![0]).toBe(29);
  await expect(strip1(page).locator('.strip-num')).toHaveText('30');
  await expect(strip1(page).locator('.strip-name')).toHaveText('Pastor');
});

test('None empties a strip; Cancel and Escape close the list; Reset, Copy and Paste work on the whole layer', async ({ page }) => {
  await open(page);
  await page.locator('.skey[data-key="setup"]').click();
  const slots = page.getByTestId('layer-slot');
  const reset = page.getByTestId('layer-reset');
  const paste = page.getByTestId('layer-paste');
  await expect(reset).toBeDisabled(); // layer A is already the factory layout
  await expect(paste).toBeDisabled();

  // None
  await slots.nth(2).click();
  await page.getByTestId('pick-none').click();
  expect((await state(page)).mix.layers[0]![2]).toBeNull();
  await expect(slots.nth(2)).toHaveClass(/is-empty/);
  await expect(slots.nth(2).locator('.ls-name')).toHaveText('None');
  await expect(page.locator('.strip[data-strip="2"]')).toHaveClass(/is-unassigned/);
  await expect(reset).toBeEnabled();

  // Cancel and Escape change nothing.
  const before = (await state(page)).mix.layers;
  await slots.nth(3).click();
  await page.getByTestId('pick-cancel').click();
  await expect(page.getByTestId('layer-picker')).toBeHidden();
  await slots.nth(3).click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('layer-picker')).toBeHidden();
  expect((await state(page)).mix.layers).toEqual(before);

  // Copy A, paste onto C (one undo step), and the surface's layer C shows it.
  await page.getByTestId('layer-copy').click();
  await expect(paste).toBeEnabled();
  await page.getByTestId('setup-layer-C').click();
  await expect(slots.first()).toHaveClass(/is-empty/);
  await paste.click();
  let st = await state(page);
  expect(st.mix.layers[2]).toEqual(st.mix.layers[0]);
  expect(st.ui.layer).toBe(2);
  await expect(page.locator('.strip[data-strip="0"] .strip-num')).toHaveText('1');
  await expect(page.locator('.layer-col .layer-key[data-layer="2"] .cbtn-sub')).not.toHaveText('—');
  await page.keyboard.press('Control+z');
  expect((await state(page)).mix.layers[2]!.every((s) => s === null)).toBe(true);

  // Reset A puts strip 3 back.
  await page.getByTestId('setup-layer-A').click();
  await reset.click();
  st = await state(page);
  expect(st.mix.layers[0]).toEqual(Array.from({ length: 24 }, (_, i) => i));
  await expect(reset).toBeDisabled();
  await page.keyboard.press('Control+z');
  expect((await state(page)).mix.layers[0]![2]).toBeNull();
});

for (const [w, h] of [
  [1366, 768],
  [1920, 1080],
] as const) {
  test(`Layers page fits at ${w}x${h}: 24 slots in 3 rows, actions and layer keys visible, no page scroll`, async ({ page }) => {
    await open(page, w, h);
    await page.locator('.skey[data-key="setup"]').click();
    const boxes = await page.getByTestId('layer-slot').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect));
    const rows = new Set(boxes.map((b) => Math.round(b.top)));
    expect(rows.size).toBe(3);
    for (const b of boxes) {
      expect(b.height).toBeGreaterThanOrEqual(28);
      expect(b.width).toBeGreaterThanOrEqual(60);
    }
    const host = await page.locator('.region-screen').boundingBox();
    const last = boxes[boxes.length - 1]!;
    expect(last.bottom).toBeLessThanOrEqual(host!.y + host!.height);
    for (const id of ['layer-reset', 'layer-copy', 'layer-paste', 'setup-layer-F']) await expect(page.getByTestId(id)).toBeInViewport();
    // The channel list fits too.
    await page.getByTestId('layer-slot').first().click();
    const pick = await page.locator('.lp-ch[data-ch="48"]').boundingBox();
    expect(pick!.y + pick!.height).toBeLessThanOrEqual(host!.y + host!.height);
    expect(pick!.height).toBeGreaterThanOrEqual(16);
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)).toBe(true);
  });
}
