import { expect, test } from '@playwright/test';
import type { Listing } from '../frontend/src/lib/api';
import { groupListings, visibleListings } from '../frontend/src/lib/listings';

test('grades supplier quotes separately from discovery evidence', () => {
  const listing: Listing = {
    id: 'supplier', request_id: 'request', name: 'Laptop supplier', workstream: 'Hardware',
    website: null, email: null, phone: null, source_url: 'https://supplier.example/laptops',
    status: 'evidence_checked', match_score: 5, quote: null, created_at: '2026-01-01',
  };
  const lead = { ...listing, id: 'lead', email: 'sales@supplier.example',
    evidence: { contact_source: listing.source_url, page_retrieved: true }, match_score: 8 };
  const forum = { ...lead, id: 'forum', status: 'contacted', source_url: 'https://www.quora.com/question' };
  const directory = { ...listing, id: 'directory', evidence: { source_type: 'directory' } };
  const review = { ...lead, id: 'review', status: 'needs_review', quote: { availability: 'confirmed' }, match_score: 90 };
  const match = { ...review, id: 'match', status: 'confirmed_match', match_score: 58 };
  const mismatch = { ...review, id: 'mismatch', status: 'requirement_mismatch', match_score: 0 };
  const legacy = { ...lead, id: 'legacy', status: 'confirmed_match' };

  expect(groupListings([listing, lead, forum, directory, review, match, mismatch, legacy])).toEqual({
    confirmed: [match],
    leads: [review, lead, legacy],
    other: [listing, forum, directory],
    mismatches: [mismatch],
  });
  const atThreshold = { ...match, match_score: 50 };
  const aboveThreshold = { ...match, match_score: 51 };
  const unscored = { ...listing, match_score: null };
  expect(visibleListings([atThreshold, aboveThreshold, lead, unscored, review])).toEqual([aboveThreshold, review]);
});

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
    await expect(page.getByText('Showing scores above 50/100')).toBeVisible();
    const scores = page.locator('.match-score strong');
    if (await scores.count() === 0) {
      await expect(page.getByRole('heading', { name: 'No listings scored above 50 yet' })).toBeVisible();
    } else {
      for (const score of await scores.allTextContents()) expect(Number(score.split('/')[0])).toBeGreaterThan(50);
    }
  });
});
