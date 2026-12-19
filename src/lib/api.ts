import * as demo from './demoMocks';
import { isUUID } from './utils';
import { getStoredProjectKey, setStoredProjectKey, DEFAULT_PROJECT } from './projects';
import { SwrStore, TtlCache, type KvStore } from './apiCache';
import { isCityAwareCrmPath } from './cityScope';

export function resolveApiUrl(): string {
  const url = process.env.NEXT_PUBLIC_API_URL;
  if (url) return url;
  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    const isLocal = host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local');
    if (!isLocal) {
      // eslint-disable-next-line no-console
      console.error(
        '[kinematic] NEXT_PUBLIC_API_URL is not set. Falling back to http://localhost:4000 — ' +
        'this will NOT work outside local development. Set the env var in your deployment.'
      );
    }
  }
  return 'http://localhost:4000';
}

const API_URL = resolveApiUrl();

/** The legacy fixed demo token, or a signed demo session from /auth/demo-session (issuer
 *  'kinematic-demo'). Only decides which mocks to serve; the backend verifies the signature. */
function isDemoToken(token: string | null | undefined): boolean {
  if (!token) return false;
  if (token === 'demo-token-jwt-placeholder') return true;
  try {
    const p = token.split('.')[1];
    return JSON.parse(atob(p.replace(/-/g, '+').replace(/_/g, '/'))).iss === 'kinematic-demo';
  } catch { return false; }
}

// Super-admin "Login as client": when set, every request is scoped to this
// client's org + client_id (the backend honours X-Org-Id for super_admin).
// Persisted in localStorage so it survives reloads; cleared on "Exit".
export type ActingAs = { org_id?: string; client_id?: string; name?: string; token?: string; modules?: string[]; staging?: boolean; project?: string };
export function getActingAs(): ActingAs | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem('kinematic_acting_as');
    return raw ? (JSON.parse(raw) as ActingAs) : null;
  } catch { return null; }
}
export function setActingAs(v: ActingAs | null) {
  if (typeof window === 'undefined') return;
  try {
    if (v) window.localStorage.setItem('kinematic_acting_as', JSON.stringify(v));
    else window.localStorage.removeItem('kinematic_acting_as');
  } catch { /* ignore */ }
}

// Write paths a read-only account may still call — session ops (login, refresh,
// logout, change own password, project lookup) and the login-as/impersonate
// view-switch that lets a cross-tenant viewer move between clients. Mirrors the
// backend read-only guard's allowlist.
function isReadOnlyAllowedPath(path: string): boolean {
  const p = path.split('?')[0];
  if (p.startsWith('/api/v1/auth/')) return true;
  return /^\/api\/v1\/clients\/[^/]+\/(login-as|impersonate)$/.test(p);
}

// Master-admin user impersonation ("Viewing as <user>"): when set, every API
// request carries `X-Impersonate-User-Id` so the backend swaps the effective
// user to the target — /auth/me (and everything else) then returns the TARGET
// user, so the whole dashboard reflects them. The backend gates this to the
// REAL caller being the master admin (s@kinematicapp.com); a non-master sending
// the header is simply ignored. Persisted in localStorage so it survives
// reloads; cleared on "Exit impersonation".
export type ImpersonateUser = { id: string; name?: string; email?: string; org_id?: string; client_id?: string; project?: string; read_only?: boolean };
export function getImpersonateUser(): ImpersonateUser | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem('kinematic_impersonate_user');
    return raw ? (JSON.parse(raw) as ImpersonateUser) : null;
  } catch { return null; }
}
// Low-level persistence of the "who am I viewing as" record (drives the banner).
// Prefer startImpersonation / stopImpersonation, which also swap the session
// token + project so cross-project targets (e.g. an SRS user in the `default`
// project) resolve their real, role-scoped dashboard.
export function setImpersonateUser(v: ImpersonateUser | null) {
  if (typeof window === 'undefined') return;
  try {
    if (v) window.localStorage.setItem('kinematic_impersonate_user', JSON.stringify(v));
    else window.localStorage.removeItem('kinematic_impersonate_user');
  } catch { /* ignore */ }
}

// Backup of the master admin's OWN project key, so Exit restores their session
// to the right Supabase project (they live in `kinematic`, but they may have
// just been viewing an SRS user in `default`).
const IMPERSONATE_PREV_PROJECT = 'kinematic_impersonate_prev_project';

/**
 * Begin a master-admin impersonation session from a minted target token.
 * The token (signed with the TARGET's project key, `sub` = target user) becomes
 * the bearer, the session routes to the target's Supabase project, and
 * X-Org-Id/X-Client-Id scope to the target's org — so the whole dashboard loads
 * as that user. Caller should reload immediately after.
 */
export function startImpersonation(payload: { token: string; project?: string | null; user: ImpersonateUser }) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(IMPERSONATE_PREV_PROJECT, getStoredProjectKey() ?? '');
    setStoredProjectKey(payload.project ?? null);
    setActingAs({
      token: payload.token,
      org_id: payload.user.org_id,
      client_id: payload.user.client_id ?? undefined,
      name: payload.user.name,
      project: payload.project ?? undefined,
    });
    setImpersonateUser({ ...payload.user, project: payload.project ?? undefined });
  } catch { /* ignore */ }
  api.clearCache();
}

/** End impersonation: drop the minted token/scope and restore the master
 *  admin's own project. Caller should reload immediately after. */
export function stopImpersonation() {
  if (typeof window === 'undefined') return;
  try {
    const prev = window.localStorage.getItem(IMPERSONATE_PREV_PROJECT);
    setActingAs(null);
    setImpersonateUser(null);
    setStoredProjectKey(prev && prev.length ? prev : null);
    window.localStorage.removeItem(IMPERSONATE_PREV_PROJECT);
  } catch { /* ignore */ }
  api.clearCache();
}

/**
 * The client the next request is scoped to when the caller names none (what request() sends as X-Client-Id):
 * the client a super-admin is acting as, else the header picker's selection — unless the org hides the picker.
 * Null = org-wide.
 */
export function getRequestClientId(): string | null {
  if (typeof window === 'undefined') return null;
  const acting = getActingAs()?.client_id;
  if (acting) return acting;
  try {
    // Orgs that hide the global client filter (ui.hide_client_filter) must NOT carry a client scope — the
    // picker is gone, so a previously-stored selection would otherwise keep silently scoping every request
    // to one (possibly empty) client. Skip it entirely; the admin sees the full org.
    const hideFilter = window.localStorage.getItem('kinematic_hide_client_filter') === '1';
    const sel = hideFilter ? null : window.localStorage.getItem('kinematic_selected_client');
    return sel && isUUID(sel) ? sel : null;
  } catch { return null; }
}

/**
 * Forget which tenant, city and "acting as" view this browser was scoped to. Called on sign-out: left behind,
 * the previous person's client / city would scope the next person's requests, and a super-admin's
 * impersonation token (which getToken() prefers over the real one) would authenticate them.
 */
export function clearRequestScope(): void {
  if (typeof window === 'undefined') return;
  [
    'kinematic_acting_as', 'kinematic_impersonate_user', IMPERSONATE_PREV_PROJECT,
    'kinematic_selected_client', 'kinematic_hide_client_filter', 'kinematic_selected_city',
  ].forEach((k) => { try { window.localStorage.removeItem(k); } catch { /* ignore */ } });
}

// In-memory GET cache + localStorage stale-while-revalidate + in-flight dedupe.
// - Successful GETs are cached in memory for `GET_CACHE_TTL_MS` (60s)
// - Small successful GETs are also persisted to localStorage (bounded, see
//   apiCache.ts) so a reload can paint instantly with last-known data while a
//   background refresh runs (SWR)
// - Concurrent identical GETs share one network call
// - Mutations (POST/PUT/PATCH/DELETE) clear both caches
const GET_CACHE_TTL_MS = 60_000;

// Per-endpoint TTL overrides. Static-ish lookup data (cities, zones, SKUs,
// org settings, modules) changes rarely; analytics changes more often than
// list views. Pattern is matched in order; first hit wins.
const TTL_OVERRIDES: Array<[RegExp, number]> = [
  // Master data — long TTL, doesn't change inside a session
  [/^\/api\/v1\/misc\/(cities|zones|states)\b/,  10 * 60_000],
  [/^\/api\/v1\/(cities|zones)\b/,                10 * 60_000],
  [/^\/api\/v1\/skus\b/,                           5 * 60_000],
  [/^\/api\/v1\/crm\/(lead-sources|territories|products|email-templates|whatsapp-templates|automations|assignment-rules|custom-fields|settings)\b/, 5 * 60_000],
  // Analytics — backend already caches 60s, mirror on the client
  [/^\/api\/v1\/crm\/analytics\b/,                       60_000],
  [/^\/api\/v1\/analytics\b/,                            60_000],
  // Live ops — keep short
  [/^\/api\/v1\/live-tracking\b/,                        15_000],
];

// The CRM city-scope whitelist + isCityAwareCrmPath live in ./cityScope so the
// routing contract can be unit-tested in isolation (see e2e/city-scope.spec.ts).

function ttlFor(path: string): number {
  for (const [re, ttl] of TTL_OVERRIDES) if (re.test(path)) return ttl;
  return GET_CACHE_TTL_MS;
}

// Bounded caches (see apiCache.ts): expired/overflowing entries are dropped, and only small responses
// are mirrored to localStorage under a fixed budget.
const responseCache = new TtlCache<unknown>();
const swr = new SwrStore((): KvStore | null => {
  if (typeof window === 'undefined') return null;
  try { return window.localStorage; } catch { return null; } // blocked / private mode
});
const inFlight = new Map<string, Promise<unknown>>();
// Bumped by dropAllCaches() (sign-out). A GET that started before the bump must not write its answer into the
// caches afterwards — it would put the previous person's data straight back after it was wiped.
let cacheGeneration = 0;

// ── Request resilience ──────────────────────────────────────────────────────
// A hung upstream (a brief auth/DB blip, an ECS task restart, a Spot reclaim)
// used to make every fetch hang until the ALB's 60s idle cutoff — freezing the
// dashboard and making a refresh appear to "not load" because the bootstrap
// call never resolves. These helpers bound each request in time and retry
// transient, idempotent (GET) failures so a blip degrades into a short retry
// instead of an indefinite freeze.
const REQUEST_TIMEOUT_MS = 25_000; // per attempt; below the ALB 60s idle cutoff
const REFRESH_TIMEOUT_MS = 15_000; // token refresh — GoTrue's own deadline is ~10s
const MAX_GET_ATTEMPTS = 3;        // 1 initial + 2 retries for GETs only
/** CSV exports can stream up to ~10k rows; give them far longer than a normal call. */
export const EXPORT_TIMEOUT_MS = 180_000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
// Exponential backoff with jitter: ~300ms, ~700ms.
const retryBackoffMs = (attempt: number) => Math.round(300 * Math.pow(2, attempt - 1) * (0.75 + Math.random() * 0.5));

