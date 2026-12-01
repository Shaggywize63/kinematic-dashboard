import { test, expect, type Page, type Route } from '@playwright/test';
import { mockApi, seedSession } from './utils';
import { MASTER_USER } from './hrms-utils';

/**
 * HRMS live mode, phase 17: the Wage access slice on the server.
 *
 * The server here is a stateful stand-in, and like the phase-16 spec it deliberately disagrees with what the browser
 * would work out on its own: it sends a standing whose `available` figure no local arithmetic over this fake core
 * data could produce. That is the point. How much a person may draw is what an approval will be measured against, so
 * the screen has to show the server's figure, not its own — otherwise someone is offered a slider that stops at one
 * number and refused at another.
 *
 * What it pins:
 *   - the page reads the policy, the requests and every STANDING from the server;
 *   - the slider's ceiling is the server's available figure, which the browser could not have computed;
 *   - a request posts only { employee_id, amount, note } — no month, no available figure;
 *   - a refusal at approval (the server re-works the arithmetic) is shown in the server's own words and nothing moves;
 *   - an approval reports the advance it created, and the figures are re-read afterwards;
 *   - it says so plainly when there are no requests, and degrades on 503 and 500.
 *
 * Nothing here talks to a real backend or database; all data is fake.
 */

test.describe.configure({ timeout: 240_000 });
test.beforeEach(({ page }) => { page.setDefaultNavigationTimeout(60_000); });

const SOURCE_KEY = 'kinematic_hrms_source';
const PAGE = '/dashboard/hrms/wage-access';

const ENT = '11111111-1111-4111-8111-111111111111';
const LOC = '22222222-2222-4222-8222-222222222222';
const DEP = '33333333-3333-4333-8333-333333333333';
const DES = '44444444-4444-4444-8444-444444444444';
const ASHA = '55555555-5555-4555-8555-555555555555';
const REQ = 'd1000000-0000-4000-8000-000000000001';
const LOAN = 'd2000000-0000-4000-8000-000000000001';

const TODAY = '2026-11-18';
const MONTH = '2026-11';
/**
 * The server's available figure. Asha has no salary structure in this fake core data, so the browser's own arithmetic
 * could only ever say 0 — seeing ₹7,400 on the slider proves the figure came from the server.
 */
const SERVER_AVAILABLE = 7_400;
const SERVER_REFUSAL = 'Nothing is available to draw right now.';

type Row = Record<string, unknown>;
interface Call { method: string; path: string; body: Row | undefined }

const employee = (id: string, first: string, last: string): Row => ({
  id, code: `EMP-${first.toUpperCase()}`, first_name: first, last_name: last, email: `${first.toLowerCase()}@example.com`,
  mobile: '9876500000', gender: 'female', entity_id: ENT, location_id: LOC, department_id: DEP, designation_id: DES,
  employment_type: 'permanent', status: 'active', join_date: '2024-04-01', structure_id: null, annual_ctc: 600000,
  reporting_to_id: null,
});

const POLICY = {
  max_share_pct: 50, monthly_request_limit: 2, fee: 0, min_tenure_months: 3,
  eligible_types: ['permanent', 'fixed_term'], min_amount: 500,
};

const standing = (available: number, drawn = 0): Row => ({
  employee_id: ASHA, month: MONTH, eligible: available > 0, reasons: available > 0 ? [] : [SERVER_REFUSAL],
  net: 48_000, days_elapsed: 18, days_in_month: 30, unpaid_days: 0, paid_days: 18,
  earned: 28_800, recoveries_due: 0, after_recoveries: 28_800, cap: available + drawn,
  drawn, available, requests_used: drawn > 0 ? 1 : 0, request_limit: 2, fee: 0,
});

const request = (over: Row = {}): Row => ({
  id: REQ, employee_id: ASHA, month: MONTH, amount: 2_000, fee: 0, status: 'pending', requested_on: TODAY,
  note: 'School fees', decided_by: null, decided_on: null, reason: null, loan_id: null, recover_in: null, ...over,
});

class FakeWage {
  calls: Call[] = [];
  mode: 'ok' | 'not_ready' | 'error' = 'ok';
  /** When set, the next approval is refused with this sentence, as the server's re-worked arithmetic would. */
  refuseApprovalWith: string | null = null;

