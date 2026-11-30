// Course Level 3: each lesson runs its practice scenario. Boomy room (room sim, settings check) and
// Vocal gets lost (real playback: GR on loud phrases, vocal against the band) on a generated song.
import { expect, test, type Page } from '@playwright/test';
import { zipSync } from 'fflate';

const SR = 48000;

function wav(fn: (t: number) => number, seconds: number): Uint8Array {
  const n = Math.floor(seconds * SR);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, fn(i / SR))) * 32767), 44 + i * 2);
  return new Uint8Array(buf);
}

const SECONDS = 20;
/** Vocal: 1.6 s phrases every 2 s, loud and soft in turn. */
const vocal = (t: number): number => {
  const k = Math.floor(t / 2);
  if (t % 2 > 1.6) return 0;
  const amp = k % 2 === 0 ? 0.9 : 0.36; // soft phrases 8 dB under
  return amp * (0.8 * Math.sin(2 * Math.PI * 300 * t) + 0.2 * Math.sin(2 * Math.PI * 900 * t));
};
const kick = (t: number): number => {
  const p = t % 0.5;
  return 0.5 * Math.sin(2 * Math.PI * 60 * p) * Math.exp(-p * 12);
};
const bass = (t: number): number => 0.2 * Math.sin(2 * Math.PI * 82 * t);

function song(): Buffer {
  return Buffer.from(
    zipSync({
      'Song/01_Kick.wav': wav(kick, SECONDS),
      'Song/06_Bass.wav': wav(bass, SECONDS),
      'Song/LeadVox.wav': wav(vocal, SECONDS),
    }),
  );
}

type Ch = {
  name: string; source: string; fader: number; mute: boolean;
  hpf: { on: boolean; freq: number };
  peq: { on: boolean; bands: { freq: number; gainDb: number; q: number; type: string }[] };
  comp: { on: boolean; thresholdDb: number; ratio: number; makeupDb: number; attackMs: number; releaseMs: number };
  preamp: { gainDb: number };
};
type St = { scenario: { id: string; origin: string; room: unknown } | null; mix: { channels: Ch[] }; transport: { playing: boolean } };
type Win = {
  __foh: { store: { get(): St; update(fn: (d: St) => void): void } };
  __mixbenchCourse: { selectLesson(id: string): void; lastHint(): string };
};
const state = (page: Page) => page.evaluate(() => (window as unknown as Win).__foh.store.get());
const KICK = 0, BASS = 5, VOX1 = 15;

async function openWithSong(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.locator('.welcome-close').click();
  await page.getByTestId('load-files').setInputFiles([{ name: 'Song.zip', mimeType: 'application/zip', buffer: song() }]);
  await expect.poll(async () => (await state(page)).mix.channels.filter((c) => c.source === 'stem').length).toBe(3);
  await page.getByTestId('learn-open').click();
}

test('Boomy room lesson: starts the scenario with the room, passes on settings, leaving ends it', async ({ page }) => {
  await openWithSong(page);
  await page.evaluate(() => (window as unknown as Win).__mixbenchCourse.selectLesson('l3-boomy-room'));
  await expect(page.getByTestId('course-lesson-title')).toHaveText('1. Boomy room');
  await expect(page.getByTestId('course-task')).toContainText('Cut Bass by 3 dB or more');
  await expect.poll(async () => (await state(page)).scenario?.id).toBe('boomy-room');
  expect((await state(page)).scenario?.origin).toBe('course');
  await expect(page.getByTestId('room-chip')).toHaveText('Room sim ON');
  await expect(page.getByTestId('course-state')).toHaveText('Not yet');

  await page.evaluate(([b, v]) => {
    (window as unknown as Win).__foh.store.update((d) => {
      const lm = d.mix.channels[b!]!.peq.bands[1]!;
      lm.gainDb = -4;
      lm.freq = 160;
      d.mix.channels[v!]!.hpf.on = true; // Kick may keep its HPF out
    });
  }, [BASS, VOX1]);
  await expect(page.getByTestId('course-state')).toHaveText('Done');
  expect((await state(page)).mix.channels[KICK]!.hpf.on).toBe(false);

  // Leaving the lesson ends the scenario and the room.
  await page.evaluate(() => (window as unknown as Win).__mixbenchCourse.selectLesson('l2-hpf'));
  await expect.poll(async () => (await state(page)).scenario).toBeNull();
  await expect(page.getByTestId('room-chip')).toBeHidden();
});

test('Vocal gets lost lesson passes on real playback with the comp set', async ({ page }) => {
  test.setTimeout(90_000);
  await openWithSong(page);
  await page.evaluate(() => (window as unknown as Win).__mixbenchCourse.selectLesson('l3-vocal-lost'));
  await expect.poll(async () => (await state(page)).scenario?.id).toBe('vocal-lost');
  // Comp off: says so before anything else.
  await page.keyboard.press('Space');
  await expect.poll(async () => (await state(page)).transport.playing).toBe(true);

  await page.evaluate(([v]) => {
    (window as unknown as Win).__foh.store.update((d) => {
      for (const c of d.mix.channels) if (c.source === 'stem') c.preamp.gainDb = 0;
      const comp = d.mix.channels[v!]!.comp;
      comp.on = true;
      comp.ratio = 3;
      comp.thresholdDb = -20;
      comp.attackMs = 5;
      comp.releaseMs = 100;
      comp.makeupDb = 6;
    });
  }, [VOX1]);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as Win).__mixbenchCourse.lastHint()), { timeout: 60_000, intervals: [1000] })
    .toBe('');
  await expect(page.getByTestId('course-state')).toHaveText('Done');
});

test('Quiet intro lesson passes on real playback with comp and make-up Gain', async ({ page }) => {
  test.setTimeout(90_000);
  await openWithSong(page);
  await page.evaluate(() => (window as unknown as Win).__mixbenchCourse.selectLesson('l3-quiet-intro'));
  await expect.poll(async () => (await state(page)).scenario?.id).toBe('quiet-intro');
  await page.keyboard.press('Space');
  await page.evaluate(([v]) => {
    (window as unknown as Win).__foh.store.update((d) => {
      for (const c of d.mix.channels) if (c.source === 'stem') c.preamp.gainDb = 0;
      const comp = d.mix.channels[v!]!.comp;
      comp.on = true;
      comp.ratio = 3;
      comp.thresholdDb = -15;
      comp.attackMs = 5;
      comp.releaseMs = 100;
      comp.makeupDb = 9;
    });
  }, [VOX1]);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as Win).__mixbenchCourse.lastHint()), { timeout: 60_000, intervals: [1000] })
    .toBe('');
  await expect(page.getByTestId('course-state')).toHaveText('Done');
});
