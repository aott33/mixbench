// The two knob panels beside the screen follow the desk's layout: on the left the
// knobs step down and to the right (Preamp, HPF, Gate, Comp) with their In keys to the
// left and labels to the right; on the right Width, Freq and Gain step down and to the
// left with labels to the left and the band keys in a column at the right. Lit In keys
// are green, the selected band amber, and nothing overlaps at either window size.
import { expect, test, type Locator, type Page } from '@playwright/test';

type Foh = { store: { get(): { ui: { tab: string }; mix: { channels: { pan: number; peq: { on: boolean } }[] } } } };
const state = (page: Page) => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get());

async function open(page: Page, size = { width: 1366, height: 768 }): Promise<void> {
  await page.setViewportSize(size);
  await page.goto('/');
  await page.getByText('Try test signals').click();
  await expect(page.locator('.welcome')).toHaveCount(0);
}

type Box = { x: number; y: number; width: number; height: number; right: number; bottom: number; cx: number; cy: number };
async function box(l: Locator): Promise<Box> {
  const b = await l.boundingBox();
  if (!b) throw new Error('not visible');
  return { ...b, right: b.x + b.width, bottom: b.y + b.height, cx: b.x + b.width / 2, cy: b.y + b.height / 2 };
}

const knob = (page: Page, param: string): Locator => page.locator(`.kpanel .knob[data-param="${param}"] canvas, .kp .knob[data-param="${param}"] canvas`);
const bg = (l: Locator): Promise<string> => l.evaluate((el) => getComputedStyle(el).backgroundColor);

const LEFT_ORDER = ['preamp.gain', 'hpf.freq', 'gate.threshold', 'comp.threshold'];
const RIGHT_ORDER = ['peq.1.q', 'peq.1.freq', 'peq.1.gain'];
const IN_KEYS: Array<[string, string]> = [
  ['hpf.on', 'hpf.freq'],
  ['gate.on', 'gate.threshold'],
  ['comp.on', 'comp.threshold'],
  ['peq.on', 'peq.1.q'],
];

