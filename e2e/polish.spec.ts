// Final polish guards at 1366x768: no native tooltips anywhere (the ? keys carry the
// detail), one header pattern for every dialog, pop-up and panel, symmetric insets in
// the PEQ knob panel, and nothing overlapping in the Main LR meter column.
import { expect, test, type Locator, type Page } from '@playwright/test';

/** Tiny generated 16-bit mono WAV (sine) so no audio files are committed. */
function sineWav(freq: number, seconds: number, amp: number, sr = 48000): Buffer {
  const n = Math.floor(seconds * sr);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / sr) * amp * 32767), 44 + i * 2);
  return buf;
}

type Foh = { store: { update(fn: (d: { ui: { screen: string; viewMode: string; tab: string } }) => void): void } };

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await expect(page.locator('.welcome')).toBeVisible();
}

async function loadStems(page: Page): Promise<void> {
  await page.getByTestId('load-files').setInputFiles([
    { name: '01_Kick.wav', mimeType: 'audio/wav', buffer: sineWav(60, 1, 0.9) },
    { name: '02_Bass.wav', mimeType: 'audio/wav', buffer: sineWav(110, 1, 0.6) },
    { name: '03_LeadVox.wav', mimeType: 'audio/wav', buffer: sineWav(440, 1, 0.5) },
  ]);
  await expect(page.getByTestId('toast').filter({ hasText: 'Loaded 3 stems' })).toBeVisible();
}

function setScreen(page: Page, screen: string): Promise<void> {
  return page.evaluate((s) => (window as unknown as { __foh: Foh }).__foh.store.update((d) => (d.ui.screen = s)), screen);
}

/** Native tooltips on the page right now: title attributes plus SVG <title> children. */
function tooltipCount(page: Page): Promise<number> {
  return page.evaluate(() => document.querySelectorAll('[title]').length + document.querySelectorAll('svg title').length);
}

test('no native tooltips on any page, dialog, pop-up or panel', async ({ page }) => {
  await open(page);
  expect(await tooltipCount(page), 'welcome').toBe(0);
  await page.locator('.welcome-close').click();
  await loadStems(page);

  for (const key of ['q', 'w', 'e', 'r', 't']) {
    await page.keyboard.press(key);
    expect(await tooltipCount(page), `page ${key}`).toBe(0);
  }
  // RTA on, PEQ graph expanded (the legend shows), then back.
  await page.keyboard.press('r');
  await page.getByTestId('rta-toggle').click();
  await page.keyboard.press('f');
  expect(await tooltipCount(page), 'expanded PEQ with RTA').toBe(0);
  await page.keyboard.press('Escape');
  await page.getByTestId('rta-toggle').click();

  for (const screen of ['meters', 'scenes', 'processing']) {
    await setScreen(page, screen);
    expect(await tooltipCount(page), screen).toBe(0);
  }
  for (const mode of ['mix', 'process', 'balanced']) {
    await page.evaluate((m) => (window as unknown as { __foh: Foh }).__foh.store.update((d) => (d.ui.viewMode = m)), mode);
    expect(await tooltipCount(page), `${mode} view`).toBe(0);
  }

  await page.getByTestId('songs-open').click();
  await expect(page.getByTestId('songs-dialog')).toBeVisible();
  expect(await tooltipCount(page), 'Songs dialog').toBe(0);
  await page.keyboard.press('Escape');

  await page.getByTestId('lib-key').click();
  await expect(page.getByTestId('library')).toBeVisible();
  expect(await tooltipCount(page), 'Library').toBe(0);
  await page.keyboard.press('Escape');

  await page.getByTestId('learn-open').click();
  await expect(page.getByTestId('course-close')).toBeVisible();
  expect(await tooltipCount(page), 'Learn panel').toBe(0);
  // The knob panel's ? key: the floating panel covers the PEQ page's own.
  await page.getByTestId('chan-panel').locator('.learn-key').click();
  await expect(page.getByTestId('learn-card')).toBeVisible();
  expect(await tooltipCount(page), 'Learn card').toBe(0);
  await page.keyboard.press('Escape');

  await page.getByTestId('more-menu').click();
  await expect(page.getByTestId('edit-mute-groups')).toBeVisible();
  expect(await tooltipCount(page), 'More menu').toBe(0);
  await page.getByTestId('edit-mute-groups').click();
  await expect(page.getByTestId('mutegroup-editor')).toBeVisible();
  expect(await tooltipCount(page), 'mute group editor').toBe(0);
  await page.keyboard.press('Escape');

  await page.getByTestId('bell').click();
  await expect(page.getByTestId('history')).toBeVisible();
  expect(await tooltipCount(page), 'messages').toBe(0);
  await page.keyboard.press('Escape');

  await page.keyboard.press('?');
  await expect(page.getByTestId('shortcuts')).toBeVisible();
  expect(await tooltipCount(page), 'shortcuts sheet').toBe(0);
  await page.keyboard.press('Escape');

  // Keys the desk has but Mixbench does not: named, not explained in a tooltip.
  await expect(page.locator('.mainmeter-talk')).toHaveAttribute('aria-label', 'Talk (not in Mixbench yet)');
  await expect(page.getByTestId('softkey-tap')).toHaveAttribute('aria-label', 'TAP (not in Mixbench yet)');
  await expect(page.locator('.chain-insert')).toHaveAttribute('aria-label', 'Insert (not in Mixbench yet)');
});

