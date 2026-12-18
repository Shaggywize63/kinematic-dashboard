// Client onboarding — the KINI-led setup a new client's admin walks through.
//
// Three things live here, all free of React so they can be reasoned about (and tested) on their own:
//
//   1. the API client for /api/v1/onboarding — the server decides which steps a client is asked, from the
//      modules the operator activated; nothing in this file can widen that;
//   2. reading a dropped user list (CSV or Excel) into rows, whatever the client called their columns;
//   3. turning answers into JOBS. A job is one ordinary API call — the same endpoint the matching
//      Settings page uses — so every write keeps its own validation, tenant scoping and RBAC. The server
//      keeps a ledger of finished jobs; `planJobs` skips whatever the ledger already has, which is what
//      makes a run that was interrupted half-way safe to resume.

import api from './api';
import { WIDGET_CATALOG } from './crm/widgetCatalog';
import { FFM_WIDGET_CATALOG } from './ffmAnalyticsConfig';

// ── Types (mirror services/onboarding on the server) ─────────────────────────

export type StepId =
  | 'welcome' | 'team' | 'business' | 'leads' | 'activities' | 'forms' | 'field' | 'supply' | 'expenses'
  // HRMS. All nine are in the type so a step id from the server always parses; only the five with a
  // screen are ever SENT (see HR_STEPS_BUILT on the server), and STEP_VIEW maps exactly those.
  | 'hr_org' | 'hr_time' | 'hr_payroll' | 'hr_lifecycle' | 'hr_privacy'
  | 'hr_field' | 'hr_talent' | 'hr_workplace' | 'hr_control'
  | 'insights' | 'build' | 'done';

export interface OnboardingModules {
  field_force: boolean; lead_management: boolean; supply_chain: boolean; expenses: boolean; forms: boolean; activities: boolean; users: boolean;
  /** The `analytics` module (the Field Force analytics page). Absent from an API that predates it. */
  analytics?: boolean;
  /** One flag per grouped HRMS step. Absent from an API that predates HR onboarding. */
  hr_org?: boolean; hr_time?: boolean; hr_payroll?: boolean; hr_lifecycle?: boolean; hr_privacy?: boolean;
  hr_field?: boolean; hr_talent?: boolean; hr_workplace?: boolean; hr_control?: boolean;
  /** The HRMS areas this client holds, `hrms_` stripped — for gating a question inside a grouped step. */
  hr_areas?: string[];
}

/** Whether the client holds one particular HRMS area. Treats an older API (no list) as holding none. */
export const hasHrArea = (m: OnboardingModules, area: string): boolean => (m.hr_areas ?? []).includes(area);

/**
 * Whether field-force dashboard tiles can be offered and pinned. They are saved through
 * /crm/dashboard-layouts/ffm, which the server admits on `crm` or `analytics` (its `canPinFieldTiles`
 * is the same rule), so a field-force client without either is never sent there.
 */
export const canPinFieldTiles = (m: OnboardingModules): boolean => m.field_force && (m.lead_management || m.analytics === true);

export interface ActivityOption { id: string; label: string; hint: string; type: string; icon: string }
export interface IndustryOption { id: string; label: string }

/** 'as_is' shows what will be built, read-only; 'edit' opens every field for changing. */
export type DraftMode = 'as_is' | 'edit';

export interface DraftField { label: string; field_key: string; field_type: string; options?: string[]; enabled?: boolean }
export interface DraftStage { name: string; stage_type: 'open' | 'won' | 'lost'; probability: number }
export interface DraftQuestion { label: string; qtype: string; options?: string[]; is_required: boolean; enabled?: boolean }
export interface DraftForm { activity: string; title: string; description: string; questions: DraftQuestion[]; enabled?: boolean }

/** What KINI drafts for the HR steps. Mirrors `HrDraft` in the server's services/onboarding/onboardingHrms.ts. */
export interface HrDraft {
  departments: Array<{ name: string }>;
  designations: Array<{ name: string; grade: string | null }>;
  leave_types: Array<{ code: string; name: string; paid: boolean; annual: number; accrual: string; carry_forward: boolean; audience: string }>;
  shifts: Array<{ name: string; start: string; end: string; break_minutes: number }>;
  salary_components: Array<{ name: string; kind: 'earning' | 'deduction'; of_ctc_pct: number }>;
  source: 'ai' | 'template';
}

export interface Answers {
  team?: { imported?: number; failed?: number; skipped?: number };
  business?: { description?: string; industry?: string; sell_to?: 'b2b' | 'b2c' | 'both'; regions?: string; sales_cycle?: string; field_title?: string };
  leads?: {
    fields?: DraftField[]; stages?: DraftStage[]; sources?: string[]; stagnant_days?: number; qualified?: string;
    draft_source?: 'ai' | 'template';
    /** How the admin is looking at the draft. It is a view, not a fork: switching back never discards an edit. */
    mode?: DraftMode;
  };
  activities?: { selected?: string[]; geofence?: boolean };
  forms?: { forms?: DraftForm[]; require_photo?: boolean; require_gps?: boolean; draft_source?: 'ai' | 'template'; mode?: DraftMode };
  field?: {
    shift_start?: string; shift_end?: string; grace_minutes?: number; weekly_off?: number[];
    selfie_required?: boolean; allow_offline_checkin?: boolean; work_style?: 'beats' | 'free' | 'mixed';
  };
  supply?: { channel?: 'distributors' | 'dealers' | 'van'; credit_days?: number; uses_tally?: boolean };
  expenses?: {
    categories?: string[]; mileage_rate?: number; receipt_over?: number; auto_approve_under?: number;
    escalate_over?: number | null; submit_within_days?: number; enforcement?: 'flag' | 'block';
  };
  insights?: { crm?: string[]; ffm?: string[] };

