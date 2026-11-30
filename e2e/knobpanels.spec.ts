// The two knob panels beside the screen are one design: the same knob diameter, In
// key size, label and value typography, insets and ? key placement, with every In
// key to the left of its knob and the lamps to the right, as on the desk.
import { expect, test, type Locator, type Page } from '@playwright/test';

type Foh = { store: { get(): { ui: { tab: string }; mix: { channels: { pan: number; peq: { on: boolean } }[] } } } };
const state = (page: Page) => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get());

async function open(page: Page, size = { width: 1366, height: 768 }): Promise<void> {
  await page.setViewportSize(size);
  await page.goto('/');
  await page.getByText('Try test signals').click();
  await expect(page.locator('.welcome')).toHaveCount(0);
}

async function box(l: Locator): Promise<{ x: number; y: number; width: number; height: number; right: number; bottom: number; cy: number }> {
  const b = await l.boundingBox();
  if (!b) throw new Error('not visible');
  return { ...b, right: b.x + b.width, bottom: b.y + b.height, cy: b.y + b.height / 2 };
}

for (const size of [
  { width: 1366, height: 768 },
  { width: 1920, height: 1080 },
]) {
  test(`both panels share one knob row at ${size.width}x${size.height}`, async ({ page }) => {
    await open(page, size);
    const left = page.getByTestId('chan-panel');
    const right = page.getByTestId('eq-panel');

    // Knob diameter.
    const diameters: number[] = [];
    for (const panel of [left, right]) {
      const canvases = panel.locator('.knob canvas');
      for (let i = 0; i < (await canvases.count()); i++) diameters.push((await box(canvases.nth(i))).width);
    }
    expect(diameters.length).toBe(8);
    expect(Math.max(...diameters) - Math.min(...diameters), `knob diameters ${diameters.join(',')}`).toBeLessThanOrEqual(1);
    expect(Math.min(...diameters)).toBeGreaterThanOrEqual(38);

    // In keys: one size, each to the left of its knob and on its centre line.
    const inKeys = page.locator('.kpanel .cp-key');
    await expect(inKeys).toHaveCount(4);
    const keyW: number[] = [];
    const keyH: number[] = [];
    for (let i = 0; i < 4; i++) {
      const k = inKeys.nth(i);
      const kb = await box(k);
      keyW.push(kb.width);
      keyH.push(kb.height);
      const knob = await box(k.locator('xpath=ancestor::div[@class="kr-row"]').locator('.knob canvas'));
      expect(kb.right, `In key ${i} left of its knob`).toBeLessThanOrEqual(knob.x);
      expect(Math.abs(kb.cy - knob.cy), `In key ${i} on the knob's centre line`).toBeLessThanOrEqual(1);
    }
    expect(Math.max(...keyW) - Math.min(...keyW)).toBeLessThanOrEqual(1);
    expect(Math.max(...keyH) - Math.min(...keyH)).toBeLessThanOrEqual(1);

    // Lamps sit right of their knob.
    const lamps = page.locator('.kpanel .cp-led');
    for (let i = 0; i < (await lamps.count()); i++) {
      const l = lamps.nth(i);
      const lb = await box(l);
      const knob = await box(l.locator('xpath=ancestor::div[@class="kr-row"]').locator('.knob canvas'));
      expect(lb.x, `lamp ${i} right of its knob`).toBeGreaterThanOrEqual(knob.right);
    }

    // Typography: label and value read the same in both panels.
    const look = (l: Locator) =>
      l.first().evaluate((el) => {
        const s = getComputedStyle(el);
        return [s.fontSize, s.lineHeight, s.fontFamily, s.textTransform, s.letterSpacing].join('|');
      });
    expect(await look(left.locator('.knob-label'))).toBe(await look(right.locator('.knob-label')));
    expect(await look(left.locator('.knob-readout'))).toBe(await look(right.locator('.knob-readout')));

    // Insets: 12 px left and right in both panels; the ? key in the bottom-right corner of each.
    const lp = await box(left);
    const rp = await box(right);
    const lRow = await box(left.locator('.kr-row').first());
    const rBody = await box(right.locator('.kr-body'));
    const lib = await box(left.locator('[data-testid=lib-key]'));
    for (const [name, inset] of [
      ['left panel left', lRow.x - lp.x],
      ['left panel right', lp.right - lRow.right],
      ['library left', lib.x - lp.x],
      ['library right', lp.right - lib.right],
      ['right panel left', rBody.x - rp.x],
      ['right panel right', rp.right - rBody.right],
    ] as const) {
      expect(Math.abs(inset - 12), `${name} inset ${inset}`).toBeLessThanOrEqual(1);
    }
    const lLearn = await box(left.locator('.learn-key'));
    const rLearn = await box(right.locator('.learn-key'));
    expect(Math.abs(lp.right - lLearn.right - (rp.right - rLearn.right))).toBeLessThanOrEqual(1);
    expect(Math.abs(lp.bottom - lLearn.bottom - (rp.bottom - rLearn.bottom))).toBeLessThanOrEqual(1);
    expect(lp.bottom - lLearn.bottom).toBeGreaterThanOrEqual(3);

    // Same row pitch in both panels.
    const pitch = async (panel: Locator): Promise<number> => (await box(panel.locator('.kr-row').nth(1))).y - (await box(panel.locator('.kr-row').nth(0))).y;
    expect(Math.abs((await pitch(left)) - (await pitch(right)))).toBeLessThanOrEqual(1);

    // Order on the desk: Library, Gain, HPF, Gate, Comp, Pan; Width, Freq, Gain; band keys HF..LF.
    expect(await left.locator('.knob-label').allTextContents()).toEqual(['Gain', 'HPF', 'Gate Thr', 'Comp Thr', 'Pan']);
    expect(await right.locator('.knob-label').allTextContents()).toEqual(['Width', 'Freq', 'Gain']);
    expect(await right.locator('.ep-band').allTextContents()).toEqual(['HF', 'HM', 'LM', 'LF']);
    expect((await box(left.locator('[data-testid=lib-key]'))).bottom).toBeLessThanOrEqual(lRow.y);
    // Nothing is clipped at the bottom of either panel.
    const lLast = await box(left.locator('.kr-row').last());
    expect(lLast.bottom).toBeLessThanOrEqual(lp.bottom);
    expect((await box(right.locator('.ep-band').last())).bottom).toBeLessThanOrEqual(rp.bottom);
  });
}

