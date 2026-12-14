import { test, expect, type Page } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';

/**
 * Distribution → Schemes, as a maintenance screen.
 *
 * Client feedback item 4. The page used to read `is_active` as the status,
 * which only records that a version has not been superseded: the four schemes
 * in the live database are all `is_active = true` and all expired in August, so
 * the page reported four active schemes on a day when nothing was running. The
 * status, the counts and the "what it gives" sentence now all come from the
 * server, and an end date can be pushed out from the row.
 *
 * Everything runs against an intercepted API and asserts on what the page shows
 * and SENDS.
 */

interface Seen { path: string; query: URLSearchParams; method: string; body: unknown }

const scheme = (o: Partial<Record<string, unknown>>) => ({
  id: 'sch-1', code: 'SCH-1', name: 'Scheme one', type: 'VALUE_DISCOUNT',
  targeting: {}, rules: { min_value: 10000, percent: 2 },
  priority: 100, stackable: false, valid_from: '2026-12-01', valid_to: '2026-12-31',
  version: 1, is_active: true,
  status: 'live', days_left: 17, days_until_start: null, ending_soon: false,
  summary: 'Cart value ≥ ₹10,000 → 2% off.', audience: 'All outlets and customer types',
  ...o,
});

/** The shape the real endpoint returns: the array plus a roll-up beside it. */
const envelope = (rows: unknown[], counts: Record<string, number>, endingSoon = 0) => ({
  success: true, data: rows, counts, ending_soon: endingSoon, ending_soon_days: 7, as_on: '2026-12-14',
});

async function setup(page: Page, body: unknown) {
  const seen: Seen[] = [];
  await seedSession(page, SEED_USER);
  await mockApi(page, {
    me: { success: true, data: SEED_USER },
    onRequest: async (route, url, method) => {
      const u = new URL(url);
      if (!u.pathname.startsWith('/api/v1/distribution/schemes')) return false;
      let parsed: unknown = null;
      try { parsed = JSON.parse(route.request().postData() || 'null'); } catch { /* not json */ }
      seen.push({ path: u.pathname, query: u.searchParams, method, body: parsed });
      if (method === 'POST' && u.pathname.endsWith('/extend')) {
        await route.fulfill({ json: { success: true, data: {}, message: 'Running until 2027-01-31' } });
        return true;
      }
      await route.fulfill({ json: body });
      return true;
    },
  });
  return seen;
}

const listReqs = (seen: Seen[]) => seen.filter((r) => r.path === '/api/v1/distribution/schemes' && r.method === 'GET');
const row = (page: Page, text: string) => page.locator('tbody tr').filter({ hasText: text });
// Scoped to the filter group: the page chrome has its own "All" controls.
const chip = (page: Page, label: string) =>
  page.getByRole('group', { name: 'Filter by status' }).getByRole('button', { name: new RegExp(`^${label}\\b`) });

