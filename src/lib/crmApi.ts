import api from './api';
import type {
  Lead, Contact, Account, Deal, DealContact, DealHistoryEntry,
  Pipeline, Stage, Activity, Note, Task,
  EmailTemplate, EmailLog,
  LeadSource, AssignmentRule, Territory, Automation, CustomField,
  EntityExpenses, ImportJob, LeadScore, NextBestAction, WinProbability,
  AnalyticsSummary, FunnelPoint, PipelineValuePoint, WinRatePoint, ForecastPoint,
  TeamPerformanceRow, TelecallerPerfRow, TelecallerPerfDaily, CampaignInsightsPayload, LeadTrackerPayload, TeamDailyCard,
  ActivityHeatPoint, SourceROIRow, ScoreDistributionPoint, StateCount,
  KiniContext, KiniCard, UpdateSuggestion,
  CrmSettings, BusinessType,
  CrmState, CrmCity,
  Product, ProductCategory, Make, Brand, ProductBulkRow, ProductBulkResult, DealLineItem,
  WhatsappTemplate, WhatsappLog,
  SimilarAccountsResult, AccountMergeBody, AccountMergeResult, LeadRefBackfillBody, LeadRefBackfillResult,
  TargetKind, TargetType, TargetProgress, TargetEntry, TargetEntryInput, TargetEntryQuery, RupeeLeaderboard, SalespersonDetail,
  AfterSalesTelecaller, AfterSalesConfig, AfterSalesRecordInput, AfterSalesImportResult, AfterSalesRecordRow,
  LeadRoutingCandidate,
  GhostRiskResult,
  PrequalSession,
  LeadEnrichmentResult,
  DuplicateFlag,
  PipelineAnomaly,
  OutreachSequence,
  VocTheme,
} from '../types/crm';
import type { Integration, InboundEvent, IntegrationProvider } from '../types/integrations';

type Wrapped<T> = { success: boolean; data: T; pagination?: Pagination };
export interface DateRangeParams { from?: string; to?: string }

// Activity list filter views — match the backend `view` param on
// GET /crm/activities. 'overdue' / 'upcoming' / 'completed' apply
// date-based predicates on top of the existing type/status/owner
// filters. 'all' (or undefined) is the default = no extra constraint.
export type ActivityView = 'all' | 'overdue' | 'upcoming' | 'completed' | 'undated';

// Server pagination shape — returned alongside `data` on list endpoints
// that opt into pagination (currently /crm/leads + /crm/deals). Callers
// that ignore it continue to work — only the explicit `pagination`
// readers need to know it exists.
export interface Pagination {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

function qs(params?: Record<string, string | number | boolean | undefined | null>): string {
  if (!params) return '';
  const filtered = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => [k, String(v)] as [string, string]);
  if (!filtered.length) return '';
  return '?' + new URLSearchParams(Object.fromEntries(filtered)).toString();
}

function crud<T, C = Partial<T>>(base: string) {
  return {
    list: (params?: Record<string, string | number | boolean | undefined | null>) =>
      api.get<Wrapped<T[]>>(`${base}${qs(params)}`),
    get: (id: string) => api.get<Wrapped<T>>(`${base}/${id}`),
    create: (body: C) => api.post<Wrapped<T>>(base, body),
    update: (id: string, body: Partial<C>) => api.patch<Wrapped<T>>(`${base}/${id}`, body),
    remove: (id: string) => api.delete<Wrapped<{ success: true }>>(`${base}/${id}`),
  };
}

const BASE = '/api/v1/crm';

// ── Global smart search ──────────────────────────────────────────────
// Unified omnisearch across the core CRM entities, powering the ⌘/Ctrl-K
// command palette. Scoping (org + client + city + hierarchy) is applied
// server-side; the request auto-carries X-Org-Id / X-Client-Id / ?city=
// via the api client (see CITY_AWARE_CRM_PREFIXES in api.ts).
export interface SearchResultItem { id: string; title: string; subtitle?: string; score: number }
export interface SearchResultGroup { type: string; label: string; count: number; items: SearchResultItem[] }
export interface SearchResponse { query: string; groups: SearchResultGroup[]; total: number }

export const searchApi = {
  query: (q: string) => api.get<Wrapped<SearchResponse>>(`${BASE}/search${qs({ q })}`),
};

// Connected-B2B (Spark & Ray): one make/product/qty line under a lead's requirement.
export interface LeadProductLine {
  id: string; lead_id: string;
  make_id?: string | null; make_name?: string | null;
  product_id?: string | null; product_name?: string | null;
  qty?: number | null; unit?: string | null; line_value?: number | null; position?: number | null;
}

// Connected-B2B (Spark & Ray): a customer person linked to a lead, primary (nodal) or secondary.
export interface LeadContactLink {
  id: string; contact_id: string; is_primary: boolean; role?: string | null; position?: number;
  name: string; title?: string | null; phone?: string | null; email?: string | null;
}

// A co-owner (additional owner) of a lead / account / contact / deal. The record keeps its single
// primary owner; co-owners are peers who also see it in their lists and reports.
export interface CoOwner { user_id: string; name: string | null; }
export type CoOwnerEntity = 'leads' | 'accounts' | 'contacts' | 'deals';
export const crmCoOwners = {
  list: (entity: CoOwnerEntity, id: string) => api.get<Wrapped<CoOwner[]>>(`${BASE}/${entity}/${id}/co-owners`),
  // Replace the whole co-owner set; the server validates org membership and drops the primary owner.
  set: (entity: CoOwnerEntity, id: string, userIds: string[]) =>
    api.put<Wrapped<CoOwner[]>>(`${BASE}/${entity}/${id}/co-owners`, { user_ids: userIds }),
};

export const crmLeads = {
  ...crud<Lead>(`${BASE}/leads`),
  // The make/product/qty lines captured under this lead's requirement (Spark & Ray).
  productLines: (id: string) => api.get<Wrapped<LeadProductLine[]>>(`${BASE}/leads/${id}/product-lines`),
  // The customer people on this lead (primary/nodal first), joined with the contact name/title.
  /** Spark & Ray: the customer people on this lead (crm_lead_contacts), primary (nodal) first. Not `contacts`,
   *  which is the contacts captured on the lead (crm_contacts.lead_id) — a different endpoint and shape. */
  people: (id: string) => api.get<Wrapped<LeadContactLink[]>>(`${BASE}/leads/${id}/people`),
  // Move the nodal (primary) flag to a different person on the lead as the point of contact changes
  // over the deal. `linkId` is a LeadContactLink.id (from people()), not a contact id. Returns the
  // refreshed people list, primary first.
  setPrimaryPerson: (id: string, linkId: string) =>
    api.post<Wrapped<LeadContactLink[]>>(`${BASE}/leads/${id}/people/${linkId}/primary`, {}),
  // Tag another customer person onto the lead (link an existing contact). Returns the refreshed people list.
  addPerson: (id: string, body: { contact_id: string; role?: string | null }) =>
    api.post<Wrapped<LeadContactLink[]>>(`${BASE}/leads/${id}/people`, body),
  // Remove a customer person from the lead. `linkId` is a LeadContactLink.id (from people()).
  removePerson: (id: string, linkId: string) =>
    api.delete<Wrapped<LeadContactLink[]>>(`${BASE}/leads/${id}/people/${linkId}`),
  // AI Smart Filters — plain-English → validated lead-list filter params. The
  // page applies the returned params to the normal list fetch (all tenant
  // scoping stays server-side). `explanation` is a human-readable summary.
  smartFilter: (query: string) =>
    api.post<Wrapped<{ params: Record<string, string>; explanation: string }>>(`${BASE}/ai/smart-filter`, { query }),
  score: (id: string) => api.post<Wrapped<LeadScore>>(`${BASE}/leads/${id}/score`, {}),
  // Admin-only: recompute the score for every non-terminal lead in scope (the
  // caller's org, and the selected client when a city/client scope is active).
  // Runs detached server-side and returns { started: true } immediately.
  rescoreAll: () => api.post<Wrapped<{ started: boolean }>>(`${BASE}/leads/rescore-all`, {}),
  // Star / un-star a lead as "important". Persisted server-side; the leads list
  // returns the flag via custom_fields.__important.
  setImportant: (id: string, important: boolean) =>
    api.post<Wrapped<{ id: string; important: boolean }>>(`${BASE}/leads/${id}/important`, { important }),
  // Connected-B2B (Spark & Ray), admin only: give every lead that has no reference number (SR/LD/2627-12) one.
  // dry_run (the default server-side) only counts; limit caps one run, so call again until `remaining` is 0.
  // Errors: 400 'Lead numbers are not used by this client', 403, 503 NOT_MIGRATED.
  backfillRefNumbers: (body: LeadRefBackfillBody = {}) =>
    api.post<Wrapped<LeadRefBackfillResult>>(`${BASE}/leads/ref-numbers/backfill`, body),
  scoreHistory: (id: string) => api.get<Wrapped<LeadScore[]>>(`${BASE}/leads/${id}/score-history`),
  activities: (id: string) => api.get<Wrapped<Activity[]>>(`${BASE}/leads/${id}/activities`),
  deals: (id: string) => api.get<Wrapped<Deal[]>>(`${BASE}/leads/${id}/deals`),
  // Connected-B2B: what was spent on this lead (expense claims linked to it), its visits and spend as a % of the deal value.
  expenses: (id: string) => api.get<Wrapped<EntityExpenses>>(`${BASE}/leads/${id}/expenses`),
  // Contact-persons captured on this lead (B2B: name/title/phone/email + the
  // free-text `requirement` each one gave). Backend is org-scoped and NOT
  // owner-filtered, so a revisit shows everyone logged on the lead — including
  // contacts another rep added on an earlier visit.
  contacts: (id: string) => api.get<Wrapped<Contact[]>>(`${BASE}/leads/${id}/contacts`),
  // All geo-tagged leads (up to 5000) for the dashboard map — bypasses the
  // 200-row list cap. City is auto-attached by the api client.
  // Spark & Ray: `industry` filters by exact (case-insensitive) industry, `__none__` = leads without one; each row
  // also carries `industry` + `company`.
  geo: (params?: { industry?: string | null }) => api.get<Wrapped<Array<{ id: string; first_name?: string | null; last_name?: string | null; city?: string | null; state?: string | null; status?: string | null; latitude?: number | null; longitude?: number | null; score?: number | null; score_grade?: 'A' | 'B' | 'C' | 'D' | null; industry?: string | null; company?: string | null }>>>(`${BASE}/leads/geo${qs({ industry: params?.industry || undefined })}`),
  convert: (
    id: string,
    body: { create_account?: boolean; create_deal?: boolean; deal_name?: string; deal_amount?: number; account_id?: string }
  ) =>
    api.post<Wrapped<{ account_id?: string; contact_id?: string; deal_id?: string }>>(
      `${BASE}/leads/${id}/convert`,
      body
    ),
  // Steel-dealer (BMW) order balance: the lead's interested volume minus what's
  // already booked across its deals.
  balance: (id: string) =>
    api.get<Wrapped<{ interested_kg: number; booked_kg: number; balance_kg: number; has_interest: boolean }>>(
      `${BASE}/leads/${id}/balance`),
  // Spawn an open deal for the remaining (or a smaller requested) balance volume.
  fulfillBalance: (id: string, body: { volume_kg?: number; deal_name?: string } = {}) =>
    api.post<Wrapped<{ deal_id: string; volume_kg: number; balance_before_kg: number; balance_remaining_kg: number }>>(
      `${BASE}/leads/${id}/fulfill-balance`, body),
  bulkAssign: (body: { lead_ids: string[]; owner_id?: string; territory_id?: string }) =>
    api.post<Wrapped<{ updated: number }>>(`${BASE}/leads/bulk-assign`, body),
  // Add/remove tags across several leads at once. `add`/`remove` apply as a
  // diff against each lead's existing tags — a tag already present/absent is
  // left alone, so a mixed selection converges rather than erroring.
  bulkTag: (body: { lead_ids: string[]; add?: string[]; remove?: string[] }) =>
    api.post<Wrapped<{ updated: number }>>(`${BASE}/leads/bulk-tag`, body),
  // Hand a lead to a telecaller, stamping the calling campaign (so it lands in
  // that telecaller's My Calls section) and, when a capture-time follow-up date
  // is given, a telecaller-owned open call so it also shows in their Follow-ups.
  // The privileged endpoint lets a marketing user set the owner, which a plain
  // PATCH would strip. Used by the walk-in "Not Purchased" capture flow.
  assignTelecaller: (id: string, body: { telecaller_id: string; campaign?: string | null; follow_up_date?: string | null }) =>
    api.post<Wrapped<Lead>>(`${BASE}/leads/${id}/assign-telecaller`, body),
  // Telecaller directory for the assign picker. Uses the Leads-module-gated
  // /crm/telecallers (NOT /crm/after-sales/telecallers, which is admin-only) so
  // a non-admin capture user (e.g. a Walk-in Executive) can load it.
  telecallers: () => api.get<Wrapped<AfterSalesTelecaller[]>>(`${BASE}/telecallers`),
  // Bulk lat/long backfill for existing leads. Each row matches one lead by
  // id -> email -> phone (server-side, org-scoped).
  bulkCoordinates: (body: { rows: Array<{ id?: string; email?: string; phone?: string; latitude: number; longitude: number }> }) =>
    api.post<Wrapped<{ updated: number; skipped: number; errors: Array<{ row: number; reason: string }> }>>(
      `${BASE}/leads/bulk-coordinates`, body),
  // Lifecycle: disqualify with a reason and reopen.
  // Disqualify routes through the existing PATCH so the server's status-transition
  // audit + disqualified_at stamping (lead lifecycle Step 1) fires uniformly.
  disqualify: (id: string, body: { status: 'unqualified' | 'lost'; lost_reason?: string }) =>
    api.patch<Wrapped<Lead>>(`${BASE}/leads/${id}`, body),
  // Dedicated POST so the crm_lead_history row carries field='reopened' as a single
  // canonical event — reports can WHERE field='reopened' to attribute reactivations.
  reopen: (id: string, body?: { reason?: string }) =>
    api.post<Wrapped<Lead>>(`${BASE}/leads/${id}/reopen`, body || {}),
  // Approve / reject a lead awaiting manager sign-off (approval_status='pending').
  // Backend enforces that only a manager / HR-module holder may decide, and
  // notifies the rep who captured it.
  decideApproval: (id: string, body: { decision: 'approved' | 'rejected'; note?: string }) =>
    api.post<Wrapped<Lead>>(`${BASE}/leads/${id}/approval`, body),
  // Append-only Updates timeline. The denormalised `latest_update` columns
  // on `crm_leads` keep the list-view column fast; this endpoint is for the
  // full per-lead history rendered on the detail page.
  updates: (id: string, params?: { limit?: number }) =>
    api.get<Wrapped<LeadUpdate[]>>(`${BASE}/leads/${id}/updates${qs(params)}`),
  addUpdate: (id: string, body: { body: string }) =>
    api.post<Wrapped<LeadUpdate>>(`${BASE}/leads/${id}/updates`, body),
  // Edit (author-only) / delete (author or admin) a single timeline entry.
  editUpdate: (id: string, updateId: string, body: { body: string }) =>
    api.patch<Wrapped<LeadUpdate>>(`${BASE}/leads/${id}/updates/${updateId}`, body),
  deleteUpdate: (id: string, updateId: string) =>
    api.delete<Wrapped<{ deleted: true }>>(`${BASE}/leads/${id}/updates/${updateId}`),
};