  // ── HRMS ───────────────────────────────────────────────────────────────────
  // Every field below is written by a job in `planJobs` or by the `hr_defaults` policy. Nothing is
  // collected that has nowhere to go — the four grouped steps are withheld on the server for exactly
  // that reason, and their shapes are not here yet either.
  hr_org?: {
    entity_name?: string; pan?: string; gstin?: string;
    sites?: Array<{ name: string; state: string; city: string; metro?: boolean }>;
    departments?: Array<{ name: string; enabled?: boolean }>;
    designations?: Array<{ name: string; grade?: string | null; enabled?: boolean }>;
    code_prefix?: string;
    /** Where the structure came from, so the operator summary can say. */
    source?: 'ai' | 'template';
    mode?: DraftMode;
  };
  hr_time?: {
    shifts?: Array<{ name: string; start: string; end: string; break_minutes?: number; enabled?: boolean }>;
    grace_minutes?: number;
    leave_types?: Array<{ code: string; name: string; paid: boolean; annual: number; accrual: string; carry_forward: boolean; audience: string; enabled?: boolean }>;
    week_off?: string;
    holiday_state?: string;
    holidays?: Array<{ date: string; name: string }>;
    source?: 'ai' | 'template';
  };
  hr_payroll?: {
    cycle?: 'monthly' | 'fortnightly' | 'weekly';
    cutoff?: 'last_day' | '25th' | '20th' | '15th';
    pay_day?: number;
    statutory?: string[];
    default_regime?: 'new' | 'old';
    components?: Array<{ name: string; kind: 'earning' | 'deduction'; of_ctc_pct: number; enabled?: boolean }>;
    overtime_multiplier?: number;
    source?: 'ai' | 'template';
  };
  hr_lifecycle?: {
    probation_months?: number; notice_days?: number;
    joining_documents?: string[]; exit_steps?: string[];
    letter_templates?: string[];
  };
  hr_privacy?: {
    /** field -> who may see it. Keys are the server's PRIVATE_FIELDS. */
    fields?: Record<string, string>;
    log_access?: boolean;
    retain_years?: number;
  };
}

export interface AppliedEntry { ok: boolean; at?: string; detail?: string; ref?: string }

export interface OnboardingState {
  available: boolean;
  status: 'not_started' | 'pending' | 'in_progress' | 'completed' | 'skipped';
  can_run: boolean;
  client: { id: string; name: string } | null;
  user: { name: string };
  modules: OnboardingModules;
  steps: StepId[];
  current_step: StepId | null;
  answers: Answers;
  applied: Record<string, AppliedEntry>;
  catalogue: {
    activities: ActivityOption[];
    industries: IndustryOption[];
    /**
     * The HR choice lists, served by the server so the options on screen are the ones its sanitisers
     * and these jobs accept. Absent from an API that predates HR onboarding, hence optional.
     */
    hr?: {
      week_offs?: Array<{ id: string; label: string; days: number[]; alternate?: boolean }>;
      leave_types?: Array<{ code: string; name: string; paid: boolean; annual: number; accrual: string; carry_forward: boolean; audience: string; note: string }>;
      statutory?: Array<{ id: string; label: string; hint: string }>;
      joining_documents?: string[];
      exit_steps?: string[];
      asset_categories?: string[];
      private_fields?: string[];
      privacy_audiences?: string[];
      rule_families?: Array<{ id: string; label: string }>;
      pay_cycles?: string[];
      cutoffs?: string[];
      review_cadences?: string[];
      rating_scales?: string[];
      timesheet_grains?: string[];
      survey_cadences?: string[];
    };
  };
}

export interface OperatorRow {
  client_id: string; client_name: string; status: OnboardingState['status']; current_step: string | null;
  started_at: string | null; completed_at: string | null; updated_at: string | null; jobs_done: number; jobs_failed: number;
}

/** One step's answers, rendered by the server so every reader shows the same thing. */
export interface AnswerSection { step: string; label: string; lines: string[] }

/**
 * Everything a client chose during onboarding, for the Kinematic team to read.
 *
 * `failures` is the part worth having: a setup can report "completed" while individual jobs were refused by the
 * server, and until this existed the only record was a ledger nothing displayed.
 */
export interface OperatorAnswers {
  client: { id: string; name: string };
  status: OnboardingState['status'];
  started_at: string | null;
  completed_at: string | null;
  skipped_at: string | null;
  updated_at: string | null;
  steps: string[];
  /** The steps that can carry an answer, with labels — `steps` also holds welcome / build / done, which ask nothing. */
  answerable: Array<{ step: string; label: string }>;
  sections: AnswerSection[];
  jobs_done: number;
  jobs_failed: number;
  failures: Array<{ id: string; detail: string; at: string | null }>;
  kini_profile: string | null;
  raw: Record<string, unknown>;
}

const FRESH = { noCache: true } as RequestInit;
const BASE = '/api/v1/onboarding';
const data = <T,>(r: unknown): T => ((r as { data?: T } | null)?.data ?? (r as T));

const EMPTY: OnboardingState = {
  available: false, status: 'not_started', can_run: false, client: null, user: { name: '' },
  modules: { field_force: false, lead_management: false, supply_chain: false, expenses: false, forms: false, activities: false, users: false, analytics: false },
  steps: [], current_step: null, answers: {}, applied: {}, catalogue: { activities: [], industries: [] },
};

/** Anything that is not a real state (an empty object, a list, an error body) reads as "nothing to show". */
export function normaliseState(raw: unknown): OnboardingState {
  const s = data<Partial<OnboardingState>>(raw);
  if (!s || typeof s !== 'object' || Array.isArray(s) || s.available !== true || !Array.isArray(s.steps)) return EMPTY;
  return {
    ...EMPTY, ...s,
    answers: (s.answers && typeof s.answers === 'object' ? s.answers : {}) as Answers,
    applied: (s.applied && typeof s.applied === 'object' ? s.applied : {}) as Record<string, AppliedEntry>,
    catalogue: {
      activities: Array.isArray(s.catalogue?.activities) ? s.catalogue!.activities : [],
      industries: Array.isArray(s.catalogue?.industries) ? s.catalogue!.industries : [],
      // The HR choice lists, carried through as served. Absent for a client with no HRMS, and each
      // list is read with a fallback at the point of use, so a thin or missing one is not a crash.
      ...(s.catalogue?.hr ? { hr: s.catalogue.hr } : {}),
    },
  };
}

