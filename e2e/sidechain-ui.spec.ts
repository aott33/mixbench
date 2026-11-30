// Gate and Comp side-chain filters and the comp Mix: controls exist, In keys toggle and light green, values survive a reload.
import { expect, test, type Page } from '@playwright/test';

type Gate = { on: boolean; scHpfOn: boolean; scHpfFreq: number; scLpfOn: boolean; scLpfFreq: number };
type Comp = { on: boolean; scHpfOn: boolean; scHpfFreq: number; mix: number };
type Foh = {
  store: {
    get(): { mix: { channels: Array<{ gate: Gate; comp: Comp }> } };
    update(fn: (d: { mix: { channels: Array<{ gate: Gate; comp: Comp }> } }) => void): void;
  };
};

const ch0 = (page: Page) => page.evaluate(() => (window as unknown as { __foh: Foh }).__foh.store.get().mix.channels[0]!);

/** Type a value into a value box (double-click opens the text field). */
async function typeValue(page: Page, param: string, text: string): Promise<void> {
  await page.locator(`.vb[data-param="${param}"]`).dblclick();
  const input = page.locator(`.vb[data-param="${param}"] .vb-input`);
  await input.fill(text);
  await input.press('Enter');
}

test('gate and comp side-chain filters and Mix: edit, light up, persist across a reload', async ({ page }) => {
  await page.goto('/');
  await page.getByText('Try test signals').click();

  // Gate page: SC HPF and SC LPF, each with an In key, off by default.
  await page.keyboard.press('e');
  await expect(page.getByTestId('screen-page')).toHaveText('Gate');
  for (const p of ['gate.scHpf.freq', 'gate.scLpf.freq']) await expect(page.locator(`.vb[data-param="${p}"]`)).toBeVisible();
  const hpfIn = page.getByRole('button', { name: 'Gate side-chain HPF in' });
  const lpfIn = page.getByRole('button', { name: 'Gate side-chain LPF in' });
  await expect(hpfIn).toHaveAttribute('aria-pressed', 'false');
  await expect(lpfIn).toHaveAttribute('aria-pressed', 'false');

  await hpfIn.click();
  await expect(hpfIn).toHaveAttribute('aria-pressed', 'true');
  expect((await ch0(page)).gate.scHpfOn).toBe(true);
  // Lit In keys use the same green as the block's In key.
  const gateIn = page.locator('.tg[data-param="gate.on"]');
  await gateIn.click();
  const bg = (sel: string) => page.locator(sel).evaluate((e) => getComputedStyle(e).backgroundColor);
  // Away from hover, and polled: the key's colour has a short transition.
  await page.mouse.move(0, 0);
  await expect.poll(async () => (await bg('.tg[data-param="gate.scHpf.on"]')) === (await bg('.tg[data-param="gate.on"]'))).toBe(true);
  await lpfIn.click();
  await lpfIn.click();
  await expect(lpfIn).toHaveAttribute('aria-pressed', 'false');

  await typeValue(page, 'gate.scHpf.freq', '300');
  await typeValue(page, 'gate.scLpf.freq', '4k');
  expect((await ch0(page)).gate).toMatchObject({ on: true, scHpfOn: true, scHpfFreq: 300, scLpfOn: false, scLpfFreq: 4000 });

  // Comp page: Mix and SC HPF with its In key.
  await page.keyboard.press('t');
  await expect(page.getByTestId('screen-page')).toHaveText('Comp');
  await expect(page.locator('.vb[data-param="comp.mix"] .vb-value')).toHaveText(/^100\s*%$/);
  await expect(page.locator('.vb[data-param="comp.scHpf.freq"]')).toBeVisible();
  const compScIn = page.getByRole('button', { name: 'Comp side-chain HPF in' });
  await compScIn.click();
  await expect(compScIn).toHaveAttribute('aria-pressed', 'true');
  await typeValue(page, 'comp.scHpf.freq', '150');
  await typeValue(page, 'comp.mix', '50');
  expect((await ch0(page)).comp).toMatchObject({ scHpfOn: true, scHpfFreq: 150, mix: 50 });
  // The chain column's comp block shows the blend.
  await expect(page.locator('.chain-comp .chain-val')).toHaveText('Peak Mix 50%');

  // The Learn cards carry the new lines.
  await page.getByTestId('learn-comp').first().click();
  await expect(page.getByTestId('learn-card')).toContainText('Mix below 100%');
  await page.keyboard.press('Escape');

  // Everything comes back after a reload (autosave flushes on pagehide).
  await page.reload();
  await expect(page.locator('.welcome')).toHaveCount(0);
  const back = await ch0(page);
  expect(back.gate).toMatchObject({ on: true, scHpfOn: true, scHpfFreq: 300, scLpfOn: false, scLpfFreq: 4000 });
  expect(back.comp).toMatchObject({ scHpfOn: true, scHpfFreq: 150, mix: 50 });
  await expect(page.getByTestId('screen-page')).toHaveText('Comp');
  await expect(page.locator('.vb[data-param="comp.mix"] .vb-value')).toHaveText(/^50\s*%$/);
  await expect(page.getByRole('button', { name: 'Comp side-chain HPF in' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('e');
  await expect(page.getByRole('button', { name: 'Gate side-chain HPF in' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.vb[data-param="gate.scHpf.freq"] .vb-value')).toHaveText(/^300\s*Hz$/);

  // Reset on the Comp block puts Mix back to 100 % and the SC HPF out.
  await page.keyboard.press('t');
  await page.getByTestId('reset-comp').click();
  expect((await ch0(page)).comp).toMatchObject({ scHpfOn: false, mix: 100 });
});
