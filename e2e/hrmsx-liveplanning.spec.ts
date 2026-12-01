import { test, expect, type Page, type Route } from '@playwright/test';
import { mockApi, seedSession } from './utils';
import { MASTER_USER } from './hrms-utils';

/**
 * HRMS live mode, phase 15: the Workforce planning slice on the server.
 *
 * The server here is a stand-in that KEEPS STATE, because what is worth pinning is the round trip: the browser sends a
 * change, the server answers with the whole plan, and the screen shows the server's answer rather than its own guess.
 *
 * What it pins:
 *   - the page reads the server's plan, average CTC, start month and scenarios (sentinel figures and a sentinel
 *     scenario name that are in no sample seed);
 *   - editing cells POSTs every edited cell in one call, and the saved figure comes back from the server;
 *   - a NEW plan line starts from the figures the SERVER works out — the browser cannot compute them, since it is the
 *     server that counts who is already there, and a line added here shows a figure no local rule would produce;
 *   - a refusal is shown in the server's own words, and nothing is changed;
 *   - it says so plainly when the plan is empty, and degrades on 503 and 500.
 *
 * Nothing here talks to a real backend or database; all data is fake.
 */

test.describe.configure({ timeout: 240_000 });
test.beforeEach(({ page }) => { page.setDefaultNavigationTimeout(60_000); });

const SOURCE_KEY = 'kinematic_hrms_source';
const PAGE = '/dashboard/hrms/workforce-planning';

const ENT = '11111111-1111-4111-8111-111111111111';
const LOC = '22222222-2222-4222-8222-222222222222';
const LOC2 = '27777777-7777-4777-8777-777777777777';
const DEP = '33333333-3333-4333-8333-333333333333';
const DES = '44444444-4444-4444-8444-444444444444';
const ASHA = '55555555-5555-4555-8555-555555555555';
const LINE = 'd0000000-0000-4000-8000-000000000001';
const NEW_LINE = 'd0000000-0000-4000-8000-000000000002';
const SCN = 'e0000000-0000-4000-8000-000000000001';

const TODAY = '2026-11-18';
const FY_END = '2027-03';
const MONTHS = ['2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02', FY_END];

/** Figures that exist only on the fake server, so seeing them proves the page is not showing sample data. */
const SENTINEL_PLAN = 777;
const SENTINEL_SCENARIO = 'LiveOnly Scenario SENTINEL-551100';
/**
 * The starting figure the SERVER gives a brand-new plan line. The browser has one employee in its fake core data, so
 * no local rule could produce this number — if it shows up, the figure came from the server.
 */
const SERVER_STARTING = 42;

type Row = Record<string, unknown>;
interface Call { method: string; path: string; body: Row | undefined }

const employee = (id: string, first: string, last: string): Row => ({
  id, code: `EMP-${first.toUpperCase()}`, first_name: first, last_name: last, email: `${first.toLowerCase()}@example.com`,
  mobile: '9876500000', gender: 'female', entity_id: ENT, location_id: LOC, department_id: DEP, designation_id: DES,
  employment_type: 'permanent', status: 'active', join_date: '2024-04-01', structure_id: null, annual_ctc: 600000,
  reporting_to_id: null,
});

const monthsMap = (value: number, override: Record<string, number> = {}): Row =>
  Object.fromEntries(MONTHS.map((m) => [m, override[m] ?? value]));

/** The three starting scenarios the server seeds, plus one the company wrote. */
const scenarios = (): Row[] => [
  { id: 'f0000000-0000-4000-8000-000000000001', name: 'Base', built_in: true, hires_per_month: 1, attrition_pct: 8, avg_ctc: 710000, note: 'About one hire a month.' },
  { id: 'f0000000-0000-4000-8000-000000000002', name: 'Hire freeze', built_in: true, hires_per_month: 0, attrition_pct: 8, avg_ctc: 710000, note: 'No new hires.' },
  { id: 'f0000000-0000-4000-8000-000000000003', name: 'Aggressive growth', built_in: true, hires_per_month: 2, attrition_pct: 10, avg_ctc: 760000, note: 'Two hires a month.' },
  { id: SCN, name: SENTINEL_SCENARIO, built_in: false, hires_per_month: 3, attrition_pct: 12, avg_ctc: 820000, note: null },
];

class FakePlanning {
  calls: Call[] = [];
  mode: 'ok' | 'not_ready' | 'error' = 'ok';
  empty = false;
  /** When set, the next plan write is refused with this sentence, exactly as the real server would. */
  refuseWith: string | null = null;

  lines: Row[] = [{ id: LINE, department_id: DEP, location_id: LOC, months: monthsMap(SENTINEL_PLAN) }];
  avgCtc: Record<string, number> = { [DEP]: 900000 };
  openStart = '2026-12';
  scenarioRows: Row[] = scenarios();

