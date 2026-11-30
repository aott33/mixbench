// Visual consistency: controls in a row share one height and centre line, labels are not cut, toasts sit under the top bar.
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

/** Rows to check: [row container, controls inside it].  */
const ROWS: Array<[string, string]> = [
  ['.topbar', '.tb-btn, .tb-seg, .tb-pafl'],
  ['.surface-row', '.arm-key, .softkey'],
  ['.screenkeys', '.skey'],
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
  const sel = '.strip-num, .strip-name, .vb-label, .chain-lbl, .softkey, .skey, .cbtn, .tg, .scr-ch-name, .knob-label, .mainmeter-title, .master-title';
  for (const e of document.querySelectorAll<HTMLElement>(sel)) {
    if (!e.checkVisibility()) continue;
    const text = (e.textContent ?? '').trim();
    if (text.length > 0 && text.length < 10 && e.scrollWidth > e.clientWidth) out.push(`${e.className.split(' ')[0]}: ${text}`);
  }
  return out;
}

/** Toast placement: top centre, 8 px under the top bar, never over it, newest first, at most 3. */
function toastPlacement(): { toasts: number; gap: number; offCentre: number; overBar: number; order: string[] } {
  const toasts = Array.from(document.querySelectorAll<HTMLElement>('.toast')).filter((t) => t.checkVisibility());
  const bar = document.querySelector<HTMLElement>('.region-topbar')!.getBoundingClientRect();
  if (toasts.length === 0) return { toasts: 0, gap: 0, offCentre: 0, overBar: 0, order: [] };
  const first = toasts[0]!.getBoundingClientRect();
  const gap = Math.round(first.top - bar.bottom);
  const offCentre = Math.round(Math.abs((first.left + first.right) / 2 - window.innerWidth / 2));
  const overBar = toasts.filter((t) => t.getBoundingClientRect().top < bar.bottom).length;
  const order = toasts.map((t) => (t.textContent ?? '').trim().slice(0, 12));
  return { toasts: toasts.length, gap, offCentre, overBar, order };
}

async function openWithBand(page: Page, size: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(size);
  await page.goto('/');
  await page.locator('.welcome-close').click();
  const files = WORSHIP_FILES.map((name, i) => ({ name, mimeType: 'audio/wav', buffer: sineWav(100 + i * 23, 0.5, 0.5) }));
  await page.getByTestId('load-files').setInputFiles(files);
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
        for (const must of ['.topbar', '.surface-row', '.screenkeys', '.master-pafl-row']) expect(rows, `${mode}/${tab}`).toContain(must);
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

  test(`Copy key matches the layer keys at ${size.width}x${size.height}`, async ({ page }) => {
    await openWithBand(page, size);
    for (const mode of ['balanced', 'process'] as const) {
      await setUi(page, mode, 'peq');
      await page.waitForTimeout(50);
      const r = await page.evaluate(() => {
        const copy = document.querySelector<HTMLElement>('.arm-key-copy')!.getBoundingClientRect();
        const layer = document.querySelector<HTMLElement>('.layer-key')!.getBoundingClientRect();
        return { dw: Math.abs(copy.width - layer.width), dl: Math.abs(copy.left - layer.left) };
      });
      expect(r.dw, `${mode}: width`).toBeLessThanOrEqual(1);
      expect(r.dl, `${mode}: left edge`).toBeLessThanOrEqual(1);
    }
  });

  test(`short labels are not cut with an ellipsis at ${size.width}x${size.height}`, async ({ page }) => {
    await openWithBand(page, size);
    for (const mode of ['balanced', 'process'] as const) {
      for (const tab of ['peq', 'comp', 'preamp', 'gate', 'hpf']) {
        await setUi(page, mode, tab);
        await page.waitForTimeout(50);
        expect(await page.evaluate(truncatedLabels), `${mode}/${tab}`).toEqual([]);
      }
    }
  });

  test(`toasts sit top-centre under the top bar at ${size.width}x${size.height}`, async ({ page }) => {
    await openWithBand(page, size);
    // The load result and the persistent quiet-play tip (first Play) are both showing.
    await expect(page.getByTestId('toast').filter({ hasText: 'Loaded 24 stems' })).toBeVisible();
    await page.keyboard.press(' ');
    await expect(page.getByTestId('toast').filter({ hasText: 'Inputs start quiet' })).toBeVisible();
    for (const mode of ['balanced', 'process', 'mix'] as const) {
      await setUi(page, mode, 'peq');
      await page.waitForTimeout(300); // slide-in done
      const r = await page.evaluate(toastPlacement);
      expect(r.toasts, mode).toBeGreaterThanOrEqual(2);
      expect(r.toasts, mode).toBeLessThanOrEqual(3);
      expect(r.gap, `${mode}: 8 px under the top bar`).toBe(8);
      expect(r.offCentre, `${mode}: centred`).toBeLessThanOrEqual(1);
      expect(r.overBar, `${mode}: none over the top bar`).toBe(0);
      expect(r.order[0], `${mode}: newest on top`).toContain('Inputs');
    }
    // The tip's action still works from where the toast sits.
    await setUi(page, 'balanced', 'peq');
    await page.getByTestId('toast').filter({ hasText: 'Inputs start quiet' }).getByRole('button', { name: 'Show me' }).click();
    await expect(page.getByTestId('toast').filter({ hasText: 'Inputs start quiet' })).toHaveCount(0);
  });
}

test('screen key labels fit their keys at 1100x720', async ({ page }) => {
  await openWithBand(page, { width: 1100, height: 720 });
  for (const mode of ['balanced', 'process'] as const) {
    await setUi(page, mode, 'peq');
    await page.waitForTimeout(50);
    const screenRow: Array<[string, string]> = [['.screenkeys', '.skey']];
    const reports = await page.evaluate(measureRows, screenRow);
    expect(reports.map((r) => r.row), mode).toContain('.screenkeys');
    for (const r of reports) expect(r.truncated, `${mode} truncated labels`).toEqual([]);
    const cut = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>('.skey'))
        .filter((e) => e.scrollWidth > e.clientWidth)
        .map((e) => e.textContent),
    );
    expect(cut, mode).toEqual([]);
  }
});

test('the top bar keys read the shared control tokens', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.locator('.welcome-close').click();
  const look = (sel: string) =>
    page.locator(sel).first().evaluate((el) => {
      const cs = getComputedStyle(el);
      return { h: el.getBoundingClientRect().height, radius: cs.borderTopLeftRadius, bg: cs.backgroundImage.includes('svg') };
    });
  const songs = await look('[data-testid=songs-open]');
  const more = await look('[data-testid=more-menu]');
  const bell = await look('[data-testid=bell]');
  expect(more.bg, 'More has a chevron').toBe(true);
  expect(songs.h).toBe(more.h);
  expect(bell.h).toBe(more.h);
  expect(songs.radius).toBe(more.radius);
  expect(bell.radius).toBe(more.radius);
});