test.describe('Schemes — a scheme nobody retired is not therefore running', () => {
  const STALE = envelope(
    [
      scheme({ id: 'a', code: 'SCH-OLD', name: 'Festive 2%', is_active: true, valid_from: '2026-07-14', valid_to: '2026-08-28', status: 'expired', days_left: -108, ending_soon: false }),
      scheme({ id: 'b', code: 'SCH-SOON', name: 'Diwali slab', status: 'live', valid_to: '2026-12-18', days_left: 4, ending_soon: true, type: 'SLAB_DISCOUNT', summary: 'On Refined Oil 5L: 10+ units → 5% off.' }),
      scheme({ id: 'c', code: 'SCH-NEXT', name: 'New year', status: 'scheduled', valid_from: '2027-01-01', valid_to: '2027-01-31', days_left: 48, days_until_start: 18, ending_soon: false }),
      scheme({ id: 'd', code: 'SCH-DEAD', name: 'Superseded', is_active: false, status: 'retired', days_left: null }),
    ],
    { live: 1, scheduled: 1, expired: 1, retired: 1 },
    1,
  );

  test('shows the derived status, not the is_active flag', async ({ page }) => {
    await setup(page, STALE);
    await page.goto('/dashboard/distribution/schemes');

    // is_active is TRUE on this row and its window closed in August.
    const old = row(page, 'SCH-OLD');
    await expect(old).toContainText('Expired');
    await expect(old).not.toContainText('Live');
    await expect(old).toContainText('ended');

    await expect(row(page, 'SCH-NEXT')).toContainText('Scheduled');
    await expect(row(page, 'SCH-NEXT')).toContainText('starts in 18 days');
    await expect(row(page, 'SCH-DEAD')).toContainText('Retired');
  });

  test('counts every state at the top and warns when a live scheme is about to lapse', async ({ page }) => {
    await setup(page, STALE);
    await page.goto('/dashboard/distribution/schemes');

    await expect(chip(page, 'All')).toContainText('4');
    await expect(chip(page, 'Live')).toContainText('1');
    await expect(chip(page, 'Expired')).toContainText('1');
    await expect(page.getByText('1 live scheme ends within a week.')).toBeVisible();
    await expect(row(page, 'SCH-SOON')).toContainText('4 days left');
  });

  test('says plainly when nothing at all is running', async ({ page }) => {
    await setup(page, envelope(
      [scheme({ code: 'SCH-OLD', is_active: true, status: 'expired', valid_to: '2026-08-28', days_left: -108 })],
      { live: 0, scheduled: 0, expired: 1, retired: 0 },
    ));
    await page.goto('/dashboard/distribution/schemes');
    await expect(page.getByText(/Nothing is running today/)).toBeVisible();
    await expect(page.getByText(/1 scheme has expired/)).toBeVisible();
  });

  test('does not cry wolf when something IS running', async ({ page }) => {
    await setup(page, envelope([scheme({})], { live: 1, scheduled: 0, expired: 0, retired: 0 }));
    await page.goto('/dashboard/distribution/schemes');
    await expect(row(page, 'SCH-1')).toContainText('Live');
    await expect(page.getByText(/Nothing is running today/)).toHaveCount(0);
    await expect(page.getByText(/within a week/)).toHaveCount(0);
  });

  test('reads out what the offer gives, so a rule is not a uuid', async ({ page }) => {
    await setup(page, STALE);
    await page.goto('/dashboard/distribution/schemes');
    await expect(row(page, 'SCH-SOON')).toContainText('On Refined Oil 5L: 10+ units → 5% off.');
    await expect(row(page, 'SCH-OLD')).toContainText('Cart value ≥ ₹10,000 → 2% off.');
  });

  test('a status chip filters server-side, and the first load asks for everything', async ({ page }) => {
    const seen = await setup(page, STALE);
    await page.goto('/dashboard/distribution/schemes');
    await expect(row(page, 'SCH-OLD')).toBeVisible();

    // The unfiltered load sends no status at all, rather than an empty one.
    expect(listReqs(seen)[0].query.get('status')).toBeNull();

    let before = listReqs(seen).length;
    await chip(page, 'Live').click();
    await expect.poll(() => listReqs(seen).length).toBeGreaterThan(before);
    expect(listReqs(seen).pop()!.query.get('status')).toBe('live');

    before = listReqs(seen).length;
    await chip(page, 'Expired').click();
    await expect.poll(() => listReqs(seen).length).toBeGreaterThan(before);
    expect(listReqs(seen).pop()!.query.get('status')).toBe('expired');

    // Back to All needs no fresh call — the api client's GET cache still holds
    // the unfiltered page — but the chip and the rows must come back.
    await chip(page, 'All').click();
    await expect(chip(page, 'All')).toHaveAttribute('aria-pressed', 'true');
    await expect(row(page, 'SCH-DEAD')).toBeVisible();
  });
});

test.describe('Schemes — pushing an end date out', () => {
  test('sends the new end date for a live scheme', async ({ page }) => {
    const seen = await setup(page, envelope([scheme({})], { live: 1, scheduled: 0, expired: 0, retired: 0 }));
    await page.goto('/dashboard/distribution/schemes');

    await row(page, 'SCH-1').getByRole('button', { name: 'Extend' }).click();
    const input = page.getByLabel('New end date for SCH-1');
    await expect(input).toBeVisible();
    await input.fill('2027-01-31');
    await page.getByRole('button', { name: 'Save' }).click();

    await expect.poll(() => seen.filter((r) => r.method === 'POST').length).toBe(1);
    const post = seen.filter((r) => r.method === 'POST')[0];
    expect(post.path).toBe('/api/v1/distribution/schemes/sch-1/extend');
    expect(post.body).toEqual({ valid_to: '2027-01-31' });
    await expect(page.getByText('SCH-1: Running until 2027-01-31')).toBeVisible();
  });

  test('offers an expired scheme a Reopen, pre-filled with a future date', async ({ page }) => {
    await setup(page, envelope(
      [scheme({ status: 'expired', valid_to: '2026-08-28', days_left: -108 })],
      { live: 0, scheduled: 0, expired: 1, retired: 0 },
    ));
    await page.goto('/dashboard/distribution/schemes');

    await row(page, 'SCH-1').getByRole('button', { name: 'Reopen' }).click();
    // Not its own expired end date, which the server would refuse.
    const value = await page.getByLabel('New end date for SCH-1').inputValue();
    expect(value).not.toBe('2026-08-28');
    expect(value > '2026-12-14').toBe(true);
  });

  test('gives a retired version no end-date action at all', async ({ page }) => {
    await setup(page, envelope(
      [scheme({ is_active: false, status: 'retired', days_left: null })],
      { live: 0, scheduled: 0, expired: 0, retired: 1 },
    ));
    await page.goto('/dashboard/distribution/schemes');
    const r = row(page, 'SCH-1');
    await expect(r).toContainText('Retired');
    await expect(r.getByRole('button', { name: /Extend|Reopen/ })).toHaveCount(0);
  });

  test('cancelling leaves the date alone and sends nothing', async ({ page }) => {
    const seen = await setup(page, envelope([scheme({})], { live: 1, scheduled: 0, expired: 0, retired: 0 }));
    await page.goto('/dashboard/distribution/schemes');

    await row(page, 'SCH-1').getByRole('button', { name: 'Extend' }).click();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByLabel('New end date for SCH-1')).toHaveCount(0);
    expect(seen.filter((r) => r.method === 'POST')).toHaveLength(0);
  });
});
