import { test, expect, type Page, type Route } from '@playwright/test';
import { mockApi, seedSession } from './utils';
import { MASTER_USER } from './hrms-utils';

/**
 * HRMS live mode, phase 16: the Contract labour slice on the server.
 *
 * The server here is a stateful stand-in, and one thing it does deliberately: its ASSESSMENT disagrees with what the
 * browser's own engine would work out from the same rows. That is the point of the spec. A decision records what the
 * checks advised, and the server computes that figure because the "say why you are clearing it" rule is measured
 * against it — so the page has to show the server's answer, not its own, or a person would be told one thing and the
 * record would say another.
 *
 * What it pins:
 *   - the page reads contractors, proofs, invoices and decisions from the server (a sentinel name in no sample seed);
 *   - with every proof in and every local check passing, the browser's own engine would say "clear" — and because the
 *     SERVER says hold, Clear to pay asks for a reason instead of clearing silently;
 *   - the decision body carries NO advisory, and the advisory on the record is the server's;
 *   - a proof posts the API's body and the server's answer is what appears;
 *   - it says so plainly when there are no contractors, and degrades on 503 and 500.
 *
 * Nothing here talks to a real backend or database; all data is fake.
 */

test.describe.configure({ timeout: 240_000 });
test.beforeEach(({ page }) => { page.setDefaultNavigationTimeout(60_000); });

const SOURCE_KEY = 'kinematic_hrms_source';
const PAGE = '/dashboard/hrms/contract-labour';

const ENT = '11111111-1111-4111-8111-111111111111';
const LOC = '22222222-2222-4222-8222-222222222222';
const DEP = '33333333-3333-4333-8333-333333333333';
const DES = '44444444-4444-4444-8444-444444444444';
const ASHA = '55555555-5555-4555-8555-555555555555';
const CON = 'c1000000-0000-4000-8000-000000000001';
const WORKER = 'c2000000-0000-4000-8000-000000000001';
const INVOICE = 'c3000000-0000-4000-8000-000000000001';

const TODAY = '2026-11-18';
const MONTH = '2026-10';
/** Lives only on the fake server, so seeing it proves the page is not showing sample data. */
const SENTINEL = 'LiveOnly Contractor SENTINEL-551100';
/** The server's advice detail. The browser's own engine would never produce this sentence. */
const SERVER_DETAIL = 'Held on the server: the ESI challan has not been matched to the establishment code.';
const PROOF_KINDS = ['wage_payment', 'pf_challan', 'esi_challan', 'wage_register', 'attendance_register', 'licence_copy'];

type Row = Record<string, unknown>;
interface Call { method: string; path: string; search: string; body: Row | undefined }

const employee = (id: string, first: string, last: string): Row => ({
  id, code: `EMP-${first.toUpperCase()}`, first_name: first, last_name: last, email: `${first.toLowerCase()}@example.com`,
  mobile: '9876500000', gender: 'female', entity_id: ENT, location_id: LOC, department_id: DEP, designation_id: DES,
  employment_type: 'permanent', status: 'active', join_date: '2024-04-01', structure_id: null, annual_ctc: 600000,
  reporting_to_id: null,
});

/** A licence that covers the month and is valid today, in Delhi, with both codes on file. */
const contractor = (): Row => ({
  id: CON, name: SENTINEL, licence_no: 'CLRA/DL/2026/0042', licence_from: '2026-04-01', licence_to: '2027-03-31',
  site: 'Delhi HQ gate 2', location_id: LOC, state: 'Delhi', pf_code: 'DL/12345', esi_code: '11000123450000001',
  monthly_invoice: 450000, contact: '9876500099',
});

/** 26 days at the Delhi unskilled minimum, so the browser's own minimum-wage check passes. */
const worker = (): Row => ({
  id: WORKER, contractor_id: CON, name: 'Ramesh Kumar', skill: 'unskilled',
  days: { [MONTH]: 26 }, wage_paid: { [MONTH]: 18500 },
});

/** One person on attendance and one billed, so the headcount check passes too. */
const invoice = (headcount = 1): Row => ({
  id: INVOICE, contractor_id: CON, month: MONTH, amount: 450000, headcount, reference: 'INV-108',
});

const proof = (kind: string): Row => ({
  id: `c4000000-0000-4000-8000-0000000000${(PROOF_KINDS.indexOf(kind) + 10).toString()}`,
  contractor_id: CON, month: MONTH, kind, status: 'received', file_name: `${kind}-oct.pdf`,
  uploaded_on: TODAY, verified_by: 'Master Admin', verified_on: TODAY, reject_reason: null,
});

class FakeContract {
  calls: Call[] = [];
  mode: 'ok' | 'not_ready' | 'error' = 'ok';
  empty = false;
  /** What the SERVER's checks advise. Deliberately not what the browser would work out from the same rows. */
  advice: 'hold' | 'review' | 'clear' = 'hold';

  contractors: Row[] = [contractor()];
  workers: Row[] = [worker()];
  invoices: Row[] = [invoice()];
  proofs: Row[] = PROOF_KINDS.map(proof);
  decisions: Row[] = [];

