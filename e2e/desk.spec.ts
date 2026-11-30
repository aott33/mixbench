// Labelled desk: worship preset, stems land on named channels, soft keys, Copy / Paste / Reset, desk-lights meters.
import { expect, test, type Page } from '@playwright/test';

/** Tiny generated 16-bit mono WAV (sine) so no audio files are committed. */
function sineWav(freq: number, seconds: number, amp: number, sr = 48000): Buffer {
  const n = Math.floor(seconds * sr);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / sr) * amp * 32767), 44 + i * 2);
  return buf;
}

/** 24 stems named like a worship band's multitrack folder, one per preset channel. */
export const WORSHIP_FILES = [
  '01_Kick.wav', '02_Snare.wav', '03_Toms.wav', '04_OverheadsL.wav', '05_OverheadsR.wav', '06_Bass.wav',
  '07_AcGtr.wav', '08_Perc.wav', '09_ElecGtr1.wav', '10_ElecGtr2.wav', '11_ElecGtr3.wav', '12_SynthBass.wav',
  '13_Piano_DI.wav', '14_Synth.wav', '15_Tracks.wav', '16_LeadVox.wav', '17_BackingVox1.wav', '18_BackingVox2.wav',
  '19_BackingVox3.wav', '20_MC.wav', '21_Headset.wav', '22_HiHat.wav', '23_Room.wav', '24_Click.wav',
];

type Ch = {
  name: string; source: string; stemId: string | null; mute: boolean; pafl: boolean; fader: number;
  preamp: { gainDb: number }; hpf: { on: boolean; freq: number; slope: number }; comp: { thresholdDb: number; ratio: number }; pan: number;
};
type Foh = {
  store: {
    get(): {
      ui: { selected: number; armed: string | null; stripMeters: string };
      transport: { playing: boolean };
      mix: { channels: Ch[]; muteGroups: { name: string; channels: number[]; on: boolean }[] };
    };
    update(fn: (d: { ui: { selected: number }; mix: { channels: Ch[]; muteGroups: { on: boolean }[] } }) => void): void;
  };
  engine: { meters: { channels: { inPeakDb: number; outPeakDb: number }[] } };
};

const state = (page: Page) => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get());
const ch = async (page: Page, i: number): Promise<Ch> => (await state(page)).mix.channels[i]!;
const outDb = (page: Page, i: number) => page.evaluate((k) => (window as unknown as { __foh: Foh }).__foh.engine.meters.channels[k]!.outPeakDb, i);

async function openEmpty(page: Page, size = { width: 1366, height: 768 }): Promise<void> {
  await page.setViewportSize(size);
  await page.goto('/');
  await page.locator('.welcome-close').click();
  await expect(page.locator('.welcome')).toHaveCount(0);
}

async function openWithBand(page: Page, size = { width: 1366, height: 768 }): Promise<void> {
  await page.setViewportSize(size);
  await page.goto('/');
  await page.locator('.welcome-close').click();
  const files = WORSHIP_FILES.map((name, i) => ({ name, mimeType: 'audio/wav', buffer: sineWav(100 + i * 23, 0.5, 0.5) }));
  await page.getByTestId('load-files').setInputFiles(files);
  await expect.poll(async () => (await state(page)).mix.channels.filter((c) => c.source === 'stem').length).toBe(24);
}

