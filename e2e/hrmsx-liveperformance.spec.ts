import { test, expect, type Page, type Route } from '@playwright/test';
import { mockApi, seedSession } from './utils';
import { MASTER_USER } from './hrms-utils';
import { performanceBootstrapFromWire, reviewFromWire, threadFromWire } from '../src/lib/hrms/hiring/live/performanceWire';
import { summaryFor, hiddenNotesFor } from '../src/lib/hrms/hiring/perfEngines';

/**
 * HRMS live mode, phase 14: the Performance slice on the server.
 *
 * The server here is a stand-in that REDACTS like the real one does — it answers per role and leaves out what that role
 * may not read. That is what makes this spec worth having: the protections are in the response, so the only way to show
 * the browser handles them is to drive the real page against a server that behaves that way.
 *
 * What it pins:
 *   - the page reads the server's cycle, goals, reviews and threads (a sentinel title that is in no sample seed);
 *   - a 360 aggregate the browser CANNOT recompute (the per-answer rows carry no ratings) still displays, because the
 *     server's summary is carried through — this is the bug that would otherwise read "0 of 3";
 *   - the hidden-note count likewise comes from the server, since the private notes are not in the response to count;
 *   - switching role RE-READS from the server rather than filtering what is in the browser;
 *   - it says so plainly when the server has nothing, and degrades on 503 and 500.
 *
 * Nothing here talks to a real backend or database; all data is fake.
 */

test.describe.configure({ timeout: 240_000 });
test.beforeEach(({ page }) => { page.setDefaultNavigationTimeout(60_000); });

const SOURCE_KEY = 'kinematic_hrms_source';
const PAGE = '/dashboard/hrms/performance';

const ENT = '11111111-1111-4111-8111-111111111111';
const LOC = '22222222-2222-4222-8222-222222222222';
const DEP = '33333333-3333-4333-8333-333333333333';
const DES = '44444444-4444-4444-8444-444444444444';
const ASHA = '55555555-5555-4555-8555-555555555555';
const DEV = '66666666-6666-4666-8666-666666666666';
const GOAL = 'a0000000-0000-4000-8000-000000000001';
const REVIEW = 'ba000000-0000-4000-8000-000000000001';
const THREAD = 'ca000000-0000-4000-8000-000000000001';

const TODAY = '2026-11-18';
/** Lives only on the fake server, so seeing it proves the page is not showing sample data. */
const SENTINEL = 'LiveOnly Objective SENTINEL-551100';
const MANAGER_WORDS = 'Manager wrote this and the employee must not see it yet';
const COMPETENCIES = ['Delivery', 'Quality of work', 'Collaboration', 'Ownership', 'Learning and growth'];

type Row = Record<string, unknown>;
interface Call { method: string; path: string; search: string; body: Row | undefined }

const employee = (id: string, first: string, last: string): Row => ({
  id, code: `EMP-${first.toUpperCase()}`, first_name: first, last_name: last, email: `${first.toLowerCase()}@example.com`,
  mobile: '9876500000', gender: 'female', entity_id: ENT, location_id: LOC, department_id: DEP, designation_id: DES,
  employment_type: 'permanent', status: 'active', join_date: '2024-04-01', structure_id: null, annual_ctc: 600000,
  reporting_to_id: null,
});

const cycle = (): Row => ({
  id: 'c0000000-0000-4000-8000-000000000001', name: 'FY 2026-27, first half', period_from: '2026-04-01', period_to: '2026-09-30',
  stages: [
    { key: 'goals', label: 'Goal setting', start: '2026-04-01', end: '2026-04-30', blurb: 'Agree the objectives.' },
    { key: 'self', label: 'Self review', start: '2026-10-01', end: '2026-10-10', blurb: 'Write your own first.' },
    { key: 'manager', label: 'Manager review', start: '2026-10-11', end: '2026-10-25', blurb: 'The manager writes theirs.' },
    { key: 'calibration', label: 'Calibration', start: '2026-10-26', end: '2026-11-05', blurb: 'Compare across teams.' },
    { key: 'results', label: 'Results shared', start: '2026-11-06', end: '2026-11-20', blurb: 'Share and begin again.' },
  ],
  reminders: [],
});

const goal = (): Row => ({
  id: GOAL, employee_id: ASHA, title: SENTINEL, weight: 40, start_date: '2026-04-01', due_date: '2026-09-30', note: null,
  key_results: [{ id: 'k0000000-0000-4000-8000-000000000001', title: 'New outlets billed', unit: 'count', start: 0, target: 40, current: 12, weight: 2 }],
  updates: [{ id: 'u0000000-0000-4000-8000-000000000001', kr_id: 'k0000000-0000-4000-8000-000000000001', on: TODAY, value: 12, comment: 'Twelve so far.', by: 'Master Admin' }],
});

const FULL = Object.fromEntries(COMPETENCIES.map((c) => [c, 4]));
const emptyForm = (submittedOn: string | null): Row =>
  ({ ratings: {}, strengths: '', development: '', overall: null, submitted_on: submittedOn, visible: false });