export const onboardingApi = {
  async state(): Promise<OnboardingState> { return normaliseState(await api.get(BASE, FRESH)); },
  async save(step: StepId, answers: Answers): Promise<OnboardingState> { return normaliseState(await api.put(`${BASE}/answers`, { step, answers })); },
  async draftLeadForm(): Promise<{ fields: DraftField[]; stages: DraftStage[]; source: 'ai' | 'template' }> {
    return data(await api.post(`${BASE}/draft`, { kind: 'lead_form' }));
  },
  async draftForms(): Promise<{ forms: DraftForm[]; source: 'ai' | 'template' }> {
    return data(await api.post(`${BASE}/draft`, { kind: 'forms' }));
  },
  /** One draft covers all three HR steps that show one, so it is fetched once and split between them. */
  async draftHrSetup(): Promise<HrDraft> {
    return data(await api.post(`${BASE}/draft`, { kind: 'hr_setup' }));
  },
  async applied(job: string, ok: boolean, extra: { detail?: string; ref?: string } = {}): Promise<void> {
    await api.post(`${BASE}/applied`, { job, ok, ...extra });
  },
  async complete(): Promise<OnboardingState> { return normaliseState(await api.post(`${BASE}/complete`, {})); },
  async skip(): Promise<OnboardingState> { return normaliseState(await api.post(`${BASE}/skip`, {})); },
  async operatorList(): Promise<OperatorRow[]> {
    const d = data<{ clients?: OperatorRow[] }>(await api.get(`${BASE}/clients`, FRESH));
    return Array.isArray(d?.clients) ? d.clients : [];
  },
  async operatorStart(clientId: string): Promise<void> { await api.post(`${BASE}/clients/${encodeURIComponent(clientId)}/start`, {}); },
  async operatorAnswers(clientId: string): Promise<OperatorAnswers> {
    return data<OperatorAnswers>(await api.get(`${BASE}/clients/${encodeURIComponent(clientId)}/answers`, FRESH));
  },
};

/** The server's own message where it sent one, so a person reads the real reason. */
export function onboardingError(e: unknown, fallback: string): string {
  const err = e as { response?: { data?: { error?: unknown } }; message?: unknown } | null;
  const body = err?.response?.data?.error;
  if (typeof body === 'string' && body) return body;
  if (body && typeof body === 'object' && typeof (body as { message?: unknown }).message === 'string') return (body as { message: string }).message;
  if (typeof err?.message === 'string' && err.message && err.message !== 'Request failed') return err.message;
  return fallback;
}

// ── Reading a user list ──────────────────────────────────────────────────────

export interface ImportedUser {
  name: string; mobile: string; email: string; role: string; role_label: string; city: string; employee_id: string; reports_to: string;
  /** Why this row cannot be added as it stands; empty when it can. */
  problem: string;
}

/** A header, however the client spelled it -> the column it means. First match wins. */
const HEADER_RULES: Array<[keyof Omit<ImportedUser, 'problem' | 'role_label'>, RegExp]> = [
  ['employee_id', /emp(loyee)?[\s_.-]*(id|code|no)|staff[\s_.-]*id|^code$/i],
  ['reports_to', /report|manager|supervisor|^boss$|lead$/i],
  ['mobile', /mobile|phone|contact[\s_.-]*(no|number)|whatsapp|^cell/i],
  ['email', /e-?mail/i],
  ['role', /role|designation|position|title|level/i],
  ['city', /city|location|town|base|territory|region/i],
  ['name', /name/i],
];

export function matchHeaders(headers: string[]): Record<string, number> {
  const map: Record<string, number> = {};
  headers.forEach((h, index) => {
    const text = String(h ?? '').trim();
    if (!text) return;
    for (const [field, rule] of HEADER_RULES) {
      if (map[field] === undefined && rule.test(text)) { map[field] = index; return; }
    }
  });
  return map;
}

/** What the client wrote in the role column -> a role the product has. Unknown wording is a field executive. */
export function mapRole(raw: string): { role: string; label: string } {
  const t = raw.trim().toLowerCase();
  if (!t) return { role: 'executive', label: 'Field executive' };
  if (/admin|owner|director|head\b|founder/.test(t)) return { role: 'admin', label: 'Admin' };
  if (/city[\s_-]*manager|area[\s_-]*manager|regional|zonal|asm|rsm|zsm|branch[\s_-]*manager|manager/.test(t)) return { role: 'city_manager', label: 'Manager' };
  if (/supervisor|team[\s_-]*lead|\btl\b|\bso\b|sales[\s_-]*officer|coordinator/.test(t)) return { role: 'supervisor', label: 'Supervisor' };
  return { role: 'executive', label: 'Field executive' };
}

const digits = (v: string) => v.replace(/\D/g, '');
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Indian mobiles arrive as "+91 98200 11001", "09820011001", "9820011001" — all the same ten digits. */
export function normaliseMobile(raw: string): string {
  const d = digits(raw);
  if (d.length === 12 && d.startsWith('91')) return d.slice(2);
  if (d.length === 11 && d.startsWith('0')) return d.slice(1);
  return d;
}

export function rowsToUsers(table: string[][]): ImportedUser[] {
  const rows = table.filter((r) => r.some((c) => String(c ?? '').trim()));
  if (rows.length < 2) return [];
  const cols = matchHeaders(rows[0].map(String));
  if (cols.name === undefined) return [];
  const cell = (r: string[], k: string) => (cols[k] === undefined ? '' : String(r[cols[k]] ?? '').trim());
  const seenMobile = new Set<string>();
  const seenEmail = new Set<string>();
  const out: ImportedUser[] = [];
  for (const r of rows.slice(1)) {
    const name = cell(r, 'name');
    if (!name) continue;
    const mobile = normaliseMobile(cell(r, 'mobile'));
    const email = cell(r, 'email').toLowerCase();
    const mapped = mapRole(cell(r, 'role'));
    let problem = '';
    if (!mobile && !email) problem = 'No mobile or email, so they could not sign in';
    else if (mobile && mobile.length !== 10) problem = 'Mobile is not 10 digits';
    else if (email && !EMAIL.test(email)) problem = 'Email does not look right';
    else if (mobile && seenMobile.has(mobile)) problem = 'Same mobile as someone above';
    else if (email && seenEmail.has(email)) problem = 'Same email as someone above';
    if (mobile) seenMobile.add(mobile);
    if (email) seenEmail.add(email);
    out.push({
      name, mobile, email, role: mapped.role, role_label: mapped.label, city: cell(r, 'city'),
      employee_id: cell(r, 'employee_id'), reports_to: cell(r, 'reports_to'), problem,
    });
  }
  return out;
}