test('the left panel ? key follows the page or the Pan knob; lamps and keys keep working', async ({ page }) => {
  await open(page);
  const learn = page.getByTestId('chan-panel').locator('.learn-key');
  await expect(learn).toHaveAttribute('data-learn', 'preamp');
  await page.keyboard.press('e');
  await expect(learn).toHaveAttribute('data-learn', 'gate');
  await page.keyboard.press('r'); // PEQ: not a left-panel block, so the key keeps Gate
  await expect(learn).toHaveAttribute('data-learn', 'gate');
  await page.locator('.region-chan .knob[data-param="pan"]').hover();
  await page.mouse.wheel(0, 100);
  await expect(learn).toHaveAttribute('data-learn', 'pan');
  await learn.click();
  await expect(page.getByTestId('learn-card')).toHaveAttribute('data-card', 'pan');
  await page.keyboard.press('Escape');
  // Pan lamps: L lit after the wheel panned left.
  await expect.poll(async () => (await state(page)).mix.channels[0]!.pan).toBeLessThan(0);
  await expect(page.locator('.region-chan .cp-led[aria-label="Panned left"]')).toHaveClass(/is-on/);
  await expect(page.locator('.region-chan .cp-led[aria-label="Panned right"]')).not.toHaveClass(/is-on/);
  // The PEQ In key beside the Width knob toggles the block.
  await page.locator('.region-eq .cp-key[data-param="peq.on"]').click();
  expect((await state(page)).mix.channels[0]!.peq.on).toBe(false);
  await expect(page.locator('.region-eq .cp-key[data-param="peq.on"]')).toHaveAttribute('aria-pressed', 'false');
  expect((await state(page)).ui.tab).toBe('peq');
  // No tooltips anywhere on the panels.
  expect(await page.locator('.kpanel [title]').count()).toBe(0);
});