  policy: Row = { ...POLICY };
  requests: Row[] = [];
  available = SERVER_AVAILABLE;
  drawn = 0;

  bootstrap(): Row {
    return {
      policy: this.policy,
      requests: this.requests,
      standings: [standing(this.available, this.drawn)],
      summary: {
        pending: this.requests.filter((r) => r.status === 'pending').length,
        approved_this_month: this.requests.filter((r) => r.status === 'approved').reduce((s, r) => s + Number(r.amount ?? 0), 0),
        outstanding: this.drawn, eligible: 1, eligible_total: 1, available_total: this.available,
        requests_this_month: this.requests.length,
      },
      log: [], today: TODAY, server_time: `${TODAY}T06:00:00Z`,
    };
  }

  submit(body: Row): Row {
    const row = request({ amount: Number(body.amount ?? 0), note: body.note ?? null });
    this.requests = [row];
    return row;
  }

  approve(): Row {
    const row = request({
      status: 'approved', decided_by: 'Master Admin', decided_on: TODAY, recover_in: MONTH, loan_id: LOAN,
      amount: Number(this.requests[0]?.amount ?? 2_000),
    });
    this.requests = [row];
    this.drawn = Number(row.amount ?? 0);
    this.available = Math.max(0, this.available - this.drawn);
    return { request: row, loan_id: LOAN };
  }
}

async function run(page: Page, fake: FakeWage, tab = 'employee'): Promise<void> {
  await seedSession(page, MASTER_USER);
  await page.addInitScript(([k, v]) => { window.localStorage.setItem(k as string, v as string); }, [SOURCE_KEY, 'live']);

  await mockApi(page, {
    me: { success: true, data: MASTER_USER },
    onRequest: async (route: Route, url: string, method: string) => {
      const u = new URL(url);
      if (!u.pathname.includes('/hrms/')) return false;
      const p = u.pathname.replace(/^.*\/api\/v1\/hrms/, '');
      let body: Row | undefined;
      try { body = method === 'POST' ? (route.request().postDataJSON() as Row) : undefined; } catch { body = undefined; }

      if (p === '/bootstrap') {
        await route.fulfill({ json: { success: true, data: {
          entities: [{ id: ENT, name: 'Meridian Retail Pvt Ltd', registrations: [] }],
          locations: [{ id: LOC, entity_id: ENT, name: 'Delhi HQ', state: 'Delhi', city: 'New Delhi', metro: true }],
          departments: [{ id: DEP, name: 'Sales' }],
          designations: [{ id: DES, name: 'Executive' }],
          employees: [employee(ASHA, 'Asha', 'Rao')],
          structures: [], shifts: [], leave_types: [], today: TODAY, server_time: `${TODAY}T06:00:00Z`,
        } } });
        return true;
      }

      if (!p.startsWith('/wage')) return false;
      const rp = p.replace('/wage', '');
      fake.calls.push({ method, path: rp, body });

      if (fake.mode === 'not_ready') {
        await route.fulfill({ status: 503, json: { success: false, error: 'HRMS storage is not set up yet', code: 'HRMS_NOT_READY' } });
        return true;
      }
      if (fake.mode === 'error') {
        await route.fulfill({ status: 500, json: { success: false, error: 'Something went wrong on the server', code: 'DB_ERROR' } });
        return true;
      }

      if (rp === '/bootstrap') { await route.fulfill({ json: { success: true, data: fake.bootstrap() } }); return true; }
      if (rp === '/requests' && method === 'POST') { await route.fulfill({ json: { success: true, data: fake.submit(body ?? {}) } }); return true; }
      if (rp.endsWith('/approve')) {
        if (fake.refuseApprovalWith) {
          await route.fulfill({ status: 400, json: { success: false, error: fake.refuseApprovalWith, code: 'VALIDATION' } });
          return true;
        }
        await route.fulfill({ json: { success: true, data: fake.approve() } });
        return true;
      }
      await route.fulfill({ json: { success: true, data: {} } });
      return true;
    },
  });

  await page.goto(`${PAGE}?tab=${tab}`);
  await expect(page.getByRole('heading', { name: 'Wage access' })).toBeVisible({ timeout: 60_000 });
}

