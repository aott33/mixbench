// Course Level 5 "Master" in the app, on a song generated at test time (kick and snare from tests/drums.ts,
// bass, a lead vocal with loud and soft phrases, a backing vocal). Each lesson is driven to a pass.
import { expect, test, type Page } from '@playwright/test';
import { zipSync } from 'fflate';
import { drumSong } from '../tests/drums';
import { dbToFaderPos } from '../src/audio/dsp/math';

/** The channel Library key that is showing (knob panel, or the screen title bar while Learn is docked). */
const libKey = (page: Page) => page.locator('[data-testid="lib-key"]:visible, [data-testid="screen-lib-key"]:visible').first();

const SR = 48000;
const SECONDS = 20;

function wavBytes(samples: (i: number) => number, n: number): Uint8Array {
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples(i))) * 32767), 44 + i * 2);
  return new Uint8Array(buf);
}
const wav = (fn: (t: number) => number): Uint8Array => wavBytes((i) => fn(i / SR), SECONDS * SR);

/** Lead vocal: 1.6 s phrases every 2 s, loud and soft in turn (the loudest stem, as in the Level 3 test). */
const lead = (t: number): number => {
  if (t % 2 > 1.6) return 0;
  const amp = Math.floor(t / 2) % 2 === 0 ? 0.9 : 0.36;
  return amp * (0.8 * Math.sin(2 * Math.PI * 300 * t) + 0.2 * Math.sin(2 * Math.PI * 900 * t));
};
const backing = (t: number): number => (t % 4 < 3 ? 0.25 * Math.sin(2 * Math.PI * 450 * t) : 0);
const bass = (t: number): number => 0.2 * Math.sin(2 * Math.PI * 82 * t);

function song(): Buffer {
  const drums = drumSong(SECONDS, SR, 11);
  return Buffer.from(
    zipSync({
      'Song/01_Kick.wav': wavBytes((i) => drums.kick[i]!, drums.kick.length),
      'Song/02_Snare.wav': wavBytes((i) => drums.snare[i]!, drums.snare.length),
      'Song/06_Bass.wav': wav(bass),
      'Song/LeadVox.wav': wav(lead),
      'Song/BackVox.wav': wav(backing),
    }),
  );
}

type Band = { freq: number; gainDb: number; q: number; type: string };
type Ch = {
  name: string; source: string; stemId: string | null; fader: number; mute: boolean; fxSendDb: number;
  hpf: { on: boolean; freq: number; slope: number };
  peq: { on: boolean; bands: Band[] };
  comp: { on: boolean; thresholdDb: number; ratio: number; makeupDb: number; attackMs: number; releaseMs: number };
  preamp: { gainDb: number };
};
type St = {
  scenario: { id: string; origin: string; target: number | null; room: unknown } | null;
  mix: { channels: Ch[]; layers: (number | null)[][]; muteGroups: { name: string; on: boolean }[] };
  transport: { playing: boolean; duration: number };
  ui: { layer: number; selected: number; tab: string; screen: string };
};
type Scene = { id: string; name: string };
type StepInfo = { n: number; of: number; label: string; secondsLeft: number | null; phase: string };
type Res = { done: boolean; hint?: string; cue?: string; step?: StepInfo };
type Win = {
  __foh: {
    store: { get(): St; update(fn: (d: St) => void): void };
    engine: { inputPeakAtUnityDb(stemId: string): number | null };
    scenes: {
      list: { scenes: Scene[] };
      storeNew(): Scene | null;
      rename(id: string, name: string): void;
      recall(id: string): void;
      recallNext(): void;
      overwrite(id: string): void;
      move(id: string, dir: 1 | -1): void;
      exportAll(): void;
    };
  };
  __mixbenchCourse: { selectLesson(id: string): void; lastHint(): string; lastResult(): Res | null };
};

const KICK = 0, SNARE = 1, BASS = 5, VOX1 = 15, VOX2 = 16, MC = 19;
const STEMS = [KICK, SNARE, BASS, VOX1, VOX2];
const ZERO = dbToFaderPos(0);
const FADER_PLUS5 = dbToFaderPos(5);

const state = (page: Page) => page.evaluate(() => (window as unknown as Win).__foh.store.get());
const result = (page: Page) => page.evaluate(() => (window as unknown as Win).__mixbenchCourse.lastResult());
const lastHint = (page: Page) => page.evaluate(() => (window as unknown as Win).__mixbenchCourse.lastHint());
const update = (page: Page, fn: string, arg: unknown = null): Promise<void> =>
  page.evaluate(
    ([src, a]) => {
      const f = new Function('d', 'a', src as string) as (d: St, a: unknown) => void;
      (window as unknown as Win).__foh.store.update((d) => f(d, a));
    },
    [fn, arg] as const,
  );
