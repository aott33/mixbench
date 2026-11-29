// Live Engine check: real AudioContext, generated WAV stems, transport, meters, mute, PAFL.
import { expect, test } from '@playwright/test';

test('engine plays stems, meters and follows the transport', async ({ page }) => {
  test.setTimeout(60_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/tests/engine.html');
  let r: Record<string, number | boolean> | null = null;
  for (let attempt = 0; attempt < 4 && !r; attempt++) {
    try {
      await page.waitForFunction(() => typeof window.runEngineChecks === 'function');
      r = await page.evaluate(() => window.runEngineChecks());
    } catch (err) {
      if (attempt === 3 || !String(err).includes('Execution context was destroyed')) throw err;
      await page.waitForLoadState('load');
    }
  }
  if (!r) throw new Error('runEngineChecks produced no result');
  test.info().annotations.push({ type: 'engine', description: JSON.stringify(r) });
  const n = (k: string) => r![k] as number;

  // Responses before start(): HPF 200 Hz -> ~-24 dB at 50 Hz (HPF block only), +6 dB bell at 1 kHz (PEQ only).
  expect(n('eqPreStart50Db')).toBeLessThan(-20);
  expect(n('eqPreStart50Db')).toBeGreaterThan(-28);
  expect(Math.abs(n('eqPeqOnly50Db'))).toBeLessThan(0.5);
  expect(n('eqPreStart1kDb')).toBeGreaterThan(5.5);
  expect(n('eqPreStart1kDb')).toBeLessThan(6.5);
  expect(Math.abs(n('eqPreStart10kDb'))).toBeLessThan(0.5);
  expect(Math.abs(n('eqBypassed50Db'))).toBeLessThan(0.01);

  expect(r.startedBefore).toBe(false);
  expect(r.startedAfter).toBe(true);
  expect(r.contextRunning).toBe(true);

  // Decoding: channel counts, raw peaks, duration propagated to the store.
  expect(r.stemCount).toBe(2);
  expect(r.stem0Channels).toBe(1);
  expect(r.stem1Channels).toBe(2);
  expect(n('stem0PeakDb')).toBeGreaterThan(-6.2);
  expect(n('stem0PeakDb')).toBeLessThan(-5.8);
  expect(n('stem1PeakDb')).toBeGreaterThan(-12.2);
  expect(n('stem1PeakDb')).toBeLessThan(-11.8);
  expect(n('stem0Duration')).toBeCloseTo(2, 2);
  expect(n('storeDuration')).toBeCloseTo(2, 2);

  // Test signal plays without the transport; stems stay silent until play.
  expect(n('sineInPeakDb')).toBeGreaterThan(-31.5);
  expect(n('sineInPeakDb')).toBeLessThan(-28.5);
  expect(n('stemIdleInPeakDb')).toBeLessThan(-80);
  expect(n('positionIdle')).toBe(0);

  // Playing: both stems trimmed to -30 dBFS whatever their file level; stereo kept stereo.
  expect(n('positionAfter600ms')).toBeGreaterThan(0.3);
  expect(n('positionAfter600ms')).toBeLessThan(0.9);
  for (const k of ['ch0InPeakDb', 'ch0InHoldDb', 'ch0OutPeakDb', 'ch1InPeakDb', 'ch1OutPeakDb']) {
    expect(n(k), k).toBeGreaterThan(-31.5);
    expect(n(k), k).toBeLessThan(-28.5);
  }
  // Main: ch1 stereo at -30 plus ch0 mono panned centre (-3 dB) -> about -26 dB, loudly non-silent.
  expect(n('mainPeakLDb')).toBeGreaterThan(-32);
  expect(n('mainPeakLDb')).toBeLessThan(-20);
  expect(n('mainPeakRDb')).toBeGreaterThan(-32);
  expect(n('mainPeakRDb')).toBeLessThan(-20);
  expect(r.paflActiveBefore).toBe(false);

  // RTA analyser: 1 kHz sine shows its peak bin at 1 kHz, taps channel 2 while in
  // use and is released after ~0.5 s idle. An unassigned channel has no spectrum.
  expect(r.spectrumOk).toBe(true);
  expect(n('spectrumPeakHz')).toBeGreaterThan(950);
  expect(n('spectrumPeakHz')).toBeLessThan(1050);
  expect(n('spectrumPeakDb')).toBeGreaterThan(-70);
  expect(n('spectrumChannelWhileUsed')).toBe(2);
  expect(r.spectrumUnassigned).toBe(false);
  expect(n('spectrumChannelAfterIdle')).toBe(-1);

  // Preamp +10 dB.
  expect(n('ch0InPeakAfterGainDb')).toBeGreaterThan(-21.5);
  expect(n('ch0InPeakAfterGainDb')).toBeLessThan(-18.5);

  // Mute kills the post-fader meter only; PAFL flag follows the store.
  expect(n('ch0OutMutedDb')).toBeLessThan(-70);
  expect(n('ch0InMutedDb')).toBeGreaterThan(-21.5);
  expect(r.paflActiveAfter).toBe(true);
  // PAFL bus meter: silent until a PAFL key is down, then carries the soloed channel.
  expect(n('paflPeakIdleDb')).toBeLessThan(-80);
  expect(n('paflPeakActiveDb')).toBeGreaterThan(-40);

  // Pause / seek / loop.
  expect(n('pausedPos')).toBeGreaterThan(0.5);
  expect(r.pausedPosStable).toBe(true);
  expect(n('ch1InPausedDb')).toBeLessThan(-80);
  expect(n('seekPos')).toBe(1.5);
  expect(n('positionAfterLoop')).toBeGreaterThan(0.25);
  expect(n('positionAfterLoop')).toBeLessThan(0.8);
  expect(n('ch1InAfterLoopDb')).toBeGreaterThan(-31.5);
  expect(r.stillPlaying).toBe(true);

  // Loop off: end reached, engine flips transport.playing.
  expect(r.playingAfterEnd).toBe(false);
  expect(n('positionAfterEnd')).toBe(0);

  expect(errors).toEqual([]);
});
