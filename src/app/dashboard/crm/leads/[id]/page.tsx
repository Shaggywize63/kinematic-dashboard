'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { FileText, Handshake, History, LayoutDashboard, Mic, SearchX } from 'lucide-react';
import { crmLeads, crmAi, crmSettings } from '../../../../../lib/crmApi';
import api from '../../../../../lib/api';
import { conversationsApi, type ConversationRow } from '../../../../../lib/conversationsApi';
import type { Contact, Deal, LeadScore, NextBestAction } from '../../../../../types/crm';
import NextBestActionCard from '../../../../../components/crm/NextBestActionCard';
import LeadConvertModal from '../../../../../components/crm/LeadConvertModal';
import LeadDisqualifyModal, { type LeadDisqualifyOutcome } from '../../../../../components/crm/LeadDisqualifyModal';
import LeadEditModal from '../../../../../components/crm/LeadEditModal';
import ScoreBoostSuggestions from '../../../../../components/crm/ScoreBoostSuggestions';
import { useAuth } from '../../../../../hooks/useAuth';
import { getStoredUser } from '../../../../../lib/auth';
import { useLeadOwnerAccess } from '../../../../../lib/leadOwnerAccess';
import { isConsumerChampion, isTataTiscanActive, isBmwActive } from '../../../../../lib/clientFeatures';
import { isHorizonOrg } from '../../../../../lib/crmFeatureGates';
import { buildFieldHelpers, extractFieldOverrides, type FieldOverrides } from '../../../../../lib/crmFieldOverrides';
import { buildSectionHelpers, extractSectionOverrides, type SectionOverrides } from '../../../../../lib/crmSections';
import { extractLeadStatuses, type LeadStatusOption } from '../../../../../lib/crmLeadStatuses';
import { DEFAULT_LEAD_FORM, extractLeadForm, segmentName, type LeadFormConfig } from '../../../../../lib/crmLeadForm';
import { Button, Card, EmptyState, Select, T, useIsCompact } from '../../../../../components/ui';
import { usePageTitle } from '../../../../../lib/pageTitle';
import { useConfirm } from '../../../../../components/ConfirmProvider';
import LeadHero from '../../../../../components/crm/lead-detail/LeadHero';
import JourneyStepper from '../../../../../components/crm/lead-detail/JourneyStepper';
import KpiStrip from '../../../../../components/crm/lead-detail/KpiStrip';
import LeadTabs, { type TabDef } from '../../../../../components/crm/lead-detail/LeadTabs';
import OverviewTab from '../../../../../components/crm/lead-detail/OverviewTab';
import TimelineTab from '../../../../../components/crm/lead-detail/TimelineTab';
import DealsTab from '../../../../../components/crm/lead-detail/DealsTab';
import { isB2bClientActive } from '../../../../../lib/b2bClient';
import { isStructuredLead, leadPersonName } from '../../../../../lib/leadHeader';
import { leadIdentitySlots } from '../../../../../lib/leadStructure';
import { LeadStructureGaps } from '../../../../../components/crm/spark/StructureGaps';
import EntityExpensesCard from '../../../../../components/crm/EntityExpensesCard';
import CoOwnersCard from '../../../../../components/crm/CoOwnersCard';
import ReorderablePanels from '../../../../../components/crm/shared/ReorderablePanels';
import { usePanelOrder } from '../../../../../lib/crmPanelOrder';
import LeadPeopleCard from '../../../../../components/crm/LeadPeopleCard';
import InsightsTab from '../../../../../components/crm/lead-detail/InsightsTab';
import DriveAttachments from '../../../../../components/crm/integrations/DriveAttachments';
import ScoreCard from '../../../../../components/crm/lead-detail/ScoreCard';
import DisqualifiedBanner from '../../../../../components/crm/lead-detail/DisqualifiedBanner';
import DetailSkeleton from '../../../../../components/crm/lead-detail/DetailSkeleton';
import LeadPrequalCard from '../../../../../components/crm/lead-detail/LeadPrequalCard';
import OutreachSequenceCard from '../../../../../components/crm/lead-detail/OutreachSequenceCard';
import LeadEnrichmentCard from '../../../../../components/crm/lead-detail/LeadEnrichmentCard';
import LeadDuplicateCard from '../../../../../components/crm/lead-detail/LeadDuplicateCard';
import LeadSentimentCard from '../../../../../components/crm/lead-detail/LeadSentimentCard';
import { useLeadUpdates } from '../../../../../components/crm/lead-detail/useLeadUpdates';
import type { DetailActivity } from '../../../../../components/crm/lead-detail/format';
import type { LeadTab, LifecycleLead, UserOption } from '../../../../../components/crm/lead-detail/types';

