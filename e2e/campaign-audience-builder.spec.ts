import { test, expect, type Page } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';

/**
 * CRM → Email Campaigns → New: choosing WHO gets the email.
 *
 * This screen used to ask for the audience as three comma-separated text
 * boxes — Status "new, contacted", City "Mumbai, Delhi", Tags "webinar, vip" —
 * with no validation and no list of the real values, and then hid the
 * resulting headcount behind a "Preview audience" button you had to remember
 * to press. Two ways to send the wrong email to the wrong people, neither of
 * which showed up until after the send.
 *
 * So the contract these tests pin is:
 *   1. the client's OWN statuses are offered as options, not typed from memory
 *      (a client that renamed "new" to "Fresh enquiry" must see that label);
 *   2. `source` is offered at all — the campaign service has always segmented
 *      on it, the UI simply never asked;
 *   3. free-entry values become discrete removable chips, so a pasted
 *      "Mumbai, Delhi" is visibly two cities rather than one mystery string;
 *   4. the headcount resolves ITSELF, with no button to forget;
 *   5. what the chips say is exactly what the create call sends.
 */

type Body = Record<string, any>;

const TEMPLATE = { id: 'tpl-1', org_id: 'e2e-org-1', name: 'Diwali Offer', subject: 'Festive prices', body_html: '<p>hi {{first_name}}</p>', created_at: '2026-10-01T00:00:00Z' };

/** A client that renamed its statuses — the case a typed box cannot serve. */
const SETTINGS = {
  business_type: 'b2b',
  config: {
    lead_statuses: [
      { value: 'new', label: 'Fresh enquiry', color: '#6366f1', position: 1 },
      { value: 'contacted', label: 'Spoken to', color: '#f59e0b', position: 2 },
      { value: 'qualified', label: 'Qualified', color: '#10b981', position: 3 },
    ],
  },
};
const SOURCES = [
  { id: 'src-web', org_id: 'e2e-org-1', name: 'Website', is_active: true, created_at: '2026-01-01T00:00:00Z' },
  { id: 'src-ref', org_id: 'e2e-org-1', name: 'Referral', is_active: true, created_at: '2026-01-01T00:00:00Z' },
];
const CITIES = [
  { id: 'c1', org_id: 'e2e-org-1', state_id: 's1', name: 'Mumbai', is_active: true, created_at: '', updated_at: '' },
  { id: 'c2', org_id: 'e2e-org-1', state_id: 's1', name: 'Delhi', is_active: true, created_at: '', updated_at: '' },
];

async function open(page: Page) {
  const previews: Body[] = [];
  const creates: Body[] = [];

  await seedSession(page, SEED_USER);
  await mockApi(page, {
    onRequest: async (route, url, method) => {
      const path = new URL(url).pathname;
      if (method === 'GET' && path.endsWith('/crm/settings')) {
        await route.fulfill({ json: { success: true, data: SETTINGS } }); return true;
      }
      if (method === 'GET' && path.endsWith('/crm/lead-sources')) {
        await route.fulfill({ json: { success: true, data: SOURCES } }); return true;
      }
      if (method === 'GET' && path.endsWith('/crm/cities')) {
        await route.fulfill({ json: { success: true, data: CITIES } }); return true;
      }
      if (method === 'GET' && path.endsWith('/crm/email-templates')) {
        await route.fulfill({ json: { success: true, data: [TEMPLATE] } }); return true;
      }
      if (method === 'POST' && path.endsWith('/crm/email-campaigns/preview')) {
        const body = route.request().postDataJSON() as Body;
        previews.push(body);
        await route.fulfill({ json: { success: true, data: {
          count: 42, total_candidates: 50, subject: TEMPLATE.subject,
          skipped: { no_email: 4, duplicate: 1, suppressed: 3 },
          sample_recipients: [{ email: 'asha@x.in', first_name: 'Asha' }],
          sample_html: '<p>hi Asha</p>',
        } } });
        return true;
      }
      if (method === 'POST' && path.endsWith('/crm/email-campaigns')) {
        const body = route.request().postDataJSON() as Body;
        creates.push(body);
        await route.fulfill({ json: { success: true, data: { id: 'camp-1' } } });
        return true;
      }
      if (method === 'GET' && path.endsWith('/crm/leads')) {
        await route.fulfill({ json: { success: true, data: [] } }); return true;
      }
      return false;
    },
  });
  await page.goto('/dashboard/crm/email-campaigns/new');
  await expect(page.getByRole('heading', { name: 'New email campaign' })).toBeVisible({ timeout: 45_000 });
  return { previews, creates };
}

const chip = (page: Page, testId: string, name: string) =>
  page.getByTestId(testId).getByRole('button', { name, exact: true });

