import { expect, test } from '@playwright/test';

test('the built SPA opens the Google sign-in screen from a private route', async ({ page }) => {
  const exceptions: Error[] = [];
  page.on('pageerror', error => exceptions.push(error));
  await page.goto('/requests/10000000-0000-4000-8000-000000000001');
  await expect(page.getByRole('heading', { name: /from what you need/i })).toBeVisible();
  await expect(page.getByRole('button', { name: /continue with google/i })).toBeVisible();
  if (!process.env.SCOUTAI_E2E_URL) {
    await expect(page.getByRole('button', { name: /continue with google/i })).toBeDisabled();
    await expect(page.getByRole('alert')).toContainText('Supabase is not configured');
  }
  expect(exceptions).toEqual([]);
});

test.describe('authenticated production sourcing', () => {
  test.use({ storageState: process.env.SCOUTAI_E2E_STORAGE_STATE });
  test('a signed-in user can submit a real goal and see worker evidence', async ({ page }) => {
    test.skip(!process.env.SCOUTAI_E2E_URL || !process.env.SCOUTAI_E2E_STORAGE_STATE || !process.env.SCOUTAI_E2E_PROMPT,
      'Requires deployed credentials, an authenticated browser state, and a real sourcing goal');
    test.setTimeout(900000);
    await page.goto('/new');
    await page.getByRole('textbox', { name: /describe your requirements/i }).fill(process.env.SCOUTAI_E2E_PROMPT!);
    await page.getByRole('button', { name: /create mission/i }).click();
    await expect(page).toHaveURL(/\/requests\/[a-f0-9-]+$/i);
    await expect(page.getByRole('heading', { name: 'Execution plan' })).toBeVisible({ timeout: 300000 });
    await expect(page.getByText('tavily.search', { exact: true }).first()).toBeVisible({ timeout: 360000 });
    await page.getByRole('button', { name: /listings/i }).click();
    await expect(page.getByRole('link', { name: 'Source', exact: true }).first()).toBeVisible({ timeout: 450000 });
  });
});
