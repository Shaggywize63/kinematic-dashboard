import { test, expect, type Page } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';
import { apiPath, ok } from './spark';

/**
 * AI-driven activities:
 *  - Smart Fill (voice capture's typed-text sibling) on Log Activity — a pasted note goes through
 *    POST /crm/ai/extract-activity and the structured draft merges onto the form; the rep still
 *    reviews and saves, nothing here submits on its own.
 *  - Suggested Next on the Activities list — GET /crm/activities/next-best's ranked worklist,
 *    clicking an item opens the normal Edit Activity modal.
 */

type Body = Record<string, any>;

async function setupNewActivityPage(page: Page, writes: Body[], extracted: Body) {
  await seedSession(page, SEED_USER);
  await mockApi(page, {
    me: { success: true, data: SEED_USER },
    onRequest: async (route, url, method) => {
      const p = apiPath(url);
      if (method === 'POST' && p === '/api/v1/crm/ai/extract-activity') {
        return ok(route, extracted);
      }
      if (method === 'POST' && p === '/api/v1/crm/activities') {
        writes.push(route.request().postDataJSON() as Body);
        return ok(route, { id: 'a-new' }, 201);
      }
      if (method === 'GET' && p === '/api/v1/crm/activities') {
        return route.fulfill({ json: { success: true, data: [], pagination: { total: 0, page: 1, limit: 50, totalPages: 1, hasNext: false, hasPrev: false } } }).then(() => true);
      }
      return false;
    },
  });
  await page.goto('/dashboard/crm/activities/new');
  await expect(page.getByRole('heading', { name: 'Log Activity' })).toBeVisible({ timeout: 30_000 });
}

const save = (page: Page) => page.getByRole('button', { name: 'Log Activity' }).click();

