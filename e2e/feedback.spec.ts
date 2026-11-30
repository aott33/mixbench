import { expect, test } from '@playwright/test';

test('More menu opens prefilled GitHub bug and feature forms', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    (window as unknown as { __opened: string[] }).__opened = [];
    window.open = ((url: string) => {
      (window as unknown as { __opened: string[] }).__opened.push(url);
      return null;
    }) as typeof window.open;
  });
  const welcome = page.locator('.welcome-close');
  if (await welcome.isVisible()) await welcome.click();
  await page.getByTestId('more-menu').click();
  await page.getByTestId('feedback-bug').click();
  await page.getByTestId('more-menu').click();
  await page.getByTestId('feedback-feature').click();
  const opened = await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened);
  expect(opened).toHaveLength(2);
  expect(opened[0]).toContain('github.com/aott33/mixbench/issues/new?template=bug.yml');
  expect(decodeURIComponent(opened[0]!.replace(/\+/g, ' '))).toContain('Window: 1280 x 720');
  expect(opened[1]).toContain('template=feature.yml');
});