// fetch() that aborts after `timeoutMs`, mapping the abort to a clear timeout
// error and forwarding a caller-supplied AbortSignal. A timed-out or
// network-failed request throws (rather than hanging), so callers can retry or
// surface it instead of the UI waiting forever.
async function fetchWithTimeout(input: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const callerSignal = init.signal as AbortSignal | undefined;
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort();
    else callerSignal.addEventListener('abort', () => controller.abort(), { once: true });
  }
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (e: unknown) {
    if (e instanceof DOMException && e.name === 'AbortError') {
      const err = new Error('Request timed out — the server took too long to respond. Please try again.');
      (err as Error & { isTimeout?: boolean }).isTimeout = true;
      throw err;
    }
    (e as Error & { isNetworkError?: boolean }).isNetworkError = true;
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// Transient upstream states worth a quick retry (ALB/gateway couldn't reach a
// healthy task): bad gateway / unavailable / gateway timeout.
const isTransientStatus = (status: number) => status === 502 || status === 503 || status === 504;

// Backend errors come back as `{ success:false, error:{ code, message } }` but
// some older handlers use a flat `{ error: "msg" }` or `{ message }`. Pull a
// human string out of any of these shapes (a naive `data.error` would render
// "[object Object]" for the nested form).
export function extractApiError(data: any): string {
  if (!data || typeof data !== 'object') return 'Request failed';
  const e = data.error;
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object' && typeof e.message === 'string') return e.message;
  if (typeof data.message === 'string') return data.message;
  return 'Request failed';
}

/** An Error that also carries the HTTP status, so callers can tell a 400 from a 403 without parsing the message.
 *  `body` is the parsed JSON error payload when the server sent one (e.g. a 409 { code, existing } for a duplicate),
 *  so a caller can branch on a machine-readable `code` instead of string-matching the message. */
export type ApiError = Error & { status?: number; body?: unknown };

/** `{ success, data }` → data; anything else as it is. */
const unwrapData = <T,>(r: unknown): T => {
  const o = r as { data?: T } | null;
  return (o && typeof o === 'object' && 'data' in o ? o.data : r) as T;
};

/** One of a client's admins (Client Management → Admins). */
export interface ClientAdmin {
  id: string;
  name: string | null;
  email: string | null;
  mobile: string | null;
  role: string | null;
  is_active: boolean;
  created_at: string | null;
  /** The client's own contact login, created with the client. */
  is_primary: boolean;
  /** False when the admin is bound to the client but stored in another org, so it cannot see the client's data. */
  in_client_org: boolean;
}

/** One chosen recipient of a client's welcome email. `name` greets them by name. */
export interface WelcomeRecipient { email: string; name?: string | null }

/** What POST /clients/:id/send-welcome reports back, one row per recipient. */
export interface WelcomeSendResponse {
  /** Every recipient, comma-joined — handy for a one-line confirmation. */
  to: string;
  recipients: Array<{ to: string; status: 'sent' | 'failed'; error?: string | null }>;
  /** The standing team copy the server added (empty when it was already a recipient). */
  cc: string[];
  failed: string[];
  sent: boolean;
  live: boolean;
}

export interface ClientAdminsResponse {
  admins: ClientAdmin[];
  /** The project that holds the client's users. */
  project: string;
  seats: { allocated: number | null; active: number };
}

/** An existing login that could be made one of this client's admins. */
export interface ClientAdminCandidate {
  id: string;
  name: string | null;
  email: string | null;
  mobile: string | null;
  /** What they are today — a supervisor, a field executive, and so on. */
  role: string | null;
  /** False for an unbound login in the client's org; promoting it also binds it to the client. */
  in_client: boolean;
}

/**
 * Roles an admin can be put back to. Mirrors DEMOTABLE_ROLES on the server, which refuses every
 * admin-tier role — that refusal is the real guard; this list only decides what the chooser offers.
 */
export const DEMOTABLE_ROLES = ['supervisor', 'city_manager', 'sub_admin', 'executive', 'field_executive', 'hr'] as const;
export type DemotableRole = (typeof DEMOTABLE_ROLES)[number];

export interface ClientDocument {
  id: string;
  name: string;
  file_name: string;
  content_type: string | null;
  size_bytes: number | null;
  bucket: string;
  path: string;
  uploaded_by: string | null;
  created_at: string;
}
const httpError = (message: string, status: number, body?: unknown): ApiError => Object.assign(new Error(message), { status, body });

/** A unique Idempotency-Key for a POST that must be a safe no-op on retry
 *  (closing-stock save, collection-target save). Prefers crypto.randomUUID,
 *  falling back to a timestamp+random string where it isn't available. */
function genIdempotencyKey(): string {
  try {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  } catch { /* ignore */ }
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// ── Attendance rules (per client) + monthly summary ─────────────────────────
// Mirror GET/PATCH /org-settings/attendance-rules and GET /attendance/summary.
export interface AttendanceRules {
  shift_start: string;            // "HH:MM" 24h, IST
  shift_end: string;
  grace_minutes: number;
  weekly_off: number[];           // 0 = Sunday .. 6 = Saturday
  allow_offline_checkin: boolean;
  /** Reps must take a selfie to check in / out (server default true). Absent from a server that predates the rule. */
  selfie_required?: boolean;
  /** Reps check in before and out after every form they fill (server default false). Absent from an older server. */
  form_checkin_required?: boolean;
  /** Reps are asked how they are travelling (two-wheeler, car, public transport…) at check-in (server default false).
   *  Absent from a server that predates the rule — the switch then does not show and is never sent. */
  track_transport_mode?: boolean;
}
export interface AttendanceRulesPayload {
  /** True once the client has saved an `attendance_rules` object at all. */
  configured: boolean;
  rules: AttendanceRules;
  defaults: AttendanceRules;
  bounds: { grace_minutes: { min: number; max: number } };
}
/** Present on an attendance record only when the client has configured rules. */
export interface AttendanceLate { is_late: boolean; minutes_late: number }

// ── Distance travelled in a day (GET /attendance/travel) ─────────────────────
// Travel between check-in, each form visit and check-out. Time spent AT a form is not travel, so it is not in a leg.
export type AttendanceTravelMethod = 'gps_trail' | 'straight_line' | 'mixed' | 'none';
export interface AttendanceTravelPoint {
  kind: 'checkin' | 'form_checkout' | 'form_checkin' | 'checkout' | 'now';
  at: string;
  /** null when that point has no coordinates (the leg then counts 0 km). */
  lat: number | null;
  lng: number | null;
  label: string;
  /** Place name the SERVER reverse-geocoded for this point (consistent, English/India); absent on older backends. */
  place?: string | null;
}
export interface AttendanceTravelLeg {
  index: number;
  km: number;
  method: Exclude<AttendanceTravelMethod, 'mixed'>;
  from: AttendanceTravelPoint;
  to: AttendanceTravelPoint;
}
export interface AttendanceTravelStop {
  submission_id: string;
  label: string;
  /** The outlet / customer the visit was logged at; null when the submission names none. */
  customer_name: string | null;
  check_in_at: string;
  check_out_at: string;
  minutes: number;
}
export interface AttendanceTravel {
  date: string;
  user_id: string;
  /** null = no attendance that day: nothing to measure (total 0, no legs). */
  attendance_id: string | null;
  started_at: string | null;
  ended_at: string | null;
  /** True while the shift is still open: the last leg runs to "now" and the total can still grow. */
  in_progress: boolean;
  total_km: number;
  method: AttendanceTravelMethod;
  legs: AttendanceTravelLeg[];
  stops: AttendanceTravelStop[];
  points_used: number;
  points_excluded: number;
}
// ── Daily travel report (GET /attendance/daily-report[/team]) ────────────────
// One person's day in one answer: shift, mode of transport, travel legs (as /attendance/travel), customer visits,
// halts (stops away from a customer) and the thinned GPS route. The team call is the same day for everyone.
/** A customer visit: form check-in .. check-out. lat/lng = the form check-in point (null when the form had none). */
export interface DailyReportVisit {
  submission_id: string;
  label: string;
  /** The outlet / customer the visit was logged at; null when the submission names none. */
  customer_name: string | null;
  arrival_at: string;
  departure_at: string;
  minutes: number;
  lat: number | null;
  lng: number | null;
  /** Server-resolved place name of the visit point (absent on older backends). */
  place?: string | null;
}
/** A halt: the person stayed within ~100 m for the minimum halt time away from a customer. lat/lng = centroid. */
export interface DailyReportHalt {
  index: number;
  start_at: string;
  end_at: string;
  minutes: number;
  lat: number;
  lng: number;
  /** How many GPS pings the halt is made of. */
  points: number;
  /** Server-resolved place name of the halt centroid (absent on older backends). */
  place?: string | null;
}
export interface DailyReportRoutePoint { lat: number; lng: number; at: string }
export interface DailyReport {
  date: string;
  user: { id: string; name: string; employee_id?: string | null; role?: string | null };
  shift: {
    /** null = no attendance that day: every list below is empty. */
    attendance_id: string | null;
    checkin_at: string | null;
    checkout_at: string | null;
    total_hours: number | null;
    in_progress: boolean;
    /**
     * Where each punch happened, with the name the server resolved for it. Present only when that
     * punch has a time: a leave placeholder or an open shift has no location for the punch it is
     * missing. The timeline's first and last rows used to borrow their location from the first and
     * last travel leg, so a day with no legs showed neither a coordinate nor a place name.
     */
    checkin_lat?: number | null;
    checkin_lng?: number | null;
    checkin_place?: string | null;
    checkout_lat?: number | null;
    checkout_lng?: number | null;
    checkout_place?: string | null;
  };
  transport: { mode: string | null; label: string | null };
  travel: { total_km: number; method: AttendanceTravelMethod; legs: AttendanceTravelLeg[] };
  visits: DailyReportVisit[];
  halts: DailyReportHalt[];
  /** The usable GPS trail, thinned to at most 600 points (`thinned` = points were dropped to get there). */
  route: { points: DailyReportRoutePoint[]; thinned: boolean };
  summary: { visits: number; visit_minutes: number; halts: number; halt_minutes: number; total_km: number };
  /** The rep's own written account of the day (their "daily travel remark" form). Empty when none was filed. */
  remarks: DailyReportRemark[];
  /**
   * What the vehicle itself says, when the rep recorded a daily odometer trip: opening / closing km, the
   * photo of each reading and the device's fix beside it. `total_km` above is measured from the GPS trail;
   * this is the figure the travel claim is paid on, so the two are shown side by side.
   *
   * null on a day with no reading, and absent altogether on an older backend.
   */
  odometer?: DailyReportOdometer | null;
}
/** The day's odometer trip as the report carries it. Photo URLs are short-lived signed links. */
export interface DailyReportOdometer {
  claim_id: string;
  claim_status: string;
  vehicle_type: string | null;
  opening_km: number | null;
  closing_km: number | null;
  distance_km: number | null;
  start_photo_url: string | null;
  end_photo_url: string | null;
  start_lat: number | null;
  start_lng: number | null;
  start_at: string | null;
  end_lat: number | null;
  end_lng: number | null;
  end_at: string | null;
}
/** One answer of a remark form, already printable. */
export interface DailyReportRemarkAnswer { label: string; value: string }
/** One "daily travel remark" submission, as the daily report carries it. */
export interface DailyReportRemark {
  submission_id: string;
  form_id: string | null;
  form_title: string | null;
  ref_no: string | null;
  submitted_at: string | null;
  answers: DailyReportRemarkAnswer[];
}
export interface DailyReportTeamRow {
  user_id: string;
  name: string;
  employee_id?: string | null;
  checkin_at: string | null;
  checkout_at: string | null;
  total_hours: number | null;
  mode: string | null;
  label: string | null;
  total_km: number;
  visits: number;
  visit_minutes: number;
  halts: number;
  halt_minutes: number;
  /**
   * Where each punch happened, with the name the server resolved. The team row carried times, hours
   * and counts but no location, so the table and its CSV could report 29.8 km travelled without
   * saying where from or to. A check-out location appears only once the person has checked out.
   */
  checkin_lat?: number | null;
  checkin_lng?: number | null;
  checkin_place?: string | null;
  checkout_lat?: number | null;
  checkout_lng?: number | null;
  checkout_place?: string | null;
  /** The day's odometer reading, when the rep recorded one. Absent on an older backend. */
  opening_km?: number | null;
  closing_km?: number | null;
  odometer_km?: number | null;
}
export interface DailyReportTeam { date: string; rows: DailyReportTeamRow[] }

export interface AttendanceSummaryRow {
  user_id: string;
  name: string;
  working_days: number;
  present: number;
  late: number;                   // a subset of `present`
  half_day: number;
  on_leave: number;
  absent: number;
}
export interface AttendanceSummaryPayload {
  from: string;
  to: string;
  working_days: number;
  rows: AttendanceSummaryRow[];
}

// ── Distribution: Order entry (dashboard cart) types ───────────────────────
// Mirror the /distribution/orders catalogue + preview + create contracts so the
// order-booking cart page (dashboard/distribution/orders/new) is typed end-to-end.
export interface OrderCredit {
  credit_limit: number | null;
  current_balance: number;
  order_value: number;
  projected_balance: number;
  available: number | null;
  utilization_pct: number | null;
  status: 'na' | 'ok' | 'warning' | 'exceeded';
}
export interface OrderCatalogueItem {
  sku_id: string;
  sku_name: string | null;
  sku_code: string | null;
  category: string | null;
  uom: string;
  pack_size: number;
  mrp: number;
  base_price: number;
  min_qty: number | null;
  max_qty: number | null;
  gst_rate: number;
}
export interface OrderCatalogue {
  items: OrderCatalogueItem[];
  price_list_id: string | null;
  price_list_version: number | null;
  customer_class: string | null;
  credit: OrderCredit;
}
export interface OrderPreviewLine {
  sku_id: string;
  sku_name: string;
  qty: number;
  uom: string;
  unit_price: number;
  mrp: number;
  discount_pct: number;
  discount_amt: number;
  is_free_good: boolean;
  taxable_value: number;
  gst_rate: number;
  total: number;
  line_no: number;
}
export interface OrderTotals {
  subtotal: number;
  discount_total: number;
  taxable_value: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
  round_off: number;
  grand_total: number;
}
export interface OrderPreview {
  lines: OrderPreviewLine[];
  applied_schemes: unknown[];
  totals: OrderTotals;
  scheme_total: number;
  price_list_version: number | null;
  intra_state: boolean;
  credit: OrderCredit;
}
export interface OrderCartLineInput { sku_id: string; qty: number; uom?: string }
// Ad-hoc custom line: a typed product name + manual price + qty + GST%, not from
// the catalogue. Custom-order-enabled clients only (Vanrakshak). The backend
// applies GST and stores these as order_items with sku_id=null, is_custom=true.
export interface OrderCustomLineInput {
  product_name: string;
  qty: number;
  unit_price: number;
  gst_rate: number;
}
export interface OrderCartInput {
  // Either an outlet (beat model) or a distributor (dealer-direct model), OR a
  // typed dealer name (custom-order clients). The backend refines that at least
  // one is present.
  outlet_id?: string;
  distributor_id?: string;
  // Dealer typed by name instead of picking a distributor (custom-order clients
  // only); the backend reuses/creates a distributor of that name.
  dealer_name?: string;
  // Admin/dashboard only: assign the order to a field user. Ignored by the
  // backend for a field_executive (who always books in their own name).
  salesman_id?: string;
  items: OrderCartLineInput[];
  // Ad-hoc custom lines (custom-order clients only), merged with `items`.
  custom_items?: OrderCustomLineInput[];
  notes?: string;
  client_total?: number;
}

// ── Forms: a field executive's own submissions ──────────────────────────────
// Mirror GET /forms/submissions (list), /forms/submissions/:id (detail) and
// /forms/submissions/:id/export. Photo URLs in detail/export are already signed
// by the backend (1h for detail, 7d for export).
/** One row in the "my submissions" list. */
export interface FormSubmissionRow {
  id: string;
  /** Unique reference of the filled form, e.g. "SRPR2627-1" (absent on older rows). */
  ref_no?: string | null;
  submitted_at: string;
  template_id?: string | null;
  outlet_name?: string | null;
  address?: string | null;
  check_in_at?: string | null;
  check_out_at?: string | null;
  /** The joined form title (builder_forms:template_id(title)). */
  builder_forms?: { title?: string | null } | null;
}
export interface FormSubmissionsPagination { page: number; limit: number; total: number; totalPages: number }
export interface FormSubmissionsResult {
  success: boolean;
  data: { data: FormSubmissionRow[]; pagination: FormSubmissionsPagination };
}
/** A signed photo reference: the stored url + a short-lived signed link (null when signing failed). */
export interface SignedPhoto { url: string; signed: string | null }
/** One answer in the export payload (sorted by sort_order). */
export interface FormSubmissionExportAnswer {
  field_id: string | null;
  label: string | null;
  type: string | null;
  sort_order: number | null;
  value: string | number | boolean | null;
  gps?: string | null;
  photos: SignedPhoto[];
}
export interface FormSubmissionExport {
  submission_id: string;
  ref_no: string | null;
  form_title: string | null;
  template_id: string | null;
  activity_name: string | null;
  account_name: string | null;
  submitter: { id: string | null; name: string | null; employee_id: string | null };
  submitted_at: string | null;
  outlet_name: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  check_in_at: string | null;
  check_out_at: string | null;
  answers: FormSubmissionExportAnswer[];
  photos: SignedPhoto[];
  exported_at: string;
  signed_url_ttl_seconds: number;
}

// ── DPDP compliance: per-client retention config + rep self-service DSR ────
// Mirrors services/crm/retentionConfig.service.ts and
// services/crm/dsrSelfService.service.ts in the Kinematic backend exactly —
// both routes answer with the bare object (no {success,data} envelope).
export type RetentionPreset = '90d' | '1yr' | '3yr' | 'custom' | 'contract_end';
export interface RetentionCategoryConfig {
  preset: RetentionPreset;
  /** Only meaningful when preset === 'custom'. Days, 1-3650. */
  custom_days?: number | null;
}
export type RetentionCategory = 'leads' | 'gps' | 'selfie' | 'voice';
export interface RetentionConfig {
  /** When true, the purge engine skips every category for this client entirely. */
  legal_hold: boolean;
  leads: RetentionCategoryConfig;
  gps: RetentionCategoryConfig;
  selfie: RetentionCategoryConfig;
  voice: RetentionCategoryConfig;
  updated_at?: string;
  updated_by?: string | null;
}
export interface RetentionConfigResponse { config: RetentionConfig; isDefault: boolean }
/** What a 409 carries when a shortening edit would make rows immediately purge-eligible. */
export interface RetentionConfirmNeeded { error: string; newlyEligible: Partial<Record<RetentionCategory, number>> }

export type DsrRequestType = 'correction' | 'erasure';
export type DsrRequestStatus = 'open' | 'in_progress' | 'resolved' | 'rejected';
export interface DsrRequest {
  id: string;
  org_id: string;
  client_id: string | null;
  requested_by: string;
  request_type: DsrRequestType;
  details: string;
  status: DsrRequestStatus;
  resolved_by: string | null;
  resolved_at: string | null;
  resolution_note: string | null;
  created_at: string;
  updated_at: string;
}
/** Live export of a rep's own data — GET /crm/dsr/export. Row shapes are whatever
 *  the backend selected (display-only here, so left loose rather than duplicated). */
export interface DsrExportBundle {
  generated_at: string;
  leads_owned: Array<Record<string, unknown>>;
  contacts_owned: Array<Record<string, unknown>>;
  location_trail: Array<Record<string, unknown>>;
  visits: Array<Record<string, unknown>>;
  attendance: Array<Record<string, unknown>>;
  call_recordings: Array<Record<string, unknown>>;
  consents: Array<Record<string, unknown>>;
}

class ApiClient {
  private baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  /** Drop everything in the GET cache. Called after every mutating request. */
  clearCache() {
    responseCache.clear();
    swr.clear();
  }

  /**
   * Sign-out: clearCache() plus forget every GET still in flight, so none of them can answer into the caches
   * (memory or localStorage) after the wipe, and a later identical GET cannot join one that started as the
   * previous person. Mutations keep using clearCache().
   */
  dropAllCaches() {
    cacheGeneration++;
    inFlight.clear();
    this.clearCache();
  }

  private getToken(): string | null {
    if (typeof window === 'undefined') return null;
    // "Login as client": the impersonation token (scoped to the client's org)
    // takes over as the bearer for the whole session. The real token stays in
    // localStorage untouched, so Exit restores it instantly.
    const acting = getActingAs();
    if (acting?.token) return acting.token;
    return localStorage.getItem('kinematic_token');
  }

  /** Super-admin "Login as client": mint an impersonation session token scoped
   * to the client's org (backend POST /clients/:id/impersonate). */
  impersonateClient(clientId: string): Promise<any> {
    return this.post(`/api/v1/clients/${clientId}/impersonate`, {});
  }

  /** Super-admin "Login as client" via stored credentials: returns a real
   * session for the client's account (backend POST /clients/:id/login-as). */
  loginAsCredentials(clientId: string, env: 'production' | 'staging' = 'production'): Promise<any> {
    return this.post(`/api/v1/clients/${clientId}/login-as`, { env });
  }

  /** Super-admin: create (or return, if one already exists) a client's
   * staging org, seeded from production config (backend POST
   * /clients/:id/staging). Idempotent — safe to call more than once. */
  createClientStaging(clientId: string): Promise<any> {
    return this.post(`/api/v1/clients/${clientId}/staging`, {});
  }

  /** Super-admin: create a staging org for every visible client that doesn't
   * already have one (backend POST /clients/staging/bulk-create). */
  bulkCreateStaging(): Promise<any> {
    return this.post(`/api/v1/clients/staging/bulk-create`, {});
  }

  /** Is automated per-client project provisioning available on this deployment?
   * Drives whether the "dedicated project" toggle is shown. */
  provisionPreflight(): Promise<{ ok: boolean; reason?: string }> {
    return this.get(`/api/v1/clients/provision/preflight`);
  }

  /** Automated onboarding: create a dedicated Supabase project (separate DB) +
   * org + admin user for a new client and link it into the control plane.
   * The optional idempotency key makes a retried submit a safe no-op. */
  provisionClient(payload: {
    name: string; contact_person?: string; phone?: string; email?: string;
    password?: string; modules?: string[]; region?: string;
  }, idempotencyKey?: string): Promise<any> {
    return this.post(`/api/v1/clients/provision`, payload,
      idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : undefined);
  }

  /** Client Management → Admins: the client's admins (they live in the client's own org / project) and its seats. */
  async listClientAdmins(clientId: string): Promise<ClientAdminsResponse> {
    const r = unwrapData<Partial<ClientAdminsResponse> | null>(await this.get(`/api/v1/clients/${clientId}/admins`, { noCache: true } as RequestInit));
    // Normalised so an unexpected body (an older server, a proxy page) renders as "no admins" instead of crashing the client form.
    const seats = r && typeof r === 'object' && r.seats && typeof r.seats === 'object' ? r.seats : null;
    return {
      admins: r && Array.isArray(r.admins) ? r.admins : [],
      project: r && typeof r.project === 'string' ? r.project : '',
      seats: { allocated: typeof seats?.allocated === 'number' ? seats.allocated : null, active: typeof seats?.active === 'number' ? seats.active : 0 },
    };
  }

  /**
   * Send the client's welcome email to the people chosen in the panel — any of
   * the client's admins, plus addresses typed in by hand. Each recipient gets
   * their own copy greeted by their own name, and the server CCs the Kinematic
   * team mailbox on every welcome. Posting an empty list keeps the original
   * behaviour and sends to the client's contact email.
   */
  async sendClientWelcome(clientId: string, recipients: WelcomeRecipient[] = []): Promise<WelcomeSendResponse> {
    return unwrapData<WelcomeSendResponse>(await this.post(`/api/v1/clients/${clientId}/send-welcome`, { recipients }));
  }

  /** Add an admin to a client. Created in the client's own org (never the caller's), with the client's modules. */
  async addClientAdmin(clientId: string, payload: { name: string; email: string; mobile?: string; password: string }): Promise<ClientAdmin & { project: string }> {
    return unwrapData<ClientAdmin & { project: string }>(await this.post(`/api/v1/clients/${clientId}/admins`, payload));
  }

  /** Move an admin stored in another org (made from Settings → Users) into the client's org, so it can see its data. */
  async moveClientAdminIntoClient(clientId: string, userId: string): Promise<ClientAdmin> {
    return unwrapData<ClientAdmin>(await this.patch(`/api/v1/clients/${clientId}/admins/${userId}`, { move_to_client_org: true }));
  }

  /** Switch one of a client's admins on or off. */
  async setClientAdminActive(clientId: string, userId: string, isActive: boolean): Promise<ClientAdmin> {
    return unwrapData<ClientAdmin>(await this.patch(`/api/v1/clients/${clientId}/admins/${userId}`, { is_active: isActive }));
  }

  /**
   * Existing logins that could be made an admin of this client — its own people and unbound logins in
   * its org. The server never offers another client's user, so the list is safe to show as it comes.
   */
  async listClientAdminCandidates(clientId: string, q?: string): Promise<ClientAdminCandidate[]> {
    const query = q && q.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
    const r = unwrapData<{ candidates?: ClientAdminCandidate[] } | null>(
      await this.get(`/api/v1/clients/${clientId}/admins/candidates${query}`, { noCache: true } as RequestInit),
    );
    return r && Array.isArray(r.candidates) ? r.candidates : [];
  }

  /** Make an existing login one of this client's admins. Their sign-in does not change. */
  async addClientAdminFromUser(clientId: string, userId: string): Promise<ClientAdmin> {
    return unwrapData<ClientAdmin>(await this.post(`/api/v1/clients/${clientId}/admins/from-user`, { user_id: userId }));
  }

  /** Take admin access away but keep the login, putting the person on the role you choose. */
  async demoteClientAdmin(clientId: string, userId: string, role: DemotableRole): Promise<{ id: string; role: string }> {
    return unwrapData<{ id: string; role: string }>(await this.post(`/api/v1/clients/${clientId}/admins/${userId}/demote`, { role }));
  }

  /** Client Management → Documents: reference files (e.g. the client's own price list) attached to this client row. */
  async listClientDocuments(clientId: string): Promise<ClientDocument[]> {
    const r = unwrapData<ClientDocument[] | null>(await this.get(`/api/v1/clients/${clientId}/documents`, { noCache: true } as RequestInit));
    return Array.isArray(r) ? r : [];
  }

  /** Records a file already uploaded via POST /api/v1/upload/material (field `file`) against this client. */
  async addClientDocument(clientId: string, payload: { name: string; file_name: string; content_type?: string | null; size_bytes?: number | null; path: string }): Promise<ClientDocument> {
    return unwrapData<ClientDocument>(await this.post(`/api/v1/clients/${clientId}/documents`, payload));
  }

  async deleteClientDocument(clientId: string, documentId: string): Promise<void> {
    await this.delete(`/api/v1/clients/${clientId}/documents/${documentId}`);
  }

  private getUserEmail(): string | null {
    if (typeof window === 'undefined') return null;
    try {
      const raw = localStorage.getItem('kinematic_user');
      return raw ? JSON.parse(raw)?.email ?? null : null;
    } catch { return null; }
  }

  /**
   * A genuine demo session serves canned client-side mocks. Requires BOTH the
   * demo email AND the demo bearer token — so a stale/stray `demo@kinematic.com`
   * left in localStorage from an earlier demo login can NEVER make a real client
   * admin (with a real token) see mock data. The demo login sets both markers
   * together (login/page.tsx), and "login as client" impersonation uses a
   * different bearer, so neither a real login nor an impersonation trips this.
   */
  private isDemoSession(): boolean {
    return this.getUserEmail() === demo.DEMO_USER_EMAIL && isDemoToken(this.getToken());
  }

  /** True when the signed-in user is flagged read-only (users.is_read_only).
   *  Read from the stored login profile; the backend guard is authoritative. */
  private isReadOnlyUser(): boolean {
    if (typeof window === 'undefined') return false;
    try {
      const raw = localStorage.getItem('kinematic_user');
      return raw ? JSON.parse(raw)?.is_read_only === true : false;
    } catch { return false; }
  }

  private getOrgId(): string | null {
    if (typeof window === 'undefined') return null;
    // When acting as a client, scope to that client's org.
    const acting = getActingAs();
    if (acting?.org_id) return acting.org_id;
    try {
      const raw = localStorage.getItem('kinematic_user');
      return raw ? JSON.parse(raw)?.org_id ?? null : null;
    } catch { return null; }
  }

  /**
   * Promise that resolves to the new access token after a /auth/refresh
   * round-trip. Coalesces concurrent 401s — a burst of failing GETs only
   * triggers one POST to /auth/refresh.
   */
  private refreshInFlight: Promise<string | null> | null = null;
  // One-shot guard so a burst of 401s (dashboard fires many calls in parallel)
  // only triggers a single logout redirect, never a loop.
  private deadSessionHandled = false;

  private async refreshAccessToken(): Promise<string | null> {
    if (typeof window === 'undefined') return null;
    if (this.refreshInFlight) return this.refreshInFlight;
    const refreshToken = localStorage.getItem('kinematic_refresh_token');
    if (!refreshToken) return null;
    this.refreshInFlight = (async () => {
      try {
        // Must carry the project header so /auth/refresh refreshes against the
        // SAME Supabase project that issued the token. Without it the backend
        // defaults to Tata and rejects a Kinematic refresh token, so the session
        // can't extend and dies at access-token expiry ("expires very early").
        const project = getStoredProjectKey();
        // Bounded: a hung token refresh (the classic GoTrue "context deadline
        // exceeded" blip) must not freeze every call behind it — time out and
        // return null so the caller recovers (redirect to login) instead.
        const res = await fetchWithTimeout(`${this.baseUrl}/api/v1/auth/refresh`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(project && project !== DEFAULT_PROJECT ? { 'X-Kinematic-Project': project } : {}),
          },
          body: JSON.stringify({ refresh_token: refreshToken }),
        }, REFRESH_TIMEOUT_MS);
        if (!res.ok) return null;
        const json = await res.json();
        const data = json?.data ?? json;
        const newAccess = data?.access_token as string | undefined;
        const newRefresh = data?.refresh_token as string | undefined;
        const expiresAt = data?.expires_at as number | undefined;
        if (!newAccess) return null;
        localStorage.setItem('kinematic_token', newAccess);
        if (newRefresh) localStorage.setItem('kinematic_refresh_token', newRefresh);
        if (expiresAt) localStorage.setItem('kinematic_expiry', String(expiresAt));
        return newAccess;
      } catch {
        return null;
      } finally {
        // Allow the next 401 burst to trigger another refresh.
        setTimeout(() => { this.refreshInFlight = null; }, 0);
      }
    })();
    return this.refreshInFlight;
  }

  /**
   * The session is genuinely dead — the access token was rejected AND a refresh
   * failed (revoked / long-idle / the backend's auth secret changed). Previously
   * we left the app in a zombie state where EVERY call 401'd silently (KINI just
   * made it visible with an opaque error). Clear the local session and bounce to
   * /login so the user re-authenticates cleanly. Guarded to fire once, never on
   * the server, and never when already on the login page. Preserves the
   * super-admin impersonation snapshot (`kinematic_su_session`) so returning to
   * the master account still works.
   */
  private handleDeadSession(): void {
    if (typeof window === 'undefined') return;
    if (this.deadSessionHandled) return;
    if (window.location.pathname.startsWith('/login')) return;
    this.deadSessionHandled = true;
    try {
      ['kinematic_token', 'kinematic_refresh_token', 'kinematic_expiry'].forEach((k) => localStorage.removeItem(k));
      sessionStorage.setItem('kinematic_session_expired', '1'); // login page can show "your session expired"
    } catch { /* ignore storage errors */ }
    window.location.href = '/login';
  }

  private async request<T>(path: string, options: RequestInit = {}, _isRetry = false): Promise<T> {
    // Demo mock intercept — when demo@kinematic.com is logged in, hand back
    // canned JSON instead of touching the network so every dashboard renders
    // populated values. That email is the single demo account; no other
    // email triggers the demo experience.
    if (this.isDemoSession()) {
      // Pass the parsed body so mocks that need to persist user input (e.g.
      // creating a WhatsApp template) can read it.
      let parsedBody: unknown;
      if (options.body && typeof options.body === 'string') {
        try { parsedBody = JSON.parse(options.body); } catch { parsedBody = undefined; }
      }
      const mocked = demo.matchDemoMock<T>(path, (options.method || 'GET').toUpperCase(), parsedBody);
      if (mocked !== undefined) return mocked;
    }

    // Read-only account: reject writes client-side with a friendly message,
    // mirroring the backend read-only guard so the user sees a clear notice
    // instead of a raw 403. Reads (GET/HEAD) and the auth/login-as view-switch
    // endpoints are always allowed. The backend guard is the real enforcement;
    // this is UX only.
    const _method = (options.method || 'GET').toUpperCase();
    if (_method !== 'GET' && _method !== 'HEAD' && this.isReadOnlyUser() && !isReadOnlyAllowedPath(path)) {
      return Promise.reject(new Error('This account is read-only and cannot make changes.'));
    }

    const token = this.getToken();
    // A multipart upload must NOT carry a forced JSON Content-Type — the browser
    // sets `multipart/form-data; boundary=…` itself. Skipping it for FormData
    // lets uploads (CSV import) ride this exact request() pipeline, so they carry
    // the identical Authorization / X-Org-Id / X-Kinematic-Project / X-Client-Id /
    // X-Impersonate-User-Id headers as every other call and route to the same
    // project — fixing import jobs that were created in the wrong project by a
    // hand-built upload header set (preview then 404'd with "Import job not found").
    const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
    const headers: Record<string, string> = {
      ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...(options.headers as Record<string, string>),
    };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    // Master-admin impersonation: forward the target user id. The backend only
    // honours it when the REAL caller is the master admin; ignored otherwise.
    const impersonate = getImpersonateUser();
    if (impersonate?.id && !headers['X-Impersonate-User-Id']) {
      headers['X-Impersonate-User-Id'] = impersonate.id;
    }

    const orgId = this.getOrgId();
    if (orgId && !headers['X-Org-Id']) headers['X-Org-Id'] = orgId;

    // Multi-project routing: tell the backend which Supabase project this
    // session belongs to (resolved from the user's email at login, stored in
    // localStorage as kinematic_supabase_project). Omitted for the default
    // project so existing single-project traffic is byte-for-byte unchanged.
    if (!headers['X-Kinematic-Project']) {
      const project = getStoredProjectKey();
      if (project && project !== DEFAULT_PROJECT) headers['X-Kinematic-Project'] = project;
    }

    // Multi-tenant: auto-attach the active client_id (chosen via the global
    // header picker, persisted in localStorage as kinematic_selected_client) on
    // every backend call. The backend honours it for super_admin and other
    // org-level admins; client-level users have client_id pinned in their JWT
    // so the header is treated as advisory and ignored when it conflicts.
    // Acting-as a client (super-admin Login) pins X-Client-Id to that client.
    if (!headers['X-Client-Id']) {
      const scopedClient = getRequestClientId();
      if (scopedClient) headers['X-Client-Id'] = scopedClient;
    }

    // Demo-only industry vertical switcher — auto-attach the selected vertical
    // (kinematic_selected_industry) so the backend demo middleware serves the
    // matching fixtures. Harmless for non-demo accounts (backend ignores it).
    if (!headers['X-Demo-Industry']) {
      try {
        const ind = typeof window !== 'undefined' ? window.localStorage.getItem('kinematic_selected_industry') : null;
        if (ind) headers['X-Demo-Industry'] = ind;
      } catch { /* ignore */ }
    }

    // CRM city scope — auto-attach the picked city to GET requests that
    // genuinely accept a `city` filter. Picker source is the
    // CityScopePicker (stored in localStorage as
    // kinematic_selected_city). Skipped if the caller already specified
    // `city=` (their value wins) or if no city is picked. Backend still
    // caps results via the user's assigned_city_names, so this can only
    // narrow within scope.
    //
    // IMPORTANT: only the city-aware CRM endpoints below are whitelisted.
    // Attaching `?city=` to lookup/config endpoints (lead-sources,
    // assignment-rules, products, …) makes the backend's generic list
    // handler run `.eq('city', …)` against a table with no `city` column,
    // which 500s — the FE then renders an empty dropdown ("only Unspecified").
    let pathWithCity = path;
    try {
      const method = (options.method || 'GET').toUpperCase();
      if (method === 'GET' && isCityAwareCrmPath(path) && !/[?&]city=/i.test(path)) {
        const city = typeof window !== 'undefined' ? window.localStorage.getItem('kinematic_selected_city') : null;
        if (city) {
          const sep = path.includes('?') ? '&' : '?';
          pathWithCity = `${path}${sep}city=${encodeURIComponent(city)}`;
        }
      }
    } catch { /* ignore */ }

    // GLOBAL PROTECTION: Strip invalid client_id, but ALLOW "Kinematic"
    let safePath = pathWithCity;
    if (pathWithCity.includes('client_id=')) {
      safePath = pathWithCity.replace(/client_id=([^&]*)/g, (match, val) => {
        // ALLOW "Kinematic" and any UUID
        return (val === 'Kinematic' || isUUID(val)) ? match : '';
      })
      .replace(/\?&/g, '?')
      .replace(/&&+/g, '&')
      .replace(/[&?]$/, '');
      if (safePath.endsWith('?')) safePath = safePath.slice(0, -1);
    }

    // Bounded fetch with transient-retry. GETs are idempotent so we retry them
    // on a timeout / network drop / gateway error (a brief backend or auth
    // blip) with short backoff, turning an indefinite freeze into a quick
    // recovery. Non-GET (writes) get the timeout but are never retried, to
    // avoid duplicating a mutation.
    const method = (options.method || 'GET').toUpperCase();
    const canRetry = method === 'GET';
    const maxAttempts = canRetry ? MAX_GET_ATTEMPTS : 1;
    let res!: Response;
    let attempt = 0;
    while (true) {
      attempt++;
      try {
        res = await fetchWithTimeout(`${this.baseUrl}${safePath}`, { ...options, headers }, (options as { timeoutMs?: number }).timeoutMs ?? REQUEST_TIMEOUT_MS);
      } catch (err) {
        if (canRetry && attempt < maxAttempts) { await sleep(retryBackoffMs(attempt)); continue; }
        throw err;
      }
      if (canRetry && isTransientStatus(res.status) && attempt < maxAttempts) {
        await sleep(retryBackoffMs(attempt));
        continue;
      }
      break;
    }
    if (res.status === 401) {
      // Silent refresh-on-401: try once, swap the Bearer, replay the
      // original request. The user only ever sees the failure if the
      // refresh token itself is rejected (revoked / 30d-stale). We do
      // NOT auto-logout here — only an explicit Sign Out clears the
      // local session.
      if (!_isRetry && !path.includes('/auth/refresh') && !path.includes('/auth/login')) {
        const newAccess = await this.refreshAccessToken();
        if (newAccess) {
          return this.request<T>(path, options, true);
        }
        // Refresh failed → the session can't be salvaged. Recover by clearing
        // it and redirecting to /login instead of silently 401'ing every call.
        this.handleDeadSession();
      }
      throw new Error('Unauthorized');
    }
    // 204 No Content / empty body: don't try to JSON-parse (would throw
    // "Unexpected end of JSON input"). This is how every DELETE comes back.
    if (res.status === 204 || res.headers.get('content-length') === '0') {
      if (!res.ok) throw httpError('Request failed', res.status);
      return undefined as unknown as T;
    }
    const text = await res.text();
    if (!text) {
      if (!res.ok) throw httpError('Request failed', res.status);
      return undefined as unknown as T;
    }
    let data: any;
    try { data = JSON.parse(text); }
    catch { throw httpError(text.slice(0, 200), res.status); }
    if (!res.ok) throw httpError(extractApiError(data), res.status, data);
    return data;
  }

  /**
   * Authenticated binary download (PDF / CSV). Carries the same identity and tenant
   * headers as request(), but skips JSON parsing and the response cache.
   */
  async download(path: string, opts: { timeoutMs?: number } = {}, _isRetry = false): Promise<Blob> {
    const headers: Record<string, string> = {};
    const token = this.getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const impersonate = getImpersonateUser();
    if (impersonate?.id) headers['X-Impersonate-User-Id'] = impersonate.id;
    const orgId = this.getOrgId();
    if (orgId) headers['X-Org-Id'] = orgId;
    const project = getStoredProjectKey();
    if (project && project !== DEFAULT_PROJECT) headers['X-Kinematic-Project'] = project;
    const client = getActingAs()?.client_id || this.getSelectedClient();
    if (client) headers['X-Client-Id'] = client;

    const res = await fetchWithTimeout(`${this.baseUrl}${path}`, { headers }, opts.timeoutMs ?? REQUEST_TIMEOUT_MS);
    if (res.status === 401) {
      if (!_isRetry) {
        if (await this.refreshAccessToken()) return this.download(path, opts, true);
        // Same recovery as request(): a dead session goes back to /login instead
        // of leaving every export failing with a bare "Unauthorized".
        this.handleDeadSession();
      }
      throw new Error('Unauthorized');
    }
    if (!res.ok) {
      let message = 'Download failed';
      try { message = extractApiError(await res.json()); } catch { /* non-JSON error body */ }
      throw new Error(message);
    }
    return res.blob();
  }

  private getSelectedClient(): string | null {
    if (typeof window === 'undefined') return null;
    try {
      const sel = window.localStorage.getItem('kinematic_selected_client');
      return sel && isUUID(sel) ? sel : null;
    } catch { return null; }
  }

  get<T>(path: string, options: RequestInit = {}): Promise<T> {
    const method = (options.method || 'GET').toUpperCase();
    if (method !== 'GET' || (options as { noCache?: boolean }).noCache) {
      return this.request<T>(path, options);
    }
    // Include selected client in cache keys for any client-scoped path so
    // switching clients via the picker invalidates per-tenant data.
    const clientPart = `|c:${this.getSelectedClient() || 'org'}`;
    // Include the CRM city-scope picker in the key. request() appends the
    // picked city as `?city=` to CRM GETs AFTER this key is computed, so
    // without this the key would be identical across cities and changing
    // the picker would return the previous city's cached rows (the list
    // would only update on a hard reload that clears the cache). Mirror the
    // exact append condition in request() so non-CRM paths are unaffected.
    let cityPart = '';
    try {
      const selCity = typeof window !== 'undefined' ? window.localStorage.getItem('kinematic_selected_city') : null;
      if (selCity && isCityAwareCrmPath(path) && !/[?&]city=/i.test(path)) {
        cityPart = `|city:${selCity}`;
      }
    } catch { /* ignore */ }
    // Include the demo industry vertical so flipping the switcher invalidates
    // cached fixtures for the demo account.
    let industryPart = '';
    try {
      const selInd = typeof window !== 'undefined' ? window.localStorage.getItem('kinematic_selected_industry') : null;
      if (selInd) industryPart = `|ind:${selInd}`;
    } catch { /* ignore */ }
    const key = `${this.getToken() || 'anon'}|${path}${clientPart}${cityPart}${industryPart}`;
    const now = Date.now();

    // 1) In-memory hot cache (fresh): return immediately, no network.
    const cached = responseCache.get(key, now);
    if (cached) return Promise.resolve(cached.value as T);

    // 2) In-flight dedupe: identical concurrent GETs share one network call.
    const pending = inFlight.get(key) as Promise<T> | undefined;
    if (pending) return pending;

    // Kick off network fetch
    const ttl = ttlFor(path);
    const generation = cacheGeneration;
    const networkPromise = this.request<T>(path, options).then(value => {
      // Started before a sign-out wiped the caches: hand the answer to its caller, but keep it out of them.
      if (generation === cacheGeneration) {
        responseCache.set(key, value, Date.now() + ttl);
        swr.set(key, value);
        inFlight.delete(key);
      }
      return value;
    }).catch(err => {
      if (generation === cacheGeneration) inFlight.delete(key);
      throw err;
    });
    inFlight.set(key, networkPromise as Promise<unknown>);

    // 3) Stale-while-revalidate from localStorage: if we have last-known data
    //    (within SWR_TTL), resolve with it immediately AND let the network
    //    refresh fill the in-memory cache for the next paint.
    const stale = swr.get(key);
    if (stale) {
      // Don't await network — return stale instantly. The refresh continues
      // in the background and updates responseCache for the next call.
      networkPromise.catch(() => {}); // swallow background errors here
      return Promise.resolve(stale.value as T);
    }

    return networkPromise;
  }
  post<T>(path: string, body: unknown, options: RequestInit = {}) {
    this.clearCache();
    return this.request<T>(path, { ...options, method: 'POST', body: JSON.stringify(body) });
  }
  // Multipart upload through the SAME pipeline as post() (auth, org, project,
  // client, impersonation, retry/refresh) — with a raw FormData body so the
  // browser sets the multipart boundary. Used by the CSV import uploads so they
  // route to the same project as the preview/commit calls that follow.
  postForm<T>(path: string, formData: FormData, options: RequestInit = {}) {
    this.clearCache();
    return this.request<T>(path, { ...options, method: 'POST', body: formData });
  }
  put<T>(path: string, body: unknown, options: RequestInit = {}) {
    this.clearCache();
    return this.request<T>(path, { ...options, method: 'PUT', body: JSON.stringify(body) });
  }
  patch<T>(path: string, body: unknown, options: RequestInit = {}) {
    this.clearCache();
    return this.request<T>(path, { ...options, method: 'PATCH', body: JSON.stringify(body) });
  }
  delete<T>(path: string, options: RequestInit = {}) {
    this.clearCache();
    return this.request<T>(path, { ...options, method: 'DELETE' });
  }

  private sanitizeParams(params?: Record<string, string>) {
    if (!params) return '';
    const filtered = { ...params };
    // ALLOW "Kinematic"
    if (filtered.client_id && filtered.client_id !== 'Kinematic' && !isUUID(filtered.client_id)) {
      delete filtered.client_id;
    }
    const qs = new URLSearchParams(filtered).toString();
    return qs ? '?' + qs : '';
  }

  // ── Auth ──────────────────────────────────────────────────────────────────
  login(email: string, password: string) {
    return this.post<{
      success: boolean;
      data: {
        // Either a full session (no MFA, or MFA already passed)...
        user?: object;
        access_token?: string;
        refresh_token?: string;
        expires_at?: number;
        // ...or a DPDP MFA challenge — see POST /auth/mfa/verify.
        mfa_required?: boolean;
        mfa_pending_id?: string;
      };
    }>(
      '/api/v1/auth/login',
      // `platform: 'web'` identifies this as the dashboard. The backend's
      // per-client dashboard allow-list keys off it, so a tenant can reserve
      // the dashboard for head office while the field team keeps the app.
      // It has to be an explicit positive signal: the backend must never
      // infer "browser" from the absence of a mobile header, or an old app
      // build without that header would lock a field rep out mid-shift.
      { email, password, platform: 'web' }
    );
  }

  // DPDP: TOTP multi-factor authentication. Mirrors services/crm/* response
  // shapes — bare objects for GET/status, {config}-style wrappers otherwise.
  getMfaStatus() {
    // `required` is the ORG's policy, not this user's choice — when true the
    // card hides "Turn off" and says who is requiring it, because the backend
    // refuses the disable anyway (403 MFA_REQUIRED_BY_POLICY).
    return this.get<{ enabled: boolean; enabled_at: string | null; required?: boolean }>('/api/v1/auth/mfa/status', { noCache: true } as RequestInit);
  }
  enrollMfa() {
    return this.post<{ secret: string; otpauth_url: string }>('/api/v1/auth/mfa/enroll', {});
  }
  confirmMfaEnroll(code: string) {
    return this.post<{ enabled: boolean; recovery_codes: string[] }>('/api/v1/auth/mfa/enroll/confirm', { code });
  }
  disableMfa(currentPassword: string) {
    return this.post<{ enabled: boolean }>('/api/v1/auth/mfa/disable', { current_password: currentPassword });
  }

  // Org-wide requirement (admin-only). `impact` is what each scope WOULD cover
  // vs. still need to enrol, so the switch can be shown with its blast radius
  // instead of being thrown blind.
  getMfaPolicy() {
    return this.get<{
      require: 'off' | 'admins' | 'all';
      updated_at: string | null;
      impact: { admins: { covered: number; pending: number }; all: { covered: number; pending: number } };
    }>('/api/v1/auth/mfa-policy', { noCache: true } as RequestInit);
  }
  setMfaPolicy(require: 'off' | 'admins' | 'all') {
    return this.patch<{ require: 'off' | 'admins' | 'all'; updated_at: string | null }>('/api/v1/auth/mfa-policy', { require });
  }
  // NOTE: verifying the MFA challenge at login is deliberately NOT a method
  // here — there's no session yet, and this.request()'s 401 handling tries
  // a token refresh / dead-session redirect, which would fight an "incorrect
  // code" response. The mfa-challenge page calls the endpoint with a raw
  // fetch instead, exactly like /login/sso-callback does for the same reason.

  /**
   * Public — always resolves with {ok:true} regardless of whether the
   * email is registered. The backend's anti-enumeration guard makes
   * unknown addresses look identical to known ones. Used by the
   * /auth/forgot-password page.
   */
  forgotPassword(email: string) {
    return this.post<{
      success: boolean;
      data: { ok: true };
    }>('/api/v1/auth/forgot-password', { email });
  }

  /**
   * Public — verifies the Supabase recovery token + writes the new
   * password + returns a fresh session so callers can saveSession()
   * and land the user straight on the dashboard.
   */
  resetPassword(email: string, token: string, password: string) {
    return this.post<{
      success: boolean;
      data: {
        user: object;
        access_token: string;
        refresh_token?: string;
        expires_at?: number;
      };
    }>('/api/v1/auth/reset-password', { email, token, password });
  }

  /**
   * Authenticated — sets a new password for the signed-in user and clears
   * the server's must_change_password flag. Powers the forced "set a new
   * password on first login" screen (new password only) and the voluntary
   * "Change password" card in My account, which MUST also send the current
   * password — the server verifies it.
   */
  changePassword(newPassword: string, currentPassword?: string) {
    return this.post<{ success: boolean; data: { ok: true } }>(
      '/api/v1/auth/change-password',
      currentPassword === undefined
        ? { new_password: newPassword }
        : { current_password: currentPassword, new_password: newPassword },
    );
  }

  /**
   * Admin — emails a one-time password-recovery link to a user so they can
   * reset their own password. (Backend POST /users/:id/send-password-reset.)
   */
  sendUserPasswordReset(userId: string) {
    return this.post<{ success: boolean; data: { message: string } }>(
      `/api/v1/users/${userId}/send-password-reset`,
      {},
    );
  }

  getAnalyticsSummary(period: string) {
    return this.get(`/api/v1/analytics/summary?period=${period}`);
  }

  // ── Daily sales incentive (unit-slab plans) ──────────────────────────────
  // GET /api/v1/incentives/sales/* — derived from won deals on read, so a
  // cancelled deal simply stops counting. `date` is an IST day (YYYY-MM-DD)
  // and defaults to today server-side.
  getMySalesIncentive(date?: string) {
    return this.get<any>(`/api/v1/incentives/sales/me${this.sanitizeParams(date ? { date } : undefined)}`);
  }
  getTeamSalesIncentive(date?: string) {
    return this.get<any>(`/api/v1/incentives/sales/team${this.sanitizeParams(date ? { date } : undefined)}`);
  }
  getSalesIncentivePlans(date?: string) {
    return this.get<any>(`/api/v1/incentives/sales/plans${this.sanitizeParams(date ? { date } : undefined)}`);
  }

  // Admin editing of the slab plans (admin / super_admin only server-side).
  // A rate change is a NEW version dated from when it starts: a version already
  // in effect is history, and the server refuses to rewrite it unless
  // `allow_retroactive` is passed.
  listIncentivePlanVersions() {
    return this.get<any>('/api/v1/incentives/plans');
  }
  createIncentivePlanVersion(body: Record<string, unknown>) {
    return this.post<any>('/api/v1/incentives/plans', body);
  }
  updateIncentivePlanVersion(id: string, body: Record<string, unknown>) {
    return this.patch<any>(`/api/v1/incentives/plans/${id}`, body);
  }
  deleteIncentivePlanVersion(id: string, allowRetroactive = false) {
    const qs = allowRetroactive ? '?allow_retroactive=true' : '';
    return this.delete<any>(`/api/v1/incentives/plans/${id}${qs}`);
  }

  // ── DPDP: per-client data-retention config (admin-only) ──────────────────
  // Scoped by the already-global X-Client-Id header; with no client selected
  // the backend 400s "Select a client…" — callers should catch that status
  // and ask the admin to pick one rather than showing a generic error.
  getRetentionConfig() {
    return this.get<RetentionConfigResponse>('/api/v1/crm/retention-config', { noCache: true } as RequestInit);
  }
  /**
   * A shortening edit (a window moved down, making already-stored rows
   * immediately purge-eligible) is refused with a 409 carrying
   * `{ error, newlyEligible }` (see RetentionConfirmNeeded) unless the body
   * also carries `confirm: true`.
   */
  updateRetentionConfig(body: Partial<Pick<RetentionConfig, 'legal_hold' | 'leads' | 'gps' | 'selfie' | 'voice'>> & { confirm?: boolean }) {
    return this.patch<{ config: RetentionConfig }>('/api/v1/crm/retention-config', body);
  }

  // ── DPDP: rep self-service Data Subject Rights ────────────────────────────
  // The caller's OWN data — no admin approval needed for the export; a
  // correction/erasure ask becomes a dsr_requests row for the client's admins.
  getMyDataExport() {
    return this.get<DsrExportBundle>('/api/v1/crm/dsr/export', { noCache: true } as RequestInit);
  }
  createDsrRequest(body: { request_type: DsrRequestType; details: string }) {
    return this.post<DsrRequest>('/api/v1/crm/dsr/requests', body);
  }
  getMyDsrRequests() {
    return this.get<DsrRequest[]>('/api/v1/crm/dsr/requests', { noCache: true } as RequestInit);
  }
  // Admin triage — every request for the org/client, optionally filtered to one status.
  getDsrRequestsAdmin(status?: DsrRequestStatus) {
    return this.get<DsrRequest[]>(`/api/v1/crm/dsr/requests/admin${this.sanitizeParams(status ? { status } : undefined)}`, { noCache: true } as RequestInit);
  }
  updateDsrRequestStatus(id: string, body: { status: DsrRequestStatus; note?: string }) {
    return this.patch<DsrRequest>(`/api/v1/crm/dsr/requests/${id}`, body);
  }

  getActivityFeed() {
    return this.get('/api/v1/analytics/activity-feed');
  }
  getLiveLocations(params?: Record<string, string>) {
    // Route through request() like every other call, rather than a bespoke raw
    // fetch. The old raw fetch hit `window.location.origin` (a leftover from the
    // now-retired dashboard api-proxy) and hand-rolled its headers — so after
    // the AWS migration it hit the dashboard origin instead of the API base and
    // dropped X-Client-Id, making Live Trailing fail with "Failed to load live
    // locations: Unauthorized". request() attaches the correct base, the
    // Authorization / X-Org-Id / X-Client-Id / X-Kinematic-Project headers and
    // the 401-refresh, and handles the demo-mock intercept, so all of that is
    // now consistent. Bypass the GET response cache so positions stay live.
    const qs = this.sanitizeParams(params);
    return this.request<any>(`/api/v1/analytics/live-locations${qs}`);
  }

  getFieldExecutives(params?: Record<string, string>) {
    return this.get(`/api/v1/users${this.sanitizeParams(params)}`);
  }
  getFieldExecutive(id: string) {
    return this.get(`/api/v1/users/${id}`);
  }
  updateUser(id: string, data: object) {
    return this.patch(`/api/v1/users/${id}`, data);
  }

  // Soft-delete a user (removes from the directory + blocks sign-in). Admins only.
  deleteUser(id: string) {
    return this.delete(`/api/v1/users/${id}`);
  }

  getAttendanceTeam(params?: Record<string, string>) {
    return this.get(`/api/v1/attendance/team${this.sanitizeParams(params)}`);
  }
  getAttendanceHistory(params?: Record<string, string>) {
    return this.get(`/api/v1/attendance/history${this.sanitizeParams(params)}`);
  }

  // Per-client attendance rules. noCache: rules are edited here and read straight back, and the GET cache is
  // keyed by the client picker only — a cached answer would show another client's (or stale) rules.
  getAttendanceRules() {
    return this.get<{ success: boolean; data: AttendanceRulesPayload }>(
      '/api/v1/org-settings/attendance-rules', { noCache: true } as RequestInit,
    );
  }
  /** Body is any subset of the rule keys; the server rejects the whole request if any value (or key) is invalid. */
  updateAttendanceRules(patch: Partial<AttendanceRules>) {
    return this.patch<{ success: boolean; data: AttendanceRulesPayload }>('/api/v1/org-settings/attendance-rules', patch);
  }
  /**
   * Distance travelled by one person on one IST day (YYYY-MM-DD; default today), split into legs between check-in,
   * form visits and check-out. `userId` omitted = the caller's own; someone else's needs manager / admin scope (403).
   * noCache: an open shift keeps growing, so a cached answer would be wrong.
   */
  getAttendanceTravel(date?: string, userId?: string) {
    const q: Record<string, string> = {};
    if (date) q.date = date;
    if (userId) q.user_id = userId;
    return this.get<{ success: boolean; data: AttendanceTravel }>(
      `/api/v1/attendance/travel${this.sanitizeParams(q)}`, { noCache: true } as RequestInit,
    );
  }
  /**
   * One person's day for the Daily Travel Report: shift, mode of transport, travel legs, customer visits, halts and the
   * GPS route. `userId` omitted = the caller's own; someone else's needs manager / admin scope (403). A day with no
   * attendance answers 200 with empty lists and `shift.attendance_id: null`. noCache: an open shift keeps growing.
   */
  getDailyTravelReport(date: string, userId?: string) {
    const q: Record<string, string> = { date };
    if (userId) q.user_id = userId;
    return this.get<{ success: boolean; data: DailyReport }>(
      `/api/v1/attendance/daily-report${this.sanitizeParams(q)}`, { noCache: true } as RequestInit,
    );
  }
  /** The same day for every person the caller may see (people with no attendance that day are left out). */
  getDailyTravelReportTeam(date: string) {
    return this.get<{ success: boolean; data: DailyReportTeam }>(
      `/api/v1/attendance/daily-report/team${this.sanitizeParams({ date })}`, { noCache: true } as RequestInit,
    );
  }
  /** Per-employee Present / Late / Half-day / Leave / Absent over [from, to] (YYYY-MM-DD, at most 62 days). */
  getAttendanceSummary(params: { from: string; to: string; user_id?: string }) {
    const q: Record<string, string> = { from: params.from, to: params.to };
    if (params.user_id) q.user_id = params.user_id;
    return this.get<{ success: boolean; data: AttendanceSummaryPayload }>(
      `/api/v1/attendance/summary${this.sanitizeParams(q)}`, { noCache: true } as RequestInit,
    );
  }

  /** Sign many stored private-bucket URLs at once (report exports). Maps each stored URL to a signed link, or null. */
  async signMediaBatch(urls: string[], ttl: number): Promise<Record<string, string | null>> {
    const res = await this.post<{ data?: { urls?: Record<string, string | null> }; urls?: Record<string, string | null> }>(
      '/api/v1/media/sign-batch', { urls, ttl },
    );
    return res?.data?.urls ?? res?.urls ?? {};
  }

  getAdminSubmissions(params?: Record<string, string>) {
    // Route through request() like every other call. The old raw fetch went to
    // window.location.origin to reach the backend via the (now-retired)
    // dashboard api-proxy — a workaround for a since-fixed backend select-clause
    // bug (form_submissions was filtered on org_id even when a specific client
    // UUID was picked; the controller now scopes by the client_id column with a
    // NULL-inclusive OR). Post-AWS-migration that raw fetch hit the dashboard
    // origin instead of the API and dropped X-Client-Id. request() gives the
    // correct base + Authorization / X-Org-Id / X-Client-Id / X-Kinematic-Project
    // headers, 401-refresh, and the demo-mock intercept.
    const qs = this.sanitizeParams(params);
    return this.request<any>(`/api/v1/forms/admin/submissions${qs}`);
  }
  getSubmission(id: string) {
    return this.get(`/api/v1/forms/submissions/${id}`);
  }
  /** Admin (or the submitter) edits a submitted report: changed answers +
   *  outlet_name/address. Writes an audited history row per changed field. */
  updateSubmission(id: string, body: unknown) {
    return this.patch<any>(`/api/v1/forms/submissions/${id}`, body);
  }
  getSubmissionHistory(id: string) {
    return this.get<any>(`/api/v1/forms/submissions/${id}/history`);
  }
  getForms(params?: Record<string, string>) {
    return this.get(`/api/v1/forms/templates${this.sanitizeParams(params)}`);
  }

  /** The signed-in user's OWN form submissions (field executives), paginated.
   *  GET /forms/submissions → { success, data: { data: FormSubmissionRow[], pagination } }.
   *  Own rows only — the backend scopes by user_id, so no admin role is needed. */
  getMySubmissions(params?: { page?: number; limit?: number }) {
    const qs = this.sanitizeParams({
      ...(params?.page ? { page: String(params.page) } : {}),
      ...(params?.limit ? { limit: String(params.limit) } : {}),
    });
    return this.get<FormSubmissionsResult>(`/api/v1/forms/submissions${qs}`);
  }

  /** Export-ready view of ONE submission (own or admin): metadata + answers with
   *  7-day signed photo URLs. GET /forms/submissions/:id/export. */
  exportSubmission(id: string) {
    return this.get<{ success: boolean; data: FormSubmissionExport }>(
      `/api/v1/forms/submissions/${id}/export`,
      { noCache: true } as RequestInit,
    );
  }

  /** True when the signed-in user is the shared demo account. Exposed so demo-only
   *  UI (e.g. the Work Activities → Insights tab) can gate itself client-side. */
  isDemoAccount(): boolean {
    return this.isDemoSession();
  }

  /** Aggregated form-response insights for the Work Activities → Insights tab.
   *  Demo account is served hand-crafted, vertical-aware fixtures with no network
   *  call (mirrors getAdminSubmissions). Real tenants would hit the backend
   *  aggregation endpoint — the tab is demo-gated today, so that path is unused. */
  getFormInsights(params?: Record<string, string>) {
    if (this.isDemoSession()) {
      const m = demo.matchDemoMock<unknown>('/api/v1/forms/admin/insights', 'GET');
      if (m !== undefined) return Promise.resolve(m);
    }
    return this.get(`/api/v1/forms/admin/insights${this.sanitizeParams(params)}`);
  }

  getGrievances() {
    return this.get('/api/v1/grievances');
  }
  updateGrievance(id: string, data: { status: string; admin_remarks?: string }) {
    return this.patch(`/api/v1/grievances/${id}`, data);
  }

  getStockAllocations(params?: Record<string, string>) {
    return this.get(`/api/v1/stock/allocations${this.sanitizeParams(params)}`);
  }
  allocateStock(feId: string, items: Array<{ item_id: string; qty: number }>) {
    return this.post('/api/v1/stock/allocations', { fe_id: feId, items });
  }
  updateStockItem(id: string, data: object) {
    return this.patch(`/api/v1/stock/items/${id}`, data);
  }

  getBroadcast() { return this.get('/api/v1/broadcast'); }
  createBroadcast(data: object) { return this.post('/api/v1/broadcast', data); }
  getBroadcastResponses(id: string) { return this.get(`/api/v1/broadcast/${id}/responses`); }
  closeBroadcast(id: string) { return this.patch(`/api/v1/broadcast/${id}/close`, {}); }

  getNotifications() { return this.get('/api/v1/notifications'); }
  markNotificationsRead() { return this.patch('/api/v1/notifications/read', {}); }
  // Permanently delete every notification for the signed-in user (the
  // "Clear all" action empties the feed, not just marks it read).
  clearNotifications() { return this.delete('/api/v1/notifications/clear'); }

  getLeaderboard() { return this.get('/api/v1/leaderboard'); }

  getSOSAlerts() { return this.get('/api/v1/sos'); }
  acknowledgeSOSAlert(id: string) { return this.patch(`/api/v1/sos/${id}/acknowledge`, {}); }
  resolveSOSAlert(id: string) { return this.patch(`/api/v1/sos/${id}/resolve`, {}); }

  getVisitLogs() { return this.get('/api/v1/visits'); }
  getVisitLogTeam(date: string, clientId?: string) {
    const params: Record<string, string> = { date };
    if (clientId) params.client_id = clientId;
    return this.get(`/api/v1/visits/team${this.sanitizeParams(params)}`);
  }

  getUsers(params?: Record<string, string>) {
    return this.get(`/api/v1/users${this.sanitizeParams(params)}`);
  }
  getZones(params?: Record<string, string>) {
    return this.get(`/api/v1/zones${this.sanitizeParams(params)}`);
  }
  getCities(params?: Record<string, string>) {
    return this.get(`/api/v1/cities${this.sanitizeParams(params)}`);
  }
  getStores(params?: Record<string, string>) {
    return this.get(`/api/v1/stores${this.sanitizeParams(params)}`);
  }
  getActivities(params?: Record<string, string>) {
    return this.get(`/api/v1/activities${this.sanitizeParams(params)}`);
  }

  getSecurityAlerts(params?: Record<string, string>) {
    return this.get(`/api/v1/misc/security/alerts/all${this.sanitizeParams(params)}`);
  }

  // ── Organisation (current user's org) ───────────────────────────────
  getMyOrg() { return this.get('/api/v1/organisations/me'); }
  updateMyOrg(data: object) { return this.patch('/api/v1/organisations/me', data); }

  // ── Distribution: GSTIN verify + states ──────────────────────────────
  verifyGstin(gstin: string) { return this.post<{ success: boolean; data: any }>('/api/v1/distribution/gstin/verify', { gstin }); }
  getDistStates() { return this.get('/api/v1/distribution/gstin/states'); }

  // ── Distribution: Control Tower + Network Setup (redesign) ───────────
  getControlTower(params?: Record<string, string>) { return this.get(`/api/v1/distribution/control-tower${this.sanitizeParams(params)}`); }
  getDistStages() { return this.get('/api/v1/distribution/stages'); }
  saveDistStages(stages: Array<object>) { return this.post('/api/v1/distribution/stages', { stages }); }

  // ── Distribution: AI layer (Phase 2) ─────────────────────────────────
  getDistAgents() { return this.get('/api/v1/distribution/ai/agents'); }
  saveDistAgent(agent_key: string, autonomy: string) { return this.post('/api/v1/distribution/ai/agents', { agent_key, autonomy }); }
  getReplenishment(params?: Record<string, string>) { return this.get(`/api/v1/distribution/ai/replenishment${this.sanitizeParams(params)}`); }
  getDistCoverage(params?: Record<string, string>) { return this.get(`/api/v1/distribution/ai/coverage${this.sanitizeParams(params)}`); }
  getDistAnomalies(params?: Record<string, string>) { return this.get(`/api/v1/distribution/ai/anomalies${this.sanitizeParams(params)}`); }
  askDistKini(question: string) { return this.post('/api/v1/distribution/ai/ask', { question }); }
  approveReplenishment(distributor_id: string) { return this.post('/api/v1/distribution/ai/replenishment/approve', { distributor_id }); }
  getDraftOrders() { return this.get('/api/v1/distribution/ai/draft-orders'); }
  getDraftOutlets(id: string) { return this.get(`/api/v1/distribution/ai/draft-orders/${id}/outlets`); }
  dismissDraftOrder(id: string) { return this.post(`/api/v1/distribution/ai/draft-orders/${id}/dismiss`, {}); }
  placeDraftOrder(id: string, outlet_id: string) { return this.post(`/api/v1/distribution/ai/draft-orders/${id}/place`, { outlet_id }); }

  // ── Distribution: Brands ─────────────────────────────────────────────
  getBrands(params?: Record<string, string>) { return this.get(`/api/v1/distribution/brands${this.sanitizeParams(params)}`); }
  getBrand(id: string) { return this.get(`/api/v1/distribution/brands/${id}`); }
  createBrand(data: object) { return this.post('/api/v1/distribution/brands', data); }
  updateBrand(id: string, data: object) { return this.patch(`/api/v1/distribution/brands/${id}`, data); }
  deleteBrand(id: string) { return this.delete(`/api/v1/distribution/brands/${id}`); }

  // ── Distribution: Distributors ───────────────────────────────────────
  getDistributors(params?: Record<string, string>) { return this.get(`/api/v1/distribution/distributors${this.sanitizeParams(params)}`); }
  getDistributor(id: string) { return this.get(`/api/v1/distribution/distributors/${id}`); }

  // ── Incentives ────────────────────────────────────────────────────────────
  // A configurable commission on sales orders. `period` is one of
  // today | week | month | all, resolved in IST server-side.
  getIncentiveDashboard(period = 'month') {
    return this.get(`/api/v1/distribution/incentives/dashboard${this.sanitizeParams({ period })}`);
  }
  getIncentiveLeaderboard(period = 'month', limit = 20) {
    return this.get(`/api/v1/distribution/incentives/leaderboard${this.sanitizeParams({ period, limit: String(limit) })}`);
  }
  getMyIncentives(period = 'month') {
    return this.get(`/api/v1/distribution/incentives/me${this.sanitizeParams({ period })}`);
  }
  getIncentiveEntries(params?: Record<string, string>) {
    return this.get(`/api/v1/distribution/incentives/entries${this.sanitizeParams(params)}`);
  }
  getIncentiveRule() { return this.get('/api/v1/distribution/incentives/rule'); }
  saveIncentiveRule(data: object) { return this.put('/api/v1/distribution/incentives/rule', data); }
  createDistributor(data: object) { return this.post('/api/v1/distribution/distributors', data); }
  importDistributors(rows: Record<string, unknown>[]) { return this.post('/api/v1/distribution/distributors/import', { rows }); }
  /** Carry-forward balances for dealers that ALREADY exist (the dealer import skips those). */
  uploadDistributorOpeningBalances(rows: Record<string, unknown>[], as_on?: string) {
    return this.post('/api/v1/distribution/distributors/opening-balances', as_on ? { rows, as_on } : { rows });
  }
  /**
   * Territory sheet for dealers that ALREADY exist — sets each dealer's rep. The dealer
   * import cannot: it skips a code that exists, and a client whose dealers all came from
   * Tally has no unassigned codes left. Each row names a dealer (code or name) and a rep
   * (sales_rep_email, rep_name or salesman_id); the reply reports what matched.
   */
  uploadDistributorRepAssignments(rows: Record<string, unknown>[]) {
    return this.post('/api/v1/distribution/distributors/rep-assignments', { rows });
  }
  updateDistributor(id: string, data: object) { return this.patch(`/api/v1/distribution/distributors/${id}`, data); }
  getDistributorBilling(id: string) { return this.get(`/api/v1/distribution/distributors/${id}/billing-summary`); }
  getDistributorAgeing() { return this.get('/api/v1/distribution/distributors/ageing'); }

  /**
   * Dealer account statement — the running-balance ledger (opening carry-forward, invoices,
   * receipts, credit notes) the dealer actually asks for. The JSON drives the on-screen
   * preview; the two downloads are the same statement rendered as a file, so what a dealer
   * is sent always matches what the rep is looking at.
   */
  getDistributorStatement(id: string, params?: StatementParams) {
    return this.get<any>(`/api/v1/distribution/distributors/${id}/statement${this.sanitizeParams(statementParams(params))}`);
  }
  downloadDistributorStatement(id: string, format: 'xlsx' | 'pdf', params?: StatementParams) {
    const qs = this.sanitizeParams({ ...statementParams(params), format });
    // A long-history dealer renders slower than a list call: give it the export timeout.
    return this.download(`/api/v1/distribution/distributors/${id}/statement${qs}`, { timeoutMs: 60000 });
  }

  // ── Distribution: Price Lists ────────────────────────────────────────
  getPriceLists() { return this.get('/api/v1/distribution/price-lists'); }
  getPriceList(id: string) { return this.get(`/api/v1/distribution/price-lists/${id}`); }
  createPriceList(data: object) { return this.post('/api/v1/distribution/price-lists', data); }
  /** Rows may name the product by sku_code (what a sheet contains) or sku_id.
   *  `allowActive` is required to change a list that is pricing live orders. */
  bulkAddPriceItems(id: string, items: Array<object>, allowActive?: boolean) {
    return this.post(`/api/v1/distribution/price-lists/${id}/items:bulk`, allowActive ? { items, allow_active: true } : { items });
  }
  updatePriceItem(id: string, itemId: string, data: object, allowActive?: boolean) {
    return this.patch(`/api/v1/distribution/price-lists/${id}/items/${itemId}`, allowActive ? { ...data, allow_active: true } : data);
  }
  removePriceItem(id: string, itemId: string, allowActive?: boolean) {
    return this.delete(`/api/v1/distribution/price-lists/${id}/items/${itemId}${allowActive ? '?allow_active=true' : ''}`);
  }
  /** Copy a list, items and all, as the next draft version — how a revision is prepared. */
  clonePriceList(id: string, data: object = {}) { return this.post(`/api/v1/distribution/price-lists/${id}/clone`, data); }
  activatePriceList(id: string) { return this.post(`/api/v1/distribution/price-lists/${id}/activate`, {}); }

  // ── Distribution: Orders (admin) ─────────────────────────────────────
  getDistOrders(params?: Record<string, string>) { return this.get(`/api/v1/distribution/orders${this.sanitizeParams(params)}`); }
  // Orders report download (CSV). Shares the list filters; returns a Blob via the
  // authenticated download path (so the org/client/project headers are sent).
  downloadOrdersReport(params?: Record<string, string>) {
    return this.download(`/api/v1/distribution/orders/report${this.sanitizeParams({ ...(params || {}), format: 'csv' })}`, { timeoutMs: 60000 });
  }
  getDistOrder(id: string) { return this.get(`/api/v1/distribution/orders/${id}`); }
  approveDistOrder(id: string) { return this.post(`/api/v1/distribution/orders/${id}/approve`, {}); }
  cancelDistOrder(id: string, reason?: string) { return this.post(`/api/v1/distribution/orders/${id}/cancel`, { reason }); }

  // ── Distribution: Order entry / cart (dashboard order booking) ───────
  // Browsable priced catalogue for an outlet (resolves its active price list),
  // server-side pricing preview (reuses the salesman pricing pipeline), and
  // order create (send client_total for the anti-tamper check).
  getOrderCatalogue(outletId: string) {
    return this.get<{ success: boolean; data: OrderCatalogue }>(`/api/v1/distribution/orders/catalogue${this.sanitizeParams({ outlet_id: outletId })}`);
  }
  // Dealer-direct catalogue: priced for the dealer's own customer_class/region,
  // no outlet involved.
  getOrderCatalogueByDistributor(distributorId: string) {
    return this.get<{ success: boolean; data: OrderCatalogue }>(`/api/v1/distribution/orders/catalogue${this.sanitizeParams({ distributor_id: distributorId })}`);
  }
  previewDistOrder(body: OrderCartInput) {
    return this.post<{ success: boolean; data: OrderPreview }>('/api/v1/distribution/orders/preview', body);
  }
  createDistOrder(body: OrderCartInput) {
    return this.post<{ success: boolean; data: any }>('/api/v1/distribution/orders', body);
  }

  // ── Distribution: Invoices (M2) ──────────────────────────────────────
  getInvoices(params?: Record<string, string>) { return this.get(`/api/v1/distribution/invoices${this.sanitizeParams(params)}`); }
  getInvoice(id: string) { return this.get(`/api/v1/distribution/invoices/${id}`); }
  // PMC DELTA — B2B/B2C + driver/helper captured at bill time.
  issueInvoice(orderId: string, opts?: { bill_type?: string; driver_name?: string; helper_name?: string }) {
    return this.post('/api/v1/distribution/invoices', { order_id: orderId, ...(opts || {}) });
  }
  cancelInvoice(id: string, reason?: string) { return this.post(`/api/v1/distribution/invoices/${id}/cancel`, { reason }); }

  // ── Distribution: PMC DELTA reports ──────────────────────────────────
  getGodownReport(params?: Record<string, string>) { return this.get(`/api/v1/distribution/reports/godown${this.sanitizeParams(params)}`); }
  getTargetReport(params?: Record<string, string>) { return this.get(`/api/v1/distribution/reports/targets${this.sanitizeParams(params)}`); }
  getCompanyReport(params?: Record<string, string>) { return this.get(`/api/v1/companies/report${this.sanitizeParams(params)}`); }
  getDsrList() { return this.get('/api/v1/distribution/reports/dsr'); }
  getDsr(salesmanId: string, date: string) { return this.get(`/api/v1/distribution/reports/dsr${this.sanitizeParams({ salesman_id: salesmanId, date })}`); }

  // ── Distribution: Dispatches (M2) ────────────────────────────────────
  getDispatches(params?: Record<string, string>) { return this.get(`/api/v1/distribution/dispatches${this.sanitizeParams(params)}`); }
  createDispatch(data: object) { return this.post('/api/v1/distribution/dispatches', data); }
  attachEwayBill(id: string, data: object) { return this.post(`/api/v1/distribution/dispatches/${id}/eway-bill`, data); }
  markDispatchOut(id: string) { return this.post(`/api/v1/distribution/dispatches/${id}/mark-out`, {}); }

  // ── Distribution: Payments + Returns + Ledger (M2/M3) ────────────────
  getDistPayments(params?: Record<string, string>) { return this.get(`/api/v1/distribution/payments${this.sanitizeParams(params)}`); }
  getDistReturns(params?: Record<string, string>) { return this.get(`/api/v1/distribution/returns${this.sanitizeParams(params)}`); }
  approveDistReturn(id: string) { return this.post(`/api/v1/distribution/returns/${id}/approve`, {}); }
  rejectDistReturn(id: string, reason?: string) { return this.post(`/api/v1/distribution/returns/${id}/reject`, { reason }); }
  getLedger(params?: Record<string, string>) { return this.get(`/api/v1/distribution/ledger${this.sanitizeParams(params)}`); }
  getAgeing(params?: Record<string, string>) { return this.get(`/api/v1/distribution/ledger/ageing${this.sanitizeParams(params)}`); }

  // ── Distribution: file uploads ───────────────────────────────────────
  /**
   * Ask the backend for a short-lived signed PUT URL, then send the bytes straight to
   * storage. The file never passes through the API server, and the URL the backend hands
   * back is the only one the entity endpoints will accept — they verify the prefix, so a
   * hand-written URL is refused.
   */
  signDistributionUpload(kind: 'cheque' | 'upi' | 'pod' | 'return' | 'signature' | 'kyc' | 'scheme' | 'order_copy', ext?: string) {
    return this.post<{ data?: SignedUpload } & Partial<SignedUpload>>(
      '/api/v1/distribution/uploads/sign', { kind, ...(ext ? { ext } : {}) });
  }

  /** Upload one file through the signed-upload flow and return the URL to persist. */
  async uploadDistributionFile(
    kind: 'cheque' | 'upi' | 'pod' | 'return' | 'signature' | 'kyc' | 'scheme' | 'order_copy',
    file: File,
  ): Promise<string> {
    const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'jpg';
    const r = await this.signDistributionUpload(kind, ext);
    const signed = ((r as { data?: SignedUpload })?.data ?? r) as SignedUpload;
    if (!signed?.upload_url || !signed?.public_url) throw new Error('Could not start the upload');
    // Storage rejects a PUT with no content type, and the browser does not set one here.
    const put = await fetch(signed.upload_url, {
      method: 'PUT',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file,
    });
    if (!put.ok) throw new Error(`Upload failed (${put.status})`);
    return signed.public_url;
  }

  // ── Distribution: Schemes (M3) ───────────────────────────────────────
  // Every row carries a derived `status` (live | scheduled | expired | retired),
  // `days_left`, `ending_soon` and a plain-language `summary`; the response also
  // carries `counts` per status. `status` / `type` / `q` / `on` filter the list.
  getSchemes(params?: Record<string, string>) { return this.get(`/api/v1/distribution/schemes${this.sanitizeParams(params)}`); }
  /** What is running TODAY — optionally only what a given dealer qualifies for. */
  getActiveSchemes(params?: Record<string, string>) { return this.get(`/api/v1/distribution/schemes/active${this.sanitizeParams(params)}`); }
  getScheme(id: string) { return this.get(`/api/v1/distribution/schemes/${id}`); }
  createScheme(data: object) { return this.post('/api/v1/distribution/schemes', data); }
  /** Push the end date out in place. A RULE change is still a new version (create). */
  extendScheme(id: string, valid_to: string | null) { return this.post(`/api/v1/distribution/schemes/${id}/extend`, { valid_to }); }
  /** Attach or clear a scheme's offer artwork. Presentation only, so it does not bump the version. */
  setSchemeImage(id: string, image_url: string | null) {
    return this.post(`/api/v1/distribution/schemes/${id}/image`, { image_url });
  }
  previewScheme(data: object) { return this.post('/api/v1/distribution/schemes/preview', data); }

  // ── Distribution: Trade Promotion Management (TPM) ───────────────────
  getPromotions(params?: Record<string, string>) { return this.get(`/api/v1/distribution/promotions${this.sanitizeParams(params)}`); }
  getPromotion(id: string) { return this.get(`/api/v1/distribution/promotions/${id}`); }
  getPromotionSummary(id: string) { return this.get(`/api/v1/distribution/promotions/${id}/summary`); }
  createPromotion(data: object) { return this.post('/api/v1/distribution/promotions', data); }
  updatePromotion(id: string, data: object) { return this.patch(`/api/v1/distribution/promotions/${id}`, data); }
  setPromotionStatus(id: string, status: string) { return this.post(`/api/v1/distribution/promotions/${id}/status`, { status }); }
  getPromotionClaims(id: string) { return this.get(`/api/v1/distribution/promotions/${id}/claims`); }
  createPromotionClaim(id: string, data: object) { return this.post(`/api/v1/distribution/promotions/${id}/claims`, data); }
  approvePromotionClaim(claimId: string, data: object) { return this.post(`/api/v1/distribution/promotions/claims/${claimId}/approve`, data); }
  rejectPromotionClaim(claimId: string, data: object) { return this.post(`/api/v1/distribution/promotions/claims/${claimId}/reject`, data); }
  settlePromotionClaim(claimId: string, data: object) { return this.post(`/api/v1/distribution/promotions/claims/${claimId}/settle`, data); }

  // ── Distribution: Distributor Stock (module distribution_stock) ──────
  getDistributorStock(distributorId: string, low?: boolean) {
    const params: Record<string, string> = { distributor_id: distributorId };
    if (low) params.low = '1';
    return this.get(`/api/v1/distribution/stock${this.sanitizeParams(params)}`);
  }
  getStockMovements(params?: Record<string, string>) { return this.get(`/api/v1/distribution/stock/movements${this.sanitizeParams(params)}`); }
  adjustStock(data: object) { return this.post('/api/v1/distribution/stock/adjust', data); }

  // ── Distribution: Closing Stock (daily physical count + discrepancy) ─────────
  // Org-scoped (no client id). The worksheet lists every stocked SKU for a
  // distributor on a date with its system vs physical qty + variance/status;
  // saveClosingStock posts only the rows the admin counted (Idempotency-Key so a
  // retried submit is a safe no-op); approveClosingStock adjusts system → count.
  getClosingStockWorksheet(distributorId: string, date?: string) {
    const params: Record<string, string> = { distributor_id: distributorId };
    if (date) params.date = date;
    return this.get(`/api/v1/distribution/closing-stock${this.sanitizeParams(params)}`);
  }
  saveClosingStock(body: { distributor_id: string; stock_date?: string; counts: Array<{ sku_id: string; physical_qty: number; note?: string }> }) {
    return this.post('/api/v1/distribution/closing-stock', body, { headers: { 'Idempotency-Key': genIdempotencyKey() } });
  }
  approveClosingStock(id: string) { return this.post(`/api/v1/distribution/closing-stock/${id}/approve`, {}); }
  getClosingStockReport(distributorId: string, from: string, to: string) {
    return this.get(`/api/v1/distribution/closing-stock/report${this.sanitizeParams({ distributor_id: distributorId, from, to })}`);
  }

  // ── Distribution: Collection Targets (monthly ₹ target vs achievement) ───────
  // Org-scoped. getCollectionTargets returns every eligible user for the month
  // with their target, actual collected, balance, achievement % and band;
  // saveCollectionTarget upserts one user's target (Idempotency-Key); delete
  // removes an existing target row.
  getCollectionTargets(month: string) {
    return this.get(`/api/v1/distribution/collection-targets${this.sanitizeParams({ month })}`);
  }
  saveCollectionTarget(body: { user_id: string; month: string; target_amount: number; note?: string }) {
    return this.post('/api/v1/distribution/collection-targets', body, { headers: { 'Idempotency-Key': genIdempotencyKey() } });
  }
  deleteCollectionTarget(id: string) { return this.delete(`/api/v1/distribution/collection-targets/${id}`); }

  // ── Distribution: Batch & Expiry / FIFO-FEFO + Receiving ─────────────
  // (modules distribution_batches / distribution_receiving). Batches are the
  // per-GRN stock layers; receiving posts a new layer; consume draws down by
  // FEFO/FIFO and returns the consumed layers + valuation.
  getBatches(params?: Record<string, string>) { return this.get(`/api/v1/distribution/batches${this.sanitizeParams(params)}`); }
  getBatchExpiryReport(params?: Record<string, string>) { return this.get(`/api/v1/distribution/batches/expiry-report${this.sanitizeParams(params)}`); }
  receiveBatch(data: object) { return this.post('/api/v1/distribution/receiving', data); }
  consumeBatch(data: object) { return this.post('/api/v1/distribution/batches/consume', data); }

  // ── Distribution: Van Sales (module distribution_van) ────────────────
  getVanLoads(params?: Record<string, string>) { return this.get(`/api/v1/distribution/van-loads${this.sanitizeParams(params)}`); }
  getVanLoad(id: string) { return this.get(`/api/v1/distribution/van-loads/${id}`); }
  createVanLoad(data: object) { return this.post('/api/v1/distribution/van-loads', data); }
  reconcileVanLoad(id: string, data: object) { return this.post(`/api/v1/distribution/van-loads/${id}/reconcile`, data); }
  closeVanLoad(id: string) { return this.post(`/api/v1/distribution/van-loads/${id}/close`, {}); }

  // SKU lookup for the stock-adjust + van-load pickers (shared catalogue route).
  getSkus(params?: Record<string, string>) { return this.get(`/api/v1/skus${this.sanitizeParams(params)}`); }

  // ── Distribution: Damaged / Expiry register (module distribution_damage) ──
  getDamageEntries(params?: Record<string, string>) { return this.get(`/api/v1/distribution/damage${this.sanitizeParams(params)}`); }
  createDamageEntry(data: object) { return this.post('/api/v1/distribution/damage', data); }
  confirmDamage(id: string) { return this.post(`/api/v1/distribution/damage/${id}/confirm`, {}); }
  rejectDamage(id: string, data: object) { return this.post(`/api/v1/distribution/damage/${id}/reject`, data); }

  // ── Distribution: Reconciliation (module distribution_reconciliation) ─────
  getReconciliation(params?: Record<string, string>) { return this.get(`/api/v1/distribution/reconciliation${this.sanitizeParams(params)}`); }

  // ── Distribution: Claims & Settlements (module distribution_claims) ───────
  getClaims(params?: Record<string, string>) { return this.get(`/api/v1/distribution/claims${this.sanitizeParams(params)}`); }
  getClaim(id: string) { return this.get(`/api/v1/distribution/claims/${id}`); }
  getClaimsSummary(params?: Record<string, string>) { return this.get(`/api/v1/distribution/claims/summary${this.sanitizeParams(params)}`); }
  createClaim(data: object) { return this.post('/api/v1/distribution/claims', data); }
  updateClaimStatus(id: string, data: object) { return this.post(`/api/v1/distribution/claims/${id}/status`, data); }
  settleClaim(id: string, data: object) { return this.post(`/api/v1/distribution/claims/${id}/settle`, data); }

  // ── Distribution: Consumer / Secondary Sales (M3) ────────────────────
  getSecondarySales(params?: Record<string, string>) { return this.get(`/api/v1/distribution/secondary-sales${this.sanitizeParams(params)}`); }
  createSecondarySale(data: object) { return this.post('/api/v1/distribution/secondary-sales', data); }

  // ── Distribution: Last-Mile (Phase 1) ────────────────────────────────
  // Tertiary sales = retailer → consumer hop. Tracked across organized +
  // unorganized channels via the captured_by enum.
  getTertiarySales(params?: Record<string, string>) { return this.get(`/api/v1/distribution/tertiary-sales${this.sanitizeParams(params)}`); }
  createTertiarySale(data: object) { return this.post('/api/v1/distribution/tertiary-sales', data); }
  // Consumer registrations — the single endpoint that closes the chain:
  // creates a registration row, spawns a tertiary_sales row, and creates
  // a CRM lead with appropriate attribution all in one round-trip.
  getConsumerRegistrations(params?: Record<string, string>) { return this.get(`/api/v1/distribution/consumer-registrations${this.sanitizeParams(params)}`); }
  createConsumerRegistration(data: object) { return this.post('/api/v1/distribution/consumer-registrations', data); }

  // ── Distribution: Consumer Capture (per-outlet QR / wa.me link) ───────
  // Admin surface for the self-registration tokens. The consumer-facing page
  // that a QR points at is the public /s/[token] route (raw fetch, no auth).
  getCaptureOutlets() { return this.get('/api/v1/distribution/capture-admin/outlets'); }
  mintCaptureToken(outletId: string, rotate = false) { return this.post(`/api/v1/distribution/capture-admin/outlets/${outletId}/token`, { rotate }); }
  deactivateCaptureToken(outletId: string) { return this.post(`/api/v1/distribution/capture-admin/outlets/${outletId}/deactivate`, {}); }
  mintAllCaptureTokens() { return this.post('/api/v1/distribution/capture-admin/mint-all', {}); }
  getCaptureConfig() { return this.get('/api/v1/distribution/capture-admin/config'); }
  saveCaptureConfig(fields: unknown[]) { return this.put('/api/v1/distribution/capture-admin/config', { fields }); }
}

export const api = new ApiClient(API_URL);
export default api;

/** An empty date box must not travel as `from=` or `from=undefined`: the API rejects both. */
export type SignedUpload = {
  upload_url: string; token: string; bucket: string; path: string; public_url: string; expires_in: number;
};

export type StatementParams = { from?: string; to?: string; includeOrders?: boolean };

function statementParams(p?: StatementParams): Record<string, string> {
  const out: Record<string, string> = {};
  if (p?.from) out.from = p.from;
  if (p?.to) out.to = p.to;
  // Opt-in: adds the dealer's orders as memo rows (no debit, no credit), turning the
  // money statement into the full account history. Left off for the dealer's own PDF.
  if (p?.includeOrders) out.include_orders = 'true';
  return out;
}

/** Re-exported so non-class consumers (e.g. the CSV download hook on
 *  the leads page) can build absolute URLs without duplicating the
 *  resolveApiUrl logic. */
export const API_BASE_URL = API_URL;