  plan(): Row {
    return { lines: this.empty ? [] : this.lines, avg_ctc: this.empty ? {} : this.avgCtc };
  }
  bootstrap(): Row {
    return {
      plan: this.plan(),
      open_start_month: this.openStart,
      scenarios: this.empty ? scenarios().slice(0, 3) : this.scenarioRows,
      log: this.empty ? [] : [{ id: 'l1', at: `${TODAY}T06:00:00Z`, by: 'Master Admin', action: 'Plan updated', detail: '1 cell' }],
      today: TODAY,
      server_time: `${TODAY}T06:00:00Z`,
    };
  }

  saveCells(body: Row): Row {
    for (const c of (body.changes as Row[]) ?? []) {
      const line = this.lines.find((l) => l.id === c.line_id);
      if (line) (line.months as Record<string, number>)[String(c.month)] = Number(c.value);
    }
    return this.plan();
  }
  addLine(body: Row): Row {
    // The server works the starting figures out itself, from the people it can see.
    this.lines = [...this.lines, {
      id: NEW_LINE, department_id: body.department_id, location_id: body.location_id, months: monthsMap(SERVER_STARTING),
    }];
    this.empty = false;
    return this.plan();
  }
  setAvgCtc(body: Row): Row {
    this.avgCtc = { ...this.avgCtc, [String(body.department_id)]: Number(body.value) };
    return this.plan();
  }
  saveScenario(body: Row): Row {
    const id = typeof body.id === 'string' ? body.id : 'f0000000-0000-4000-8000-000000000009';
    const row: Row = {
      id, name: body.name, built_in: false, hires_per_month: body.hires_per_month,
      attrition_pct: body.attrition_pct, avg_ctc: body.avg_ctc, note: body.note ?? null,
    };
    const i = this.scenarioRows.findIndex((s) => s.id === id);
    if (i === -1) this.scenarioRows = [...this.scenarioRows, row];
    else this.scenarioRows = this.scenarioRows.map((s, j) => (j === i ? { ...s, ...row, built_in: s.built_in } : s));
    return row;
  }
}

async function run(page: Page, fake: FakePlanning, path = PAGE): Promise<void> {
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
          locations: [
            { id: LOC, entity_id: ENT, name: 'Delhi HQ', state: 'Delhi', city: 'New Delhi', metro: true },
            { id: LOC2, entity_id: ENT, name: 'Mumbai', state: 'Maharashtra', city: 'Mumbai', metro: true },
          ],
          departments: [{ id: DEP, name: 'Sales' }],
          designations: [{ id: DES, name: 'Executive' }],
          employees: [employee(ASHA, 'Asha', 'Rao')],
          structures: [], shifts: [], leave_types: [], today: TODAY, server_time: `${TODAY}T06:00:00Z`,
        } } });
        return true;
      }

      if (!p.startsWith('/planning')) return false;
      const rp = p.replace('/planning', '');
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

      if (fake.refuseWith && rp.startsWith('/plan')) {
        await route.fulfill({ status: 400, json: { success: false, error: fake.refuseWith, code: 'VALIDATION' } });
        return true;
      }

      if (rp === '/plan/cells') { await route.fulfill({ json: { success: true, data: fake.saveCells(body ?? {}) } }); return true; }
      if (rp === '/plan/lines') { await route.fulfill({ json: { success: true, data: fake.addLine(body ?? {}) } }); return true; }
      if (rp === '/plan/avg-ctc') { await route.fulfill({ json: { success: true, data: fake.setAvgCtc(body ?? {}) } }); return true; }
      if (rp === '/plan/open-start') { await route.fulfill({ json: { success: true, data: { open_start_month: body?.month } } }); return true; }
      if (rp === '/scenarios') { await route.fulfill({ json: { success: true, data: fake.saveScenario(body ?? {}) } }); return true; }
      await route.fulfill({ json: { success: true, data: {} } });
      return true;
    },
  });

  await page.goto(path);
  await expect(page.getByRole('heading', { name: 'Workforce planning' })).toBeVisible({ timeout: 60_000 });
}

const posts = (fake: FakePlanning, path: string) => fake.calls.filter((c) => c.method === 'POST' && c.path === path);
const bootstraps = (fake: FakePlanning) => fake.calls.filter((c) => c.path === '/bootstrap');

