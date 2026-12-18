import { test, expect, type Page, type Route } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';

/**
 * Client onboarding — the KINI-led setup.
 *
 * The page is driven against a stateful stand-in for /api/v1/onboarding, and every OTHER request it makes
 * is recorded. That second part is the point: the wizard configures a client by calling the product's
 * ordinary endpoints, so what matters is (a) that the right ones are called with the right bodies, and
 * (b) that for a client without a module, the endpoints for that module are never called at all.
 */

const ADMIN = { ...SEED_USER, id: 'u-asha', role: 'client', client_id: 'cl-1', name: 'Asha Rao', permissions: [] as string[] };

type Mods = { field_force: boolean; lead_management: boolean; supply_chain: boolean; expenses: boolean; forms: boolean; activities: boolean; users: boolean; analytics: boolean };
const ALL: Mods = { field_force: true, lead_management: true, supply_chain: true, expenses: true, forms: true, activities: true, users: true, analytics: true };
const LEADS_ONLY: Mods = { field_force: false, lead_management: true, supply_chain: false, expenses: false, forms: false, activities: false, users: true, analytics: false };
// Field force without the crm module, and without the analytics page either: nothing to arrange on a dashboard.
const FIELD_ONLY: Mods = { field_force: true, lead_management: false, supply_chain: false, expenses: false, forms: true, activities: true, users: true, analytics: false };
// The commonest live shape: field force with the analytics page, and no crm module.
const FIELD_WITH_ANALYTICS: Mods = { ...FIELD_ONLY, analytics: true };

// The server's rule (onboardingModel.stepsFor): each step follows the module its own endpoint is gated on.
// Dashboard tiles: lead-management ones need crm; field-force ones are saved through
// /crm/dashboard-layouts/ffm, which admits crm OR analytics.
const stepsFor = (m: Mods, hrAreas: string[] = []): string[] => {
  const hr = (area: string) => hrAreas.includes(area);
  return ['welcome', m.users && 'team', 'business', m.lead_management && 'leads', m.field_force && m.activities && 'activities',
    m.field_force && m.activities && m.forms && 'forms', m.field_force && 'field', m.supply_chain && 'supply', m.expenses && 'expenses',
    // The five HR steps that have a screen and an apply (HR_STEPS_BUILT); each follows its own area.
    hr('core') && 'hr_org', hr('time') && 'hr_time', hr('payroll') && 'hr_payroll', hr('lifecycle') && 'hr_lifecycle', hr('privacy') && 'hr_privacy',
    (m.lead_management || (m.field_force && m.analytics)) && 'insights', 'build', 'done']
    .filter(Boolean) as string[];
};

const ACTIVITIES = [
  { id: 'visit', label: 'Customer or outlet visits', hint: 'The everyday call', type: 'VISIT', icon: '🏪' },
  { id: 'collection', label: 'Payment collection', hint: 'Cash, cheque or UPI', type: 'OTHER', icon: '💰' },
  { id: 'survey', label: 'Market surveys', hint: 'Competitor prices', type: 'SURVEY', icon: '📋' },
];
const INDUSTRIES = [{ id: 'building', label: 'Building materials' }, { id: 'fmcg', label: 'FMCG / Consumer goods' }, { id: 'other', label: 'Something else' }];

// The HR choice lists, as /api/v1/onboarding serves them (catalogue.hr).
const HR_CATALOGUE = {
  week_offs: [{ id: 'sunday', label: 'Sunday only', days: [0] }, { id: 'alt_sat', label: 'Sunday, and alternate Saturdays', days: [0, 6], alternate: true }],
  leave_types: [
    { code: 'CL', name: 'Casual leave', paid: true, annual: 12, accrual: 'monthly', carry_forward: false, audience: 'all', note: '' },
    { code: 'EL', name: 'Earned leave', paid: true, annual: 15, accrual: 'monthly', carry_forward: true, audience: 'all', note: '' },
  ],
  statutory: [
    { id: 'pf', label: 'Provident Fund (EPF)', hint: 'Compulsory at 20 or more employees.' },
    { id: 'esi', label: "Employees' State Insurance (ESI)", hint: 'Under the wage ceiling.' },
    { id: 'pt', label: 'Professional tax', hint: 'A state tax.' },
    { id: 'lwf', label: 'Labour Welfare Fund', hint: 'A state fund.' },
    { id: 'tds', label: 'Income tax (TDS)', hint: 'Against each declaration.' },
    { id: 'gratuity', label: 'Gratuity provision', hint: 'After five years.' },
  ],
  joining_documents: ['Offer letter (signed)', 'PAN card', 'Aadhaar', 'Bank passbook or cancelled cheque'],
  exit_steps: ['Resignation accepted', 'Handover complete', 'Full and final settlement'],
  pay_cycles: ['monthly', 'fortnightly', 'weekly'],
  cutoffs: ['last_day', '25th', '20th', '15th'],
};
const ALL_HR = ['core', 'time', 'payroll', 'lifecycle', 'privacy'];

interface Call { method: string; path: string; body?: Record<string, unknown> }

async function serve(page: Page, opts: {
  modules?: Mods; hrAreas?: string[]; available?: boolean; canRun?: boolean; status?: string; currentStep?: string | null;
  answers?: Record<string, unknown>; applied?: Record<string, unknown>; fail?: (c: Call) => string | null;
  design?: 'classic' | 'new';
} = {}) {
  const modules = opts.modules ?? ALL;
  const hrAreas = opts.hrAreas ?? [];
  const state = {
    available: opts.available ?? true, status: opts.status ?? 'pending', can_run: opts.canRun ?? true,
    client: { id: 'cl-1', name: 'Vanrakshak' }, user: { name: 'Asha Rao' },
    modules: { ...modules, hr_areas: hrAreas, hr_org: hrAreas.includes('core'), hr_time: hrAreas.includes('time'), hr_payroll: hrAreas.includes('payroll'), hr_lifecycle: hrAreas.includes('lifecycle'), hr_privacy: hrAreas.includes('privacy') },
    steps: stepsFor(modules, hrAreas),
    current_step: opts.currentStep ?? null, answers: { ...(opts.answers ?? {}) } as Record<string, unknown>,
    applied: { ...(opts.applied ?? {}) } as Record<string, unknown>,
    catalogue: { activities: ACTIVITIES, industries: INDUSTRIES, ...(hrAreas.length ? { hr: HR_CATALOGUE } : {}) },
  };
  const calls: Call[] = [];
  let n = 0;
  await seedSession(page, ADMIN, opts.design ? { design: opts.design } : {});
  await mockApi(page, {
    me: { success: true, data: ADMIN },
    onRequest: async (route: Route, url, method) => {
      const u = new URL(url);
      const path = u.pathname;
      let body: Record<string, unknown> | undefined;
      if (method !== 'GET') { try { body = route.request().postDataJSON(); } catch { body = undefined; } }
      const json = (data: unknown, status = 200) => route.fulfill({ status, json: { success: status < 400, data } });

      if (path.startsWith('/api/v1/onboarding')) {
        if (!state.available && method === 'GET') { await json({ ...state }); return true; }
        if (method === 'GET' && path === '/api/v1/onboarding') { await json(state); return true; }
        if (path.endsWith('/answers')) {
          const incoming = (body?.answers ?? {}) as Record<string, unknown>;
          // As the server does: only steps this client is asked are kept.
          for (const k of Object.keys(incoming)) if (state.steps.includes(k)) state.answers[k] = incoming[k];
          state.status = 'in_progress'; state.current_step = (body?.step as string) ?? state.current_step;
          calls.push({ method, path, body });
          await json(state); return true;
        }
        if (path.endsWith('/draft')) {
          calls.push({ method, path, body });
          if (body?.kind === 'hr_setup') {
            await json({ source: 'ai', departments: [{ name: 'Sales' }, { name: 'Despatch' }, { name: 'Accounts' }],
              designations: [{ name: 'Sales Officer', grade: 'E1' }, { name: 'Area Manager', grade: 'M1' }],
              leave_types: HR_CATALOGUE.leave_types.map(({ note, ...l }) => { void note; return l; }),
              shifts: [{ name: 'General shift', start: '09:30', end: '18:30', break_minutes: 30 }],
              salary_components: [{ name: 'Basic', kind: 'earning', of_ctc_pct: 45 }, { name: 'House rent allowance', kind: 'earning', of_ctc_pct: 20 }, { name: 'Provident fund', kind: 'deduction', of_ctc_pct: 12 }] });
            return true;
          }
          if (body?.kind === 'lead_form') {
            await json({ source: 'ai', fields: [
              { label: 'Site stage', field_key: 'site_stage', field_type: 'select', options: ['Foundation', 'Structure', 'Finishing'] },
              { label: 'Tonnage required', field_key: 'tonnage_required', field_type: 'number' },
              { label: 'Architect or contractor', field_key: 'architect_or_contractor', field_type: 'text' },
            ], stages: [{ name: 'New', stage_type: 'open', probability: 23 }, { name: 'Site visit', stage_type: 'open', probability: 45 }, { name: 'Quote sent', stage_type: 'open', probability: 68 }, { name: 'Won', stage_type: 'won', probability: 99 }] });
          } else {
            const picked = ((state.answers.activities as { selected?: string[] } | undefined)?.selected ?? []);
            await json({ source: 'ai', forms: picked.map((a) => ({ activity: a, title: a === 'visit' ? 'Site call' : 'Collection receipt', description: 'What happened, in under a minute.', questions: [
              { label: 'Who did you meet?', qtype: 'short_text', is_required: true }, { label: 'Photo of the site', qtype: 'image', is_required: false }, { label: 'Is a follow-up needed?', qtype: 'yes_no', is_required: true },
            ] })) });
          }
          return true;
        }
        if (path.endsWith('/applied')) { state.applied[String(body?.job)] = { ok: body?.ok === true, ref: body?.ref, detail: body?.detail }; await json({ applied: state.applied }); return true; }
        if (path.endsWith('/complete')) { state.status = 'completed'; calls.push({ method, path }); await json(state); return true; }
        if (path.endsWith('/skip')) { state.status = 'skipped'; calls.push({ method, path }); await json(state); return true; }
        return false;
      }

      // Everything else the wizard touches while configuring: record it, and answer like the real API.
      const configuring = method !== 'GET' && /^\/api\/v1\/(users|crm\/(lead-sources|custom-fields|pipelines|stages|settings|dashboard-layouts)|activities|builder\/forms|org-settings\/(attendance-rules|crm-reminder-thresholds)|expenses\/policies|hrms\/)/.test(path);
      if (configuring) {
        const call: Call = { method, path, body };
        const refusal = opts.fail?.(call) ?? null;
        calls.push(call);
        if (refusal) { await route.fulfill({ status: 400, json: { success: false, error: refusal } }); return true; }
        await json({ id: `id-${++n}` }, method === 'POST' ? 201 : 200); return true;
      }
      if (method === 'GET' && path === '/api/v1/crm/pipelines') { await route.fulfill({ json: [] }); return true; }
      return false;
    },
  });
  return { calls, state };
}

