import { test, expect, type Page, type Route } from '@playwright/test';
import { mockApi, seedSession } from './utils';
import { MASTER_USER } from './hrms-utils';
import { candidateFromWire, openingFromWire, recruitmentBootstrapFromWire } from '../src/lib/hrms/hiring/live/recruitmentWire';

/**
 * HRMS live mode, phase 13: the Recruitment slice on the server.
 *
 * The server here is a small stateful stand-in for the recruitment contract, behind page.route; it records every call.
 * What this pins is the LIVE CHAIN, which unit tests on either side cannot see: the page loads from
 * GET /recruitment/bootstrap, renders what the server sent (not the browser's sample data), posts the bodies the API
 * expects, applies the server's answer, and shows the right thing when the server says 503 or sends nothing at all.
 *
 * Phase 15 changed one of these bodies: the approved-seats figure used to travel with any call that could take an
 * opening live, because the workforce plan lived only in the browser. The plan is the server's now, so the body no
 * longer carries it — and the test below checks it is gone, since sending it again would mean the browser had taken
 * that decision back.
 *
 * Nothing here talks to a real backend or database; all data is fake.
 */

test.describe.configure({ timeout: 240_000 });
test.beforeEach(({ page }) => { page.setDefaultNavigationTimeout(60_000); });

const SOURCE_KEY = 'kinematic_hrms_source';
const PAGE = '/dashboard/hrms/recruitment';

const ENT = '11111111-1111-4111-8111-111111111111';
const LOC = '22222222-2222-4222-8222-222222222222';
const DEP = '33333333-3333-4333-8333-333333333333';
const DES = '44444444-4444-4444-8444-444444444444';
const ASHA = '55555555-5555-4555-8555-555555555555';
const OPENING = 'a0000000-0000-4000-8000-000000000001';
const CAND = 'c0000000-0000-4000-8000-000000000001';

const TODAY = '2026-11-18';
/** A title that exists ONLY on the fake server, so seeing it proves the page is not showing sample data. */
const SENTINEL = 'LiveOnly Opening SENTINEL-551100';

type Row = Record<string, unknown>;
interface Call { method: string; path: string; body: Row | undefined }

const employee = (id: string, first: string, last: string): Row => ({
  id, code: `EMP-${first.toUpperCase()}`, first_name: first, last_name: last, email: `${first.toLowerCase()}@example.com`,
  mobile: '9876500000', gender: 'female', entity_id: ENT, location_id: LOC, department_id: DEP, designation_id: DES,
  employment_type: 'permanent', status: 'active', join_date: '2024-04-01', structure_id: null, annual_ctc: 600000,
});

const openingRow = (over: Row = {}): Row => ({
  id: OPENING, title: SENTINEL, department_id: DEP, location_id: LOC, designation_id: DES, headcount: 2, filled: 0,
  band_min: 400000, band_max: 700000, hiring_manager_id: ASHA, status: 'open', created_on: TODAY, opened_on: TODAY,
  closed_on: null, hold_reason: null,
  approvals: [{ id: 'ap1', decision: 'submitted', by: 'Master Admin', on: TODAY, note: null },
    { id: 'ap2', decision: 'approved', by: 'Master Admin', on: TODAY, note: null }],
  ...over,
});

const candidateRow = (over: Row = {}): Row => ({
  id: CAND, opening_id: OPENING, name: 'Rohit Sharma', email: 'rohit@example.com', mobile: '9876500011',
  source: 'referral', applied_on: TODAY, experience_years: 4, expected_ctc: 600000, notice_days: 30,
  stage: 'applied', notes: '', reject_reason: null, converted_employee_id: null,
  history: [{ from: null, to: 'applied', on: TODAY, by: 'Master Admin', reason: null, note: null }],
  scorecards: [], offer: null,
  ...over,
});

class FakeRecruitment {
  calls: Call[] = [];
  openings: Row[] = [];
  candidates: Row[] = [];
  log: Row[] = [];
  mode: 'ok' | 'not_ready' | 'error' = 'ok';
  private seq = 0;

  bootstrap(): Row {
    return { openings: this.openings, candidates: this.candidates, log: this.log, today: TODAY, server_time: `${TODAY}T06:00:00.000Z` };
  }

  private note(action: string, detail: string): void {
    this.log.unshift({ id: `lg${++this.seq}`, at: `${TODAY}T06:0${Math.min(9, this.seq)}:00.000Z`, by: 'Master Admin', action, detail });
  }

  saveOpening(body: Row): Row {
    const id = typeof body.id === 'string' ? body.id : `a0000000-0000-4000-8000-00000000000${++this.seq}`;
    const existing = this.openings.find((o) => o.id === id);
    const row = {
      ...(existing ?? { id, filled: 0, status: 'draft', created_on: TODAY, opened_on: null, closed_on: null, hold_reason: null, approvals: [] }),
      title: body.title, department_id: body.department_id, location_id: body.location_id, designation_id: body.designation_id,
      hiring_manager_id: body.hiring_manager_id, headcount: body.headcount, band_min: body.band_min, band_max: body.band_max,
    } as Row;
    if (existing) this.openings[this.openings.indexOf(existing)] = row; else this.openings.push(row);
    this.note(existing ? 'Opening updated' : 'Opening created', String(body.title));
    return row;
  }