// Inline type for the lead Updates timeline — kept local since it's only
// consumed by this API surface + the LeadUpdatesTimeline component. If the
// shape gets shared with mobile clients we'll promote it to types/crm.ts.
export interface LeadUpdate {
  id: string;
  lead_id: string;
  org_id: string;
  client_id: string | null;
  author_id: string;
  author_name?: string | null;
  body: string;
  created_at: string;
}

// Recorded outbound calling ("click-to-call"). The backend bridges the rep
// and the lead on a telephony provider, records the call, and delivers the
// recording into Conversation Analysis via the call_recording webhook. The
// endpoint is email-gated server-side (limited trial), so a 403 here is
// expected for anyone outside the trial — the button self-hides accordingly.
export interface ClickToCallResult {
  ok: boolean;
  provider: string;
  call_id: string | null;
  status: string | null;
  from: string;
  to: string;
  lead_id: string;
}
// Call log + answer-time report (backend GET /crm/telephony/calls[/summary], `ivr_call` module). Answer time is
// for incoming ANSWERED calls only; a client sees only its own calls.
export type CallDirection = 'incoming' | 'outgoing';
export type CallStatus = 'answered' | 'missed' | 'failed' | 'unknown';
export interface CallRow {
  id: string; call_key: string;
  call_direction: CallDirection | null; call_status: CallStatus;
  customer_number: string | null; agent_number: string | null; did_number: string | null;
  started_at: string | null; answered_at: string | null;
  answer_delay_sec: number | null; duration_sec: number | null; talk_sec: number | null;
  lead_id: string | null; lead_name: string | null;
  has_recording: boolean; missed_message_sent: boolean;
}
export interface CallSummary {
  total: number;
  by_direction: { incoming: number; outgoing: number };
  by_status: Record<string, number>;
  incoming: { total: number; missed: number; missed_pct: number };
  avg_answer_sec: number | null;
  total_talk_sec: number;
  agents: Array<{ agent_number: string; answered: number; avg_answer_sec: number | null; max_answer_sec: number | null }>;
  per_day: Array<{ day: string; total: number; missed: number }>;
  truncated: boolean;
}
export interface CallListParams { from?: string; to?: string; direction?: CallDirection | ''; status?: CallStatus | ''; q?: string; page?: number; limit?: number }
export const crmTelephony = {
  clickToCall: (body: { lead_id: string; to?: string | null; from?: string | null }) =>
    api.post<ClickToCallResult>(`${BASE}/telephony/click-to-call`, body),
  calls: (params?: CallListParams) =>
    api.get<Wrapped<CallRow[]>>(`${BASE}/telephony/calls${qs(params as Record<string, string | number | undefined>)}`),
  callsSummary: (params?: Omit<CallListParams, 'page' | 'limit'>) =>
    api.get<Wrapped<CallSummary>>(`${BASE}/telephony/calls/summary${qs(params as Record<string, string | undefined>)}`),
};

// ── Upsells ──────────────────────────────────────────────────────────
// Additional revenue logged against an existing deal and/or lead. Rendered
// as the "Upsells" section on both the deal- and lead-detail pages. The
// backend returns a bare array / object (not the Wrapped envelope).
export type UpsellStatus = 'proposed' | 'won' | 'lost';
export interface Upsell {
  id: string;
  deal_id: string | null;
  lead_id: string | null;
  amount: number;
  currency: string;
  quantity: number | null;
  product_id: string | null;
  product_name: string | null;
  status: UpsellStatus;
  note: string | null;
  occurred_at: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
}
export interface UpsellInput {
  deal_id?: string | null;
  lead_id?: string | null;
  amount: number | string;
  currency?: string;
  quantity?: number | string | null;
  product_name?: string | null;
  product_id?: string | null;
  status?: UpsellStatus;
  note?: string | null;
  occurred_at?: string | null;
}
// Responses pass through the /crm router's envelope override → {success, data}.
export const crmUpsells = {
  list: (params: { deal_id?: string; lead_id?: string }) =>
    api.get<Wrapped<Upsell[]>>(`${BASE}/upsells${qs(params)}`),
  create: (body: UpsellInput) => api.post<Wrapped<Upsell>>(`${BASE}/upsells`, body),
  remove: (id: string) => api.delete<Wrapped<{ ok: true }>>(`${BASE}/upsells/${id}`),
};

export const crmContacts = {
  ...crud<Contact>(`${BASE}/contacts`),
  activities: (id: string) => api.get<Wrapped<Activity[]>>(`${BASE}/contacts/${id}/activities`),
  deals: (id: string) => api.get<Wrapped<Deal[]>>(`${BASE}/contacts/${id}/deals`),
  notes: (id: string) => api.get<Wrapped<Note[]>>(`${BASE}/contacts/${id}/notes`),
  emails: (id: string) => api.get<Wrapped<EmailLog[]>>(`${BASE}/contacts/${id}/emails`),
};

// One thing that happened at a customer — a visit, a form, or a follow-up —
// mirrors the backend TimelineEvent shape (visitBridge.getAccountTimeline).
export interface AccountTimelineEvent {
  kind: 'visit' | 'submission' | 'activity';
  id: string;
  at: string | null;
  user_id: string | null;
  user_name: string | null;
  site_id?: string | null;
  title: string;
  detail?: string | null;
  status?: string | null;
  form_title?: string | null;
  answers?: Array<{ label: string; value: string | null; photo_url: string | null }>;
}
export interface AccountTimeline {
  account: Account;
  summary: {
    fe_count: number;
    visit_count: number;
    submission_count: number;
    activity_count: number;
    fes: Array<{ user_id: string; name: string | null; visits: number; submissions: number; last_at: string | null }>;
  };
  timeline: AccountTimelineEvent[];
}

// ── Spark & Ray (connected-B2B) account journey ─────────────────────────────
// Backend: Kinematic/src/services/crm/accountJourney.service.ts. Every array may be empty / missing, so
// consumers must read defensively (see lib/accountJourney.ts).
export interface AccountUpdate {
  id: string;
  account_id: string;
  contact_id: string | null;
  body: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  contact_name?: string | null;
  author_name?: string | null;
}

export type JourneyStepKey = 'lead' | 'account' | 'contacts' | 'visits' | 'followups' | 'deals' | 'expenses';
export interface JourneyStep {
  key: JourneyStepKey;
  label: string;
  count: number;
  state: 'done' | 'current' | 'todo';
  note?: string | null;
  at?: string | null;
}
export interface JourneyEvent {
  at: string | null;
  kind: string;
  title: string;
  detail?: string | null;
  ref?: string | null;
  who?: string | null;
}
export interface JourneyDealItem { name: string; quantity: number; unit_price: number }
export interface JourneyDeal {
  id: string; name: string; amount?: number | null; currency?: string | null; status?: string | null;
  stage_name?: string | null; stage_type?: string | null; quotation_no?: string | null;
  expected_close_date?: string | null; created_at?: string | null; items?: JourneyDealItem[] | null;
}
export interface JourneyExpense {
  id?: string; claim_no?: string | null; status?: string | null; total_amount?: number | null;
  form_ref_no?: string | null; form_submitted_at?: string | null; created_at?: string | null;
}
export interface JourneyTimelineRow {
  kind?: string; id?: string; at?: string | null; user_name?: string | null; title?: string;
  detail?: string | null; status?: string | null; form_title?: string | null; ref_no?: string | null;
}
export interface AccountJourney {
  account?: Partial<Account> | null;
  steps?: JourneyStep[] | null;
  summary?: Partial<AccountTimeline['summary']> | null;
  leads?: Array<{ id: string; first_name?: string | null; last_name?: string | null; company?: string | null; status?: string | null; created_at?: string | null }> | null;
  contacts?: Array<{ id: string; first_name?: string | null; last_name?: string | null; title?: string | null; phone?: string | null; email?: string | null; created_at?: string | null }> | null;
  updates?: AccountUpdate[] | null;
  visits?: JourneyTimelineRow[] | null;
  forms?: JourneyTimelineRow[] | null;
  activities?: JourneyTimelineRow[] | null;
  deals?: JourneyDeal[] | null;
  expenses?: JourneyExpense[] | null;
  events?: JourneyEvent[] | null;
}

export const crmAccounts = {
  ...crud<Account>(`${BASE}/accounts`),
  contacts: (id: string) => api.get<Wrapped<Contact[]>>(`${BASE}/accounts/${id}/contacts`),
  /** Spark & Ray: the plants (child accounts) under a parent company. The generic list filter applies
   *  parent_account_id as an equality match, so this needs no dedicated route. */
  children: (id: string) => api.get<Wrapped<Account[]>>(`${BASE}/accounts${qs({ parent_account_id: id, limit: 200 })}`),
  deals: (id: string) => api.get<Wrapped<Deal[]>>(`${BASE}/accounts/${id}/deals`),
  // Leads whose account_id = this account (GET /crm/accounts/:id/leads).
  leads: (id: string) => api.get<Wrapped<Lead[]>>(`${BASE}/accounts/${id}/leads`),
  activities: (id: string) => api.get<Wrapped<Activity[]>>(`${BASE}/accounts/${id}/activities`),
  notes: (id: string) => api.get<Wrapped<Note[]>>(`${BASE}/accounts/${id}/notes`),
  // Management timeline: every visit / form / follow-up, who visited, per-FE rollup.
  timeline: (id: string) => api.get<Wrapped<AccountTimeline>>(`${BASE}/accounts/${id}/timeline`),
  summarize: (id: string) => api.post<Wrapped<{ text: string }>>(`${BASE}/accounts/${id}/summarize`, {}),
  // Spark & Ray only (the backend 404s for every other tenant). "Recent updates" on an account, each
  // optionally from a named contact person of that account.
  updates: (id: string) => api.get<Wrapped<AccountUpdate[]>>(`${BASE}/accounts/${id}/updates`),
  addUpdate: (id: string, body: { body: string; contact_id?: string }) =>
    api.post<Wrapped<AccountUpdate>>(`${BASE}/accounts/${id}/updates`, body),
  editUpdate: (id: string, updateId: string, body: { body?: string; contact_id?: string | null }) =>
    api.patch<Wrapped<AccountUpdate>>(`${BASE}/accounts/${id}/updates/${updateId}`, body),
  deleteUpdate: (id: string, updateId: string) =>
    api.delete<unknown>(`${BASE}/accounts/${id}/updates/${updateId}`),
  // The whole path of a customer — lead → account → contacts → visits & forms → tasks → deals → expenses.
  journey: (id: string) => api.get<Wrapped<AccountJourney>>(`${BASE}/accounts/${id}/journey`),
  // Duplicate accounts: groups of look-alike names (min_score 0..1, 1 = exact), then merge one group into a kept account.
  // merge is admin-only (403 -> ApiError with a message); dry_run:true previews what would move without changing anything.
  similar: (params?: { min_score?: number }) =>
    api.get<Wrapped<SimilarAccountsResult>>(`${BASE}/accounts/similar${qs(params)}`),
  merge: (body: AccountMergeBody) => api.post<Wrapped<AccountMergeResult>>(`${BASE}/accounts/merge`, body),
};

