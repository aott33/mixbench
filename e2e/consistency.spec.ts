// Visual consistency: every key, button, select and segmented control in a row
// is the same height and sits on the same centre line; short labels are never
// cut with an ellipsis; toasts never cover the touchscreen or the knob panels.
import { expect, test, type Page } from '@playwright/test';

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

const WORSHIP_FILES = [
  '01_Kick.wav', '02_Snare.wav', '03_Toms.wav', '04_OverheadsL.wav', '05_OverheadsR.wav', '06_Bass.wav',
  '07_AcGtr.wav', '08_Perc.wav', '09_ElecGtr1.wav', '10_ElecGtr2.wav', '11_ElecGtr3.wav', '12_SynthBass.wav',
  '13_Piano_DI.wav', '14_Synth.wav', '15_Tracks.wav', '16_LeadVox.wav', '17_BackingVox1.wav', '18_BackingVox2.wav',
  '19_BackingVox3.wav', '20_MC.wav', '21_Headset.wav', '22_HiHat.wav', '23_Room.wav', '24_Click.wav',
];

type ViewMode = 'balanced' | 'mix' | 'process';
type Foh = {
  store: {
    get(): { mix: { channels: { source: string }[] } };
    update(fn: (d: { ui: { viewMode: ViewMode; tab: string; selected: number; screen: string } }) => void): void;
  };
};

const SIZES = [
  { width: 1366, height: 768 },
  { width: 1920, height: 1080 },
];

/** Rows to check: [row container, controls inside it]. Nested keys (Clear inside the PAFL chip) are left out. */
const ROWS: Array<[string, string]> = [
  ['.topbar', '.tb-btn:not(.tb-pafl-clear), .tb-select, .tb-seg, .tb-pafl'],
  ['.surface-row', '.arm-key, .softkey, .meter-seg'],
  ['.screenkeys', '.skey'],
  ['.ep-bands', '.ep-band'],
  ['.peq-types', '.peq-type'],
  ['.blk-head', '.tg, .blk-reset'],
  ['.master-pafl-row', '.master-pafl, .master-additive'],
];

interface RowReport {
  row: string;
  n: number;
  heights: number[];
  centres: number[];
  truncated: string[];
}

function measureRows(rows: Array<[string, string]>): RowReport[] {
  const out: RowReport[] = [];
  for (const [rowSel, ctlSel] of rows) {
    for (const row of document.querySelectorAll<HTMLElement>(rowSel)) {
      if (!row.checkVisibility()) continue;
      const els = Array.from(row.querySelectorAll<HTMLElement>(ctlSel)).filter((e) => e.checkVisibility());
      if (els.length < 2) continue;
      const heights = els.map((e) => Math.round(e.getBoundingClientRect().height * 10) / 10);
      const centres = els.map((e) => {
        const r = e.getBoundingClientRect();
        return Math.round((r.top + r.height / 2) * 10) / 10;
      });
      const truncated: string[] = [];
      for (const e of els) {
        const text = (e.textContent ?? '').trim();
        if (text.length > 0 && text.length < 10 && e.scrollWidth > e.clientWidth) truncated.push(`${e.className}: ${text}`);
      }
      out.push({ row: rowSel, n: els.length, heights, centres, truncated });
    }
  }
  return out;
}

/** Labels that must not be cut when they are short enough to fit. */
function truncatedLabels(): string[] {
  const out: string[] = [];
  const sel = '.strip-name, .vb-label, .chain-lbl, .softkey, .skey, .cbtn, .tg, .scr-ch-name, .knob-label, .mainmeter-title, .master-title';
  for (const e of document.querySelectorAll<HTMLElement>(sel)) {
    if (!e.checkVisibility()) continue;
    const text = (e.textContent ?? '').trim();
    if (text.length > 0 && text.length < 10 && e.scrollWidth > e.clientWidth) out.push(`${e.className.split(' ')[0]}: ${text}`);
  }
  return out;
}

function toastOverlaps(): { toasts: number; overlaps: string[]; offAnchor: number } {
  const stack = document.querySelector('.toast-stack');
  const toasts = Array.from(document.querySelectorAll<HTMLElement>('.toast')).filter((t) => t.checkVisibility());
  const overlaps: string[] = [];
  if (!stack || toasts.length === 0) return { toasts: 0, overlaps, offAnchor: 0 };
  // The first toast sits on the screen-key row, or on the top edge of the surface in mix view.
  const keys = document.querySelector<HTMLElement>('.region-screenkeys');
  const anchor = keys && keys.checkVisibility() ? keys : document.querySelector<HTMLElement>('.region-surface')!;
  const a = anchor.getBoundingClientRect();
  const first = toasts[0]!.getBoundingClientRect();
  const offAnchor = Math.max(0, a.top - first.top, first.top - (a.top + 12));
  for (const sel of ['.region-screen', '.region-chan', '.region-right', '.region-master']) {
    const region = document.querySelector<HTMLElement>(sel);
    if (!region || !region.checkVisibility()) continue;
    const r = region.getBoundingClientRect();
    for (const t of toasts) {
      const b = t.getBoundingClientRect();
      if (b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top) overlaps.push(`${sel} x toast "${(t.textContent ?? '').trim().slice(0, 30)}"`);
    }
  }
  return { toasts: toasts.length, overlaps, offAnchor: Math.round(offAnchor) };
}

