// FX page (screen key) and FX return strip, with live audio from the generated test signals.
import { expect, test, type Page } from '@playwright/test';

type Fx = { reverb: { decayS: number; preDelayMs: number; hpfHz: number; lpfHz: number }; returnFader: number; returnMute: boolean; returnPafl: boolean };
type State = {
  ui: { screen: string; selected: number };
  mix: { fx: Fx; channels: { name: string; fxSendDb: number; pafl: boolean }[]; muteGroups: { name: string; on: boolean; fx?: boolean }[] };
};
type Foh = {
  store: { get(): State; update(fn: (d: State) => void): void; undo(): boolean };
  engine: { meters: { fxPeakDb: number[]; paflActive: boolean; paflPeakDb: number[] } };
};

async function open(page: Page, width = 1366, height = 768): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.goto('/');
  await page.getByText('Try test signals').click();
  await expect(page.locator('.welcome')).toHaveCount(0);
}
const st = (page: Page) => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get());
const fxPeak = (page: Page) => page.evaluate(() => Math.max(...(window as unknown as { __foh: Foh }).__foh.engine.meters.fxPeakDb));

test('FX key opens the FX page; the send follows Sel and feeds the reverb', async ({ page }) => {
  await open(page);
  const key = page.getByTestId('screen-keys').locator('.skey[data-key="fx"]');
  await expect(key).not.toHaveAttribute('aria-disabled', 'true');
  await key.click();
  expect((await st(page)).ui.screen).toBe('fx');
  await expect(key).toHaveClass(/is-lit/);
  await expect(page.getByTestId('fx-page')).toBeVisible();
  await expect(page.getByTestId('screen-page')).toHaveText('FX');
  await expect(page.getByTestId('chain')).toBeHidden();

  // Reverb controls with their defaults, and the selected channel's send (off).
  const box = (id: string) => page.getByTestId('fx-page').locator(`.vb[data-param="${id}"]`);
  await expect(box('fx.decay')).toContainText('1.80');
  await expect(box('fx.predelay')).toContainText('20');
  await expect(box('fx.hpf')).toContainText('150');
  await expect(box('fx.lpf')).toContainText('8.00');
  const sel = (await st(page)).ui.selected;
  const name = (await st(page)).mix.channels[sel]!.name;
  await expect(page.getByTestId('fx-send-channel')).toHaveText(`${sel + 1} ${name}`);
  await expect(box('fx.send')).toContainText('-inf');

  // Nothing is sent yet: the return meter stays down.
  await page.waitForTimeout(400);
  expect(await fxPeak(page)).toBeLessThan(-100);

  // Type 0 dB into the send: the reverb return lights up.
  await box('fx.send').dblclick();
  await page.keyboard.type('0');
  await page.keyboard.press('Enter');
  expect((await st(page)).mix.channels[sel]!.fxSendDb).toBe(0);
  await expect(box('fx.send')).toContainText('0.0');
  await expect.poll(() => fxPeak(page), { timeout: 5000 }).toBeGreaterThan(-70);
  await expect(page.getByTestId('fx-meter-readout')).not.toHaveText('-inf');

  // Sel on another strip: the send box follows that channel.
  await page.locator('.strip[data-channel="1"] .strip-sel').click();
  await expect(page.getByTestId('fx-send-channel')).toContainText('2 ');
  await expect(box('fx.send')).toContainText('-inf');

  // Decay with the arrow keys on the focused box, then undo.
  await box('fx.decay').click();
  await page.keyboard.press('ArrowUp');
  const decay = (await st(page)).mix.fx.reverb.decayS;
  expect(decay).toBeGreaterThan(1.8);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await st(page)).mix.fx.reverb.decayS).toBe(1.8);

  // The ? key opens the FX card.
  await page.getByTestId('fx-page').getByTestId('learn-fx').click();
  await expect(page.getByTestId('learn-card')).toHaveAttribute('data-card', 'fx');
  await expect(page.getByTestId('learn-card')).toContainText('FX (reverb)');
  await page.keyboard.press('Escape');

  // Q brings the processing screen back.
  await page.keyboard.press('q');
  expect((await st(page)).ui.screen).toBe('processing');
  await expect(page.getByTestId('fx-page')).toBeHidden();
});