/** One row of the "type them in" table: a name, what they sign in with, and a role. */
export interface ManualRow { name: string; login: string; role: string }
export const MANUAL_ROLES = ['Field executive', 'Supervisor', 'Manager'] as const;

/**
 * People typed into the table, checked by exactly the rules a dropped file goes through (rowsToUsers), so
 * a login made here is no different from one made from a list. The single "email or mobile" cell is read
 * as an email when it has an @, and as a mobile otherwise. Rows with nothing in them are ignored.
 */
export function manualUsers(rows: ManualRow[]): ImportedUser[] {
  const filled = rows.filter((r) => r.name.trim() || r.login.trim());
  if (!filled.length) return [];
  const table = [['Name', 'Mobile', 'Email', 'Role'], ...filled.map((r) => {
    const login = r.login.trim();
    return [r.name.trim() || '(no name)', login.includes('@') ? '' : login, login.includes('@') ? login : '', r.role];
  })];
  return rowsToUsers(table).map((u, i) => {
    if (u.name === '(no name)') return { ...u, name: '', problem: 'Add their name' };
    // Someone typing gets told what to type, not the wording written for a spreadsheet row.
    if (!u.mobile && !u.email) return { ...u, problem: filled[i].login.trim() ? 'Enter an email or a 10-digit mobile' : 'Add an email or mobile so they can sign in' };
    return u;
  });
}

/** The key a lead field is stored under: lower-case words joined by underscores, starting with a letter. */
export function fieldKey(label: string): string {
  const key = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48);
  return /^[a-z]/.test(key) ? key : '';
}

const CHOICE_FIELD = new Set(['select', 'multiselect']);
const CHOICE_QUESTION = new Set(['dropdown', 'radio', 'checkbox']);
const cleanOptions = (o: string[] | undefined): string[] => Array.from(new Set((o ?? []).map((x) => String(x).trim()).filter(Boolean))).slice(0, 20);
/** A choice with fewer than two options is not a choice. True when this field or question needs more. */
export const needsOptions = (type: string, options: string[] | undefined): boolean =>
  (CHOICE_FIELD.has(type) || CHOICE_QUESTION.has(type)) && cleanOptions(options).length < 2;

/** CSV with quoted cells and embedded commas / newlines — what Excel and Google Sheets export. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cellText = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cellText += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cellText += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cellText); cellText = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cellText); rows.push(row); row = []; cellText = '';
    } else cellText += ch;
  }
  if (cellText !== '' || row.length) { row.push(cellText); rows.push(row); }
  return rows;
}

/** A dropped file as a table of strings. Excel is read with exceljs, loaded only when one is dropped. */
export async function readTable(file: File): Promise<string[][]> {
  if (/\.(xlsx|xlsm)$/i.test(file.name)) {
    const ExcelJS = (await import('exceljs')).default;
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await file.arrayBuffer());
    const sheet = book.worksheets[0];
    if (!sheet) return [];
    const table: string[][] = [];
    sheet.eachRow({ includeEmpty: false }, (r) => {
      const values = (r.values as unknown[]).slice(1);
      table.push(values.map((v) => {
        if (v == null) return '';
        if (typeof v === 'object') {
          const o = v as { text?: unknown; result?: unknown; richText?: Array<{ text?: string }> };
          if (typeof o.text === 'string') return o.text;
          if (o.result != null) return String(o.result);
          if (Array.isArray(o.richText)) return o.richText.map((t) => t.text ?? '').join('');
          return '';
        }
        return String(v);
      }));
    });
    return table;
  }
  return parseCsv(await file.text());
}

/**
 * A first password for an imported person. Fourteen characters from an alphabet with the look-alikes
 * (0/O, 1/l/I) removed, and re-rolled if it happens to contain a run the server's policy refuses.
 */
export function makePassword(random: () => number = Math.random): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 20; attempt++) {
    let p = '';
    for (let i = 0; i < 14; i++) p += alphabet[Math.floor(random() * alphabet.length)];
    if (!/(.)\1{3,}/.test(p) && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p)) return p;
  }
  return 'Kn7mQx4vRt9pWz';
}

export interface ImportResult { name: string; login: string; password: string; ok: boolean; error: string }

/**
 * Add the people one at a time through the ordinary create-user endpoint, so the password policy, the
 * seat cap, the duplicate check and the tenant stamp that guard a single user guard an import too.
 */
export async function importUsers(
  users: ImportedUser[],
  onProgress: (done: number, total: number, last: ImportResult) => void,
): Promise<ImportResult[]> {
  const ready = users.filter((u) => !u.problem);
  const results: ImportResult[] = [];
  for (let i = 0; i < ready.length; i++) {
    const u = ready[i];
    const password = makePassword();
    const result: ImportResult = { name: u.name, login: u.email || u.mobile, password, ok: true, error: '' };
    try {
      await api.post('/api/v1/users', {
        name: u.name, mobile: u.mobile || undefined, email: u.email || undefined, password,
        role: u.role, city: u.city || undefined, employee_id: u.employee_id || undefined,
      });
    } catch (e) {
      result.ok = false;
      result.error = onboardingError(e, 'Could not add this person');
      result.password = '';
    }
    results.push(result);
    onProgress(i + 1, ready.length, result);
  }
  return results;
}

/** The sign-in sheet the admin hands out: who, what they sign in with, and their first password. */
export function credentialsCsv(results: ImportResult[]): string {
  const cell = (v: string) => `"${v.replace(/"/g, '""')}"`;
  return ['Name,Sign in with,First password', ...results.filter((r) => r.ok).map((r) => [r.name, r.login, r.password].map(cell).join(','))].join('\n');
}

// ── Insight tiles: only widgets that really exist ────────────────────────────

/** The lead-management tiles offered, by their real widget type. */
export const CRM_TILE_TYPES = ['lead_velocity', 'stage_conversion', 'lead_source_performance', 'followup_compliance', 'lost_reasons', 'lead_aging', 'owner_workload', 'win_rate_trend', 'territory_conversion', 'stuck_leads'];
/** The field-force tiles offered, by their real widget type. */
export const FFM_TILE_TYPES = ['punctuality', 'beat_adherence', 'outlet_coverage', 'productive_calls', 'calls_per_day', 'form_completion', 'distance', 'top_performers'];

