// Course Level 4 on a generated song (kick, snare, bass, lead vocal; nothing stored on disk): each lesson
// passes with sensible settings on real playback, and Quick fixes fires its three timed events and takes
// the fixes in time.
import { expect, test, type Page } from '@playwright/test';
import { zipSync } from 'fflate';
import { drumSong } from '../tests/drums';

const SR = 48000;
const SECONDS = 24;

function wavOf(data: Float32Array | ((t: number) => number), seconds = SECONDS): Uint8Array {
  const n = Math.floor(seconds * SR);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const v = typeof data === 'function' ? data(i / SR) : (data[i] ?? 0);
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2);
  }
  return new Uint8Array(buf);
}

/** Vocal: 1.6 s phrases every 2 s, loud and soft in turn, with low-mid body and upper harmonics. */
const vocal = (t: number): number => {
  const k = Math.floor(t / 2);
  if (t % 2 > 1.6) return 0;
  const amp = k % 2 === 0 ? 0.9 : 0.36;
  const f = 220;
  return amp * (0.55 * Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(2 * Math.PI * 2 * f * t) + 0.12 * Math.sin(2 * Math.PI * 5 * f * t) + 0.08 * Math.sin(2 * Math.PI * 14 * f * t));
};
const bass = (t: number): number => 0.25 * Math.sin(2 * Math.PI * 82 * t) + 0.1 * Math.sin(2 * Math.PI * 164 * t);

function song(seconds = SECONDS): Buffer {
  const drums = drumSong(seconds, SR, 7);
  return Buffer.from(
    zipSync({
      'Song/01_Kick.wav': wavOf(drums.kick, seconds),
      'Song/02_Snare.wav': wavOf(drums.snare, seconds),
      'Song/06_Bass.wav': wavOf(bass, seconds),
      'Song/LeadVox.wav': wavOf(vocal, seconds),
    }),
  );
}

type Band = { freq: number; gainDb: number; q: number; type: string };
type Ch = {
  name: string; source: string; fader: number; mute: boolean;
  hpf: { on: boolean; freq: number };
  peq: { on: boolean; bands: Band[] };
  gate: { on: boolean; thresholdDb: number; depthDb: number; holdMs: number; releaseMs: number; scHpfOn: boolean; scHpfFreq: number };
  preamp: { gainDb: number };
};
type Fault = { kind: string; freq?: number };
type St = {
  scenario: { id: string; origin: string; target: number | null; faults: Fault[]; extraFaults?: unknown[] } | null;
  mix: { channels: Ch[]; muteGroups: { name: string; on: boolean }[] };
  transport: { playing: boolean; duration: number };
  ui: { selected: number };
};
type Step = { n: number; of: number; label: string; secondsLeft: number | null; phase: string };
type Res = { done: boolean; hint?: string; cue?: string; step?: Step };
type Win = {
  __foh: { store: { get(): St; update(fn: (d: St) => void): void }; engine: { scenarioStatus?: string } };
  __mixbenchCourse: { selectLesson(id: string): void; lastHint(): string; lastResult(): Res | null };
};
const state = (page: Page) => page.evaluate(() => (window as unknown as Win).__foh.store.get());
const result = (page: Page) => page.evaluate(() => (window as unknown as Win).__mixbenchCourse.lastResult());
const lastHint = (page: Page) => page.evaluate(() => (window as unknown as Win).__mixbenchCourse.lastHint());
const KICK = 0, SNARE = 1, BASS = 5, VOX1 = 15;

async function openWithSong(page: Page, seconds = SECONDS): Promise<void> {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.locator('.welcome-close').click();
  await page.getByTestId('load-files').setInputFiles([{ name: 'Song.zip', mimeType: 'application/zip', buffer: song(seconds) }]);
  await expect.poll(async () => (await state(page)).mix.channels.filter((c) => c.source === 'stem').length).toBe(4);
  // Every stem at unity Gain (the loudest peaks at -6 on the meter), faders at 0.
  await page.evaluate(() =>
    (window as unknown as Win).__foh.store.update((d) => {
      for (const c of d.mix.channels) if (c.source === 'stem') c.preamp.gainDb = 0;
    }),
  );
  await page.getByTestId('learn-open').click();
}

async function startLesson(page: Page, id: string, scenario: string): Promise<void> {
  await page.evaluate((x) => (window as unknown as Win).__mixbenchCourse.selectLesson(x), id);
  await expect.poll(async () => (await state(page)).scenario?.id).toBe(scenario);
  await expect.poll(() => page.evaluate(() => (window as unknown as Win).__foh.engine.scenarioStatus), { timeout: 20_000 }).toBe('ready');
}