test('FX strip: fader, Mute, PAFL and the FX mute group', async ({ page }) => {
  await open(page);
  const strip = page.getByTestId('fx-strip');
  await expect(strip).toBeVisible();
  await expect(strip.locator('.master-title')).toContainText('FX');
  // Send the pink noise channel at 0 dB.
  await page.evaluate(() => {
    const foh = (window as unknown as { __foh: Foh }).__foh;
    foh.store.update((d) => (d.mix.channels[d.ui.selected]!.fxSendDb = 0));
  });
  await expect.poll(() => fxPeak(page), { timeout: 5000 }).toBeGreaterThan(-70);

  // Mute: the return meter (post-mute) falls silent; unmute brings it back.
  await page.getByTestId('fx-mute').click();
  expect((await st(page)).mix.fx.returnMute).toBe(true);
  await expect(page.getByTestId('fx-mute')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => fxPeak(page), { timeout: 5000 }).toBeLessThan(-100);
  await page.getByTestId('fx-mute').click();
  await expect.poll(() => fxPeak(page), { timeout: 5000 }).toBeGreaterThan(-70);

  // The worship desk's FX soft key mutes the FX return (not channel 22).
  const fxKey = page.locator('.softkey-group', { hasText: 'FX' });
  await expect(fxKey).toHaveAttribute('aria-label', 'FX: mute the FX return. Undoable.');
  await fxKey.click();
  await expect(page.getByTestId('fx-mute')).toHaveClass(/is-group-muted/);
  await expect(page.getByTestId('fx-mute')).toHaveAttribute('aria-label', 'Mute (muted by mute group FX)');
  expect((await st(page)).mix.fx.returnMute).toBe(false);
  await expect.poll(() => fxPeak(page), { timeout: 5000 }).toBeLessThan(-100);
  await fxKey.click();
  await expect(page.getByTestId('fx-mute')).not.toHaveClass(/is-group-muted/);
  await expect.poll(() => fxPeak(page), { timeout: 5000 }).toBeGreaterThan(-70);

  // PAFL on the return: the headphones hear it, the chip says FX, PFL Clear ends it.
  await page.getByTestId('fx-pafl').click();
  expect((await st(page)).mix.fx.returnPafl).toBe(true);
  await expect(page.getByTestId('pafl-chip')).toHaveText('PAFL: FX');
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.engine.meters.paflActive))
    .toBe(true);
  await expect
    .poll(() => page.evaluate(() => Math.max(...(window as unknown as { __foh: Foh }).__foh.engine.meters.paflPeakDb)), { timeout: 5000 })
    .toBeGreaterThan(-70);
  // A channel PAFL press takes over (one at a time).
  await page.locator('.strip[data-channel="1"] .strip-pafl').click();
  expect((await st(page)).mix.fx.returnPafl).toBe(false);
  await page.getByTestId('fx-pafl').click();
  expect((await st(page)).mix.channels[1]!.pafl).toBe(false);
  await page.getByTestId('softkey-pfl-clear').click();
  expect((await st(page)).mix.fx.returnPafl).toBe(false);
  await expect(page.getByTestId('pafl-chip')).toBeHidden();

  // Fader: a drag down lowers the return level in the store.
  const fader = page.getByTestId('fx-fader');
  const before = (await st(page)).mix.fx.returnFader;
  const handle = fader.locator('.fader-cap');
  const b = await handle.boundingBox();
  if (!b) throw new Error('no fader cap');
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 40, { steps: 5 });
  await page.mouse.up();
  expect((await st(page)).mix.fx.returnFader).toBeLessThan(before);
});

test('the mute-group editor can put the FX return in a group', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const foh = (window as unknown as { __foh: Foh }).__foh;
    foh.store.update((d) => d.mix.muteGroups.splice(2, 1)); // drop the preset FX group
  });
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByText('Edit mute groups').click();
  const editor = page.getByTestId('mutegroup-editor');
  const vox = editor.locator('.mg-group[data-group="0"]');
  await vox.locator('input[data-fx="true"]').check();
  expect((await st(page)).mix.muteGroups[0]).toMatchObject({ name: 'VOX', fx: true });
  await expect(vox.locator('.mg-count')).toContainText('+ FX');
  await vox.locator('input[data-fx="true"]').uncheck();
  expect((await st(page)).mix.muteGroups[0]!.fx).toBeUndefined();
});
