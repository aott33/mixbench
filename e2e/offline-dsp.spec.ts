// Offline render checks (CLAUDE.md "Verifying audio work"): real ChannelStrip graphs with
// the gate/compressor/meter worklets rendered in an OfflineAudioContext, numbers asserted.
import { expect, test } from '@playwright/test';

test('channel strip DSP numbers in OfflineAudioContext', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  await page.goto('/tests/offline.html');
  // The Vite dev server full-reloads the page when source files change under it
  // (other work in the tree, dependency optimisation). Retry on that navigation.
  let r: Record<string, number> | null = null;
  for (let attempt = 0; attempt < 4 && !r; attempt++) {
    try {
      await page.waitForFunction(() => typeof window.runDspChecks === 'function');
      r = await page.evaluate(() => window.runDspChecks());
    } catch (err) {
      if (attempt === 3 || !String(err).includes('Execution context was destroyed')) throw err;
      await page.waitForLoadState('load');
    }
  }
  if (!r) throw new Error('runDspChecks produced no result');
  test.info().annotations.push({ type: 'dsp', description: JSON.stringify(r) });

  // Whole chain with gate/comp/meter worklets in and bypassed is transparent.
  expect(Math.abs(r.flatChangeDb!)).toBeLessThan(0.5);

  // (a) HPF 200 Hz, 12 dB/oct: 50 Hz is two octaves below -> ~24 dB down. 1 kHz untouched.
  expect(r.hpfAtten50Db).toBeGreaterThan(20);
  expect(r.hpfAtten50Db).toBeLessThan(28);
  expect(r.hpfAtten50PlainDb).toBeGreaterThan(20);
  expect(r.hpfAtten50PlainDb).toBeLessThan(28);
  expect(Math.abs(r.hpfChange1kDb!)).toBeLessThan(1);
  expect(Math.abs(r.hpfOffChange50Db!)).toBeLessThan(0.5);

  // (b) Compressor -20 dB threshold, 4:1, hard knee on a -6 dBFS sine -> 10.5 dB of reduction.
  expect(r.compReductionDb).toBeGreaterThan(9);
  expect(r.compReductionDb).toBeLessThan(12);
  // Makeup is applied inside the worklet, exactly once.
  expect(r.compMakeupDeltaDb).toBeGreaterThan(5);
  expect(r.compMakeupDeltaDb).toBeLessThan(7);

  // Mute is a ramp to (effectively) silence, PEQ bypass ramps gains to 0.
  expect(r.muteLevelDb).toBeLessThan(-80);
  expect(r.peqBoostDb).toBeGreaterThan(5);
  expect(r.peqBoostDb).toBeLessThan(7);
  expect(Math.abs(r.peqBypassedDb!)).toBeLessThan(0.2);

  expect(errors).toEqual([]);
});