/**
 * Choosing the template is what makes a headcount resolvable at all.
 * Addressed by test id, not by position: until the templates request resolves
 * the page renders an empty state INSTEAD of this select, so `select.first()`
 * races it and latches onto the audience builder's Type dropdown.
 */
async function pickTemplate(page: Page) {
  const sel = page.getByTestId('template-select');
  await expect(sel).toBeVisible({ timeout: 30_000 });
  await expect(sel.locator('option[value="tpl-1"]')).toHaveCount(1, { timeout: 30_000 });
  await sel.selectOption('tpl-1');
}

test.describe('Email campaign — audience builder', () => {
  test("offers the client's own status labels instead of a text box", async ({ page }) => {
    await open(page);

    // The renamed labels, not the raw values, and not an input to type into.
    await expect(chip(page, 'audience-status', 'Fresh enquiry')).toBeVisible();
    await expect(chip(page, 'audience-status', 'Spoken to')).toBeVisible();
    await expect(page.getByPlaceholder('new, contacted')).toHaveCount(0);
    await expect(page.getByText('Status (comma-separated)')).toHaveCount(0);
  });

  test('offers Source, which the service always supported but the form never asked for', async ({ page }) => {
    await open(page);
    await expect(chip(page, 'audience-source', 'Website')).toBeVisible();
    await expect(chip(page, 'audience-source', 'Referral')).toBeVisible();
  });

  test('the headcount resolves itself — there is no Preview button to forget', async ({ page }) => {
    const { previews } = await open(page);

    await expect(page.getByRole('button', { name: 'Preview audience' })).toHaveCount(0);
    // Before a template there is nothing to resolve, and the page says so.
    await expect(page.getByTestId('audience-needs-template')).toBeVisible();

    await pickTemplate(page);
    await expect(page.getByTestId('audience-count')).toContainText('42', { timeout: 20_000 });
    await expect(page.getByTestId('audience-summary')).toContainText('3 unsubscribed/bounced');

    // Changing the audience re-resolves it, still with nothing clicked but the chip.
    const before = previews.length;
    await chip(page, 'audience-status', 'Fresh enquiry').click();
    await expect.poll(() => previews.length, { timeout: 20_000 }).toBeGreaterThan(before);
    expect(previews[previews.length - 1].audience).toMatchObject({ status: ['new'] });
  });

  test('a pasted "Mumbai, Delhi" becomes two removable chips, not one string', async ({ page }) => {
    await open(page);
    const city = page.getByTestId('audience-city');
    const box = page.getByLabel('Add a city');
    await box.fill('Mumbai, Delhi');
    await box.press('Enter');

    // One chip each, identified by its own remove control.
    await expect(city.getByRole('button', { name: 'Remove Mumbai' })).toBeVisible();
    await expect(city.getByRole('button', { name: 'Remove Delhi' })).toBeVisible();

    await city.getByRole('button', { name: 'Remove Delhi' }).click();
    await expect(city.getByRole('button', { name: 'Remove Delhi' })).toHaveCount(0);
    await expect(city.getByRole('button', { name: 'Remove Mumbai' })).toBeVisible();
  });

  test('what the chips say is what the create call sends', async ({ page }) => {
    const { creates } = await open(page);
    await pickTemplate(page);
    await page.getByPlaceholder('e.g. Kinematic × Claude announcement').fill('Festive push');

    await chip(page, 'audience-status', 'Spoken to').click();
    await chip(page, 'audience-source', 'Referral').click();
    const box = page.getByLabel('Add a city');
    await box.fill('Mumbai');
    await box.press('Enter');

    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect.poll(() => creates.length, { timeout: 20_000 }).toBe(1);

    expect(creates[0].audience).toMatchObject({
      marketing_consent: true,       // the recommended default, still on
      status: ['contacted'],
      source_ids: ['src-ref'],
      city: ['Mumbai'],
    });
    // Nothing the operator did not choose rides along.
    expect(creates[0].audience.tags).toBeUndefined();
    expect(creates[0].audience.is_b2c).toBeUndefined();
  });

  test('clearing a filter drops the key rather than sending an empty list', async ({ page }) => {
    const { previews } = await open(page);
    await pickTemplate(page);

    const fresh = chip(page, 'audience-status', 'Fresh enquiry');
    await fresh.click();
    await expect.poll(() => previews.at(-1)?.audience?.status, { timeout: 20_000 }).toEqual(['new']);

    // Un-picking it must mean "any status", not "match nothing".
    await fresh.click();
    await expect.poll(() => previews.at(-1)?.audience?.status, { timeout: 20_000 }).toBeUndefined();
  });
});