test('the desk starts as the worship-band preset with VOX and BAND soft keys', async ({ page }) => {
  await openEmpty(page);
  const st = await state(page);
  expect(st.mix.channels.slice(0, 6).map((c) => c.name)).toEqual(['Kick', 'Snare', 'Tom/OH', 'OH L', 'OH R', 'Bass']);
  expect(st.mix.channels[15]!.name).toBe('VOX 1');
  expect(st.mix.channels[19]!.name).toBe('MC');
  expect(st.mix.channels[24]!.name).toBe('Ch 25');
  expect(st.mix.channels.every((c) => c.source === 'none')).toBe(true);
  expect(st.mix.muteGroups).toEqual([
    { name: 'VOX', channels: [15, 16, 17, 18, 19, 20], on: false },
    { name: 'BAND', channels: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14], on: false },
    { name: 'FX', channels: [21], on: false },
  ]);
  await expect(page.locator('.strip[data-strip="0"] .strip-name')).toHaveText('Kick');
  await expect(page.locator('.strip[data-strip="15"] .strip-name')).toHaveText('VOX 1');
  // Drum strips share one scribble colour; vocals another.
  const color = (i: number) => page.locator(`.strip[data-strip="${i}"] .strip-head`).evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await color(0)).toBe(await color(4));
  expect(await color(0)).not.toBe(await color(15));
  // Soft keys: PFL Clear, one key per group, TAP / REC disabled, named for assistive tech.
  const soft = page.getByTestId('softkeys');
  await expect(soft.locator('.softkey-group')).toHaveText(['VOX', 'BAND', 'FX']);
  await expect(soft.getByTestId('softkey-tap')).toBeDisabled();
  await expect(soft.getByTestId('softkey-rec')).toBeDisabled();
  await expect(soft.getByTestId('softkey-rec')).toHaveAttribute('aria-label', 'REC (not in Mixbench yet)');
  // Startup preset is not an undo step.
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('toast').filter({ hasText: 'Nothing to undo' })).toBeVisible();
  expect((await ch(page, 0)).name).toBe('Kick');
});

test('stems land on the channels whose names fit; the rest fill empty channels', async ({ page }) => {
  await openEmpty(page);
  await page.getByTestId('load-files').setInputFiles(
    ['01_Kick.wav', '05_OverheadsL.wav', '12_LeadVox.wav', '13_BackingVox1.wav', '08_ElecGtr2.wav', 'Piano_DI.wav', '03_HiHat.wav'].map((name, i) => ({
      name,
      mimeType: 'audio/wav',
      buffer: sineWav(200 + i * 50, 0.4, 0.5),
    })),
  );
  await expect(page.getByTestId('toast').filter({ hasText: 'Loaded 7 stems' })).toBeVisible();
  const st = await state(page);
  const on = (name: string) => st.mix.channels.find((c) => c.name === name)?.stemId;
  expect(on('Kick')).toBe('01_Kick.wav');
  expect(on('OH L')).toBe('05_OverheadsL.wav');
  expect(on('VOX 1')).toBe('12_LeadVox.wav');
  expect(on('VOX 2')).toBe('13_BackingVox1.wav');
  expect(on('Gtr 2')).toBe('08_ElecGtr2.wav');
  expect(on('Piano')).toBe('Piano_DI.wav');
  // The hi-hat has no desk channel: first empty channel (ch 2, "Snare"), renamed from the file.
  expect(st.mix.channels[1]!.stemId).toBe('03_HiHat.wav');
  expect(st.mix.channels[1]!.name).toBe('Hi-Hat');
  expect(st.mix.channels[2]!.source).toBe('none');
  expect(st.mix.channels[2]!.name).toBe('Tom/OH');
  // The matched channels keep their desk names and start at 0 dB.
  expect(st.mix.channels[0]!.fader).toBeCloseTo(0.75, 3);
  await expect(page.locator('.strip[data-strip="15"] .strip-src')).toHaveText('mono');
  // Selection landed on the first assigned channel.
  expect(st.ui.selected).toBe(0);

  // On a blank desk the old filename-order behaviour remains.
  await page.getByTestId('more-menu').click();
  await page.getByTestId('preset-blank-48').click();
  await expect(page.getByTestId('toast').filter({ hasText: 'Rename channels to Blank desk?' })).toBeVisible();
  await page.getByTestId('toast').filter({ hasText: 'Rename channels' }).getByText('Apply').click();
  await expect.poll(async () => (await ch(page, 0)).name).toBe('Ch 1');
  expect((await ch(page, 0)).stemId).toBe('01_Kick.wav'); // stems stay put
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await ch(page, 0)).name).toBe('Kick');
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(async () => (await ch(page, 0)).name).toBe('Ch 1');
  await page.getByTestId('load-files').setInputFiles([
    { name: '02_Snare.wav', mimeType: 'audio/wav', buffer: sineWav(300, 0.4, 0.5) },
    { name: '01_Kick.wav', mimeType: 'audio/wav', buffer: sineWav(80, 0.4, 0.5) },
  ]);
  await expect(page.getByTestId('toast').filter({ hasText: 'Loaded 2 stems' }).last()).toBeVisible();
  expect((await ch(page, 0)).name).toBe('Kick');
  expect((await ch(page, 1)).name).toBe('Snare');
  expect((await ch(page, 1)).stemId).toBe('02_Snare.wav');
});

