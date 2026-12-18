import { test, expect, type Page } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';

/**
 * Distribution → order detail: the order slip's own columns.
 *
 * The client's order slip (Solar Seeds no. 2894) is written in kilograms —
 * VARIETY / PKG / QTY. / RATE per Kg — while the pouch is sold in grams. The
 * API derives `pack_label`, `qty_kg` and `rate_per_kg` per line from the name
 * the line snapshotted; this page must RENDER them and must not invent any of
 * them when the API sends null.
 */

const ORDER_ID = 'ord-2894';

/** Lines taken from the client's slip, with the figures the API derives for them. */
const ITEMS = [
  {
    id: 'li-1', sku_id: 'sku-1', sku_name: 'Ash Gourd - Pooja 10g', qty: 100, uom: 'PKTS',
    unit_price: 49, taxable_value: 4900, gst_rate: 0, total: 4900, is_free_good: false,
    pack_label: '10 g', pack_grams: 10, pack_ml: null, qty_kg: 1, rate_per_kg: 4900,
  },
  {
    // "Bhendi Salar 600 | 500 gm | 20 kg | F.G.O Scheme" — a free line carries
    // no rate, so the rate cell must read as blank, never as ₹0.00.
    id: 'li-2', sku_id: 'sku-2', sku_name: 'Bhendi Salar 600 - 500g', qty: 40, uom: 'PKTS',
    unit_price: 0, taxable_value: 0, gst_rate: 0, total: 0, is_free_good: true,
    pack_label: '500 g', pack_grams: 500, pack_ml: null, qty_kg: 20, rate_per_kg: null,
  },
  {
    // Sold by seed count: the name states no pack, so every derived cell is null.
    id: 'li-3', sku_id: 'sku-3', sku_name: 'Rica (Cherry) 1000 Seeds', qty: 5, uom: 'PKTS',
    unit_price: 240, taxable_value: 1200, gst_rate: 0, total: 1200, is_free_good: false,
    pack_label: null, pack_grams: null, pack_ml: null, qty_kg: null, rate_per_kg: null,
  },
];

const ORDER = {
  id: ORDER_ID, order_no: 'ORD-2894', status: 'placed', placed_at: '2026-12-16T10:00:00+05:30',
  grand_total: 6100, taxable_value: 6100, subtotal: 6100, discount_total: 0,
  cgst: 0, sgst: 0, igst: 0, cess: 0, round_off: 0,
  outlet_id: null, distributor_id: null, salesman_id: null,
  order_items: ITEMS, distributor: null, order_copy_url: null,
};

async function openOrder(page: Page, order: Record<string, unknown> = ORDER) {
  await seedSession(page, SEED_USER);
  await mockApi(page, {
    me: { success: true, data: SEED_USER },
    onRequest: async (route, url, method) => {
      if (method !== 'GET') return false;
      const u = new URL(url);
      if (u.pathname === `/api/v1/distribution/orders/${ORDER_ID}`) {
        await route.fulfill({ json: { success: true, data: order } });
        return true;
      }
      return false;
    },
  });
  await page.goto(`/dashboard/distribution/orders/${ORDER_ID}`);
  await expect(page.getByText('ORD-2894').first()).toBeVisible();
}

const line = (page: Page, text: string) => page.locator('tbody tr').filter({ hasText: text });

test('the line table carries the slip\'s PKG and rate-per-kg columns', async ({ page }) => {
  await openOrder(page);
  // Asserted on the header row's text, not getByRole('columnheader'): the `Th`
  // atom's styling makes Chromium expose each cell as a plain `cell`.
  await expect(page.locator('thead tr')).toContainText('PKG');
  await expect(page.locator('thead tr')).toContainText('Rate / kg');
});

test('a priced line shows its pack, its kilograms and its rate per kilogram', async ({ page }) => {
  await openOrder(page);
  const r = line(page, 'Ash Gourd');
  await expect(r).toContainText('10 g');
  await expect(r).toContainText('100 PKTS');
  await expect(r).toContainText('1 kg');
  // ₹4,900 per kilogram — 100 pouches of 10 g for ₹4,900.
  await expect(r).toContainText('4,900');
});

test('a free good shows its weight but no rate per kilogram', async ({ page }) => {
  await openOrder(page);
  const r = line(page, 'Bhendi Salar');
  await expect(r).toContainText('500 g');
  await expect(r).toContainText('20 kg');
  await expect(r).toContainText('FREE');
  // The rate cell itself reads as a dash, never as a rupee figure: the goods
  // were given, not worthless.
  await expect(r.locator('td').nth(3)).toHaveText('—');
});

test('a line whose name states no pack invents nothing', async ({ page }) => {
  await openOrder(page);
  const r = line(page, 'Rica (Cherry)');
  // PKG and Rate / kg both fall back to a dash …
  await expect(r.locator('td').nth(1)).toHaveText('—');
  // … and no kilogram figure is shown under the quantity.
  await expect(r.locator('td').nth(2)).not.toContainText('kg');
});

test('an order from an older API, with no slip keys at all, still renders', async ({ page }) => {
  // Deploy order is backend-then-frontend, so the page must survive lines that
  // carry none of the derived keys rather than blanking the whole table.
  const bare = ITEMS.map(({ pack_label, pack_grams, pack_ml, qty_kg, rate_per_kg, ...rest }) => rest);
  await openOrder(page, { ...ORDER, order_items: bare });
  await expect(line(page, 'Ash Gourd')).toContainText('100 PKTS');
  await expect(line(page, 'Ash Gourd').locator('td').nth(1)).toHaveText('—');
});