// Roles that may delete a teammate's update (mirrors the backend allow-list).
const UPDATE_ADMIN_ROLES = new Set(['super_admin', 'admin', 'org_admin']);
// Tenant-admin tier that may edit ANY rep's lead — mirrors the backend
// isTenantAdmin() predicate gating PATCH /leads/:id (Kinematic auth.ts). Must
// stay in lockstep with it, or the `client` / city_manager admin is promised
// (or denied) an Edit affordance the server then disagrees with.
const TENANT_ADMIN_ROLES = ['super_admin', 'admin', 'main_admin', 'sub_admin', 'client', 'city_manager'];
const TAB_IDS: LeadTab[] = ['overview', 'timeline', 'deals', 'insights', 'files'];
// The sidebar's built-in order. A tenant-gated panel (expenses/score/nba) that isn't
// eligible to render for the current lead/user just drops out — see ReorderablePanels.
const LEAD_SIDEBAR_DEFAULT_ORDER = ['people', 'coowners', 'expenses', 'score', 'nba'];
// AI panels (Modules 2/4/5/6/8) — not shown on a lead by default; a rep adds the ones they
// want from the "Add panel" picker below the sidebar, and can remove them again later.
const LEAD_AI_PANEL_IDS = ['ai_prequal', 'ai_outreach', 'ai_enrichment', 'ai_duplicate', 'ai_sentiment'];
const LEAD_AI_PANEL_LABELS: Record<string, string> = {
  ai_prequal: 'Pre-qualification bot',
  ai_outreach: 'AI outreach sequence',
  ai_enrichment: 'Lead enrichment',
  ai_duplicate: 'Duplicate check',
  ai_sentiment: 'Sentiment & escalation',
};

/** Spark & Ray: the deal form in conversion mode for a lead (it reads the lead itself to prefill name / account). */
const sparkConvertHref = (leadId: string) => `/dashboard/crm/deals/new?lead_id=${encodeURIComponent(leadId)}&convert=1`;

const tabFromHash = (): LeadTab => {
  if (typeof window === 'undefined') return 'overview';
  const h = window.location.hash.replace('#', '') as LeadTab;
  return TAB_IDS.includes(h) ? h : 'overview';
};