const fullForm = (submittedOn: string | null, strengths: string): Row =>
  ({ ratings: FULL, strengths, development: 'Could delegate more.', overall: 4, submitted_on: submittedOn, visible: true });

/**
 * A review as the server would answer it for `role`: the manager's form is written but NOT submitted, so the employee
 * may not read it. Three 360 answers are in, so the aggregate is visible — and the per-row entries carry no ratings,
 * exactly as the real server sends them.
 */
function review(role: string): Row {
  const canSeeManager = role !== 'employee';
  return {
    id: REVIEW, employee_id: ASHA, manager_id: DEV, role,
    self: emptyForm(null),
    manager: canSeeManager ? fullForm(null, MANAGER_WORDS) : emptyForm(null),
    feedback: [
      { id: 'f0000000-0000-4000-8000-000000000001', reviewer_id: DEV, requested_on: TODAY, status: 'submitted', submitted_on: TODAY },
      { id: 'f0000000-0000-4000-8000-000000000002', reviewer_id: LOC, requested_on: TODAY, status: 'submitted', submitted_on: TODAY },
      { id: 'f0000000-0000-4000-8000-000000000003', reviewer_id: DES, requested_on: TODAY, status: 'submitted', submitted_on: TODAY },
    ],
    feedback_summary: {
      requested: 3, responded: 3, visible: true, remaining: 0,
      averages: COMPETENCIES.map((c) => ({ competency: c, average: 4 })),
      comments: ['Dependable.', 'Solid on planning.'],
    },
    moves: [],
    final_rating: null,
  };
}

/** A thread as the server would answer it: one shared note, and a count of what this role may not read. */
function thread(role: string): Row {
  const mine = role === 'manager'
    ? [{ id: 'n0000000-0000-4000-8000-000000000002', on: TODAY, author_role: 'manager', text: 'Private: thinking about a stretch role.', private: true }]
    : [];
  return {
    id: THREAD, manager_id: DEV, report_id: ASHA, cadence: 'fortnightly', next_on: '2026-12-02',
    notes: [
      { id: 'n0000000-0000-4000-8000-000000000001', on: TODAY, author_role: 'manager', text: 'Shared: agreed the Q3 beat plan.', private: false },
      ...mine,
    ],
    actions: [],
    hidden_notes: role === 'manager' ? 1 : 2,
  };
}

class FakePerformance {
  calls: Call[] = [];
  mode: 'ok' | 'not_ready' | 'error' = 'ok';
  empty = false;

  bootstrap(role: string): Row {
    if (this.empty) {
      return { cycle: cycle(), goals: [], reviews: [], threads: [], role, log: [], today: TODAY, server_time: `${TODAY}T06:00:00Z` };
    }
    return {
      cycle: cycle(), goals: [goal()], reviews: [review(role)], threads: [thread(role)], role,
      log: [{ id: 'l1', at: `${TODAY}T06:00:00Z`, by: 'Master Admin', action: 'Goal created', detail: SENTINEL }],
      today: TODAY, server_time: `${TODAY}T06:00:00Z`,
    };
  }
}

async function run(page: Page, fake: FakePerformance, path = PAGE): Promise<void> {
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
          employees: [employee(ASHA, 'Asha', 'Rao'), employee(DEV, 'Dev', 'Kumar')],
          structures: [], shifts: [], leave_types: [], today: TODAY, server_time: `${TODAY}T06:00:00Z`,
        } } });
        return true;
      }

      if (!p.startsWith('/performance')) return false;
      const rp = p.replace('/performance', '');
      fake.calls.push({ method, path: rp, search: u.search, body });

      if (fake.mode === 'not_ready') {
        await route.fulfill({ status: 503, json: { success: false, error: 'HRMS storage is not set up yet', code: 'HRMS_NOT_READY' } });
        return true;
      }
      if (fake.mode === 'error') {
        await route.fulfill({ status: 500, json: { success: false, error: 'Something went wrong on the server', code: 'DB_ERROR' } });
        return true;
      }

      const role = u.searchParams.get('role') ?? 'hr';
      if (rp === '/bootstrap') { await route.fulfill({ json: { success: true, data: fake.bootstrap(role) } }); return true; }
      await route.fulfill({ json: { success: true, data: {} } });
      return true;
    },
  });

  await page.goto(path);
  await expect(page.getByRole('heading', { name: 'Performance' })).toBeVisible({ timeout: 60_000 });
}

const bootstraps = (fake: FakePerformance) => fake.calls.filter((c) => c.path === '/bootstrap');