test('VOX soft key mutes channels 16-21: post-fader meters drop to the floor, strips show the group-muted style, undo restores', async ({ page }) => {
  await openWithBand(page);
  await page.evaluate(() =>
    (window as unknown as { __foh: Foh }).__foh.store.update((d) => {
      for (const c of d.mix.channels) if (c.source === 'stem') c.preamp.gainDb = 30;
    }),
  );
  await page.keyboard.press(' ');
  await expect.poll(() => outDb(page, 15), { timeout: 5000 }).toBeGreaterThan(-40);
  await expect.poll(() => outDb(page, 0), { timeout: 5000 }).toBeGreaterThan(-40);

  const vox = page.getByTestId('softkeys').locator('.softkey-group[data-group="0"]');
  await expect(vox).toHaveText('VOX');
  await expect(vox).toHaveAttribute('aria-label', /mute 6 channels \(16-21\)/);
  await vox.click();
  await expect(vox).toHaveAttribute('aria-pressed', 'true');
  expect((await state(page)).mix.muteGroups[0]!.on).toBe(true);
  for (const i of [15, 16, 17, 18, 19, 20]) await expect.poll(() => outDb(page, i), { timeout: 5000 }).toBeLessThan(-100);
  expect(await outDb(page, 0)).toBeGreaterThan(-40); // the band keeps playing
  expect(await outDb(page, 21)).toBeGreaterThan(-40); // ch 22 is not in the group
  // Channel mutes are untouched; the strips show why they are silent.
  expect((await ch(page, 15)).mute).toBe(false);
  const mute16 = page.locator('.strip[data-channel="15"] .strip-mute');
  await expect(mute16).toHaveClass(/is-group-muted/);
  await expect(mute16).toHaveAttribute('aria-pressed', 'false');
  await expect(mute16).toHaveAttribute('aria-label', /muted by mute group VOX/);
  await expect(page.locator('.strip.is-group-muted')).toHaveCount(6);
  await expect(page.locator('.strip[data-channel="0"] .strip-mute')).not.toHaveClass(/is-group-muted/);
  // Group-muted strips scrolled off to the right get the red edge tab.
  await page.evaluate(() => (document.querySelector<HTMLElement>('.strips')!.scrollLeft = 0));
  await expect(page.getByTestId('edge-alert-right')).toHaveClass(/is-mute/);
  await expect(page.getByTestId('edge-alert-right')).toHaveAttribute('aria-label', /^\d muted channels to the right$/);
  // Group-muted style has a red border, distinct from a pressed Mute key.
  const border = await mute16.evaluate((el) => getComputedStyle(el).borderTopColor);
  expect(border).toBe('rgb(229, 72, 77)');
  await page.locator('.strip[data-channel="0"] .strip-mute').click();
  await expect(page.locator('.strip[data-channel="0"] .strip-mute')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(200); // let the key's 60 ms colour transition finish
  const look = (el: Element): string => `${getComputedStyle(el).backgroundColor}|${getComputedStyle(el).backgroundImage}|${getComputedStyle(el).color}`;
  const pressed = await page.locator('.strip[data-channel="0"] .strip-mute').evaluate(look);
  const half = await mute16.evaluate(look);
  expect(pressed).not.toBe(half);
  expect(pressed.startsWith('rgb(229, 72, 77)')).toBe(true); // own mute: solid red key

  // Undo turns the group back off (the mute on ch 1 was the last step).
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await ch(page, 0)).mute).toBe(false);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await state(page)).mix.muteGroups[0]!.on).toBe(false);
  await expect(vox).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.strip.is-group-muted')).toHaveCount(0);
  await expect.poll(() => outDb(page, 15), { timeout: 5000 }).toBeGreaterThan(-40);

  // PFL Clear soft key clears every PAFL.
  await page.locator('.strip[data-channel="2"] .strip-pafl').click();
  expect((await ch(page, 2)).pafl).toBe(true);
  await page.getByTestId('softkey-pfl-clear').click();
  expect((await state(page)).mix.channels.some((c) => c.pafl)).toBe(false);
});