export const crmTiles = () => CRM_TILE_TYPES.map((t) => WIDGET_CATALOG.find((w) => w.type === t)).filter((w): w is NonNullable<typeof w> => !!w);
export const ffmTiles = () => FFM_TILE_TYPES.map((t) => FFM_WIDGET_CATALOG.find((w) => w.type === t)).filter((w): w is NonNullable<typeof w> => !!w);

// ── Jobs ─────────────────────────────────────────────────────────────────────

export interface Job {
  id: string;
  /** What the person watching sees, e.g. "Building your lead form". Several jobs may share a label. */
  group: string;
  run: (refs: Record<string, string>) => Promise<string | void>;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
const idOf = (r: unknown): string => {
  const o = r as { data?: { id?: unknown }; id?: unknown } | null;
  return String(o?.data?.id ?? o?.id ?? '');
};

const SOURCE_TYPE: Record<string, string> = {
  'Field visits': 'manual', Referrals: 'referral', WhatsApp: 'social', Website: 'web_form', 'Google Ads': 'ads', 'Phone / IVR': 'manual', Events: 'event',
};
const EXPENSE_KEYS = ['travel', 'food', 'lodging', 'fuel', 'toll', 'misc'];

/**
 * The letters the onboarding offers, mapped to `LETTER_TYPES` in the server's lifecycle schemas. The
 * enum is closed, so these are the whole list — a client who wants another writes it in Joining & exit.
 */
export const LETTER_CHOICES: ReadonlyArray<{ label: string; type: string }> = [
  { label: 'Offer letter', type: 'offer' },
  { label: 'Appointment letter', type: 'appointment' },
  { label: 'Confirmation letter', type: 'confirmation' },
  { label: 'Increment letter', type: 'increment' },
  { label: 'Relieving letter', type: 'relieving' },
  { label: 'Experience letter', type: 'experience' },
  { label: 'Warning letter', type: 'warning' },
];
const LETTER_TYPE: Record<string, string> = Object.fromEntries(LETTER_CHOICES.map((l) => [l.label, l.type]));

/** A salary component's code: BASIC, HRA, SPECIAL_ALLOWANCE. Required by the server, at most 40 characters. */
const componentCode = (name: string): string => {
  const words = name.trim().toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  // An initialism for three words or more (House Rent Allowance -> HRA), otherwise the words joined.
  const code = words.length >= 3 ? words.map((w) => w[0]).join('') : words.join('_');
  return (code || 'COMPONENT').slice(0, 40);
};

/** The week-off patterns, mirroring WEEK_OFF_PATTERNS on the server (days are what hr_defaults stores). */
export const WEEK_OFF_CHOICES: ReadonlyArray<{ id: 'sunday' | 'sat_sun' | 'alt_sat' | 'none'; label: string; days: number[]; alternate: boolean }> = [
  { id: 'sunday', label: 'Sunday only', days: [0], alternate: false },
  { id: 'sat_sun', label: 'Saturday and Sunday', days: [6, 0], alternate: false },
  { id: 'alt_sat', label: 'Sunday, and alternate Saturdays', days: [0, 6], alternate: true },
  { id: 'none', label: 'No fixed weekly off (roster)', days: [], alternate: false },
];

type HrDefaults = {
  payroll?: { cycle?: string; cutoff?: string; pay_day?: number };
  statutory?: Record<string, boolean>;
  tax_regime?: 'new' | 'old';
  employment?: { probation_months?: number; notice_days?: number };
  checklists?: { joining?: string[]; exit?: string[] };
  week_off?: { pattern?: string; days?: number[]; alternate?: boolean };
};

/**
 * The one `hr_defaults` policy row, assembled from whichever steps were asked. Everything here is a
 * company-wide default that no single HRMS endpoint owns: the pay calendar, which statutory deductions
 * this establishment is covered by (each becomes a new joiner's default), probation and notice, the
 * joining and exit checklists, and the week-off pattern a roster is built from.
 *
 * Returns null when nothing was answered, so no empty policy is written over an existing one — the
 * server REPLACES this key wholesale rather than merging.
 */
export function hrPolicy(a: Answers, asked: (step: StepId) => boolean): HrDefaults | null {
  const out: HrDefaults = {};
  if (asked('hr_payroll') && a.hr_payroll) {
    const P = a.hr_payroll;
    const payroll: NonNullable<HrDefaults['payroll']> = {};
    if (P.cycle) payroll.cycle = P.cycle;
    if (P.cutoff) payroll.cutoff = P.cutoff;
    if (P.pay_day) payroll.pay_day = P.pay_day;
    if (Object.keys(payroll).length) out.payroll = payroll;
    if (Array.isArray(P.statutory)) {
      // Every flag is written, not only the ticked ones: a false is as much an answer as a true, and
      // employeeDefaultsFrom on the server only copies the keys that are present.
      const picked = new Set(P.statutory);
      out.statutory = Object.fromEntries(['pf', 'esi', 'pt', 'lwf', 'tds', 'gratuity'].map((f) => [f, picked.has(f)]));
    }
    if (P.default_regime) out.tax_regime = P.default_regime;
  }
  if (asked('hr_lifecycle') && a.hr_lifecycle) {
    const L = a.hr_lifecycle;
    const employment: NonNullable<HrDefaults['employment']> = {};
    if (L.probation_months !== undefined) employment.probation_months = L.probation_months;
    if (L.notice_days !== undefined) employment.notice_days = L.notice_days;
    if (Object.keys(employment).length) out.employment = employment;
    const joining = cleanOptions(L.joining_documents).slice(0, 30);
    const exit = cleanOptions(L.exit_steps).slice(0, 30);
    if (joining.length || exit.length) out.checklists = { joining, exit };
  }
  if (asked('hr_time') && a.hr_time?.week_off) {
    const p = WEEK_OFF_CHOICES.find((w) => w.id === a.hr_time!.week_off);
    if (p) out.week_off = { pattern: p.id, days: p.days, alternate: p.alternate };
  }
  return Object.keys(out).length ? out : null;
}

/**
 * Every setup job the answers call for, in the order they must run.
 *
 * `steps` is the server's verdict on what this client is asked — it follows the exact module each
 * endpoint below is gated on — and nothing is planned for a step they were not given, whatever the
 * answers say. So a job never reaches a route that would answer "Module not enabled for your account".
 */
export function planJobs(state: Pick<OnboardingState, 'answers' | 'modules' | 'steps' | 'client' | 'catalogue'>): Job[] {
  const a = state.answers;
  const m = state.modules;
  const asked = (step: StepId): boolean => state.steps.includes(step);
  const jobs: Job[] = [];
  const company = state.client?.name || 'Company';

  if (asked('leads') && a.leads) {
    const L = a.leads;
    for (const s of L.sources ?? []) {
      jobs.push({ id: `lead.source.${slug(s)}`, group: 'Adding your lead sources', run: async () => {
        await api.post('/api/v1/crm/lead-sources', { name: s, type: SOURCE_TYPE[s] ?? 'manual', is_active: true });
      } });
    }
    (L.fields ?? []).filter((f) => f.enabled !== false && f.label.trim() && f.field_key).forEach((f, index) => {
      jobs.push({ id: `lead.field.${f.field_key}`, group: 'Building your lead form', run: async () => {
        // An edited field can be left as "pick one" with no options yet. Rather than refuse the whole
        // build over it, it is created as plain text, which the admin can turn into a list in Settings.
        const options = cleanOptions(f.options);
        const type = needsOptions(f.field_type, options) ? 'text' : f.field_type;
        const r = await api.post('/api/v1/crm/custom-fields', {
          entity_type: 'lead', field_key: f.field_key, label: f.label.trim(), field_type: type,
          ...(CHOICE_FIELD.has(type) ? { options } : {}), position: 100 + index, is_active: true,
        });
        return idOf(r);
      } });
    });
    const stages = L.stages ?? [];
    if (stages.length) {
      jobs.push({ id: 'lead.pipeline', group: 'Laying out your pipeline', run: async () => {
        // A new client has no pipeline, so theirs becomes the default. If one already exists (a re-opened
        // setup, or seeded defaults) it is left as the default and this one sits beside it.
        const existing = data<unknown[]>(await api.get('/api/v1/crm/pipelines', FRESH));
        const first = !Array.isArray(existing) || existing.length === 0;
        return idOf(await api.post('/api/v1/crm/pipelines', { name: `${company} sales pipeline`, is_default: first, is_active: true }));
      } });
      stages.forEach((s, index) => {
        jobs.push({ id: `lead.stage.${index}.${slug(s.name)}`, group: 'Laying out your pipeline', run: async (refs) => {
          const pipeline_id = refs['lead.pipeline'];
          if (!pipeline_id) throw new Error('The pipeline was not created, so its stages cannot be added.');
          await api.post('/api/v1/crm/stages', { pipeline_id, name: s.name, position: index, probability: s.probability, stage_type: s.stage_type });
        } });
      });
    }
    if (typeof L.stagnant_days === 'number' && L.stagnant_days > 0) {
      jobs.push({ id: 'lead.reminders', group: 'Setting your follow-up reminders', run: async () => {
        await api.patch('/api/v1/org-settings/crm-reminder-thresholds', { stagnant_days: L.stagnant_days });
      } });
    }
    if (a.business?.sell_to) {
      jobs.push({ id: 'lead.business_type', group: 'Building your lead form', run: async () => {
        await api.patch('/api/v1/crm/settings', { business_type: a.business!.sell_to });
      } });
    }
  }

  if (asked('activities') && a.activities?.selected?.length) {
    const catalogueById = new Map(state.catalogue.activities.map((c) => [c.id, c] as const));
    for (const id of a.activities.selected) {
      const meta = catalogueById.get(id);
      if (!meta) continue;
      jobs.push({ id: `activity.${id}`, group: 'Setting up what your team does', run: async () => {
        return idOf(await api.post('/api/v1/activities', {
          name: meta.label, type: meta.type, description: meta.hint, icon: meta.icon, is_active: true,
          is_geofenced: a.activities?.geofence === true,
        }));
      } });
    }
  }

  if (asked('forms') && a.forms?.forms?.length) {
    for (const f of a.forms.forms.filter((x) => x.enabled !== false)) {
      const questions = f.questions.filter((q) => q.enabled !== false && q.label.trim());
      if (!questions.length) continue;
      jobs.push({ id: `form.${f.activity}`, group: 'Building your forms', run: async (refs) => {
        const formId = idOf(await api.post('/api/v1/builder/forms', {
          title: f.title.trim() || 'Form', description: f.description, activity_id: refs[`activity.${f.activity}`] || undefined,
        }));
        if (!formId) throw new Error('The form was not created.');
        const pageId = idOf(await api.post(`/api/v1/builder/forms/${formId}/pages`, { title: f.title, page_order: 0 }));
        for (let i = 0; i < questions.length; i++) {
          const q = questions[i];
          // Same rule as a lead field: a list question with no list yet becomes a short answer.
          const options = cleanOptions(q.options);
          const qtype = needsOptions(q.qtype, options) ? 'short_text' : q.qtype;
          await api.post(`/api/v1/builder/forms/${formId}/questions`, {
            page_id: pageId || undefined, qtype, label: q.label.trim(), is_required: q.is_required, q_order: i,
            ...(CHOICE_QUESTION.has(qtype) ? { options } : {}),
          });
        }
        // Published last: a form that failed half-way stays a harmless draft instead of reaching phones.
        await api.patch(`/api/v1/builder/forms/${formId}`, {
          status: 'published', requires_photo: a.forms?.require_photo === true, requires_gps: a.forms?.require_gps !== false,
        });
        return formId;
      } });
    }
  }

  if (asked('field') && a.field?.shift_start && a.field?.shift_end) {
    const F = a.field;
    jobs.push({ id: 'field.attendance', group: 'Setting attendance and shift rules', run: async () => {
      await api.patch('/api/v1/org-settings/attendance-rules', {
        shift_start: F.shift_start, shift_end: F.shift_end, grace_minutes: F.grace_minutes ?? 15,
        weekly_off: [...(F.weekly_off ?? [0])].sort((x, y) => x - y),
        selfie_required: F.selfie_required !== false, allow_offline_checkin: F.allow_offline_checkin === true,
      });
    } });
  }

  if (asked('expenses') && a.expenses) {
    const E = a.expenses;
    const picked = new Set(E.categories ?? []);
    jobs.push({ id: 'expense.policy', group: 'Writing your expense policy', run: async () => {
      const categories: Record<string, { enabled: boolean }> = {};
      for (const key of EXPENSE_KEYS) categories[key] = { enabled: picked.has(key) };
      categories.mileage = { enabled: (E.mileage_rate ?? 0) > 0 };
      return idOf(await api.post('/api/v1/expenses/policies', {
        name: `${company} expense policy`, description: 'Created during setup with KINI.', is_active: true,
        applies_to: { everyone: true },
        rules: {
          mileage_rate: E.mileage_rate ?? 0, receipt_required_over: E.receipt_over ?? 0, auto_approve_under: E.auto_approve_under ?? 0,
          escalate_over: E.escalate_over ?? null, submit_within_days: E.submit_within_days ?? null,
          enforcement: E.enforcement ?? 'flag', categories,
        },
      }));
    } });
  }


  // ── HRMS ───────────────────────────────────────────────────────────────────
  // Each job is one ordinary HRMS call, the same endpoint the matching Settings page uses, so every
  // write keeps its own validation, tenant scoping and RBAC. The order matters: the legal entity comes
  // first because a site hangs off it, and the policy goes last so it is not half-written if an earlier
  // job is refused.

  if (asked('hr_org') && a.hr_org) {
    const O = a.hr_org;
    const entityName = (O.entity_name ?? '').trim() || company;
    jobs.push({ id: 'hr.entity', group: 'Registering your company', run: async () => {
      const r = await api.post('/api/v1/hrms/entities', {
        name: entityName,
        ...(O.pan?.trim() ? { pan: O.pan.trim().toUpperCase() } : {}),
        ...(O.gstin?.trim() ? { gstin: O.gstin.trim().toUpperCase() } : {}),
      });
      return idOf(r);
    } });

    (O.sites ?? []).filter((x) => x.name?.trim()).forEach((site) => {
      jobs.push({ id: `hr.site.${slug(site.name)}`, group: 'Adding your sites', run: async (refs) => {
        // A site must belong to an entity. If the entity job was refused there is nothing to attach to,
        // so this says why rather than posting a request the server would reject for a missing id.
        const entity_id = refs['hr.entity'];
        if (!entity_id) throw new Error('The company record was not created, so its sites could not be added');
        const r = await api.post('/api/v1/hrms/locations', {
          entity_id, name: site.name.trim(), state: (site.state ?? '').trim(), city: (site.city ?? '').trim(),
          metro: site.metro === true,
        });
        return idOf(r);
      } });
    });

    (O.departments ?? []).filter((d) => d.enabled !== false && d.name?.trim()).forEach((d) => {
      jobs.push({ id: `hr.dept.${slug(d.name)}`, group: 'Setting up your departments', run: async () => {
        await api.post('/api/v1/hrms/departments', { name: d.name.trim() });
      } });
    });

    (O.designations ?? []).filter((d) => d.enabled !== false && d.name?.trim()).forEach((d) => {
      jobs.push({ id: `hr.desig.${slug(d.name)}`, group: 'Setting up your job titles', run: async () => {
        await api.post('/api/v1/hrms/designations', {
          name: d.name.trim(), ...(d.grade?.trim() ? { grade: d.grade.trim() } : {}),
        });
      } });
    });

    if (O.code_prefix?.trim()) {
      jobs.push({ id: 'hr.code_prefix', group: 'Numbering your employees', run: async () => {
        await api.put('/api/v1/hrms/settings/employee_code_prefix', { value: O.code_prefix!.trim() });
      } });
    }
  }

  if (asked('hr_time') && a.hr_time) {
    const Tm = a.hr_time;
    (Tm.shifts ?? []).filter((x) => x.enabled !== false && x.name?.trim() && x.start && x.end).forEach((sh) => {
      jobs.push({ id: `hr.shift.${slug(sh.name)}`, group: 'Setting up your shifts', run: async () => {
        await api.post('/api/v1/hrms/time/shifts', {
          name: sh.name.trim(), start: sh.start, end: sh.end,
          break_minutes: sh.break_minutes ?? 30,
          ...(Tm.grace_minutes !== undefined ? { grace_minutes: Tm.grace_minutes } : {}),
        });
      } });
    });

    (Tm.leave_types ?? []).filter((l) => l.enabled !== false && l.code?.trim() && l.name?.trim()).forEach((l) => {
      jobs.push({ id: `hr.leave.${slug(l.code)}`, group: 'Setting up your leave policy', run: async () => {
        await api.post('/api/v1/hrms/time/leave-types', {
          name: l.name.trim(), code: l.code.trim().toUpperCase(), paid: l.paid !== false,
          audience: l.audience ?? 'all',
          // The server's accrual object; `annual` is how many days a year the mode hands out.
          // `accrual` is { mode, days, afterMonths } and ALL THREE are required (leaveTypeCreate on the
          // server). `days` is what one accrual period grants: a yearly mode hands out the whole annual
          // entitlement at once, a monthly one a twelfth of it.
          accrual: {
            mode: l.accrual ?? 'monthly',
            days: l.paid === false ? 0 : (l.accrual === 'monthly' ? Math.round(((l.annual ?? 0) / 12) * 100) / 100 : (l.annual ?? 0)),
            afterMonths: 0,
          },
          carry_forward: { allowed: l.carry_forward === true, maxDays: l.carry_forward === true ? (l.annual ?? 0) : 0, expiryMonths: 12 },
          encashment: { allowed: false, maxDays: 0, onExit: false },
        });
      } });
    });

    const holidays = (Tm.holidays ?? []).filter((h) => h.date && h.name?.trim());
    if (holidays.length) {
      jobs.push({ id: 'hr.holidays', group: 'Adding your holiday list', run: async () => {
        const year = Number((holidays[0].date ?? '').slice(0, 4)) || new Date().getFullYear();
        await api.post('/api/v1/hrms/time/holiday-lists', {
          name: `${year} holidays`, state: (Tm.holiday_state ?? '').trim() || 'All India', year,
          holidays: holidays.map((h) => ({ date: h.date, name: h.name.trim(), optional: false })),
        });
      } });
    }
  }

  if (asked('hr_payroll') && a.hr_payroll) {
    const P = a.hr_payroll;
    const components = (P.components ?? []).filter((c) => c.enabled !== false && c.name?.trim() && c.of_ctc_pct > 0);
    if (components.length) {
      jobs.push({ id: 'hr.structure', group: 'Building your salary structure', run: async () => {
        await api.post('/api/v1/hrms/payroll/structures', {
          name: 'Standard', description: 'Created during setup. Edit it in Payroll → Structures.',
          effective_from: `${new Date().getFullYear()}-04-01`,
          // A component carries a `code` (required) and `calc` as an OBJECT — { type, value } with a type the
          // server's CALC_TYPES allows. `pct_ctc` is the percentage-of-cost-to-company one the step collects.
          // The flags default sensibly: an earning is taxable, prorated by loss-of-pay days, and shown on the
          // payslip; Basic additionally counts as wages for the Labour Codes 50% rule.
          components: components.map((c) => {
            const basic = /^basic/i.test(c.name.trim());
            return {
              code: componentCode(c.name),
              name: c.name.trim(),
              kind: c.kind,
              calc: { type: 'pct_ctc', value: c.of_ctc_pct },
              isWage: basic,
              taxable: c.kind === 'earning',
              pfApplicable: basic,
              esiApplicable: c.kind === 'earning',
              prorate: true,
              showInPayslip: true,
            };
          }),
        });
      } });
    }
    if (P.overtime_multiplier !== undefined) {
      jobs.push({ id: 'hr.overtime', group: 'Setting your overtime rate', run: async () => {
        await api.put('/api/v1/hrms/payroll/settings/payroll', {
          // Every field here is required by overtimeRuleSchema, and `appliesTo` takes EMPLOYMENT TYPES —
          // 'all' is not one of them. The defaults are the Labour Codes' own: a 144-hour quarterly cap, and
          // a 26-day divisor for the ordinary hourly rate.
          overtime_rule: {
            name: 'Standard overtime',
            rateMultiplier: P.overtime_multiplier,
            quarterlyCapHours: 144,
            requiresConsent: true,
            minMinutes: 30,
            rateDivisor: 26,
            womenNightConsent: true,
            appliesTo: ['permanent', 'fixed_term', 'contract', 'daily_wage'],
          },
        });
      } });
    }
  }

  if (asked('hr_lifecycle') && a.hr_lifecycle) {
    for (const t of (a.hr_lifecycle.letter_templates ?? []).filter(Boolean)) {
      jobs.push({ id: `hr.letter.${slug(t)}`, group: 'Preparing your letter templates', run: async () => {
        await api.post('/api/v1/hrms/lifecycle/letter-templates', {
          type: LETTER_TYPE[t] ?? 'offer',
          name: t,
          body: `${t}\n\nThis template was created during setup. Edit it in Joining & exit → Letters before you issue one.`,
        });
      } });
    }
  }

  if (asked('hr_privacy') && a.hr_privacy?.retain_years) {
    jobs.push({ id: 'hr.retention', group: 'Setting how long records are kept', run: async () => {
      await api.post('/api/v1/hrms/privacy/retention', {
        dataset: 'Employee records',
        keep_years: a.hr_privacy!.retain_years,
        basis: 'Set during setup. Statutory registers must be kept for the period the applicable Act requires.',
        // anonymise, not delete: the payroll and statutory history behind a closed year has to survive
        // an inspection, so the person is de-identified rather than the rows removed.
        action: 'anonymise',
      });
    } });
  }

  // The company policy, last: one row holding everything the steps above decided but no single
  // endpoint owns (see hrDefaultsBody on the server). Written once, from whichever steps were asked.
  const policy = hrPolicy(a, asked);
  if (policy) {
    jobs.push({ id: 'hr.defaults', group: 'Saving your HR policy', run: async () => {
      await api.put('/api/v1/hrms/settings/hr_defaults', { value: policy });
    } });
  }

  if (asked('insights') && m.lead_management) {
    for (const type of (a.insights?.crm ?? []).filter((t) => CRM_TILE_TYPES.includes(t))) {
      const meta = WIDGET_CATALOG.find((w) => w.type === type);
      if (!meta) continue;
      jobs.push({ id: `insight.crm.${type}`, group: 'Arranging your dashboard', run: async () => {
        await api.post('/api/v1/crm/dashboard-layouts/home/pin', { id: `onb-${type}`, widget_type: type, chart_type: meta.defaultChart });
      } });
    }
  }
  if (asked('insights') && canPinFieldTiles(m)) {
    for (const type of (a.insights?.ffm ?? []).filter((t) => FFM_TILE_TYPES.includes(t))) {
      const meta = FFM_WIDGET_CATALOG.find((w) => w.type === type);
      if (!meta) continue;
      jobs.push({ id: `insight.ffm.${type}`, group: 'Arranging your dashboard', run: async () => {
        await api.post('/api/v1/crm/dashboard-layouts/ffm/pin', { id: `onb-${type}`, widget_type: type, chart_type: meta.defaultChart });
      } });
    }
  }
  return jobs;
}

export interface RunProgress { group: string; done: number; total: number; failed: Array<{ id: string; group: string; error: string }> }

/**
 * Run the plan, skipping whatever the ledger says already succeeded. One failure does not stop the rest:
 * a client whose expense policy was refused should still get their lead form, and is told exactly which
 * part needs another look.
 */
export async function runJobs(
  jobs: Job[],
  applied: Record<string, AppliedEntry>,
  onProgress: (p: RunProgress) => void,
): Promise<RunProgress> {
  const refs: Record<string, string> = {};
  for (const [id, entry] of Object.entries(applied)) if (entry?.ok && entry.ref) refs[id] = entry.ref;
  const progress: RunProgress = { group: '', done: 0, total: jobs.length, failed: [] };
  for (const job of jobs) {
    progress.group = job.group;
    onProgress({ ...progress });
    if (applied[job.id]?.ok) { progress.done++; continue; }
    try {
      const ref = await job.run(refs);
      if (ref) refs[job.id] = ref;
      await onboardingApi.applied(job.id, true, ref ? { ref } : {}).catch(() => undefined);
    } catch (e) {
      const error = onboardingError(e, 'This step could not be completed');
      progress.failed.push({ id: job.id, group: job.group, error });
      await onboardingApi.applied(job.id, false, { detail: error }).catch(() => undefined);
    }
    progress.done++;
    onProgress({ ...progress });
  }
  return progress;
}
