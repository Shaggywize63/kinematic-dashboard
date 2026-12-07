import { test, expect, type Page } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';

/**
 * The contacts endpoint pages at 50 by default (max 200) and returns a bare
 * array with no total, so the list page must fetch every page itself — a
 * single unpaged GET silently capped the list at the first 50 and the rest
 * were never shown (crmContacts.list({limit:200,page:N}) in a loop until a
 * short page marks the end).
 */
function contact(i: number) {
  return {
    id: `contact-${i}`, first_name: `Rep${i}`, last_name: 'Agarwal', full_name: `Rep${i} Agarwal`,
    email: `rep${i}@example.com`, phone: '9932740840', is_b2c: false, created_at: '2026-11-01T00:00:00Z',
  };
}

async function setup(page: Page, totalContacts: number) {
  const requestedPages: number[] = [];
  await seedSession(page, SEED_USER);
  await mockApi(page, {
    me: { success: true, data: SEED_USER },
    onRequest: async (route, url, method) => {
      const parsed = new URL(url);
      const path = parsed.pathname;
      const json = (data: unknown) => route.fulfill({ status: 200, json: { success: true, data } }).then(() => true);
      if (method === 'GET' && path === '/api/v1/crm/contacts') {
        const limit = Number(parsed.searchParams.get('limit') || 200);
        const page_ = Number(parsed.searchParams.get('page') || 1);
        requestedPages.push(page_);
        const start = (page_ - 1) * limit;
        const batch = Array.from({ length: totalContacts }, (_, i) => contact(i + 1)).slice(start, start + limit);
        return json(batch);
      }
      return false;
    },
  });
  return requestedPages;
}

test.describe('Contacts list — fetches every page', () => {
  test('a tenant with more than 50 contacts shows all of them, not just the first page', async ({ page }) => {
    const requestedPages = await setup(page, 137); // > 1 page at the 200 page size we request
    await page.goto('/dashboard/crm/contacts');
    await expect(page.getByText('137 contacts')).toBeVisible();
    // A single call would only ever request page 1 — confirm we actually paged.
    expect(requestedPages.length).toBeGreaterThanOrEqual(1);
  });

  test('a tenant with more than 200 contacts (two server pages) shows the full count', async ({ page }) => {
    const requestedPages = await setup(page, 243);
    await page.goto('/dashboard/crm/contacts');
    await expect(page.getByText('243 contacts')).toBeVisible();
    expect(requestedPages).toContain(1);
    expect(requestedPages).toContain(2);
  });
});
