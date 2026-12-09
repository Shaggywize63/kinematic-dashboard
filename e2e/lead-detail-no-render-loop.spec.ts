import { test, expect, type Page } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';

/**
 * The lead detail page must not re-render in a loop.
 *
 * `SuggestedOwner` (the AI lead-routing panel in the right-hand sidebar) asks its parent for the
 * assignable users from an effect. The page used to hand it a plain, non-memoised `loadUsers`, so
 * the prop had a new identity on every render and the effect re-fired every render. `loadUsers`
 * guarded itself on `users`/`usersLoading` STATE, which holds only while a request is in flight or
 * returned rows — so an assignable list that came back EMPTY left `users.length === 0 &&
 * !usersLoading`, the guard stopped holding, and the two looped: render → effect → setState →
 * render. In CI that spent the whole 20-minute job budget and took three shards down with it; for a
 * real client it is an endless /api/v1/users storm that wedges the lead page.
 *
 * An empty assignable list is the case to pin, because it is the one the old state guard could not
 * latch. Both halves of the fix are load-bearing, so each is asserted: the request is not repeated,
 * and the page stays responsive enough to drive.
 */

const LEAD = {
  id: 'ld-1', first_name: 'Asha', last_name: 'Rao', status: 'working',
  phone: '9876543210', email: 'asha@example.com', lead_type: 'b2b',
  company: 'Rao Constructions', created_at: '2026-12-01T10:00:00Z',
};

/**
 * Opens the lead page with an EMPTY assignable-users list, counting the calls for it and any
 * render-loop warning React prints.
 *
 * Both are needed. The api client caches a successful GET for 60s, so when the empty list comes
 * back 200 the repeats are deduped and the call count alone stays low even while the component
 * pair loops — only the React warning shows it. A 500 is not cached, so there the call count is
 * the sharper signal. Asserting both leaves neither path dependent on the cache.
 */
async function openLead(page: Page, opts: { usersFail?: boolean } = {}) {
  const userCalls: string[] = [];
  const loops: string[] = [];
  page.on('console', (m) => {
    if (m.text().includes('Maximum update depth')) loops.push(m.text());
  });
  await seedSession(page, SEED_USER);
  await mockApi(page, {
    onRequest: async (route, url, method) => {
      const p = new URL(url).pathname;
      if (method === 'GET' && /\/api\/v1\/users$/.test(p)) {
        userCalls.push(url);
        if (opts.usersFail) {
          await route.fulfill({ status: 500, json: { success: false, error: 'nope' } });
        } else {
          await route.fulfill({ json: { success: true, data: [] } });
        }
        return true;
      }
      if (method === 'GET' && /\/crm\/leads\/[^/]+$/.test(p)) {
        await route.fulfill({ json: { success: true, data: LEAD } });
        return true;
      }
      return false;
    },
  });
  await page.goto('/dashboard/crm/leads/ld-1');
  await expect(page.getByText('Rao Constructions').first()).toBeVisible({ timeout: 45_000 });
  return { userCalls, loops };
}

test.describe('Lead detail: no render loop', () => {
  test('an empty assignable-users list is asked for once, not in a loop', async ({ page }) => {
    const { userCalls, loops } = await openLead(page);
    // Give any loop time to show itself; a looping page racked up hundreds here.
    await page.waitForTimeout(3_000);
    expect(userCalls.length, `GET /users was called ${userCalls.length}x`).toBeLessThanOrEqual(2);
    expect(loops, 'the page re-rendered without end').toEqual([]);
  });

  test('a failed users request is not retried in a loop either', async ({ page }) => {
    const { userCalls, loops } = await openLead(page, { usersFail: true });
    await page.waitForTimeout(3_000);
    // A failure stays retryable on an explicit user action, but nothing may retry it on its own.
    expect(userCalls.length, `GET /users was called ${userCalls.length}x`).toBeLessThanOrEqual(2);
    expect(loops, 'the page re-rendered without end').toEqual([]);
  });

  test('the close-out modal opens instead of wedging the page', async ({ page }) => {
    const { loops } = await openLead(page);

    // Opening the close-out modal is what first tripped the loop detector: it forces a synchronous
    // render cascade on top of the already-looping pair.
    await page.getByRole('button', { name: /more actions/i }).click();
    await page.getByRole('menuitem', { name: /mark unqualified/i }).click();
    await expect(page.getByText('Disqualify Lead')).toBeVisible();

    expect(loops, 'the page re-rendered without end').toEqual([]);
  });
});
