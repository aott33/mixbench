import { expect, test } from '@playwright/test';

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

type Foh = { store: { get(): { ui: { selected: number }; transport: { playing: boolean }; mix: { channels: { name: string; source: string }[] } } }; engine: { meters: { channels: { inPeakDb: number }[]; mainPeakDb: number[] } } };

test('loads, plays a test signal, meters move, Sel changes screen', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByText('Try test signals')).toBeVisible();
  await page.getByText('Try test signals').click();

  // Channel 1 gets pink noise; input meter should rise above the floor (~-30 dBFS pre-gain).
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.engine.meters.channels[0]!.inPeakDb), { timeout: 5000 })
    .toBeGreaterThan(-45);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.engine.meters.mainPeakDb[0]!), { timeout: 5000 })
    .toBeGreaterThan(-60);

  // Select channel 2 via keyboard; screen header should follow.
  await page.keyboard.press('2');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get().ui.selected)).toBe(1);
  await expect(page.locator('.region-screen')).toContainText('Sine');
  expect(errors).toEqual([]);
});

test('loads stem files onto the matching desk channels', async ({ page }) => {
  await page.goto('/');
  await page.locator('.welcome-close').click();
  await page.getByTestId('load-files').setInputFiles([
    { name: '01_Kick.wav', mimeType: 'audio/wav', buffer: sineWav(60, 1, 0.9) },
    { name: '02_LeadVox.wav', mimeType: 'audio/wav', buffer: sineWav(440, 1, 0.5) },
  ]);
  // The desk starts as the worship-band layout: the kick goes to "Kick" (ch 1), the lead vocal to "VOX 1" (ch 16).
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as { __foh: Foh }).__foh.store
          .get()
          .mix.channels.map((c, i) => (c.source === 'stem' ? `${i + 1}:${c.name}` : null))
          .filter((x) => x !== null),
      ),
    )
    .toEqual(['1:Kick', '16:VOX 1']);
  await expect(page.locator('.region-surface')).toContainText('Kick');
});
