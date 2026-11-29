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

  // (a2) Slopes at fc 400 Hz: -3 dB at fc; ~24 / 36 / 48 dB down at fc/4; flat at 10x fc.
  for (const [slope, atten] of [[12, 24], [18, 36], [24, 48]] as const) {
    expect(r[`hpf${slope}AtFcDb`], `${slope} dB/oct at fc`).toBeGreaterThan(-4);
    expect(r[`hpf${slope}AtFcDb`], `${slope} dB/oct at fc`).toBeLessThan(-2);
    expect(r[`hpf${slope}Atten100Db`], `${slope} dB/oct at fc/4`).toBeGreaterThan(atten - 3);
    expect(r[`hpf${slope}Atten100Db`], `${slope} dB/oct at fc/4`).toBeLessThan(atten + 3);
    expect(Math.abs(r[`hpf${slope}Change4kDb`]!), `${slope} dB/oct passband`).toBeLessThan(0.5);
  }
  // (a3) Slope switch mid-signal: no step beyond the tone's own slope (a click would be >> 1).
  expect(r.hpfSlopeSwitchStep).toBeLessThan(1.2);

  // (b) Compressor threshold -2 (console) = -20 dBFS, 4:1, hard knee on a -6 dBFS sine -> 10.5 dB of reduction.
  expect(r.compReductionDb).toBeGreaterThan(9);
  expect(r.compReductionDb).toBeLessThan(12);
  // Makeup is applied inside the worklet, exactly once.
  expect(r.compMakeupDeltaDb).toBeGreaterThan(5);
  expect(r.compMakeupDeltaDb).toBeLessThan(7);

  // Gate threshold -30 (console) = -48 dBFS: closes 40 dB on -60 dBFS, open at unity on -40 dBFS.
  expect(r.gateClosedAttenDb).toBeGreaterThan(35);
  expect(Math.abs(r.gateOpenChangeDb!)).toBeLessThan(0.5);

  // Preamp gain + trim + pad: 10 + 4 - 20 = -6 dB.
  expect(r.preampChangeDb).toBeGreaterThan(-6.5);
  expect(r.preampChangeDb).toBeLessThan(-5.5);

  // Mute is a ramp to (effectively) silence, PEQ bypass ramps gains to 0.
  expect(r.muteLevelDb).toBeLessThan(-80);
  expect(r.peqBoostDb).toBeGreaterThan(5);
  expect(r.peqBoostDb).toBeLessThan(7);
  expect(Math.abs(r.peqBypassedDb!)).toBeLessThan(0.2);

  // PEQ LF band as HPF / HF band as LPF are 12 dB/oct Butterworth filters.
  expect(r.peqLfHpfAtten50Db).toBeGreaterThan(20);
  expect(r.peqLfHpfAtten50Db).toBeLessThan(28);
  expect(Math.abs(r.peqLfHpfChange1kDb!)).toBeLessThan(1);
  expect(r.peqHfLpfAtten8kDb).toBeGreaterThan(20);
  expect(r.peqHfLpfAtten8kDb).toBeLessThan(28);

  expect(errors).toEqual([]);
});