  bootstrap(): Row {
    if (this.empty) {
      return { contractors: [], workers: [], assignments: [], invoices: [], proofs: [], decisions: [], log: [], today: TODAY, server_time: `${TODAY}T06:00:00Z` };
    }
    return {
      contractors: this.contractors, workers: this.workers, assignments: [], invoices: this.invoices,
      proofs: this.proofs, decisions: this.decisions,
      log: [{ id: 'l1', at: `${TODAY}T06:00:00Z`, by: 'Master Admin', action: 'Proof received', detail: `pf_challan, ${MONTH}` }],
      today: TODAY, server_time: `${TODAY}T06:00:00Z`,
    };
  }

  assessment(): Row {
    return {
      contractor_id: CON, month: MONTH, workers: [], attendance: 1, proofs_held: this.proofs.filter((p) => p.status === 'received').length,
      checks: [], risk: { level: this.advice === 'clear' ? 'low' : 'high', reasons: [], serious: 1, moderate: 0 },
      advice: {
        advice: this.advice,
        headline: this.advice === 'hold' ? 'Hold recommended' : this.advice === 'review' ? 'Review before paying' : 'Looks clear to pay',
        detail: this.advice === 'clear' ? 'All proofs are held and every check passes.' : SERVER_DETAIL,
        missing: [],
      },
    };
  }

  decide(body: Row): Row {
    const row: Row = {
      id: 'c5000000-0000-4000-8000-000000000001', contractor_id: body.contractor_id, month: body.month,
      decision: body.decision, reason: body.reason ?? 'All proofs held and every check passes.',
      contractor_reply: body.contractor_reply ?? null, by: 'Master Admin', on: TODAY,
      // The server's own advisory, never the caller's.
      advisory: this.advice,
    };
    this.decisions = [row];
    return row;
  }

  submitProof(body: Row): Row {
    const kind = String(body.kind);
    const row: Row = {
      id: `c4000000-0000-4000-8000-0000000000${(PROOF_KINDS.indexOf(kind) + 10).toString()}`,
      contractor_id: body.contractor_id, month: body.month, kind, status: 'received',
      file_name: body.file_name, uploaded_on: TODAY, verified_by: null, verified_on: null, reject_reason: null,
    };
    this.proofs = [...this.proofs.filter((p) => !(p.contractor_id === body.contractor_id && p.month === body.month && p.kind === kind)), row];
    return row;
  }
}

async function run(page: Page, fake: FakeContract, path = PAGE): Promise<void> {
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
          entities: [{ id: ENT, name: 'Meridian Retail Pvt Ltd', registrations: [
            { id: 'r1', type: 'clra', number: 'CLRA/DL/REG/1', validFrom: '2026-04-01', validTo: '2027-12-31' },
          ] }],
          locations: [{ id: LOC, entity_id: ENT, name: 'Delhi HQ', state: 'Delhi', city: 'New Delhi', metro: true }],
          departments: [{ id: DEP, name: 'Sales' }],
          designations: [{ id: DES, name: 'Executive' }],
          employees: [employee(ASHA, 'Asha', 'Rao')],
          structures: [], shifts: [], leave_types: [], today: TODAY, server_time: `${TODAY}T06:00:00Z`,
        } } });
        return true;
      }

      if (!p.startsWith('/contract')) return false;
      const rp = p.replace('/contract', '');
      fake.calls.push({ method, path: rp, search: u.search, body });

      if (fake.mode === 'not_ready') {
        await route.fulfill({ status: 503, json: { success: false, error: 'HRMS storage is not set up yet', code: 'HRMS_NOT_READY' } });
        return true;
      }
      if (fake.mode === 'error') {
        await route.fulfill({ status: 500, json: { success: false, error: 'Something went wrong on the server', code: 'DB_ERROR' } });
        return true;
      }

      if (rp === '/bootstrap') { await route.fulfill({ json: { success: true, data: fake.bootstrap() } }); return true; }
      if (rp === '/assessment') { await route.fulfill({ json: { success: true, data: fake.assessment() } }); return true; }
      if (rp === '/decisions') { await route.fulfill({ json: { success: true, data: fake.decide(body ?? {}) } }); return true; }
      if (rp === '/proofs') { await route.fulfill({ json: { success: true, data: fake.submitProof(body ?? {}) } }); return true; }
      await route.fulfill({ json: { success: true, data: {} } });
      return true;
    },
  });

  await page.goto(path);
  await expect(page.getByRole('heading', { name: 'Contract labour' })).toBeVisible({ timeout: 60_000 });
}

const posts = (fake: FakeContract, path: string) => fake.calls.filter((c) => c.method === 'POST' && c.path === path);
const assessments = (fake: FakeContract) => fake.calls.filter((c) => c.path === '/assessment');