test('Copy + Sel, Paste + Sel copies processing between channels (not name, source or fader); undo; Esc disarms', async ({ page }) => {
  await openWithBand(page);
  await page.evaluate(() =>
    (window as unknown as { __foh: Foh }).__foh.store.update((d) => {
      const c = d.mix.channels[0]!;
      c.preamp.gainDb = 30;
      c.hpf = { on: true, freq: 120, slope: 18 };
      c.comp.thresholdDb = -12;
      c.comp.ratio = 4;
      c.pan = -0.5;
      d.mix.channels[5]!.fader = 0.4;
    }),
  );
  const copy = page.getByTestId('key-copy');
  const paste = page.getByTestId('key-paste');
  await copy.click();
  expect((await state(page)).ui.armed).toBe('copy');
  await expect(copy).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.surface')).toHaveClass(/is-armed-copy/);
  await page.locator('.strip[data-channel="0"] .strip-sel').click();
  await expect(page.getByTestId('toast').filter({ hasText: 'Copied Kick' })).toBeVisible();
  expect((await state(page)).ui.armed).toBeNull();
  await expect(copy).toHaveAttribute('aria-pressed', 'false');
  // Nothing in the mix changed on copy.
  expect((await ch(page, 5)).preamp.gainDb).toBe(0);

  await paste.click();
  expect((await state(page)).ui.armed).toBe('paste');
  await page.locator('.strip[data-channel="5"] .strip-sel').click();
  await expect(page.getByTestId('toast').filter({ hasText: 'Pasted to Bass' })).toBeVisible();
  const bass = await ch(page, 5);
  expect(bass.preamp.gainDb).toBe(30);
  expect(bass.hpf).toEqual({ on: true, freq: 120, slope: 18 });
  expect(bass.comp.thresholdDb).toBe(-12);
  expect(bass.comp.ratio).toBe(4);
  expect(bass.pan).toBe(-0.5);
  expect(bass.name).toBe('Bass');
  expect(bass.stemId).toBe('06_Bass.wav');
  expect(bass.fader).toBeCloseTo(0.4, 3);
  expect((await state(page)).ui.selected).toBe(5);
  expect((await state(page)).ui.armed).toBeNull();
  expect((await ch(page, 6)).preamp.gainDb).toBe(0);

  // One undo step.
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await ch(page, 5)).preamp.gainDb).toBe(0);
  expect((await ch(page, 5)).hpf.on).toBe(false);
  expect((await ch(page, 5)).pan).toBe(0);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(async () => (await ch(page, 5)).preamp.gainDb).toBe(30);

  // Esc disarms; clicking the armed key again disarms; Sel then just selects.
  await paste.click();
  expect((await state(page)).ui.armed).toBe('paste');
  await page.keyboard.press('Escape');
  expect((await state(page)).ui.armed).toBeNull();
  await paste.click();
  await paste.click();
  expect((await state(page)).ui.armed).toBeNull();
  await page.locator('.strip[data-channel="7"] .strip-sel').click();
  expect((await state(page)).ui.selected).toBe(7);
  expect((await ch(page, 7)).preamp.gainDb).toBe(0);
  // Paste with an empty clipboard tells the user (fresh page).
  // Fresh page: the autosaved mix and the kept song would otherwise come back.
  await page.evaluate(() => {
    (window as unknown as { __foh: { autosave: { stop(): void } } }).__foh.autosave.stop();
    localStorage.removeItem('mixbench.mix.v1');
    return caches.delete('mixbench-last-song-v1');
  });
  await page.reload();
  await page.locator('.welcome-close').click();
  await page.getByTestId('key-paste').click();
  await page.locator('.strip[data-channel="1"] .strip-sel').click();
  await expect(page.getByTestId('toast').filter({ hasText: 'Nothing copied yet' })).toBeVisible();
});

