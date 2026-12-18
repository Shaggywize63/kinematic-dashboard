import { test, expect, type Page } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';

/**
 * Dealer detail → the full account history.
 *
 * Client feedback (Solar Seeds, Dec 2026): "map complete account history like voucher,
 * order history, invoices number, payment, journal, debit and credit note". The statement
 * already held invoices, receipts and credit notes; what is worth guarding here is that
 * the three new document types read correctly, that the Tally voucher number is on the
 * row (a dealer disputing a line quotes that, not our reference), and above all that
 * turning orders on does NOT move the balance — an order is not money owed, and a
 * statement that counts one has stopped being a statement.
 */

interface Seen { query: URLSearchParams }

const DIST = 'd1e2f3a4-0000-4000-a000-000000000001';

const base = {
  distributor: { id: DIST, name: 'Shree Balaji Agro', code: 'SS-0142', credit_limit: 500000 },
  period: { from: null, to: '2026-12-18' },
  opening_balance: 0,
  totals: { debit: 120000, credit: 20000, closing_balance: 100000 },
  ageing: { '0_30': 100000, '31_60': 0, '61_90': 0, '90_plus': 0 },
  oldest_due_days: 12,
};

const moneyLines = [
  { date: '2026-11-02', type: 'invoice', ref: 'S/1042', voucher_no: 'S/1042', particulars: 'Sales invoice (Tally)', debit: 100000, credit: 0, balance: 100000 },
  { date: '2026-11-09', type: 'debit_note', ref: 'DN-3', voucher_no: 'DN-3', particulars: 'Debit note (Tally)', debit: 20000, credit: 0, balance: 120000 },
  { date: '2026-11-15', type: 'credit_note', ref: 'CN-7', voucher_no: 'CN-7', particulars: 'Credit note (Tally)', debit: 0, credit: 15000, balance: 105000 },
  { date: '2026-11-21', type: 'journal', ref: 'JV-12', voucher_no: 'JV-12', particulars: 'Journal (Tally) — Rate difference settled', debit: 0, credit: 5000, balance: 100000 },
];

const orderLine = {
  date: '2026-11-25', type: 'order', ref: 'ORD-88', voucher_no: null,
  particulars: 'Order (placed)', debit: 0, credit: 0, balance: 100000, memo_amount: 42500,
};

async function setup(page: Page) {
  const seen: Seen[] = [];
  await seedSession(page, SEED_USER);
  await mockApi(page, {
    me: { success: true, data: SEED_USER },
    onRequest: async (route, url) => {
      const u = new URL(url);
      if (u.pathname === `/api/v1/distribution/distributors/${DIST}`) {
        await route.fulfill({ json: { success: true, data: { id: DIST, name: 'Shree Balaji Agro', code: 'SS-0142', region: 'North East', credit_limit: 500000, payment_terms_days: 30, is_active: true } } });
        return true;
      }
      if (u.pathname !== `/api/v1/distribution/distributors/${DIST}/statement`) return false;
      seen.push({ query: u.searchParams });
      if (u.searchParams.get('format')) {
        await route.fulfill({ status: 200, contentType: 'application/octet-stream', body: 'FILE' });
        return true;
      }
      // The backend only adds order rows when asked; mirror that exactly, or the test
      // would pass against a UI that ignored the toggle.
      const withOrders = u.searchParams.get('include_orders') === 'true';
      await route.fulfill({
        json: { success: true, data: { ...base, lines: withOrders ? [...moneyLines, orderLine] : moneyLines } },
      });
      return true;
    },
  });
  return seen;
}

const row = (page: Page, text: string) => page.locator('tbody tr').filter({ hasText: text });
const jsonReqs = (seen: Seen[]) => seen.filter((r) => !r.query.get('format'));

test.describe('Dealer account history', () => {
  test('reads a debit note as owed and a credit note as paid off', async ({ page }) => {
    await setup(page);
    await page.goto(`/dashboard/distribution/distributors/${DIST}`);

    const dn = row(page, 'DN-3');
    await expect(dn).toContainText('Debit note');
    await expect(dn).toContainText('₹20,000.00');
    await expect(dn).toContainText('₹1,20,000.00');

    const cn = row(page, 'CN-7');
    await expect(cn).toContainText('Credit note');
    await expect(cn).toContainText('₹15,000.00');
    await expect(cn).toContainText('₹1,05,000.00');
  });

  test('shows a journal with the narration that says what it was for', async ({ page }) => {
    await setup(page);
    await page.goto(`/dashboard/distribution/distributors/${DIST}`);
    const jv = row(page, 'JV-12');
    await expect(jv).toContainText('Journal');
    await expect(jv).toContainText('Rate difference settled');
  });

  test('puts the Tally voucher number on the row', async ({ page }) => {
    await setup(page);
    await page.goto(`/dashboard/distribution/distributors/${DIST}`);
    const line = row(page, 'S/1042');
    await expect(line).toBeVisible();
    // 4th cell: Date, Type, Reference, Voucher.
    await expect(line.locator('td').nth(3)).toHaveText('S/1042');
    await expect(row(page, 'ORD-88')).toHaveCount(0);
  });

  test('leaves orders out until they are asked for, then sends include_orders', async ({ page }) => {
    const seen = await setup(page);
    await page.goto(`/dashboard/distribution/distributors/${DIST}`);
    await expect(row(page, 'S/1042')).toBeVisible();

    expect(jsonReqs(seen)[0].query.get('include_orders')).toBeNull();
    await expect(row(page, 'ORD-88')).toHaveCount(0);

    await page.getByLabel('Include orders').check();
    await expect.poll(() => jsonReqs(seen).length).toBe(2);
    expect(jsonReqs(seen)[1].query.get('include_orders')).toBe('true');
    await expect(row(page, 'ORD-88')).toBeVisible();
  });

  test('an order carries its value but no debit, credit or change of balance', async ({ page }) => {
    await setup(page);
    await page.goto(`/dashboard/distribution/distributors/${DIST}`);
    await page.getByLabel('Include orders').check();

    const ord = row(page, 'ORD-88');
    await expect(ord).toContainText('Order');
    await expect(ord).toContainText('order value ₹42,500.00');
    // Debit and Credit are the 5th and 6th cells; both must be empty.
    await expect(ord.locator('td').nth(5)).toHaveText('');
    await expect(ord.locator('td').nth(6)).toHaveText('');
    // The balance is unchanged from the journal row above it.
    await expect(ord.locator('td').nth(7)).toHaveText('₹1,00,000.00');
  });

  test('the closing total is the same with orders shown as without', async ({ page }) => {
    await setup(page);
    await page.goto(`/dashboard/distribution/distributors/${DIST}`);
    await expect(page.getByText('₹1,00,000.00 Dr')).toBeVisible();
    await page.getByLabel('Include orders').check();
    await expect(row(page, 'ORD-88')).toBeVisible();
    await expect(page.getByText('₹1,00,000.00 Dr')).toBeVisible();
  });
});
