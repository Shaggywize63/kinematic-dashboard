import { test, expect, type Page } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';

/**
 * The contacts search box must match a contact by their own name/email/phone/
 * title, not only by the linked account's name. `full_name` is never set by
 * the backend for a contact — every render site falls back to
 * first_name + last_name — so the search has to check that fallback too, or
 * a contact whose full_name is null is only ever found by typing the account
 * name (the bug reported: "search doesn't show when contacts are searched,
 * only when account name is searched").
 */
const CONTACTS = [
  // full_name deliberately null/undefined — the common real-world shape.
  { id: 'c1', first_name: 'Ravi', last_name: 'Agarwal', full_name: null, email: 'ravi@acme.com', phone: '9932740840', title: 'Plant Head', account_name: 'Acme Cement', is_b2c: false, created_at: '2026-11-01T00:00:00Z' },
  { id: 'c2', first_name: 'Priya', last_name: 'Shah', full_name: null, email: 'priya@beta.com', phone: '9876543210', title: 'Procurement', account_name: 'Beta Steel', is_b2c: false, created_at: '2026-11-01T00:00:00Z' },
];

async function setup(page: Page) {
  await seedSession(page, SEED_USER);
  await mockApi(page, {
    me: { success: true, data: SEED_USER },
    onRequest: async (route, url, method) => {
      const path = new URL(url).pathname;
      const json = (data: unknown) => route.fulfill({ status: 200, json: { success: true, data } }).then(() => true);
      if (method === 'GET' && path === '/api/v1/crm/contacts') return json(CONTACTS);
      return false;
    },
  });
}

test.describe('Contacts search', () => {
  test('finds a contact by their own first/last name even when full_name is null', async ({ page }) => {
    await setup(page);
    await page.goto('/dashboard/crm/contacts');
    await expect(page.getByText('2 contacts')).toBeVisible();

    const search = page.getByPlaceholder('Search contacts...');
    await search.fill('Ravi');
    await expect(page.getByText('Ravi Agarwal')).toBeVisible();
    await expect(page.getByText('Priya Shah')).not.toBeVisible();
  });

  test('still finds a contact by the linked account name (unchanged)', async ({ page }) => {
    await setup(page);
    await page.goto('/dashboard/crm/contacts');
    const search = page.getByPlaceholder('Search contacts...');
    await search.fill('Beta Steel');
    await expect(page.getByText('Priya Shah')).toBeVisible();
    await expect(page.getByText('Ravi Agarwal')).not.toBeVisible();
  });

  test('also finds a contact by phone or title', async ({ page }) => {
    await setup(page);
    await page.goto('/dashboard/crm/contacts');
    const search = page.getByPlaceholder('Search contacts...');
    await search.fill('Procurement');
    await expect(page.getByText('Priya Shah')).toBeVisible();
    await expect(page.getByText('Ravi Agarwal')).not.toBeVisible();
  });
});
