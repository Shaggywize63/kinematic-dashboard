import { test, expect, type Page } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';

/**
 * Dealers → "Assign reps": the territory sheet for dealers that already exist.
 *
 * Solar Seeds' 3,300 dealers all came over from Tally, so the dealer CSV import skips
 * every row ("already exists") and cannot set an owner — and a dealer with no rep is
 * missing from that rep's app, so its statements and its Tally invoices reach nobody.
 * What is worth guarding here is the wiring: the panel has to read the sheet, SEND
 * every row, and show back what did not match, because a silent partial upload looks
 * exactly like a successful one.
 */

const CSV = [
  'code,name,sales_rep_email,rep_name',
  ',BD - UP-Jaunpur-Asha Seeds Company,,ANIL KUMAR PANDEY',
  ',TN- Chennai-Sakthi Seeds-(2L),,RAVI',
  'SS-0142,Shree Balaji Agro,ravi@example.com,',
].join('\n');

interface Posted { rows: Array<Record<string, string>> }

async function setup(page: Page, reply: unknown) {
  const posted: Posted[] = [];
  await seedSession(page, SEED_USER);
  await mockApi(page, {
    me: { success: true, data: SEED_USER },
    onRequest: async (route, url, method) => {
      const u = new URL(url);
      if (u.pathname === '/api/v1/distribution/distributors' && method === 'GET') {
        await route.fulfill({ json: { success: true, data: [] } });
        return true;
      }
      if (u.pathname !== '/api/v1/distribution/distributors/rep-assignments') return false;
      posted.push(JSON.parse(route.request().postData() || '{}'));
      await route.fulfill({ json: reply });
      return true;
    },
  });
  await page.goto('/dashboard/distribution/distributors');
  await page.getByRole('button', { name: 'Assign reps' }).click();
  return posted;
}

async function pick(page: Page, csv = CSV) {
  await page.locator('input[type="file"]').setInputFiles({
    name: 'solar-dealer-reps.csv', mimeType: 'text/csv', buffer: Buffer.from(csv),
  });
}

const okReply = (o: Record<string, unknown> = {}) => ({
  success: true,
  data: {
    updated: 3, unchanged: 0, failed: 0, total: 3,
    per_rep: { 'ANIL KUMAR PANDEY': 1, RAVI: 2 },
    unmatched: [], unmatched_count: 0,
    ambiguous: [], ambiguous_count: 0,
    unknown_reps: [], unknown_rep_count: 0,
    conflicts: [], conflict_count: 0,
    errors: [], error_count: 0,
    ...o,
  },
});

test.describe('Dealers → Assign reps', () => {
  test('sends every row of the sheet, dealer and rep as written', async ({ page }) => {
    const posted = await setup(page, okReply());
    await pick(page);
    await expect(page.getByText('solar-dealer-reps.csv')).toBeVisible();
    await page.getByRole('button', { name: /Assign 3 dealers/ }).click();

    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0].rows).toHaveLength(3);
    expect(posted[0].rows[0]).toMatchObject({ name: 'BD - UP-Jaunpur-Asha Seeds Company', rep_name: 'ANIL KUMAR PANDEY' });
    expect(posted[0].rows[2]).toMatchObject({ code: 'SS-0142', sales_rep_email: 'ravi@example.com' });
  });

  test('shows the per-rep tally so the admin can check the sheet landed as they read it', async ({ page }) => {
    await setup(page, okReply());
    await pick(page);
    await page.getByRole('button', { name: /Assign 3 dealers/ }).click();
    await expect(page.getByText('3 assigned')).toBeVisible();
    await expect(page.getByText('ANIL KUMAR PANDEY: 1')).toBeVisible();
    await expect(page.getByText('RAVI: 2')).toBeVisible();
  });

  test('names the dealers and the reps it could not place', async ({ page }) => {
    await setup(page, okReply({
      updated: 1, unchanged: 1, total: 3,
      per_rep: { RAVI: 1 },
      unmatched: [{ row: 2, name: 'TN- Chennai-Sakthi Seeds-(2L)' }], unmatched_count: 1,
      unknown_reps: [{ row: 1, rep: 'ANIL KUMAR PANDEY', reason: 'no user with that name' }], unknown_rep_count: 1,
    }));
    await pick(page);
    await page.getByRole('button', { name: /Assign 3 dealers/ }).click();
    await expect(page.getByText('1 assigned')).toBeVisible();
    await expect(page.getByText('1 already with that rep')).toBeVisible();
    await expect(page.getByText('1 matched no dealer')).toBeVisible();
    await expect(page.getByText(/no dealer matches name/)).toBeVisible();
    await expect(page.getByText(/no user with that name/)).toBeVisible();
  });

  test('refuses a sheet with no rep column instead of posting it', async ({ page }) => {
    const posted = await setup(page, okReply());
    await pick(page, 'code,name\nSS-0142,Shree Balaji Agro');
    await expect(page.getByText(/must have a .sales_rep_email. or .rep_name. column/)).toBeVisible();
    await expect(page.getByRole('button', { name: /^Assign/ })).toHaveCount(0);
    expect(posted).toHaveLength(0);
  });

  test('refuses a sheet with no dealer column instead of posting it', async ({ page }) => {
    const posted = await setup(page, okReply());
    await pick(page, 'rep_name\nRAVI');
    await expect(page.getByText(/must have a .code. or .name. column/)).toBeVisible();
    expect(posted).toHaveLength(0);
  });

  test('drops a row that names a dealer but no rep, and says how many are left', async ({ page }) => {
    const posted = await setup(page, okReply({ updated: 1, total: 1, per_rep: { RAVI: 1 } }));
    await pick(page, 'code,name,rep_name\nSS-1,Dealer One,RAVI\nSS-2,Dealer Two,');
    await expect(page.getByText(/1 row$/)).toBeVisible();
    await page.getByRole('button', { name: /Assign 1 dealer$/ }).click();
    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0].rows).toHaveLength(1);
  });
});
