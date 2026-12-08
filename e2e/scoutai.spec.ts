import { expect, test } from '@playwright/test';
import type { Listing, ListingRequest } from '../frontend/src/lib/api';
import { groupListings } from '../frontend/src/lib/listings';

test('ranks direct suppliers by requirement evidence independently of their discovery score', () => {
  const request: ListingRequest = {
    title: 'Procurement of 300 laptops', original_prompt: 'Source 300 laptops with 16 GB RAM in Hyderabad',
    category: 'Hardware procurement', requirements: { location: 'Hyderabad' },
    plan: [{ category: 'Hardware', objective: 'Procure 300 laptops',
      mandatory: ['Laptop configuration with 16 GB RAM', 'Quantity of 300 units'] }],
  };
  const listing: Listing = {
    id: 'supplier', request_id: 'request', name: 'Corporate laptop sales in Hyderabad', workstream: 'Hardware',
    website: null, email: null, phone: null, source_url: 'https://supplier.example/laptops',
    status: 'evidence_checked', match_score: 8, quote: null, created_at: '2026-01-01',
  };
  const product = { ...listing, id: 'product', name: '16GB RAM Lenovo laptop in Hyderabad', match_score: 5 };
  const otherSpec = { ...listing, id: 'other-spec', name: '16-inch laptop with 8 GB RAM in Hyderabad' };
  const forum = { ...product, id: 'forum', source_url: 'https://www.quora.com/question', match_score: 99 };
  const directory = { ...product, id: 'directory', source_url: 'https://www.exportersindia.com/laptops' };
  const rental = { ...product, id: 'rental', name: '16GB RAM laptop rentals in Hyderabad', status: 'contacted' };
  const unrelated = { ...listing, id: 'unrelated', name: 'Business furniture sales in Hyderabad', match_score: 98 };
  const match = { ...listing, id: 'match', status: 'confirmed_match', quote: { availability: 'confirmed' }, match_score: 50 };
  const mismatch = { ...match, id: 'mismatch', status: 'requirement_mismatch' };
  const listings = [listing, otherSpec, forum, directory, rental, unrelated, match, mismatch, product];

  const results = groupListings(listings, request);
  expect(results.confirmed).toEqual([match]);
  expect(results.leads.map(item => item.id)).toEqual(['product', 'supplier']);
  expect(results.leads[0].sourceMatch).toMatchObject({
    required: ['Laptop configuration with 16 GB RAM'], location: 'Hyderabad',
  });
  expect(results.leads[1].sourceMatch.required).toEqual([]);
  expect(groupListings(listings.map(item => ({ ...item, request }))).leads.map(item => item.id))
    .toEqual(['product', 'supplier']);
});

test('the built SPA opens the Google sign-in screen from a private route', async ({ page }) => {
  const exceptions: Error[] = [];
  page.on('pageerror', error => exceptions.push(error));
  await page.goto('/requests/10000000-0000-4000-8000-000000000001');
  const wordmark = page.locator('.login-brand .brand-wordmark');
  await expect(wordmark).toHaveText('scoutai.');
  await expect(wordmark).toHaveCSS('color', 'rgb(21, 33, 59)');
  await expect(wordmark.locator('.accent')).toHaveCSS('color', 'rgb(79, 70, 212)');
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
    await expect(page.getByRole('heading', { name: 'Listing results' })).toBeVisible();
    await expect(page.getByText('Discovery evidence score')).toHaveCount(0);
  });
});