const scenesApi = <T>(page: Page, fn: string, arg: unknown = null): Promise<T> =>
  page.evaluate(
    ([src, a]) => (new Function('s', 'a', src as string) as (s: Win['__foh']['scenes'], a: unknown) => T)((window as unknown as Win).__foh.scenes, a),
    [fn, arg] as const,
  );

async function openWithSong(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.locator('.welcome-close').click();
  await page.getByTestId('load-files').setInputFiles([{ name: 'Song.zip', mimeType: 'application/zip', buffer: song() }]);
  await expect.poll(async () => (await state(page)).mix.channels.filter((c) => c.source === 'stem').length).toBe(5);
  await page.getByTestId('learn-open').click();
}

async function play(page: Page): Promise<void> {
  if ((await state(page)).transport.playing) return;
  await page.keyboard.press('Space');
  await expect.poll(async () => (await state(page)).transport.playing).toBe(true);
}

/** Gains so every stem peaks near +4 on the meter, faders at 0. */
async function setCleanGains(page: Page): Promise<void> {
  await page.evaluate(
    ([stems, zero]) => {
      const w = window as unknown as Win;
      w.__foh.store.update((d) => {
        for (const id of stems as number[]) {
          const c = d.mix.channels[id]!;
          const peak = w.__foh.engine.inputPeakAtUnityDb(c.stemId ?? '') ?? -30;
          c.preamp.gainDb = Math.max(0, Math.round(4 - (peak + 18)));
          c.fader = zero as number;
        }
      });
    },
    [STEMS, ZERO] as const,
  );
}

/** Walk-in, Song and Talk stored (Song stored first, then moved into place, to use Up/Down). Returns their ids. */
async function storeServiceScenes(page: Page): Promise<{ walk: string; song: string; talk: string }> {
  const store = (name: string): Promise<string> =>
    scenesApi<string>(page, 'const sc = s.storeNew(); s.rename(sc.id, a); return sc.id;', name);
  // Song: everything open, reverb on the lead vocal.
  await update(page, 'for (const g of d.mix.muteGroups) g.on = false; for (const c of d.mix.channels) c.mute = false; d.mix.channels[a].fxSendDb = -12;', VOX1);
  const songId = await store('Song');
  // Walk-in: vocals muted, FX muted by its group.
  await update(page, "d.mix.channels[15].mute = true; d.mix.channels[16].mute = true; d.mix.muteGroups.find((g) => g.name === 'FX').on = true;");
  const walkId = await store('Walk-in');
  // Talk: band group, vocals on their own keys (the VOX group would take MC too), FX group, MC up.
  await update(page, "d.mix.muteGroups.find((g) => g.name === 'BAND').on = true; d.mix.channels[19].fader = a;", ZERO);
  const talkId = await store('Talk');
  await scenesApi(page, 's.move(a, -1);', walkId);
  expect((await scenesApi<Scene[]>(page, 'return s.list.scenes;')).map((s) => s.name)).toEqual(['Walk-in', 'Song', 'Talk']);
  return { walk: walkId, song: songId, talk: talkId };
}

test('Layers for the service: one layer holds every song channel with VOX 1 next to MC', async ({ page }) => {
  await openWithSong(page);
  await page.evaluate(() => (window as unknown as Win).__mixbenchCourse.selectLesson('l5-service-layers'));
  await expect(page.getByTestId('course-lesson-title')).toContainText('Layers for the service');
  await expect(page.getByTestId('course-task')).toHaveText(
    'On layer C, D, E or F, put every channel with a song on it plus MC, with VOX 1 and MC next to each other, then Sel VOX 1 from that layer.',
  );
  await expect.poll(() => lastHint(page)).toBe('Open Setup > Layers, press layer key C and put VOX 1 on a strip.');

  // Layer C: VOX 1 and MC only first (the copy shortcut), then the whole service.
  await update(page, 'd.mix.layers[2] = Array(24).fill(null); d.mix.layers[2][0] = 15; d.mix.layers[2][1] = 19;');
  await expect.poll(() => lastHint(page)).toBe('Copy layer on A, Paste layer on C, then move strips.');
  await update(page, 'd.mix.layers[2] = [0, 1, 5, 16, 15, 19, ...Array(18).fill(null)];');
  await expect.poll(() => lastHint(page)).toBe('Press layer key C, then Sel on VOX 1.');
  await page.locator('.layer-key[data-layer="2"]').click();
  await expect.poll(async () => (await state(page)).ui.layer).toBe(2);
  await page.locator('.strip[data-strip="4"] .strip-sel').click();
  await expect.poll(async () => (await state(page)).ui.selected).toBe(VOX1);
  await expect(page.getByTestId('course-state')).toHaveText('Done');
});

