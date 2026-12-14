import { test, expect, type Page } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';

/**
 * Dealer detail → Account statement (client feedback item 7: "Dealer account statements
 * from Tally must be shareable in Excel / Pdf format").
 *
 * What is worth guarding here is the wiring, not the arithmetic (that lives in the backend's
 * dealerStatement tests): the panel has to SEND the period it is showing, refetch when the
 * dates change, and ask for the right format when a download is clicked — otherwise a rep
 * sends a dealer a statement for a period nobody chose.
 */

interface Seen { query: URLSearchParams; method: string }

const DIST = 'd1e2f3a4-0000-4000-a000-000000000001';

const line = (o: Partial<Record<string, unknown>> = {}) => ({
  date: '2026-11-02', type: 'invoice', ref: 'INV-1041', particulars: 'Sales invoice',
  debit: 86400, credit: 0, balance: 211400, ...o,
});

const statement = (o: Partial<Record<string, unknown>> = {}) => ({
  success: true,
  data: {
    distributor: { id: DIST, name: 'Shree Balaji Agro', code: 'SS-0142', credit_limit: 500000 },
    period: { from: null, to: '2026-12-14' },
    opening_balance: 0,
    lines: [
      line({ date: '2026-04-01', type: 'opening', ref: 'Opening', particulars: 'Opening balance carried forward', debit: 125000, balance: 125000 }),
      line(),
      line({ date: '2026-11-08', type: 'credit_note', ref: 'RET-014', particulars: 'Credit note (return: damaged)', debit: 0, credit: 4200, balance: 207200 }),
      line({ date: '2026-11-20', type: 'payment', ref: 'PAY-0266', particulars: 'Receipt (Cheque) ref 447812 (uncleared)', debit: 0, credit: 60000, balance: 147200 }),
    ],
    totals: { debit: 211400, credit: 64200, closing_balance: 147200 },
    ageing: { '0_30': 0, '31_60': 86400, '61_90': 0, '90_plus': 60800 },
    oldest_due_days: 257,
    ...o,
  },
});

async function setup(page: Page, body: unknown = statement()) {
  const seen: Seen[] = [];
  await seedSession(page, SEED_USER);
  await mockApi(page, {
    me: { success: true, data: SEED_USER },
    onRequest: async (route, url, method) => {
      const u = new URL(url);
      if (u.pathname === `/api/v1/distribution/distributors/${DIST}`) {
        await route.fulfill({ json: { success: true, data: { id: DIST, name: 'Shree Balaji Agro', code: 'SS-0142', region: 'South', credit_limit: 500000, payment_terms_days: 30, is_active: true } } });
        return true;
      }
      if (u.pathname !== `/api/v1/distribution/distributors/${DIST}/statement`) return false;
      seen.push({ query: u.searchParams, method });
      const format = u.searchParams.get('format');
      if (format === 'xlsx' || format === 'pdf') {
        await route.fulfill({ status: 200, contentType: 'application/octet-stream', body: 'FILE' });
        return true;
      }
      await route.fulfill({ json: body });
      return true;
    },
  });
  return seen;
}

const row = (page: Page, text: string) => page.locator('tbody tr').filter({ hasText: text });
const jsonReqs = (seen: Seen[]) => seen.filter((r) => !r.query.get('format'));