test('Reset + Sel resets a channel\'s processing to defaults with a toast; undo brings it back', async ({ page }) => {
  await openWithBand(page);
  await page.evaluate(() =>
    (window as unknown as { __foh: Foh }).__foh.store.update((d) => {
      const c = d.mix.channels[5]!;
      c.preamp.gainDb = 24;
      c.hpf = { on: true, freq: 90, slope: 12 };
      c.comp.thresholdDb = -6;
      c.mute = true;
    }),
  );
  const reset = page.getByTestId('key-reset');
  await reset.click();
  await expect(page.locator('.surface')).toHaveClass(/is-armed-reset/);
  await page.locator('.strip[data-channel="5"] .strip-sel').click();
  await expect(page.getByTestId('toast').filter({ hasText: 'Ch 6 Bass reset' })).toBeVisible();
  const bass = await ch(page, 5);
  expect(bass.preamp.gainDb).toBe(0);
  expect(bass.hpf).toEqual({ on: false, freq: 80, slope: 12 });
  expect(bass.comp.thresholdDb).toBe(0);
  expect(bass.mute).toBe(true); // not processing: kept
  expect(bass.name).toBe('Bass');
  expect(bass.stemId).toBe('06_Bass.wav');
  expect((await state(page)).ui.armed).toBeNull();
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await ch(page, 5)).preamp.gainDb).toBe(24);
  expect((await ch(page, 5)).hpf.freq).toBe(90);
});

