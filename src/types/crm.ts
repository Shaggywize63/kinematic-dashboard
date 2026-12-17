// CRM module types — mirror backend resource shapes.

export type LeadStatus = 'new' | 'working' | 'qualified' | 'unqualified' | 'converted' | 'lost';
/** Connected-B2B: Requirement = the customer has a specific need; Discussion = talked, no work yet. */
export type LeadType = 'requirement' | 'discussion';
export type DealStatus = 'open' | 'won' | 'lost';
// Built-ins plus any custom slug an admin adds in Settings -> Activity Types (e.g. 'industry_visit').
export type ActivityType = 'call' | 'email' | 'meeting' | 'task' | 'note' | 'sms' | 'whatsapp' | (string & {});
export type WhatsappStatus = 'queued' | 'sent' | 'delivered' | 'read' | 'failed' | 'received' | 'replied';
export type WhatsappDirection = 'outbound' | 'inbound';
export type BusinessType = 'b2b' | 'b2c' | 'both';
export type ContactMethod = 'email' | 'phone' | 'whatsapp' | 'sms';
export type Gender = 'male' | 'female' | 'other' | 'prefer_not_to_say';
export type LoyaltyTier = 'bronze' | 'silver' | 'gold' | 'platinum' | 'vip';

export interface B2CFields {
  is_b2c?: boolean;
  date_of_birth?: string | null;
  gender?: Gender | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  country?: string | null;
  preferred_contact_method?: ContactMethod | null;
  marketing_consent?: boolean;
  whatsapp_consent?: boolean;
  interests?: string[] | null;
  /** Secondary phone numbers — the primary stays in `phone` (lead) / `mobile` (contact). */
  alternate_mobiles?: string[] | null;
  /** Geo coordinates — captured on add (device GPS / manual) or backfilled in bulk. Plotted on the map. */
  latitude?: number | null;
  longitude?: number | null;
}