test.describe('Dealer account statement', () => {
  test('shows the running balance, the opening carry-forward and the ageing', async ({ page }) => {
    await setup(page);
    await page.goto(`/dashboard/distribution/distributors/${DIST}`);

    const opening = row(page, 'Opening balance carried forward');
    await expect(opening).toContainText('₹1,25,000.00');

    // A receipt lands in the Credit column and pulls the running balance down.
    const receipt = row(page, 'PAY-0266');
    await expect(receipt).toContainText('Receipt');
    await expect(receipt).toContainText('₹60,000.00');
    await expect(receipt).toContainText('₹1,47,200.00');

    // A credited return reads as a credit note, not as a payment.
    await expect(row(page, 'RET-014')).toContainText('Credit note');

    await expect(page.getByText('Balance due', { exact: false }).first()).toBeVisible();
    await expect(page.getByText('₹1,47,200.00 Dr')).toBeVisible();
    await expect(page.getByText('Oldest unpaid bill 257 days')).toBeVisible();
    await expect(page.getByText('90+d ₹60,800.00')).toBeVisible();
  });

  test('asks for the whole history first, then for exactly the period typed', async ({ page }) => {
    const seen = await setup(page);
    await page.goto(`/dashboard/distribution/distributors/${DIST}`);
    await expect(row(page, 'INV-1041')).toBeVisible();

    // No period chosen → no from/to on the wire, so the dealer's whole history is returned.
    expect(jsonReqs(seen)).toHaveLength(1);
    expect(jsonReqs(seen)[0].query.get('from')).toBeNull();
    expect(jsonReqs(seen)[0].query.get('to')).toBeNull();

    await page.getByLabel('Statement from date').fill('2026-10-01');
    await expect.poll(() => jsonReqs(seen).length).toBe(2);
    expect(jsonReqs(seen)[1].query.get('from')).toBe('2026-10-01');
    expect(jsonReqs(seen)[1].query.get('to')).toBeNull();

    await page.getByLabel('Statement to date').fill('2026-11-30');
    await expect.poll(() => jsonReqs(seen).length).toBe(3);
    expect(jsonReqs(seen)[2].query.get('from')).toBe('2026-10-01');
    expect(jsonReqs(seen)[2].query.get('to')).toBe('2026-11-30');
  });

  test('downloads the same period as Excel and as PDF', async ({ page }) => {
    const seen = await setup(page);
    await page.goto(`/dashboard/distribution/distributors/${DIST}`);
    await page.getByLabel('Statement from date').fill('2026-10-01');
    await expect.poll(() => jsonReqs(seen).length).toBe(2);

    await page.getByRole('button', { name: 'Excel' }).click();
    await expect.poll(() => seen.filter((r) => r.query.get('format') === 'xlsx').length).toBe(1);
    expect(seen.find((r) => r.query.get('format') === 'xlsx')!.query.get('from')).toBe('2026-10-01');

    await page.getByRole('button', { name: 'PDF' }).click();
    await expect.poll(() => seen.filter((r) => r.query.get('format') === 'pdf').length).toBe(1);
    expect(seen.find((r) => r.query.get('format') === 'pdf')!.query.get('from')).toBe('2026-10-01');
  });

  test('a period with no movement still opens at the balance carried into it', async ({ page }) => {
    await setup(page, statement({
      period: { from: '2026-12-01', to: '2026-12-14' },
      opening_balance: 147200,
      lines: [],
      totals: { debit: 0, credit: 0, closing_balance: 147200 },
    }));
    await page.goto(`/dashboard/distribution/distributors/${DIST}`);

    await expect(page.getByText('No transactions in this period')).toBeVisible();
    await expect(row(page, 'Opening balance')).toContainText('₹1,47,200.00');
  });

  test('says when the dealer is in credit instead of printing a negative due', async ({ page }) => {
    await setup(page, statement({
      lines: [line({ type: 'payment', ref: 'PAY-9', particulars: 'Receipt (RTGS)', debit: 0, credit: 5000, balance: -5000 })],
      totals: { debit: 0, credit: 5000, closing_balance: -5000 },
      ageing: { '0_30': 0, '31_60': 0, '61_90': 0, '90_plus': 0 },
      oldest_due_days: 0,
    }));
    await page.goto(`/dashboard/distribution/distributors/${DIST}`);

    await expect(page.getByText('₹5,000.00 Cr')).toBeVisible();
    await expect(page.getByText('In credit', { exact: true })).toBeVisible();
    await expect(page.getByText('Balance due')).toHaveCount(0);
  });

  test('surfaces a failure instead of showing an empty statement', async ({ page }) => {
    await seedSession(page, SEED_USER);
    await mockApi(page, {
      me: { success: true, data: SEED_USER },
      onRequest: async (route, url) => {
        const u = new URL(url);
        if (u.pathname === `/api/v1/distribution/distributors/${DIST}`) {
          await route.fulfill({ json: { success: true, data: { id: DIST, name: 'Shree Balaji Agro', code: 'SS-0142', is_active: true } } });
          return true;
        }
        if (u.pathname !== `/api/v1/distribution/distributors/${DIST}/statement`) return false;
        await route.fulfill({ status: 400, json: { success: false, error: 'from must not be after to' } });
        return true;
      },
    });
    await page.goto(`/dashboard/distribution/distributors/${DIST}`);
    await expect(page.getByText('from must not be after to')).toBeVisible();
  });
});