export const crmDeals = {
  ...crud<Deal>(`${BASE}/deals`),
  moveStage: (id: string, body: { stage_id: string; reason?: string }) =>
    api.post<Wrapped<Deal>>(`${BASE}/deals/${id}/move-stage`, body),
  // Win contract (POST /deals/:id/win):
  //   actual_close_date — optional YYYY-MM-DD, backend defaults to today.
  //   amount            — the closed (won) value. Omit it and the backend
  //                       computes the value from custom_fields.closed_quantities
  //                       (SRS product flow), falling back to the deal's amount.
  //   create_balance_deal — when the won amount is a partial close (< deal
  //                       amount) the backend spawns an open "<name> (Balance)"
  //                       deal for the remainder and returns it additively as
  //                       `balance_deal` on the response.
  win: (id: string, body?: { actual_close_date?: string; reason?: string; amount?: number; create_balance_deal?: boolean }) =>
    api.post<Wrapped<Deal & { balance_deal?: Deal }>>(`${BASE}/deals/${id}/win`, body || {}),
  lose: (id: string, body?: { reason?: string; competitor?: string }) =>
    api.post<Wrapped<Deal>>(`${BASE}/deals/${id}/lose`, body || {}),
  setWinProbability: (id: string, body: { probability: number }) =>
    api.post<Wrapped<Deal>>(`${BASE}/deals/${id}/win-probability`, body),
  setNextAction: (id: string, body: { action: string; due_at?: string }) =>
    api.post<Wrapped<Deal>>(`${BASE}/deals/${id}/next-action`, body),
  history: (id: string) => api.get<Wrapped<DealHistoryEntry[]>>(`${BASE}/deals/${id}/history`),
  // Connected-B2B: what was spent to win this deal (expense claims linked to it), its visits and spend as a % of the deal value.
  expenses: (id: string) => api.get<Wrapped<EntityExpenses>>(`${BASE}/deals/${id}/expenses`),
  activities: (id: string) => api.get<Wrapped<Activity[]>>(`${BASE}/deals/${id}/activities`),
  contacts: (id: string) => api.get<Wrapped<DealContact[]>>(`${BASE}/deals/${id}/contacts`),
  notes: (id: string) => api.get<Wrapped<Note[]>>(`${BASE}/deals/${id}/notes`),
  listLineItems: (dealId: string) =>
    api.get<Wrapped<DealLineItem[]>>(`${BASE}/deals/${dealId}/line-items`),
  addLineItem: (dealId: string, body: Partial<DealLineItem> & { product_id?: string | null; quantity: number }) =>
    api.post<Wrapped<DealLineItem>>(`${BASE}/deals/${dealId}/line-items`, body),
};

export const crmLineItems = {
  update: (id: string, body: Partial<DealLineItem>) =>
    api.patch<Wrapped<DealLineItem>>(`${BASE}/line-items/${id}`, body),
  remove: (id: string) =>
    api.delete<Wrapped<{ success: true }>>(`${BASE}/line-items/${id}`),
};

export const crmPipelines = crud<Pipeline>(`${BASE}/pipelines`);
export const crmStages = crud<Stage>(`${BASE}/stages`);

export interface ActivitySummary {
  total: number;
  overdue: number;
  upcoming: number;
  completed: number;
  // Rows with no due_at AND no completed_at — surfaces the "missing"
  // bucket so view-axis tiles can be a true partition of total.
  undated: number;
  by_status: {
    open: number;
    in_progress: number;
    cancelled: number;
    completed: number;
    // NULL or legacy status — surfaces rows whose status was never
    // set so reps can find and fix them.
    unset: number;
  };
}
export interface RankedActivity {
  activity: Activity & Record<string, unknown>;
  score: number;
  reason: string;
}
export const crmActivities = {
  ...crud<Activity>(`${BASE}/activities`),
  calendar: (params: { from: string; to: string }) =>
    api.get<Wrapped<Activity[]>>(`${BASE}/activities/calendar${qs(params)}`),
  // Head-count summary that uses the same scope as the list. Tiles on
  // the activities page sum to total because each count is run
  // server-side instead of `.length` on the current page.
  summary: (params: Record<string, string | number | undefined> = {}) =>
    api.get<Wrapped<ActivitySummary>>(`${BASE}/activities/summary${qs(params)}`),
  // Deterministic (no AI call) urgency ranking of open activities — "what should I do first".
  // `team: true` asks for the manager/admin view over the whole client's worklist.
  nextBest: (params: { team?: boolean; limit?: number } = {}) =>
    api.get<Wrapped<RankedActivity[]>>(`${BASE}/activities/next-best${qs({
      team: params.team ? 'true' : undefined, limit: params.limit,
    })}`),
};

// Per-FE / per-hierarchy-level daily lead targets. Managers read/set.
export interface TargetsState {
  default_target: number;
  per_level: Array<{ hierarchy_level_id: string; target_value: number }>;
  per_user: Array<{ user_id: string; target_value: number }>;
}
export interface MyTarget { metric: string; period: string; target: number; achieved: number; }
export type LeaderboardPeriod = 'today' | 'week' | 'month';
export interface LeaderboardEntry {
  user_id: string; name: string; city: string | null;
  leads: number; target: number; pct: number | null;
}
export interface Leaderboard {
  period: LeaderboardPeriod;
  days: number;
  generated_at: string;
  stats: {
    participants: number;
    total_leads: number;
    average_leads: number;
    meeting_target: number;
    target_participants: number;
    top_performer: { name: string; leads: number } | null;
    lowest_performer: { name: string; leads: number } | null;
  };
  entries: LeaderboardEntry[];
  role_id?: string | null;
}
// ── Home aggregator ─────────────────────────────────────────────────
// Composes today's target + near-to-close leads + top 3 next-best
// actions (with reasoning) + today's activity stats + productivity
// tips into one payload so the Home page is a single round-trip.
export interface HomeNextAction {
  lead_id: string;
  lead_name: string;
  action: 'call' | 'whatsapp' | 'follow_up' | 'qualify' | 'meeting' | 'create_deal' | 'nurture';
  label: string;
  reason: string;
  urgency: 'high' | 'medium' | 'low';
  deeplink_path: string;
  score: number | null;
  score_grade: string | null;
}
export interface HomeNearLead {
  id: string;
  name: string;
  score: number | null;
  score_grade: string | null;
  lifecycle_stage: string | null;
  status: string | null;
  last_activity_at: string | null;
  days_since_touch: number | null;
  reason: string;
}
export interface HomePayload {
  today_target: {
    has_target: boolean;
    achieved: number;
    target: number;
    progress_pct: number;
    remaining: number;
    headline: string;
  };
  near_to_close: HomeNearLead[];
  next_actions: HomeNextAction[];
  today_activity: {
    total: number;
    by_type: Record<string, number>;
    last_activity_at: string | null;
  };
  productivity_tips: string[];
}
export const crmHome = {
  get: () => api.get<Wrapped<HomePayload>>(`${BASE}/home`),
};

// Rupee-target reads are always live: a rep logs an entry and the totals must move straight away. (And none of
// these endpoints are city-scoped — see NEVER_CITY_SCOPED in api.ts: they are per person, not per city.)
const LIVE = { noCache: true } as RequestInit;

export const crmTargets = {
  // `type` ('sales' | 'collection') switches the admin calls from the weekly lead target to the monthly rupee
  // target; left out, the request is byte-for-byte what it always was.
  get: (type?: TargetKind) => api.get<Wrapped<TargetsState>>(`${BASE}/targets${qs({ type })}`),
  mine: () => api.get<Wrapped<MyTarget>>(`${BASE}/targets/me`),
  set: (body: { user_id?: string | null; hierarchy_level_id?: string | null; target_value: number; all?: boolean; type?: TargetKind }) =>
    api.put<Wrapped<unknown>>(`${BASE}/targets`, body),
  leaderboard: (period: LeaderboardPeriod = 'today') =>
    api.get<Wrapped<Leaderboard>>(`${BASE}/targets/leaderboard${qs({ period })}`),
  // Hierarchy roles to choose from (org_roles), used by the leaderboard role picker.
  levels: (type?: TargetKind) => api.get<Wrapped<Array<{ id: string; name: string }>>>(`${BASE}/targets/levels${qs({ type })}`),
  /** The rupee board for the current month (the lead board takes `period`; this one ignores it). */
  rupeeLeaderboard: (type: TargetKind) => api.get<Wrapped<RupeeLeaderboard>>(`${BASE}/targets/leaderboard${qs({ type })}`, LIVE),
  /** The rupee target types this client has switched on — `types: []` (or an error) means the feature is off. */
  types: () => api.get<Wrapped<{ types: TargetType[] }>>(`${BASE}/targets/types`),
  /**
   * One salesperson's SALES-target drill-down for an IST month (default: current): resolved target,
   * achieved + pending, daily/weekly progress, the customers contributing this month, and
   * target-vs-achieved for the last 6 months. Achievement follows the client's basis (won deals for an
   * opted-in client such as Aadinath, logged entries otherwise). Manager-gated — 403 for non-managers. */
  salespersonDetail: (userId: string, month?: string) =>
    api.get<Wrapped<SalespersonDetail>>(`${BASE}/targets/salesperson/${userId}${qs({ month })}`, LIVE),
  /** The caller's own target and running total for the current month, per enabled type. */
  progress: () => api.get<Wrapped<TargetProgress>>(`${BASE}/targets/progress`, LIVE),
  entries: {
    /** Own entries by default; `all` / `user_id` are for approvers (403 otherwise). Newest first. */
    list: (p: TargetEntryQuery = {}) =>
      api.get<Wrapped<TargetEntry[]>>(
        `${BASE}/targets/entries${qs({ kind: p.kind, from: p.from, to: p.to, limit: p.limit, user_id: p.user_id, all: p.all ? 1 : undefined })}`, LIVE),
    create: (body: TargetEntryInput) => api.post<Wrapped<TargetEntry>>(`${BASE}/targets/entries`, body),
    /** The owner within 24 h of logging it, or an approver at any time. */
    remove: (id: string) => api.delete<Wrapped<{ id: string }>>(`${BASE}/targets/entries/${id}`),
  },
  getLeaderboardRole: () => api.get<Wrapped<{ role_id: string | null }>>(`${BASE}/targets/leaderboard-role`),
  setLeaderboardRole: (role_id: string | null) =>
    api.put<Wrapped<{ role_id: string | null }>>(`${BASE}/targets/leaderboard-role`, { role_id }),
  // Telecaller daily calls-count target — a separate metric from the lead /
  // rupee targets. Managers read/set a daily "N calls" goal (per user, per role
  // or org default); a telecaller reads their own progress via `callsMine`.
  callsGet: () => api.get<Wrapped<TargetsState>>(`${BASE}/targets/calls`),
  callsSet: (body: { user_id?: string | null; org_role_id?: string | null; hierarchy_level_id?: string | null; target_value: number; all?: boolean }) =>
    api.put<Wrapped<unknown>>(`${BASE}/targets/calls`, body),
  callsMine: () => api.get<Wrapped<MyTarget>>(`${BASE}/targets/calls/me`),
};

export const crmNotes = crud<Note>(`${BASE}/notes`);

// ── My Tasks ─────────────────────────────────────────────────────────
// A single row from GET /crm/my-tasks — the caller's OWN actionable
// activities (owner_id OR assigned_to = me), each enriched with the
// linked record's name and, crucially, who assigned it (`assigned_by` +
// `assigned_by_name`). `is_overdue` is computed server-side so the UI
// groups by urgency without re-deriving it from `due_at`. These are
// `crm_activities` rows, so a task may carry lead / contact / account /
// company / deal links at once; the UI picks the most specific to show.
export interface MyTask {
  id: string;
  type: string | null;
  subject: string | null;
  body: string | null;
  status: string | null;
  due_at: string | null;
  completed_at: string | null;
  activity_date: string | null;
  created_at: string | null;
  lead_id: string | null; lead_name: string | null; lead_phone: string | null;
  contact_id: string | null; contact_name: string | null;
  account_id: string | null; account_name: string | null;
  company_id: string | null; company_name: string | null;
  deal_id: string | null; deal_name: string | null;
  owner_id: string | null; owner_name: string | null;
  assigned_to: string | null; assigned_to_name: string | null;
  // The creator / assigner — "Assigned by {assigned_by_name}". Null when
  // the task has no distinct assigner (self-created), so the UI omits the line.
  assigned_by: string | null; assigned_by_name: string | null;
  is_overdue: boolean;
}
export interface MyTasksParams {
  status?: 'open' | 'in_progress' | 'completed' | 'cancelled';
  overdue?: boolean;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}
export const crmTasks = {
  ...crud<Task>(`${BASE}/tasks`),
  // The caller's own tasks (actionable by default). `/crm` is city-aware, but
  // these are the caller's OWN rows so the auto-attached ?city= is harmless.
  // `overdue` is only sent when true (the backend treats it as a flag), so an
  // unchecked toggle sends no param instead of overdue=false.
  myTasks: (params: MyTasksParams = {}) =>
    api.get<Wrapped<MyTask[]>>(`${BASE}/my-tasks${qs({
      status: params.status,
      overdue: params.overdue ? true : undefined,
      from: params.from,
      to: params.to,
      page: params.page,
      limit: params.limit,
    })}`),
};
export const crmEmailTemplates = crud<EmailTemplate>(`${BASE}/email-templates`);
export const crmEmails = {
  ...crud<EmailLog>(`${BASE}/emails`),
  // Send one email from the signed-in user's own connected Gmail account.
  sendViaGmail: (body: { to: string; subject: string; body_html: string; template_id?: string }) =>
    api.post<Wrapped<{ status?: string; suppressed?: string; error?: string | null }>>(`${BASE}/emails/send`, { ...body, via_gmail: true }),
  gmailStatus: () => api.get<{ connected: boolean; email?: string; can_send?: boolean }>('/api/v1/integrations/gmail/status'),
  gmailAuthorize: () =>
    api.get<{ url: string }>(`/api/v1/integrations/gmail/authorize?send=1&return=${encodeURIComponent('/dashboard/crm/emails/compose')}`),
};
export const crmLeadSources = crud<LeadSource>(`${BASE}/lead-sources`);
export const crmAssignmentRules = crud<AssignmentRule>(`${BASE}/assignment-rules`);
export const crmTerritories = crud<Territory>(`${BASE}/territories`);
export const crmAutomations = crud<Automation>(`${BASE}/automations`);
export const crmCustomFields = crud<CustomField>(`${BASE}/custom-fields`);

