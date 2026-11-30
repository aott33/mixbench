// Scenario DSP numbers: PEQ maths vs BiquadFilterNode, baked faults on generated bursts, room bands, engine wiring.
import { expect, test } from '@playwright/test';

test('scenario faults, PEQ maths and room in OfflineAudioContext', async ({ page }) => {
  test.setTimeout(60_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  await page.goto('/tests/offline.html');
  let r: Record<string, number | boolean> | null = null;
  for (let attempt = 0; attempt < 4 && !r; attempt++) {
    try {
      await page.waitForFunction(() => typeof window.runScenarioChecks === 'function');
      r = await page.evaluate(() => window.runScenarioChecks());
    } catch (err) {
      if (attempt === 3 || !String(err).includes('Execution context was destroyed')) throw err;
      await page.waitForLoadState('load');
    }
  }
  if (!r) throw new Error('runScenarioChecks produced no result');
  test.info().annotations.push({ type: 'scenario', description: JSON.stringify(r) });
  const n = (k: string) => r![k] as number;

  // Pure PEQ maths matches the node.
  expect(n('peqVsNodeMaxErrDb')).toBeLessThan(0.1);

  // Phrase map of the bursts.
  expect(n('phrases')).toBe(5);
  expect(n('loud')).toBe(2);
  expect(n('soft')).toBe(3);
  expect(n('picked')).toBe(2);

  // Static faults.
  expect(Math.abs(n('peakAtF0Db') - 6)).toBeLessThan(0.5);
  expect(Math.abs(n('shelfErrDb'))).toBeLessThan(0.3);

  // Dynamic peak: boost on loud phrases only.
  expect(Math.abs(n('dynLoudDb') - 7)).toBeLessThan(0.5);
  expect(n('dynSoftMaxAbsDb')).toBeLessThan(0.3);

  // Soft dip: picked phrases down by dipDb, the rest untouched.
  expect(Math.abs(n('dipPicked1Db') + 10)).toBeLessThan(0.5);
  expect(Math.abs(n('dipPicked2Db') + 10)).toBeLessThan(0.5);
  expect(Math.abs(n('dipUnpickedSoftDb'))).toBeLessThan(0.2);
  expect(n('dipLoudMaxAbsDb')).toBeLessThan(0.2);

  // Loud expand: steady loud bursts sit loudCutDb lower, soft ones untouched.
  expect(Math.abs(n('expandLoudDb') + 4)).toBeLessThan(0.5);
  expect(n('expandSoftMaxAbsDb')).toBeLessThan(0.2);

  // Room bands: preset gain at the band frequency, bypass flat.
  expect(Math.abs(n('roomSingle125Db') - 5)).toBeLessThan(0.2);
  expect(Math.abs(n('room125ErrDb'))).toBeLessThan(0.2);
  expect(Math.abs(n('room250ErrDb'))).toBeLessThan(0.2);
  expect(Math.abs(n('roomBypassDb'))).toBeLessThan(0.05);
  expect(Number.isFinite(n('roomWetDb'))).toBe(true);

  // Engine wiring.
  expect(n('engUnityPeakDb')).toBeCloseTo(-30, 1);
  expect(r.engUnknownPeakNull).toBe(true);
  expect(r.engStatusAfterSet).toBe(true);
  expect(r.engStatusReady).toBe(true);
  expect(r.engRoomActive).toBe(true);
  expect(n('engPhrases')).toBe(5);
  expect(n('engLoud')).toBe(2);
  expect(r.engSoftIsPicked).toBe(true);
  expect(r.engFaulted).toBe(true);
  expect(Number.isFinite(n('engOutRmsDb'))).toBe(true);
  expect(r.engStatusIdle).toBe(true);
  expect(r.engFaultedDropped).toBe(true);
  expect(r.engPhrasesCleared).toBe(true);
  expect(r.engRoomOff).toBe(true);
  expect(r.engStatusSeq).toBe(true);

  expect(errors).toEqual([]);
});