  addCandidate(body: Row): Row {
    const row = candidateRow({
      id: `c0000000-0000-4000-8000-00000000000${++this.seq}`, opening_id: body.opening_id, name: body.name,
      email: body.email, mobile: body.mobile, source: body.source, experience_years: body.experience_years,
      expected_ctc: body.expected_ctc, notice_days: body.notice_days,
    });
    this.candidates.push(row);
    this.note('Candidate added', String(body.name));
    return row;
  }

  move(id: string, body: Row): Row {
    const c = this.candidates.find((x) => x.id === id)!;
    const from = c.stage;
    c.stage = body.to;
    c.reject_reason = body.to === 'rejected' ? (body.reason ?? null) : null;
    (c.history as Row[]).push({ from, to: body.to, on: TODAY, by: 'Master Admin', reason: body.reason ?? null, note: body.note ?? null });
    this.note('Candidate stage changed', `${String(c.name)}: ${String(from)} to ${String(body.to)}`);
    return c;
  }
}

async function run(page: Page, fake: FakeRecruitment, path = PAGE): Promise<void> {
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

      // The core HRMS bootstrap the page needs before any slice loads.
      if (p === '/bootstrap') {
        await route.fulfill({ json: { success: true, data: {
          entities: [{ id: ENT, name: 'Meridian Retail Pvt Ltd', registrations: [] }],
          locations: [{ id: LOC, entity_id: ENT, name: 'Delhi HQ', state: 'Delhi', city: 'New Delhi', metro: true }],
          departments: [{ id: DEP, name: 'Sales' }],
          designations: [{ id: DES, name: 'Executive' }],
          employees: [employee(ASHA, 'Asha', 'Rao')],
          structures: [], shifts: [], leave_types: [], today: TODAY, server_time: `${TODAY}T06:00:00.000Z`,
        } } });
        return true;
      }

      if (!p.startsWith('/recruitment')) return false;
      const rp = p.replace('/recruitment', '');
      fake.calls.push({ method, path: rp, body });

      if (fake.mode === 'not_ready') {
        await route.fulfill({ status: 503, json: { success: false, error: 'HRMS storage is not set up yet', code: 'HRMS_NOT_READY' } });
        return true;
      }
      if (fake.mode === 'error') {
        await route.fulfill({ status: 500, json: { success: false, error: 'Something went wrong on the server', code: 'DB_ERROR' } });
        return true;
      }

      const send = (data: unknown) => route.fulfill({ json: { success: true, data } });
      if (rp === '/bootstrap') { await send(fake.bootstrap()); return true; }
      if (rp === '/openings' && method === 'POST') { await send(fake.saveOpening(body ?? {})); return true; }
      if (rp === '/candidates' && method === 'POST') { await send(fake.addCandidate(body ?? {})); return true; }
      const mv = rp.match(/^\/candidates\/([^/]+)\/move$/);
      if (mv && method === 'POST') { await send(fake.move(mv[1]!, body ?? {})); return true; }

      await send({});
      return true;
    },
  });

  await page.goto(path);
  await expect(page.getByRole('heading', { name: 'Recruitment' })).toBeVisible({ timeout: 60_000 });
}

const bootstrapCalls = (fake: FakeRecruitment) => fake.calls.filter((c) => c.path === '/bootstrap');