async function play(page: Page): Promise<void> {
  await page.keyboard.press('Space');
  await expect.poll(async () => (await state(page)).transport.playing).toBe(true);
}

async function expectDone(page: Page, timeout = 60_000): Promise<void> {
  // lastHint names what is still missing when this times out.
  await expect.poll(() => lastHint(page), { timeout, intervals: [500] }).toBe('');
  await expect(page.getByTestId('course-state')).toHaveText('Done');
}

test('Clear vocal: HPF in, mud cut, presence lift', async ({ page }) => {
  test.setTimeout(60_000);
  await openWithSong(page);
  await startLesson(page, 'l4-clear-vocal', 'muddy-vocal');
  await expect(page.getByTestId('course-lesson-title')).toHaveText('1. Clear vocal');
  await expect(page.getByTestId('course-task')).toHaveText('Put the HPF in on VOX 1 at 80 to 150 Hz, cut the muddy low mids, then add a little presence.');
  expect((await state(page)).mix.channels[VOX1]!.hpf.on).toBe(false);
  await play(page);
  // Sweep result: the boxiest spot is somewhere in 250 to 450 Hz; the tech cuts LM 4 dB at 1 oct there.
  const mud = (await state(page)).scenario!.faults.find((f) => f.kind === 'peak')!.freq!;
  await page.evaluate(([v, f]) => {
    (window as unknown as Win).__foh.store.update((d) => {
      const c = d.mix.channels[v!]!;
      c.hpf.on = true;
      c.hpf.freq = 100;
      c.peq.on = true;
      Object.assign(c.peq.bands[1]!, { freq: f, gainDb: -4, q: 1.41 });
      Object.assign(c.peq.bands[2]!, { freq: 3000, gainDb: 2.5, q: 1.41 });
    });
  }, [VOX1, mud]);
  await expectDone(page, 10_000);
});

test('Snare gate: Threshold alone fails, SC HPF in passes on real playback', async ({ page }) => {
  test.setTimeout(90_000);
  await openWithSong(page);
  await startLesson(page, 'l4-snare-gate', 'snare-spill');
  await expect(page.getByTestId('course-task')).toHaveText('Gate Snare so every snare hit opens it and the kick does not. Use SC HPF.');
  await play(page);
  const gate = (thr: number, sc: number | null) =>
    page.evaluate(
      ([s, t, f]) =>
        (window as unknown as Win).__foh.store.update((d) => {
          Object.assign(d.mix.channels[s!]!.gate, { on: true, depthDb: 30, holdMs: 100, releaseMs: 150, thresholdDb: t, scHpfOn: f !== null, scHpfFreq: f ?? 120 });
        }),
      [SNARE, thr, sc] as const,
    );
  // Threshold alone, from low (kick hits open it) to high (soft snare hits stay shut): never passes.
  for (const thr of [-36, -28, -20]) {
    await gate(thr, null);
    await expect.poll(() => lastHint(page)).toMatch(/^Keep playing a few seconds/); // "...after your last change." once playing
    await expect.poll(() => lastHint(page), { timeout: 15_000 }).toMatch(/^(Kick hits still open the gate\. Press SC HPF In|Some snare hits do not open)/);
  }
  await gate(SC_THRESHOLD, 400);
  await expectDone(page, 30_000);
});

/** Inside the window SC HPF 400 Hz opens on this song at unity Gain (about -34 to -22). */
const SC_THRESHOLD = -28;

test('Ringing room: a narrow 8 dB cut on the ring, fader left alone', async ({ page }) => {
  test.setTimeout(60_000);
  await openWithSong(page);
  await startLesson(page, 'l4-ringing-room', 'ringing-room');
  await expect(page.getByTestId('room-chip')).toHaveText('Room sim ON');
  await expect(page.getByTestId('course-task')).not.toContainText('VOX 1'); // finding the mic is part of the task
  await play(page);
  const ring = (await state(page)).scenario!.faults.find((f) => f.kind === 'ring')!.freq!;
  // A wide cut is not enough.
  await page.evaluate(([v, f]) => {
    (window as unknown as Win).__foh.store.update((d) => {
      const c = d.mix.channels[v!]!;
      c.peq.on = true;
      Object.assign(c.peq.bands[2]!, { freq: f, gainDb: -8, q: 0.92 });
    });
  }, [VOX1, ring]);
  await expect.poll(() => lastHint(page)).toMatch(/too wide/);
  // Narrow it to 1/3 oct (Q 4.32).
  await page.evaluate(([v]) => {
    (window as unknown as Win).__foh.store.update((d) => {
      d.mix.channels[v!]!.peq.bands[2]!.q = 4.32;
    });
  }, [VOX1]);
  await expectDone(page, 10_000);
});