// ── Custom Objects (user-defined entity types) ───────────────────────────────
// Object-type defs + their records. A custom object's FIELDS are ordinary
// crm_custom_field_defs rows with entity_type = object.key, so field CRUD reuses
// `crmCustomFields` (list/create/update/remove with { entity_type: key }).
export interface CustomObject {
  id: string; org_id: string; client_id: string | null;
  key: string; label: string; label_plural: string;
  icon: string | null; description: string | null;
  is_active: boolean; created_at?: string; updated_at?: string;
}
export interface CustomRecord {
  id: string; object_id: string; org_id: string; client_id: string | null;
  title: string | null; data: Record<string, unknown>;
  owner_id: string | null; created_at?: string; updated_at?: string;
}
type CustomRecordBody = { title?: string | null; data?: Record<string, unknown>; owner_id?: string | null };
const CO_BASE = `${BASE}/custom-objects`;
export const crmCustomObjects = {
  list: () => api.get<Wrapped<CustomObject[]>>(CO_BASE),
  get: (key: string) => api.get<Wrapped<CustomObject>>(`${CO_BASE}/${key}`),
  create: (body: Partial<CustomObject>) => api.post<Wrapped<CustomObject>>(CO_BASE, body),
  update: (id: string, body: Partial<CustomObject>) => api.patch<Wrapped<CustomObject>>(`${CO_BASE}/${id}`, body),
  remove: (id: string) => api.delete<Wrapped<{ success: true }>>(`${CO_BASE}/${id}`),
  // records (addressed by the object's key)
  listRecords: (key: string, params?: Record<string, string | number | undefined | null>) =>
    api.get<Wrapped<{ rows: CustomRecord[]; total: number }>>(`${CO_BASE}/${key}/records${qs(params)}`),
  getRecord: (key: string, id: string) => api.get<Wrapped<CustomRecord>>(`${CO_BASE}/${key}/records/${id}`),
  createRecord: (key: string, body: CustomRecordBody) => api.post<Wrapped<CustomRecord>>(`${CO_BASE}/${key}/records`, body),
  updateRecord: (key: string, id: string, body: CustomRecordBody) => api.patch<Wrapped<CustomRecord>>(`${CO_BASE}/${key}/records/${id}`, body),
  removeRecord: (key: string, id: string) => api.delete<Wrapped<{ success: true }>>(`${CO_BASE}/${key}/records/${id}`),
};

// ── Cadences / flows (Phase-2 multi-step automation engine) ─────────────
export interface Flow {
  id: string; name: string; trigger_type: string;
  trigger_config?: { conditions?: unknown[] } | null;
  is_active?: boolean; client_id?: string | null;
  run_count?: number | null; last_run_at?: string | null; created_at?: string;
}
export interface FlowStep {
  id: string; flow_id: string;
  kind: 'action' | 'delay' | 'branch' | 'stop';
  position: number;
  action_type?: string | null;
  action_config?: Record<string, unknown> | null;
  delay?: { amount?: number; unit?: string } | null;
  next_step_id?: string | null;
  // Branch (condition gate): `branch.conditions` decide the path — pass follows
  // branch_true_step_id (null = fall through by position), fail follows
  // branch_false_step_id.
  branch?: { conditions?: unknown[] } | null;
  branch_true_step_id?: string | null;
  branch_false_step_id?: string | null;
}
export const crmFlows = {
  ...crud<Flow>(`${BASE}/flows`),
  testRun: (body: { flow_id: string; entity_type: string; entity_id: string }) =>
    api.post<Wrapped<{ ok: true; steps: number }>>(`${BASE}/flow-test-run`, body),
};
export const crmFlowSteps = crud<FlowStep>(`${BASE}/flow-steps`);

// KINI AI lead-form builder — generates a comprehensive custom-field set from
// a plain-English problem statement (Settings → Custom Fields). Two steps:
// clarifying questions, then the proposed fields; the UI previews + edits the
// fields and creates each via crmCustomFields.create.
export type KiniClarifyingQuestion = {
  id: string;
  kind: 'generic' | 'industry';
  question: string;
  help?: string;
  suggestions?: string[];
};
export type KiniProposedField = {
  field_key: string;
  label: string;
  field_type: CustomField['field_type'];
  required?: boolean;
  options?: string[];
  help?: string;
};
export const crmLeadFormAI = {
  questions: (body: { problem_statement: string; entity_type?: string }) =>
    api.post<Wrapped<{ industry: string; summary: string; questions: KiniClarifyingQuestion[] }>>(
      `${BASE}/ai/lead-form/questions`, body,
    ),
  generate: (body: { problem_statement: string; entity_type?: string; answers: { question: string; answer: string }[] }) =>
    api.post<Wrapped<{ formTitle: string; summary: string; fields: KiniProposedField[] }>>(
      `${BASE}/ai/lead-form/generate`, body,
    ),
};

// People Directory — per-client address book sitting alongside contacts.
// Same CRUD shape as the other CRM lookups, plus /bulk-import + /export
// + an adjacent /people-directory-types catalog the admin can extend
// (Dealer / Engineer / Architect / …) without a code change.
export interface PeopleDirectoryEntry {
  id?: string;
  first_name?: string | null;
  last_name?: string | null;
  mobile?: string | null;
  email?: string | null;
  address?: string | null;
  type?: string | null;
  city?: string | null;
  // Tenant-supplied identifier (employee id, dealer code, etc.).
  // Tata Tiscon writes it on every person to roll up their reports.
  code?: string | null;
  created_at?: string;
  updated_at?: string;
}
export interface PeopleDirectoryType {
  id?: string;
  name: string;
  is_active?: boolean;
  position?: number;
  created_at?: string;
}
export const crmPeopleDirectory = {
  ...crud<PeopleDirectoryEntry>(`${BASE}/people-directory`),
  bulkImport: (body: {
    rows: Array<Omit<PeopleDirectoryEntry, 'id' | 'created_at' | 'updated_at'>>;
    on_duplicate: 'skip' | 'update';
  }) =>
    api.post<Wrapped<{ added: number; updated: number; skipped: number; total: number }>>(
      `${BASE}/people-directory/bulk-import`, body,
    ),
  // CSV export uses the same scope + filter as the list endpoint and
  // returns raw text. Resolves via the api client's text-bypass branch
  // (Content-Type: text/csv), which we surface to the page via
  // window.open(...) instead.
  exportUrl: (q?: Record<string, string | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(q || {})) if (v) qs.set(k, v);
    return `${BASE}/people-directory/export${qs.toString() ? `?${qs.toString()}` : ''}`;
  },
};
export const crmPeopleDirectoryTypes = crud<PeopleDirectoryType>(`${BASE}/people-directory-types`);

// Lookup search — powers the new "linked record" custom-field picker.
// Returns up to 50 (id, label, raw) tuples from the chosen target
// table, optionally filtered by the admin-configured condition list.
export interface LookupHit { id: string; label: string; raw: Record<string, unknown> }
export const crmLookup = {
  search: (params: { target: string; q?: string; filter?: Array<{ field: string; op: string; value: unknown }>; ids?: string[] }) => {
    const qs = new URLSearchParams();
    qs.set('target', params.target);
    if (params.q) qs.set('q', params.q);
    if (params.filter && params.filter.length) qs.set('filter', JSON.stringify(params.filter));
    // Resolve-by-ids mode — the backend skips the per-user city/district
    // gate when `ids` is set so label hydration works for rows the
    // viewer can read but whose dealer/block is outside their effective
    // cities (e.g. a reassigned lead).
    if (params.ids && params.ids.length) qs.set('ids', params.ids.join(','));
    return api.get<Wrapped<LookupHit[]>>(`${BASE}/lookup/search?${qs.toString()}`);
  },
};

// Phase 2: Products + WhatsApp
export const crmProductCategories = crud<ProductCategory>(`${BASE}/product-categories`);
export const crmProducts = {
  ...crud<Product>(`${BASE}/products`),
  // Connected-B2B: import a spreadsheet of products (max 2000 rows per call). Makes / brands that are not in the lists
  // yet are added when `create_missing` is on; products whose reference already exists are updated when `update_existing` is on.
  bulk: (body: { rows: ProductBulkRow[]; create_missing?: boolean; update_existing?: boolean }) =>
    api.post<Wrapped<ProductBulkResult>>(`${BASE}/products/bulk`, body),
};
// Connected-B2B: the manufacturers ("Makes") and product brands a product is filed under. A brand is not a make.
export const crmMakes = crud<Make>(`${BASE}/makes`);
export const crmBrands = crud<Brand>(`${BASE}/brands`);

// Connected-B2B (Spark & Ray) lead-structure report: lead counts rolled up by
// group / company / plant / make / product, with optional drill-down filters.
export interface LeadStructureReportRow { id: string | null; name: string; lead_count: number; qty_total?: number }
export interface LeadStructureReportData {
  total_leads: number;
  by_group: LeadStructureReportRow[];
  by_company: LeadStructureReportRow[];
  by_plant: LeadStructureReportRow[];
  by_make: LeadStructureReportRow[];
  by_product: LeadStructureReportRow[];
}
export type LeadStructureFilters = Partial<Record<'group_id' | 'account_id' | 'site_id' | 'make_id' | 'product_id', string>>;

// Google Places proxy — the backend fronts the Places API so the key stays
// server-side. `search` returns a WIDER result set (up to 20) than the
// Google-JS-SDK autocomplete the address picker normally renders (~5), in the
// same { place_id, description } shape, powering the "Show more suggestions"
// affordance. lat/lng bias toward the rep's current location when available.
export interface PlaceSuggestion { place_id: string; description: string }
export interface PlaceDetails { address_line1: string; city?: string; state?: string; postal_code?: string; latitude?: number; longitude?: number }
export const crmPlaces = {
  // Backend Google Places proxy (used when the page has no Maps JS key): up to 5 predictions…
  autocomplete: (q: string, lat?: number | null, lng?: number | null) =>
    api.get<Wrapped<PlaceSuggestion[]>>(`${BASE}/places/autocomplete${qs({ q, lat: lat ?? undefined, lng: lng ?? undefined })}`),
  // …and the parsed address + coordinates for one of them.
  details: (placeId: string) =>
    api.get<Wrapped<PlaceDetails | null>>(`${BASE}/places/details${qs({ place_id: placeId })}`),
  search: (q: string, lat?: number | null, lng?: number | null) =>
    api.get<Wrapped<PlaceSuggestion[]>>(`${BASE}/places/search${qs({ q, lat: lat ?? undefined, lng: lng ?? undefined })}`),
};
// Account sites ("Addresses" on an account): GET /accounts/:id/sites, POST /sites, PATCH|DELETE /sites/:id.
export interface AccountSite {
  id: string; account_id: string;
  name: string;                       // the label, e.g. "Head office"
  site_type?: string | null;
  address_line1?: string | null; address_line2?: string | null;
  city?: string | null; state?: string | null; postal_code?: string | null; country?: string | null;
  latitude?: number | null; longitude?: number | null;
  phone?: string | null; notes?: string | null;
  created_at?: string; updated_at?: string;
}
export type AccountSiteInput = Partial<Omit<AccountSite, 'id' | 'created_at' | 'updated_at'>>;
export const crmSites = {
  forAccount: (accountId: string) => api.get<Wrapped<AccountSite[]>>(`${BASE}/accounts/${accountId}/sites`),
  create: (body: AccountSiteInput & { account_id: string; name: string }) => api.post<Wrapped<AccountSite>>(`${BASE}/sites`, body),
  update: (id: string, body: AccountSiteInput) => api.patch<Wrapped<AccountSite>>(`${BASE}/sites/${id}`, body),
  remove: (id: string) => api.delete<unknown>(`${BASE}/sites/${id}`),
};
export const crmWhatsappTemplates = crud<WhatsappTemplate>(`${BASE}/whatsapp-templates`);

export const crmWhatsapp = {
  send: (body: {
    to: string;
    body_text?: string;
    template_id?: string | null;
    template_variables?: Record<string, string>;
    media_url?: string;
    media_type?: 'image' | 'document' | 'audio' | 'video' | 'sticker';
    lead_id?: string | null;
    contact_id?: string | null;
    deal_id?: string | null;
  }) => api.post<Wrapped<{ id: string }>>(`${BASE}/whatsapp/send`, body),
  logs: (params?: Record<string, string | number | boolean | undefined | null>) =>
    api.get<Wrapped<WhatsappLog[]>>(`${BASE}/whatsapp/logs${qs(params)}`),
};

// ── WhatsApp Broadcasts (campaigns) — Phase 1 ──────────────────────────────
export interface BroadcastAudience {
  lead_ids?: string[];
  statuses?: string[];
  cities?: string[];
  states?: string[];
  countries?: string[];
  industries?: string[];
  tags?: string[];
  min_score?: number | null;
  search?: string | null;
}
export interface BroadcastVarSource { type: 'field' | 'literal'; key?: string; value?: string }
export type BroadcastVariableMap = Record<string, BroadcastVarSource>;
export type BroadcastStatus = 'draft' | 'scheduled' | 'sending' | 'paused' | 'completed' | 'cancelled' | 'failed';
export interface Broadcast {
  id: string;
  org_id: string;
  client_id: string | null;
  name: string;
  template_id: string;
  template_meta_name: string | null;
  template_language: string | null;
  variable_map: BroadcastVariableMap;
  audience: BroadcastAudience;
  status: BroadcastStatus;
  throttle_per_min: number;
  scheduled_at: string | null;
  total_recipients: number;
  sent_count: number;
  delivered_count: number;
  read_count: number;
  failed_count: number;
  skipped_count: number;
  reply_count: number;
  est_cost: number | null;
  actual_cost: number | null;
  started_at: string | null;
  completed_at: string | null;
  hold_until: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}