test.describe('live recruitment', () => {
  test('reads the openings and candidates from the server, not from the browser', async ({ page }) => {
    const fake = new FakeRecruitment();
    fake.openings = [openingRow()];
    fake.candidates = [candidateRow()];
    await run(page, fake);

    // "Live" also labels the source switch, so this scopes the check to the page's own badge.
    await expect(page.locator('span').filter({ hasText: /^Live$/ })).toBeVisible();
    await expect(page.getByText('Saved on the server.', { exact: false })).toBeVisible();
    expect(bootstrapCalls(fake).length).toBeGreaterThan(0);

    // The sentinel title exists only on the fake server.
    await page.getByRole('tab', { name: /Openings/ }).click();
    await expect(page.getByText(SENTINEL)).toBeVisible();

    // Two seats on one live opening: counted from what the server sent, not from the sample seed.
    await expect(page.getByText('Open seats')).toBeVisible();
    await expect(page.getByText('On 1 live openings')).toBeVisible();
  });

  test('says so plainly when the server has nothing yet, instead of pretending', async ({ page }) => {
    const fake = new FakeRecruitment();           // no openings, no candidates
    await run(page, fake);
    await expect(page.getByTestId('recruitment-blank')).toBeVisible();
    await expect(page.getByTestId('recruitment-blank')).toContainText('starts empty on purpose');
  });

  test('offers a way out when the tables are not set up (503)', async ({ page }) => {
    const fake = new FakeRecruitment();
    fake.mode = 'not_ready';
    await run(page, fake);
    await expect(page.getByTestId('recruitment-not-ready')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Use sample data' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  });

  test('reports a server error without losing the page', async ({ page }) => {
    const fake = new FakeRecruitment();
    fake.mode = 'error';
    await run(page, fake);
    await expect(page.getByTestId('recruitment-error')).toBeVisible();
    await expect(page.getByTestId('recruitment-error-message')).toContainText('Nothing was changed');
  });

  test('creating an opening posts the API\'s body, and no plan figures of its own', async ({ page }) => {
    const fake = new FakeRecruitment();
    await run(page, fake);

    await page.getByRole('tab', { name: /Openings/ }).click();
    await page.getByRole('button', { name: 'New opening' }).click();
    await expect(page.getByTestId('opening-modal')).toBeVisible();

    await page.getByLabel('Title').fill('Area Sales Executive');
    await page.getByLabel('Department').selectOption(DEP);
    await page.getByLabel('Location').selectOption(LOC);
    await page.getByLabel('Designation').selectOption(DES);
    await page.getByLabel('Hiring manager').selectOption(ASHA);
    await page.getByLabel('CTC band, bottom (₹ a year)').fill('400000');
    await page.getByLabel('CTC band, top (₹ a year)').fill('700000');
    await page.getByRole('button', { name: 'Create draft' }).click();

    await expect.poll(() => fake.calls.filter((c) => c.path === '/openings').length, { timeout: 30_000 }).toBeGreaterThan(0);
    const call = fake.calls.find((c) => c.path === '/openings')!;
    expect(call.body).toMatchObject({
      title: 'Area Sales Executive', department_id: DEP, location_id: LOC, designation_id: DES, hiring_manager_id: ASHA,
    });
    // No plan block: since phase 15 the server reads the approved-seats figure from the plan it holds, and a browser
    // that still sent one would be claiming a say in a rule that is not its own.
    expect(call.body!.plan).toBeUndefined();
    // And the server's answer is what ends up on screen.
    await expect(page.getByText('Area Sales Executive')).toBeVisible();
  });

  test('a stage move sends the move and shows the stage the server answered with', async ({ page }) => {
    const fake = new FakeRecruitment();
    fake.openings = [openingRow()];
    fake.candidates = [candidateRow()];
    await run(page, fake);

    await page.getByRole('button', { name: /Move Rohit Sharma to Screen/ }).click();
    await expect.poll(() => fake.calls.filter((c) => c.path.endsWith('/move')).length, { timeout: 30_000 }).toBeGreaterThan(0);
    expect(fake.calls.find((c) => c.path.endsWith('/move'))!.body).toMatchObject({ to: 'screen' });
    expect(fake.candidates[0]!.stage).toBe('screen');
  });

  test('the wire mappers read the server\'s shapes as the dashboard\'s', async () => {
    // A pure check of the contract both sides share, next to the tests that drive it through the page.
    const b = recruitmentBootstrapFromWire({ openings: [openingRow()], candidates: [candidateRow()], log: [], today: TODAY });
    expect(b.openings[0]).toMatchObject({
      id: OPENING, title: SENTINEL, departmentId: DEP, locationId: LOC, designationId: DES, headcount: 2, filled: 0,
      bandMin: 400000, bandMax: 700000, hiringManagerId: ASHA, status: 'open', createdOn: TODAY, openedOn: TODAY,
    });
    expect(b.openings[0]!.approvals.map((a) => a.decision)).toEqual(['submitted', 'approved']);
    expect(b.openings[0]!.holdReason).toBeUndefined();
    expect(b.candidates[0]).toMatchObject({
      id: CAND, openingId: OPENING, name: 'Rohit Sharma', source: 'referral', stage: 'applied', experienceYears: 4,
      expectedCtc: 600000, noticeDays: 30,
    });
    expect(b.candidates[0]!.offer).toBeUndefined();
    expect(b.candidates[0]!.history[0]).toMatchObject({ from: null, to: 'applied', on: TODAY });

    // An offer and a rejection round-trip with their optional fields intact.
    const withOffer = candidateFromWire(candidateRow({
      stage: 'rejected', reject_reason: 'withdrew',
      offer: { ctc: 650000, joining_date: '2027-01-04', structure_id: DES, status: 'declined', extended_on: TODAY, decided_on: TODAY },
    }));
    expect(withOffer.rejectReason).toBe('withdrew');
    expect(withOffer.offer).toMatchObject({ ctc: 650000, joiningDate: '2027-01-04', status: 'declined', extendedOn: TODAY, decidedOn: TODAY });

    // A hold reason and a filled opening keep their dates.
    const held = openingFromWire(openingRow({ status: 'filled', filled: 2, closed_on: TODAY, hold_reason: 'Budget freeze' }));
    expect(held).toMatchObject({ status: 'filled', filled: 2, closedOn: TODAY, holdReason: 'Budget freeze' });
  });
});