test('Problem song: Pk first, then the vocal, then the bass', async ({ page }) => {
  test.setTimeout(120_000);
  await openWithSong(page);
  await startLesson(page, 'l4-problem-song', 'problem-song');
  const st0 = await state(page);
  const hot = st0.mix.channels.findIndex((c) => c.source === 'stem' && c.preamp.gainDb > 0);
  expect([KICK, SNARE]).toContain(hot);
  expect(st0.scenario!.extraFaults).toHaveLength(1);
  await play(page);
  await expect.poll(() => lastHint(page), { timeout: 15_000 }).toBe(`${st0.mix.channels[hot]!.name} is hitting Pk; lower its Gain.`);
  // The tone fixed first does not hide the Pk.
  await page.evaluate(([b]) => {
    (window as unknown as Win).__foh.store.update((d) => {
      const c = d.mix.channels[b!]!;
      c.peq.on = true;
      Object.assign(c.peq.bands[1]!, { freq: 160, gainDb: -4 });
    });
  }, [BASS]);
  await page.waitForTimeout(1000);
  expect(await lastHint(page)).toMatch(/hitting Pk/);
  // Gain down so the peaks sit near 0, then the vocal up over the band.
  await page.evaluate(([h, v]) => {
    (window as unknown as Win).__foh.store.update((d) => {
      d.mix.channels[h!]!.preamp.gainDb = 10;
      d.mix.channels[v!]!.fader = 0.85;
    });
  }, [hot, VOX1]);
  await expectDone(page, 80_000);
});

test('Quick fixes: three timed events fire while playing and are fixed in time', async ({ page }) => {
  test.setTimeout(120_000);
  await openWithSong(page);
  await page.evaluate(() => (window as unknown as Win).__mixbenchCourse.selectLesson('l4-quick-fixes'));
  await expect(page.getByTestId('course-lesson-title')).toHaveText('5. Quick fixes');
  await expect.poll(async () => (await result(page))?.step).toEqual({ n: 1, of: 3, label: 'Channel over Pk', secondsLeft: null, phase: 'armed' });
  await expect(page.getByTestId('course-stepinfo')).toHaveText('Step 1 of 3: Channel over Pk');
  await expect(page.getByTestId('course-hint')).toHaveText('Keep playing. Keep your eyes moving across the meters, not on one channel.');
  await play(page);

  // 1: a band channel jumps over Pk. Its Gain goes back to where it was.
  await expect.poll(async () => (await result(page))?.step?.phase, { timeout: 20_000 }).toBe('live');
  await expect(page.getByTestId('course-stepinfo')).toHaveText(/^Step 1 of 3: Channel over Pk, \d+ s$/);
  const hot = (await state(page)).mix.channels.findIndex((c) => c.source === 'stem' && c.preamp.gainDb > 0);
  expect(hot).toBeGreaterThanOrEqual(0);
  expect(hot).not.toBe(VOX1);
  await page.evaluate((h) => (window as unknown as Win).__foh.store.update((d) => (d.mix.channels[h]!.preamp.gainDb = 0)), hot);
  await expect.poll(async () => (await result(page))?.step?.n, { timeout: 15_000 }).toBe(2);

  // 2: VOX 1 drops out (muted). Unmute it.
  await expect.poll(async () => (await result(page))?.step?.phase, { timeout: 30_000 }).toBe('live');
  expect((await state(page)).mix.channels[VOX1]!.mute).toBe(true);
  await page.evaluate((v) => (window as unknown as Win).__foh.store.update((d) => (d.mix.channels[v]!.mute = false)), VOX1);
  await expect.poll(async () => (await result(page))?.step?.n, { timeout: 5_000 }).toBe(3);

  // 3: the cue shows at once. The BAND mute group handles it with one key.
  await expect.poll(async () => (await result(page))?.step?.phase, { timeout: 30_000 }).toBe('live');
  await expect(page.getByTestId('course-hint')).toHaveText('Cue: the song ends here and a spoken prayer starts. Mute the band, keep the vocals open.');
  await page.evaluate(() =>
    (window as unknown as Win).__foh.store.update((d) => {
      for (const g of d.mix.muteGroups) if (g.name === 'BAND') g.on = true;
    }),
  );
  await expect.poll(async () => (await result(page))?.done, { timeout: 5_000 }).toBe(true);
  await expect(page.getByTestId('course-state')).toHaveText('Done');
  const st = await state(page);
  expect(st.mix.channels[VOX1]!.mute).toBe(false);
  expect(st.mix.channels[hot]!.preamp.gainDb).toBe(0); // the fixes stay
});

