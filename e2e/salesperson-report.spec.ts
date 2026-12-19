import { test, expect, type Page, type Route } from '@playwright/test';
import { mockApi, seedSession, setCrmDateRange } from './utils';
import { apiPath } from './spark';

/**
 * Salesperson drill-down (/dashboard/crm/reports/salesperson/<id>) — the page
 * management lands on from the Rep Leaderboard.
 *
 * It had the same two faults the leaderboard did:
 *   • its "Sales (won deals)" block asked for every deal ever and never read
 *     the global date-range picker sitting at the top of the very same page,
 *     so moving the picker did nothing;
 *   • it asked for `limit: 1000` on an endpoint the backend clamps to 200 a
 *     page, so the figures came from at most 200 deals in the server's default
 *     order — and silently from the wrong ones once a rep passed 200.
 *
 * The month control further down is a different control for a different board
 * (the monthly target), and is deliberately left alone.
 */

const USER = 'u-asha';
const PAGE = `/dashboard/crm/reports/salesperson/${USER}`;
const DEALS = '/api/v1/crm/deals';

function deal(i: number, amount: number) {
  return { id: `d-${i}`, title: `Deal ${i}`, owner_id: USER, status: 'won', amount, created_at: '2026-12-10T09:00:00.000Z' };
}

/** The full shape the monthly-target board expects; the page hides the board
 *  for anything less (an admin-only endpoint many clients cannot reach). */
const TARGET_DETAIL = {
  user_id: USER, name: 'Asha', basis: 'won_deals',
  period_start: '2026-12-01', period_end: '2026-12-31',
  target: 1000000, achieved: 8000, pending: 992000, pct: 0.8,
  daily: [], weekly: [], historical: [], customers: [],
};

/** Serve the page with `total` won deals for this rep, recording every deals query. */
async function setup(page: Page, total: number, opts: { targetDetail?: unknown } = {}) {
  const dealQueries: Array<Record<string, string>> = [];
  const all = Array.from({ length: total }, (_, i) => deal(i, 1000));
  await seedSession(page);
  await mockApi(page, {
    onRequest: async (route: Route, url: string) => {
      if (apiPath(url).startsWith('/api/v1/crm/targets/salesperson/')) {
        await route.fulfill({ status: 200, json: { success: true, data: opts.targetDetail ?? TARGET_DETAIL } });
        return true;
      }
      if (apiPath(url) !== DEALS) return false;
      const sp = new URL(url).searchParams;
      dealQueries.push(Object.fromEntries(sp.entries()));
      const limit = Math.min(Number(sp.get('limit') ?? 50), 200); // the real server-side clamp
      const pageNo = Math.max(Number(sp.get('page') ?? 1), 1);
      await route.fulfill({
        status: 200,
        json: {
          success: true,
          data: all.slice((pageNo - 1) * limit, pageNo * limit),
          pagination: { total: all.length, page: pageNo, limit, totalPages: Math.max(1, Math.ceil(all.length / limit)) },
        },
      });
      return true;
    },
  });
  return { dealQueries };
}

test.describe('Salesperson drill-down', () => {
  test('the sales block asks for this rep only, inside the global date window', async ({ page }) => {
    const { dealQueries } = await setup(page, 8);
    await page.goto(PAGE);
    await expect(page.getByText('Sales (won deals)')).toBeVisible();

    await expect.poll(() => dealQueries.length).toBeGreaterThan(0);
    const q = dealQueries[0];
    // Scoped server-side to the rep, so the 200-row cap no longer decides the figures.
    expect(q.owner_id).toBe(USER);
    // And windowed — the picker at the top of the page is live, not decoration.
    expect(q.from).toBeTruthy();
    expect(q.to).toBeTruthy();
    // `to` must be an end-of-day instant, not a bare date: the deals list filters
    // `created_at`, so a bare YYYY-MM-DD would drop everything created today.
    expect(q.to).toMatch(/T\d{2}:\d{2}/);
  });

  test('moving the global date picker refetches the sales block', async ({ page }) => {
    const { dealQueries } = await setup(page, 8);
    await page.goto(PAGE);
    await expect(page.getByText('Sales (won deals)')).toBeVisible();
    await expect.poll(() => dealQueries.length).toBeGreaterThan(0);

    const before = dealQueries.length;
    const firstFrom = dealQueries[0].from;
    await setCrmDateRange(page, '2026-10-01', '2026-10-31');

    await expect.poll(() => dealQueries.length).toBeGreaterThan(before);
    const after = dealQueries[dealQueries.length - 1];
    expect(after.from).not.toBe(firstFrom);
    expect(after.from.slice(0, 10)).toBe('2026-10-01');
    expect(after.to.slice(0, 10)).toBe('2026-10-31');
  });

  test('a partial target payload drops only the target board, never the page', async ({ page }) => {
    // The board renders d.customers / d.daily / … unguarded. A payload missing
    // them used to throw and take the sales block down with it.
    await setup(page, 4, { targetDetail: { user_id: USER, name: 'Asha' } });
    await page.goto(PAGE);
    await expect(page.getByText('Sales (won deals)')).toBeVisible();
    await expect(page.getByText(/Customers this month/)).toHaveCount(0);
  });

  test('a rep with more than one page of deals is counted in full, not just the first 200', async ({ page }) => {
    const { dealQueries } = await setup(page, 450);
    await page.goto(PAGE);
    await expect(page.getByText('Sales (won deals)')).toBeVisible();

    // 450 won deals at ₹1,000 each = ₹4.50L, which the UI renders compactly.
    await expect(page.getByText('450', { exact: true })).toBeVisible();
    // Three pages of 200, not one request for 1,000.
    await expect.poll(() => dealQueries.filter((q) => q.page === '3').length).toBeGreaterThan(0);
    expect(dealQueries.every((q) => Number(q.limit) <= 200)).toBe(true);
  });
});
