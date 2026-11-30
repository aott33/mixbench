// Layout: the page never scrolls, view modes resize the regions, V cycles them,
// and the PEQ/Comp graph can expand to fill the screen region.
import { expect, test, type Page } from '@playwright/test';

type ViewMode = 'balanced' | 'mix' | 'process';
type Foh = {
  store: {
    get(): { ui: { viewMode: ViewMode; tab: string; graphExpanded: boolean; selected: number; screen: string } };
    update(fn: (d: { ui: { viewMode: ViewMode; tab: string; graphExpanded: boolean; screen: string } }) => void): void;
  };
};
// Note: page.evaluate callbacks run in the browser, so each spells out window.__foh.

const MODES: ViewMode[] = ['balanced', 'mix', 'process'];
const SIZES = [
  { width: 1366, height: 768 },
  { width: 1920, height: 1080 },
];

async function open(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByText('Try test signals').click();
  await expect(page.locator('.welcome')).toHaveCount(0);
}

function pageMetrics() {
  const rect = (sel: string): number => Math.round(document.querySelector(sel)?.getBoundingClientRect().height ?? 0);
  return {
    scrollH: document.documentElement.scrollHeight,
    innerH: window.innerHeight,
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
    screen: rect('.region-screen'),
    surface: rect('.region-surface'),
    travel: rect('.strip .fader-travel'),
    mode: (window as unknown as { __foh: Foh }).__foh.store.get().ui.viewMode,
  };
}

/** Largest overflow (px) of any screen-body descendant past the screen region. */
function screenOverflowPx(): number {
  const region = document.querySelector('.region-screen')!.getBoundingClientRect();
  let worst = 0;
  for (const el of document.querySelectorAll('.screen-body *')) {
    const r = el.getBoundingClientRect();
    if (r.height === 0) continue;
    worst = Math.max(worst, r.bottom - region.bottom, r.right - region.right);
  }
  return Math.round(worst);
}

for (const size of SIZES) {
  test(`no page scroll at ${size.width}x${size.height} in every view mode and tab`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page);
    for (const mode of MODES) {
      for (const tab of ['preamp', 'hpf', 'gate', 'peq', 'comp', 'meters']) {
        await page.evaluate(
          ([m, t]) =>
            (window as unknown as { __foh: Foh }).__foh.store.update((d) => {
              d.ui.viewMode = m as ViewMode;
              d.ui.screen = t === 'meters' ? 'meters' : 'processing';
              if (t !== 'meters') d.ui.tab = t!;
            }),
          [mode, tab],
        );
        const m = await page.evaluate(pageMetrics);
        expect(m.scrollH, `${mode}/${tab} scrollHeight`).toBeLessThanOrEqual(m.innerH);
        expect(m.scrollW, `${mode}/${tab} scrollWidth`).toBeLessThanOrEqual(m.innerW);
        if (mode !== 'mix') expect(await page.evaluate(screenOverflowPx), `${mode}/${tab} screen content clipped`).toBe(0);
      }
      // Topbar content fits on one line (no hidden overflow).
      const tb = await page.locator('.topbar').evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
      expect(tb.scroll).toBeLessThanOrEqual(tb.client);
    }
  });
}

test('surface and fader throw are taller at 1080 than at 768, and mix mode is tallest', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await open(page);
  const at768 = await page.evaluate(pageMetrics);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(50);
  const at1080 = await page.evaluate(pageMetrics);
  expect(at1080.surface).toBeGreaterThan(at768.surface + 100);
  expect(at1080.travel).toBeGreaterThan(at768.travel + 50);
  expect(at1080.screen).toBeGreaterThan(at768.screen + 100);

  await page.keyboard.press('v'); // mix
  const mix = await page.evaluate(pageMetrics);
  expect(mix.mode).toBe('mix');
  expect(mix.surface).toBeGreaterThan(at1080.surface + 200);
  expect(mix.screen).toBeLessThan(80);
  await expect(page.getByTestId('screen-compact')).toBeVisible();
  await expect(page.getByTestId('screen-compact')).toContainText('Gain');

  await page.keyboard.press('v'); // process
  const proc = await page.evaluate(pageMetrics);
  expect(proc.mode).toBe('process');
  expect(proc.surface).toBeLessThan(at1080.surface);
  expect(proc.screen).toBeGreaterThan(at1080.screen + 100);
  expect(proc.travel).toBeGreaterThan(40);
});