test('desk-lights meter style hides the bars, colours the signal LED by level and is remembered', async ({ page }) => {
  await openEmpty(page);
  await page.getByTestId('songs-open').click();
  await page.getByTestId('test-signal-pink').click();
  await expect(page.getByTestId('songs-dialog')).toHaveCount(0);
  await page.keyboard.press(' ');
  expect((await state(page)).ui.stripMeters).toBe('bars');
  await expect(page.locator('.strip[data-strip="0"] .strip-meters')).toBeVisible();
  const lampBefore = await page.locator('.strip[data-strip="0"] .strip-led-sig .strip-led-lamp').evaluate((el) => el.getBoundingClientRect().width);

  await page.getByTestId('more-menu').click();
  await expect(page.getByTestId('strip-meters-bars')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('strip-meters-desk').click();
  expect((await state(page)).ui.stripMeters).toBe('desk');
  await expect(page.locator('.surface')).toHaveClass(/meters-desk/);
  await expect(page.locator('.strip[data-strip="0"] .strip-meters')).toBeHidden();
  const lamp = page.locator('.strip[data-strip="0"] .strip-led-sig .strip-led-lamp');
  expect(await lamp.evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThan(lampBefore + 4);
  // Pink noise at gain 0 sits around -12 on the meter: signal lit green.
  await expect(lamp).toHaveClass(/is-on/, { timeout: 5000 });
  await expect(lamp).toHaveClass(/is-green/);
  // Raise gain into the yellow zone (0..+12), then into red / Pk.
  await page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.update((d) => (d.mix.channels[0]!.preamp.gainDb = 20)));
  await expect(lamp).toHaveClass(/is-yellow/, { timeout: 5000 });
  await page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.update((d) => (d.mix.channels[0]!.preamp.gainDb = 34)));
  await expect(lamp).toHaveClass(/is-red/, { timeout: 5000 });
  await expect(page.locator('.strip[data-strip="0"] .strip-led-pk .strip-led-lamp')).toHaveClass(/is-on/, { timeout: 5000 });
  // No page scroll with desk lights on, in every view mode.
  for (const m of ['balanced', 'mix', 'process']) {
    await page.evaluate((mode) => (window as unknown as { __foh: Foh }).__foh.store.update((d) => ((d as unknown as { ui: { viewMode: string } }).ui.viewMode = mode)), m);
    const fit = await page.evaluate(() => ({ h: document.documentElement.scrollHeight <= window.innerHeight, w: document.documentElement.scrollWidth <= window.innerWidth }));
    expect(fit, m).toEqual({ h: true, w: true });
  }
  await page.keyboard.press('v'); // back to balanced

  // Remembered per viewer; the More menu toggles it back.
  // Fresh page: the autosaved mix and the kept song would otherwise come back.
  await page.evaluate(() => {
    (window as unknown as { __foh: { autosave: { stop(): void } } }).__foh.autosave.stop();
    localStorage.removeItem('mixbench.mix.v1');
    return caches.delete('mixbench-last-song-v1');
  });
  await page.reload();
  await page.locator('.welcome-close').click();
  await expect(page.locator('.surface')).toHaveClass(/meters-desk/);
  await page.getByTestId('more-menu').click();
  await expect(page.getByTestId('strip-meters-desk')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('strip-meters-bars').click();
  await expect(page.locator('.surface')).not.toHaveClass(/meters-desk/);
  await expect(page.locator('.strip[data-strip="0"] .strip-meters')).toBeVisible();
  expect((await state(page)).ui.stripMeters).toBe('bars');
});

test('mute-group editor: add, name, tick channels, remove (each an undo step); desk preset menu shows the current desk', async ({ page }) => {
  await openEmpty(page);
  await page.getByTestId('more-menu').click();
  await expect(page.getByTestId('preset-worship-24')).toHaveClass(/is-current/);
  await expect(page.getByTestId('preset-blank-48')).not.toHaveClass(/is-current/);
  await page.getByTestId('edit-mute-groups').click();
  const dlg = page.getByTestId('mutegroup-editor');
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('.mg-group')).toHaveCount(3);
  await expect(dlg.locator('.mg-group[data-group="0"] .mg-name')).toHaveValue('VOX');
  await expect(dlg.locator('.mg-group[data-group="0"] .mg-ch input:checked')).toHaveCount(6);
  await expect(dlg.locator('.mg-group[data-group="0"] .mg-channels')).toContainText('VOX 1');

  await page.getByTestId('mg-add').click();
  await expect(dlg.locator('.mg-group')).toHaveCount(4);
  const g3 = dlg.locator('.mg-group[data-group="3"]');
  await g3.locator('.mg-name').fill('KEYS');
  await g3.locator('.mg-name').press('Enter');
  await expect.poll(async () => (await state(page)).mix.muteGroups[3]!.name).toBe('KEYS');
  await g3.locator('.mg-ch input[data-channel="22"]').check();
  await g3.locator('.mg-ch input[data-channel="23"]').check();
  await expect.poll(async () => (await state(page)).mix.muteGroups[3]!.channels).toEqual([22, 23]);
  await expect(page.getByTestId('softkeys').locator('.softkey-group')).toHaveText(['VOX', 'BAND', 'FX', 'KEYS']);
  await dlg.locator('.mg-group[data-group="3"] .mg-ch input[data-channel="22"]').uncheck();
  await expect.poll(async () => (await state(page)).mix.muteGroups[3]!.channels).toEqual([23]);
  // The group's own key in the dialog mutes it; the soft key follows.
  await dlg.locator('.mg-group[data-group="3"] .mg-on').click();
  await expect(page.getByTestId('softkeys').locator('.softkey-group[data-group="3"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.strip[data-channel="23"] .strip-mute')).toHaveClass(/is-group-muted/);
  await dlg.locator('.mg-group[data-group="1"] .mg-remove').click();
  await expect(dlg.locator('.mg-group')).toHaveCount(3);
  await expect(page.getByTestId('softkeys').locator('.softkey-group')).toHaveText(['VOX', 'FX', 'KEYS']);
  // Up to 8 groups.
  for (let i = 0; i < 5; i++) await page.getByTestId('mg-add').click();
  await expect(dlg.locator('.mg-group')).toHaveCount(8);
  await expect(page.getByTestId('mg-add')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dlg).toHaveCount(0);
  // Each edit was an undo step: undo the five adds, the remove, the mute...
  for (let i = 0; i < 7; i++) await page.keyboard.press('Control+z');
  await expect.poll(async () => (await state(page)).mix.muteGroups.map((g) => g.name)).toEqual(['VOX', 'BAND', 'FX', 'KEYS']);
  expect((await state(page)).mix.muteGroups[3]!.channels).toEqual([23]);

  // Switching the desk preset with no stems loaded applies at once and is undoable.
  await page.getByTestId('more-menu').click();
  await page.getByTestId('preset-blank-48').click();
  await expect(page.getByTestId('toast').filter({ hasText: 'Desk: Blank desk (48 ch)' })).toBeVisible();
  expect((await ch(page, 0)).name).toBe('Ch 1');
  expect((await state(page)).mix.muteGroups).toEqual([]);
  await expect(page.getByTestId('softkeys').locator('.softkey-group')).toHaveCount(0);
  await page.getByTestId('more-menu').click();
  await expect(page.getByTestId('preset-blank-48')).toHaveClass(/is-current/);
  await page.getByTestId('preset-worship-24').click();
  await expect.poll(async () => (await ch(page, 0)).name).toBe('Kick');
  expect((await state(page)).mix.muteGroups.map((g) => g.name)).toEqual(['VOX', 'BAND', 'FX']);
});