export type BroadcastRecipientStatus = 'queued' | 'sending' | 'sent' | 'delivered' | 'read' | 'failed' | 'skipped';
export interface BroadcastRecipient {
  id: string;
  broadcast_id: string;
  lead_id: string | null;
  phone: string;
  status: BroadcastRecipientStatus;
  skip_reason: string | null;
  failure_kind: string | null;
  attempts: number | null;
  provider_message_id: string | null;
  error: string | null;
  variables: Record<string, string> | null;
  sent_at: string | null;
  replied_at: string | null;
  updated_at: string;
}
export interface BroadcastPreview {
  counts: { candidates: number; eligible: number; no_phone: number; not_opted_in: number; opted_out: number; duplicate: number; frequency_capped: number; suppressed: number };
  sample: Array<{ lead_id: string; name: string; phone: string }>;
  est_cost: number | null;
  cost_currency: string | null;
}
export interface BroadcastSegment { id: string; org_id: string; client_id: string | null; name: string; audience: BroadcastAudience; created_at: string }
export interface BroadcastSuppression { id: string; org_id: string; phone_digits: string; lead_id: string | null; reason: string | null; created_at: string }
export interface BroadcastAnalytics {
  total_recipients: number;
  sent: number; delivered: number; read: number; failed: number; skipped: number; queued: number; replied: number;
  delivery_rate: number; read_rate: number; reply_rate: number; failure_rate: number;
  skip_reasons: Record<string, number>;
  failure_kinds: Record<string, number>;
  est_cost: number | null; actual_cost: number; cost_currency: string;
}
export interface BroadcastSettings {
  frequency_cap_max: number | null;
  frequency_cap_window_days: number;
  quiet_hours_start: number | null;
  quiet_hours_end: number | null;
  quiet_hours_tz: string;
  opt_out_keywords: string[] | null;
  cost_rates: Record<string, Record<string, number>> | null;
  reply_creates_task: boolean;
}
export interface CreateBroadcastBody {
  name: string;
  template_id: string;
  audience: BroadcastAudience;
  variable_map?: BroadcastVariableMap;
  throttle_per_min?: number;
  scheduled_at?: string | null;
}
export const crmBroadcasts = {
  list: (params?: Record<string, string | number | boolean | undefined | null>) =>
    api.get<Wrapped<Broadcast[]>>(`${BASE}/broadcasts${qs(params)}`),
  get: (id: string) => api.get<Wrapped<Broadcast>>(`${BASE}/broadcasts/${id}`),
  recipients: (id: string, params?: Record<string, string | number | boolean | undefined | null>) =>
    api.get<Wrapped<BroadcastRecipient[]>>(`${BASE}/broadcasts/${id}/recipients${qs(params)}`),
  analytics: (id: string) => api.get<Wrapped<BroadcastAnalytics>>(`${BASE}/broadcasts/${id}/analytics`),
  csvPath: (id: string) => `${BASE}/broadcasts/${id}/recipients.csv`,
  preview: (body: { audience: BroadcastAudience; variable_map?: BroadcastVariableMap; template_id?: string | null }) =>
    api.post<Wrapped<BroadcastPreview>>(`${BASE}/broadcasts/preview`, body),
  create: (body: CreateBroadcastBody) => api.post<Wrapped<Broadcast>>(`${BASE}/broadcasts`, body),
  launch: (id: string) => api.post<Wrapped<Broadcast>>(`${BASE}/broadcasts/${id}/launch`, {}),
  pause: (id: string) => api.post<Wrapped<Broadcast>>(`${BASE}/broadcasts/${id}/pause`, {}),
  resume: (id: string) => api.post<Wrapped<Broadcast>>(`${BASE}/broadcasts/${id}/resume`, {}),
  cancel: (id: string) => api.post<Wrapped<Broadcast>>(`${BASE}/broadcasts/${id}/cancel`, {}),
  process: (id: string) => api.post<Wrapped<Broadcast>>(`${BASE}/broadcasts/${id}/process`, {}),
  entitlement: () => api.get<Wrapped<{ enabled: boolean }>>(`${BASE}/broadcasts/entitlement`),
  usage: () => api.get<Wrapped<{ month: string; sent: number }>>(`${BASE}/broadcasts/usage`),
  getSettings: () => api.get<Wrapped<BroadcastSettings>>(`${BASE}/broadcasts/settings`),
  putSettings: (body: Partial<BroadcastSettings>) => api.put<Wrapped<BroadcastSettings>>(`${BASE}/broadcasts/settings`, body),
  // R1 · saved segments
  listSegments: () => api.get<Wrapped<BroadcastSegment[]>>(`${BASE}/broadcasts/segments`),
  createSegment: (body: { name: string; audience: BroadcastAudience }) => api.post<Wrapped<BroadcastSegment>>(`${BASE}/broadcasts/segments`, body),
  deleteSegment: (id: string) => api.delete<Wrapped<{ deleted: boolean }>>(`${BASE}/broadcasts/segments/${id}`),
  // R2 · suppression list
  listSuppressions: (params?: Record<string, string | number | undefined>) => api.get<Wrapped<BroadcastSuppression[]>>(`${BASE}/broadcasts/suppressions${qs(params)}`),
  addSuppressions: (body: { phones: string[]; reason?: string }) => api.post<Wrapped<{ added: number }>>(`${BASE}/broadcasts/suppressions`, body),
  removeSuppression: (id: string) => api.delete<Wrapped<{ deleted: boolean }>>(`${BASE}/broadcasts/suppressions/${id}`),
  // R3 · test send
  test: (id: string, phones: string[]) => api.post<Wrapped<{ sent: number; results: Array<{ phone: string; status: string; error?: string | null }> }>>(`${BASE}/broadcasts/${id}/test`, { phones }),
};

// Super-admin: WhatsApp Campaigns entitlement (paid add-on).
export interface BroadcastOrg { org_id: string; project_key: string | null; label: string | null; enabled: boolean; updated_at?: string | null }
export const broadcastEntitlementApi = {
  list: () => api.get<Wrapped<BroadcastOrg[]>>(`/api/v1/admin/broadcast-entitlement`),
  set: (orgId: string, body: { enabled: boolean; label?: string; project_key?: string | null }) =>
    api.put<Wrapped<BroadcastOrg>>(`/api/v1/admin/broadcast-entitlement/${orgId}`, body),
};

// ── Email Campaigns (bulk email — paid add-on, the email sibling of broadcasts)
export interface EmailAudience {
  lead_ids?: string[];
  marketing_consent?: boolean;
  status?: string[];
  source_ids?: string[];
  city?: string[];
  state?: string[];
  tags?: string[];
  is_b2c?: boolean;
}
export interface EmailCampaign {
  id: string;
  org_id: string;
  client_id: string | null;
  name: string;
  template_id: string | null;
  subject: string;
  body_html: string;
  from_email: string | null;
  audience: EmailAudience;
  status: 'draft' | 'sending' | 'paused' | 'completed' | 'cancelled' | 'failed';
  throttle_per_min: number;
  total: number; sent: number; failed: number; skipped: number;
  launched_at: string | null; completed_at: string | null;
  created_at: string; updated_at: string;
}
export interface EmailCampaignRecipient {
  id: string; campaign_id: string; email: string; first_name: string | null;
  // null only for engagement-driven rows (opened/clicked/…) sourced from the logs,
  // where the recipient's delivery status may be unknown.
  status: 'queued' | 'sending' | 'sent' | 'failed' | 'skipped' | null;
  skip_reason: string | null; error: string | null; sent_at: string | null; created_at: string;
  // Engagement from the linked crm_email_logs row (opt-in by data; 0/false/null
  // when the recipient has no log yet — e.g. still queued, skipped or failed).
  opened?: boolean; clicked?: boolean; open_count?: number; click_count?: number;
  engagement_status?: string | null;
  opened_at?: string | null; clicked_at?: string | null;
}
export interface EmailCampaignPreview {
  count: number;
  total_candidates: number;
  skipped: { no_email: number; duplicate: number; suppressed: number };
  subject: string;
  sample_html: string;
  sample_recipients: Array<{ email: string; first_name: string | null }>;
}
export interface EmailCampaignAnalytics {
  campaign: EmailCampaign;
  totals: { recipients: number; queued: number; sent: number; failed: number; skipped: number; delivered: number; bounced: number; opened: number; clicked: number; unsubscribed: number };
  open_rate: number; click_rate: number;
  skips: Record<string, number>;
}
export interface CreateEmailCampaignBody {
  name: string;
  template_id?: string | null;
  subject?: string;
  body_html?: string;
  body_text?: string;
  from_email?: string;
  audience: EmailAudience;
  throttle_per_min?: number;
}
export const crmEmailCampaigns = {
  list: (params?: Record<string, string | number | boolean | undefined | null>) =>
    api.get<Wrapped<EmailCampaign[]>>(`${BASE}/email-campaigns${qs(params)}`),
  get: (id: string) => api.get<Wrapped<EmailCampaign>>(`${BASE}/email-campaigns/${id}`),
  recipients: (id: string, params?: Record<string, string | number | boolean | undefined | null>) =>
    api.get<Wrapped<EmailCampaignRecipient[]>>(`${BASE}/email-campaigns/${id}/recipients${qs(params)}`),
  analytics: (id: string) => api.get<Wrapped<EmailCampaignAnalytics>>(`${BASE}/email-campaigns/${id}/analytics`),
  csvPath: (id: string, params?: Record<string, string | number | boolean | undefined | null>) =>
    `${BASE}/email-campaigns/${id}/recipients.csv${qs(params)}`,
  preview: (body: { audience: EmailAudience; template_id?: string | null; subject?: string; body_html?: string }) =>
    api.post<Wrapped<EmailCampaignPreview>>(`${BASE}/email-campaigns/preview`, body),
  create: (body: CreateEmailCampaignBody) => api.post<Wrapped<EmailCampaign>>(`${BASE}/email-campaigns`, body),
  // Dedicated recipient list (CSV/XLSX) — these become campaign recipients with
  // NO CRM leads created. parseRecipients is a stateless preview; createFromCsv
  // creates the draft campaign + inserts the recipients.
  parseRecipients: (file: File) => {
    const fd = new FormData(); fd.append('file', file);
    return api.postForm<Wrapped<{ count: number; total_candidates: number; skipped: { no_email: number; invalid: number; duplicate: number }; sample: Array<{ email: string; first_name: string | null }> }>>(`${BASE}/email-campaigns/parse-recipients`, fd);
  },
  createFromCsv: (file: File, body: { name: string; template_id?: string | null; from_email?: string; throttle_per_min?: number }) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('name', body.name);
    if (body.template_id) fd.append('template_id', body.template_id);
    if (body.from_email) fd.append('from_email', body.from_email);
    if (body.throttle_per_min != null) fd.append('throttle_per_min', String(body.throttle_per_min));
    return api.postForm<Wrapped<EmailCampaign>>(`${BASE}/email-campaigns/from-csv`, fd);
  },
  launch: (id: string) => api.post<Wrapped<EmailCampaign>>(`${BASE}/email-campaigns/${id}/launch`, {}),
  pause: (id: string) => api.post<Wrapped<EmailCampaign>>(`${BASE}/email-campaigns/${id}/pause`, {}),
  resume: (id: string) => api.post<Wrapped<EmailCampaign>>(`${BASE}/email-campaigns/${id}/resume`, {}),
  cancel: (id: string) => api.post<Wrapped<EmailCampaign>>(`${BASE}/email-campaigns/${id}/cancel`, {}),
  /** Re-send a finished campaign to ONLY the recipients whose send failed (bounced / unsubscribed / delivered ones are untouched). */
  resendFailed: (id: string) => api.post<Wrapped<{ campaign: EmailCampaign; requeued: number }>>(`${BASE}/email-campaigns/${id}/resend-failed`, {}),
  process: (id: string) => api.post<Wrapped<{ sent: number; failed: number; skipped: number; done: boolean }>>(`${BASE}/email-campaigns/${id}/process`, {}),
  entitlement: () => api.get<Wrapped<{ enabled: boolean }>>(`${BASE}/email-campaigns/entitlement`),
  usage: () => api.get<Wrapped<{ campaigns: number; emails_this_month: number }>>(`${BASE}/email-campaigns/usage`),
  // Connect Google → import the rep's saved Google contacts as leads.
  googleStatus: () => api.get<Wrapped<{ connected: boolean; email?: string; has_contacts_scope: boolean }>>(`${BASE}/email-campaigns/google/status`),
  googleSync: () => api.post<Wrapped<{ imported: number; merged: number; skipped: number; total: number; partial?: boolean }>>(`${BASE}/email-campaigns/google/sync`, {}),
  // Returns the Google consent URL; `returnPath` (an in-app /dashboard/ path) is
  // where the OAuth callback bounces back to after the user grants access.
  googleAuthorize: (returnPath: string) => api.get<{ url: string }>(`/api/v1/integrations/google/authorize?contacts=1&return=${encodeURIComponent(returnPath)}`),
};

// Super-admin: Email Campaigns entitlement (paid add-on).
export const emailCampaignEntitlementApi = {
  list: () => api.get<Wrapped<BroadcastOrg[]>>(`/api/v1/admin/email-campaign-entitlement`),
  set: (orgId: string, body: { enabled: boolean; label?: string; project_key?: string | null }) =>
    api.put<Wrapped<BroadcastOrg>>(`/api/v1/admin/email-campaign-entitlement/${orgId}`, body),
};

// Phase 3: States + Cities
export const crmStatesApi = {
  ...crud<CrmState>(`${BASE}/states`),
  cities: (id: string) => api.get<Wrapped<CrmCity[]>>(`${BASE}/states/${id}/cities`),
  seedIndian: () => api.post<Wrapped<{ states: number; cities: number }>>(`${BASE}/states/seed-indian`, {}),
};

export const crmCitiesApi = crud<CrmCity>(`${BASE}/cities`);