test.describe('live workforce planning', () => {
  test('reads the plan and the scenarios from the server', async ({ page }) => {
    const fake = new FakePlanning();
    await run(page, fake);

    await expect(page.getByText('Saved on the server.', { exact: false })).toBeVisible();
    expect(bootstraps(fake).length).toBeGreaterThan(0);

    // The planned figure is the server's, and no sample seed holds it.
    await expect(page.getByTestId('plan-table')).toContainText(String(SENTINEL_PLAN));
    await expect(page.getByTestId('planning-blank')).toHaveCount(0);

    await page.getByRole('tab', { name: /Scenarios/ }).click();
    await expect(page.getByRole('heading', { name: SENTINEL_SCENARIO })).toBeVisible();
  });

  test('saves every edited cell in one call and shows what the server answered', async ({ page }) => {
    const fake = new FakePlanning();
    await run(page, fake);
    await page.getByRole('button', { name: 'Edit plan' }).click();
    await expect(page.getByTestId('edit-plan')).toBeVisible();

    await page.getByLabel('Sales · Delhi HQ, Apr 2026').fill('9');
    await page.getByLabel('Sales · Delhi HQ, Mar 2027').fill('12');
    await page.getByRole('button', { name: 'Save plan' }).click();

    await expect.poll(() => posts(fake, '/plan/cells').length, { timeout: 30_000 }).toBe(1);
    const sent = posts(fake, '/plan/cells')[0]!.body as { changes: Row[] };
    expect(sent.changes).toHaveLength(2);
    expect(sent.changes).toEqual(expect.arrayContaining([
      { line_id: LINE, month: '2026-04', value: 9 },
      { line_id: LINE, month: FY_END, value: 12 },
    ]));

    // What is on screen afterwards is the plan the SERVER answered with. Reopening the grid shows both saved figures,
    // and the Plan-vs-actual table for April reads the new planned figure (9 planned against the 1 person there).
    await expect(page.getByTestId('edit-plan')).toHaveCount(0);
    await page.getByLabel('Month', { exact: true }).selectOption('2026-04');
    await expect(page.getByRole('row', { name: /^Sales/ })).toContainText('-8');   // 1 actual minus 9 planned

    await page.getByRole('button', { name: 'Edit plan' }).click();
    await expect(page.getByLabel('Sales · Delhi HQ, Apr 2026')).toHaveValue('9');
    await expect(page.getByLabel('Sales · Delhi HQ, Mar 2027')).toHaveValue('12');
  });

  test('a new plan line starts from the figures the server works out', async ({ page }) => {
    const fake = new FakePlanning();
    await run(page, fake);
    await page.getByRole('button', { name: 'Edit plan' }).click();

    await page.getByLabel('New line department').selectOption(DEP);
    await page.getByLabel('New line location').selectOption(LOC2);
    await page.getByRole('button', { name: 'Add line' }).click();

    await expect.poll(() => posts(fake, '/plan/lines').length, { timeout: 30_000 }).toBe(1);
    expect(posts(fake, '/plan/lines')[0]!.body).toEqual({ department_id: DEP, location_id: LOC2 });

    // The starting figure could not have been computed here — there is one employee in this browser's core data.
    await expect(page.getByLabel('Sales · Mumbai, Mar 2027')).toHaveValue(String(SERVER_STARTING));
  });

  test('shows a refusal in the server\'s own words and changes nothing', async ({ page }) => {
    const fake = new FakePlanning();
    fake.refuseWith = 'The plan already has a line for this department and location.';
    await run(page, fake);
    await page.getByRole('button', { name: 'Edit plan' }).click();

    await page.getByLabel('New line department').selectOption(DEP);
    await page.getByLabel('New line location').selectOption(LOC2);
    await page.getByRole('button', { name: 'Add line' }).click();

    await expect(page.getByText('The plan already has a line for this department and location.')).toBeVisible();
    // The modal stays open with the plan as it was: one line.
    await expect(page.getByTestId('edit-plan')).toBeVisible();
    await expect(page.getByLabel('Sales · Delhi HQ, Mar 2027')).toHaveValue(String(SENTINEL_PLAN));
  });

  test('saves a scenario to the server', async ({ page }) => {
    const fake = new FakePlanning();
    await run(page, fake);
    await page.getByRole('tab', { name: /Scenarios/ }).click();
    await page.getByRole('button', { name: 'Add a scenario' }).click();

    await page.getByLabel('Name').fill('Second half push');
    await page.getByRole('button', { name: 'Save scenario' }).click();

    await expect.poll(() => posts(fake, '/scenarios').length, { timeout: 30_000 }).toBe(1);
    expect(posts(fake, '/scenarios')[0]!.body).toMatchObject({ name: 'Second half push' });
    await expect(page.getByRole('heading', { name: 'Second half push' })).toBeVisible();
  });

  test('says so plainly when the plan is empty', async ({ page }) => {
    const fake = new FakePlanning();
    fake.empty = true;
    await run(page, fake);

    await expect(page.getByTestId('planning-blank')).toBeVisible();
    await expect(page.getByTestId('planning-blank')).toContainText('starts empty on purpose');
    // The three starting scenarios still arrive, so there is a baseline to compare against.
    await page.getByRole('tab', { name: /Scenarios/ }).click();
    await expect(page.getByRole('heading', { name: 'Hire freeze' })).toBeVisible();
  });

  test('offers a way out when the tables are not set up (503)', async ({ page }) => {
    const fake = new FakePlanning();
    fake.mode = 'not_ready';
    await run(page, fake);
    await expect(page.getByTestId('planning-not-ready')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Use sample data' })).toBeVisible();
  });

  test('reports a server error without losing the page', async ({ page }) => {
    const fake = new FakePlanning();
    fake.mode = 'error';
    await run(page, fake);
    await expect(page.getByTestId('planning-error')).toBeVisible();
    await expect(page.getByTestId('planning-error-message')).toContainText('Something went wrong on the server');
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  });
});