test('Your vocal chain: store, Comp entry, Reset, recall, Gain, Comp on VOX 2', async ({ page }) => {
  test.setTimeout(90_000);
  await openWithSong(page);
  await page.evaluate(() => (window as unknown as Win).__mixbenchCourse.selectLesson('l5-vocal-chain'));
  await play(page);
  const tab = (t: string) => update(page, "d.ui.tab = a; d.ui.screen = 'processing';", t);
  const sel = async (ch: number) => {
    await page.locator(`.strip[data-channel="${ch}"] .strip-sel`).click();
    await expect.poll(async () => (await state(page)).ui.selected).toBe(ch);
  };
  // The block Lib key can sit under the Learn panel at 1366 wide: press it without a pointer.
  // The channel Library key: on the knob panel, or in the screen's title bar while the Learn panel is docked.
  const press = (testid: string) => (testid === 'lib-key' ? libKey(page).click() : page.getByTestId(testid).dispatchEvent('click'));
  const storeEntry = async (open: string, name: string) => {
    await press(open);
    await page.getByTestId('lib-store').click();
    await page.getByTestId('lib-name').fill(name);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('toast').filter({ hasText: `Stored ${name}` })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('library')).toHaveCount(0);
  };
  const recallEntry = async (open: string, name: string) => {
    await press(open);
    await page.getByTestId('lib-user').locator('.lib-item', { hasText: name }).click();
    await page.getByTestId('lib-recall').click();
    await expect(page.getByTestId('library')).toHaveCount(0);
  };

  await sel(VOX1);
  await update(page, 'const c = d.mix.channels[a]; c.hpf.on = true; c.hpf.freq = 110; c.comp.on = true; c.comp.ratio = 3; c.comp.thresholdDb = -10; c.peq.bands[2].gainDb = -2;', VOX1);
  await tab('preamp');
  await storeEntry('lib-key', 'Lead chain');
  await tab('comp');
  await storeEntry('lib-comp', 'Vocal comp');
  await expect.poll(() => lastHint(page)).toMatch(/^Press Reset, then Sel on VOX 1/);

  // A new Sunday: Reset, then the chain comes back from the library, Gain set again.
  await page.getByTestId('key-reset').click();
  await page.locator(`.strip[data-channel="${VOX1}"] .strip-sel`).click();
  await expect.poll(async () => (await state(page)).mix.channels[VOX1]!.preamp.gainDb).toBe(0);
  await page.getByTestId('key-reset').click(); // disarm, so the next Sel only selects
  await tab('hpf');
  await recallEntry('lib-key', 'Lead chain');
  expect((await state(page)).mix.channels[VOX1]!.hpf).toMatchObject({ on: true, freq: 110 });
  await expect.poll(() => lastHint(page), { timeout: 15_000 }).toBe('Raise Gain on VOX 1. The recall left Preamp alone, so it is back at 0.');
  await page.evaluate((v) => {
    const w = window as unknown as Win;
    w.__foh.store.update((d) => {
      const c = d.mix.channels[v]!;
      c.preamp.gainDb = Math.max(0, Math.round(4 - ((w.__foh.engine.inputPeakAtUnityDb(c.stemId ?? '') ?? -30) + 18)));
    });
  }, VOX1);
  await expect.poll(() => lastHint(page), { timeout: 20_000 }).toBe('Sel VOX 2, open Comp, press Lib and Recall your Comp entry.');

  await sel(VOX2);
  await tab('comp');
  await recallEntry('lib-comp', 'Vocal comp');
  await expect(page.getByTestId('course-state')).toHaveText('Done', { timeout: 10_000 });
  expect((await state(page)).mix.channels[VOX2]!.comp).toMatchObject({ on: true, ratio: 3, thresholdDb: -10 });
});

test('Scenes for the service: store three, put them in order, recall them in order', async ({ page }) => {
  await openWithSong(page);
  await page.evaluate(() => (window as unknown as Win).__mixbenchCourse.selectLesson('l5-service-scenes'));
  await expect.poll(() => lastHint(page)).toBe('Open the Scenes screen and press Store, then Rename. Walk-in, Song and Talk still to go.');
  const ids = await storeServiceScenes(page);
  await expect.poll(() => lastHint(page)).toBe('Recall Walk-in, then press N for each next part.');
  await scenesApi(page, 's.recall(a);', ids.walk);
  await scenesApi(page, 's.recallNext();');
  await expect.poll(() => lastHint(page)).toBe('Recall Walk-in, then press N for each next part.');
  await scenesApi(page, 's.recallNext();');
  await expect(page.getByTestId('course-state')).toHaveText('Done');
});