export interface Lead extends B2CFields {
  id: string;
  org_id: string;
  first_name?: string | null;
  last_name?: string | null;
  full_name?: string | null;
  email?: string | null;
  phone?: string | null;
  company?: string | null;
  title?: string | null;
  status: LeadStatus;
  /** Connected-B2B (Spark & Ray): the unique, read-only reference such as `SR/LD/2627-12`. Never sent on create / patch. */
  ref_no?: string | null;
  /** Connected-B2B (Spark & Ray) structured lead: the backend-computed name, shared by the
   *  lead header and the list row — `Account · Plant · Department — Requirement` (blank
   *  segments drop out). Read-only. */
  display_name?: string | null;
  /** Lead-detail GET only, structured leads: the names behind the header breadcrumb. */
  account_name?: string | null;
  site_name?: string | null;
  /** Spark & Ray: the parent company (group) this lead's account maps up to. Stamped by the API. */
  parent_company?: string | null;
  /** Spark & Ray: the primary (nodal) customer contact's name, stamped on the leads list
   *  (the structured lead row itself carries no first/last). Lets the list & activity picker show who. */
  contact_name?: string | null;
  /** Lead-detail GET only, structured leads: the primary (nodal) customer contact. */
  primary_contact?: { contact_id: string; name: string; title?: string | null; phone?: string | null } | null;
  /** Lead-detail GET only, structured leads: sum of the product lines' values (INR). */
  lines_value?: number | null;
  /** The plant/unit (crm_sites id) this requirement is for. */
  site_id?: string | null;
  /** The lead's requirement text (one lead = one requirement). */
  requirement?: string | null;
  /** The contact's department, denormalised onto the lead for naming/reporting. */
  department?: string | null;
  /** Connected-B2B built-in field `lead_type` (gated like every built-in); null / absent = not set. */
  lead_type?: LeadType | null;
  source_id?: string | null;
  source_name?: string | null;
  /** Computed on the leads list: the lead arrived from a lead-source
   *  integration (Google Ads / website form / Meta / …). Not persisted. */
  is_inbound?: boolean;
  owner_id?: string | null;
  owner_name?: string | null;
  score?: number | null;
  score_grade?: 'A' | 'B' | 'C' | 'D' | null;
  /** Module 3 (cold-lead/ghosting prediction): 0-100, kept fresh by a periodic backend
   *  sweep — see coldLeadRisk.service.ts. Only meaningful while the lead is open. */
  ghost_risk_score?: number | null;
  ghost_risk_reason?: string | null;
  ghost_risk_updated_at?: string | null;
  /** Module 2 (conversational pre-qualification bot): mirrored from the most
   *  recently concluded crm_lead_prequal_sessions row — see leadPrequal.service.ts.
   *  null while no session has concluded (never started, or still active). */
  prequal_status?: 'qualified' | 'unqualified' | 'needs_follow_up' | null;
  prequal_summary?: string | null;
  prequal_score?: number | null;
  prequal_updated_at?: string | null;
  /** Module 4 (lead enrichment): one-shot LLM inference, written once by a
   *  fire-and-forget call right after create (or a manual "Enrich now") —
   *  see leadEnrichment.service.ts. Any field may be null when there was
   *  too little on the lead to infer it. */
  enrichment_industry?: string | null;
  enrichment_company_size?: 'micro' | 'small' | 'medium' | 'large' | 'enterprise' | null;
  enrichment_value_band?: 'low' | 'medium' | 'high' | null;
  enrichment_urgency?: 'low' | 'medium' | 'high' | null;
  enrichment_summary?: string | null;
  enrichment_updated_at?: string | null;
  /** Module 5 (semantic duplicate detection): written once by a fire-and-forget
   *  call right after create (or a manual re-check) — see leadDuplicate.service.ts.
   *  `duplicate_of_lead_id` only ever points at a medium/high-confidence match;
   *  a low-confidence or no match clears it. `duplicate_dismissed` is a rep's
   *  "not a duplicate" — the flag is suppressed from view without touching the
   *  match data, so a later re-check can re-flag it. */
  duplicate_of_lead_id?: string | null;
  duplicate_confidence?: 'medium' | 'high' | null;
  duplicate_reason?: string | null;
  duplicate_checked_at?: string | null;
  duplicate_dismissed?: boolean;
  /** Module 6 (sentiment-triggered escalation): written by a one-shot read on
   *  every inbound WhatsApp reply or rep note — see sentimentEscalation.service.ts.
   *  `last_escalated_at` is set only when a negative reading crossed the
   *  escalation threshold; `escalation_acknowledged_at` is a manager's "seen
   *  it" that does NOT clear the reading itself — a genuinely newer
   *  escalation (last_escalated_at advances again) still needs attention. */
  sentiment_label?: 'negative' | 'neutral' | 'positive' | null;
  sentiment_score?: number | null;
  sentiment_reason?: string | null;
  sentiment_updated_at?: string | null;
  last_escalated_at?: string | null;
  escalation_acknowledged_at?: string | null;
  territory_id?: string | null;
  industry?: string | null;
  converted_at?: string | null;
  converted_account_id?: string | null;
  converted_contact_id?: string | null;
  converted_deal_id?: string | null;
  notes?: string | null;
  tags?: string[] | null;
  /** When the rep should next touch this lead — native column, every tenant
   *  (not the BMW-only next_follow_up_date custom field). Setting/clearing it
   *  upserts/cancels a linked crm_activities reminder — see leadFollowUp.service.ts. */
  next_follow_up_at?: string | null;
  /** Stamped from a completed outbound activity (call/meeting/email/sms/whatsapp/site_visit)
   *  against this lead — see activityContactStamp.ts. last_contacted_at updates every time;
   *  first_response_at is written once. Both were columns before anything wrote them. */
  last_contacted_at?: string | null;
  first_response_at?: string | null;
  /** One-shot dedupe stamp for the first-response SLA breach sweep (firstResponseSla.service.ts). */
  sla_breach_notified_at?: string | null;
  custom?: Record<string, unknown> | null;
  // Admin-defined custom fields (crm_custom_fields defs) stored on the row's
  // custom_fields jsonb. Also holds the reserved `__important` flag toggled by
  // the mark-important star (leading underscore can't collide with an admin
  // key, which must match /^[a-z]/). Backend PATCH merges partial objects.
  custom_fields?: Record<string, unknown> | null;
  photo_url?: string | null;
  // Manager approval workflow. Leads captured by a field rep enter 'pending'
  // and must be approved by a manager before they count as live; admin/system
  // created leads default to 'approved'.
  approval_status?: 'pending' | 'approved' | 'rejected' | null;
  approval_requested_by?: string | null;
  approved_by?: string | null;
  approved_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Contact extends B2CFields {
  id: string;
  org_id: string;
  account_id?: string | null;
  account_name?: string | null;
  // The lead this contact was captured on (B2B lead → contacts-with-requirements)
  // and the free-text requirement that person gave. Both set by the lead-create
  // bridge; present only on contacts logged through that flow.
  lead_id?: string | null;
  requirement?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  full_name?: string | null;
  email?: string | null;
  phone?: string | null;
  mobile?: string | null;
  title?: string | null;
  department?: string | null;
  linkedin_url?: string | null;
  owner_id?: string | null;
  owner_name?: string | null;
  do_not_contact?: boolean;
  email_opt_out?: boolean;
  loyalty_tier?: LoyaltyTier | null;
  customer_since?: string | null;
  lifetime_value?: number;
  total_orders?: number;
  last_purchase_at?: string | null;
  referral_source?: string | null;
  tags?: string[] | null;
  // Admin-defined custom fields (crm_custom_fields defs) stored on the
  // row's custom_fields jsonb. Backend PATCH merges partial objects.
  custom_fields?: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

/** One account inside a duplicate group (GET /crm/accounts/similar). */
export interface SimilarAccount {
  id: string;
  name: string;
  city?: string | null;
  state?: string | null;
  industry?: string | null;
  owner_id?: string | null;
  owner_name?: string | null;
  created_at: string;
  contact_count: number;
  lead_count: number;
  deal_count: number;
}

/** A set of accounts that look like the same company. `score` is 0..1 (1 = identical name). */
export interface SimilarAccountGroup {
  key: string;
  score: number;
  accounts: SimilarAccount[];
}

export interface SimilarAccountsResult { groups: SimilarAccountGroup[] }

/** POST /crm/leads/ref-numbers/backfill (admin only, connected-B2B). dry_run defaults to true: it only counts. */
export interface LeadRefBackfillBody { dry_run?: boolean; limit?: number }
export interface LeadRefBackfillResult {
  dry_run: boolean;
  /** Leads that had no number when the call started. */
  total_missing: number;
  /** Leads numbered by this call (0 on a dry run). */
  processed: number;
  /** Leads still without a number after this call. */
  remaining: number;
  sample: Array<{ id: string; name: string; ref_no: string | null }>;
}

export interface AccountMergeBody {
  keep_id: string;
  merge_ids: string[];
  /** true = report what would move, change nothing. */
  dry_run?: boolean;
}

/** What a merge moved (or, for a dry run, would move) onto the kept account. */
export interface AccountMergeMoved {
  contacts: number; leads: number; converted_leads: number; deals: number; activities: number; notes: number;
  sites: number; visits: number; account_updates: number; expenses: number; form_submissions: number; child_accounts: number;
}

export interface AccountMergeResult {
  dry_run: boolean;
  kept: Account;
  merged_ids: string[];
  moved: AccountMergeMoved;
  skipped: string[];
  duplicate_contacts: Array<{ keep_contact_id: string; other_contact_id: string; reason: 'same_email' | 'same_phone' }>;
}

export interface Account {
  id: string;
  org_id: string;
  name: string;
  /** Spark & Ray structure: a group is the parent company (NTPC Limited); its children are the plants. */
  is_group?: boolean | null;
  parent_account_id?: string | null;
  industry?: string | null;
  website?: string | null;
  phone?: string | null;
  // Buyer GSTIN for Tally sync (CRM won deal -> Sales Voucher): its state-code prefix decides
  // CGST+SGST vs IGST. Optional; blank defaults to intra-state.
  gstin?: string | null;
  annual_revenue?: number | null;
  employees?: number | null;
  owner_id?: string | null;
  owner_name?: string | null;
  billing_address?: string | null;
  shipping_address?: string | null;
  // Location columns (persisted by POST/PATCH /crm/accounts). state comes from the location master. Accounts have no city in the UI (a legacy stored value is kept, read-only).
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  country?: string | null;
  email?: string | null;
  description?: string | null;
  // Spark & Ray only: a legacy outcome stored on the account earlier (no longer asked for; read-only).
  outcome?: string | null;
  tags?: string[] | null;
  ai_summary?: string | null;
  // Admin-defined custom fields (crm_custom_fields defs) stored on the
  // row's custom_fields jsonb. Backend PATCH merges partial objects.
  custom_fields?: Record<string, unknown> | null;
  // Stamped by the accounts LIST (GET /crm/accounts), not columns: the account's open / won deals and its contacts.
  open_deals_count?: number;
  open_deals_value?: number;
  won_deals_count?: number;
  won_deals_value?: number;
  contacts_count?: number;
  created_at: string;
  updated_at: string;
}

export interface Pipeline {
  id: string; org_id: string; name: string; is_default: boolean;
  stages?: Stage[]; created_at: string; updated_at: string;
}
export interface Stage {
  id: string; pipeline_id: string; name: string; position: number;
  default_probability: number; is_won: boolean; is_lost: boolean; color?: string | null;
  // Backend-classified stage kind ('open' | 'won' | 'lost'). Widely read across
  // the deal UI (stage progress, kanban, close flow) to decide terminal stages.
  stage_type?: 'open' | 'won' | 'lost' | string | null;
}

export interface Deal {
  id: string;
  org_id: string;
  name: string;
  account_id?: string | null;
  account_name?: string | null;
  contact_id?: string | null;
  primary_contact_id?: string | null;
  contact_name?: string | null;
  lead_id?: string | null;
  pipeline_id: string;
  stage_id: string;
  stage_name?: string | null;
  amount?: number | null;
  currency?: string | null;
  probability?: number | null;
  expected_close_date?: string | null;
  // Captured by winDeal / loseDeal when the rep marks the deal closed.
  // Open deals carry only expected_close_date; closed deals show the
  // real date in the deals table + analytics.
  actual_close_date?: string | null;
  status: DealStatus;
  owner_id?: string | null;
  owner_name?: string | null;
  source_id?: string | null;
  next_action?: string | null;
  next_action_at?: string | null;
  ai_win_probability?: number | null;
  ai_win_confidence?: number | null;
  tags?: string[] | null;
  // Spark & Ray only (connected-B2B): the quotation number typed on the deal.
  quotation_no?: string | null;
  // Spark & Ray only: pricing / product-trial / approval sections (see lib/sparkDealSections.ts).
  pricing_quoted?: number | null; pricing_discount_pct?: number | null; pricing_final?: number | null; pricing_valid_till?: string | null;
  trial_required?: boolean | null; trial_start?: string | null; trial_end?: string | null;
  trial_result?: 'pending' | 'successful' | 'failed' | null; trial_notes?: string | null;
  technical_approval_by?: string | null; technical_approval_by_name?: string | null;
  prepared_by?: string | null; prepared_by_name?: string | null;
  checked_by?: string | null; checked_by_name?: string | null;
  supervisor_id?: string | null; supervisor_id_name?: string | null;
  // Stamped by the deals list + detail endpoints (not real columns):
  // dealer_name is resolved server-side; lead_name / lead_phone come
  // from the linked source lead.
  dealer_name?: string | null;
  lead_name?: string | null;
  lead_phone?: string | null;
  // Connected-B2B (Spark & Ray): rolled up from the deal's product lines by the deals endpoints. `quoted_amount` is the
  // amount; `order_amount` is the sum of the lines' order values (null when none is filled); `brands` the line brands.
  line_count?: number | null; quoted_amount?: number | null; order_amount?: number | null; brands?: string[] | null;
  // Admin-defined custom fields plus the bespoke keys other surfaces
  // read/write (next_action_type / next_action_at / volume_kg /
  // line_items / closed_quantities). Backend PATCH merges partial objects.
  custom_fields?: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

export interface DealContact {
  contact_id: string;
  role?: string | null;
  is_primary: boolean;
  contact: Contact;
}

export interface DealHistoryEntry {
  id: string; deal_id: string; event_type: string;
  from_stage?: string | null; to_stage?: string | null;
  field?: string | null; old_value?: unknown; new_value?: unknown;
  actor_id?: string | null; actor_name?: string | null; created_at: string;
  // Free-text annotation written for non-stage / non-amount edits (e.g.
  // closed-quantity updates). Optional — older rows don't carry it.
  note?: string | null;
}

export interface Activity {
  id: string; org_id: string; type: ActivityType;
  subject?: string | null; body?: string | null; description?: string | null;
  due_at?: string | null; completed_at?: string | null;
  duration_min?: number | null; outcome?: string | null;
  lead_id?: string | null; contact_id?: string | null; account_id?: string | null; deal_id?: string | null;
  owner_id?: string | null; owner_name?: string | null;
  image_url?: string | null;
  // Spark & Ray only: the activity's company — its own account, else its lead's account (id set), else the lead's
  // company text (id null). Absent on every other tenant.
  company_id?: string | null; company_name?: string | null;
  // Spark & Ray only (connected-B2B). Absent on every other tenant.
  assignees?: Array<{ id: string; name: string }> | null;
  form_ref_no?: string | null;
  form_submission_id?: string | null;
  product_ids?: string[] | null;
  products?: Array<{ id: string; name: string }> | null;
  created_at: string; updated_at: string;
}

export interface Note {
  id: string; org_id: string; body: string;
  entity_type?: 'lead' | 'contact' | 'account' | 'deal'; entity_id?: string;
  lead_id?: string | null; contact_id?: string | null; account_id?: string | null; deal_id?: string | null;
  owner_id?: string | null; owner_name?: string | null; pinned?: boolean; created_at: string;
}

export interface Task {
  id: string; org_id: string; subject: string; description?: string | null;
  due_at?: string | null;
  priority?: 'low' | 'normal' | 'high' | 'urgent';
  status: 'open' | 'in_progress' | 'done';
  owner_id?: string | null; owner_name?: string | null;
  related_type?: 'lead' | 'contact' | 'account' | 'deal' | null; related_id?: string | null;
  created_at: string; updated_at: string;
}

export interface EmailTemplate {
  id: string; org_id: string; name: string;
  subject: string; body_html: string; body_text?: string | null;
  category?: string | null; variables?: string[] | null;
  created_at: string; updated_at: string;
}

export interface EmailLog {
  id: string; org_id: string; template_id?: string | null;
  to_email: string; from_email?: string | null; subject: string; body_html?: string | null;
  status: 'queued' | 'sent' | 'opened' | 'clicked' | 'bounced' | 'failed';
  opened_at?: string | null; clicked_at?: string | null;
  open_count?: number; click_count?: number;
  lead_id?: string | null; contact_id?: string | null; deal_id?: string | null;
  sent_at?: string | null; created_at: string;
}

export interface LeadSource {
  id: string; org_id: string; name: string; description?: string | null;
  is_active: boolean; created_at: string;
}

// Mirrors crm_lead_assignment_rules — the table assignOwner() actually reads.
export interface AssignmentRule {
  id: string; org_id: string; name: string; priority: number; is_active: boolean;
  criteria?: Record<string, unknown> | null;
  assign_to_user_id?: string | null; assign_to_team_id?: string | null;
  round_robin_pool?: string[] | null; pipeline_id?: string | null;
  // 'round_robin' (default) rotates round_robin_pool in turn; 'ai' ranks the
  // same pool by historical conversion fit for the incoming lead instead.
  assign_mode?: 'round_robin' | 'ai';
  created_at: string; updated_at?: string;
}

export interface LeadRoutingCandidate {
  user_id: string; score: number; similar_won: number; similar_total: number;
  overall_conversion_rate: number; avg_days_to_convert: number | null; reason: string;
}

/** On-demand response from GET /api/v1/crm/ai/cold-lead-risk/preview/:leadId — same
 *  scorer that the periodic sweep uses to keep Lead.ghost_risk_score fresh (Module 3). */
export interface GhostRiskResult {
  lead_id: string; score: number; days_idle: number;
  similar_ghosted: number; similar_closed: number; reason: string;
}

/** Module 2 (conversational pre-qualification bot) — mirrors
 *  leadPrequal.service.ts's PrequalQualification/PrequalSession. */
export interface PrequalQualification {
  budget_band: string | null;
  timeline: string | null;
  decision_maker: string | null;
  requirement_summary: string;
  verdict: 'qualified' | 'unqualified' | 'needs_follow_up';
  score: number;
  notes: string;
}
export interface PrequalTranscriptEntry { role: 'bot' | 'lead'; content: string; ts: string }

/** Module 4 (lead enrichment) — mirrors leadEnrichment.service.ts's
 *  LeadEnrichment. Returned by POST /api/v1/crm/ai/lead-enrichment/:leadId;
 *  null when the LLM call or parse failed (nothing was written). */
export interface LeadEnrichmentResult {
  industry: string | null;
  company_size_band: 'micro' | 'small' | 'medium' | 'large' | 'enterprise' | null;
  value_band: 'low' | 'medium' | 'high' | null;
  urgency: 'low' | 'medium' | 'high' | null;
  summary: string;
  updated_at: string;
}
export interface PrequalSession {
  id: string; org_id: string; lead_id: string; phone: string; channel: string;
  status: 'active' | 'completed' | 'abandoned';
  transcript: PrequalTranscriptEntry[];
  turns: number;
  qualification: PrequalQualification | null;
  started_at: string; completed_at: string | null; last_message_at: string;
}

/** Module 5 (semantic duplicate detection) — mirrors leadDuplicate.service.ts's
 *  DuplicateFlag. Returned by POST /api/v1/crm/ai/lead-duplicates/:leadId;
 *  null when the LLM call or parse failed (nothing was written). A
 *  zero-candidate or no-match outcome still returns a value (all three
 *  match fields null, `checked_at` set) — that's "checked, clean", distinct
 *  from a failure, which returns null and leaves the lead's existing fields
 *  (if any) untouched. */
export interface DuplicateFlag {
  duplicate_of_lead_id: string | null;
  confidence: 'medium' | 'high' | null;
  reason: string | null;
  checked_at: string;
}

/** Module 7 (pipeline anomaly detection). Unlike every other AI-module type
 *  above, this isn't a per-lead field — it's a pipeline-wide finding from a
 *  periodic sweep (see pipelineAnomaly.service.ts). `scope` carries the
 *  kind-specific detail: empty for lead_volume_drop/win_rate_drop (org-wide),
 *  `{stage_id, stage_name}` for stage_bottleneck. */
export interface PipelineAnomaly {
  id: string;
  org_id: string;
  client_id: string | null;
  kind: 'lead_volume_drop' | 'win_rate_drop' | 'stage_bottleneck';
  severity: 'low' | 'medium' | 'high';
  metric_value: number | null;
  baseline_value: number | null;
  scope: { stage_id?: string; stage_name?: string };
  reason: string;
  window_start: string | null;
  window_end: string | null;
  detected_at: string;
  acknowledged_at: string | null;
  acknowledged_by: string | null;
}

/** Module 8 (AI-drafted outreach sequences). One LLM call drafts 3-5 steps;
 *  everything after that (edit/activate/pause/resume/cancel, and the sweep
 *  sending due steps) is mechanical — no further LLM calls. */
export interface OutreachStep {
  id: string;
  sequence_id: string;
  position: number;
  channel: 'email' | 'task';
  day_offset: number;
  subject: string | null;
  body: string;
  status: 'pending' | 'sent' | 'failed' | 'skipped';
  scheduled_at: string | null;
  sent_at: string | null;
  failure_reason: string | null;
}

export interface OutreachSequence {
  id: string;
  org_id: string;
  client_id: string | null;
  lead_id: string;
  goal: string | null;
  status: 'draft' | 'active' | 'paused' | 'completed' | 'cancelled';
  created_by: string | null;
  created_at: string;
  activated_at: string | null;
  completed_at: string | null;
  steps: OutreachStep[];
}

/** Module 9 (voice-of-customer trend mining). Also not a per-lead type —
 *  one LLM call per (org, client) pair per sweep surfaces recurring customer
 *  themes from recent lead/activity text (see voiceOfCustomer.service.ts).
 *  Pure read-only insights: no acknowledge/resolve state. */
export interface VocTheme {
  id: string;
  org_id: string;
  client_id: string | null;
  period_start: string;
  period_end: string;
  label: string;
  description: string;
  sentiment: 'positive' | 'negative' | 'neutral';
  mention_count: number;
  sample_quotes: string[];
  trend: 'up' | 'down' | 'flat' | 'new';
  created_at: string;
}

export interface Territory {
  id: string; org_id: string; name: string; description?: string | null;
  parent_id?: string | null; manager_id?: string | null; created_at: string;
}

export interface AutomationCondition { field: string; op: string; value: unknown }
// Mirrors the live engine table `crm_automations` (one action per row). The
// engine (fireForTrigger) reads trigger_config.conditions + action_type/config.
export interface Automation {
  id: string; org_id: string; client_id?: string | null; name: string;
  trigger_type: string;
  trigger_config?: { conditions?: AutomationCondition[]; days?: number } | null;
  action_type: string;
  action_config?: Record<string, unknown> | null;
  is_active: boolean;
  run_count?: number | null; last_run_at?: string | null;
  created_at: string; updated_at: string;
}

export interface CustomField {
  id: string; org_id: string;
  // Backend column is `entity_type` (lead/contact/account/deal). Older
  // code used `entity`; rename kept here so the field name matches what
  // the server actually returns + validates against.
  // Built-in entities OR a custom object's key (crm_custom_objects.key) — a
  // custom object's field defs are stored here with entity_type = its key.
  entity_type: 'lead' | 'contact' | 'account' | 'deal' | 'activity' | (string & {});
  field_key: string; label: string;
  field_type:
    | 'text' | 'longtext'
    | 'number' | 'currency'
    | 'boolean'
    | 'date' | 'datetime'
    | 'select' | 'multiselect' | 'radio'
    | 'url' | 'email' | 'phone'
    | 'image' | 'file'
    | 'lookup'
    | 'formula'
    | 'address';
  options?: string[] | null; required?: boolean; position?: number;
  // Hides the field from create / edit forms without deleting stored
  // values. Existing rows keep their data; flipping back to visible
  // restores the field in the UI. Mirrors the same `hidden` flag the
  // field-override system supports for built-in fields.
  hidden?: boolean;
  // Org roles this field is shown to. Empty/null = all roles (universal).
  org_role_ids?: string[] | null;
  // Which lead segment the field belongs to. 'both' (default) shows it on
  // every form; 'b2c' only on the B2C branch (e.g. a farmer), 'b2b' only on
  // the B2B branch (e.g. a distributor/retailer). Only meaningful for
  // entity_type='lead'; ignored for other entities (no B2C/B2B split).
  applies_to?: 'both' | 'b2c' | 'b2b' | null;
  // Lookup-only — populated when field_type === 'lookup'. target_table
  // is the table the picker searches; lookup_filter is the optional
  // condition list (each clause AND-ed) the admin configured so only
  // matching rows appear in the picker. Type is now the open snake_case
  // shape (matches the dynamic /lookup/targets endpoint) rather than a
  // hardcoded enum so admins can point lookups at any tenant table.
  target_table?: string | null;
  lookup_filter?: Array<{ field: string; op: string; value: string | number | boolean | null }> | null;
  // Formula-only — the expression to evaluate. References other custom
  // fields via {field_key}. Supports + - * / parens, comparisons, and
  // IF / MIN / MAX / ROUND. See backend src/services/crm/formula.service.ts.
  formula?: string | null;
  created_at: string;
}

export interface ImportJob {
  id: string; org_id: string;
  entity: 'lead' | 'contact' | 'account' | 'deal';
  filename: string;
  status: 'pending' | 'preview' | 'committed' | 'failed';
  total_rows?: number; imported_rows?: number; failed_rows?: number;
  errors?: Array<{ row: number; message: string }>;
  mapping?: Record<string, string>;
  created_at: string; updated_at: string;
}

export interface CrmSettings {
  id?: string; org_id: string; business_type: BusinessType;
  config?: Record<string, unknown>;
}

export interface CrmState {
  id: string; org_id: string; name: string;
  code?: string | null; country: string;
  is_active: boolean;
  created_at: string; updated_at: string;
}

export interface CrmCity {
  id: string; org_id: string; state_id: string; name: string;
  district?: string | null;
  is_active: boolean;
  created_at: string; updated_at: string;
}

export interface StateCount {
  state: string;
  count: number;
}

export interface ScoreFactor { factor: string; weight: number; contribution: number; detail?: string; }
export interface LeadScore {
  lead_id: string; score: number; grade: 'A' | 'B' | 'C' | 'D';
  confidence?: number; factors: ScoreFactor[]; generated_at: string; model_version?: string;
}
export interface ScoreBreakdown { score: number; factors: ScoreFactor[]; grade: 'A' | 'B' | 'C' | 'D'; }

/**
 * Methodology shown in the NBA card's "How?" modal — surfaces the
 * signals the model considered + the multi-step closing plan derived
 * from history and recent activity.
 */
export interface NextBestActionMethodology {
  signals: {
    stage: { name: string | null; type: string | null; probability: number } | null;
    days_in_stage: number | null;
    deal_age_days: number;
    win_probability: number | null;
    activities_30d_total: number;
    activities_30d_by_type: Record<string, number>;
    last_activity_at: string | null;
    last_activity_type: string | null;
    days_since_last_touch: number | null;
    stage_transitions: number;
  };
  closing_plan: Array<{
    step: number;
    action: string;
    rationale: string;
    when: 'now' | 'today' | 'this_week' | 'next_week';
  }>;
  reasoning: string;
}

export interface NextBestAction {
  deal_id?: string; lead_id?: string;
  action: string;
  /** Backend field. The card reads `reason ?? rationale` so older shapes still work. */
  reason?: string;
  rationale?: string;
  priority: 'low' | 'medium' | 'high' | 'med';
  suggested_at?: string;
  suggested_when?: 'now' | 'today' | 'this_week' | 'next_week';
  channel?: 'call' | 'email' | 'meeting' | 'task';
  methodology?: NextBestActionMethodology;
}

export interface WinProbabilityBreakdown {
  short_circuit?: 'won' | 'lost';
  short_circuit_message?: string;
  stage_probability: number;
  stage_name: string | null;
  age_days: number;
  age_multiplier: number;
  age_label: string;
  activities_30d: number;
  engagement_multiplier: number;
  engagement_label: string;
  formula_text: string;
  final_probability: number;
}

export interface WinProbability {
  deal_id?: string;
  probability: number;
  reasoning?: string;
  breakdown?: WinProbabilityBreakdown;
  confidence?: number;
  drivers?: Array<{ name: string; impact: number; direction: 'positive' | 'negative' }>;
  generated_at?: string;
}

export interface AnalyticsSummary {
  total_leads: number; new_leads_30d: number;
  open_deals: number; open_deal_value: number; open_deal_volume?: number;
  won_deals_30d: number; won_revenue_30d: number;
  win_rate_30d: number; avg_deal_size: number;
  avg_sales_cycle_days: number; pipeline_velocity: number;
  activities_7d: number; lead_visits_week: number; conversion_rate: number;
  by_stage?: Array<{ stage: string; count: number; value: number }>;
  by_owner?: Array<{ owner: string; count: number; value: number }>;
  /** TOTAL leads per lead type (same basis as total_leads). Only sent for clients that named their lead types. */
  leads_by_segment?: { b2b: number; b2c: number };
}

export interface FunnelPoint { stage: string; count: number; value: number; }
export interface PipelineValuePoint { stage: string; value: number; count: number; color?: string; }
export interface WinRatePoint { bucket: string; won: number; lost: number; rate: number; }

// Per-rep KPI roll-up for the Team Performance report. The backend
// returns `{ total, rows }` where `total` is the aggregated header row
// across the caller's hierarchy subtree.
// Telecaller "Call Tracker" performance — one row per telecaller, plus a
// per-day series. Mirrors the backend analytics.telecallerPerformance payload.
export interface TelecallerPerfRow {
  user_id: string;
  user_name: string;
  calls: number;
  connected: number;
  interested: number;
  not_interested: number;
  follow_ups: number;
  scheme_amount: number;
  leads_assigned: number;
  conversions: number;
}
export interface TelecallerPerfDaily {
  date: string;
  calls: number;
  connected: number;
  interested: number;
  scheme_amount: number;
}

// Campaign Insights (telecaller phase 2) — per-campaign roll-up.
export interface CampaignMetric { label: string; value: string }
export interface CampaignBucket { label: string; count: number }
// The telecaller calling campaigns (lead `custom_fields.campaign`). Mirrors the
// backend TELECALLER_CAMPAIGNS canon and the Android TelecallerCampaign enum.
export type TelecallerCampaign =
  | 'General Calls' | 'Gold Scheme' | 'Gold Order' | 'App & DigiGold' | 'After-Sales';
export interface CampaignBlock {
  campaign: TelecallerCampaign;
  leads: number;
  calls: number;
  connected: number;
  connect_rate: number;
  status_breakdown: CampaignBucket[];
  metrics: CampaignMetric[];
}
export interface CampaignInsightsPayload {
  campaigns: CampaignBlock[];
  from: string;
  to: string;
}

// ── After-Sales Feedback module (telecaller Phase 1) ──────────────────────
export interface AfterSalesTelecaller { id: string; name: string; email: string | null }
export interface AfterSalesConfig {
  telecaller_id: string | null;
  round_robin_pool: string[];
  // Present on GET /after-sales/assignment: the directory for the picker.
  telecallers?: AfterSalesTelecaller[];
}
/** Admin-entered after-sales customer record (manual form or one CSV/XLSX row). */
export interface AfterSalesRecordInput {
  name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  phone?: string | null;
  email?: string | null;
  city?: string | null;
  state?: string | null;
  product?: string | null;
  purchase_date?: string | null;
  invoice_no?: string | null;
  purchase_amount?: number | string | null;
  product_satisfaction?: string | null;
  staff_behaviour?: string | null;
  billing_experience?: string | null;
  after_sales_service?: string | null;
  customer_rating?: string | null;
  complaint?: string | null;
  complaint_priority?: string | null;
  resolution_required?: boolean | string | null;
  next_purchase_interest?: string | null;
  referral_potential?: string | null;
  notes?: string | null;
}
export interface AfterSalesImportRowError { row: number; phone: string | null; reason: string }
export interface AfterSalesImportResult {
  total: number;
  created: number;
  skipped: number;
  failed: number;
  errors: AfterSalesImportRowError[];
  unassigned: boolean;
}
export interface AfterSalesRecordRow {
  id: string;
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  state: string | null;
  status: string | null;
  owner_id: string | null;
  owner_name?: string | null;
  custom_fields: Record<string, unknown> | null;
  created_at: string;
  last_activity_at: string | null;
}

export interface TeamPerformanceRow {
  user_id: string | null;
  name: string;
  // Lead funnel
  total_leads_owned: number;
  new_leads_today: number;
  new_leads_week: number;
  new_leads_month: number;
  new_leads_period: number;
  qualified_count: number;
  converted_count: number;
  unqualified_count: number;
  lost_leads_count: number;
  qualified_rate: number;
  converted_rate: number;
  // Deal performance
  won_count: number;
  won_value: number;
  lost_count: number;
  open_count: number;
  open_pipeline_value: number;
  conversion_rate: number;
  avg_deal_size: number;
  avg_sales_cycle_days: number;
  // Operational health
  avg_ageing_days: number;
  oldest_open_lead_days: number;
  activities_completed_period: number;
  activities_total_period: number;
  last_activity_at: string | null;
  // Quality
  avg_lead_score: number;
}

// Lead Tracker — chart buckets + period summaries + breakdowns.
export interface LeadTrackerBucket { key: string; count: number; }
export interface LeadTrackerPeriodSummary {
  label: string; from: string; to: string;
  new_leads: number; converted: number; conversion_rate: number;
}
export interface LeadTrackerBreakdown { name: string; count: number; }
export interface LeadTrackerPayload {
  monthly: LeadTrackerBucket[];
  weekly: LeadTrackerBucket[];
  daily: LeadTrackerBucket[];
  period_today: LeadTrackerPeriodSummary;
  period_week: LeadTrackerPeriodSummary;
  period_month: LeadTrackerPeriodSummary;
  status_breakdown: { new: number; working: number; qualified: number; converted: number; unqualified: number; lost: number };
  source_breakdown: LeadTrackerBreakdown[];
  city_breakdown: LeadTrackerBreakdown[];
  ageing_distribution: { bucket: string; count: number }[];
}

// Team Daily Activity — CRM-only signals, no attendance dependency.
export interface TeamDailyCard {
  user_id: string;
  name: string;
  last_known_location: {
    captured_at: string | null;
    source: 'lead_created' | null;
    latitude: number | null;
    longitude: number | null;
    address: string | null;
  };
  last_activity_at: string | null;
  activities_today: {
    total: number;
    completed: number;
    calls: number;
    emails: number;
    meetings: number;
    site_visits: number;
    tasks: number;
    other: number;
  };
  leads_today: number;
  leads_today_qualified: number;
  leads_today_converted: number;
  deals_open_count: number;
  deals_won_today_count: number;
  deals_won_today_value: number;
  pipeline_value: number;
  status: 'active' | 'idle' | 'inactive';
}

export interface ForecastPoint { period: string; committed: number; best_case: number; pipeline: number; closed: number; }
export interface ActivityHeatPoint { date: string; hour: number; count: number; }
export interface SourceROIRow { source: string; leads: number; deals: number; revenue: number; cost: number; roi: number; }
export interface ScoreDistributionPoint { bucket: string; count: number; grade: 'A' | 'B' | 'C' | 'D'; }

export interface KiniCard {
  type: 'deal_list' | 'lead_list' | 'draft_email' | 'summary' | 'next_best_action';
  title?: string; data: unknown;
}

export interface KiniContext {
  module: 'crm'; route: string;
  entity?: { type: string; id?: string } | null;
  org_id?: string | null;
  // v2 agentic-chat fields (read by /api/v1/kini/v2/chat's buildContextBlock).
  // The legacy v1 endpoint ignores these; both shapes ride on one object so a
  // single context works whichever endpoint serves the turn.
  screen?: string;
  record_type?: string;
  record_id?: string;
  city?: string;
}

// Inline lead-update suggestion returned by POST /api/v1/crm/ai/suggest-from-update.
export interface UpdateSuggestion {
  activity: {
    type: 'call' | 'meeting' | 'note' | 'task' | 'whatsapp';
    subject: string;
    body: string;
    due_at: string | null;
  } | null;
  followup: {
    channel: 'email' | 'whatsapp' | 'sms';
    message: string;
  } | null;
  next_actions: string[];
}

// ---------- Phase 2: Products + WhatsApp ----------

export interface ProductCategory {
  id: string; org_id: string; parent_category_id?: string | null;
  name: string; description?: string | null; color?: string | null;
  sort_order: number; created_at: string; updated_at: string;
}

export interface Product {
  id: string; org_id: string; category_id?: string | null;
  sku: string; name: string; description?: string | null;
  unit?: string | null; price: number;
  weight_kg?: number | null;
  currency: string;
  tax_rate_pct?: number | null; hsn_code?: string | null;
  image_url?: string | null; is_active: boolean;
  tags?: string[] | null; created_at: string; updated_at: string;
  // Connected-B2B (Spark & Ray): `make` is the free-text manufacturer typed on the product; `sku` is the
  // product reference. make_id / brand_id are the legacy master-list links, kept so old products still resolve.
  make?: string | null;
  make_id?: string | null; brand_id?: string | null;
  make_name?: string | null; brand_name?: string | null;
  // The client's OWN product columns, keyed by field_key. Defined in Settings -> Custom Fields with
  // entity "product" (client-scoped, so each client has its own set) and persisted as jsonb on the row.
  custom_fields?: Record<string, unknown> | null;
}

/** A manufacturer ("Make") or a product brand: the same small master-list shape. A brand is not a make. */
export interface NamedListItem {
  id: string; name: string; description?: string | null; is_active: boolean;
  sort_order?: number | null; product_count?: number; created_at?: string;
}
export type Make = NamedListItem;
export type Brand = NamedListItem;

/** One spreadsheet row sent to POST /crm/products/bulk. */
export interface ProductBulkRow {
  reference: string; name: string; make?: string; brand?: string; unit?: string; price?: number; category?: string; description?: string;
  tax_rate_pct?: number;
  /** The client's own product columns (crm_custom_field_defs, entity_type 'product'), keyed by field_key. */
  custom_fields?: Record<string, unknown>;
}
/** `errors` lists every row that was not imported; rows passed over on purpose are also counted in `skipped` (do not add the two). */
export interface ProductBulkResult {
  created: number; updated: number; skipped: number;
  errors: Array<{ row: number; reference?: string | null; message: string }>;
  makes_created: string[]; brands_created: string[];
}

export interface DealLineItem {
  id: string; org_id: string; deal_id: string; product_id?: string | null;
  name: string; description?: string | null; sku?: string | null; unit?: string | null;
  quantity: number; unit_price: number; discount_pct?: number | null;
  tax_pct?: number | null; line_total: number; position?: number | null;
  crm_products?: { name: string; sku: string; image_url?: string | null; currency?: string | null } | null;
  // Connected-B2B (Spark & Ray): `reference` is the product sku; `line_total` is the QUOTED value (qty x unit price);
  // `order_value` is what was actually ordered (filled when the deal is won); `funnel_ref` is the typed MAC funnel
  // reference (required for MAC products). A brand is not a make.
  reference?: string | null;
  make_id?: string | null; brand_id?: string | null; make_name?: string | null; brand_name?: string | null;
  funnel_ref?: string | null; order_value?: number | null;
  created_at: string; updated_at: string;
}

export interface WhatsappTemplate {
  id: string; org_id: string; meta_template_name: string;
  category: 'utility' | 'marketing' | 'authentication'; language: string;
  status: 'pending' | 'approved' | 'rejected';
  header_text?: string | null; body_text: string; footer_text?: string | null;
  variables?: string[] | null; provider_template_id?: string | null;
  header_media_type?: 'image' | 'video' | 'document' | null;
  header_media_url?: string | null;
  buttons?: Array<{ type: string; text: string }> | null;
  translations?: Record<string, { body_text?: string; header_text?: string; footer_text?: string }> | null;
  created_at: string; updated_at: string;
}

export interface WhatsappLog {
  id: string; org_id: string; direction: WhatsappDirection;
  template_id?: string | null; from_phone?: string | null; to_phone?: string | null;
  body_text?: string | null; media_url?: string | null; media_type?: string | null;
  status: WhatsappStatus; provider: string; provider_message_id?: string | null;
  error?: string | null; lead_id?: string | null; contact_id?: string | null; deal_id?: string | null;
  sent_at?: string | null; delivered_at?: string | null; read_at?: string | null;
  replied_at?: string | null; sent_by?: string | null;
  created_at: string; updated_at: string;
}

// ── Sales / Collection rupee targets (opt-in per client; /crm/targets/…) ────────────────────────
// A client opts in with crm_settings.config.targets.types; GET /targets/types answers [] when it has not.
export type TargetKind = 'sales' | 'collection';
export interface TargetType { key: TargetKind; label: string; metric: string; period: 'monthly'; unit: 'INR' }
export type TargetSource = 'user' | 'role' | 'level' | 'default';
/** The caller's own target and running total for the current (IST) month, per enabled type. */
export interface TargetProgress {
  period_start: string; period_end: string;
  types: Array<{ key: TargetKind; label: string; target: number | null; achieved: number; pct: number | null; source: TargetSource | null }>;
}
/** One order / payment a rep logged. */
export interface TargetEntry {
  id: string; kind: TargetKind; amount: number; entry_date: string;
  lead_id: string | null; lead_name: string | null; note: string | null;
  user_id: string; user_name: string | null; created_at: string;
}
export interface TargetEntryInput { kind: TargetKind; amount: number; lead_id?: string | null; note?: string | null; entry_date?: string | null }
export interface TargetEntryQuery {
  kind?: TargetKind; from?: string; to?: string; limit?: number;
  /** Approvers only: one person's entries. */
  user_id?: string;
  /** Approvers only: everyone's entries (the default is the caller's own). */
  all?: boolean;
}
/** GET /targets/leaderboard?type= — the rupee board for the current month. */
export interface RupeeLeaderboard {
  type: TargetKind; label: string; metric: string; period: 'monthly';
  period_start: string; period_end: string; generated_at: string;
  stats: {
    participants: number; total_target: number; total_achieved: number; meeting_target: number; target_participants: number;
    top_performer: { name: string; achieved: number } | null; lowest_performer: { name: string; achieved: number } | null;
  };
  entries: Array<{ user_id: string; name: string; role: string | null; target: number | null; achieved: number; pct: number | null }>;
  role_id: string | null;
}

/** How a sales target's achievement is measured. `won_deals` is opt-in per client (e.g. Aadinath); everyone else stays `manual`. */
export type AchievementBasis = 'manual' | 'won_deals';
/**
 * GET /targets/salesperson/:userId?month=YYYY-MM — one rep's SALES-target drill-down for an IST month
 * (manager-gated). `target` / `achieved` / `pending` are rupees; `pct` is an integer percent or null.
 * `daily` / `weekly` are this month's progress buckets; `historical` is target-vs-achieved for the last
 * 6 months; `customers` is the top 25 contributing accounts this month, by value.
 */
export interface SalespersonDetail {
  user_id: string;
  name: string | null;
  basis: AchievementBasis;
  period_start: string;
  period_end: string;
  target: number | null;
  achieved: number;
  pending: number | null;
  pct: number | null;
  daily: Array<{ date: string; value: number; count: number }>;
  weekly: Array<{ week_start: string; value: number; count: number }>;
  historical: Array<{ month: string; target: number | null; achieved: number; pct: number | null }>;
  customers: Array<{ name: string; value: number; count: number }>;
}

/**
 * Spend on one lead or deal (connected-B2B): GET /crm/leads/:id/expenses and /crm/deals/:id/expenses.
 * `totals` cover every claim linked; `claims` may list only the caller's own rows (privacy), so the totals can
 * exceed the listed rows. `spent_pct_of_value` is spend as a % of the opportunity value (null without a value).
 */
export interface EntityExpenseClaim {
  id: string;
  claim_no: string | null;
  title: string | null;
  status: string;
  total_amount: number;
  currency: string;
  created_at: string;
  user_id: string;
  user_name: string | null;
  lead_id: string | null;
  deal_id: string | null;
  deal_name: string | null;
}

/** Spend split by expense type (travel / food / lodging …) across the record's claims, worst first. */
export interface EntityExpenseCategory {
  category: string;
  amount: number;
  count: number;
}

export interface EntityExpenses {
  currency: string;
  totals: { claim_count: number; spent_amount: number; pending_amount: number; draft_amount: number; rejected_amount: number };
  visit_count: number;
  opportunity_value: number | null;
  spent_pct_of_value: number | null;
  claims: EntityExpenseClaim[];
  /** Aggregate split by type — present on current servers; older ones omit it, so the card guards for undefined. */
  by_category?: EntityExpenseCategory[];
}
