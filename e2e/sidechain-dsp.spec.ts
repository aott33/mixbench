// Side-chain filters (gate HPF/LPF, comp HPF) and the comp's parallel Mix, rendered in an OfflineAudioContext.
import { expect, test } from '@playwright/test';

test('side-chain filters and parallel Mix numbers in OfflineAudioContext', async ({ page }) => {
  test.setTimeout(60_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  await page.goto('/tests/offline.html');
  let r: Record<string, number> | null = null;
  for (let attempt = 0; attempt < 4 && !r; attempt++) {
    try {
      await page.waitForFunction(() => typeof window.runSidechainChecks === 'function');
      r = await page.evaluate(() => window.runSidechainChecks());
    } catch (err) {
      if (attempt === 3 || !String(err).includes('Execution context was destroyed')) throw err;
      await page.waitForLoadState('load');
    }
  }
  if (!r) throw new Error('runSidechainChecks produced no result');
  test.info().annotations.push({ type: 'dsp', description: JSON.stringify(r) });

  // Gate: a 60 Hz burst opens the gate without a side-chain filter...
  expect(Math.abs(r.gateLfNoScDb!)).toBeLessThan(0.5);
  // ...the SC HPF at 500 Hz keeps it shut (depth 40 dB), while a 2 kHz burst still opens it.
  expect(r.gateLfScHpfDb).toBeLessThan(-35);
  expect(Math.abs(r.gateHfScHpfDb!)).toBeLessThan(0.5);
  // The frequency alone does nothing while the SC HPF In key is off.
  expect(Math.abs(r.gateLfScHpfOutDb!)).toBeLessThan(0.5);
  // SC LPF at 200 Hz: 4 kHz stays shut, 60 Hz opens.
  expect(r.gateHfScLpfDb).toBeLessThan(-35);
  expect(Math.abs(r.gateLfScLpfDb!)).toBeLessThan(0.5);

  // Comp on a bass-heavy signal: the SC HPF cuts the gain reduction by at least 6 dB.
  expect(r.compBassNoScChangeDb).toBeLessThan(-6);
  expect(r.compBassScChangeDb! - r.compBassNoScChangeDb!).toBeGreaterThan(6);
  expect(r.compBassScMeterGrDb! - r.compBassNoScMeterGrDb!).toBeGreaterThan(6);

  // Mix 0 %: output equals the input (within 0.1 dB, make-up +6 dB is on the wet path only),
  // and the GR meter still shows the wet path's ~10.5 dB.
  expect(Math.abs(r.mix0ChangeDb!)).toBeLessThan(0.1);
  expect(r.mix0MeterGrDb).toBeLessThan(-9);
  // Mix 100 %: the normal compressor (14 dB over at 4:1 = 10.5 dB of GR).
  expect(r.mix100ChangeDb).toBeGreaterThan(-12);
  expect(r.mix100ChangeDb).toBeLessThan(-9);
  expect(r.mix100MeterGrDb).toBeLessThan(-9);
  // Mix 50 % sits between, at the linear blend of dry and wet.
  expect(r.mix50ChangeDb).toBeGreaterThan(r.mix100ChangeDb! + 1);
  expect(r.mix50ChangeDb).toBeLessThan(-1);
  expect(Math.abs(r.mix50ChangeDb! - r.mix50ExpectedDb!)).toBeLessThan(0.3);

  // Moving Mix mid-tone with ~20 dB of GR glides: no step beyond the dry tone's own (a click would be >> 1).
  expect(r.mixSwitchDownStep).toBeLessThan(1.05);
  expect(r.mixSwitchUpStep).toBeLessThan(1.05);
  expect(Math.abs(r.mixSwitchDownEndDb!)).toBeLessThan(0.1);
  expect(r.mixSwitchUpEndDb).toBeLessThan(-15);

  expect(errors).toEqual([]);
});
