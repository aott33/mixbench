// Level 4 and 5 fault DSP numbers: kick spill and the gate simulation, the ring, faults from a song
// position, faults on two stems, and the live room. All audio is generated in the page.
import { expect, test } from '@playwright/test';

test('spill, ring, fromS, extraFaults and live room in OfflineAudioContext', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  await page.goto('/tests/offline.html');
  let r: Record<string, number | boolean> | null = null;
  for (let attempt = 0; attempt < 4 && !r; attempt++) {
    try {
      await page.waitForFunction(() => typeof window.runLevelChecks === 'function');
      r = await page.evaluate(() => window.runLevelChecks());
    } catch (err) {
      if (attempt === 3 || !String(err).includes('Execution context was destroyed')) throw err;
      await page.waitForLoadState('load');
    }
  }
  if (!r) throw new Error('runLevelChecks produced no result');
  test.info().annotations.push({ type: 'levels', description: JSON.stringify(r) });
  const n = (k: string) => r![k] as number;

  // Spill: the kick lands at the set level, matches the JS reference, and needs a source.
  expect(Math.abs(n('spillLevelErrDb'))).toBeLessThan(0.3);
  expect(n('spillVsJsDb')).toBeLessThan(-30);
  expect(n('spillNoSourceMaxDiff')).toBe(0);
  expect(n('spillAutoGainDb')).toBeGreaterThanOrEqual(-30);
  expect(n('spillAutoGainDb')).toBeLessThanOrEqual(-6);
  // On the baked stem, Threshold alone never passes the gate check; SC HPF at 400 Hz does.
  expect(n('gateThresholdOnlyPasses')).toBe(0);
  expect(n('gateScHpfPasses')).toBeGreaterThanOrEqual(3);

  // Ring: +9 dB at f0, narrow, RT60 near decayS (0.6 s).
  expect(Math.abs(n('ringAtF0Db') - 9)).toBeLessThan(1.5);
  expect(Math.abs(n('ring707AtF0Db') - 9)).toBeLessThan(1.5);
  expect(Math.abs(n('ring1900AtF0Db') - 9)).toBeLessThan(1.5);
  expect(Math.abs(n('ringThirdOctDb'))).toBeLessThan(1);
  expect(Math.abs(n('ringOctUpDb'))).toBeLessThan(0.3);
  expect(Math.abs(n('ringOctDownDb'))).toBeLessThan(0.3);
  for (const k of ['ringRt60S', 'ringRt60S500', 'ringRt60S2000']) expect(Math.abs(n(k) - 0.6) / 0.6, k).toBeLessThan(0.25);
  expect(Math.abs(n('ringFromBeforeDb'))).toBeLessThan(0.1);
  expect(Math.abs(n('ringFromAfterDb') - 9)).toBeLessThan(1.5);

  // fromS: clean before, full fault after, a smooth ramp between.
  expect(n('fromBeforeMaxAbsDb')).toBeLessThan(0.1);
  expect(Math.abs(n('fromAfterDb') - 6)).toBeLessThan(0.3);
  expect(n('fromMidRampDb')).toBeGreaterThan(1);
  expect(n('fromMidRampDb')).toBeLessThan(5);
  expect(n('fromRampMaxStepDb')).toBeLessThan(0.3);
  expect(n('fromRampFalls')).toBe(0);
  expect(n('fromRampClickRatio')).toBeLessThan(1.05);
  expect(Math.abs(n('fromDynLoudBeforeDb'))).toBeLessThan(0.1);
  expect(Math.abs(n('fromDynLoudAfterDb') - 7)).toBeLessThan(0.5);
  expect(n('fromDynSoftMaxAbsDb')).toBeLessThan(0.3);
  expect(Math.abs(n('fromDipIntroDb'))).toBeLessThan(0.1);
  expect(Math.abs(n('fromDipLaterDb') + 10)).toBeLessThan(0.5);

  // Live room: +2 dB around 3 kHz, flat at 250 Hz and 1 kHz, wet path renders.
  expect(Math.abs(n('live3kErrDb'))).toBeLessThan(0.2);
  expect(Math.abs(n('live3kDb') - 2)).toBeLessThan(0.3);
  expect(Math.abs(n('live250Db'))).toBeLessThan(0.3);
  expect(Math.abs(n('live1kDb'))).toBeLessThan(0.5);
  expect(Number.isFinite(n('liveWetDb'))).toBe(true);

  // Engine: faults on two stems, stale extras skipped, extras without a target, all dropped on end.
  expect(r.exReady).toBe(true);
  expect(r.exVoxFaulted).toBe(true);
  expect(r.exBassFaulted).toBe(true);
  expect(Math.abs(n('exBassAt160Db') - 6)).toBeLessThan(0.5);
  expect(n('exPhrases')).toBe(5);
  expect(r.exStaleSkipped).toBe(true);
  expect(r.exNoTargetPreparing).toBe(true);
  expect(r.exNoTargetReady).toBe(true);
  expect(r.exNoTargetPhrasesNull).toBe(true);
  expect(r.exAllDropped).toBe(true);

  // Engine: the spill scenario's hit map and gate simulation.
  expect(r.spEngNoSimBefore).toBe(true);
  expect(r.spEngReady).toBe(true);
  expect(n('spEngSnareHits')).toBeGreaterThan(30);
  expect(n('spEngKickOnly')).toBeGreaterThan(40);
  expect(Math.abs(n('spEngGainDb') - n('spEngGainRefDb'))).toBeLessThan(1);
  expect(n('spEngThresholdOnlyPasses')).toBe(0);
  expect(n('spEngScHpfPasses')).toBeGreaterThanOrEqual(3);
  expect(n('spEngCachedMs')).toBeLessThan(5);
  expect(r.spEngHitsCleared).toBe(true);

  expect(errors).toEqual([]);
});