export const crmImport = {
  // Upload rides api.postForm so it carries the exact same auth + tenant +
  // project headers (X-Org-Id / X-Kinematic-Project / X-Client-Id /
  // X-Impersonate-User-Id) as the preview/commit calls below. A hand-built
  // header set previously routed the upload to a different Supabase project, so
  // the job was created there and preview then 404'd "Import job not found".
  upload: (formData: FormData) =>
    api.postForm<Wrapped<ImportJob>>(`${BASE}/import/upload`, formData),
  preview: (body: { job_id: string; mapping: Record<string, string> }) =>
    api.post<Wrapped<{ job: ImportJob; sample: Array<Record<string, unknown>> }>>(
      `${BASE}/import/preview`,
      body
    ),
  commit: (body: { job_id: string; default_owner_id?: string }) =>
    api.post<Wrapped<ImportJob>>(`${BASE}/import/commit`, body),
  getJob: (id: string) => api.get<Wrapped<ImportJob>>(`${BASE}/import/jobs/${id}`),
  listJobs: () => api.get<Wrapped<ImportJob[]>>(`${BASE}/import/jobs`),
};

// Activity bulk import — same three-stage shape as crmImport above,
// but pointed at the /import/activities/* endpoints so the backend
// can use the activity-specific resolver (lead/contact/deal/account
// by id, email, or phone) instead of the lead dedup orchestrator.
export const crmActivityImport = {
  upload: (formData: FormData) =>
    api.postForm<Wrapped<ImportJob>>(`${BASE}/import/activities/upload`, formData),
  preview: (body: { job_id: string; mapping: Record<string, string> }) =>
    api.post<Wrapped<{ mapped_sample: Array<Record<string, unknown>>; warnings: Array<{ row: number; reason: string }> }>>(
      `${BASE}/import/activities/preview`,
      body,
    ),
  commit: (body: { job_id: string }) =>
    api.post<Wrapped<ImportJob>>(`${BASE}/import/activities/commit`, body),
  getJob: (id: string) => api.get<Wrapped<ImportJob>>(`${BASE}/import/activities/jobs/${id}`),
  listJobs: () => api.get<Wrapped<ImportJob[]>>(`${BASE}/import/activities/jobs`),
};

export const crmAnalytics = {
  // `unit` swaps every monetary aggregation in the response from rupees to
  // kg derived from line items × product weight. Counts, win rate, and lead
  // score distribution are unit-independent.
  dashboardSummary: (range?: DateRangeParams, unit: 'inr' | 'weight' = 'inr') =>
    api.get<Wrapped<AnalyticsSummary>>(`${BASE}/analytics/dashboard-summary${qs({ ...range, unit })}`),
  dashboardComplete: (range?: DateRangeParams, unit: 'inr' | 'weight' = 'inr') =>
    api.get<Wrapped<{
      summary: AnalyticsSummary;
      funnel: FunnelPoint[];
      pipelineValue: PipelineValuePoint[];
      winRate: WinRatePoint[];
      forecast: ForecastPoint[];
      leadScoreDistribution: ScoreDistributionPoint[];
      unit?: 'inr' | 'weight';
    }>>(`${BASE}/analytics/dashboard-complete${qs({ ...range, unit })}`),
  pipelineValue: (range?: DateRangeParams, unit: 'inr' | 'weight' = 'inr') =>
    api.get<Wrapped<PipelineValuePoint[]>>(`${BASE}/analytics/pipeline-value${qs({ ...range, unit })}`),
  funnel: (range?: DateRangeParams) =>
    api.get<Wrapped<FunnelPoint[]>>(`${BASE}/analytics/funnel${qs({ ...range })}`),
  winRate: (by: 'rep' | 'source' | 'stage' = 'rep', range?: DateRangeParams) =>
    api.get<Wrapped<WinRatePoint[]>>(`${BASE}/analytics/win-rate${qs({ by, ...range })}`),
  // Per-rep KPI roll-up across the caller's hierarchy subtree. Drives
  // the "Team Performance" report — sticky-Total row + per-rep rows.
  teamPerformance: (range?: DateRangeParams) =>
    api.get<Wrapped<{
      total: TeamPerformanceRow;
      rows: TeamPerformanceRow[];
    }>>(`${BASE}/analytics/team-performance${qs({ ...range })}`),
  // Telecaller "Call Tracker" roll-up: per telecaller calls / connected /
  // interested / follow-ups + scheme ₹, plus a per-day series. Drives the
  // Telecaller Performance report.
  telecallerPerformance: (range?: DateRangeParams) =>
    api.get<Wrapped<{
      rows: TelecallerPerfRow[];
      daily: TelecallerPerfDaily[];
      totals: Omit<TelecallerPerfRow, 'user_id' | 'user_name'>;
      from: string;
      to: string;
    }>>(`${BASE}/analytics/telecaller-performance${qs({ ...range })}`),
  // Per-campaign roll-up (General / App & DigiGold / After-Sales) of the
  // telecaller's leads + logged calls. Drives the Campaign Insights report.
  campaignInsights: (range?: DateRangeParams) =>
    api.get<Wrapped<CampaignInsightsPayload>>(`${BASE}/analytics/campaign-insights${qs({ ...range })}`),
  // Monthly new-lead bar chart + today/week/month summaries for the
  // caller's hierarchy subtree.
  leadTracker: (months = 6) =>
    api.get<Wrapped<LeadTrackerPayload>>(`${BASE}/analytics/lead-tracker${qs({ months })}`),
  // One card per rep for a chosen day — attendance check-in, today's
  // visits achieved vs scheduled, and leads added.
  teamDaily: (date?: string) =>
    api.get<Wrapped<TeamDailyCard[]>>(`${BASE}/analytics/team-daily${qs({ date })}`),
  salesCycle: (range?: DateRangeParams) =>
    api.get<Wrapped<Array<{ stage: string; avg_days: number }>>>(`${BASE}/analytics/sales-cycle${qs({ ...range })}`),
  forecast: (period: 'month' | 'quarter' = 'quarter', range?: DateRangeParams, unit: 'inr' | 'weight' = 'inr') =>
    api.get<Wrapped<ForecastPoint[]>>(`${BASE}/analytics/forecast${qs({ period, ...range, unit })}`),
  activityHeatmap: () =>
    api.get<Wrapped<ActivityHeatPoint[]>>(`${BASE}/analytics/activity-heatmap`),
  leadSourceRoi: () =>
    api.get<Wrapped<SourceROIRow[]>>(`${BASE}/analytics/lead-source-roi`),
  leadScoreDistribution: (range?: DateRangeParams) =>
    api.get<Wrapped<ScoreDistributionPoint[]>>(`${BASE}/analytics/lead-score-distribution${qs({ ...range })}`),
  byState: () => api.get<Wrapped<StateCount[]>>(`${BASE}/analytics/by-state`),
};

// Structured lead fields returned by POST /crm/ai/extract-lead — the "Fill
// with voice" backend. Every field is nullable; the client maps the non-empty
// ones onto the Create Lead form (still gated by the field-override contract,
// so a value for an admin-hidden field never renders). Mirrors the backend +
// iOS ExtractedLead shape exactly.
// Structured activity fields returned by POST /crm/ai/extract-activity — the "Smart fill" / voice
// backend for the Log Activity form. `due_at` is only ever set when `status` is 'open'; `outcome`
// only when `status` is 'completed'. Mirrors the backend ExtractedActivity shape exactly.
export interface ExtractedActivity {
  type: 'call' | 'meeting' | 'email' | 'note' | 'task' | 'sms' | 'whatsapp';
  subject: string | null;
  body: string | null;
  due_at: string | null;
  status: 'open' | 'completed';
  outcome: string | null;
  priority: 'low' | 'normal' | 'medium' | 'high' | 'urgent' | null;
  source: 'ai' | 'heuristic';
}

export interface ExtractedLead {
  first_name: string | null;
  last_name: string | null;
  phone: string | null;                // 10-digit, digits only
  alternate_mobiles: string[] | null;
  email: string | null;
  company: string | null;
  title: string | null;
  industry: string | null;
  date_of_birth: string | null;        // YYYY-MM-DD when derivable
  gender: 'male' | 'female' | 'other' | 'prefer_not_to_say' | null;
  address_line1: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  country: string | null;
  preferred_contact_method: 'email' | 'phone' | 'whatsapp' | 'sms' | null;
  notes: string | null;
  source_hint: string | null;          // fuzzy-matched to the tenant's source list
  custom_fields: Record<string, string> | null;
}

export const crmAi = {
  scoreLead: (id: string) => api.post<Wrapped<LeadScore>>(`${BASE}/ai/score-lead/${id}`, {}),
  // Voice/text → structured lead fields. POSTs a short spoken description of a
  // prospect and returns the parsed fields so the lead form can pre-fill for
  // review. Unwraps `.data` (the api client already reads the body once + throws
  // a plain-language Error on a non-2xx, e.g. the monthly AI-limit 400). NOT a
  // KINI chat turn — it does not count against the monthly chat quota.
  extractLead: (body: { transcript: string; is_b2c: boolean }) =>
    api.post<Wrapped<ExtractedLead>>(`${BASE}/ai/extract-lead`, body).then((r) => r.data),
  // Voice/text → structured activity fields (type, subject, body, due date, status, outcome,
  // priority). Same shape of helper as extractLead: not a KINI chat turn, no quota spend, degrades
  // to a keyword guess server-side on any AI failure rather than erroring.
  extractActivity: (body: { transcript: string; now?: string }) =>
    api.post<Wrapped<ExtractedActivity>>(`${BASE}/ai/extract-activity`, body).then((r) => r.data),
  draftReply: (body: { lead_id?: string; deal_id?: string; thread?: string; tone?: string; goal?: string }) =>
    api.post<Wrapped<{ subject: string; body_html: string; body_text: string }>>(
      `${BASE}/ai/draft-reply`,
      body
    ),
  // Purpose-built email TEMPLATE generator (KINI AI Generate). Returns a
  // ready-to-edit template with {{placeholders}} and detected variables.
  draftEmailTemplate: (body: { goal: string; tone?: string; audience?: string; language?: string }) =>
    api.post<Wrapped<{ name: string; subject: string; body_html: string; body_text: string; variables: string[]; category: string }>>(
      `${BASE}/ai/draft-email-template`,
      body
    ),
  nextBestAction: (dealId: string) =>
    api.post<Wrapped<NextBestAction>>(`${BASE}/ai/next-best-action/${dealId}`, {}),
  // Lead variant — mounted at a more-specific path so the deal route
  // (/:dealId) and the lead route (/lead/:leadId) don't collide.
  nextBestActionLead: (leadId: string) =>
    api.post<Wrapped<NextBestAction>>(`${BASE}/ai/next-best-action/lead/${leadId}`, {}),
  // Ranks `candidateIds` by historical conversion fit for this lead (see
  // leadRouting.service.ts) — used by the assignment-rules "AI-ranked" mode
  // preview and the lead-detail explain panel.
  leadRoutingPreview: (leadId: string, candidateIds: string[]) =>
    api.post<Wrapped<LeadRoutingCandidate[]>>(`${BASE}/ai/lead-routing/preview/${leadId}`, { candidate_ids: candidateIds }),
  // On-demand re-score for one lead (see coldLeadRisk.service.ts) — the same
  // scorer a periodic backend sweep uses to keep Lead.ghost_risk_score fresh.
  // Read-only: does not persist, so it's safe to call just to refresh a chip.
  coldLeadRiskPreview: (leadId: string) =>
    api.get<Wrapped<GhostRiskResult | null>>(`${BASE}/ai/cold-lead-risk/preview/${leadId}`),
  // Module 2 (conversational pre-qualification bot). startLeadPrequal throws
  // (via the api client's ApiError, with `.status`/`.body.code`) on 403
  // PREQUAL_DISABLED / 404 NOT_FOUND / 400 NO_PHONE / 409 ALREADY_ACTIVE —
  // the lead-detail card branches on those rather than a generic failure toast.
  getLeadPrequal: (leadId: string) =>
    api.get<Wrapped<PrequalSession | null>>(`${BASE}/ai/lead-prequal/${leadId}`),
  startLeadPrequal: (leadId: string) =>
    api.post<Wrapped<PrequalSession>>(`${BASE}/ai/lead-prequal/start/${leadId}`, {}),
  // Module 4 (lead enrichment). Runs once automatically right after a lead
  // is created; this is the manual re-run ("Enrich now") for an older lead
  // or one whose requirement changed. `data` is null when the model call
  // or parse failed — nothing was written, so the lead's existing
  // enrichment_* fields (if any) are unchanged.
  enrichLead: (leadId: string) =>
    api.post<Wrapped<LeadEnrichmentResult | null>>(`${BASE}/ai/lead-enrichment/${leadId}`, {}),
  // Module 5 (semantic duplicate detection). Runs once automatically right
  // after a lead is created; this is the manual re-check for an older lead.
  // `data` is null when the model call or parse failed — nothing was
  // written. `dismissLeadDuplicate` is the rep's "not a duplicate" action.
  checkLeadDuplicates: (leadId: string) =>
    api.post<Wrapped<DuplicateFlag | null>>(`${BASE}/ai/lead-duplicates/${leadId}`, {}),
  dismissLeadDuplicate: (leadId: string) =>
    api.post<Wrapped<{ success: true }>>(`${BASE}/ai/lead-duplicates/${leadId}/dismiss`, {}),
  // Module 6 (sentiment-triggered escalation). The sentiment reading itself
  // only ever comes from an inbound WhatsApp reply or a rep note — there's
  // no manual "re-check" here. This is the manager's "seen it, handling it",
  // which clears the needs-attention banner without touching the reading.
  acknowledgeSentimentEscalation: (leadId: string) =>
    api.post<Wrapped<{ success: true }>>(`${BASE}/ai/lead-sentiment/${leadId}/acknowledge`, {}),
  // Module 7 (pipeline anomaly detection). Unlike every module above, these
  // aren't scoped to one lead — a periodic backend sweep (see
  // pipelineAnomaly.service.ts) keeps this org-wide feed fresh on its own;
  // listPipelineAnomalies just reads it. checkPipelineAnomaliesNow forces an
  // immediate re-sweep (scoped to the caller's own org) rather than waiting
  // for the next tick. acknowledgePipelineAnomaly is a manager's "seen it,
  // handling it" — it does not clear the underlying condition, so a sweep
  // that still finds the same problem opens a fresh row rather than
  // reopening the acknowledged one.
  listPipelineAnomalies: () =>
    api.get<Wrapped<PipelineAnomaly[]>>(`${BASE}/ai/pipeline-anomalies`),
  checkPipelineAnomaliesNow: () =>
    api.post<Wrapped<{ checked: number; opened: number; refreshed: number; anomalies: PipelineAnomaly[] }>>(`${BASE}/ai/pipeline-anomalies/check-now`, {}),
  acknowledgePipelineAnomaly: (id: string) =>
    api.post<Wrapped<{ success: true }>>(`${BASE}/ai/pipeline-anomalies/${id}/acknowledge`, {}),
  // Module 8 (AI-drafted outreach sequences). draftOutreachSequence throws
  // (via the api client's ApiError, with `.status`/`.body.code`) on 404
  // NOT_FOUND / 409 ALREADY_ACTIVE, and resolves with `data: null` (nothing
  // was written) on a 502 DRAFT_FAILED — the rep just tries again. From
  // activation on, everything is mechanical: a backend sweep sends each due
  // step with no further LLM calls, so there's nothing to re-poll here.
  getOutreachSequences: (leadId: string) =>
    api.get<Wrapped<OutreachSequence[]>>(`${BASE}/ai/outreach-sequences/${leadId}`),
  draftOutreachSequence: (leadId: string, goal?: string) =>
    api.post<Wrapped<OutreachSequence | null>>(`${BASE}/ai/outreach-sequences/${leadId}/draft`, goal ? { goal } : {}),
  updateOutreachStep: (stepId: string, patch: { subject?: string | null; body?: string; day_offset?: number }) =>
    api.patch<Wrapped<OutreachSequence['steps'][number]>>(`${BASE}/ai/outreach-sequences/steps/${stepId}`, patch),
  activateOutreachSequence: (sequenceId: string) =>
    api.post<Wrapped<OutreachSequence>>(`${BASE}/ai/outreach-sequences/${sequenceId}/activate`, {}),
  pauseOutreachSequence: (sequenceId: string) =>
    api.post<Wrapped<{ success: true }>>(`${BASE}/ai/outreach-sequences/${sequenceId}/pause`, {}),
  resumeOutreachSequence: (sequenceId: string) =>
    api.post<Wrapped<{ success: true }>>(`${BASE}/ai/outreach-sequences/${sequenceId}/resume`, {}),
  cancelOutreachSequence: (sequenceId: string) =>
    api.post<Wrapped<{ success: true }>>(`${BASE}/ai/outreach-sequences/${sequenceId}/cancel`, {}),
  // Module 9 (voice-of-customer trend mining). Same shape as Module 7's
  // org-wide feed — a periodic backend sweep (see voiceOfCustomer.service.ts)
  // keeps this fresh on its own; listVoiceOfCustomerThemes just reads the
  // latest period. checkVoiceOfCustomerThemesNow forces an immediate re-sweep
  // scoped to the caller's own org/client. Pure read-only insights: no
  // acknowledge route, unlike Module 7 — there's no alert state here.
  listVoiceOfCustomerThemes: () =>
    api.get<Wrapped<VocTheme[]>>(`${BASE}/ai/voice-of-customer`),
  checkVoiceOfCustomerThemesNow: () =>
    api.post<Wrapped<{ pairsChecked: number; pairsWithThemes: number; themesInserted: number; themes: VocTheme[] }>>(`${BASE}/ai/voice-of-customer/check-now`, {}),
  winProbability: (dealId: string) =>
    api.post<Wrapped<WinProbability>>(`${BASE}/ai/win-probability/${dealId}`, {}),
  summarizeAccount: (id: string) =>
    api.post<Wrapped<{ summary: string; highlights: string[] }>>(`${BASE}/ai/summarize/account/${id}`, {}),
  summarizeDeal: (id: string) =>
    api.post<Wrapped<{ summary: string; highlights: string[] }>>(`${BASE}/ai/summarize/deal/${id}`, {}),
  chat: (body: {
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    system?: string;
    context?: KiniContext;
  }) =>
    api.post<Wrapped<{ text: string; cards?: KiniCard[] }>>(`${BASE}/ai/chat`, body),
  // Inline ✨ Suggest on the lead-update box. Single-shot helper — does NOT
  // count against the monthly KINI chat quota.
  suggestFromUpdate: (body: { lead_id: string; draft: string }) =>
    api.post<Wrapped<UpdateSuggestion>>(`${BASE}/ai/suggest-from-update`, body),
};