async function box(l: Locator): Promise<{ x: number; y: number; width: number; height: number; right: number; bottom: number }> {
  const b = await l.boundingBox();
  if (!b) throw new Error('not visible');
  return { ...b, right: b.x + b.width, bottom: b.y + b.height };
}

/** One header: 11 px bold uppercase dim title, 24 px close key, equal left and right insets. */
async function checkHeader(page: Page, scope: string): Promise<void> {
  const head = page.locator(`${scope} .phead`).first();
  await expect(head, scope).toBeVisible();
  const title = head.locator('.phead-title');
  const close = head.locator('.phead-key[aria-label="Close"]');
  await expect(close, `${scope} close key`).toBeVisible();
  const h = await box(head);
  const t = await box(title);
  const c = await box(close);
  expect(Math.abs(c.width - 24), `${scope} close width ${c.width}`).toBeLessThanOrEqual(1);
  expect(Math.abs(c.height - 24), `${scope} close height ${c.height}`).toBeLessThanOrEqual(1);
  const leftInset = t.x - h.x;
  const rightInset = h.right - c.right;
  expect(Math.abs(leftInset - 12), `${scope} left inset ${leftInset}`).toBeLessThanOrEqual(1);
  expect(Math.abs(rightInset - leftInset), `${scope} right inset ${rightInset} vs left ${leftInset}`).toBeLessThanOrEqual(1);
  // The key sits on the title's centre line.
  expect(Math.abs(c.y + c.height / 2 - (h.y + h.height / 2)), `${scope} close centred`).toBeLessThanOrEqual(1);
  const style = await title.evaluate((el) => {
    const s = getComputedStyle(el);
    return [s.fontSize, s.fontWeight, s.textTransform, s.letterSpacing];
  });
  expect(style, `${scope} title style`).toEqual(['11px', '700', 'uppercase', '0.88px']);
}