test('V cycles view modes, the control follows, and the mode is remembered', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await open(page);
  const mode = (): Promise<ViewMode> => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get().ui.viewMode);
  expect(await mode()).toBe('balanced');
  await page.keyboard.press('v');
  expect(await mode()).toBe('mix');
  await expect(page.locator('.app')).toHaveClass(/mode-mix/);
  await expect(page.getByTestId('view-mode').locator('[data-mode=mix]')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('v');
  expect(await mode()).toBe('process');
  await page.keyboard.press('v');
  expect(await mode()).toBe('balanced');

  // Segmented control sets a mode directly; it survives a reload.
  await page.getByTestId('view-mode').locator('[data-mode=process]').click();
  expect(await mode()).toBe('process');
  // Fresh page: the autosaved mix (test signals) would otherwise come back and skip the welcome card.
  await page.evaluate(() => {
    (window as unknown as { __foh: { autosave: { stop(): void } } }).__foh.autosave.stop();
    localStorage.removeItem('mixbench.mix.v1');
  });
  await page.reload();
  await expect(page.locator('.app')).toHaveClass(/mode-process/);

  // V is ignored while typing in a text field.
  await page.getByText('Try test signals').click();
  await page.locator('.strip-name').first().dblclick();
  await page.keyboard.press('v');
  expect(await mode()).toBe('process');
  await page.keyboard.press('Escape');
});

test('meters and graphs redraw at their new size after a mode switch', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await open(page);
  await page.keyboard.press('r'); // PEQ tab
  const sizes = () =>
    page.evaluate(() => {
      const dpr = window.devicePixelRatio || 1;
      const check = (c: HTMLCanvasElement): [number, number, number, number] => {
        const r = c.getBoundingClientRect();
        return [c.width, Math.round(r.width * dpr), c.height, Math.round(r.height * dpr)];
      };
      return {
        meter: check(document.querySelector<HTMLCanvasElement>('.strip-meter-in canvas')!),
        graph: check(document.querySelector<HTMLCanvasElement>('.graph-wrap canvas.graph')!),
      };
    });
  const before = await sizes();
  await page.keyboard.press('v'); // mix: strips get much taller
  await page.waitForTimeout(100);
  const mix = await sizes();
  expect(mix.meter[2]).toBeGreaterThan(before.meter[2] + 100);
  expect(mix.meter[0]).toBe(mix.meter[1]);
  expect(mix.meter[2]).toBe(mix.meter[3]);
  await page.keyboard.press('v'); // process: graph gets taller
  await page.waitForTimeout(100);
  const proc = await sizes();
  expect(proc.graph[2]).toBeGreaterThan(before.graph[2] + 100);
  expect(proc.graph[0]).toBe(proc.graph[1]);
  expect(proc.graph[2]).toBe(proc.graph[3]);
});

