import { test, expect, type Page } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';
import { apiPath, ok } from './spark';

/**
 * The "Recent updates" redesign on the lead's Timeline tab, part of the new design (lib/newDesign.ts).
 *
 * Drives the REAL UI against mocked APIs. The new design is rolled out to EVERY account now, so the
 * redesign and its Classic ⇄ New toggle are what any signed-in rep gets, demo or customer; choosing
 * Classic brings the old notes back and sticks. Posting a note in the new design shows the
 * "Posted · log it as" strip, highlights the new note, and a "log as" chip opens the activity form
 * pre-filled from that note.
 */

const LEAD = {
  id: 'lead-1', first_name: 'Priya', last_name: 'Nair', full_name: 'Priya Nair', company: 'Nair Steel',
  is_b2c: false, status: 'working', owner_id: 'u-asha', owner_name: 'Asha Menon',
  created_by: 'someone-else', created_at: '2026-09-20T10:00:00Z',
};

// 04:14 UTC == 9:44 AM IST — the stamp the new note card shows.
const EXISTING = {
  id: 'upd-1', lead_id: 'lead-1', org_id: 'o', client_id: null, author_id: 'u-asha', author_name: 'Asha Menon',
  body: 'Intro call done — wants a quote', created_at: '2026-11-20T04:14:00.000Z',
};

const DEMO_USER = { ...SEED_USER, id: 'u-demo', name: 'Demo Rep', email: 'demo@kinematicapp.com' };
const OTHER_USER = { ...SEED_USER, id: 'u-other', name: 'Other Rep', email: 'rep@tata.com' };

/**
 * `design` is what the account starts on. 'unset' stores no preference, so the rollout's own default
 * applies — the one test here that is about that default asks for it; the rest pin what they test.
 */
async function setup(page: Page, user: Record<string, unknown>) {
  const updates: Array<Record<string, unknown>> = [EXISTING];
  await seedSession(page, user);
  await mockApi(page, {
    settings: { success: true, data: { business_type: 'b2b', config: { field_overrides: {} } } },
    me: { success: true, data: user },
    onRequest: async (route, url, method) => {
      const p = apiPath(url);
      if (method === 'GET' && p === '/api/v1/crm/leads/lead-1') return ok(route, LEAD);
      if (method === 'GET' && p === '/api/v1/crm/leads/lead-1/activities') return ok(route, []);
      if (method === 'GET' && p === '/api/v1/crm/leads/lead-1/updates') return ok(route, updates);
      if (method === 'POST' && p === '/api/v1/crm/leads/lead-1/updates') {
        const body = (route.request().postDataJSON() as { body: string }).body;
        const created = {
          id: `upd-${updates.length + 1}`, lead_id: 'lead-1', org_id: 'o', client_id: null,
          author_id: user.id, author_name: user.name, body, created_at: new Date().toISOString(),
        };
        updates.unshift(created);
        return ok(route, created, 201);
      }
      return false;
    },
  });
}

async function openTimeline(page: Page) {
  await page.goto('/dashboard/crm/leads/lead-1');
  await page.getByRole('tab', { name: /Timeline/ }).click();
  await expect(page.getByText('Intro call done — wants a quote')).toBeVisible({ timeout: 30_000 });
}

// Scoped to the toggle: the lead's status control also has a "Move to New" button.

const postNote = async (page: Page, text: string) => {
  await page.getByPlaceholder(/Write an update/).fill(text);
  await page.getByRole('button', { name: 'Add update' }).click();
};

test.describe('Recent updates redesign — an account on the new design', () => {
  test('shows the redesigned notes, with no switch to turn them off, and an IST stamp', async ({ page }) => {
    await setup(page, DEMO_USER);
    await openTimeline(page);

    // One design: the Classic ⇄ New switch is gone, so the redesign is simply what you get.
    await expect(page.getByTestId('design-toggle')).toHaveCount(0);

    const card = page.getByTestId('note-card');
    await expect(card).toHaveCount(1);
    await expect(page.getByText(/20\/11\/2026, 9:44 AM IST/)).toBeVisible();
  });

  test('posting a note shows Posted + log-as chips and highlights the new note, then the highlight fades', async ({ page }) => {
    await setup(page, DEMO_USER);
    await openTimeline(page);

    await postNote(page, 'Met the buyer on site\nNeeds 40 tonnes by month end');

    const strip = page.getByTestId('posted-strip');
    await expect(strip).toBeVisible();
    await expect(strip).toContainText('Posted');
    for (const label of ['Call', 'Visit', 'Follow-up']) {
      await expect(strip.getByRole('button', { name: label })).toBeVisible();
    }

    // The new note is the highlighted one (and only it).
    const highlighted = page.locator('[data-testid="note-card"][data-highlight="true"]');
    await expect(highlighted).toHaveCount(1);
    await expect(highlighted).toContainText('Met the buyer on site');
    await expect(page.getByText('Just added')).toBeVisible();

    // ...and it fades on its own.
    await expect(page.locator('[data-testid="note-card"][data-highlight="true"]')).toHaveCount(0, { timeout: 10_000 });
  });

  test('a log-as chip opens the activity form pre-filled from the note', async ({ page }) => {
    await setup(page, DEMO_USER);
    await openTimeline(page);

    await postNote(page, 'Met the buyer on site\nNeeds 40 tonnes by month end');
    await page.getByTestId('posted-strip').getByRole('button', { name: 'Visit' }).click();

    await page.waitForURL(/\/dashboard\/crm\/activities\/new\?/);
    const q = new URL(page.url()).searchParams;
    expect(q.get('lead_id')).toBe('lead-1');
    expect(q.get('type')).toBe('meeting');
    expect(q.get('subject')).toBe('Visit: Met the buyer on site');
    expect(q.get('body')).toBe('Met the buyer on site\nNeeds 40 tonnes by month end');
  });

});

test.describe('Recent updates redesign — an ordinary customer account', () => {
  test('gets the redesign too', async ({ page }) => {
    await setup(page, OTHER_USER);   // a customer rep: the same one design
    await openTimeline(page);

    await expect(page.getByTestId('design-toggle')).toHaveCount(0);
    await expect(page.getByTestId('note-card')).toHaveCount(1);
    await expect(page.getByText(/20\/11\/2026, 9:44 AM IST/)).toBeVisible();
  });

});