test.describe('live contract labour', () => {
  test('reads the contractors and proofs from the server', async ({ page }) => {
    const fake = new FakeContract();
    await run(page, fake);

    await expect(page.getByText('Saved on the server.', { exact: false })).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: SENTINEL })).toBeVisible();
    await expect(page.getByText('6 of 6 proofs held')).toBeVisible();
    await expect(page.getByTestId('contract-blank')).toHaveCount(0);
  });

  /**
   * The test this spec exists for. Every proof is received and every check the browser can run passes, so its own
   * engine would say "clear" and Clear to pay would go straight through. The server says hold — so the page must show
   * the server's sentence and ask for a reason.
   */
  test('shows the server\'s advice, not the one the browser would work out', async ({ page }) => {
    const fake = new FakeContract();
    await run(page, fake);

    await expect.poll(() => assessments(fake).length, { timeout: 30_000 }).toBeGreaterThan(0);
    expect(assessments(fake)[0]!.search).toContain(`contractor_id=${CON}`);
    expect(assessments(fake)[0]!.search).toContain(`month=${MONTH}`);

    await expect(page.getByTestId('advice-line')).toContainText('Hold recommended');
    await expect(page.getByTestId('advice-line')).toContainText(SERVER_DETAIL);

    // Clearing therefore asks for a reason instead of going through.
    await page.getByTestId('clear-pay').click();
    await expect(page.getByRole('heading', { name: /Clear .* against advice/ })).toBeVisible();
    expect(posts(fake, '/decisions')).toHaveLength(0);
  });

  test('sends no advisory of its own, and the record carries the server\'s', async ({ page }) => {
    const fake = new FakeContract();
    await run(page, fake);
    await expect(page.getByTestId('advice-line')).toContainText('Hold recommended');

    await page.getByTestId('clear-pay').click();
    await page.getByLabel('Why are you clearing it?').fill('Cleared on the finance head\'s written instruction.');
    await page.getByRole('button', { name: 'Clear to pay' }).last().click();

    await expect.poll(() => posts(fake, '/decisions').length, { timeout: 30_000 }).toBe(1);
    const body = posts(fake, '/decisions')[0]!.body!;
    expect(body).toMatchObject({ contractor_id: CON, month: MONTH, decision: 'cleared' });
    // No advisory in the body: the server computes the one it stores.
    expect(body.advisory).toBeUndefined();

    // And the page shows the override against what the SERVER advised.
    await expect(page.getByTestId('decision-summary')).toContainText('cleared against advice');
  });

  test('clears with no reason when the server does advise it', async ({ page }) => {
    const fake = new FakeContract();
    fake.advice = 'clear';
    await run(page, fake);
    await expect(page.getByTestId('advice-line')).toContainText('Looks clear to pay');

    await page.getByTestId('clear-pay').click();
    await expect.poll(() => posts(fake, '/decisions').length, { timeout: 30_000 }).toBe(1);
    expect(posts(fake, '/decisions')[0]!.body).toMatchObject({ decision: 'cleared' });
    await expect(page.getByTestId('decision-summary')).toBeVisible();
    await expect(page.getByTestId('decision-summary')).not.toContainText('against advice');
  });

  test('holds the invoice with a reason', async ({ page }) => {
    const fake = new FakeContract();
    await run(page, fake);

    await page.getByTestId('hold-invoice').click();
    await page.getByLabel('Why is it on hold?').fill('ESI challan for October not matched yet.');
    await page.getByRole('button', { name: 'Hold invoice' }).last().click();

    await expect.poll(() => posts(fake, '/decisions').length, { timeout: 30_000 }).toBe(1);
    expect(posts(fake, '/decisions')[0]!.body).toMatchObject({
      decision: 'hold', reason: 'ESI challan for October not matched yet.',
    });
  });

  test('a proof posts the API\'s body and the server\'s answer appears', async ({ page }) => {
    const fake = new FakeContract();
    // Start with the PF challan missing so there is a file to add.
    fake.proofs = fake.proofs.filter((p) => p.kind !== 'pf_challan');
    await run(page, fake);

    await page.getByRole('button', { name: 'Add file for PF challan and return' }).click();
    await page.getByRole('button', { name: 'Mark as received' }).click();

    await expect.poll(() => posts(fake, '/proofs').length, { timeout: 30_000 }).toBe(1);
    expect(posts(fake, '/proofs')[0]!.body).toMatchObject({ contractor_id: CON, month: MONTH, kind: 'pf_challan' });
    await expect(page.getByText('6 of 6 proofs held')).toBeVisible();
  });

  test('says so plainly when there are no contractors', async ({ page }) => {
    const fake = new FakeContract();
    fake.empty = true;
    await run(page, fake);

    await expect(page.getByTestId('contract-blank')).toBeVisible();
    await expect(page.getByTestId('contract-blank')).toContainText('starts empty on purpose');
  });

  test('offers a way out when the tables are not set up (503)', async ({ page }) => {
    const fake = new FakeContract();
    fake.mode = 'not_ready';
    await run(page, fake);
    await expect(page.getByTestId('contract-not-ready')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Use sample data' })).toBeVisible();
  });

  test('reports a server error without losing the page', async ({ page }) => {
    const fake = new FakeContract();
    fake.mode = 'error';
    await run(page, fake);
    await expect(page.getByTestId('contract-error')).toBeVisible();
    await expect(page.getByTestId('contract-error-message')).toContainText('Something went wrong on the server');
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  });
});
