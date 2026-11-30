import { expect, test } from '@playwright/test';

test('phone-size window shows the desktop notice; desktop size does not', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const notice = page.getByTestId('smallscreen');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('at least 1100 × 640');
  await expect(notice).toContainText('This window is 390 × 844.');
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect(notice).toBeHidden();
  await page.setViewportSize({ width: 800, height: 600 });
  await expect(notice).toBeVisible();
  await notice.getByRole('button', { name: 'Continue anyway' }).click();
  await expect(notice).toBeHidden();
});