test('PEQ graph expands with F, double-click and the corner button; Esc collapses', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await open(page);
  await page.keyboard.press('r'); // PEQ tab
  const expanded = (): Promise<boolean> => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get().ui.graphExpanded);
  const graphH = (): Promise<number> => page.locator('.graph-wrap').first().evaluate((el) => el.getBoundingClientRect().height);
  const screenH = await page.locator('.region-screen').evaluate((el) => el.getBoundingClientRect().height);
  const small = await graphH();

  await page.keyboard.press('f');
  expect(await expanded()).toBe(true);
  await expect(page.locator('.screen')).toHaveClass(/is-expanded/);
  await expect(page.getByTestId('chain')).toBeHidden();
  const big = await graphH();
  expect(big).toBeGreaterThan(small + 40); // chain column and the band columns are gone
  expect(big).toBeGreaterThan(screenH * 0.7);
  // Band values are shown compactly while the boxes are hidden.
  await expect(page.locator('.peq-legend')).toContainText('LF');
  expect(await page.evaluate(screenOverflowPx)).toBe(0);

  await page.keyboard.press('Escape');
  expect(await expanded()).toBe(false);
  expect(await graphH()).toBeCloseTo(small, 0);

  // Double-click on empty graph area (top-left corner, away from band points).
  const canvas = page.locator('.graph-wrap canvas.graph').first();
  await canvas.dblclick({ position: { x: 60, y: 20 } });
  expect(await expanded()).toBe(true);
  // Dragging a band still works at the new size: band 1 (LF, 100 Hz / 0 dB) moves down.
  const box = (await canvas.boundingBox())!;
  const pt = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('.graph-wrap canvas.graph')!;
    const w = c.clientWidth, h = c.clientHeight;
    const x0 = 30, x1 = w - 46, y0 = 8, y1 = h - 16; // PEQ_PAD in ui/screen/tab-peq.ts
    const t = Math.log(100 / 20) / Math.log(1000);
    return { x: x0 + t * (x1 - x0), y: y1 - 0.5 * (y1 - y0) };
  });
  await page.mouse.move(box.x + pt.x, box.y + pt.y);
  await page.mouse.down();
  await page.mouse.move(box.x + pt.x, box.y + pt.y + 40, { steps: 5 });
  await page.mouse.up();
  const gain = await page.evaluate(() => ((window as unknown as { __foh: Foh }).__foh.store.get() as unknown as { mix: { channels: { peq: { bands: { gainDb: number }[] } }[] } }).mix.channels[0]!.peq.bands[0]!.gainDb);
  expect(gain).toBeLessThan(-2);

  await page.getByTestId('graph-expand').click();
  expect(await expanded()).toBe(false);
  // Double-click on a band point resets gain instead of toggling.
  const pt2 = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('.graph-wrap canvas.graph')!;
    const g = ((window as unknown as { __foh: Foh }).__foh.store.get() as unknown as { mix: { channels: { peq: { bands: { gainDb: number }[] } }[] } }).mix.channels[0]!.peq.bands[0]!.gainDb;
    const w = c.clientWidth, h = c.clientHeight;
    const x0 = 30, x1 = w - 46, y0 = 8, y1 = h - 16; // PEQ_PAD in ui/screen/tab-peq.ts
    const t = Math.log(100 / 20) / Math.log(1000);
    return { x: x0 + t * (x1 - x0), y: y1 - ((g + 15) / 30) * (y1 - y0) };
  });
  await canvas.dblclick({ position: pt2 });
  expect(await expanded()).toBe(false);
  expect(await page.evaluate(() => ((window as unknown as { __foh: Foh }).__foh.store.get() as unknown as { mix: { channels: { peq: { bands: { gainDb: number }[] } }[] } }).mix.channels[0]!.peq.bands[0]!.gainDb)).toBe(0);
});

test('Comp graph expands and keeps the GR meter', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await open(page);
  await page.keyboard.press('t'); // Comp tab
  await page.keyboard.press('f');
  await expect(page.locator('.screen')).toHaveClass(/is-expanded/);
  await expect(page.locator('.comp-gr')).toBeVisible();
  await expect(page.locator('.comp-summary')).toContainText('Thr');
  expect(await page.evaluate(screenOverflowPx)).toBe(0);
  await page.locator('.graph-wrap canvas.graph').first().dblclick({ position: { x: 40, y: 40 } });
  expect(await page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get().ui.graphExpanded)).toBe(false);
  // F does nothing on tabs without an expandable graph.
  await page.keyboard.press('q');
  await page.keyboard.press('f');
  expect(await page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get().ui.graphExpanded)).toBe(false);
});