const posts = (fake: FakeWage, match: (c: Call) => boolean) => fake.calls.filter((c) => c.method === 'POST' && match(c));
const bootstraps = (fake: FakeWage) => fake.calls.filter((c) => c.path === '/bootstrap');

test.describe('live wage access', () => {
  test('reads the policy, the requests and the standings from the server', async ({ page }) => {
    const fake = new FakeWage();
    await run(page, fake);

    await expect(page.locator('p, div').filter({ hasText: /Saved on the server/ }).first()).toBeVisible();
    await expect(page.getByTestId('wage-server-figures')).toContainText('the server');
    await expect(page.locator('span').filter({ hasText: /^Live$/ })).toBeVisible();
    expect(bootstraps(fake).length).toBeGreaterThan(0);
  });

  /**
   * The test this spec exists for. Asha has no salary structure in the fake core data, so the browser's own
   * arithmetic would say nothing is available at all. The slider shows the SERVER's figure.
   */
  test('the slider ceiling is the server\'s figure, not one the browser worked out', async ({ page }) => {
    const fake = new FakeWage();
    await run(page, fake);

    await expect(page.getByText(`of ₹${SERVER_AVAILABLE.toLocaleString('en-IN')} available`)).toBeVisible();
    await expect(page.getByTestId('draw-amount')).toBeVisible();
  });

  test('a request posts only the person, the amount and the note', async ({ page }) => {
    const fake = new FakeWage();
    await run(page, fake);

    await page.getByTestId('request-submit').click();
    await expect.poll(() => posts(fake, (c) => c.path === '/requests').length, { timeout: 30_000 }).toBe(1);
    const body = posts(fake, (c) => c.path === '/requests')[0]!.body!;
    expect(Object.keys(body).sort()).toEqual(['amount', 'employee_id']);
    expect(body.employee_id).toBe(ASHA);
    expect(Number(body.amount)).toBeGreaterThan(0);
    // No month and no available figure: the server works both out.
    expect(body.month).toBeUndefined();
    expect(body.available).toBeUndefined();
  });

  test('an approval reports the advance it created and the figures are read again', async ({ page }) => {
    const fake = new FakeWage();
    fake.requests = [request()];
    await run(page, fake, 'hr');

    const before = bootstraps(fake).length;
    await page.getByRole('button', { name: /^Approve ₹2,000 for Asha Rao$/ }).click();

    await expect.poll(() => posts(fake, (c) => c.path.endsWith('/approve')).length, { timeout: 30_000 }).toBe(1);
    // The whole bootstrap is read again, because every standing and the summary may have moved.
    await expect.poll(() => bootstraps(fake).length, { timeout: 30_000 }).toBeGreaterThan(before);
    await expect(page.getByText('recovered in Nov 2026', { exact: false })).toBeVisible();
  });

  /** The server re-works the arithmetic at approval. Its refusal is what the screen shows. */
  test('shows the server\'s refusal when an approval no longer fits', async ({ page }) => {
    const fake = new FakeWage();
    fake.requests = [request()];
    fake.refuseApprovalWith = SERVER_REFUSAL;
    await run(page, fake, 'hr');

    await page.getByRole('button', { name: /^Approve ₹2,000 for Asha Rao$/ }).click();
    await expect(page.getByText(SERVER_REFUSAL)).toBeVisible();
    // Still waiting: nothing moved.
    await expect(page.getByTestId(`request-${REQ}`)).toBeVisible();
  });

  test('says so plainly when there are no requests', async ({ page }) => {
    const fake = new FakeWage();
    await run(page, fake, 'hr');
    await expect(page.getByTestId('wage-blank')).toBeVisible();
    await expect(page.getByTestId('wage-blank')).toContainText('starts empty on purpose');
  });

  test('offers a way out when the tables are not set up (503)', async ({ page }) => {
    const fake = new FakeWage();
    fake.mode = 'not_ready';
    await run(page, fake);
    await expect(page.getByTestId('wage-not-ready')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Use sample data' })).toBeVisible();
  });

  test('reports a server error without losing the page', async ({ page }) => {
    const fake = new FakeWage();
    fake.mode = 'error';
    await run(page, fake);
    await expect(page.getByTestId('wage-error')).toBeVisible();
    await expect(page.getByTestId('wage-error-message')).toContainText('Something went wrong on the server');
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  });
});
