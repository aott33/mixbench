// Practice scenario and lesson setup state: a reload never brings back a practice mix, and while a
// scenario runs, scenes, New mix, Import and desk presets wait with a short toast.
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

type Ch = { name: string; source: string; stemId: string | null; fader: number; preamp: { gainDb: number }; hpf: { on: boolean; freq: number; slope: number } };
type St = { scenario: { id: string } | null; mix: { channels: Ch[] } };
type Foh = { store: { get(): St; update(fn: (d: St) => void): void } };
type Win = { __foh: Foh };

const state = (page: Page) => page.evaluate(() => (window as unknown as Win).__foh.store.get());
const stemGains = async (page: Page): Promise<number[]> =>
  (await state(page)).mix.channels.filter((c) => c.source === 'stem').map((c) => c.preamp.gainDb);
const savedMix = (page: Page) => page.evaluate(() => localStorage.getItem('mixbench.mix.v1') ?? '');
const PROGRESS_KEY = 'mixbench.course.v1';
const VOX1 = 15;

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.locator('.welcome-close').click();
  await expect(page.locator('.welcome')).toHaveCount(0);
}

async function loadBand(page: Page): Promise<void> {
  await page.getByTestId('load-files').setInputFiles([
    { name: '01_Kick.wav', mimeType: 'audio/wav', buffer: sineWav(60, 1, 0.9) },
    { name: '06_Bass.wav', mimeType: 'audio/wav', buffer: sineWav(110, 1, 0.9) },
    { name: '16_LeadVox.wav', mimeType: 'audio/wav', buffer: sineWav(440, 1, 0.5) },
  ]);
  await expect.poll(async () => (await state(page)).mix.channels.filter((c) => c.source === 'stem').length).toBe(3);
}

/** Start the thin-vocal scenario through the app's own controller module (the dev server serves it). */
async function startThinVocal(page: Page): Promise<void> {
  await page.evaluate(async (vox) => {
    const path = '/src/scenarios/controller.ts';
    const ctl = (await import(/* @vite-ignore */ path)) as {
      startScenario(store: unknown, spec: { state: unknown; setup?: (mix: St['mix']) => void }): void;
    };
    const store = (window as unknown as Win).__foh.store;
    const stemId = store.get().mix.channels[vox]!.stemId;
    ctl.startScenario(store, {
      state: { id: 'thin-vocal', origin: 'practice', target: vox, stemId, faults: [], room: null, seed: 1 },
      setup: (mix) => {
        mix.channels[vox]!.hpf = { on: true, freq: 250, slope: 24 };
      },
    });
  }, VOX1);
  await expect.poll(async () => (await state(page)).scenario?.id ?? null).toBe('thin-vocal');
}

test('a reload during "Read the meters" brings back the normal gain, not the hot one', async ({ page }) => {
  await page.addInitScript(
    ([k, v]) => {
      // Seed once: later reloads in this test keep what the app saved.
      if (!sessionStorage.getItem('seeded')) {
        localStorage.setItem(k!, v!);
        sessionStorage.setItem('seeded', '1');
      }
    },
    [PROGRESS_KEY, JSON.stringify({ v: 1, done: { 'l1-find-your-way': 'x', 'l1-faders-mute': 'x', 'l1-pafl': 'x' }, lesson: 'l1-meters' })],
  );
  await open(page);
  await loadBand(page);
  expect(await stemGains(page)).toEqual([0, 0, 0]);
  await page.getByTestId('learn-open').click();
  await expect(page.getByTestId('course-lesson-title')).toHaveText('4. Read the meters');
  expect((await stemGains(page)).filter((g) => g === 36)).toHaveLength(1);
  // The tech's own edit during the lesson is kept.
  await page.evaluate(() => (window as unknown as Win).__foh.store.update((d) => (d.mix.channels[0]!.fader = 0.4)));
  // Wait for a timed autosave too, so both the interval and pagehide paths are covered.
  await expect.poll(async () => (await savedMix(page)).includes('"fader":0.4'), { timeout: 8000 }).toBe(true);
  expect(await savedMix(page)).not.toContain('"gainDb":36');

  await page.reload();
  await expect.poll(async () => (await state(page)).mix.channels.filter((c) => c.source === 'stem').length).toBe(3);
  expect(await stemGains(page)).toEqual([0, 0, 0]);
  expect((await state(page)).mix.channels[0]!.fader).toBe(0.4);
  expect((await state(page)).scenario).toBeNull();
});

test('a reload during a scenario restores the user mix and no scenario', async ({ page }) => {
  await open(page);
  await loadBand(page);
  await page.evaluate((vox) => (window as unknown as Win).__foh.store.update((d) => (d.mix.channels[vox]!.fader = 0.6)), VOX1);
  await startThinVocal(page);
  expect((await state(page)).mix.channels[VOX1]!.hpf).toEqual({ on: true, freq: 250, slope: 24 });
  await page.evaluate((vox) => (window as unknown as Win).__foh.store.update((d) => (d.mix.channels[vox]!.fader = 0.2)), VOX1);
  await page.reload();
  await expect.poll(async () => (await state(page)).mix.channels.filter((c) => c.source === 'stem').length).toBe(3);
  const st = await state(page);
  expect(st.scenario).toBeNull();
  expect(st.mix.channels[VOX1]!.hpf.freq).not.toBe(250);
  expect(st.mix.channels[VOX1]!.fader).toBe(0.6);
  expect(await savedMix(page)).not.toContain('thin-vocal');
});

test('while a scenario runs, scenes, New mix and desk presets wait with a toast', async ({ page }) => {
  await open(page);
  await loadBand(page);
  await startThinVocal(page);
  const blockedToast = page.getByTestId('toast').filter({ hasText: 'Stop the practice first.' });

  await page.locator('.skey[data-key="scenes"]').click();
  await page.getByTestId('scene-store').click();
  await expect(blockedToast.first()).toBeVisible();
  await expect(page.getByTestId('scene-row')).toHaveCount(0);

  await page.getByTestId('more-menu').click();
  await page.getByTestId('new-mix').click();
  await expect(page.getByTestId('toast').filter({ hasText: 'Reset every channel' })).toHaveCount(0);
  expect((await state(page)).mix.channels[VOX1]!.hpf.freq).toBe(250);

  if (!(await page.getByTestId('preset-blank-48').isVisible())) await page.getByTestId('more-menu').click();
  await page.getByTestId('preset-blank-48').click();
  expect((await state(page)).mix.channels[VOX1]!.name).toBe('VOX 1');

  // Import mix: picking a file does nothing.
  const before = JSON.stringify((await state(page)).mix);
  await page.getByTestId('import-file').setInputFiles({ name: 'm.json', mimeType: 'application/json', buffer: Buffer.from('{"app":"mixbench"}') });
  await page.waitForTimeout(200);
  expect(JSON.stringify((await state(page)).mix)).toBe(before);
  await expect(page.getByTestId('toast').filter({ hasText: 'Import failed' })).toHaveCount(0);

  // Ending it gives the user mix back and scenes work again.
  await page.evaluate(async () => {
    const path = '/src/scenarios/controller.ts';
    const ctl = (await import(/* @vite-ignore */ path)) as { endScenario(store: unknown): void };
    ctl.endScenario((window as unknown as Win).__foh.store);
  });
  const st = await state(page);
  expect(st.scenario).toBeNull();
  expect(st.mix.channels[VOX1]!.hpf.on).toBe(false);
  await page.keyboard.press('Escape');
  await page.getByTestId('scene-store').click();
  await expect(page.getByTestId('scene-row')).toHaveCount(1);
});