test('Sunday run-through: five timed steps on a short song, with a mid-song fault fixed while it plays', async ({ page }) => {
  test.setTimeout(240_000);
  await openWithSong(page);
  await play(page);
  const ids = await storeServiceScenes(page);
  await page.evaluate(() => (window as unknown as Win).__mixbenchCourse.selectLesson('l5-sunday-run'));
  await expect(page.getByTestId('course-lesson-title')).toContainText('Sunday run-through');
  const step = async () => (await result(page))?.step;
  const res = () => result(page);
  await expect.poll(res).toMatchObject({ step: { n: 1, of: 5, label: 'Soundcheck', phase: 'armed' } });
  await expect(page.getByTestId('course-hint')).toHaveText('Recall Song on the Scenes screen.');

  // 1. Soundcheck: the Song recall fires it and two band stems go over Pk.
  const gainsBefore = (await state(page)).mix.channels.map((c) => c.preamp.gainDb);
  await scenesApi(page, 's.recall(a);', ids.song);
  await expect.poll(res).toMatchObject({ step: { n: 1, phase: 'live' } });
  const heated = (await state(page)).mix.channels.map((c, i) => (c.preamp.gainDb > gainsBefore[i]! ? i : -1)).filter((i) => i >= 0);
  expect(heated).toHaveLength(2);
  for (const id of heated) expect([KICK, SNARE, BASS]).toContain(id);
  expect((await step())?.secondsLeft).toBeGreaterThan(170);
  await expect(page.getByTestId('course-task')).toHaveText('Recall Song, press Play and set every channel so peaks sit between -6 and +12 with no Pk. Recall safe keeps these gains through the next recalls.');
  // Scenes are held while the soundcheck runs.
  expect(await scenesApi(page, 'return s.storeNew();')).toBeNull();
  await expect(page.getByTestId('toast').filter({ hasText: 'Finish this part of the run first.' })).toBeVisible();
  await setCleanGains(page);
  await expect.poll(res, { timeout: 30_000 }).toMatchObject({ step: { n: 2, label: 'Walk-in' } });
  const cleanGains = (await state(page)).mix.channels.map((c) => c.preamp.gainDb);

  // 2. Walk-in: the Preamp recall safe keeps the soundcheck gains through the recall.
  await scenesApi(page, 's.recall(a);', ids.walk);
  await expect.poll(res).toMatchObject({ step: { n: 3, label: 'Song 1', phase: 'armed' } });
  expect((await state(page)).mix.channels.map((c) => c.preamp.gainDb)).toEqual(cleanGains);

  // 3. Song 1: the recall starts the hidden fault; it arrives partway through the song.
  await scenesApi(page, 's.recall(a);', ids.song);
  await expect.poll(res).toMatchObject({ step: { n: 3, phase: 'live' } });
  const sc = (await state(page)).scenario!;
  expect(sc.room).toBeNull();
  expect(['edgy-notes', 'boomy-room']).toContain(sc.id);
  expect(sc.target).toBe(sc.id === 'edgy-notes' ? VOX1 : BASS);
  expect(await scenesApi(page, 'return s.storeNew();')).toBeNull(); // held while the fault runs
  // The countdown is the playing time to the onset plus 90 s; wait for the onset.
  await expect.poll(async () => (await step())?.secondsLeft ?? 999, { timeout: 30_000 }).toBeLessThanOrEqual(89.5);
  if (sc.id === 'edgy-notes') {
    await update(page, 'const c = d.mix.channels[a]; c.peq.on = true; Object.assign(c.peq.bands[2], { freq: 3200, gainDb: -4, q: 4 });', VOX1);
  } else {
    await update(page, 'const c = d.mix.channels[a]; c.peq.on = true; Object.assign(c.peq.bands[1], { freq: 160, gainDb: -6, q: 1.4 });', BASS);
  }
  await expect.poll(res, { timeout: 20_000 }).toMatchObject({ step: { n: 4, label: 'Talk' } });
  expect((await state(page)).scenario).toBeNull(); // the fault stopped, the fix stayed
  const fixed = (await state(page)).mix.channels[sc.id === 'edgy-notes' ? VOX1 : BASS]!;
  expect(fixed.peq.on).toBe(true);

  // 4. Talk (held 3 s), 5. Song 2 (20 s with no Pk).
  await scenesApi(page, 's.recall(a);', ids.talk);
  await expect.poll(res, { timeout: 10_000 }).toMatchObject({ step: { n: 5, label: 'Song 2' } });
  await scenesApi(page, 's.recall(a);', ids.song);
  await expect.poll(res, { timeout: 40_000 }).toMatchObject({ done: true }); // a failure prints the step, hint and cue
  await expect(page.getByTestId('course-state')).toHaveText('Done');
  expect((await step())).toMatchObject({ n: 5, of: 5, phase: 'complete' });
});

