import { test, expect, type Page } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';

/**
 * Set up & sync → Invoices raised in Tally (client feedback item 8: "Generated invoices from
 * Tally to be shared to respective ME").
 *
 * The wiring is what breaks here, not the arithmetic (that is covered by the backend's
 * tallyInvoicePull tests): the panel has to SEND the window it is showing, show the summary
 * the connector sent back, and ask for the unmatched parties with the filter on — otherwise an
 * admin re-pulls a month they didn't choose, or never learns which bills reached no dealer.
 */

const INTEG = '645cdb48-81dc-42a6-b17a-9be25640e995';
const BASE = `/api/v1/distribution/integrations`;

interface Seen { path: string; method: string; query: URLSearchParams; body: any }

const health = (o: Record<string, unknown> = {}) => ({
  success: true,
  data: {
    ready: true,
    checks: [{ key: 'agent', label: 'Connector', status: 'ok' }, { key: 'company', label: 'Company', status: 'ok' }],
    agent_version: '0.5.4', latest_agent_version: '0.5.4', agent_update_available: false,
    last_seen_at: '2026-12-14T10:00:00Z',
    profile: { companies: ['SOLAR SEEDS - (2024 To 2027)'], current_company: 'SOLAR SEEDS - (2024 To 2027)', party_count: 3316 },
    master_counts: {}, last_master_sync_at: '2026-12-14T09:00:00Z', master_sync_pending: false,
    pending_commands: 0, last_command_result: null, agent_last_error: null, agent_last_error_at: null,
    last_invoice_pull: null, invoice_pull_supported: true,
    ...o,
  },
});

const invoice = (o: Record<string, unknown> = {}) => ({
  id: 'i1', distributor_id: 'd1', salesman_id: 'rep-1', voucher_no: 'S/1042',
  party_name: 'Sharma Traders', voucher_date: '2026-11-14', amount: 11800, is_cancelled: false, ...o,
});

async function setup(page: Page, opts: { health?: unknown; invoices?: unknown[] } = {}) {
  const seen: Seen[] = [];
  await seedSession(page, SEED_USER);
  await mockApi(page, {
    me: { success: true, data: SEED_USER },
    onRequest: async (route, url, method) => {
      const u = new URL(url);
      if (!u.pathname.startsWith(BASE)) return false;
      const body = method === 'POST' ? JSON.parse(route.request().postData() || '{}') : null;
      seen.push({ path: u.pathname, method, query: u.searchParams, body });

      if (u.pathname === BASE && method === 'GET') {
        await route.fulfill({ json: { success: true, data: [{ id: INTEG, provider: 'tally', label: 'Tally — Solar Seeds', status: 'active', config: {}, last_seen_at: '2026-12-14T10:00:00Z', agent_version: '0.5.4' }] } });
        return true;
      }
      if (u.pathname === `${BASE}/${INTEG}/health`) {
        await route.fulfill({ json: opts.health ?? health() });
        return true;
      }
      if (u.pathname === `${BASE}/${INTEG}/invoices`) {
        await route.fulfill({ json: { success: true, data: opts.invoices ?? [] } });
        return true;
      }
      if (u.pathname === `${BASE}/${INTEG}/pull-invoices`) {
        await route.fulfill({ json: { success: true, data: { queued: true, from: body?.from, to: body?.to } } });
        return true;
      }
      return false;
    },
  });
  return seen;
}

const openSetup = async (page: Page) => {
  await page.goto('/dashboard/distribution/integrations');
  await page.getByRole('button', { name: 'Set up & sync' }).click();
  await expect(page.getByText('Invoices raised in Tally')).toBeVisible();
};

test.describe('Pull the invoices raised in Tally', () => {
  test('sends the window shown on the panel, defaulting to the last 30 days', async ({ page }) => {
    const seen = await setup(page);
    await openSetup(page);

    const from = page.getByLabel('Pull invoices from date');
    const to = page.getByLabel('Pull invoices to date');
    const day = (d: Date) => d.toISOString().slice(0, 10);
    await expect(to).toHaveValue(day(new Date()));
    await expect(from).toHaveValue(day(new Date(Date.now() - 30 * 86_400_000)));

    await from.fill('2026-11-01');
    await to.fill('2026-11-30');
    await page.getByRole('button', { name: 'Pull invoices from Tally' }).click();

    await expect.poll(() => seen.filter(r => r.path.endsWith('/pull-invoices')).length).toBe(1);
    expect(seen.find(r => r.path.endsWith('/pull-invoices'))!.body).toEqual({ from: '2026-11-01', to: '2026-11-30' });
  });

  test('shows what the last pull brought back, including the parties that matched no dealer', async ({ page }) => {
    await setup(page, {
      health: health({
        last_invoice_pull: {
          received: 12, stored: 12, matched: 11, unmatched: 1, created: 11,
          unmatched_parties: ['Ghost Agencies'], from: '2026-11-01', to: '2026-11-30',
          company: 'SOLAR SEEDS - (2024 To 2027)', at: '2026-12-14T10:05:00Z',
        },
      }),
    });
    await openSetup(page);
    await expect(page.getByText('12 bills pulled', { exact: false })).toContainText('for 2026-11-01 to 2026-11-30');
    await expect(page.getByText('11 matched to a dealer', { exact: false })).toBeVisible();
    await expect(page.getByText('No dealer for: Ghost Agencies', { exact: false })).toBeVisible();
  });

  test('asks for only the unmatched bills when that is what was clicked', async ({ page }) => {
    const seen = await setup(page, { invoices: [invoice({ distributor_id: null, salesman_id: null, party_name: 'Ghost Agencies' })] });
    await openSetup(page);

    await page.getByRole('button', { name: 'Show pulled invoices' }).click();
    await expect.poll(() => seen.filter(r => r.path.endsWith('/invoices')).length).toBe(1);
    expect(seen.find(r => r.path.endsWith('/invoices'))!.query.get('unmatched')).toBeNull();

    await page.getByRole('button', { name: 'Only the unmatched' }).click();
    await expect.poll(() => seen.filter(r => r.path.endsWith('/invoices')).length).toBe(2);
    expect(seen.filter(r => r.path.endsWith('/invoices'))[1].query.get('unmatched')).toBe('1');

    const row = page.locator('tbody tr').filter({ hasText: 'Ghost Agencies' });
    await expect(row).toContainText('No dealer');
    await expect(row).toContainText('11,800.00');
  });

  test('tells a rep-less dealer apart from a notified one', async ({ page }) => {
    await setup(page, { invoices: [invoice(), invoice({ id: 'i2', salesman_id: null, voucher_no: 'S/1043', party_name: 'Verma Agro' })] });
    await openSetup(page);
    await page.getByRole('button', { name: 'Show pulled invoices' }).click();
    await expect(page.locator('tbody tr').filter({ hasText: 'Sharma Traders' })).toContainText('rep notified');
    await expect(page.locator('tbody tr').filter({ hasText: 'Verma Agro' })).toContainText('no rep set');
  });

  test('offers the update instead of the button when the Tally PC is on an older connector', async ({ page }) => {
    await setup(page, { health: health({ agent_version: '0.5.1', invoice_pull_supported: false, agent_update_available: true }) });
    await openSetup(page);
    await expect(page.getByRole('button', { name: 'Pull invoices from Tally' })).toBeDisabled();
    await expect(page.getByText('Pulling invoices needs v0.5.4 or later', { exact: false })).toBeVisible();
  });
});