test.describe('live performance', () => {
  test('reads the cycle, goals, reviews and threads from the server', async ({ page }) => {
    const fake = new FakePerformance();
    await run(page, fake);

    await expect(page.locator('span').filter({ hasText: /^Live$/ })).toBeVisible();
    await expect(page.getByText('Saved on the server.', { exact: false })).toBeVisible();
    await expect(page.getByTestId('performance-role')).toContainText('HR');
    expect(bootstraps(fake).length).toBeGreaterThan(0);
    // The role travels as a query parameter, because the server redacts per role.
    expect(bootstraps(fake)[0]!.search).toContain('role=hr');

    await page.getByRole('tab', { name: /Goals/ }).click();
    await expect(page.getByText(SENTINEL)).toBeVisible();
  });

  test('shows a 360 aggregate the browser could not have computed', async ({ page }) => {
    const fake = new FakePerformance();
    await run(page, fake);
    await page.getByRole('tab', { name: /Reviews/ }).click();

    // The per-answer rows carry no ratings, so a local computation would say "0 of 3". The server's summary says 3 of 3.
    await expect(page.getByText('3 of 3')).toBeVisible();
  });

  test('switching role re-reads from the server instead of filtering what is here', async ({ page }) => {
    const fake = new FakePerformance();
    await run(page, fake);
    await page.getByRole('tab', { name: /Reviews/ }).click();

    // "Viewing as" lives inside one review, so open it first.
    await page.getByRole('button', { name: 'Open review for Asha Rao' }).click();
    await expect(page.getByTestId('review-modal')).toBeVisible();

    const before = bootstraps(fake).length;
    // The control is a Segmented, whose options are role="tab", not buttons.
    await page.getByRole('tab', { name: 'Employee', exact: true }).click();

    // A second bootstrap, asked as the employee.
    await expect.poll(() => bootstraps(fake).length, { timeout: 30_000 }).toBeGreaterThan(before);
    await expect.poll(() => bootstraps(fake).some((c) => c.search.includes('role=employee')), { timeout: 30_000 }).toBe(true);
    await expect(page.getByTestId('performance-role')).toContainText('an employee');

    // And what the manager wrote is nowhere on the page, because the server did not send it.
    await expect(page.getByText(MANAGER_WORDS)).toHaveCount(0);
    expect(await page.content()).not.toContain(MANAGER_WORDS);
  });

  test('says so plainly when the server has nothing yet', async ({ page }) => {
    const fake = new FakePerformance();
    fake.empty = true;
    await run(page, fake);
    await expect(page.getByTestId('performance-blank')).toBeVisible();
    await expect(page.getByTestId('performance-blank')).toContainText('starts empty on purpose');
    // The cycle still arrives, so the Cycle tab has its dates to set.
    await expect(page.getByRole('tab', { name: /Cycle/ })).toBeVisible();
  });

  test('offers a way out when the tables are not set up (503)', async ({ page }) => {
    const fake = new FakePerformance();
    fake.mode = 'not_ready';
    await run(page, fake);
    await expect(page.getByTestId('performance-not-ready')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Use sample data' })).toBeVisible();
  });

  test('reports a server error without losing the page', async ({ page }) => {
    const fake = new FakePerformance();
    fake.mode = 'error';
    await run(page, fake);
    await expect(page.getByTestId('performance-error')).toBeVisible();
    await expect(page.getByTestId('performance-error-message')).toContainText('Nothing was changed');
  });

  test('the wire and the two live-aware helpers read the server\'s shapes', async () => {
    const b = performanceBootstrapFromWire(new FakePerformance().bootstrap('hr'));
    expect(b.role).toBe('hr');
    expect(b.cycle).toMatchObject({ name: 'FY 2026-27, first half', periodFrom: '2026-04-01' });
    expect(b.cycle!.stages.map((s) => s.key)).toEqual(['goals', 'self', 'manager', 'calibration', 'results']);
    expect(b.goals[0]).toMatchObject({ id: GOAL, employeeId: ASHA, title: SENTINEL, weight: 40 });
    expect(b.goals[0]!.keyResults[0]).toMatchObject({ title: 'New outlets billed', unit: 'count', target: 40, current: 12 });
    expect(b.goals[0]!.updates[0]).toMatchObject({ value: 12, comment: 'Twelve so far.' });

    // summaryFor prefers the server's aggregate; computing locally from these rows would report nothing.
    const asHr = reviewFromWire(review('hr'));
    expect(summaryFor(asHr)).toMatchObject({ requested: 3, responded: 3, visible: true });
    expect(asHr.feedback.every((f) => !('ratings' in f))).toBe(true);
    expect(asHr.manager).toMatchObject({ strengths: MANAGER_WORDS, overall: 4 });

    // Read as the employee, the manager's form arrives empty — and `submittedOn` stays absent while unsubmitted.
    const asEmployee = reviewFromWire(review('employee'));
    expect(asEmployee.manager).toMatchObject({ strengths: '', development: '', ratings: {} });
    expect(asEmployee.manager.overall).toBeUndefined();
    expect(asEmployee.manager.submittedOn).toBeUndefined();

    // hiddenNotesFor prefers the server's count; the private notes are not in the response to count.
    const asManagerThread = threadFromWire(thread('manager'));
    expect(asManagerThread.notes).toHaveLength(2);
    expect(hiddenNotesFor(asManagerThread, 'manager')).toBe(1);
    const asHrThread = threadFromWire(thread('hr'));
    expect(asHrThread.notes).toHaveLength(1);
    expect(hiddenNotesFor(asHrThread, 'hr')).toBe(2);
  });
});