test.describe('Log Activity: Smart Fill', () => {
  test('a pasted note fills type, notes and the schedule, and the save carries them', async ({ page }) => {
    const writes: Body[] = [];
    await setupNewActivityPage(page, writes, {
      type: 'call',
      subject: 'Call Ravi — quote follow-up',
      body: 'Spoke to Ravi, he is interested and wants a quote by Friday.',
      due_at: '2026-12-11T04:30:00.000Z',
      status: 'open',
      outcome: null,
      priority: null,
      source: 'ai',
    });

    await page.getByRole('button', { name: 'Or paste a note to fill this in' }).click();
    await page.getByPlaceholder(/called Ravi/).fill('follow up with ravi tomorrow about the quote');
    await page.getByRole('button', { name: 'Fill in' }).click();

    // The textarea collapses back to the "paste a note" link once the draft is applied.
    await expect(page.getByRole('button', { name: 'Or paste a note to fill this in' })).toBeVisible();
    await expect(page.getByLabel('Notes / Description')).toHaveValue(/Spoke to Ravi/);
    await expect(page.getByTestId('activity-scheduled')).toHaveValue('2026-12-11T04:30');

    await save(page);
    await expect(page).toHaveURL(/\/dashboard\/crm\/activities$/, { timeout: 20_000 });

    expect(writes).toHaveLength(1);
    expect(writes[0].type).toBe('call');
    expect(writes[0].body).toContain('Spoke to Ravi');
    expect(writes[0].due_at).toBe('2026-12-11T04:30:00.000Z');
    expect(writes[0].status).toBe('planned');
  });

  test('a "completed" draft clears any schedule so the save logs it as done, not planned', async ({ page }) => {
    const writes: Body[] = [];
    await setupNewActivityPage(page, writes, {
      type: 'meeting',
      subject: 'Site visit — Acme',
      body: 'Visited Acme Steel today, discussed the TMT order.',
      due_at: null,
      status: 'completed',
      outcome: 'Discussed the TMT order',
      priority: null,
      source: 'ai',
    });

    await page.getByRole('button', { name: 'Or paste a note to fill this in' }).click();
    await page.getByPlaceholder(/called Ravi/).fill('visited acme steel today, discussed the tmt order');
    await page.getByRole('button', { name: 'Fill in' }).click();

    await expect(page.getByLabel('Notes / Description')).toHaveValue(/Acme Steel/);
    await expect(page.getByTestId('activity-scheduled')).toHaveValue('');

    await save(page);
    await expect(page).toHaveURL(/\/dashboard\/crm\/activities$/, { timeout: 20_000 });

    expect(writes).toHaveLength(1);
    expect(writes[0].status).toBe('completed');
    expect(Object.keys(writes[0])).not.toContain('due_at');
  });

  test('a heuristic draft (AI degraded) still fills the form and says so', async ({ page }) => {
    const writes: Body[] = [];
    await setupNewActivityPage(page, writes, {
      type: 'task',
      subject: 'Follow up',
      body: 'need to follow up with acme tomorrow',
      due_at: null,
      status: 'open',
      outcome: null,
      priority: null,
      source: 'heuristic',
    });

    await page.getByRole('button', { name: 'Or paste a note to fill this in' }).click();
    await page.getByPlaceholder(/called Ravi/).fill('need to follow up with acme tomorrow');
    await page.getByRole('button', { name: 'Fill in' }).click();

    await expect(page.getByText(/didn't respond/)).toBeVisible();
    await expect(page.getByLabel('Notes / Description')).toHaveValue(/follow up with acme/);
  });
});

async function setupActivitiesListPage(page: Page, nextBest: Body[]) {
  await seedSession(page, SEED_USER);
  await mockApi(page, {
    me: { success: true, data: SEED_USER },
    onRequest: async (route, url, method) => {
      const p = apiPath(url);
      if (method === 'GET' && p === '/api/v1/crm/activities/next-best') {
        return ok(route, nextBest);
      }
      if (method === 'GET' && p === '/api/v1/crm/activities/summary') {
        return ok(route, { total: 0, overdue: 0, upcoming: 0, completed: 0, undated: 0, by_status: { open: 0, in_progress: 0, cancelled: 0, completed: 0, unset: 0 } });
      }
      if (method === 'GET' && p === '/api/v1/crm/activities') {
        return route.fulfill({ json: { success: true, data: [], pagination: { total: 0, page: 1, limit: 50, totalPages: 1, hasNext: false, hasPrev: false } } }).then(() => true);
      }
      return false;
    },
  });
  await page.goto('/dashboard/crm/activities');
  await expect(page.getByRole('link', { name: 'Log Activity' })).toBeVisible({ timeout: 30_000 });
}

test.describe('Activities list: Suggested Next', () => {
  test('shows the ranked worklist and opens the activity on click', async ({ page }) => {
    await setupActivitiesListPage(page, [
      {
        activity: { id: 'act-overdue', type: 'call', subject: 'Call Ravi', status: 'open', due_at: '2026-11-01T00:00:00Z' },
        score: 62,
        reason: 'overdue by 5d · hot lead (score 82)',
      },
    ]);

    await expect(page.getByText('Suggested next')).toBeVisible();
    await expect(page.getByText('Call Ravi')).toBeVisible();
    await expect(page.getByText(/overdue by 5d/)).toBeVisible();

    await page.getByText('Call Ravi').click();
    await expect(page.getByRole('dialog', { name: 'Edit activity' })).toBeVisible();
  });

  test('renders nothing once loaded with no open activities (no empty-card noise)', async ({ page }) => {
    await seedSession(page, SEED_USER);
    await mockApi(page, {
      me: { success: true, data: SEED_USER },
      onRequest: async (route, url, method) => {
        const p = apiPath(url);
        if (method === 'GET' && p === '/api/v1/crm/activities/next-best') return ok(route, []);
        if (method === 'GET' && p === '/api/v1/crm/activities') {
          return route.fulfill({ json: { success: true, data: [], pagination: { total: 0, page: 1, limit: 50, totalPages: 1, hasNext: false, hasPrev: false } } }).then(() => true);
        }
        return false;
      },
    });
    const nextBestResponse = page.waitForResponse((r) => apiPath(r.url()) === '/api/v1/crm/activities/next-best');
    await page.goto('/dashboard/crm/activities');
    await nextBestResponse;
    await expect(page.getByRole('link', { name: 'Log Activity' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Suggested next')).toHaveCount(0);
  });
});