test('Quick fixes: a missed event is taken back and comes again on the next pass', async ({ page }) => {
  test.setTimeout(90_000);
  await openWithSong(page, 12);
  await page.evaluate(() => (window as unknown as Win).__mixbenchCourse.selectLesson('l4-quick-fixes'));
  await play(page);
  await expect.poll(async () => (await result(page))?.step?.phase, { timeout: 20_000 }).toBe('live');
  const hot = (await state(page)).mix.channels.findIndex((c) => c.source === 'stem' && c.preamp.gainDb > 0);
  // No fix: after 15 playing seconds the Gain goes back and the miss line shows.
  await expect.poll(async () => (await result(page))?.cue, { timeout: 25_000 }).toBe('Too slow that time. It comes back on the next pass of the song.');
  expect((await state(page)).mix.channels[hot]!.preamp.gainDb).toBe(0);
  await expect.poll(async () => (await result(page))?.step?.phase, { timeout: 20_000 }).toBe('live');
  expect((await result(page))?.step?.n).toBe(1);
});

test('Quick fixes keeps running with the Learn panel closed: chip with the step, a miss toasts, a fix counts', async ({ page }) => {
  test.setTimeout(90_000);
  await openWithSong(page, 12);
  await page.evaluate(() => (window as unknown as Win).__mixbenchCourse.selectLesson('l4-quick-fixes'));
  await expect(page.getByTestId('course-lesson-title')).toHaveText('5. Quick fixes');
  await page.getByTestId('course-close').click();
  await expect(page.getByTestId('course')).toBeHidden();
  const chip = page.getByTestId('run-chip');
  await expect(chip).toHaveText('Lesson: Quick fixesStep 1 of 3');
  await expect(page.getByTestId('learn-open')).toHaveAttribute('aria-pressed', 'true');
  await play(page);

  // The event fires with the panel closed; the chip counts the seconds down.
  await expect.poll(async () => (await result(page))?.step?.phase, { timeout: 20_000 }).toBe('live');
  await expect(chip.locator('.tb-run-detail')).toHaveText(/^Step 1 of 3, \d+ s$/);
  const hot = (await state(page)).mix.channels.findIndex((c) => c.source === 'stem' && c.preamp.gainDb > 0);
  expect(hot).toBeGreaterThanOrEqual(0);

  // Too slow: the miss line comes as a toast, since the panel is not there to show it.
  await expect(page.getByTestId('toast').filter({ hasText: 'Too slow that time.' })).toBeVisible({ timeout: 25_000 });
  expect((await state(page)).mix.channels[hot]!.preamp.gainDb).toBe(0);

  // Next pass: fixed with the panel closed, it counts and the run moves on.
  await expect.poll(async () => (await result(page))?.step?.phase, { timeout: 20_000 }).toBe('live');
  const hot2 = (await state(page)).mix.channels.findIndex((c) => c.source === 'stem' && c.preamp.gainDb > 0);
  await page.evaluate((h) => (window as unknown as Win).__foh.store.update((d) => (d.mix.channels[h]!.preamp.gainDb = 0)), hot2);
  await expect.poll(async () => (await result(page))?.step?.n, { timeout: 15_000 }).toBe(2);
  await expect(chip.locator('.tb-run-detail')).toHaveText(/^Step 2 of 3/);

  // The chip reopens the panel on the Course tab, the run still going.
  await chip.click();
  await expect(page.getByTestId('course-lesson-title')).toHaveText('5. Quick fixes');
  await expect(page.getByTestId('course-stepinfo')).toContainText('Step 2 of 3');
  await expect(chip).toBeHidden();
});

test('a scenario lesson keeps its scenario with the Learn panel closed', async ({ page }) => {
  test.setTimeout(60_000);
  await openWithSong(page);
  await startLesson(page, 'l4-snare-gate', 'snare-spill');
  await page.getByTestId('course-close').click();
  await expect(page.getByTestId('run-chip')).toHaveText('Lesson: Snare gate');
  await page.waitForTimeout(300);
  expect((await state(page)).scenario).toMatchObject({ id: 'snare-spill', origin: 'course' });
  // Picking another lesson ends it.
  await page.evaluate(() => (window as unknown as Win).__mixbenchCourse.selectLesson('l4-quick-fixes'));
  await expect.poll(async () => (await state(page)).scenario).toBeNull();
});