export default function LeadDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  // Reps with data_scope='own' (e.g. Consumer Champion) only see their own leads — reassigning would
  // hide the record from them. Suppress Assign.
  const canReassign = user?.org_role_data_scope !== 'own';
  // Clients that set lead_form.owner_assignment='admin_only' let only an admin assign a lead: the Assign
  // menu is for them alone. The current owner stays on screen as plain text for everyone.
  const ownerAccess = useLeadOwnerAccess();
  // Edit RBAC — only the rep who CREATED this lead may edit it (plus system-tier CRM admins). Owner /
  // assigned_to grants read but not edit. Mirrors the backend PATCH /leads/:id gate so reps aren't
  // promised an affordance the server will then 403.
  const isAdminTier = TENANT_ADMIN_ROLES.includes((user?.role ?? '').toLowerCase());
  // Tenant + designation gates. Consumer Champion FEs (TATA's frontline designation) don't see the Lead
  // Score breakdown, the boost-score suggestions, or the analytics surface — those tools target managers,
  // not field reps. Tata-Tiscon tenants get the streamlined convert flow (skip the create-account prompt
  // and jump straight to a new Deal where line items are managed) since they only sell deals.
  const isChampion = isConsumerChampion(user as any);
  const isTataActive = isTataTiscanActive(user as any);
  // BMW (a steel-dealer tenant) must use the Convert MODAL — not the Tata/PASA
  // direct-convert bypass — so the rep books a volume and sees the balance. BMW
  // also hides the deals-"won" surfaces (no close-as-won).
  const isBmw = isBmwActive(user as any);
  // Conversation Analysis is removed from the dashboard for the Kaiyo/TATA org — hide the per-lead
  // Call Insights (and skip the fetch) for them. Org-inclusive so the org's null-client_id admin / login
  // accounts are covered too, not just the client-pinned reps.
  const hideConversations = isTataActive || isHorizonOrg((user as any)?.org_id);
  const [tataConverting, setTataConverting] = useState(false);
  const confirm = useConfirm();
  const id = params?.id as string;
  const [lead, setLead] = useState<LifecycleLead | null>(null);
  const narrow = useIsCompact(960);
  // Per-user order of the sidebar intelligence cards (synced via /crm/panel-prefs). Must stay above the
  // loading/not-found early returns below, like every other hook in this component.
  const { order: sidebarPanelOrder, setOrder: setSidebarPanelOrder } = usePanelOrder('lead_detail', LEAD_SIDEBAR_DEFAULT_ORDER, LEAD_AI_PANEL_IDS);
  // AI panel ids not yet added, for the "Add panel" picker.
  const addableAiPanels = LEAD_AI_PANEL_IDS.filter((pid) => !sidebarPanelOrder.includes(pid));

  // Per-tenant built-in field overrides — the detail view is a render site like Create and Edit, so
  // hidden fields stay hidden and relabels apply.
  const [fieldOverrides, setFieldOverrides] = useState<FieldOverrides>({});
  // Admin-gated rows (e.g. Lead type) wait for the settings instead of flashing up.
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  // Per-client custom lead-status set. Null = use the built-in list / tones (no change for existing tenants).
  const [leadStatuses, setLeadStatuses] = useState<LeadStatusOption[] | null>(null);
  // Client's own names for the lead types ("Dealer" / "Farmers"); B2B / B2C otherwise.
  const [leadForm, setLeadForm] = useState<LeadFormConfig>(DEFAULT_LEAD_FORM);
  // Per-client SECTION overrides — which whole cards this page shows, and what they are called. Set by the
  // operator in Client Management → Pages & Sections, and carried on the same settings read as the fields.
  const [sectionOverrides, setSectionOverrides] = useState<SectionOverrides>({});
  useEffect(() => {
    crmSettings.get()
      .then((r) => {
        setFieldOverrides(extractFieldOverrides(r.data));
        setSectionOverrides(extractSectionOverrides(r.data));
        setLeadStatuses(extractLeadStatuses(r.data));
        setLeadForm(extractLeadForm(r.data));
      })
      .catch(() => { /* defaults: nothing hidden, built-in statuses */ })
      .finally(() => setSettingsLoaded(true));
  }, []);
  const sections = useMemo(() => buildSectionHelpers(sectionOverrides), [sectionOverrides]);
  /**
   * Show a card? Hidden by the admin, no. Settings not back yet, also no — the page must not flash a card the
   * admin switched off, the same race the field overrides already defer on via `settingsLoaded`.
   */
  const showSection = useCallback(
    (key: string) => settingsLoaded && !sections.isHidden(key),
    [settingsLoaded, sections],
  );
  const fields = useMemo(
    () => buildFieldHelpers(fieldOverrides, 'lead', lead?.is_b2c ? 'b2c' : 'b2b'),
    [fieldOverrides, lead?.is_b2c],
  );
  // Contacts are a separate built-in-field namespace (`contact.*`), business-type
  // agnostic — used to gate the captured contact-persons card on the overview.
  const contactFields = useMemo(() => buildFieldHelpers(fieldOverrides, 'contact'), [fieldOverrides]);
  usePageTitle(lead ? ((lead.display_name && !lead.is_b2c ? lead.display_name.trim() : '') || lead.full_name || `${lead.first_name || ''} ${lead.last_name || ''}`.trim() || lead.email || 'Lead') : null);
  const canEditLead = isAdminTier || (!!user?.id && lead?.created_by != null && lead.created_by === user.id);

  const [score, setScore] = useState<LeadScore | null>(null);
  // NBA is computed lazily — the card's "Suggest" button calls loadNba() to POST to
  // /crm/ai/next-best-action/lead/:id. The 6h server-side cache means repeat clicks within that window are free.
  const [nba, setNba] = useState<NextBestAction | null>(null);
  const [nbaLoading, setNbaLoading] = useState(false);
  const [activities, setActivities] = useState<DetailActivity[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  // Contact-persons captured on this lead (B2B). Empty for non-B2B / older leads.
  const [contacts, setContacts] = useState<Contact[]>([]);
  // Conversation Analysis — compact history of recorded/consented calls for this lead. Loaded independently
  // (its own endpoint) so it never blocks the core load; failures are swallowed (module may be off).
  const [conversations, setConversations] = useState<ConversationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [scoring, setScoring] = useState(false);
  const [convertOpen, setConvertOpen] = useState(false);
  // Auto-open the Convert modal when the page is reached with ?convert=1 (the leads list "→ Deal" action
  // uses this so users don't have to click through the detail page to find Convert).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    if (sp.get('convert') !== '1') return;
    // Spark & Ray: conversion happens on our deal form, not the old convert modal.
    if (isB2bClientActive()) { router.replace(sparkConvertHref(id)); return; }
    setConvertOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [editOpen, setEditOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [reopening, setReopening] = useState(false);
  const [disqualifyOpen, setDisqualifyOpen] = useState(false);
  const [disqualifyOutcome, setDisqualifyOutcome] = useState<LeadDisqualifyOutcome>('unqualified');
  const [users, setUsers] = useState<UserOption[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);

  // ── Tabs (the active one lives in the URL hash so a reload or a shared link lands on it) ──
  const [tab, setTab] = useState<LeadTab>('overview');
  useEffect(() => {
    setTab(tabFromHash());
    const onHash = () => setTab(tabFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const openTab = useCallback((t: LeadTab) => {
    setTab(t);
    try { window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${t === 'overview' ? '' : `#${t}`}`); } catch { /* non-browser */ }
  }, []);

  // `silent` refreshes in place (after a note, status change, …) without swapping the page for the skeleton.
  const reload = useCallback(async (silent = true) => {
    if (!id) return;
    if (!silent) setLoading(true);
    try {
      const [l, a, d, c] = await Promise.allSettled([crmLeads.get(id), crmLeads.activities(id), crmLeads.deals(id), crmLeads.contacts(id)]);
      if (l.status === 'fulfilled') setLead(l.value.data as LifecycleLead);
      if (a.status === 'fulfilled') setActivities((a.value.data || []) as DetailActivity[]);
      if (d.status === 'fulfilled') setDeals(d.value.data || []);
      // Non-blocking: a client without the B2B contacts flow just yields [].
      if (c.status === 'fulfilled') setContacts(c.value.data || []);
    } catch (e: any) { toast.error(e.message || 'Load failed'); } finally { setLoading(false); }
  }, [id]);

  useEffect(() => {
    setLead(null); setActivities([]); setDeals([]); setContacts([]); setScore(null); setNba(null);
    void reload(false);
  }, [id, reload]);

  // Lead-scoped conversations (secondary — module may not be granted, so a failure just leaves the tab out).
  useEffect(() => {
    if (!id) return;
    if (hideConversations) { setConversations([]); return; }
    let cancelled = false;
    conversationsApi.forLead(id)
      .then((r) => { if (!cancelled) setConversations(r.data || []); })
      .catch(() => { if (!cancelled) setConversations([]); });
    return () => { cancelled = true; };
  }, [id, hideConversations]);

  // Each new update server-side invalidates the lead's NBA cache AND denormalises onto crm_leads.latest_update.
  // Re-loading the lead picks the fresh latest_update; clearing nba forces a fresh recommendation next Suggest.
  const noteChanged = useCallback(() => { void reload(); setNba(null); }, [reload]);
  const updates = useLeadUpdates(id, noteChanged);

  /** PATCH one or more fields and fold the returned row into the page. Throws so inline editors stay open to retry. */
  const patchLead = async (patch: Record<string, unknown>, okText: string) => {
    if (!lead) return;
    try {
      const r = await crmLeads.update(lead.id, patch as any);
      // The backend now recomputes the score on every update and returns it on
      // the row (and invalidates the NBA). Fold the fresh row, then drop any
      // manually-set score state so the card shows the just-persisted score
      // instead of a stale Re-score, and clear the now-stale next-best-action.
      setLead((prev) => ({ ...(prev as LifecycleLead), ...(r.data as LifecycleLead) }));
      setScore(null);
      setNba(null);
      toast.success(okText);
    } catch (e: any) {
      toast.error(e?.message || 'Update failed');
      throw e;
    }
  };

  const reScore = async () => {
    if (!id) return;
    setScoring(true);
    try {
      const r = await crmAi.scoreLead(id);
      setScore(r.data);
      setLead((l) => l ? { ...l, score: r.data.score, score_grade: r.data.grade } : l);
      toast.success(`Lead scored: ${r.data.score} (${r.data.grade})`);
    } catch (e: any) { toast.error(e.message || 'Scoring failed'); } finally { setScoring(false); }
  };

  // "Boost score" action: mark the lead Qualified, then re-score so the bump shows immediately.
  const [qualifying, setQualifying] = useState(false);
  const markQualified = async () => {
    if (!id) return;
    setQualifying(true);
    try {
      const r = await crmLeads.update(id, { status: 'qualified' } as any);
      setLead((prev) => ({ ...(prev as LifecycleLead), ...(r.data as LifecycleLead) }));
      toast.success('Lead marked Qualified');
      await reScore();
    } catch (e: any) { toast.error(e.message || 'Update failed'); } finally { setQualifying(false); }
  };

  const loadNba = async () => {
    if (!id) return;
    setNbaLoading(true);
    try {
      const r = await crmAi.nextBestActionLead(id);
      setNba(r.data);
    } catch (e: any) {
      toast.error(e.message || 'Failed to generate next-best-action');
    } finally {
      setNbaLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!lead) return;
    if (!(await confirm({
      title: 'Delete this lead?',
      message: 'This permanently removes the lead and its activity history',
      confirmLabel: 'Delete lead',
      confirmingLabel: 'Deleting…',
      tone: 'danger',
    }))) return;
    setDeleting(true);
    try {
      await crmLeads.remove(lead.id);
      toast.success('Lead deleted');
      router.refresh();
      router.push('/dashboard/crm/leads');
    } catch (e: any) {
      toast.error(e.message || 'Delete failed');
      setDeleting(false);
    }
  };

  const openDisqualify = (outcome: LeadDisqualifyOutcome) => {
    setDisqualifyOutcome(outcome);
    setDisqualifyOpen(true);
  };

  const handleReopen = async () => {
    if (!lead) return;
    if (!(await confirm({
      title: 'Re-open this lead?',
      message: 'It will go back to working state',
      confirmLabel: 'Re-open lead',
      confirmingLabel: 'Re-opening…',
      tone: 'default',
      irreversible: false,
    }))) return;
    setReopening(true);
    try {
      await crmLeads.reopen(lead.id);
      toast.success('Lead re-opened');
      await reload();
    } catch (e: any) {
      toast.error(e.message || 'Re-open failed');
    } finally {
      setReopening(false);
    }
  };

  // Identity MUST stay stable across renders: this is handed to children that call it from an
  // effect (LeadHero's SuggestedOwner), so a fresh function each render re-fires that effect every
  // render. The guard also has to be a ref rather than `users`/`usersLoading` state — with state,
  // an assignable list that comes back EMPTY leaves `users.length === 0 && !usersLoading`, the
  // guard stops holding, and the pair loops forever (an endless /users request storm that wedges
  // the page; it is what broke every lead-page e2e spec and would hit any client whose assignable
  // list is empty or whose request fails).
  const usersRequested = useRef(false);
  const loadUsers = useCallback(async () => {
    if (usersRequested.current) return;
    usersRequested.current = true;
    setUsersLoading(true);
    try {
      const r = await api.getUsers({ scope: 'assignable' }) as any;
      const list: UserOption[] = (r.data || r || []).map((u: any) => ({ id: u.id, name: u.name || u.full_name || u.email || 'User' }));
      setUsers(list);
    } catch {
      setUsers([]);
      // A failure is retryable (the user can reopen the assign menu); an empty list is a real
      // answer, so that case stays latched and is not asked for again.
      usersRequested.current = false;
    } finally { setUsersLoading(false); }
  }, []);

  const handleAssign = async (userId: string, userName: string) => {
    if (!lead) return;
    try {
      const updated = await crmLeads.update(lead.id, { owner_id: userId } as any);
      // The name is known here; don't depend on the PATCH response carrying the joined owner_name.
      setLead((prev) => ({ ...(prev as LifecycleLead), ...(updated.data as LifecycleLead), owner_id: userId, owner_name: (updated.data as LifecycleLead)?.owner_name ?? userName }));
      toast.success(`Assigned to ${userName}`);
    } catch (e: any) {
      toast.error(e.message || 'Assign failed');
    }
  };

  const changeStatus = async (next: string) => {
    const label = leadStatuses?.find((o) => o.value === next)?.label ?? next.replace(/_/g, ' ');
    try { await patchLead({ status: next }, `Status set to ${label}`); } catch { /* patchLead already toasted */ }
  };

  const stepStatus = async (next: string) => {
    setStatusBusy(true);
    try { await changeStatus(next); } finally { setStatusBusy(false); }
  };

  if (loading && !lead) return <DetailSkeleton narrow={narrow} />;
  if (!lead) return <EmptyState icon={<SearchX size={20} strokeWidth={1.8} />} title="Lead not found" description="It may have been deleted, or you may not have access to it." action={<Button href="/dashboard/crm/leads">Back to leads</Button>} />;

  // Structured (Spark & Ray) leads are titled by their computed name — the same one the list
  // row shows (`Account · Plant · Department — Requirement`); everyone else by the person.
  const fullName = (lead.display_name && !lead.is_b2c ? lead.display_name.trim() : '')
    || lead.full_name || `${lead.first_name || ''} ${lead.last_name || ''}`.trim() || lead.email || 'Unnamed';
  // Greet the person, never the computed lead name ("Hi NTPC, " reads wrong).
  const firstName = (isStructuredLead(lead) ? (leadPersonName(lead) || '') : (lead.first_name || fullName)).split(' ')[0];
  const waPrefill = firstName ? `Hi ${firstName}, ` : 'Hi, ';
  const isB2C = !!lead.is_b2c;
  const isConverted = lead.status === 'converted' || !!lead.converted_at;
  const isUnqualified = lead.status === 'unqualified';
  const isLost = lead.status === 'lost';
  const isClosed = isConverted || isUnqualified || isLost;

  // Subtitle under the name — every piece is a built-in field, so each one honours the admin's hide list.
  const subtitle = isB2C
    ? [!fields.isHidden('city') && lead.city, !fields.isHidden('country') && lead.country].filter(Boolean).join(', ')
    : [!fields.isHidden('title') && lead.title, !fields.isHidden('company') && lead.company].filter(Boolean).join(' · ');

  // Telecaller phase 3 — "Engaged campaigns": every campaign this customer has been worked under = the lead's
  // campaign tag ∪ each call's campaign (metadata.campaign, falling back to the lead's tag). Flags a customer
  // touched by more than one campaign. Empty for non-telecaller leads.
  const leadCampaignRaw = (lead.custom_fields as Record<string, unknown> | null)?.campaign;
  const leadCampaign = typeof leadCampaignRaw === 'string' && leadCampaignRaw.trim() ? leadCampaignRaw.trim() : null;
  const campaigns = (() => {
    const set = new Set<string>();
    if (leadCampaign) set.add(leadCampaign);
    for (const a of activities) {
      if (a.type !== 'call') continue;
      const m = a.metadata;
      const c = m && typeof m.campaign === 'string' && m.campaign.trim() ? m.campaign.trim() : (leadCampaign ?? '');
      if (c) set.add(c);
    }
    return Array.from(set);
  })();

  const onConvert = async () => {
    // Spark & Ray: open OUR deal form (quotation / pricing / trial / people sections) prefilled from this lead; the
    // POST carries convert_lead so the server creates / links the customer account. Others keep the modal below.
    if (isB2bClientActive()) { router.push(sparkConvertHref(id)); return; }
    // Tata Tiscon / PASA: bypass the create-account / create-deal popup entirely. Their flow records the deal
    // directly (with line items managed on the deal page), so we call convert with account=false and route
    // straight to the new deal. BMW is EXCLUDED — it must open the modal so the rep enters booked volume and
    // sees the balance.
    if (isTataActive && !isBmw) {
      setTataConverting(true);
      try {
        const defaultName = fullName || lead.company || 'New deal';
        const r = await crmLeads.convert(id, { create_account: false, create_deal: true, deal_name: defaultName });
        const data: any = (r as any)?.data ?? r;
        const dealId = data?.deal?.id || data?.deal_id;
        toast.success('Lead converted to deal');
        await reload();
        if (dealId) router.push(`/dashboard/crm/deals/${dealId}`);
        else router.push('/dashboard/crm/deals');
      } catch (e: any) {
        toast.error(e.message || 'Conversion failed');
      } finally {
        setTataConverting(false);
      }
      return;
    }
    setConvertOpen(true);
  };

  // The existing per-tenant rules AND the admin's section switch. Both have to agree before a card shows:
  // the hard-coded exclusions encode flows that genuinely do not use the card, the switch is the client's own
  // choice, and neither overrides the other.
  const showScore = !isChampion && !isTataActive && !fields.isHidden('score') && showSection('lead_detail.score');
  const hasInsights = !hideConversations && conversations.length > 0 && showSection('lead_detail.conversations');
  const showDeals = showSection('lead_detail.related_deals');
  const tabs: TabDef[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'timeline', label: sections.labelFor('lead_detail.recent_updates', 'Timeline'), count: updates.items.length + activities.length, icon: History },
    ...(showDeals ? [{ id: 'deals' as const, label: sections.labelFor('lead_detail.related_deals', 'Deals'), count: deals.length, icon: Handshake }] : []),
    ...(hasInsights ? [{ id: 'insights' as const, label: sections.labelFor('lead_detail.conversations', 'Call insights'), count: conversations.length, icon: Mic }] : []),
    { id: 'files' as const, label: 'Files', icon: FileText },
  ];
  const activeTab: LeadTab = tabs.some((t) => t.id === tab) ? tab : 'overview';

  const me = getStoredUser();
  const meCtx = { id: me?.id ?? null, isAdmin: !!me?.role && UPDATE_ADMIN_ROLES.has(me.role) };
  // A custom stage flagged is_lost (e.g. Spark's "Trash") closes the journey like "lost": no step reads as current.
  const customLost = !!leadStatuses?.find((o) => o.value === String(lead.status || '').toLowerCase())?.is_lost;
  const outcome = isLost || customLost ? 'lost' : isUnqualified ? 'unqualified' : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <LeadHero
        lead={lead}
        fullName={fullName}
        subtitle={subtitle}
        segment={segmentName(leadForm, isB2C ? 'b2c' : 'b2b')}
        isB2C={isB2C}
        fields={fields}
        settingsLoaded={settingsLoaded}
        leadStatuses={leadStatuses}
        closed={{ converted: isConverted, unqualified: isUnqualified, lost: isLost }}
        narrow={narrow}
        canEdit={canEditLead}
        canAssign={canReassign && ownerAccess.canAssign}
        ownerAdmin={ownerAccess.isAdmin}
        users={users}
        usersLoading={usersLoading}
        onLoadUsers={loadUsers}
        onAssign={handleAssign}
        onRename={async (next) => {
          const parts = next.split(/\s+/).filter(Boolean);
          const first = parts.shift() || next.trim();
          const last = parts.join(' ');
          await patchLead({ first_name: first, last_name: last }, 'Name updated');
          setLead((prev) => (prev ? { ...prev, full_name: `${first} ${last}`.trim() } : prev));
        }}
        onStatusChange={changeStatus}
        onEdit={() => setEditOpen(true)}
        onConvert={onConvert}
        converting={tataConverting}
        onReopen={handleReopen}
        reopening={reopening}
        onDisqualify={openDisqualify}
        onDelete={handleDelete}
        deleting={deleting}
      />

      {/* What's still missing from this lead's identity chain. Rendered for structured
          (Spark & Ray) leads whether or not anything is open: a visible "Structure complete"
          is worth more than a card that silently disappears. */}
      {isStructuredLead(lead) && (
        <LeadStructureGaps
          // Every open link is fixed in the lead's edit dialog, so each row opens it rather than
          // describing the problem and leaving the rep to find the right screen.
          onFix={() => { if (canEditLead) setEditOpen(true); else toast.error('You do not have permission to edit this lead.'); }}
          slots={leadIdentitySlots({
            account: fields.isHidden('company') ? '' : (lead.account_name || lead.company || ''),
            plant: lead.site_name,
            department: lead.department,
            contact: leadPersonName(lead),
            requirement: lead.requirement,
            serial: lead.ref_no,
            owner: lead.owner_name,
          })}
        />
      )}

      {/* Lifecycle status banner — lost_reason + disqualified_at so the rep sees the closed-out context above the fold. */}
      {(isUnqualified || isLost) && (
        <DisqualifiedBanner
          outcome={isLost ? 'lost' : 'unqualified'}
          lostReason={lead.lost_reason || null}
          disqualifiedAt={lead.disqualified_at || null}
          onReopen={handleReopen}
          reopening={reopening}
        />
      )}

      <Card padding={0} style={{ overflow: 'hidden' }}>
        {!fields.isHidden('status') && (
          <div style={{ padding: narrow ? '14px 16px' : '16px 20px', borderBottom: `1px solid ${T.border}` }}>
            <JourneyStepper status={lead.status} custom={leadStatuses} outcome={outcome} busy={statusBusy} onSelect={stepStatus} onConvert={onConvert} />
          </div>
        )}
        <KpiStrip
          lead={lead}
          activities={activities}
          updates={updates.items}
          deals={deals}
          conversations={conversations}
          showScore={showScore}
          hideWon={isBmw}
          narrow={narrow}
          onOpenTab={openTab}
        />
      </Card>

      <div style={{ display: 'grid', gridTemplateColumns: narrow ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) 320px', gap: 20, alignItems: 'start' }}>
        <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <LeadTabs tabs={tabs} active={activeTab} onChange={openTab} />
          <div role="tabpanel" id={`lead-panel-${activeTab}`} aria-labelledby={`lead-tab-${activeTab}`} tabIndex={0} style={{ outline: 'none', minWidth: 0 }}>
            {activeTab === 'overview' && (
              <OverviewTab
                lead={lead}
                fields={fields}
                contactFields={contactFields}
                sections={{ show: showSection, labelFor: sections.labelFor, labelOverride: sections.labelOverride }}
                contacts={contacts}
                canEditContacts={canEditLead}
                hideEmail={isTataActive}
                activities={activities}
                latestUpdate={updates.items[0] ?? null}
                campaigns={campaigns}
                leadCampaign={leadCampaign}
                waPrefill={waPrefill}
                displayName={fullName}
                onPatch={async (patch, okText) => patchLead(patch, okText)}
                onActivitiesChanged={() => { void reload(); }}
                onOpenTab={openTab}
              />
            )}
            {activeTab === 'timeline' && (
              <TimelineTab
                leadId={id}
                leadCampaign={leadCampaign}
                activities={activities}
                updates={updates.items}
                updatesLoading={updates.loading}
                conversations={hasInsights ? conversations : []}
                me={meCtx}
                onAddNote={updates.add}
                onEditNote={updates.edit}
                onDeleteNote={updates.remove}
                onActivitiesChanged={() => { void reload(); }}
              />
            )}
            {activeTab === 'deals' && showDeals && <DealsTab leadId={id} deals={deals} canConvert={!isClosed} onConvert={onConvert} hideWon={isBmw} showFulfillBalance={isBmw} spark={isB2bClientActive()} newDealHref={isB2bClientActive() ? `/dashboard/crm/deals/new?lead_id=${id}${lead.converted_account_id ? `&account_id=${lead.converted_account_id}` : ''}` : undefined} />}
            {activeTab === 'insights' && hasInsights && <InsightsTab conversations={conversations} />}
            {activeTab === 'files' && <DriveAttachments entityType="lead" entityId={id} />}
          </div>
        </div>

        <aside aria-label="Lead intelligence" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <ReorderablePanels
            order={sidebarPanelOrder}
            onReorder={setSidebarPanelOrder}
            removableIds={LEAD_AI_PANEL_IDS}
            onRemove={(pid) => setSidebarPanelOrder(sidebarPanelOrder.filter((x) => x !== pid))}
            panels={{
              // Connected-B2B (Spark & Ray): the customer people on this lead, with "Make primary" to change the nodal contact.
              ...(showSection('lead_detail.people') ? { people: <LeadPeopleCard leadId={id} onChanged={reload} /> } : {}),
              // Primary owner (reassignable here) + co-owners (peers who also see this lead).
              coowners: <CoOwnersCard entity="leads" id={id} primaryOwnerId={lead.owner_id} primaryOwnerName={lead.owner_name} allowOwnerChange />,
              // Connected-B2B: what was spent on this lead (claims linked to it) vs. the deal value. Gated here
              // the same way the card gates itself internally, so a non-B2B tenant never gets an empty drag slot.
              ...(isB2bClientActive() ? { expenses: <EntityExpensesCard kind="lead" id={id} /> } : {}),
              // Score + boost suggestions are hidden for Consumer Champion reps AND for the Tata Tiscon tenant —
              // their flow doesn't use the AI score-boost loop.
              ...(showScore ? {
                score: (
                  <>
                    <ScoreCard lead={lead} score={score} scoring={scoring} onRescore={reScore} />
                    <ScoreBoostSuggestions
                      lead={lead as any}
                      onEdit={() => { if (canEditLead) setEditOpen(true); }}
                      onQualify={markQualified}
                      busy={qualifying || scoring}
                    />
                  </>
                ),
              } : {}),
              // Next Best Action — AI manager-tier surface; hidden for the Consumer Champion FE flow since they
              // don't act on it, removed entirely for BMW, and switchable off per client in Client Management.
              ...((!isChampion && !isBmw && showSection('lead_detail.next_best_action'))
                ? { nba: <NextBestActionCard action={nba} onLoad={loadNba} loading={nbaLoading} leadId={id} title={sections.labelFor('lead_detail.next_best_action', 'Next Best Action')} /> }
                : {}),
              // AI panels (Modules 2/4/5/6/8) — only rendered once the rep has added them via the picker
              // below; LEAD_AI_PANEL_IDS not in sidebarPanelOrder simply never reach this map.
              ai_prequal: <LeadPrequalCard leadId={id} />,
              ai_outreach: <OutreachSequenceCard leadId={id} />,
              ai_enrichment: (
                <LeadEnrichmentCard
                  leadId={id}
                  industry={lead.enrichment_industry}
                  companySize={lead.enrichment_company_size}
                  valueBand={lead.enrichment_value_band}
                  urgency={lead.enrichment_urgency}
                  summary={lead.enrichment_summary}
                  updatedAt={lead.enrichment_updated_at}
                />
              ),
              ai_duplicate: (
                <LeadDuplicateCard
                  leadId={id}
                  duplicateOfLeadId={lead.duplicate_of_lead_id}
                  confidence={lead.duplicate_confidence}
                  reason={lead.duplicate_reason}
                  checkedAt={lead.duplicate_checked_at}
                  dismissed={lead.duplicate_dismissed}
                />
              ),
              ai_sentiment: (
                <LeadSentimentCard
                  leadId={id}
                  label={lead.sentiment_label}
                  score={lead.sentiment_score}
                  reason={lead.sentiment_reason}
                  updatedAt={lead.sentiment_updated_at}
                  lastEscalatedAt={lead.last_escalated_at}
                  acknowledgedAt={lead.escalation_acknowledged_at}
                />
              ),
            }}
          />

          {addableAiPanels.length > 0 && (
            <Select
              value=""
              onChange={(e) => {
                const pid = e.target.value;
                if (pid) setSidebarPanelOrder([...sidebarPanelOrder, pid]);
              }}
              aria-label="Add intelligence panel"
            >
              <option value="">+ Add intelligence panel…</option>
              {addableAiPanels.map((pid) => (
                <option key={pid} value={pid}>{LEAD_AI_PANEL_LABELS[pid]}</option>
              ))}
            </Select>
          )}
        </aside>
      </div>

      <LeadConvertModal
        leadId={id}
        defaultDealName={fullName}
        open={convertOpen}
        onClose={() => setConvertOpen(false)}
        onConverted={() => { void reload(); }}
      />

      <LeadDisqualifyModal
        leadId={id}
        open={disqualifyOpen}
        initialOutcome={disqualifyOutcome}
        onClose={() => setDisqualifyOpen(false)}
        onDone={() => { void reload(); }}
      />

      <LeadEditModal
        lead={lead}
        open={editOpen}
        onClose={() => setEditOpen(false)}
        onSaved={(updated) => { setLead(updated as LifecycleLead); void reload(); void reScore(); }}
      />

    </div>
  );
}