export const crmSettings = {
  get: () => api.get<Wrapped<CrmSettings>>(`${BASE}/settings`),
  update: (body: { config?: Record<string, unknown>; business_type?: BusinessType }) =>
    api.patch<Wrapped<CrmSettings>>(`${BASE}/settings`, body),
  seedDefaults: () => api.post<Wrapped<{ seeded: number }>>(`${BASE}/settings/seed-defaults`, {}),

  // ── Section overrides (Client Management) ─────────────────────────────────
  //
  // Which cards a client's pages show, and what they are called. The client id goes in the PATH, not in the
  // X-Client-Id header: in Client Management the operator is NOT acting as the client, so the server has to
  // resolve the CLIENT's own organisation to reach the settings row their apps read. Sent as a header, this
  // would write the operator's own row and never reach a device.
  //
  // `get`/`update` above stay as they are — the client-facing read the apps and the settings pages use.
  getSections: (clientId: string) =>
    api.get<Wrapped<{
      org_id: string;
      section_overrides: Record<string, { hidden?: boolean; label?: string; order?: number }>;
      sections: Array<{ key: string; locked?: boolean }>;
    }>>(`${BASE}/section-overrides/${clientId}`),
  // A patch in effect: send only what changed. `null` for a whole section, or for one property, resets it to
  // the built-in default rather than storing a decision.
  saveSections: (
    clientId: string,
    section_overrides: Record<string, { hidden?: boolean | null; label?: string | null; order?: number | null } | null>,
  ) =>
    api.put<Wrapped<{ org_id: string; section_overrides: Record<string, { hidden?: boolean; label?: string; order?: number }> }>>(
      `${BASE}/section-overrides/${clientId}`,
      { section_overrides },
    ),
};

// ── Scheduled report digests ─────────────────────────────────────────────────
export type DigestFrequency = 'daily' | 'weekly' | 'monthly';
export interface ReportSchedule {
  id: string;
  name: string;
  report_key: string;
  config?: Record<string, unknown> | null;
  frequency: DigestFrequency;
  send_hour: number;
  day_of_week?: number | null;
  day_of_month?: number | null;
  to_emails: string[];
  is_active: boolean;
  last_run_at?: string | null;
  next_run_at?: string | null;
  created_at?: string;
}
export type ReportScheduleInput = Omit<ReportSchedule, 'id' | 'last_run_at' | 'next_run_at' | 'created_at'>;

export const crmReportSchedules = {
  catalog: () => api.get<Wrapped<Array<{ key: string; label: string }>>>(`${BASE}/report-schedules/catalog`),
  list: () => api.get<Wrapped<ReportSchedule[]>>(`${BASE}/report-schedules`),
  create: (body: Partial<ReportScheduleInput>) => api.post<Wrapped<ReportSchedule>>(`${BASE}/report-schedules`, body),
  update: (id: string, body: Partial<ReportScheduleInput>) => api.patch<Wrapped<ReportSchedule>>(`${BASE}/report-schedules/${id}`, body),
  remove: (id: string) => api.delete<Wrapped<{ success: true }>>(`${BASE}/report-schedules/${id}`),
  runNow: (id: string) => api.post<Wrapped<{ sent: number; recipients: number }>>(`${BASE}/report-schedules/${id}/run-now`, {}),
};

// ── Lead-source integrations (admin) ─────────────────────────────────────────────
// Note: integrations live at /api/v1/integrations (not under /crm) on
// the backend because the public webhook ingestion routes need to be
// mounted before the auth catch-all. The dashboard surfaces them as a
// CRM Settings child page anyway — the URL doesn't need to match.
const INTEGRATIONS_BASE = '/api/v1/integrations';

export const crmIntegrations = {
  list: () => api.get<Wrapped<Integration[]>>(INTEGRATIONS_BASE),
  get: (id: string) => api.get<Wrapped<Integration>>(`${INTEGRATIONS_BASE}/${id}`),
  create: (body: {
    provider: IntegrationProvider;
    label?: string;
    config?: Record<string, unknown>;
    credentials?: Record<string, unknown>;
  }) => api.post<Wrapped<Integration>>(INTEGRATIONS_BASE, body),
  update: (id: string, body: {
    label?: string;
    status?: string;
    config?: Record<string, unknown>;
    credentials?: Record<string, unknown>;
  }) => api.patch<Wrapped<Integration>>(`${INTEGRATIONS_BASE}/${id}`, body),
  remove: (id: string) => api.delete<Wrapped<{ success: true }>>(`${INTEGRATIONS_BASE}/${id}`),
  test: (id: string) => api.post<Wrapped<{ ok: boolean; status: string }>>(`${INTEGRATIONS_BASE}/${id}/test`, {}),
  events: (id: string, limit: number = 50) =>
    api.get<Wrapped<InboundEvent[]>>(`${INTEGRATIONS_BASE}/${id}/events?limit=${limit}`),
  /** "Connect with Facebook" — same shape as crmEmailCampaigns.googleAuthorize:
   *  returns the Meta consent URL to redirect the browser to. The backend
   *  signs org/user/project/client into the state so the public callback
   *  (no auth header — Meta redirects there directly) can attribute the
   *  connected Page(s) to the right tenant. */
  metaAuthorize: () => api.get<{ url: string }>(`${INTEGRATIONS_BASE}/meta/authorize`),
  /** IndiaMART only — pull the Lead Manager Pull API right now instead of
   *  waiting for the 5-minute scheduler. `force` skips the 5-minute floor;
   *  leave it off unless backfilling, because more than 5 hits a minute gets
   *  IndiaMART to block the seller's key for 15 minutes. */
  sync: (id: string, force = false) =>
    api.post<Wrapped<{ integrations: number; attempted: number; created: number; merged: number; skipped: number; errors: number }>>(
      `${INTEGRATIONS_BASE}/${id}/sync`, { force },
    ),
};

// --- Integration marketplace: "request this" interest capture for the
// not-yet-built apps the Marketplace page shows alongside working ones ---
export const crmIntegrationRequests = {
  create: (body: { provider_key: string; provider_label: string; note?: string }) =>
    api.post<Wrapped<{ id: string }>>(`${BASE}/integration-requests`, body),
};

// --- Developer: Zapier/Make marketplace card's inbound (scoped API keys)
// and outbound (webhook subscriptions) halves. Org/client-admin only. ---
const DEVELOPER_BASE = '/api/v1/crm/developer';