for (const size of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
  test(`surface key row and layer column fit at ${size.width}x${size.height} in every view mode`, async ({ page }) => {
    await openWithBand(page, size);
    await page.getByTestId('softkeys').locator('.softkey-group[data-group="0"]').click();
    await page.getByTestId('key-copy').click();
    for (const m of ['balanced', 'mix', 'process']) {
      await page.evaluate((mode) => (window as unknown as { __foh: Foh }).__foh.store.update((d) => ((d as unknown as { ui: { viewMode: string } }).ui.viewMode = mode)), m);
      await page.waitForTimeout(50);
      const r = await page.evaluate(() => {
        const rect = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
        const surface = rect('.region-surface');
        const row = document.querySelector<HTMLElement>('.surface-row')!;
        const keys = rect('.layer-keys');
        const strips = rect('.strips');
        return {
          pageFits: document.documentElement.scrollHeight <= window.innerHeight && document.documentElement.scrollWidth <= window.innerWidth,
          rowFits: row.scrollWidth <= row.clientWidth + 1,
          rowRight: Math.round(row.getBoundingClientRect().right) <= Math.round(surface.right),
          keysInside: keys.bottom <= surface.bottom + 1 && keys.top >= surface.top,
          stripsInside: strips.bottom <= surface.bottom + 1,
          softVisible: !!document.querySelector('[data-testid=softkey-pfl-clear]')?.checkVisibility(),
          armVisible: !!document.querySelector('[data-testid=key-reset]')?.checkVisibility(),
        };
      });
      expect(r, `${m} ${size.width}x${size.height}`).toEqual({
        pageFits: true, rowFits: true, rowRight: true, keysInside: true, stripsInside: true, softVisible: true, armVisible: true,
      });
    }
  });
}