for (const size of [
  { width: 1366, height: 768 },
  { width: 1920, height: 1080 },
]) {
  test(`knobs, keys and labels sit as on the desk at ${size.width}x${size.height}`, async ({ page }) => {
    await open(page, size);
    const left = page.getByTestId('chan-panel');
    const right = page.getByTestId('eq-panel');

    // Left panel: Preamp, HPF, Gate, Comp step down and to the right.
    const lk: Box[] = [];
    for (const p of LEFT_ORDER) lk.push(await box(knob(page, p)));
    for (let i = 1; i < lk.length; i++) {
      expect(lk[i]!.cy, `${LEFT_ORDER[i]} below ${LEFT_ORDER[i - 1]}`).toBeGreaterThan(lk[i - 1]!.cy + 20);
      expect(lk[i]!.cx, `${LEFT_ORDER[i]} not left of ${LEFT_ORDER[i - 1]}`).toBeGreaterThanOrEqual(lk[i - 1]!.cx - 0.5);
    }
    expect(lk[3]!.cx).toBeGreaterThan(lk[0]!.cx + 30);
    // Right panel: Width, Freq, Gain step down and to the left.
    const rk: Box[] = [];
    for (const p of RIGHT_ORDER) rk.push(await box(knob(page, p)));
    for (let i = 1; i < rk.length; i++) expect(rk[i]!.cy, `${RIGHT_ORDER[i]} below ${RIGHT_ORDER[i - 1]}`).toBeGreaterThan(rk[i - 1]!.cy + 40);
    expect(rk[2]!.cx).toBeLessThan(rk[0]!.cx - 10);

    // One knob diameter for the seven block knobs; Pan is the smaller knob, as on the desk.
    const diameters = [...lk, ...rk].map((b) => b.width);
    expect(Math.max(...diameters) - Math.min(...diameters), `knob diameters ${diameters.join(',')}`).toBeLessThanOrEqual(1);
    expect(Math.min(...diameters)).toBeGreaterThanOrEqual(37);
    const pan = await box(knob(page, 'pan'));
    expect(pan.width).toBeLessThan(diameters[0]!);
    expect(pan.cy).toBeGreaterThan(lk[3]!.bottom);

    // In keys: one size, each to the left of its knob and on its centre line; the PEQ In
    // key sits between Width and Freq, as on the desk.
    const keyW: number[] = [];
    for (const [key, k] of IN_KEYS) {
      const kb = await box(page.locator(`.cp-key[data-param="${key}"]`));
      const knb = await box(knob(page, k));
      keyW.push(kb.width);
      expect(kb.right, `${key} left of its knob`).toBeLessThanOrEqual(knb.x);
      if (key === 'peq.on') {
        expect(kb.cy, 'PEQ In below Width').toBeGreaterThan(rk[0]!.cy);
        expect(kb.cy, 'PEQ In above Freq').toBeLessThan(rk[1]!.cy);
      } else {
        expect(Math.abs(kb.cy - knb.cy), `${key} on the knob's centre line`).toBeLessThanOrEqual(1.5);
      }
    }
    expect(Math.max(...keyW) - Math.min(...keyW)).toBeLessThanOrEqual(1);

    // Labels: right of the knobs on the left panel, left of them on the right panel.
    const names = (panel: Locator) => panel.locator('.kp-name');
    expect(await names(left).allTextContents()).toEqual(['Preamp', 'HPF', 'Gate', 'Comp', 'Pan']);
    expect(await names(right).allTextContents()).toEqual(['Width', 'Freq', 'Gain']);
    expect(await left.locator('.kp-sub').allTextContents()).toEqual(['Gain', 'Freq', 'Thres', 'Thres']);
    for (let i = 0; i < 4; i++) {
      const nb = await box(names(left).nth(i));
      expect(nb.x, `left label ${i} right of its knob`).toBeGreaterThanOrEqual(lk[i]!.right - 1);
      const vb = await box(left.locator('.knob-readout').nth(i));
      expect(vb.x, `left value ${i} right of its knob`).toBeGreaterThanOrEqual(lk[i]!.right - 1);
      expect(vb.y, `left value ${i} under its label`).toBeGreaterThan(nb.bottom - 1);
    }
    for (let i = 0; i < 3; i++) {
      const nb = await box(names(right).nth(i));
      expect(nb.right, `right label ${i} left of its knob`).toBeLessThanOrEqual(rk[i]!.x + 1);
      const vb = await box(right.locator('.knob-readout').nth(i));
      expect(vb.right, `right value ${i} left of its knob`).toBeLessThanOrEqual(rk[i]!.x + 1);
    }

    // Band keys: a column at the right, HF at the top, LF stepped down and to the left.
    const bands = right.locator('.ep-band');
    expect(await bands.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).toEqual(['HF band', 'HM band', 'LM band', 'LF band']);
    expect(await right.locator('.kp-cap').allTextContents()).toEqual(['In', 'Pk', 'HF', 'HM', 'LM', 'LF']);
    const bb: Box[] = [];
    for (let i = 0; i < 4; i++) bb.push(await box(bands.nth(i)));
    for (let i = 1; i < 4; i++) expect(bb[i]!.y, `band key ${i} below ${i - 1}`).toBeGreaterThan(bb[i - 1]!.bottom);
    for (let i = 0; i < 3; i++) expect(bb[i]!.x, `band key ${i} right of the knobs`).toBeGreaterThan(rk[0]!.right);
    expect(bb[3]!.cx).toBeLessThan(bb[2]!.cx);
    expect(Math.abs(bb[0]!.cx - bb[2]!.cx)).toBeLessThanOrEqual(3);

    // Lit colours as on the desk: In keys green, the selected band amber (polled: keys fade in over 60 ms).
    const hpfIn = page.locator('.cp-key[data-param="hpf.on"]');
    await hpfIn.click();
    await expect(hpfIn).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => bg(hpfIn)).toBe('rgb(70, 167, 88)');
    await expect(page.locator('.cp-key[data-param="peq.on"]')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => bg(page.locator('.cp-key[data-param="peq.on"]'))).toBe('rgb(70, 167, 88)');
    await expect(bands.nth(2)).toHaveAttribute('aria-pressed', 'true'); // LM: the starting band
    await expect.poll(() => bg(bands.nth(2))).toBe('rgb(242, 165, 65)');
    await expect.poll(() => bg(bands.nth(0))).not.toBe('rgb(242, 165, 65)');
    await bands.nth(0).click();
    await expect.poll(() => bg(bands.nth(0))).toBe('rgb(242, 165, 65)');
    await expect.poll(() => bg(bands.nth(2))).not.toBe('rgb(242, 165, 65)');
    await expect(knob(page, 'peq.3.freq')).toHaveCount(1);

    // Nothing overlaps: keys, knobs, lamps and every piece of text, in both panels.
    for (const [name, panel] of [
      ['left', left],
      ['right', right],
    ] as const) {
      const parts = panel.locator('.cbtn, .learn-key, .kp-insert, .knob canvas, .cp-led, .kp-text');
      const n = await parts.count();
      expect(n).toBeGreaterThan(12);
      const boxes: Array<Box & { tag: string }> = [];
      for (let i = 0; i < n; i++) {
        const l = parts.nth(i);
        boxes.push({ ...(await box(l)), tag: `${await l.evaluate((e) => e.className.toString().split(' ')[0])}:${(await l.textContent())?.trim() ?? ''}` });
      }
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const a = boxes[i]!;
          const b = boxes[j]!;
          const overlap = a.x < b.right - 0.5 && b.x < a.right - 0.5 && a.y < b.bottom - 0.5 && b.y < a.bottom - 0.5;
          expect(overlap, `${name} panel: ${a.tag} overlaps ${b.tag}`).toBe(false);
        }
      }
      // Everything stays inside the panel.
      const pb = await box(panel.locator('xpath=..'));
      for (const b of boxes) {
        expect(b.x, `${name} ${b.tag} inside`).toBeGreaterThanOrEqual(pb.x);
        expect(b.right, `${name} ${b.tag} inside`).toBeLessThanOrEqual(pb.right + 0.5);
        expect(b.y, `${name} ${b.tag} inside`).toBeGreaterThanOrEqual(pb.y);
        expect(b.bottom, `${name} ${b.tag} inside`).toBeLessThanOrEqual(pb.bottom + 0.5);
      }
    }
    // Text never shrinks below 11 px.
    const minFont = await page.locator('.kp .kp-text').evaluateAll((els) => Math.min(...els.map((e) => parseFloat(getComputedStyle(e).fontSize))));
    expect(minFont).toBeGreaterThanOrEqual(11);
  });
}