test('every dialog, pop-up and panel header shares one pattern', async ({ page }) => {
  await open(page);
  await checkHeader(page, '.welcome-card');
  await page.locator('.welcome-close').click();
  await loadStems(page);

  await page.getByTestId('songs-open').click();
  await checkHeader(page, '[data-testid="songs-dialog"]');
  await page.keyboard.press('Escape');

  await page.getByTestId('lib-key').click();
  await checkHeader(page, '[data-testid="library"]');
  await page.keyboard.press('Escape');

  await page.keyboard.press('?');
  await checkHeader(page, '[data-testid="shortcuts"]');
  await page.keyboard.press('Escape');

  await page.getByTestId('more-menu').click();
  await page.getByTestId('edit-mute-groups').click();
  await checkHeader(page, '[data-testid="mutegroup-editor"]');
  await page.keyboard.press('Escape');

  await page.getByTestId('bell').click();
  await checkHeader(page, '[data-testid="history"]');
  await page.getByTestId('history-close').click();
  await expect(page.getByTestId('history')).toBeHidden();

  await page.getByTestId('learn-open').click();
  await checkHeader(page, '[data-testid="course"]');
  await page.getByTestId('chan-panel').locator('.learn-key').click();
  await checkHeader(page, '[data-testid="learn-card"]');
  await page.keyboard.press('Escape');
  // The panel stays open: the EQ panel and Main LR column underneath keep their layout.
  await expect(page.getByTestId('course-close')).toBeVisible();
});

test('PEQ knob panel: equal left and right insets, band keys one width at the right inset', async ({ page }) => {
  await open(page);
  await page.locator('.welcome-close').click();
  await loadStems(page);
  await page.keyboard.press('r');
  const panel = page.locator('.eqpanel');
  const p = await box(panel);
  const body = await box(panel.locator('.kr-body'));
  const inset = body.x - p.x;
  expect(inset, 'left inset').toBeGreaterThanOrEqual(10);
  expect(Math.abs(p.right - body.right - inset), 'right inset').toBeLessThanOrEqual(1);
  const keys = panel.locator('.ep-band');
  await expect(keys).toHaveCount(4);
  await expect(keys.first()).toHaveText('HF');
  const widths: number[] = [];
  for (let i = 0; i < 4; i++) {
    const b = await box(keys.nth(i));
    widths.push(b.width);
    expect(Math.abs(p.right - b.right - inset), `band key ${i} right inset`).toBeLessThanOrEqual(1);
  }
  expect(Math.max(...widths) - Math.min(...widths), 'band key widths').toBeLessThanOrEqual(1);
  // The keys span the knob rows: HF level with the Width row, LF with the Gain row.
  const rows = panel.locator('.kr-row');
  expect(Math.abs((await box(keys.first())).y - (await box(rows.first())).y)).toBeLessThanOrEqual(1);
  expect(Math.abs((await box(keys.last())).bottom - (await box(rows.last())).bottom)).toBeLessThanOrEqual(1);
  // Knobs have a clear gap to the keys.
  const knob = await box(panel.locator('.knob canvas').first());
  expect((await box(keys.first())).x - knob.right).toBeGreaterThanOrEqual(6);
  // The ? key sits inside the same inset and clear of the border.
  const learn = await box(panel.locator('.kr-learn'));
  expect(Math.abs(p.right - learn.right - inset), 'learn key right inset').toBeLessThanOrEqual(1);
  expect(p.bottom - learn.bottom, 'learn key above the bottom border').toBeGreaterThanOrEqual(4);
  expect(learn.y, 'learn key below the keys').toBeGreaterThanOrEqual(body.bottom);
});

test('Main LR meter column: title, meter, lamp and Talk key never overlap or clip', async ({ page }) => {
  await open(page);
  await page.locator('.welcome-close').click();
  await loadStems(page);
  const col = page.locator('.mainmeter');
  await expect(col).toBeVisible();
  await expect(col.locator('.learn-key')).toHaveCount(0);
  const children = col.locator(':scope > *');
  const n = await children.count();
  expect(n).toBeGreaterThanOrEqual(4);
  const boxes = [];
  for (let i = 0; i < n; i++) boxes.push(await box(children.nth(i)));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      const overlap = a.x < b.right && b.x < a.right && a.y < b.bottom && b.y < a.bottom;
      expect(overlap, `child ${i} overlaps child ${j}`).toBe(false);
    }
  }
  const title = col.locator('.mainmeter-title');
  const clipped = await title.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  expect(clipped, 'title clipped').toBe(false);
});