test('Hand it on: a blind fix within 4 minutes, then the handover pack', async ({ page }) => {
  test.setTimeout(150_000);
  await openWithSong(page);
  const ids = await storeServiceScenes(page);
  await scenesApi(page, 's.recall(a);', ids.song); // the whole band open for the practice
  // A user Channel entry to hand on.
  await update(page, "d.ui.selected = 15; d.ui.tab = 'preamp'; d.ui.screen = 'processing';");
  await libKey(page).click();
  await page.getByTestId('lib-store').click();
  await page.getByTestId('lib-name').fill('Lead chain');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');

  await page.evaluate(() => (window as unknown as Win).__mixbenchCourse.selectLesson('l5-hand-on'));
  await expect(page.getByTestId('course-task')).toHaveText('Find and fix what is wrong in this mix within 4 minutes.');
  await expect.poll(async () => (await state(page)).scenario?.id ?? null, { timeout: 15_000 }).not.toBeNull();
  const id = (await state(page)).scenario!.id;
  expect(id).not.toBe('boomy-room');
  await expect.poll(async () => (await result(page))?.step, { timeout: 15_000 }).toMatchObject({ n: 1, of: 2, label: 'Blind fix', phase: 'live' });
  expect((await result(page))?.step?.secondsLeft).toBeGreaterThan(230);
  await play(page);

  // Blind: the panel never names the problem, and only wait lines show.
  const panelText = await page.getByTestId('course').innerText();
  for (const title of ['Inputs too hot', 'Vocal sounds thin', 'Bright vocal', 'Edgy loud notes', 'Vocal gets lost', 'Quiet intro']) expect(panelText).not.toContain(title);

  // The fix for whichever problem was picked (the test may read the hidden pick).
  switch (id) {
    case 'hot-inputs':
      await setCleanGains(page);
      break;
    case 'thin-vocal':
      await update(page, 'd.mix.channels[a].hpf.freq = 100;', VOX1);
      break;
    case 'bright-vocal':
      await update(page, 'const c = d.mix.channels[a]; c.peq.on = true; Object.assign(c.peq.bands[3], { freq: 6000, gainDb: -3 });', VOX1);
      break;
    case 'edgy-notes':
      await update(page, 'const c = d.mix.channels[a]; c.peq.on = true; Object.assign(c.peq.bands[2], { freq: 3200, gainDb: -4, q: 4 });', VOX1);
      break;
    case 'vocal-lost':
    case 'quiet-intro':
      await update(
        page,
        `for (const c of d.mix.channels) if (c.source === 'stem') c.preamp.gainDb = 0;
         const c = d.mix.channels[a.v]; c.fader = a.f;
         Object.assign(c.comp, { on: true, ratio: 3, thresholdDb: a.thr, attackMs: 5, releaseMs: 100, makeupDb: a.mk });`,
        { v: VOX1, f: FADER_PLUS5, thr: id === 'vocal-lost' ? -20 : -15, mk: id === 'vocal-lost' ? 6 : 9 },
      );
      break;
    default:
      throw new Error(`unexpected pick ${id}`);
  }
  await expect.poll(() => result(page), { timeout: 90_000, intervals: [1000] }).toMatchObject({ step: { n: 2 } });
  await expect.poll(async () => (await state(page)).scenario).toBeNull(); // the practice mix goes away

  // The handover pack, in any order: scenes, library, progress.
  await expect(page.getByTestId('course-hint')).toHaveText('On the Scenes screen press Export all.');
  await scenesApi(page, 's.exportAll();');
  await expect(page.getByTestId('course-hint')).toHaveText('Open Library and press Export.');
  await libKey(page).click();
  await page.getByTestId('lib-export').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('course-hint')).toHaveText('Press Export progress at the bottom of this panel.');
  await page.getByTestId('course-export').click();
  await expect(page.getByTestId('course-state')).toHaveText('Done');
});