test('the panels grow with the window and keep their proportions', async ({ page }) => {
  await open(page, { width: 1366, height: 768 });
  const small = await box(knob(page, 'preamp.gain'));
  const smallPanel = await box(page.getByTestId('chan-panel'));
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(100);
  const big = await box(knob(page, 'preamp.gain'));
  const bigPanel = await box(page.getByTestId('chan-panel'));
  expect(big.width).toBeGreaterThan(small.width + 10);
  expect(bigPanel.width / smallPanel.width).toBeCloseTo(big.width / small.width, 0);
});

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
  // Pan lamps: L lit after the wheel panned left, the centre lamp off.
  await expect.poll(async () => (await state(page)).mix.channels[0]!.pan).toBeLessThan(0);
  await expect(page.locator('.region-chan .cp-led[aria-label="Panned left"]')).toHaveClass(/is-on/);
  await expect(page.locator('.region-chan .cp-led[aria-label="Centred"]')).not.toHaveClass(/is-on/);
  await expect(page.locator('.region-chan .cp-led[aria-label="Panned right"]')).not.toHaveClass(/is-on/);
  // The PEQ In key beside the Width knob toggles the block.
  await page.locator('.region-eq .cp-key[data-param="peq.on"]').click();
  expect((await state(page)).mix.channels[0]!.peq.on).toBe(false);
  await expect(page.locator('.region-eq .cp-key[data-param="peq.on"]')).toHaveAttribute('aria-pressed', 'false');
  expect((await state(page)).ui.tab).toBe('peq');
  // Insert Active is on the desk but not in Mixbench: named, never lit, no tooltip.
  const insert = page.locator('.region-chan .kp-insert');
  await expect(insert).toHaveAttribute('aria-disabled', 'true');
  await expect(insert).toHaveAttribute('aria-label', 'Insert (not in Mixbench yet)');
  expect(await page.locator('.kp [title]').count()).toBe(0);
  // The Library key opens the library for the page shown.
  await page.getByTestId('lib-key').click();
  await expect(page.locator('[data-testid="library"] h2')).toHaveText('Library: PEQ');
});