const heading = (page: Page, name: string | RegExp) => page.getByRole('heading', { name });
const go = (page: Page, label = 'Continue') => page.getByRole('button', { name: label, exact: true }).click();
const made = (calls: Call[], method: string, pattern: RegExp) => calls.filter((c) => c.method === method && pattern.test(c.path));

const USER_CSV = [
  'Full Name,Contact No,E-mail,Designation,Location,Reporting Manager',
  'Rohan Kulkarni,+91 98200 11001,rohan@vanrakshak.in,Area Manager,Pune,Asha Rao',
  'Meera Joshi,9820011002,,Team Lead,Pune,Rohan Kulkarni',
  'Imran Shaikh,09820011003,,Sales Executive,Nashik,Meera Joshi',
  'Kavita More,,,Sales Executive,Mumbai,Meera Joshi',
  'Sneha Patil,9820011002,,Sales Executive,Nashik,Meera Joshi',
].join('\n');

test.describe('Client onboarding', () => {
  test('a client with every module is asked everything, and each answer configures the real thing', async ({ page }) => {
    test.setTimeout(180_000);
    const { calls } = await serve(page);
    await page.goto('/dashboard/onboarding');
    await expect(heading(page, /Welcome to Kinematic, Asha/)).toBeVisible({ timeout: 45_000 });
    // KINI is the real artwork, with alt text.
    await expect(page.getByAltText('KINI, the Kinematic robot').first()).toBeVisible();
    // The floating assistant is off here: KINI already hosts this page, and the button covered Continue.
    await expect(page.getByLabel('Open Kini AI')).toHaveCount(0);
    await go(page, "Let's go");

    // ── Team: headers in the client's own words, and the rows that cannot work are held back ──
    await expect(heading(page, 'Who is on your team?')).toBeVisible();
    await page.getByLabel('User list file').setInputFiles({ name: 'team.csv', mimeType: 'text/csv', buffer: Buffer.from(USER_CSV) });
    await expect(page.getByText('Rohan Kulkarni')).toBeVisible();
    await expect(page.getByText('No mobile or email, so they could not sign in')).toBeVisible();   // Kavita
    await expect(page.getByText('Same mobile as someone above')).toBeVisible();                    // Sneha
    await page.getByRole('button', { name: 'Add 3 people' }).click();
    await expect(page.getByRole('button', { name: 'Download sign-in details' })).toBeVisible();
    const users = made(calls, 'POST', /\/api\/v1\/users$/);
    expect(users).toHaveLength(3);
    // "+91 98200 11001" and "09820011003" are both ten digits; "Area Manager" is a manager, "Team Lead" a supervisor.
    expect(users.map((u) => [u.body!.mobile, u.body!.role])).toEqual([['9820011001', 'city_manager'], ['9820011002', 'supervisor'], ['9820011003', 'executive']]);
    for (const u of users) expect(String(u.body!.password).length).toBeGreaterThanOrEqual(10);
    await go(page);

    // ── Business: cannot move on without the two things the rest depends on ──
    await expect(heading(page, 'Tell me about the business.')).toBeVisible();
    await go(page);
    await expect(heading(page, 'Tell me about the business.')).toBeVisible();
    await page.getByLabel('About the business').fill('We sell TMT bars and cement to contractors across Maharashtra.');
    await page.getByRole('button', { name: 'Building materials' }).click();
    await page.getByRole('button', { name: 'Businesses', exact: true }).click();
    await page.getByLabel('What you call field staff').fill('Sales officers');
    await go(page);

    // ── Lead form: drafted, editable ──
    await expect(heading(page, 'Your lead form, drafted.')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Tonnage required')).toBeVisible();
    // Drafted steps open on "Use it as it is": a read-only picture of what will be built.
    await expect(page.getByRole('button', { name: /Use it as it is/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('lead-form-preview')).toBeVisible();
    await page.getByRole('button', { name: /Let me edit it/ }).click();
    await page.getByLabel('Include Architect or contractor').uncheck();
    await page.getByLabel('Add a field').fill('Expected purchase date');
    await page.getByRole('button', { name: 'Add field' }).click();
    await page.getByRole('button', { name: 'WhatsApp' }).click();
    await go(page);

    // ── Activities, in the client's own word for their people ──
    await expect(heading(page, /What does Sales officers actually do in a day\?/)).toBeVisible();
    await expect(page.getByText('What an activity is')).toBeVisible();
    await page.getByRole('button', { name: /Customer or outlet visits/ }).click();
    await page.getByRole('button', { name: /Payment collection/ }).click();
    await go(page);

    // ── Forms: explained before anything is asked ──
    await expect(heading(page, 'The forms your team fills in.')).toBeVisible();
    await expect(page.getByText('What a form is, and how to use it')).toBeVisible();
    await expect(page.getByText(/It replaces the evening phone call/)).toBeVisible();
    await expect(page.getByText(/It becomes your reports/)).toBeVisible();
    await expect(page.getByText('Site call')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: /Let me edit it/ }).click();
    await page.getByLabel('Ask: Photo of the site').first().uncheck();
    await go(page);

    await expect(heading(page, 'How does the working day run?')).toBeVisible();
    await page.getByRole('button', { name: '30 minutes' }).click();
    await go(page);

    await expect(heading(page, 'How do your goods reach the customer?')).toBeVisible();
    await page.getByRole('button', { name: /Dealers direct/ }).click();
    await go(page);

    await expect(heading(page, 'What do you reimburse?')).toBeVisible();
    await page.getByRole('button', { name: 'Fuel' }).click();
    await page.getByRole('button', { name: /Stop it/ }).click();
    await go(page);

    await expect(heading(page, 'What do you want to see every morning?')).toBeVisible();
    await page.getByRole('button', { name: 'Lead Velocity Rate' }).click();
    await page.getByRole('button', { name: 'Beat Adherence', exact: true }).click();
    await expect(page.getByTestId('insight-preview').getByText('Lead Velocity Rate')).toBeVisible();
    await go(page, 'Build my Kinematic');

    // ── Build, then done ──
    await expect(heading(page, 'You are all set.')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('people added')).toBeVisible();

    // The lead form: the unticked field is not created, the added one is; keys are the server's shape.
    const fields = made(calls, 'POST', /\/crm\/custom-fields$/).map((c) => c.body!);
    expect(fields.map((f) => f.field_key)).toEqual(['site_stage', 'tonnage_required', 'expected_purchase_date']);
    expect(fields[0]).toMatchObject({ entity_type: 'lead', field_type: 'select', options: ['Foundation', 'Structure', 'Finishing'] });

    // The pipeline, then its stages hung off the id that came back.
    const pipeline = made(calls, 'POST', /\/crm\/pipelines$/);
    expect(pipeline).toHaveLength(1);
    expect(pipeline[0].body).toMatchObject({ name: 'Vanrakshak sales pipeline', is_default: true });
    const stages = made(calls, 'POST', /\/crm\/stages$/).map((c) => c.body!);
    expect(stages.map((s) => s.name)).toEqual(['New', 'Site visit', 'Quote sent', 'Won']);
    expect(new Set(stages.map((s) => s.pipeline_id)).size).toBe(1);
    expect(stages.at(-1)).toMatchObject({ stage_type: 'won', probability: 99 });
    expect(made(calls, 'POST', /\/crm\/lead-sources$/).map((c) => c.body!.name)).toEqual(['Field visits', 'Referrals', 'WhatsApp']);
    expect(made(calls, 'PATCH', /crm-reminder-thresholds$/)[0].body).toEqual({ stagnant_days: 7 });
    expect(made(calls, 'PATCH', /\/crm\/settings$/)[0].body).toEqual({ business_type: 'b2b' });

    // Activities, with the enum value the table accepts.
    const acts = made(calls, 'POST', /\/api\/v1\/activities$/).map((c) => c.body!);
    expect(acts.map((a) => [a.name, a.type])).toEqual([['Customer or outlet visits', 'VISIT'], ['Payment collection', 'OTHER']]);

    // One form per activity: created, given a page and its questions, and only THEN published.
    const forms = made(calls, 'POST', /\/builder\/forms$/);
    expect(forms.map((f) => f.body!.title)).toEqual(['Site call', 'Collection receipt']);
    expect(forms[0].body!.activity_id).toBeTruthy();
    const firstFormQuestions = calls.filter((c) => /\/builder\/forms\/[^/]+\/questions$/.test(c.path)).slice(0, 2).map((c) => c.body!.label);
    expect(firstFormQuestions).toEqual(['Who did you meet?', 'Is a follow-up needed?']);   // the photo question was unticked
    const publish = made(calls, 'PATCH', /\/builder\/forms\/[^/]+$/);
    expect(publish).toHaveLength(2);
    expect(publish[0].body).toMatchObject({ status: 'published', requires_gps: true });
    const order = calls.map((c) => c.path);
    expect(order.findIndex((p) => /\/questions$/.test(p))).toBeLessThan(order.findIndex((p, i) => calls[i].method === 'PATCH' && /\/builder\/forms\/[^/]+$/.test(p)));

    expect(made(calls, 'PATCH', /attendance-rules$/)[0].body).toMatchObject({ shift_start: '09:30', shift_end: '18:30', grace_minutes: 30, weekly_off: [0], selfie_required: true });

    const policy = made(calls, 'POST', /\/expenses\/policies$/)[0].body as { rules: { enforcement: string; categories: Record<string, { enabled: boolean }>; mileage_rate: number } };
    expect(policy.rules.enforcement).toBe('block');
    expect(policy.rules.categories).toMatchObject({ travel: { enabled: true }, food: { enabled: true }, fuel: { enabled: true }, lodging: { enabled: false }, mileage: { enabled: true } });

    // Dashboard tiles go to the page each one belongs on, by real widget type.
    expect(made(calls, 'POST', /dashboard-layouts\/home\/pin$/)[0].body).toMatchObject({ widget_type: 'lead_velocity' });
    expect(made(calls, 'POST', /dashboard-layouts\/ffm\/pin$/)[0].body).toMatchObject({ widget_type: 'beat_adherence' });
    expect(calls.some((c) => c.path.endsWith('/complete'))).toBe(true);
  });

  test('a lead-management-only client is never asked about, or configured for, anything else', async ({ page }) => {
    test.setTimeout(120_000);
    const { calls } = await serve(page, { modules: LEADS_ONLY });
    await page.goto('/dashboard/onboarding');
    await expect(heading(page, /Welcome to Kinematic/)).toBeVisible({ timeout: 45_000 });
    // The welcome lists only what this plan includes.
    await expect(page.getByText('Lead management', { exact: true })).toBeVisible();
    await expect(page.getByText('Expenses', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Supply chain', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Attendance', { exact: true })).toHaveCount(0);
    await expect(page.getByText('STEP 1 OF 7')).toBeVisible();

    await go(page, "Let's go");
    await go(page);                                   // team: carry on without a list
    await page.getByRole('button', { name: 'Building materials' }).click();
    await page.getByRole('button', { name: 'Businesses', exact: true }).click();
    await go(page);
    await expect(heading(page, 'Your lead form, drafted.')).toBeVisible({ timeout: 20_000 });
    await go(page);
    // Straight to insights: no activities, forms, attendance, supply chain or expenses on the way.
    await expect(heading(page, 'What do you want to see every morning?')).toBeVisible();
    await expect(page.getByText('Field force', { exact: true })).toHaveCount(0);
    await go(page, 'Build my Kinematic');
    await expect(heading(page, 'You are all set.')).toBeVisible({ timeout: 60_000 });

    expect(made(calls, 'POST', /\/crm\/custom-fields$/).length).toBeGreaterThan(0);
    for (const never of [/\/api\/v1\/activities$/, /\/builder\/forms/, /attendance-rules$/, /\/expenses\/policies$/, /dashboard-layouts\/ffm/, /\/hrms\//]) {
      expect(calls.filter((c) => never.test(c.path))).toEqual([]);
    }
  });

  test('a field-force client without CRM or the analytics page is set up for the field, and never sent to a CRM endpoint', async ({ page }) => {
    test.setTimeout(120_000);
    const { calls } = await serve(page, { modules: FIELD_ONLY });
    await page.goto('/dashboard/onboarding');
    await expect(heading(page, /Welcome to Kinematic/)).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText('Lead management', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Your dashboard', { exact: true })).toHaveCount(0);
    await go(page, "Let's go");
    await go(page);                                   // team
    await page.getByRole('button', { name: 'FMCG / Consumer goods' }).click();
    await page.getByRole('button', { name: 'Businesses', exact: true }).click();
    await go(page);
    // No lead form: straight to what the team does.
    await expect(heading(page, /actually do in a day\?/)).toBeVisible();
    await page.getByRole('button', { name: /Market surveys/ }).click();
    await go(page);
    await expect(heading(page, 'The forms your team fills in.')).toBeVisible();
    await expect(page.getByText('What a form is, and how to use it')).toBeVisible();
    await go(page);
    await expect(heading(page, 'How does the working day run?')).toBeVisible();
    // Attendance is the last question: with neither crm nor analytics, the layout that holds the tiles would refuse this client.
    await go(page, 'Build my Kinematic');
    await expect(heading(page, 'You are all set.')).toBeVisible({ timeout: 60_000 });

    expect(made(calls, 'POST', /\/api\/v1\/activities$/).map((c) => [c.body!.name, c.body!.type])).toEqual([['Market surveys', 'SURVEY']]);
    expect(made(calls, 'PATCH', /attendance-rules$/)).toHaveLength(1);
    expect(calls.filter((c) => /\/api\/v1\/crm\//.test(c.path))).toEqual([]);
  });

  test('a field-force client with the analytics page but no CRM picks field-force tiles, and only the ffm layout is touched under /crm', async ({ page }) => {
    test.setTimeout(120_000);
    const { calls } = await serve(page, { modules: FIELD_WITH_ANALYTICS });
    await page.goto('/dashboard/onboarding');
    await expect(heading(page, /Welcome to Kinematic/)).toBeVisible({ timeout: 45_000 });
    // The plan now includes a dashboard, and still no lead management.
    await expect(page.getByText('Your dashboard', { exact: true })).toBeVisible();
    await expect(page.getByText('Lead management', { exact: true })).toHaveCount(0);
    await go(page, "Let's go");
    await go(page);                                   // team
    await page.getByRole('button', { name: 'FMCG / Consumer goods' }).click();
    await page.getByRole('button', { name: 'Businesses', exact: true }).click();
    await go(page);
    await expect(heading(page, /actually do in a day\?/)).toBeVisible();
    await page.getByRole('button', { name: /Market surveys/ }).click();
    await go(page);
    await expect(heading(page, 'The forms your team fills in.')).toBeVisible();
    await go(page);
    await expect(heading(page, 'How does the working day run?')).toBeVisible();
    await go(page);

    // The tiles step: field-force tiles only. No lead-management group, and none of its tiles.
    await expect(heading(page, 'What do you want to see every morning?')).toBeVisible();
    await expect(page.getByText('Field force', { exact: true })).toBeVisible();
    await expect(page.getByText('Lead management', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Lead Velocity Rate' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Beat Adherence', exact: true }).click();
    await page.getByRole('button', { name: 'Top Performers', exact: true }).click();
    await expect(page.getByTestId('insight-preview').getByText('Beat Adherence')).toBeVisible();
    await go(page, 'Build my Kinematic');
    await expect(heading(page, 'You are all set.')).toBeVisible({ timeout: 60_000 });

    // Each pick is pinned to the field-force layout, by its real widget type.
    expect(made(calls, 'POST', /dashboard-layouts\/ffm\/pin$/).map((c) => c.body!.widget_type)).toEqual(['beat_adherence', 'top_performers']);
    // And that layout is the ONLY thing under /crm this client is sent to: every other /crm route needs the crm module.
    expect(calls.filter((c) => /\/api\/v1\/crm\//.test(c.path)).map((c) => c.path)).toEqual(['/api/v1/crm/dashboard-layouts/ffm/pin', '/api/v1/crm/dashboard-layouts/ffm/pin']);
    expect(made(calls, 'POST', /\/api\/v1\/activities$/)).toHaveLength(1);
  });

  // The gate is "crm or analytics", so a field force that holds neither is never offered field tiles,
  // and one with crm alone is offered them exactly as before.
  test('field-force tiles are offered on crm or analytics, never on a field force alone', async ({ page }) => {
    await serve(page, { modules: { ...ALL, analytics: false }, currentStep: 'insights', status: 'in_progress' });
    await page.goto('/dashboard/onboarding');
    await expect(heading(page, 'What do you want to see every morning?')).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText('Lead management', { exact: true })).toBeVisible();
    await expect(page.getByText('Field force', { exact: true })).toBeVisible();
  });

  test('a refused job is reported with the server\'s reason, and a retry does not repeat what worked', async ({ page }) => {
    test.setTimeout(120_000);
    let refuse = true;
    const { calls } = await serve(page, {
      modules: { ...LEADS_ONLY, expenses: true }, currentStep: 'insights', status: 'in_progress',
      answers: {
        business: { industry: 'building', sell_to: 'b2b' },
        leads: { fields: [{ label: 'Site stage', field_key: 'site_stage', field_type: 'text', enabled: true }], stages: [{ name: 'New', stage_type: 'open', probability: 50 }, { name: 'Won', stage_type: 'won', probability: 99 }], sources: ['Referrals'] },
        expenses: { categories: ['travel'], mileage_rate: 9, receipt_over: 500, auto_approve_under: 300, enforcement: 'flag' },
      },
      fail: (c) => (refuse && /\/expenses\/policies$/.test(c.path) ? 'A policy named "Vanrakshak expense policy" already exists' : null),
    });
    await page.goto('/dashboard/onboarding');
    // Resumes where they stopped.
    await expect(heading(page, 'What do you want to see every morning?')).toBeVisible({ timeout: 45_000 });
    await go(page, 'Build my Kinematic');
    await expect(heading(page, 'Nearly there.')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('A policy named "Vanrakshak expense policy" already exists')).toBeVisible();
    // Not marked complete while something is outstanding.
    expect(calls.some((c) => c.path.endsWith('/complete'))).toBe(false);

    const fieldsBefore = made(calls, 'POST', /\/crm\/custom-fields$/).length;
    const pipelinesBefore = made(calls, 'POST', /\/crm\/pipelines$/).length;
    refuse = false;
    await page.getByRole('button', { name: 'Try those again' }).click();
    await expect(heading(page, 'You are all set.')).toBeVisible({ timeout: 60_000 });
    // The lead form and pipeline were already in place: the retry made neither again.
    expect(made(calls, 'POST', /\/crm\/custom-fields$/).length).toBe(fieldsBefore);
    expect(made(calls, 'POST', /\/crm\/pipelines$/).length).toBe(pipelinesBefore);
    expect(made(calls, 'POST', /\/expenses\/policies$/)).toHaveLength(2);
  });

  // ── Editing a draft, and typing the team in ──

  test('an edited lead form is built as edited, and switching back to "as it is" keeps the edits', async ({ page }) => {
    test.setTimeout(120_000);
    const { calls } = await serve(page, {
      modules: LEADS_ONLY, currentStep: 'leads', status: 'in_progress',
      answers: {
        business: { industry: 'building', sell_to: 'b2b' },
        leads: {
          fields: [
            { label: 'Site stage', field_key: 'site_stage', field_type: 'select', options: ['Foundation', 'Structure'], enabled: true },
            { label: 'Tonnage required', field_key: 'tonnage_required', field_type: 'number', enabled: true },
            { label: 'Architect', field_key: 'architect', field_type: 'text', enabled: true },
          ],
          stages: [{ name: 'New', stage_type: 'open', probability: 30 }, { name: 'Quote sent', stage_type: 'open', probability: 60 }, { name: 'Won', stage_type: 'won', probability: 99 }],
          sources: ['Referrals'], stagnant_days: 7,
        },
      },
    });
    await page.goto('/dashboard/onboarding');
    await expect(heading(page, 'Your lead form, drafted.')).toBeVisible({ timeout: 45_000 });
    await page.getByRole('button', { name: /Let me edit it/ }).click();
    const editor = page.getByTestId('lead-form-editor');
    await expect(editor.getByTestId('lead-field-row')).toHaveCount(3);

    // Rename, retype, give a list its options, remove one, add one.
    await page.getByLabel('Field 2 name').fill('Tonnage needed (MT)');
    await page.getByLabel('Field 3 type').selectOption('select');
    await expect(page.getByText(/Add at least two options/)).toBeVisible();
    await page.getByLabel('Field 3 options').fill('In-house, Outside firm, None');
    await expect(page.getByText(/Add at least two options/)).toHaveCount(0);
    await page.getByRole('button', { name: 'Remove Site stage' }).click();
    await expect(editor.getByTestId('lead-field-row')).toHaveCount(2);
    await page.getByLabel('Add a field').fill('Budget');
    await page.getByRole('button', { name: 'Add field' }).click();
    await page.getByLabel('Field 3 type').selectOption('currency');
    // A list left without options is built as plain text rather than failing the whole setup.
    await page.getByLabel('Add a field').fill('Decision maker');
    await page.getByRole('button', { name: 'Add field' }).click();
    await page.getByLabel('Field 4 type').selectOption('multiselect');

    // The pipeline in their own words.
    await page.getByLabel('Stage 2 name').fill('Site visit done');
    await page.getByRole('button', { name: 'Add a stage' }).click();
    await page.getByLabel('Stage 3 name').fill('Negotiation');

    // Back to "as it is": the preview shows the edited form, nothing was thrown away.
    await page.getByRole('button', { name: /Use it as it is/ }).click();
    const preview = page.getByTestId('lead-form-preview');
    await expect(preview.getByText('Tonnage needed (MT)')).toBeVisible();
    await expect(preview.getByText('Budget')).toBeVisible();
    await expect(preview.getByText('Site stage')).toHaveCount(0);
    await expect(page.getByText('Negotiation')).toBeVisible();

    await go(page);
    await expect(heading(page, 'What do you want to see every morning?')).toBeVisible();
    await go(page, 'Build my Kinematic');
    await expect(heading(page, 'You are all set.')).toBeVisible({ timeout: 60_000 });

    const fields = made(calls, 'POST', /\/crm\/custom-fields$/).map((c) => c.body!);
    expect(fields.map((f) => [f.field_key, f.label, f.field_type])).toEqual([
      ['tonnage_needed_mt', 'Tonnage needed (MT)', 'number'],
      ['architect', 'Architect', 'select'],
      ['budget', 'Budget', 'currency'],
      ['decision_maker', 'Decision maker', 'text'],
    ]);
    expect(fields[1].options).toEqual(['In-house', 'Outside firm', 'None']);
    expect(fields[3]).not.toHaveProperty('options');
    expect(made(calls, 'POST', /\/crm\/stages$/).map((c) => c.body!.name)).toEqual(['New', 'Site visit done', 'Negotiation', 'Won']);
  });

  test('an edited form is published with the questions as edited', async ({ page }) => {
    test.setTimeout(120_000);
    const { calls } = await serve(page, {
      modules: FIELD_ONLY, currentStep: 'forms', status: 'in_progress',
      answers: {
        business: { industry: 'fmcg', sell_to: 'b2b' },
        activities: { selected: ['visit'] },
        forms: { require_gps: true, require_photo: false, forms: [{ activity: 'visit', title: 'Site call', description: 'What happened.', enabled: true, questions: [
          { label: 'Who did you meet?', qtype: 'short_text', is_required: true, enabled: true },
          { label: 'Photo of the site', qtype: 'image', is_required: false, enabled: true },
          { label: 'Is a follow-up needed?', qtype: 'yes_no', is_required: true, enabled: true },
        ] }] },
      },
    });
    await page.goto('/dashboard/onboarding');
    await expect(heading(page, 'The forms your team fills in.')).toBeVisible({ timeout: 45_000 });
    // As it is: the questions are listed, and nothing on the card can be changed.
    await expect(page.getByText('Who did you meet?')).toBeVisible();
    await expect(page.getByTestId('form-editor')).toHaveCount(0);
    await expect(page.getByLabel('Question 1')).toHaveCount(0);

    await page.getByRole('button', { name: /Let me edit it/ }).click();
    await expect(page.getByTestId('question-row')).toHaveCount(3);
    await page.getByLabel('Name of form 1').fill('Outlet visit report');
    await page.getByLabel('Question 1', { exact: true }).fill('Who did you meet at the outlet?');
    await page.getByLabel('Question 2 is required').check();
    await page.getByRole('button', { name: 'Remove question 3' }).click();
    await page.getByRole('button', { name: 'Add a question' }).click();
    await page.getByLabel('Question 3', { exact: true }).fill('How was the stock?');
    await page.getByLabel('Question 3 answer type').selectOption('radio');
    await page.getByLabel('Question 3 options').fill('Full, Low, Out of stock');
    // An added question left blank is not asked.
    await page.getByRole('button', { name: 'Add a question' }).click();

    await go(page);
    await expect(heading(page, 'How does the working day run?')).toBeVisible();
    await go(page, 'Build my Kinematic');
    await expect(heading(page, 'You are all set.')).toBeVisible({ timeout: 60_000 });

    expect(made(calls, 'POST', /\/builder\/forms$/)[0].body).toMatchObject({ title: 'Outlet visit report' });
    const questions = calls.filter((c) => /\/builder\/forms\/[^/]+\/questions$/.test(c.path)).map((c) => c.body!);
    expect(questions.map((q) => [q.label, q.qtype, q.is_required])).toEqual([
      ['Who did you meet at the outlet?', 'short_text', true],
      ['Photo of the site', 'image', true],
      ['How was the stock?', 'radio', false],
    ]);
    expect(questions[2].options).toEqual(['Full', 'Low', 'Out of stock']);
  });

  test('people typed into the table get logins, and a row that cannot sign in is held back with the reason', async ({ page }) => {
    test.setTimeout(120_000);
    const { calls } = await serve(page, { modules: LEADS_ONLY, currentStep: 'team', status: 'in_progress' });
    await page.goto('/dashboard/onboarding');
    await expect(heading(page, 'Who is on your team?')).toBeVisible({ timeout: 45_000 });
    await page.getByRole('button', { name: /Type them in/ }).click();
    const table = page.getByTestId('team-table');
    await expect(table.getByRole('row')).toHaveCount(4);          // a header and three rows to start
    // Nothing typed: nothing to create.
    await expect(page.getByRole('button', { name: /^Create/ })).toBeDisabled();

    await page.getByLabel('Person 1 name').fill('Rohan Kulkarni');
    await page.getByLabel('Person 1 email or mobile').fill('Rohan@Vanrakshak.in');
    await page.getByLabel('Person 1 role').selectOption('Manager');
    await page.getByLabel('Person 2 name').fill('Meera Joshi');
    await page.getByLabel('Person 2 email or mobile').fill('+91 98200 11002');
    await page.getByLabel('Person 3 name').fill('Imran Shaikh');
    await page.getByLabel('Person 3 email or mobile').fill('imran-at-vanrakshak');
    await expect(table.getByText('Enter an email or a 10-digit mobile')).toBeVisible();
    await page.getByLabel('Person 3 email or mobile').fill('98200');
    await expect(table.getByText('Mobile is not 10 digits')).toBeVisible();
    await page.getByRole('button', { name: 'Add another person' }).click();
    await page.getByLabel('Person 4 name').fill('Kavita More');            // no way to sign in yet

    // A name with nothing to sign in with says nothing until they try, then says what is missing.
    await expect(table.getByText('Add an email or mobile so they can sign in')).toHaveCount(0);
    await page.getByRole('button', { name: 'Create 2 logins' }).click();
    await expect(page.getByRole('button', { name: 'Download sign-in details' })).toBeVisible();
    await expect(table.getByText('Login created')).toHaveCount(2);

    const users = made(calls, 'POST', /\/api\/v1\/users$/).map((c) => c.body!);
    expect(users).toHaveLength(2);
    // An email is lower-cased and sent as the email; a mobile is ten digits; the role is the product's own.
    expect(users[0]).toMatchObject({ name: 'Rohan Kulkarni', email: 'rohan@vanrakshak.in', role: 'city_manager' });
    expect(users[0].mobile).toBeUndefined();
    expect(users[1]).toMatchObject({ name: 'Meera Joshi', mobile: '9820011002', role: 'executive' });
    expect(users[1].email).toBeUndefined();
    for (const u of users) expect(String(u.password).length).toBeGreaterThanOrEqual(10);

    // Start a fresh table for more people; the upload way is still one click away.
    await page.getByRole('button', { name: 'Add more people' }).click();
    await expect(page.getByLabel('Person 1 name')).toHaveValue('');
    await page.getByRole('button', { name: /Upload a list/ }).click();
    await expect(page.getByText('Drop your user list here')).toBeVisible();
  });

  // In the new design `--card` is translucent glass. Used as the TEXT colour of a selected chip (a solid
  // pill in the text colour) it washed out to pale grey on white. The label must be a solid colour that
  // contrasts with the pill it sits on, in both designs.
  for (const design of ['classic', 'new'] as const) {
    test(`a selected chip and a pipeline stage stay readable in the ${design} design`, async ({ page }) => {
      await serve(page, {
        design, modules: LEADS_ONLY, currentStep: 'leads', status: 'in_progress',
        answers: { business: { industry: 'building', sell_to: 'b2b' }, leads: { fields: [], stages: [{ name: 'New', stage_type: 'open', probability: 50 }, { name: 'Won', stage_type: 'won', probability: 99 }], sources: ['Referrals'] } },
      });
      await page.goto('/dashboard/onboarding');
      await expect(heading(page, 'Your lead form, drafted.')).toBeVisible({ timeout: 45_000 });
      const contrast = (el: Element) => {
        // Read each colour through a canvas, so any CSS colour syntax (rgb, color(), color-mix) resolves to RGBA.
        const rgb = (v: string) => {
          const cv = document.createElement('canvas'); cv.width = cv.height = 1;
          const cx = cv.getContext('2d')!; cx.clearRect(0, 0, 1, 1); cx.fillStyle = v; cx.fillRect(0, 0, 1, 1);
          const d = cx.getImageData(0, 0, 1, 1).data; const a = d[3] / 255;
          return { r: a ? d[0] : 0, g: a ? d[1] : 0, b: a ? d[2] : 0, a: Math.round(a * 100) / 100 };
        };
        const lum = (c: { r: number; g: number; b: number }) => { const f = (x: number) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
        const cs = getComputedStyle(el); const fg = rgb(cs.color), bg = rgb(cs.backgroundColor);
        const [hi, lo] = [lum(fg), lum(bg)].sort((p, q) => q - p);
        return { alpha: fg.a, ratio: (hi + 0.05) / (lo + 0.05) };
      };
      for (const loc of [page.getByRole('button', { name: 'Referrals', exact: true }), page.locator('span.kini-enter').filter({ hasText: /^New$/ }), page.locator('span.kini-enter').filter({ hasText: /^Won$/ })]) {
        const c = await loc.evaluate(contrast);
        expect(c.alpha).toBe(1);
        expect(c.ratio).toBeGreaterThan(3);
      }
    });
  }

  test('an account with no setup waiting is told so, and nothing is asked', async ({ page }) => {
    await serve(page, { available: false });
    await page.goto('/dashboard/onboarding');
    await expect(heading(page, 'Nothing to set up here.')).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole('button', { name: "Let's go" })).toHaveCount(0);
  });

  test('someone who is not the admin can see it is under way but cannot run it', async ({ page }) => {
    await serve(page, { canRun: false, status: 'in_progress' });
    await page.goto('/dashboard/onboarding');
    await expect(heading(page, 'Your workspace is being set up.')).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole('button', { name: 'Continue' })).toHaveCount(0);
  });

  test('a newly opened client is taken to the setup on sign-in, and "Not now" does not trap them', async ({ page }) => {
    const { calls } = await serve(page);
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/dashboard\/onboarding/, { timeout: 45_000 });
    await expect(heading(page, /Welcome to Kinematic/)).toBeVisible({ timeout: 45_000 });
    await page.getByRole('button', { name: 'Not now' }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    expect(calls.some((c) => c.path.endsWith('/skip'))).toBe(true);
    // Skipped, so no banner and no second redirect.
    await page.waitForTimeout(1500);
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole('button', { name: /Start setup|Resume setup/ })).toHaveCount(0);
  });

  // ── HRMS ───────────────────────────────────────────────────────────────────

  test('an HRMS client is walked through HR, and every answer lands on the real HRMS endpoint', async ({ page }) => {
    test.setTimeout(180_000);
    const { calls } = await serve(page, { modules: LEADS_ONLY, hrAreas: ALL_HR });
    await page.goto('/dashboard/onboarding');
    await expect(heading(page, /Welcome to Kinematic/)).toBeVisible({ timeout: 45_000 });
    // The welcome lists the HR steps this client holds.
    await expect(page.getByText('Your company', { exact: true })).toBeVisible();
    await expect(page.getByText('Time & leave', { exact: true })).toBeVisible();
    await expect(page.getByText('Payroll', { exact: true })).toBeVisible();
    await go(page, "Let's go");
    await go(page);                                   // team: carry on without a list
    await page.getByRole('button', { name: 'Building materials' }).click();
    await page.getByRole('button', { name: 'Businesses', exact: true }).click();
    await go(page);
    await expect(heading(page, 'Your lead form, drafted.')).toBeVisible({ timeout: 20_000 });
    await go(page);

    // ── The company: drafted structure, a site, an employee-number prefix ──
    await expect(heading(page, 'Your company, as HR sees it.')).toBeVisible({ timeout: 20_000 });
    // The registered name is the one HR answer with no default: Continue is held until it is given.
    await page.getByLabel('Registered name').fill('');
    await go(page);
    await expect(heading(page, 'Your company, as HR sees it.')).toBeVisible();
    await page.getByLabel('Registered name').fill('Vanrakshak Agro Private Limited');
    await page.getByLabel('PAN').fill('aabcv1234k');
    await page.getByLabel('Site 1 name').fill('Pune plant');
    await page.getByLabel('Site 1 city').fill('Pune');
    await page.getByLabel('Site 1 state').fill('Maharashtra');
    await expect(page.getByTestId('hr-structure-preview')).toBeVisible();
    await expect(page.getByText('Despatch')).toBeVisible();
    await page.getByRole('button', { name: /Let me edit it/ }).click();
    await page.getByLabel('Include Accounts').uncheck();
    await page.getByLabel('Employee code prefix').fill('VNR-');
    await go(page);

    // ── Time & leave: the drafted shift and leave types came across from the first HR step ──
    await expect(heading(page, 'The working day, and time off.')).toBeVisible();
    await expect(page.getByLabel('Shift 1 name')).toHaveValue('General shift');
    await page.getByRole('button', { name: '30 minutes' }).click();
    await page.getByRole('button', { name: /alternate Saturdays/ }).click();
    await page.getByLabel('Offer Casual leave').uncheck();
    await page.getByRole('button', { name: 'Add a holiday' }).click();
    await page.getByLabel('Holiday 1 date').fill('2027-01-26');
    await page.getByLabel('Holiday 1 name').fill('Republic Day');
    await go(page);

    // ── Payroll: cycle, deductions, the drafted salary heads ──
    await expect(heading(page, 'How you pay people.')).toBeVisible();
    await expect(page.getByLabel('Component 1 name')).toHaveValue('Basic');
    await page.getByRole('button', { name: 'The 25th' }).click();
    await page.getByLabel("Employees' State Insurance (ESI)").check();
    await page.getByRole('button', { name: 'Old regime' }).click();
    await page.getByRole('button', { name: '1.5× the rate' }).click();
    await expect(page.getByText(/Earnings come to 65% of cost to company/)).toBeVisible();
    await go(page);

    // ── Joining & exit ──
    await expect(heading(page, 'Joining, and leaving.')).toBeVisible();
    await page.getByRole('button', { name: 'Aadhaar', exact: true }).click();     // untick — not collected
    await page.getByRole('button', { name: 'Experience letter' }).click();
    await go(page);

    // ── Personal data: what is already true, and the one real choice ──
    await expect(heading(page, 'Personal data, and how long you keep it.')).toBeVisible();
    await expect(page.getByText(/stored encrypted and shown masked/)).toBeVisible();
    await expect(page.getByText(/last four digits of an Aadhaar/)).toBeVisible();
    await go(page);

    // This client has lead management too, so the dashboard step still comes after HR.
    await expect(heading(page, 'What do you want to see every morning?')).toBeVisible();
    await go(page, 'Build my Kinematic');

    await expect(heading(page, 'You are all set.')).toBeVisible({ timeout: 60_000 });

    // The legal entity, then the site hung off the id that came back.
    const entity = made(calls, 'POST', /\/hrms\/entities$/);
    expect(entity).toHaveLength(1);
    expect(entity[0].body).toMatchObject({ name: 'Vanrakshak Agro Private Limited', pan: 'AABCV1234K' });
    const sites = made(calls, 'POST', /\/hrms\/locations$/);
    expect(sites).toHaveLength(1);
    expect(sites[0].body).toMatchObject({ name: 'Pune plant', city: 'Pune', state: 'Maharashtra', metro: false });
    expect(sites[0].body!.entity_id).toBeTruthy();

    // The unticked department is not created; the job titles keep their grades.
    expect(made(calls, 'POST', /\/hrms\/departments$/).map((c) => c.body!.name)).toEqual(['Sales', 'Despatch']);
    expect(made(calls, 'POST', /\/hrms\/designations$/).map((c) => [c.body!.name, c.body!.grade])).toEqual([['Sales Officer', 'E1'], ['Area Manager', 'M1']]);
    expect(made(calls, 'PUT', /\/hrms\/settings\/employee_code_prefix$/)[0].body).toEqual({ value: 'VNR-' });

    // Shifts carry the grace minutes set on this step; the unticked leave type is not created.
    expect(made(calls, 'POST', /\/hrms\/time\/shifts$/)[0].body).toMatchObject({ name: 'General shift', start: '09:30', end: '18:30', break_minutes: 30, grace_minutes: 30 });
    const leaves = made(calls, 'POST', /\/hrms\/time\/leave-types$/).map((c) => c.body!);
    expect(leaves.map((l) => l.code)).toEqual(['EL']);
    // accrual is { mode, days, afterMonths } — all three required by leaveTypeCreate, and `days` is what ONE
    // period grants, so a monthly mode carries a twelfth of the yearly entitlement. The server's own schemas
    // are asserted against these bodies in Kinematic/tests/hrmsOnboardingPayloads.test.ts.
    expect(leaves[0]).toMatchObject({ name: 'Earned leave', paid: true, audience: 'all', accrual: { mode: 'monthly', days: 1.25, afterMonths: 0 }, carry_forward: { allowed: true, maxDays: 15 } });
    const holidays = made(calls, 'POST', /\/hrms\/time\/holiday-lists$/)[0].body as { year: number; holidays: Array<{ date: string; name: string }> };
    expect(holidays.year).toBe(2027);
    expect(holidays.holidays).toEqual([{ date: '2027-01-26', name: 'Republic Day', optional: false }]);

    // The salary structure, with percent-of-CTC components in the order shown.
    const structure = made(calls, 'POST', /\/hrms\/payroll\/structures$/)[0].body as { components: Array<Record<string, unknown>> };
    // A component carries a code and `calc` as an OBJECT { type, value } — the string form the first cut
    // sent was refused by the server outright.
    expect(structure.components.map((c) => [c.code, c.name, c.kind, (c.calc as { value: number }).value]))
      // The code is derived from the name: an initialism at three words or more (House rent allowance ->
      // HRA), the words joined below that (Provident fund -> PROVIDENT_FUND).
      .toEqual([['BASIC', 'Basic', 'earning', 45], ['HRA', 'House rent allowance', 'earning', 20], ['PROVIDENT_FUND', 'Provident fund', 'deduction', 12]]);
    expect(structure.components.every((c) => (c.calc as { type: string }).type === 'pct_ctc')).toBe(true);
    // Basic is the one that counts as wages for the Labour Codes 50% rule, and the one PF is reckoned on.
    expect(structure.components[0]).toMatchObject({ isWage: true, pfApplicable: true, prorate: true, showInPayslip: true });
    expect(structure.components[1]).toMatchObject({ isWage: false, pfApplicable: false });
    // Every field of the rule is required, and appliesTo takes EMPLOYMENT TYPES — 'all' is not one.
    expect(made(calls, 'PUT', /\/hrms\/payroll\/settings\/payroll$/)[0].body).toMatchObject({
      overtime_rule: {
        name: 'Standard overtime', rateMultiplier: 1.5, quarterlyCapHours: 144, requiresConsent: true,
        minMinutes: 30, rateDivisor: 26, womenNightConsent: true,
        appliesTo: ['permanent', 'fixed_term', 'contract', 'daily_wage'],
      },
    });

    // One letter template per letter ticked, by the server's own enum value.
    expect(made(calls, 'POST', /\/hrms\/lifecycle\/letter-templates$/).map((c) => c.body!.type))
      .toEqual(['offer', 'appointment', 'relieving', 'experience']);

    // Retention: anonymise, not delete, so the statutory history survives an inspection.
    expect(made(calls, 'POST', /\/hrms\/privacy\/retention$/)[0].body).toMatchObject({ dataset: 'Employee records', keep_years: 8, action: 'anonymise' });

    // The one policy row, written last, holding everything no single endpoint owns.
    const defaults = made(calls, 'PUT', /\/hrms\/settings\/hr_defaults$/);
    expect(defaults).toHaveLength(1);
    expect(defaults[0].body!.value).toMatchObject({
      payroll: { cycle: 'monthly', cutoff: '25th', pay_day: 7 },
      statutory: { pf: true, esi: true, pt: true, lwf: false, tds: true, gratuity: false },
      tax_regime: 'old',
      employment: { probation_months: 6, notice_days: 30 },
      week_off: { pattern: 'alt_sat', days: [0, 6], alternate: true },
    });
    const checklists = (defaults[0].body!.value as { checklists: { joining: string[]; exit: string[] } }).checklists;
    expect(checklists.joining).not.toContain('Aadhaar');
    expect(checklists.joining).toContain('PAN card');
    expect(checklists.exit.length).toBeGreaterThan(0);
    // The policy is the LAST HR write: an earlier refusal must not leave half a policy behind.
    const hrCalls = calls.filter((c) => c.path.includes('/hrms/'));
    expect(hrCalls.at(-1)!.path).toMatch(/hr_defaults$/);
  });

  test('a client with only part of HRMS is asked only for that part, and nothing else is configured', async ({ page }) => {
    test.setTimeout(120_000);
    const { calls } = await serve(page, { modules: LEADS_ONLY, hrAreas: ['core', 'payroll'] });
    await page.goto('/dashboard/onboarding');
    await expect(heading(page, /Welcome to Kinematic/)).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText('Time & leave', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Joining & exit', { exact: true })).toHaveCount(0);
    await go(page, "Let's go");
    await go(page);
    await page.getByRole('button', { name: 'Building materials' }).click();
    await page.getByRole('button', { name: 'Businesses', exact: true }).click();
    await go(page);
    await expect(heading(page, 'Your lead form, drafted.')).toBeVisible({ timeout: 20_000 });
    await go(page);
    await expect(heading(page, 'Your company, as HR sees it.')).toBeVisible({ timeout: 20_000 });
    await go(page);
    // Straight to payroll: no time, lifecycle or privacy step in between.
    await expect(heading(page, 'How you pay people.')).toBeVisible();
    await go(page);
    await expect(heading(page, 'What do you want to see every morning?')).toBeVisible();
    await go(page, 'Build my Kinematic');
    await expect(heading(page, 'You are all set.')).toBeVisible({ timeout: 60_000 });

    expect(made(calls, 'POST', /\/hrms\/entities$/)).toHaveLength(1);
    expect(made(calls, 'POST', /\/hrms\/payroll\/structures$/)).toHaveLength(1);
    for (const never of [/\/hrms\/time\//, /\/hrms\/lifecycle\//, /\/hrms\/privacy\//]) {
      expect(calls.filter((c) => never.test(c.path))).toEqual([]);
    }
    // The policy still goes out, with only the sections those two steps own.
    const value = made(calls, 'PUT', /\/hrms\/settings\/hr_defaults$/)[0].body!.value as Record<string, unknown>;
    expect(Object.keys(value).sort()).toEqual(['payroll', 'statutory', 'tax_regime']);
  });

  test('a part-finished setup offers to resume from any page, without hijacking it', async ({ page }) => {
    await serve(page, { status: 'in_progress', currentStep: 'business' });
    await page.goto('/dashboard/support');
    await expect(page.getByRole('button', { name: 'Resume setup' })).toBeVisible({ timeout: 45_000 });
    await expect(page).toHaveURL(/\/dashboard\/support/);
    await page.getByRole('button', { name: 'Resume setup' }).click();
    await expect(heading(page, 'Tell me about the business.')).toBeVisible({ timeout: 45_000 });
  });
});

test.describe('Client Management: onboarding', () => {
  const CLIENT = { id: 'cl-onb-1', name: 'Acme Field Co', is_active: true, modules: ['crm_leads'], created_at: '2026-01-01T00:00:00Z', email: 'owner@acme.co' };

  async function openClient(page: Page, initial: Record<string, unknown> | null, startStatus = 200, answers?: Record<string, unknown>) {
    let row = initial;
    const starts: string[] = [];
    const answerGets: string[] = [];
    await seedSession(page, SEED_USER);
    await mockApi(page, {
      onRequest: async (route, url, method) => {
        const path = new URL(url).pathname;
        if (method === 'GET' && path === '/api/v1/clients') { await route.fulfill({ json: { success: true, data: [CLIENT] } }); return true; }
        if (method === 'GET' && path === '/api/v1/onboarding/clients') { await route.fulfill({ json: { success: true, data: { clients: row ? [row] : [] } } }); return true; }
        if (method === 'GET' && path === `/api/v1/onboarding/clients/${CLIENT.id}/answers`) {
          answerGets.push(path);
          if (!answers) { await route.fulfill({ status: 404, json: { success: false, error: 'This client has not been opened for onboarding.' } }); return true; }
          await route.fulfill({ json: { success: true, data: answers } });
          return true;
        }
        if (method === 'POST' && path === `/api/v1/onboarding/clients/${CLIENT.id}/start`) {
          starts.push(path);
          if (startStatus >= 400) { await route.fulfill({ status: startStatus, json: { success: false, error: 'Only the Kinematic team can open onboarding.' } }); return true; }
          row = { client_id: CLIENT.id, status: 'pending', current_step: null, jobs_done: Number(row?.jobs_done ?? 0), jobs_failed: 0, updated_at: '2026-12-01T06:30:00Z', completed_at: null };
          await route.fulfill({ json: { success: true, data: row } });
          return true;
        }
        return false;
      },
    });
    await page.goto('/dashboard/clients');
    await expect(page.getByText(CLIENT.name, { exact: true })).toBeVisible({ timeout: 45_000 });
    await page.getByTestId(`client-admins-btn-${CLIENT.id}`).click();
    await expect(page.getByText('Edit Client')).toBeVisible();
    return { starts, answerGets };
  }

  test('a client never asked shows as not opened, and one click opens the setup for them', async ({ page }) => {
    const { starts } = await openClient(page, null);
    const status = page.getByTestId('onboarding-status');
    await expect(status).toHaveText('Not opened');
    await page.getByRole('button', { name: 'Start onboarding' }).click();
    await expect(status).toHaveText('Waiting for the client');
    expect(starts).toHaveLength(1);
    // Nothing to press while the client is working through it.
    await expect(page.getByRole('button', { name: /Start onboarding|Open the setup again/ })).toHaveCount(0);
  });

  test('a finished setup shows what was configured, in IST, and can be opened again', async ({ page }) => {
    await openClient(page, { client_id: CLIENT.id, status: 'completed', current_step: 'done', jobs_done: 14, jobs_failed: 1, updated_at: '2026-11-30T09:00:00Z', completed_at: '2026-11-30T09:15:00Z' });
    await expect(page.getByTestId('onboarding-status')).toHaveText('Completed');
    await expect(page.getByText('14 configured · 1 need a look')).toBeVisible();
    // 09:15 UTC is 2:45 pm in India.
    await expect(page.getByText(/30 Nov 2026, 2:45 pm IST/i)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open the setup again' })).toBeVisible();
  });

  test('a refusal from the server is shown, and the status does not pretend otherwise', async ({ page }) => {
    await openClient(page, null, 403);
    await page.getByRole('button', { name: 'Start onboarding' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Only the Kinematic team can open onboarding.' })).toBeVisible();
    await expect(page.getByTestId('onboarding-status')).toHaveText('Not opened');
  });

  // ── What the client chose ────────────────────────────────────────────────────

  const DONE_ROW = { client_id: CLIENT.id, status: 'completed', current_step: 'done', jobs_done: 19, jobs_failed: 4, updated_at: '2026-12-03T16:02:00Z', completed_at: '2026-12-03T16:02:00Z' };

  // Shaped like the server's own reply: prose lines per step, plus the raw answers (which the panel uses to
  // relabel the insight tiles, since only the dashboard holds their titles).
  const ANSWERS = {
    client: { id: CLIENT.id, name: CLIENT.name },
    status: 'completed',
    started_at: '2026-12-03T15:40:00Z', completed_at: '2026-12-03T16:02:00Z', skipped_at: null, updated_at: '2026-12-03T16:02:00Z',
    steps: ['welcome', 'team', 'business', 'leads', 'insights', 'build', 'done'],
    answerable: [{ step: 'team', label: 'Their team' }, { step: 'business', label: 'Their business' }, { step: 'leads', label: 'Leads' }, { step: 'insights', label: 'Dashboard insights' }],
    sections: [
      { step: 'business', label: 'Their business', lines: ['About them: We make TMT bars.', 'Industry: Building materials', 'Sells to: businesses'] },
      { step: 'leads', label: 'Leads', lines: ['Pipeline: Lead captured → Qualified → Won', 'Lead sources: Field visits, Referrals'] },
      { step: 'insights', label: 'Dashboard insights', lines: ['CRM tiles (2): lead_aging, lead_velocity'] },
    ],
    jobs_done: 19,
    jobs_failed: 4,
    failures: [
      { id: 'insight.crm.lead_aging', detail: 'violates check constraint "crm_dashboard_layouts_page_check"', at: '2026-12-03T16:01:24.932Z' },
      { id: 'insight.crm.lead_velocity', detail: 'violates check constraint "crm_dashboard_layouts_page_check"', at: '2026-12-03T16:01:25.021Z' },
    ],
    kini_profile: 'Acme Field Co makes TMT bars.',
    raw: { business: { industry: 'building' }, insights: { crm: ['lead_aging', 'lead_velocity'] } },
  };

  test('their answers are fetched only when asked for, and read as answers rather than stored ids', async ({ page }) => {
    const { answerGets } = await openClient(page, DONE_ROW, 200, ANSWERS);
    // Opening the client must not pull the answer sheet: most visits never ask for it.
    expect(answerGets).toHaveLength(0);

    await page.getByTestId('onboarding-answers-toggle').click();
    const sheet = page.getByTestId('onboarding-answers');
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText('Industry: Building materials')).toBeVisible();
    await expect(sheet.getByText('Pipeline: Lead captured → Qualified → Won')).toBeVisible();
    // The tiles come back as widget types; the panel renders their real titles from the widget catalogue.
    await expect(sheet.getByText(/Lead tiles \(2\): .*Lead Aging/)).toBeVisible();
    await expect(sheet.getByText('lead_aging', { exact: false })).toHaveCount(0);
    // They were asked about their team and never answered, and that is said rather than left blank.
    await expect(page.getByTestId('onboarding-blank-steps')).toContainText('Left blank: Their team');
    expect(answerGets).toHaveLength(1);

    // Closing and re-opening must not re-fetch what is already in hand.
    await page.getByTestId('onboarding-answers-toggle').click();
    await expect(sheet).toHaveCount(0);
    await page.getByTestId('onboarding-answers-toggle').click();
    await expect(sheet).toBeVisible();
    expect(answerGets).toHaveLength(1);
  });

  test('THE REFUSED SETUP STEPS ARE SHOWN, with what the server said — a completed run can still be broken', async ({ page }) => {
    await openClient(page, DONE_ROW, 200, ANSWERS);
    await page.getByTestId('onboarding-answers-toggle').click();
    const failures = page.getByTestId('onboarding-failures');
    await expect(failures).toBeVisible();
    await expect(failures).toContainText('2 of 21 setup steps did not apply');
    // Named by what it was doing and which tile, not by a job id.
    await expect(failures).toContainText('Pinning a lead tile to the dashboard — Lead Aging');
    await expect(failures).toContainText('crm_dashboard_layouts_page_check');
    // Said in IST, like every other time on this panel: 16:01 UTC is 9:31 pm.
    await expect(failures).toContainText(/9:31 pm IST/);
    // And the overall status still reads completed — which is the whole point of showing this.
    await expect(page.getByTestId('onboarding-status')).toHaveText('Completed');
  });

  test('a client with nothing answered yet says so, instead of showing an empty sheet', async ({ page }) => {
    await openClient(page, { ...DONE_ROW, status: 'in_progress', jobs_done: 0, jobs_failed: 0, completed_at: null }, 200,
      { ...ANSWERS, status: 'in_progress', completed_at: null, sections: [], jobs_done: 0, jobs_failed: 0, failures: [], kini_profile: null, raw: {} });
    await page.getByTestId('onboarding-answers-toggle').click();
    const sheet = page.getByTestId('onboarding-answers');
    await expect(sheet.getByText('They have not answered anything yet.')).toBeVisible();
    await expect(page.getByTestId('onboarding-failures')).toHaveCount(0);
    await expect(page.getByTestId('onboarding-blank-steps')).toContainText('Not answered yet: Their team, Their business, Leads, Dashboard insights');
  });

  test('a server refusal on the answer sheet is shown, not swallowed', async ({ page }) => {
    await openClient(page, DONE_ROW, 200, undefined);   // the route answers 404
    await page.getByTestId('onboarding-answers-toggle').click();
    await expect(page.getByTestId('onboarding-answers').getByRole('alert'))
      .toContainText('This client has not been opened for onboarding.');
  });
});