async function openWithBand(page: Page, size: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(size);
  await page.goto('/');
  const files = WORSHIP_FILES.map((name, i) => ({ name, mimeType: 'audio/wav', buffer: sineWav(100 + i * 23, 0.5, 0.5) }));
  await page.getByTestId('welcome-files').setInputFiles(files);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get().mix.channels.filter((c) => c.source === 'stem').length))
    .toBe(24);
}

const setUi = (page: Page, mode: ViewMode, tab: string): Promise<void> =>
  page.evaluate(
    ([m, t]) =>
      (window as unknown as { __foh: Foh }).__foh.store.update((d) => {
        d.ui.viewMode = m as ViewMode;
        d.ui.tab = t!;
        d.ui.screen = 'processing';
        d.ui.selected = 15;
      }),
    [mode, tab],
  );

for (const size of SIZES) {
  test(`controls in each row share one height and centre line at ${size.width}x${size.height}`, async ({ page }) => {
    await openWithBand(page, size);
    // A lit PAFL shows the top bar chip, so it is checked against the other bar controls.
    await page.locator('.strip[data-strip="0"] .strip-pafl').click();
    await expect(page.getByTestId('pafl-chip')).toBeVisible();
    for (const mode of ['balanced', 'process'] as const) {
      for (const tab of ['peq', 'comp', 'preamp']) {
        await setUi(page, mode, tab);
        await page.waitForTimeout(50);
        const reports = await page.evaluate(measureRows, ROWS);
        const rows = reports.map((r) => r.row);
        for (const must of ['.topbar', '.surface-row', '.screenkeys', '.ep-bands', '.master-pafl-row']) expect(rows, `${mode}/${tab}`).toContain(must);
        if (tab === 'peq') expect(rows).toContain('.peq-types');
        if (tab === 'comp') expect(rows).toContain('.blk-head');
        for (const r of reports) {
          const label = `${mode}/${tab} ${r.row} (${r.n} controls)`;
          const hMin = Math.min(...r.heights);
          const hMax = Math.max(...r.heights);
          expect(hMax - hMin, `${label} heights ${r.heights.join(',')}`).toBeLessThanOrEqual(1);
          const cMin = Math.min(...r.centres);
          const cMax = Math.max(...r.centres);
          expect(cMax - cMin, `${label} centres ${r.centres.join(',')}`).toBeLessThanOrEqual(1);
          expect(r.truncated, `${label} truncated labels`).toEqual([]);
        }
      }
    }
  });

  test(`short labels are not cut with an ellipsis at ${size.width}x${size.height}`, async ({ page }) => {
    await openWithBand(page, size);
    for (const tab of ['peq', 'comp', 'preamp', 'gate', 'hpf']) {
      await setUi(page, 'balanced', tab);
      await page.waitForTimeout(50);
      expect(await page.evaluate(truncatedLabels), `balanced/${tab}`).toEqual([]);
    }
  });

  test(`toasts never cover the touchscreen, knob panels or master strip at ${size.width}x${size.height}`, async ({ page }) => {
    await openWithBand(page, size);
    // The load result and the persistent quiet-play tip (first Play) are both showing.
    await expect(page.getByTestId('toast').filter({ hasText: 'Loaded 24 stems' })).toBeVisible();
    await page.keyboard.press(' ');
    await expect(page.getByTestId('toast').filter({ hasText: 'Inputs arrive quiet' })).toBeVisible();
    for (const mode of ['balanced', 'process', 'mix'] as const) {
      await setUi(page, mode, 'peq');
      await page.waitForTimeout(80);
      const r = await page.evaluate(toastOverlaps);
      expect(r.toasts, mode).toBeGreaterThanOrEqual(2);
      expect(r.overlaps, mode).toEqual([]);
      expect(r.offAnchor, `${mode}: first toast sits on its anchor row`).toBe(0);
    }
    // The tip's action still works from where the toast sits.
    await setUi(page, 'balanced', 'peq');
    await page.getByTestId('toast').filter({ hasText: 'Inputs arrive quiet' }).getByRole('button', { name: 'Show me' }).click();
    await expect(page.getByTestId('toast').filter({ hasText: 'Inputs arrive quiet' })).toHaveCount(0);
  });
}

test('the top bar select and More menu read the shared control tokens', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.locator('.welcome-close').click();
  const look = (sel: string) =>
    page.locator(sel).first().evaluate((el) => {
      const cs = getComputedStyle(el);
      return { h: el.getBoundingClientRect().height, radius: cs.borderTopLeftRadius, border: cs.borderTopColor, appearance: cs.appearance, bg: cs.backgroundImage.includes('svg') };
    });
  const select = await look('.tb-select');
  const more = await look('[data-testid=more-menu]');
  const load = await look('[data-testid=export-mix]');
  expect(select.appearance).toBe('none');
  expect(select.bg, 'select has its own chevron').toBe(true);
  expect(more.bg, 'More has the same chevron').toBe(true);
  expect(select.h).toBe(load.h);
  expect(more.h).toBe(load.h);
  expect(select.radius).toBe(load.radius);
  expect(select.border).toBe(load.border);
});