export interface DeveloperApiKey {
  id: string;
  org_id: string;
  client_id: string | null;
  label: string;
  key_prefix: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface WebhookSubscription {
  id: string;
  label: string;
  event: 'lead.created' | 'deal.won';
  target_url: string;
  is_active: boolean;
  created_at: string;
  last_triggered_at: string | null;
  last_status: number | null;
  last_error: string | null;
}

export const crmDeveloperApi = {
  listKeys: () => api.get<Wrapped<DeveloperApiKey[]>>(`${DEVELOPER_BASE}/api-keys`),
  /** Raw key is returned ONCE, here, and never again — show it, then discard. */
  createKey: (label: string) => api.post<Wrapped<{ id: string; key: string }>>(`${DEVELOPER_BASE}/api-keys`, { label }),
  revokeKey: (id: string) => api.delete<void>(`${DEVELOPER_BASE}/api-keys/${id}`),

  listWebhooks: () => api.get<Wrapped<WebhookSubscription[]>>(`${DEVELOPER_BASE}/webhook-subscriptions`),
  /** Signing secret is returned ONCE, here, and never again. */
  createWebhook: (body: { label: string; event: 'lead.created' | 'deal.won'; target_url: string }) =>
    api.post<Wrapped<WebhookSubscription & { secret: string }>>(`${DEVELOPER_BASE}/webhook-subscriptions`, body),
  toggleWebhook: (id: string, is_active: boolean) =>
    api.patch<void>(`${DEVELOPER_BASE}/webhook-subscriptions/${id}`, { is_active }),
  removeWebhook: (id: string) => api.delete<void>(`${DEVELOPER_BASE}/webhook-subscriptions/${id}`),
};

// --- Consent ledger (DPDP §6/§7/§9) ---
export interface ConsentRecord {
  id: string;
  org_id: string;
  client_id: string | null;
  subject_type: 'lead' | 'contact' | 'employee';
  subject_id: string | null;
  purpose: string;
  consented: boolean;
  method: 'in_app' | 'web_form' | 'verbal' | 'imported' | 'api';
  source: string | null;
  notice_version: string | null;
  actor_user_id: string | null;
  notes: string | null;
  created_at: string;
  withdrawn_at: string | null;
  withdrawn_by: string | null;
}

const CONSENT_BASE = `${BASE}/consent`;
export const crmConsent = {
  list: (params?: { subject_type?: string; subject_id?: string; purpose?: string }) =>
    api.get<ConsentRecord[]>(`${CONSENT_BASE}${qs(params)}`),
  record: (body: {
    subject_type: 'lead' | 'contact' | 'employee';
    subject_id?: string | null;
    purpose: string;
    consented?: boolean;
    method: 'in_app' | 'web_form' | 'verbal' | 'imported' | 'api';
    source?: string | null;
    notice_version?: string | null;
    notes?: string | null;
  }) => api.post<ConsentRecord>(CONSENT_BASE, body),
  withdraw: (body: { id?: string; subject_type?: string; subject_id?: string; purpose?: string }) =>
    api.post<{ withdrawn: number }>(`${CONSENT_BASE}/withdraw`, body),
};

// --- Marketing / ad-hoc field visits (GPS Start→End tied to a lead) ---
// Stored as crm_activities rows (metadata.kind='marketing_visit'); the backend
// enriches each row with owner/assignee + linked-lead names. Surfaced in the
// dashboard "Field Visits" tab for tenants running the flow (Rajkamal today).
export interface MarketingVisit {
  id: string;
  status: string;                 // 'planned' (in progress) | 'completed'
  subject: string | null;
  lead_id: string | null;
  client_id: string | null;
  owner_id: string | null;
  assigned_to: string | null;
  owner_name?: string | null;
  assigned_to_name?: string | null;
  lead_name?: string | null;
  lead_phone?: string | null;
  outcome?: string | null;
  body?: string | null;           // end-of-visit notes
  due_at?: string | null;
  completed_at?: string | null;
  created_at?: string | null;
  metadata?: {
    kind?: string;
    visit?: {
      phase?: 'in_progress' | 'completed';
      started_at?: string | null;
      start_lat?: number | null;
      start_lng?: number | null;
      ended_at?: string | null;
      end_lat?: number | null;
      end_lng?: number | null;
      purpose?: string | null;
      next_followup_at?: string | null;
    } | null;
  } | null;
}

export const crmMarketingVisits = {
  list: (params?: { status?: 'planned' | 'completed'; mine?: boolean }) =>
    api.get<Wrapped<MarketingVisit[]>>(`${BASE}/marketing-visits${qs(params)}`),
};

// After-Sales Feedback module (telecaller Phase 1): admin data entry + bulk
// import + the auto-assignment target. All endpoints are admin-gated and
// client-scoped server-side; responses ride the shared {success,data} envelope.
export const crmAfterSales = {
  // Telecaller directory for the assignment picker.
  telecallers: () => api.get<Wrapped<AfterSalesTelecaller[]>>(`${BASE}/after-sales/telecallers`),
  // Current assignment config + the telecaller directory (one round-trip).
  getAssignment: () => api.get<Wrapped<AfterSalesConfig>>(`${BASE}/after-sales/assignment`),
  // Partial update — only the keys you send change.
  setAssignment: (body: { telecaller_id?: string | null; round_robin_pool?: string[] }) =>
    api.put<Wrapped<AfterSalesConfig>>(`${BASE}/after-sales/assignment`, body),
  // Manual single-record create (201, or 409 when the phone already exists).
  createRecord: (body: AfterSalesRecordInput) =>
    api.post<Wrapped<{ lead: Lead; owner_id: string | null; assigned: boolean }>>(`${BASE}/after-sales/records`, body),
  // Bulk CSV / Excel upload — rides api.postForm so it carries the same auth +
  // tenant + city scope as every other request.
  importRecords: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return api.postForm<Wrapped<AfterSalesImportResult>>(`${BASE}/after-sales/import`, fd);
  },
  // Admin list of after-sales records (newest first).
  listRecords: (params?: { limit?: number; search?: string }) =>
    api.get<Wrapped<AfterSalesRecordRow[]>>(`${BASE}/after-sales/records${qs(params)}`),
};

// ── Reports — Engineer Scorecard (connected-B2B / Spark & Ray only) ──────────
// Directors' view of each sales engineer over a date range, bucketed by
// day / week / month. Backend: GET /api/v1/crm/reports/engineer-scorecard
// (404 { code:'NOT_AVAILABLE' } on a non-B2B tenant). Values are rupees (2dp).
export type ScorecardGranularity = 'day' | 'week' | 'month';

export interface EngineerScorecardBucket {
  bucket_start: string;
  leads_count: number;
  orders_won: number;
  order_value: number;
}

export interface EngineerScorecardRow {
  user_id: string;
  name: string;
  /** Null when attendance is not wired for this tenant — render as "—". */
  attendance_days: number | null;
  leads_count: number;
  orders_won: number;
  quoted_value: number;
  order_value: number;
  brands: string[];
  buckets: EngineerScorecardBucket[];
}

export interface EngineerScorecardTotals {
  leads_count: number;
  orders_won: number;
  quoted_value: number;
  order_value: number;
  brands: string[];
}

export interface EngineerScorecardPayload {
  range: { from: string; to: string; granularity: ScorecardGranularity };
  engineers: EngineerScorecardRow[];
  totals: EngineerScorecardTotals;
  /** False when attendance isn't available for the workspace — render "—". */
  attendance_available: boolean;
}

// ── Reports — Business Report (connected-B2B / Spark & Ray only) ──────────────
// A flexible directors' report: pick a grouping (engineer / industry / brand /
// product / account) and see deal value, orders and cost per group, with scope
// + per-dimension filters. Backend: GET /api/v1/crm/reports/business
// (404 { code:'NOT_AVAILABLE' } on a non-B2B tenant). Values are rupees (2dp).
//
// Fan-out note: when grouping by `brand` or `product`, a deal that carries
// several brands/products is counted in EACH of its rows, so the rows can sum
// to more than the totals — the totals are deduped (each deal once).
export type BusinessGroupBy = 'engineer' | 'industry' | 'brand' | 'product' | 'account';
export type BusinessScope = 'own' | 'supervised' | 'all';

export interface BusinessReportRow {
  key: string;
  label: string;
  leads_count: number;
  orders_won: number;
  quoted_value: number;
  order_value: number;
  brands: string[];
  /** Null when cost isn't available for the row (render as "—"). */
  cost: number | null;
}

export interface BusinessReportTotals {
  leads_count: number;
  orders_won: number;
  quoted_value: number;
  order_value: number;
  brands: string[];
  /** Null when cost isn't available (render as "—"). */
  cost: number | null;
}

export interface BusinessReportFilters {
  engineer_id: string | null;
  industry: string | null;
  brand: string | null;
  product_id: string | null;
  account_id: string | null;
}

export interface BusinessReportPayload {
  range: { from: string; to: string };
  group_by: BusinessGroupBy;
  scope: BusinessScope;
  filters: BusinessReportFilters;
  rows: BusinessReportRow[];
  totals: BusinessReportTotals;
  /** False when cost isn't wired for the workspace — render every cost as "—". */
  cost_available: boolean;
}

// A `type` (not an interface) so it carries the implicit index signature `qs`
// needs — the generic list helper takes Record<string, string|number|…>.
export type BusinessReportParams = {
  from?: string;
  to?: string;
  group_by?: BusinessGroupBy;
  scope?: BusinessScope;
  engineer_id?: string;
  industry?: string;
  brand?: string;
  product_id?: string;
  account_id?: string;
};

export const crmReports = {
  // `/reports` is a city-aware CRM prefix, so api.get auto-appends the global
  // `?city=` scope just like every other report. from/to are ISO YYYY-MM-DD.
  engineerScorecard: (params?: { from?: string; to?: string; granularity?: ScorecardGranularity }) =>
    api.get<Wrapped<EngineerScorecardPayload>>(`${BASE}/reports/engineer-scorecard${qs(params)}`),
  // Business Report — group_by / scope / per-dimension filters. Same city-aware
  // `/reports` prefix, so `?city=` rides along automatically.
  businessReport: (params?: BusinessReportParams) =>
    api.get<Wrapped<BusinessReportPayload>>(`${BASE}/reports/business${qs(params)}`),
  // Connected-B2B (Spark & Ray): lead counts by group / company / plant / make /
  // product, with optional drill-down filters.
  leadStructure: (filters?: LeadStructureFilters) =>
    api.get<Wrapped<LeadStructureReportData>>(`${BASE}/reports/lead-structure${qs(filters)}`),
};

// ── Pharma desk-calling (daily tele-calling list + 3 dispositions) ──────────
export type DeskCallStatus = 'pending' | 'order_taken' | 'order_pending' | 'no_order';
export interface DeskCallTask {
  id: string; org_id: string; client_id: string | null; call_date: string;
  customer_type: 'account' | 'lead'; customer_id: string; customer_name: string | null; customer_phone: string | null;
  assigned_operator: string | null; status: DeskCallStatus; order_value: number | null; order_id: string | null;
  notes: string | null; called_at: string | null; pending_resolved: boolean;
}
export interface DeskListResult { rows: DeskCallTask[]; total: number; page: number; limit: number; date: string }
export interface DeskDaySummary { date: string; assigned: number; pending: number; order_taken: number; order_pending: number; no_order: number; connected: number; orders_value: number; called: number }

export const crmDesk = {
  callList: (p: { date?: string; status?: string; assigned_operator?: string; q?: string; mine?: boolean; page?: number; limit?: number } = {}) =>
    api.get<Wrapped<DeskListResult>>(`${BASE}/desk/call-list${qs({ ...p, mine: p.mine ? 1 : undefined })}`, LIVE),
  summary: (date?: string) => api.get<Wrapped<DeskDaySummary>>(`${BASE}/desk/summary${qs({ date })}`, LIVE),
  generate: (date?: string) => api.post<Wrapped<{ date: string; created: number; existing: number; customers: number; operators: number }>>(`${BASE}/desk/generate`, { date }),
  setStatus: (id: string, body: { status: DeskCallStatus; order_value?: number | null; notes?: string | null }) =>
    api.patch<Wrapped<{ task: DeskCallTask; order: unknown }>>(`${BASE}/desk/call-list/${id}`, body),
  report: (p: { from?: string; to?: string; granularity?: 'day' | 'week' | 'month' } = {}) =>
    api.get<Wrapped<DeskReport>>(`${BASE}/desk/report${qs(p)}`),
  productivity: (p: { from?: string; to?: string } = {}) =>
    api.get<Wrapped<DeskProductivity>>(`${BASE}/desk/productivity${qs(p)}`),
};
export interface DeskReportBucket { bucket: string; assigned: number; connected: number; order_taken: number; order_pending: number; no_order: number; pending: number; orders_value: number }
export interface DeskReportCustomer { customer_type: string; customer_id: string; customer_name: string | null; calls: number; orders: number; orders_value: number }
export interface DeskReport { from: string; to: string; granularity: string; series: DeskReportBucket[]; totals: Omit<DeskReportBucket, 'bucket'>; customers: DeskReportCustomer[] }
export interface DeskOperatorRow { operator_id: string | null; operator_name: string; assigned: number; called: number; order_taken: number; order_pending: number; no_order: number; orders_value: number; connect_rate: number; order_rate: number }
export interface DeskProductivity { from: string; to: string; operators: DeskOperatorRow[] }

// ── Customer intelligence (RFM + sales trends) ──────────────────────────────
export type CustomerLifecycle = 'new' | 'active' | 'declining' | 'dormant' | 'churned';
export interface CustomerIntelRow {
  customer_type: string; customer_id: string; customer_name: string | null;
  orders: number; total_value: number; avg_order_value: number;
  first_order_date: string; last_order_date: string; days_since_last_order: number;
  orders_per_month: number; value_last_30: number; value_prev_30: number; trend_pct: number; lifecycle: CustomerLifecycle;
}
export interface CustomerIntelPayload { today: string; thresholds: { dormant_days: number; churned_days: number; new_window_days: number }; customers: CustomerIntelRow[]; summary: Record<string, number> }
export interface SalesTrendPoint { month: string; value: number; orders: number; active_customers: number; new_customers: number; repeat_customers: number; growth_pct: number; retention_pct: number }
export interface SalesTrendsPayload { from: string; to: string; months: number; series: SalesTrendPoint[] }

export const crmCustomerIntel = {
  list: (p: { lifecycle?: CustomerLifecycle; q?: string; sort?: string; limit?: number } = {}) =>
    api.get<Wrapped<CustomerIntelPayload>>(`${BASE}/customer-intel${qs(p)}`),
  trends: (months?: number) => api.get<Wrapped<SalesTrendsPayload>>(`${BASE}/customer-intel/trends${qs({ months })}`),
  recordOrder: (body: { customer_type?: 'account' | 'lead'; customer_id: string; customer_name?: string | null; order_value: number; source?: 'desk' | 'field' | 'manual'; order_date?: string; visit_id?: string | null; notes?: string | null }) =>
    api.post<Wrapped<unknown>>(`${BASE}/customer-intel/orders`, body),
};

const crmApi = {
  leads: crmLeads, contacts: crmContacts, accounts: crmAccounts, deals: crmDeals,
  desk: crmDesk, customerIntel: crmCustomerIntel,
  consent: crmConsent, marketingVisits: crmMarketingVisits, afterSales: crmAfterSales,
  lineItems: crmLineItems, pipelines: crmPipelines, stages: crmStages,
  activities: crmActivities, notes: crmNotes, tasks: crmTasks,
  emailTemplates: crmEmailTemplates, emails: crmEmails,
  leadSources: crmLeadSources, assignmentRules: crmAssignmentRules,
  territories: crmTerritories, automations: crmAutomations,
  customFields: crmCustomFields,
  productCategories: crmProductCategories, products: crmProducts,
  whatsappTemplates: crmWhatsappTemplates, whatsapp: crmWhatsapp, broadcasts: crmBroadcasts,
  locations: crmStatesApi, cities: crmCitiesApi,
  import: crmImport, analytics: crmAnalytics, ai: crmAi, settings: crmSettings,
  integrations: crmIntegrations, reports: crmReports,
};

export default crmApi;
