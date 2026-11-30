// Offline render checks for the reverb: FX send -> pre-delay -> convolver -> return filters -> mute -> fader.
import { expect, test } from '@playwright/test';

test('reverb DSP numbers in OfflineAudioContext', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  await page.goto('/tests/fx.html');
  let r: Record<string, number> | null = null;
  for (let attempt = 0; attempt < 4 && !r; attempt++) {
    try {
      await page.waitForFunction(() => typeof window.runFxChecks === 'function');
      r = await page.evaluate(() => window.runFxChecks());
    } catch (err) {
      if (attempt === 3 || !String(err).includes('Execution context was destroyed')) throw err;
      await page.waitForLoadState('load');
    }
  }
  if (!r) throw new Error('runFxChecks produced no result');
  test.info().annotations.push({ type: 'fx', description: JSON.stringify(r) });

  // Send at 0 dB: a reverb tail well after the burst. With the return filters wide open the
  // total wet energy matches the dry input's (the impulse is normalised to unit energy per side).
  expect(r.sendOnTailDb).toBeGreaterThan(-60);
  expect(Math.abs(r.wideEnergyDeltaDb!)).toBeLessThan(1.5);
  // Send -inf, return muted or return fader at -inf: nothing comes back.
  expect(r.sendOffEnergyDb).toBeLessThan(-150);
  expect(r.returnMutedEnergyDb! - r.sendOnEnergyDb!).toBeLessThan(-80);
  expect(r.returnFaderDownEnergyDb! - r.sendOnEnergyDb!).toBeLessThan(-80);
  // Send and return levels scale the wet signal in dB.
  expect(r.send10DeltaDb).toBeGreaterThan(-10.3);
  expect(r.send10DeltaDb).toBeLessThan(-9.7);
  expect(r.return6DeltaDb).toBeGreaterThan(-6.3);
  expect(r.return6DeltaDb).toBeLessThan(-5.7);
  // Stereo tail: L and R are decorrelated.
  expect(Math.abs(r.stereoCorrelation!)).toBeLessThan(0.2);

  // Decay is RT60: measured T20 within 20 %.
  for (const d of [1, 1.8, 3]) {
    const rt = r[`rt60_${d}`]!;
    expect(rt, `RT60 for Decay ${d} s`).toBeGreaterThan(d * 0.8);
    expect(rt, `RT60 for Decay ${d} s`).toBeLessThan(d * 1.2);
  }
  // Pre-delay: the tail starts after it (20 ms default, 80 ms set).
  expect(r.onsetMs).toBeGreaterThan(19);
  expect(r.onsetMs).toBeLessThan(23);
  expect(r.onset80Ms).toBeGreaterThan(79);
  expect(r.onset80Ms).toBeLessThan(83);

  // Return HPF 200 Hz (12 dB/oct): 50 Hz is two octaves down -> ~24 dB; 1 kHz within 0.5 dB.
  expect(r.hpf200Atten50Db).toBeGreaterThan(21);
  expect(r.hpf200Atten50Db).toBeLessThan(27);
  expect(Math.abs(r.hpf200Change1kDb!)).toBeLessThan(0.5);
  // Return LPF 2 kHz: 8 kHz two octaves up -> ~24 dB; 500 Hz within 0.5 dB.
  expect(r.lpf2kAtten8kDb).toBeGreaterThan(21);
  expect(r.lpf2kAtten8kDb).toBeLessThan(27);
  expect(Math.abs(r.lpf2kChange500Db!)).toBeLessThan(0.5);

  // Decay change: two convolvers crossfade, no step beyond the tone's own.
  expect(r.xfadeVoices).toBe(2);
  expect(r.xfadeStepRatio).toBeLessThan(1.2);

  expect(errors).toEqual([]);
});
