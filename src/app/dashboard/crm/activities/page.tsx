'use client';
import { Suspense, useEffect, useMemo, useState } from 'react';
import SignedImage, { openSignedUrl } from '@/components/shared/SignedImage';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import {
  AlertTriangle, CalendarClock, CalendarDays, CalendarOff, CheckCircle2, CheckSquare, CircleDashed, Clock, Download, Filter, FilterX,
  Link2, List, Pencil, Play, PlayCircle, Plus, RotateCcw, Search, ShieldCheck, Sparkles, Upload, UserRound, X, XCircle, type LucideIcon,
} from 'lucide-react';
import { IconTile, InlineIcon } from '../../../../components/ui/PageIcon';
import { TOOLBAR_BTN_MIN_WIDTH } from '../../../../components/ui';
import { crmAccounts, crmActivities, crmLeads, type Pagination, type ActivityView, type ActivitySummary, type RankedActivity } from '../../../../lib/crmApi';
import api, { EXPORT_TIMEOUT_MS } from '../../../../lib/api';
import { downloadBlob } from '../../../../lib/financeFormat';
import type { Activity } from '../../../../types/crm';
import { getStoredUser, canAccess } from '../../../../lib/auth';
import { useLeadOwnerAccess } from '../../../../lib/leadOwnerAccess';
import UserSearchSelect, { type UserOption } from '../../../../components/crm/shared/UserSearchSelect';
import { ActivityTypeIcon, activityTypeEmoji } from '../../../../components/crm/shared/ActivityTypeIcon';
import GoogleCalendarBanner from '../../../../components/crm/GoogleCalendarBanner';
import ViewCustomizer, { LayoutModeToggle } from '../../../../components/crm/shared/ViewCustomizer';
import ActivityKanban, { activityStatus } from '../../../../components/crm/ActivityKanban';
import { useViewPrefs } from '../../../../lib/crmViewPrefs';
import { useCityScope } from '../../../../context/CityScopeContext';
import { useCrmDateRange } from '../../../../stores/crmDateRangeStore';
import { prettifySlug, useActivityTypes } from '../../../../lib/activityTypes';
import { CompleteActivityDialog, SparkActivityCompany, SparkActivityMeta, SparkActivityOutcome } from '../../../../components/crm/spark/SparkActivityFields';
import { isB2bClientActive } from '../../../../lib/b2bClient';
import EditActivityModal from '../../../../components/crm/EditActivityModal';
import { useConfirm } from '../../../../components/ConfirmProvider';

// Activity cards are not a table, so the customizer toggles which
// optional sections appear in each card. Subject + status are locked.
const ACTIVITY_CARD_FIELDS = [
  { key: 'subject', label: 'Subject + status', locked: true },
  { key: 'description', label: 'Description / notes' },
  { key: 'photo', label: 'Photo attachment' },
  { key: 'type_tag', label: 'Type tag' },
  { key: 'due_date', label: 'Due date' },
  { key: 'completed', label: 'Completed at' },
  { key: 'owner', label: 'Owner' },
  { key: 'linked', label: 'Linked record' },
  { key: 'created', label: 'Created date' },
] as const;

// The type filter / edit dropdown come from GET /crm/activity-types (built-ins + the custom types admins add in
// Settings -> Activity Types) via useActivityTypes(); the built-ins are only the fallback while it loads.
// Activity statuses surfaced on the filter — the same values the row actions
// can flip activities into (open / completed / in_progress / cancelled).
// `unset` is a synthetic value the backend translates to
// "status IS NULL OR status NOT IN (canonical set)" so reps can find
// rows whose status was never assigned and edit them.
const STATUS_OPTIONS = ['', 'open', 'in_progress', 'completed', 'cancelled', 'unset'];
const PAGE_SIZE_OPTIONS = [25, 50, 100, 200] as const;
const DEFAULT_PAGE_SIZE = 50;

// "What should I do first" — a deterministic (no AI call), ranked slice of the
// same open-activities worklist, from GET /crm/activities/next-best. Renders
// nothing once loaded if there's nothing open, so it never sits there empty.
// Admins get a My list / Team toggle (mirrors the daily-briefing rep/team
// split); everyone else only ever sees their own.
function SuggestedNextCard({ isAdmin, onOpen }: { isAdmin: boolean; onOpen: (a: Activity) => void }) {
  const [items, setItems] = useState<RankedActivity[] | null>(null);
  const [team, setTeam] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    crmActivities.nextBest({ team, limit: 5 })
      .then((r) => { if (!cancelled) setItems(r.data); })
      .catch(() => { if (!cancelled) setItems([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [team]);

  if (!loading && (!items || items.length === 0)) return null;

  return (
    <div style={{ background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 12, padding: '14px 16px', marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 700, color: 'var(--text)' }}>
          <Sparkles size={15} color="var(--red)" />
          Suggested next
        </div>
        {isAdmin && (
          <div style={{ display: 'flex', gap: 4 }}>
            {(['mine', 'team'] as const).map((k) => {
              const active = (k === 'team') === team;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTeam(k === 'team')}
                  style={{
                    padding: '3px 10px', borderRadius: 6, fontSize: 11, fontWeight: 600, cursor: 'pointer',
                    border: `1px solid ${active ? 'var(--red)' : 'var(--border)'}`,
                    background: active ? 'var(--red-w)' : 'none',
                    color: active ? 'var(--red)' : 'var(--text-dim)',
                  }}
                >
                  {k === 'mine' ? 'My list' : 'Team'}
                </button>
              );
            })}
          </div>
        )}
      </div>
      {loading ? (
        <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>Working out what matters most…</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {items!.map(({ activity, reason }) => (
            <button
              key={activity.id as string}
              type="button"
              onClick={() => onOpen(activity as unknown as Activity)}
              className="km-clickable"
              style={{
                display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left',
                padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--s3)', cursor: 'pointer',
              }}
            >
              <ActivityTypeIcon type={String(activity.type ?? 'note')} size={16} />
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {String(activity.subject ?? prettifySlug(String(activity.type ?? 'Activity')))}
                </span>
                <span style={{ display: 'block', fontSize: 11.5, color: 'var(--text-dim)' }}>{reason}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Next.js 14 bails out of static rendering for any page that calls
// useSearchParams() unless the call site is wrapped in <Suspense>. Keep
// the data-fetching logic inside ActivitiesPageInner and render it
// through a Suspense fallback so the build can prerender the shell.
export default function ActivitiesPage() {
  return (
    <Suspense fallback={<div style={{ padding: 24, color: 'var(--text-dim)', fontSize: 13 }}>Loading…</div>}>
      <ActivitiesPageInner />
    </Suspense>
  );
}

function ActivitiesPageInner() {
  const confirm = useConfirm();
  const searchParams = useSearchParams();
  const initialType = searchParams.get('type') ?? '';
  const initialStatus = searchParams.get('status') ?? '';
  const initialView = (searchParams.get('view') as ActivityView | null) ?? 'all';
  const [activities, setActivities] = useState<Activity[]>([]);
  const [loading, setLoading] = useState(true);
  const [type, setType] = useState(initialType);
  const activityTypes = useActivityTypes();
  // Active types, plus the currently selected one even if it was since deactivated / is unknown (deep link ?type=).
  const typeFilterOptions = activityTypes.active.map((t) => ({ slug: t.slug, name: t.name, icon: t.icon }));
  if (type && !typeFilterOptions.some((t) => t.slug === type)) {
    typeFilterOptions.push({ slug: type, name: activityTypes.labelFor(type), icon: activityTypes.meta(type)?.icon ?? null });
  }
  const [statusFilter, setStatusFilter] = useState(initialStatus);
  // KPI-tile filter: clicking a tile (Overdue / Upcoming / Completed)
  // sets this; the server applies the right date predicates.
  // 'all' = no extra constraint = the default state.
  const [view, setView] = useState<ActivityView>(initialView);
  const [isAdmin, setIsAdmin] = useState(false);
  // Clients that set lead_form.owner_assignment='admin_only' keep every owner control (the assignee filter
  // included) for an admin; a self-only user on an admin-tier role (data_scope 'own') gets none of them.
  const ownerAccess = useLeadOwnerAccess();
  // Spark & Ray: the Account + User filters are shown to everyone who may open the Activities page (what each person
  // may SEE is enforced server-side), so the client-admin role is no longer hidden behind the owner-assignment rule.
  const spark = isB2bClientActive();
  const showAssigneeFilter = spark || (isAdmin && ownerAccess.canAssign);
  // Spark: marking an activity complete asks for its Outcome first.
  const [completing, setCompleting] = useState<Activity | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [feFilter, setFeFilter] = useState('');
  // Search-by-lead filter — `leadFilterId` carries the picked lead's UUID
  // (sent as ?lead_id= so the backend's generic crud helper filters via
  // `.eq('lead_id', uuid)`), `leadFilterLabel` is the human display the
  // picker should keep showing once selected. `leadOptions` is the
  // typeahead candidate list, refreshed each time the query string
  // changes (debounced server-side fetch via crmLeads.list).
  const [leadFilterId, setLeadFilterId] = useState('');
  const [leadFilterLabel, setLeadFilterLabel] = useState('');
  const [leadQuery, setLeadQuery] = useState('');
  const [leadOptions, setLeadOptions] = useState<Array<{ id: string; label: string }>>([]);
  const [leadSearching, setLeadSearching] = useState(false);
  const [leadPickerOpen, setLeadPickerOpen] = useState(false);
  // Spark: filter by the account the activity is on (or any of its leads). Same picker shape as the lead filter.
  const [accountFilterId, setAccountFilterId] = useState('');
  const [accountFilterLabel, setAccountFilterLabel] = useState('');
  const [accountQuery, setAccountQuery] = useState('');
  const [accountOptions, setAccountOptions] = useState<Array<{ id: string; label: string }>>([]);
  const [accountSearching, setAccountSearching] = useState(false);
  const [accountPickerOpen, setAccountPickerOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  // Global header city scope. Activities have no city column of their own —
  // the backend filters them via the linked lead — but the page must refetch
  // when the picked city changes and send it on the request.
  const { selectedCity } = useCityScope();
  // Global CRM date range (header) — applied to the activities' completed_at.
  const dateRange = useCrmDateRange((s) => ({ from: s.from, to: s.to }));
  // Layout toggle between the existing list and the month-grid
  // calendar view. Independent of the server-side `view` filter
  // (Overdue / Upcoming / Completed) which both layouts honour. The
  // Google OAuth callback bounces back with ?layout=calendar so the
  // user lands on the calendar view (where the connect banner lives).
  const initialLayout: 'list' | 'calendar' =
    searchParams.get('layout') === 'calendar' ? 'calendar' : 'list';
  const [layout, setLayout] = useState<'list' | 'calendar'>(initialLayout);
  // Calendar grid pivots around a current month. Defaults to today.
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  // Server-side pagination state. `page` is 1-indexed. `pagination`
  // metadata (total / hasNext / etc) is what the backend returns
  // alongside the page of rows. Null until the first response lands.
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  // Server-side head-count summary. The list response only has `total`;
  // overdue / upcoming / completed (and the status-axis breakdown) come
  // from /activities/summary, which applies the same scope as the list.
  // This is what the KPI tiles read so the numbers tally with Total.
  const [summary, setSummary] = useState<ActivitySummary | null>(null);
  // Sort dropdown — "latest activity" maps to updated_at desc so any
  // touch (status flip, notes edit, reopen) bubbles a row to the top.
  // created_at variants give a static newest/oldest-first; due_at lets
  // reps focus on what's coming up next.
  type SortOption = 'updated_desc' | 'created_desc' | 'created_asc' | 'due_asc' | 'due_desc';
  const [sort, setSort] = useState<SortOption>('updated_desc');
  const [editing, setEditing] = useState<Activity | null>(null);
  const cardView = useViewPrefs('activities');
  const cardHidden = useMemo(() => new Set(cardView.prefs.hidden), [cardView.prefs.hidden]);
  const cardsMode = cardView.prefs.mode === 'cards';
  // Third view: the status board. Only meaningful in the 'list' layout —
  // the calendar is its own month grid and wins when selected.
  const kanbanMode = cardView.prefs.mode === 'kanban' && layout !== 'calendar';
  // The board is NOT the current page of rows: a board showing 50 of 400
  // activities would read as the whole pipeline while hiding most of it.
  // So it fetches its own larger set (same filters, no paging) and drops a
  // single-status filter, which would otherwise leave every other column
  // empty. Same approach as the leads board.
  const [kanbanActivities, setKanbanActivities] = useState<Activity[]>([]);
  const [kanbanLoading, setKanbanLoading] = useState(false);

  // CSV download — hits the backend export endpoint with the current
  // filters and streams the file to the browser via a blob URL. Mirrors
  // the leads export flow.
  const handleExport = async () => {
    setExporting(true);
    try {
      const qs = new URLSearchParams();
      if (type) qs.set('type', type);
      if (statusFilter) qs.set('status', statusFilter);
      if (showAssigneeFilter && feFilter) qs.set('owner_id', feFilter);
      if (leadFilterId) qs.set('lead_id', leadFilterId);
      if (spark && accountFilterId) qs.set('account_id', accountFilterId);
      if (selectedCity) qs.set('city', selectedCity);
      // Demo-account short-circuit — raw fetch() bypasses api.ts's demo
      // intercept, so we'd otherwise hit the real backend with a demo
      // token and 401. Build the CSV from the in-memory rows so the demo
      // flow demonstrates the export without talking to the network.
      const demoEmail = (() => {
        try { const raw = window.localStorage.getItem('kinematic_user'); return raw ? (JSON.parse(raw)?.email || '').toLowerCase() : ''; } catch { return ''; }
      })();
      if (demoEmail === 'demo@kinematic.com') {
        const rows = filtered;
        const header = ['Type','Subject','Body','Status','Due At','Completed At','Owner','Linked Entity','Photo URL','Created At'];
        const escape = (v: unknown): string => {
          if (v === null || v === undefined) return '';
          const s = String(v);
          return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        };
        const body = rows.map((a: any) => {
          const linkedEntity = a.lead_id ? 'Lead' : a.contact_id ? 'Contact' : a.deal_id ? 'Deal' : a.account_id ? 'Account' : '';
          const status = (a.status as string) || (a.completed_at ? 'completed' : 'open');
          // Same fallback the backend export uses: the activity's own photo, else the first photo link in a custom field.
          const cf = a.custom_fields && typeof a.custom_fields === 'object' ? Object.values(a.custom_fields as Record<string, unknown>).flatMap((x) => (Array.isArray(x) ? x : [x])) : [];
          const photoUrl = a.image_url || cf.find((x): x is string => typeof x === 'string' && /^https?:\/\//i.test(x)) || '';
          return [a.type, a.subject, a.body || a.description, status, a.due_at, a.completed_at, a.assigned_to_name || a.owner_name || '', linkedEntity, photoUrl, a.created_at].map(escape).join(',');
        }).join('\n');
        const csv = `${header.join(',')}\n${body}\n`;
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const objUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = objUrl; a.download = `activities-${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(a); a.click(); a.remove();
        URL.revokeObjectURL(objUrl);
        toast.success('Activities exported (demo)');
        setExporting(false);
        return;
      }
      // api.download: current token (auto-renewed on 401) + org / client / project
      // headers. The old raw fetch omitted X-Kinematic-Project, so a non-default
      // project's export was rejected with HTTP 401.
      const blob = await api.download(
        `/api/v1/crm/activities/export${qs.toString() ? `?${qs.toString()}` : ''}`,
        { timeoutMs: EXPORT_TIMEOUT_MS },
      );
      downloadBlob(blob, `activities-${new Date().toISOString().slice(0, 10)}.csv`);
      toast.success('Activities exported');
    } catch (e: any) {
      toast.error(`Export failed: ${e?.message || 'unknown error'}`);
    } finally {
      setExporting(false);
    }
  };

  // Every server-side filter the list and the board share, minus paging and
  // sort. Extracted so the board cannot quietly fall out of step with the
  // list's scope (city, date range, owner, lead/account, KPI tile).
  const baseParams = useMemo(() => {
    const p: Record<string, string | number> = {};
    if (type) p.type = type;
    if (statusFilter) p.status = statusFilter;
    if (showAssigneeFilter && feFilter) p.owner_id = feFilter;
    // Search by lead — backend's crud.list applies any non-reserved key
    // as .eq(), so `lead_id` filters crm_activities.lead_id directly.
    if (leadFilterId) p.lead_id = leadFilterId;
    if (spark && accountFilterId) p.account_id = accountFilterId;
    if (selectedCity) p.city = selectedCity;
    if (dateRange.from) p.from = dateRange.from;
    if (dateRange.to) p.to = dateRange.to;
    // KPI-tile filter — only send when not 'all'. Backend ignores
    // unknown values; sending 'all' as a no-op keeps the URL clean.
    if (view !== 'all') p.view = view;
    return p;
  }, [type, statusFilter, showAssigneeFilter, feFilter, leadFilterId, spark, accountFilterId, selectedCity, dateRange.from, dateRange.to, view]);

  // `status` is dropped: with it, picking "Pending" would leave the other
  // three columns empty and read as "nothing in progress". The date-based
  // tile filters (Overdue / Upcoming) are kept — "the overdue ones, by
  // status" is a view worth having.
  const reloadKanban = async () => {
    setKanbanLoading(true);
    try {
      const { status: _status, ...rest } = baseParams;
      const r = await crmActivities.list({ ...rest, limit: 500 });
      setKanbanActivities(r.data || []);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load activities');
    } finally {
      setKanbanLoading(false);
    }
  };

  const reload = async () => {
    setLoading(true);
    try {
      // All filters (type / status / owner_id) are now server-side so
      // the row count and the page math reflect the *filtered* result,
      // not a page of the org-wide set. Status maps to the backend's
      // `status` column directly; the legacy "open from completed_at"
      // fallback still runs in the row renderer.
      const params: Record<string, string | number> = { page, limit: pageSize, ...baseParams };
      // Sort — backend's crud.list passes `sort` + `order` straight into
      // supabase .order(). due_at/created_at/updated_at are all valid
      // columns on crm_activities.
      const sortMap: Record<SortOption, { sort: string; order: 'asc' | 'desc' }> = {
        updated_desc: { sort: 'updated_at', order: 'desc' },
        created_desc: { sort: 'created_at', order: 'desc' },
        created_asc:  { sort: 'created_at', order: 'asc'  },
        due_asc:      { sort: 'due_at',     order: 'asc'  },
        due_desc:     { sort: 'due_at',     order: 'desc' },
      };
      params.sort  = sortMap[sort].sort;
      params.order = sortMap[sort].order;
      // Summary uses the same filters as the list (minus pagination /
      // sort) so the tiles reflect the same scope. `view` is the
      // tile-active filter — we don't forward it to /summary, otherwise
      // selecting "Overdue" would zero out the other tiles.
      // `status` is left out for the same reason as `view`, and it matters more:
      // the summary IS the by-status breakdown, so filtering it by status would
      // make it self-referential — pick "Pending" and every other status tile
      // reads 0. (The backend ignores the param today, so sending it only
      // invited someone to "fix" that and zero the tiles.)
      const summaryParams: Record<string, string | number> = {};
      if (type) summaryParams.type = type;
      if (showAssigneeFilter && feFilter) summaryParams.owner_id = feFilter;
      if (leadFilterId) summaryParams.lead_id = leadFilterId;
      if (spark && accountFilterId) summaryParams.account_id = accountFilterId;
      if (selectedCity) summaryParams.city = selectedCity;
      if (dateRange.from) summaryParams.from = dateRange.from;
      if (dateRange.to) summaryParams.to = dateRange.to;
      const [r, s] = await Promise.all([
        crmActivities.list(params),
        crmActivities.summary(summaryParams).catch(() => null),
      ]);
      setActivities(r.data || []);
      // `pagination` may be undefined if the backend hasn't shipped the
      // new shape yet — keep the UI working by inferring a single page.
      setPagination(r.pagination ?? {
        total: (r.data || []).length,
        page: 1,
        limit: pageSize,
        totalPages: 1,
        hasNext: false,
        hasPrev: false,
      });
      setSummary(s?.data ?? null);
    } catch (e: any) { toast.error(e.message || 'Failed'); } finally { setLoading(false); }
  };

  // Anything that mutates an activity has to refresh whichever views are
  // on screen. The board reads its own fetch, so reloading only the list
  // would leave a moved / deleted / edited card stale behind it.
  const refreshAll = () => {
    reload();
    if (kanbanMode) reloadKanban();
  };

  // With the assignee filter gone for this viewer, a value left in it must not keep narrowing the list.
  useEffect(() => {
    if (!spark && ownerAccess.ready && !ownerAccess.canAssign) setFeFilter('');
  }, [spark, ownerAccess.ready, ownerAccess.canAssign]);

  useEffect(() => {
    const user = getStoredUser();
    const admin = !!(user && canAccess(user.role, ['sub_admin']));
    if (admin) setIsAdmin(true);
    if (admin || spark) {
      (api.getUsers({ limit: '500', scope: 'assignable' }) as Promise<any>)
        .then((u) => {
          const list: UserOption[] = (u.data || u || []).map((x: any) => ({
            id: x.id, name: x.name || x.full_name || x.email || 'User',
          }));
          setUsers(list);
        })
        .catch(() => {});
    }
  }, [spark]);

  // Reload on any filter / page / page-size change. Server-side filtering
  // means we don't need the client-side `filtered` array to re-filter on
  // the same dimensions.
  useEffect(() => { reload(); /* eslint-disable-next-line */ }, [
    type, statusFilter, feFilter, leadFilterId, accountFilterId, view, page, pageSize, isAdmin, sort, selectedCity, dateRange.from, dateRange.to,
  ]);

  // The board's own fetch: on entering kanban mode and on every filter
  // change while in it. Not fetched at all in the other views.
  useEffect(() => {
    if (kanbanMode) reloadKanban();
    /* eslint-disable-next-line */
  }, [kanbanMode, baseParams]);

  // Reset to page 1 whenever any server-side filter changes — otherwise
  // a stricter filter while on page 5 would land on an empty page.
  useEffect(() => { setPage(1); /* eslint-disable-next-line */ }, [
    type, statusFilter, feFilter, leadFilterId, accountFilterId, view, pageSize, selectedCity,
  ]);

  // Debounced typeahead for the Spark account filter: GET /crm/accounts?q=… as the user types.
  useEffect(() => {
    if (!spark || !accountPickerOpen) return;
    const q = accountQuery.trim();
    let cancelled = false;
    const t = setTimeout(async () => {
      setAccountSearching(true);
      try {
        const r = await crmAccounts.list(q ? { q, limit: 25 } : { limit: 25 });
        if (cancelled) return;
        setAccountOptions((r.data || []).map((x: any) => ({ id: x.id, label: x.name || 'Account' })));
      } catch {
        if (!cancelled) setAccountOptions([]);
      } finally {
        if (!cancelled) setAccountSearching(false);
      }
    }, 200);
    return () => { cancelled = true; clearTimeout(t); };
  }, [spark, accountQuery, accountPickerOpen]);

  // Debounced typeahead — query the leads list as the user types in the
  // lead-search picker. Server-side q= matches name/email/phone; the
  // tenant + city scope are auto-attached via api.ts, so we only see
  // leads the user actually has visibility on.
  useEffect(() => {
    if (!leadPickerOpen) return;
    const q = leadQuery.trim();
    let cancelled = false;
    const t = setTimeout(async () => {
      setLeadSearching(true);
      try {
        const r = await crmLeads.list(q ? { q, limit: 25 } : { limit: 25 });
        if (cancelled) return;
        const rows: Array<{ id: string; label: string }> = (r.data || []).map((l: any) => {
          const name = [l.first_name, l.last_name].filter(Boolean).join(' ').trim() ||
                       l.full_name || l.name || l.email || l.phone || `Lead ${String(l.id).slice(0, 8)}`;
          const sub = [l.city, l.state].filter(Boolean).join(', ');
          return { id: l.id, label: sub ? `${name} · ${sub}` : name };
        });
        setLeadOptions(rows);
      } catch {
        if (!cancelled) setLeadOptions([]);
      } finally {
        if (!cancelled) setLeadSearching(false);
      }
    }, 200);
    return () => { cancelled = true; clearTimeout(t); };
  }, [leadQuery, leadPickerOpen]);

  // Returns whether the status actually changed. The row actions ignore the
  // result; the kanban needs it, because a card that was dropped on
  // "Completed" must spring back when the Spark Outcome dialog opens
  // instead (nothing is written until that dialog is submitted) or the
  // request fails.
  const updateStatus = async (a: Activity, status: string): Promise<boolean> => {
    if (spark && status === 'completed') { setCompleting(a); return false; }
    setBusyId(a.id);
    try {
      const payload: Record<string, unknown> = { status };
      if (status === 'completed' || status === 'done') {
        payload.completed_at = new Date().toISOString();
      } else {
        payload.completed_at = null;
      }
      await crmActivities.update(a.id, payload as any);
      toast.success(`Marked ${status.replace('_', ' ')}`);
      refreshAll();
      return true;
    } catch (e: any) {
      toast.error(e.message || 'Update failed');
      return false;
    } finally {
      setBusyId(null);
    }
  };

  // Delete affordance — backend DELETE /api/v1/crm/activities/:id is wired to
  // crud.softDelete so rows are recoverable from the DB if needed. Confirm
  // guards against accidental clicks on the small ✕ button.
  const removeActivity = async (a: Activity) => {
    if (!(await confirm({
      title: 'Delete this activity?',
      message: 'This soft-deletes it — it can be restored from the database if needed',
      confirmLabel: 'Delete activity',
      confirmingLabel: 'Deleting…',
      tone: 'danger',
      irreversible: false,
    }))) return;
    setBusyId(a.id);
    try {
      await crmActivities.remove(a.id);
      toast.success('Activity deleted');
      refreshAll();
    } catch (e: any) {
      toast.error(e.message || 'Delete failed');
    } finally {
      setBusyId(null);
    }
  };

  // Server filters (type / status / owner_id) are already applied in
  // the reload() params, so `activities` is the already-filtered page.
  // Keeping `filtered` as an alias to minimise churn in the renderers
  // below.
  const filtered = activities;

  const overdue = filtered.filter((a) => a.due_at && !a.completed_at && new Date(a.due_at) < new Date());
  const upcoming = filtered.filter((a) => a.due_at && !a.completed_at && new Date(a.due_at) >= new Date());
  const completed = filtered.filter((a) => !!a.completed_at);
  const filtersActive = !!feFilter || !!accountFilterId;

  // ── Why the KPI tiles are sized and gated the way they are ───────────────────
  //
  // A tile is a filter control, so NOTHING a tile changes may move or remove a
  // tile. Both rules below existed to be broken, and both were:
  //
  //  1. The rows were gated on the LIST's own total, which the tiles filter. Pick
  //     a status with no matches and the whole view-tile row unmounted: the status
  //     row leapt 91px up the page, Overdue / Upcoming / No Date disappeared, and
  //     the list — whose first button in every row is "Mark Complete" — rode that
  //     jump up under the pointer. The summary ignores both tile filters (view and
  //     status), so its total is the stable measure of "this scope has anything".
  //  2. Tiles were content-width (`minWidth: 110`) in a flex-wrap row, and
  //     selecting one swaps its sub-label to a longer string, so the tile grew
  //     wide enough to overlap or shift the tile beside it. Clicking two
  //     filters in a row meant clicking the wrong one. Each row is now a CSS
  //     grid (`repeat(auto-fit, minmax(130px, 1fr))`), so column widths come
  //     from the row's own width, not any one tile's content, and nothing
  //     shifts when a tile's text changes.
  const tileScopeTotal = summary ? summary.total : (pagination?.total ?? 0);

  return (
    <div>
      <SuggestedNextCard isAdmin={isAdmin} onOpen={setEditing} />
      {/* Admin summary — every tile is a one-click filter. Selecting
          a tile sends ?view=<x> to the API and the server applies the
          right date predicates (overdue = past-due + uncompleted,
          upcoming = future-due + uncompleted, completed = has
          completed_at). Active tile is highlighted; clicking it again
          (or "Total") clears the view filter back to all activities. */}
      {isAdmin && tileScopeTotal > 0 && pagination && (
        <div style={{ background: 'var(--s1)', border: '1px solid var(--border)', borderRadius: 12, padding: '12px 14px', marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <span style={{ fontSize: 11, color: 'var(--text-dim)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: 0.5 }}>
              By due date
            </span>
            {/* One way out of BOTH tile rows — a status filter has no
                clear of its own, so a status with no matches used to leave
                an empty list and nothing obvious to click. Always rendered
                (visibility, not presence) so the header's height never
                changes and the tile grid below it never shifts vertically
                — the exact bug this row's gating fix exists to prevent. */}
            <button
              type="button"
              onClick={() => { setView('all'); setStatusFilter(''); }}
              style={{
                background: 'transparent', border: '1px dashed var(--border)',
                color: 'var(--text-dim)', padding: '4px 6px',
                borderRadius: 8, fontSize: 11, fontWeight: 700, cursor: 'pointer',
                display: 'inline-flex', alignItems: 'center', gap: 4,
                visibility: (view !== 'all' || !!statusFilter) ? 'visible' : 'hidden',
              }}
              tabIndex={(view !== 'all' || !!statusFilter) ? 0 : -1}
              aria-hidden={!(view !== 'all' || !!statusFilter)}
              title="Clear the tile filter — show all activities again"
              aria-label="Clear filter"
            >
              <InlineIcon icon={X} size={14} />
            </button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
            {([
              // Row 1: TOTAL + attention buckets (rows that need a date
              // or that already missed a date). "Completed" lives only
              // on the status-axis row below — it was duplicated here
              // before and confused reps.
              //   overdue  = past-due + uncompleted
              //   upcoming = future-due + uncompleted
              //   undated  = no due_at AND no completed_at
              { key: 'all',       label: 'Total',     value: summary?.total     ?? pagination.total, color: 'var(--primary)', icon: CheckSquare },
              { key: 'overdue',   label: 'Overdue',   value: summary?.overdue   ?? overdue.length,   color: '#ef4444',        icon: AlertTriangle },
              { key: 'upcoming',  label: 'Upcoming',  value: summary?.upcoming  ?? upcoming.length,  color: '#f59e0b',        icon: CalendarClock },
              { key: 'undated',   label: 'No Date',   value: summary?.undated   ?? 0,                color: '#8b5cf6',        icon: CalendarOff },
            ] as Array<{ key: ActivityView; label: string; value: number; color: string; icon: LucideIcon }>).map(({ key, label, value, color, icon }) => {
              const active = view === key;
              // Every tile is now a server-wide head count under the
              // current filters, so the sub-label is the same for all.
              const sub = active ? 'filtering by this' : 'all matching filter';
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setView(key)}
                  aria-pressed={active}
                  title={key === 'all' ? 'Show all activities' : `Filter list to ${label.toLowerCase()} activities`}
                  className="km-clickable"
                  style={{
                    width: '100%', boxSizing: 'border-box', minHeight: 76,
                    background: active ? color : 'var(--s2)',
                    border: `2px solid ${active ? color : 'var(--border)'}`,
                    borderRadius: 10, padding: '8px 12px', textAlign: 'center',
                    cursor: 'pointer', color: 'inherit', overflow: 'hidden',
                    boxShadow: active ? `0 4px 14px ${color}40` : 'none',
                  }}
                >
                  <div style={{ fontSize: 20, fontWeight: 800, color: active ? '#fff' : color }}>
                    {value.toLocaleString()}
                  </div>
                  <div style={{ fontSize: 11, color: active ? '#fff' : 'var(--text-dim)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, whiteSpace: 'nowrap' }}>
                    <InlineIcon icon={icon} size={12} />
                    {label}
                  </div>
                  <div style={{ fontSize: 9, color: active ? 'rgba(255,255,255,0.85)' : 'var(--text-dim)', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {sub}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Status-axis breakdown — open + in_progress + cancelled +
          completed partitions every activity in scope, so this row
          tallies exactly to Total. Each tile is also a one-click
          status filter (sets ?status=<x>). */}
      {isAdmin && summary && tileScopeTotal > 0 && (
        <div style={{ background: 'var(--s1)', border: '1px solid var(--border)', borderRadius: 12, padding: '12px 14px', marginBottom: 14 }}>
          <div style={{ fontSize: 11, color: 'var(--text-dim)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: 0.5, marginBottom: 10 }}>
            By status
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
            {([
              // `unset` is a synthetic value handled server-side: the
              // list route translates ?status=unset into "status IS NULL
              // OR status NOT IN (canonical set)". So clicking the tile
              // surfaces rows whose status was never set / has a legacy
              // value — reps can then edit them.
              { key: 'open',        label: 'Pending',   value: summary.by_status.open,        color: '#6366f1', icon: Clock },
              { key: 'in_progress', label: 'Ongoing',   value: summary.by_status.in_progress, color: '#f59e0b', icon: PlayCircle },
              { key: 'completed',   label: 'Completed', value: summary.by_status.completed,   color: '#10b981', icon: CheckCircle2 },
              { key: 'cancelled',   label: 'Cancelled', value: summary.by_status.cancelled,   color: '#9ca3af', icon: XCircle },
              { key: 'unset',       label: 'Unset',     value: summary.by_status.unset,       color: '#ef4444', icon: CircleDashed },
            ] as Array<{ key: string; label: string; value: number; color: string; icon: LucideIcon }>).map(({ key, label, value, color, icon }) => {
              const active = statusFilter === key;
              return (
                <button
                  key={`status-${key}`}
                  type="button"
                  onClick={() => setStatusFilter(active ? '' : key)}
                  aria-pressed={active}
                  title={`Filter list to ${label.toLowerCase()} activities`}
                  className="km-clickable"
                  style={{
                    width: '100%', boxSizing: 'border-box', minHeight: 76,
                    background: active ? color : 'var(--s2)',
                    border: `2px solid ${active ? color : 'var(--border)'}`,
                    borderRadius: 10, padding: '8px 12px', textAlign: 'center',
                    cursor: 'pointer', color: 'inherit', overflow: 'hidden',
                    boxShadow: active ? `0 4px 14px ${color}40` : 'none',
                  }}
                >
                  <div style={{ fontSize: 20, fontWeight: 800, color: active ? '#fff' : color }}>
                    {value.toLocaleString()}
                  </div>
                  <div style={{ fontSize: 11, color: active ? '#fff' : 'var(--text-dim)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, whiteSpace: 'nowrap' }}>
                    <InlineIcon icon={icon} size={12} />
                    {label}
                  </div>
                  <div style={{ fontSize: 9, color: active ? 'rgba(255,255,255,0.85)' : 'var(--text-dim)', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    status · {active ? 'filtering by this' : 'tap to filter'}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Admin filters: FE (assignee). State/City come from the global CRM location filter in the layout header. */}
      {(isAdmin || spark) && (
        <div data-testid="activity-filters" style={{ background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 10, padding: 10, marginBottom: 12, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {showAssigneeFilter && (
            <>
              <span style={{ fontSize: 11, color: 'var(--text-dim)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: 0.5, display: 'inline-flex', alignItems: 'center', gap: 5 }}><InlineIcon icon={Filter} size={13} />Filters</span>
              <div style={{ minWidth: 220 }}>
                <UserSearchSelect
                  options={users}
                  value={feFilter}
                  onChange={(id) => { setPage(1); setFeFilter(id); }}
                  placeholder={spark ? 'Filter by user…' : 'Filter by FE / assignee…'}
                  emptyLabel={spark ? 'All users' : 'All assignees'}
                  ariaLabel={spark ? 'Filter by user' : undefined}
                />
              </div>
              {spark && (
                <FilterPicker
                  noun="account"
                  value={accountFilterId}
                  label={accountFilterLabel}
                  open={accountPickerOpen}
                  query={accountQuery}
                  options={accountOptions}
                  searching={accountSearching}
                  onOpenChange={(o) => { setAccountPickerOpen(o); if (o) setAccountQuery(''); }}
                  onQueryChange={setAccountQuery}
                  onPick={(opt) => { setPage(1); setAccountFilterId(opt.id); setAccountFilterLabel(opt.label); setAccountPickerOpen(false); setAccountQuery(''); }}
                  onClear={() => { setPage(1); setAccountFilterId(''); setAccountFilterLabel(''); setAccountQuery(''); }}
                />
              )}
              {filtersActive && (
                <button
                  onClick={() => { setPage(1); setFeFilter(''); setAccountFilterId(''); setAccountFilterLabel(''); }}
                  style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-dim)', padding: '5px 7px', borderRadius: 6, fontSize: 11, cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
                  title={spark ? 'Clear the user and account filters' : 'Clear FE filter (state/city is in the header filter)'}
                  aria-label={spark ? 'Clear filters' : 'Clear FE filter'}
                ><InlineIcon icon={FilterX} size={14} /></button>
              )}
            </>
          )}
          <span style={{ fontSize: 11, color: 'var(--text-dim)', marginLeft: 'auto' }}>
            {pagination
              ? `Showing ${activities.length.toLocaleString()} of ${pagination.total.toLocaleString()} (page ${pagination.page} of ${pagination.totalPages})`
              : `Showing ${activities.length}`}
          </span>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {/* Native <select> options can't render React components — emoji-only
              for the filter labels. activityTypeEmoji uses the WhatsApp green
              circle 🟢 so the option at least colour-signals the brand even
              without the real logo. */}
          <select value={type} onChange={(e) => setType(e.target.value)} style={{ background: 'var(--s3)', border: '1px solid var(--border)', color: 'var(--text)', padding: '8px 12px', borderRadius: 8, fontSize: 13 }}>
            <option value="">All Activities</option>
            {typeFilterOptions.map((t) => (
              <option key={t.slug} value={t.slug}>{`${activityTypeEmoji(t.slug, t.icon)} ${t.name}`}</option>
            ))}
          </select>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} title="Filter by status" style={{ background: 'var(--s3)', border: '1px solid var(--border)', color: 'var(--text)', padding: '8px 12px', borderRadius: 8, fontSize: 13 }}>
            {STATUS_OPTIONS.map((s) => (
              <option key={s} value={s}>{s ? s.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'All Statuses'}</option>
            ))}
          </select>
          <LeadFilterPicker
            value={leadFilterId}
            label={leadFilterLabel}
            open={leadPickerOpen}
            query={leadQuery}
            options={leadOptions}
            searching={leadSearching}
            onOpenChange={(o) => { setLeadPickerOpen(o); if (o) setLeadQuery(''); }}
            onQueryChange={setLeadQuery}
            onPick={(opt) => {
              setLeadFilterId(opt.id);
              setLeadFilterLabel(opt.label);
              setLeadPickerOpen(false);
              setLeadQuery('');
            }}
            onClear={() => {
              setLeadFilterId('');
              setLeadFilterLabel('');
              setLeadQuery('');
            }}
          />
          <select value={sort} onChange={(e) => setSort(e.target.value as SortOption)} title="Sort order" style={{ background: 'var(--s3)', border: '1px solid var(--border)', color: 'var(--text)', padding: '8px 12px', borderRadius: 8, fontSize: 13 }}>
            <option value="updated_desc">Latest activity</option>
            <option value="created_desc">Newest first</option>
            <option value="created_asc">Oldest first</option>
            <option value="due_asc">Due soonest</option>
            <option value="due_desc">Due latest</option>
          </select>
          {isAdmin && (
            <span style={{ fontSize: 11, color: 'var(--primary)', background: 'var(--s3)', padding: '3px 8px', borderRadius: 6, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <InlineIcon icon={ShieldCheck} size={12} />
              Admin — org-wide view
            </span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {/* Layout toggle — flips between the existing list and a
              month grid. Doesn't change the API call; filters + page
              are applied either way and the grid groups whatever is on
              the current page by due_at / completed_at. */}
          <div style={{ display: 'inline-flex', background: 'var(--s3)', border: '1px solid var(--border)', borderRadius: 8, padding: 2 }}>
            {(['list', 'calendar'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setLayout(m)}
                style={{
                  padding: '6px 12px',
                  borderRadius: 6,
                  border: 'none',
                  background: layout === m ? 'var(--primary)' : 'transparent',
                  color: layout === m ? '#fff' : 'var(--text-dim)',
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                  textTransform: 'capitalize',
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                }}
              >
                <InlineIcon icon={m === 'list' ? List : CalendarDays} size={13} />
                {m}
              </button>
            ))}
          </div>
          <LayoutModeToggle mode={cardView.prefs.mode} onSetMode={cardView.setMode} modes={['table', 'cards', 'kanban']} />
          <ViewCustomizer
            entityLabel="Activities"
            columns={ACTIVITY_CARD_FIELDS as unknown as { key: string; label: string; locked?: boolean }[]}
            hidden={cardView.prefs.hidden}
            mode={cardView.prefs.mode}
            onToggle={cardView.toggleHidden}
            onReset={cardView.reset}
          />
          <button
            type="button"
            onClick={handleExport}
            disabled={exporting}
            title="Download activities as CSV (current filters apply)"
            style={{ background: 'var(--s3)', border: '1px solid var(--border)', color: 'var(--text)', padding: '8px 14px', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: exporting ? 'not-allowed' : 'pointer', opacity: exporting ? 0.6 : 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, minWidth: TOOLBAR_BTN_MIN_WIDTH.md }}
          >
            <InlineIcon icon={Download} />
            {exporting ? 'Exporting…' : 'Export CSV'}
          </button>
          <Link href="/dashboard/crm/activities/import" style={{ background: 'var(--s3)', border: '1px solid var(--border)', color: 'var(--text)', padding: '8px 14px', borderRadius: 8, fontSize: 13, fontWeight: 600, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, minWidth: TOOLBAR_BTN_MIN_WIDTH.md }}><InlineIcon icon={Upload} />Import</Link>
          <Link href="/dashboard/crm/activities/new" style={{ background: 'var(--primary)', color: '#fff', padding: '8px 14px', borderRadius: 8, fontSize: 13, fontWeight: 700, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, minWidth: TOOLBAR_BTN_MIN_WIDTH.md }}><InlineIcon icon={Plus} />Log Activity</Link>
        </div>
      </div>

      {loading ? (
        <div style={{ color: 'var(--text-dim)' }}>Loading...</div>
      ) : layout === 'calendar' ? (
        <>
          {/* Google Calendar connect / status strip — only surfaced in
              the calendar layout where it's directly relevant. */}
          <GoogleCalendarBanner onSynced={refreshAll} />
          <ActivityCalendar
            month={calendarMonth}
            onMonthChange={setCalendarMonth}
            activities={filtered}
          />
        </>
      ) : kanbanMode ? (
        /* The board renders its four columns even when empty — the drop
           placeholders are what tell a new user the view exists at all,
           where the list's "no activities" copy would hide it. */
        <ActivityKanban
          activities={kanbanActivities}
          loading={kanbanLoading}
          onMove={updateStatus}
          labelFor={activityTypes.labelFor}
        />
      ) : filtered.length === 0 ? (
        <div style={{ color: 'var(--text-dim)', fontSize: 13, padding: 20, textAlign: 'center' }}>
          <IconTile icon={CheckSquare} size={40} iconSize={20} style={{ display: 'flex', margin: '0 auto 8px' }} />
          {pagination && pagination.total > 0
            ? <>No activities on this page. <button onClick={() => setPage(1)} style={{ color: 'var(--primary)', background: 'transparent', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}>Go to page 1</button></>
            : <>No activities found. <Link href="/dashboard/crm/activities/new" style={{ color: 'var(--primary)' }}>Log one now →</Link></>}
        </div>
      ) : (
        <div style={cardsMode
          ? { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 10 }
          : { display: 'flex', flexDirection: 'column', gap: 8 }
        }>
          {filtered.map((a) => {
            const isOverdue = a.due_at && !a.completed_at && new Date(a.due_at) < new Date();
            const linkedEntity = a.lead_id ? `Lead` : a.contact_id ? `Contact` : a.deal_id ? `Deal` : a.account_id ? `Account` : null;
            const linkedId = a.lead_id || a.contact_id || a.deal_id || a.account_id;
            // Prefer the actual parent record's name over the generic
            // "Lead" / "Deal" tag — the API now stamps lead_name /
            // contact_name / account_name / deal_name onto each row.
            const linkedName =
              (a.lead_id    && (a as any).lead_name)    ||
              (a.contact_id && (a as any).contact_name) ||
              (a.deal_id    && (a as any).deal_name)    ||
              (a.account_id && (a as any).account_name) ||
              null;
            const status = activityStatus(a);
            const statusColor =
              status === 'completed' || status === 'done' ? '#10b981'
              : status === 'in_progress' ? '#f59e0b'
              : status === 'cancelled' ? 'var(--text-dim)'
              : 'var(--primary)';
            const fmtFull = (iso: string) => new Date(iso).toLocaleString([], { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

            return (
              <div key={a.id} style={{
                background: 'var(--s2)', border: `1px solid ${isOverdue ? '#ef4444' : 'var(--border)'}`,
                borderRadius: 10, padding: '12px 14px',
                borderLeft: `4px solid ${isOverdue ? '#ef4444' : statusColor}`,
                position: 'relative',
                // Square card in grid mode, matching the Leads/Deals/Accounts/Contacts cards view —
                // the grid's columns are already equal-width, so height = width keeps every card
                // in a row the same size; content taller than the square scrolls inside it.
                ...(cardsMode ? { aspectRatio: '1 / 1', overflowY: 'auto' } : {}),
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', flex: 1 }}>
                    <span style={{ fontSize: 18, lineHeight: 1, display: 'inline-flex', alignItems: 'center' }}>
                      <ActivityTypeIcon type={a.type} size={22} date={a.due_at || a.completed_at} completed={!!a.completed_at} />
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', marginBottom: 2 }}>
                        {a.subject || activityTypes.labelFor(a.type)}
                        <span style={{ marginLeft: 8, fontSize: 9, fontWeight: 800, padding: '2px 6px', borderRadius: 4, background: 'var(--s3)', color: statusColor, textTransform: 'uppercase', letterSpacing: 0.4 }}>
                          {status.replace('_', ' ')}
                        </span>
                      </div>
                      {!cardHidden.has('description') && (a.body || a.description) && (
                        <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 4, maxWidth: 560, whiteSpace: 'pre-wrap' }}>
                          {a.body || a.description}
                        </div>
                      )}
                      {!cardHidden.has('photo') && a.image_url && (
                        /* Photo attached to this activity. Click → full-size in a new tab. */
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <a href={a.image_url} onClick={(e) => openSignedUrl(e, a.image_url)} target="_blank" rel="noreferrer" style={{ display: 'inline-block', marginTop: 6, marginBottom: 6 }}>
                          <SignedImage src={a.image_url} alt="Activity photo" style={{ maxWidth: 220, maxHeight: 160, borderRadius: 8, border: '1px solid var(--border)', objectFit: 'cover', display: 'block' }} />
                        </a>
                      )}
                      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                        {!cardHidden.has('type_tag') && (
                          <span style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', padding: '1px 6px', borderRadius: 4, background: 'var(--s3)', color: 'var(--text-dim)' }}>{activityTypes.labelFor(a.type)}</span>
                        )}
                        {!cardHidden.has('due_date') && a.due_at && (
                          <span style={{ fontSize: 11, color: isOverdue ? '#ef4444' : 'var(--text-dim)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <InlineIcon icon={isOverdue ? AlertTriangle : CalendarClock} size={12} />
                            {isOverdue ? 'Overdue · ' : ''}
                            {a.completed_at ? 'Scheduled' : 'Due'}: {fmtFull(a.due_at)}
                          </span>
                        )}
                        {!cardHidden.has('completed') && a.completed_at && (
                          <span style={{ fontSize: 11, color: '#10b981', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <InlineIcon icon={CheckCircle2} size={12} />Completed: {fmtFull(a.completed_at)}
                          </span>
                        )}
                      </div>
                      {/* Spark & Ray: assignees / products / form serial (absent on every other tenant's rows). */}
                      <SparkActivityMeta a={a} />
                      <SparkActivityCompany a={a} />
                      <SparkActivityOutcome a={a} />
                    </div>
                  </div>
                  <div style={{
                    display: 'flex', flexDirection: 'column', alignItems: 'flex-end',
                    gap: 4, fontSize: 11, color: 'var(--text-dim)',
                    // Reserve room for the absolutely-positioned ✕
                    // delete button (top:8, right:8, width:22). Without
                    // this the owner name on the first line bled into
                    // the button area and clipped the last few letters.
                    paddingRight: 28,
                  }}>
                    {!cardHidden.has('owner') && ((a as any).assigned_to_name || a.owner_name) ? (
                      <span style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <InlineIcon icon={UserRound} size={12} />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{(a as any).assigned_to_name || a.owner_name}</span>
                      </span>
                    ) : null}
                    {!cardHidden.has('linked') && linkedEntity && linkedId && (
                      // Was a plain <span> — every linked-entity badge
                      // is now a real link to the parent record. Big
                      // navigation win: from any activity, one click
                      // to the lead/contact/deal/account it belongs
                      // to. Stops propagation so it doesn't fight
                      // with the surrounding card click handlers.
                      <Link
                        href={`/dashboard/crm/${linkedEntity.toLowerCase() + 's'}/${linkedId}`}
                        onClick={(e) => e.stopPropagation()}
                        className="km-clickable"
                        style={{
                          color: 'var(--primary)', textDecoration: 'none',
                          padding: '2px 7px', borderRadius: 4,
                          border: '1px solid var(--primary)',
                          fontWeight: 600,
                          maxWidth: 240,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          display: 'inline-flex', alignItems: 'center', gap: 4,
                        }}
                        title={linkedName ? `${linkedEntity}: ${linkedName} — click to open` : `Open this ${linkedEntity}`}
                      >
                        <InlineIcon icon={Link2} size={12} />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{linkedName || linkedEntity} →</span>
                      </Link>
                    )}
                    {!cardHidden.has('created') && <span>{new Date(a.created_at).toLocaleDateString()}</span>}
                  </div>
                </div>

                {/* Status change actions */}
                <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
                  {!a.completed_at && (
                    <button onClick={() => updateStatus(a, 'completed')} disabled={busyId === a.id} style={btnGreen}>
                      <InlineIcon icon={CheckCircle2} size={12} />Mark Complete
                    </button>
                  )}
                  {(a as any).status !== 'in_progress' && !a.completed_at && (
                    <button onClick={() => updateStatus(a, 'in_progress')} disabled={busyId === a.id} style={btnAmber}>
                      <InlineIcon icon={Play} size={12} />In Progress
                    </button>
                  )}
                  {a.completed_at && (
                    <button onClick={() => updateStatus(a, 'open')} disabled={busyId === a.id} style={btnGhost}>
                      <InlineIcon icon={RotateCcw} size={12} />Reopen
                    </button>
                  )}
                  {/* Edit is available regardless of status — reps need to fix
                      typos, update notes, push out the due_at, etc., on both
                      planned and completed/reopened rows. */}
                  <button onClick={() => setEditing(a)} disabled={busyId === a.id} style={btnGhost} title="Edit activity" aria-label="Edit activity">
                    <InlineIcon icon={Pencil} size={14} />
                  </button>
                  {(a as any).status !== 'cancelled' && !a.completed_at && (
                    <button onClick={() => updateStatus(a, 'cancelled')} disabled={busyId === a.id} style={btnGray}>
                      <InlineIcon icon={XCircle} size={12} />Cancel
                    </button>
                  )}
                </div>

                {/* Delete affordance — small ✕ in top-right corner. Distinct
                    from the "Cancel" status button: that flips status to
                    cancelled, this hard-removes the activity (soft-delete on
                    the backend so it's recoverable). */}
                <button
                  onClick={() => removeActivity(a)}
                  disabled={busyId === a.id}
                  title="Delete activity"
                  aria-label="Delete activity"
                  style={btnDelete}
                >
                  <InlineIcon icon={X} size={13} />
                </button>
              </div>
            );
          })}
        </div>
      )}
      {/* The board deliberately ignores paging (it fetches its own set), so a
          page picker under it would control nothing the user can see. */}
      {!kanbanMode && (
        <PaginationBar
          pagination={pagination}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          loading={loading}
        />
      )}
      {completing && (
        <CompleteActivityDialog
          activity={completing}
          onClose={() => setCompleting(null)}
          onDone={() => { setCompleting(null); toast.success('Marked completed'); refreshAll(); }}
        />
      )}
      {editing && (
        <EditActivityModal
          activity={editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); refreshAll(); }}
        />
      )}
    </div>
  );
}

/**
 * Pagination footer: page-size picker on the left, current-page +
 * first/prev/next/last on the right. Renders even when pagination is
 * null so the layout doesn't jump on the very first render — controls
 * are just disabled. Same shape as the leads/deals pagination bars.
 */
function PaginationBar({
  pagination, pageSize, onPageChange, onPageSizeChange, loading,
}: {
  pagination: Pagination | null;
  pageSize: number;
  onPageChange: (n: number) => void;
  onPageSizeChange: (n: number) => void;
  loading: boolean;
}) {
  const p = pagination;
  const totalPages = p?.totalPages ?? 1;
  const currentPage = p?.page ?? 1;
  const total = p?.total ?? 0;
  const start = total === 0 ? 0 : (currentPage - 1) * (p?.limit ?? pageSize) + 1;
  const end = Math.min(currentPage * (p?.limit ?? pageSize), total);

  const disabled = loading || !p;
  const canPrev = !!p?.hasPrev && !disabled;
  const canNext = !!p?.hasNext && !disabled;

  const btn = (active: boolean): React.CSSProperties => ({
    background: 'var(--s3)', border: '1px solid var(--border)', color: active ? 'var(--text)' : 'var(--text-dim)',
    padding: '6px 10px', borderRadius: 6, fontSize: 12, fontWeight: 600,
    cursor: active ? 'pointer' : 'not-allowed', opacity: active ? 1 : 0.5, minWidth: 32,
  });

  // Don't render the bar at all when there are zero results — the
  // empty-state banner above already says "no activities."
  if (!loading && total === 0) return null;

  return (
    <div style={{
      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
      marginTop: 14, padding: '10px 14px', background: 'var(--s2)',
      border: '1px solid var(--border)', borderRadius: 10,
      flexWrap: 'wrap', gap: 10,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12, color: 'var(--text-dim)' }}>
        <span>Rows per page:</span>
        <select
          value={pageSize}
          onChange={(e) => onPageSizeChange(Number(e.target.value))}
          disabled={disabled}
          style={{ background: 'var(--s3)', border: '1px solid var(--border)', color: 'var(--text)', padding: '4px 8px', borderRadius: 6, fontSize: 12 }}
        >
          {PAGE_SIZE_OPTIONS.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <span>
          {total === 0 ? 'No results' : `${start.toLocaleString()}–${end.toLocaleString()} of ${total.toLocaleString()}`}
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <button type="button" onClick={() => onPageChange(1)} disabled={!canPrev} style={btn(canPrev)} title="First page">«</button>
        <button type="button" onClick={() => onPageChange(currentPage - 1)} disabled={!canPrev} style={btn(canPrev)} title="Previous page">‹</button>
        <span style={{ fontSize: 12, color: 'var(--text)', padding: '0 8px' }}>
          Page <strong>{currentPage}</strong> of {totalPages}
        </span>
        <button type="button" onClick={() => onPageChange(currentPage + 1)} disabled={!canNext} style={btn(canNext)} title="Next page">›</button>
        <button type="button" onClick={() => onPageChange(totalPages)} disabled={!canNext} style={btn(canNext)} title="Last page">»</button>
      </div>
    </div>
  );
}

const btnBase: React.CSSProperties = { padding: '4px 10px', borderRadius: 6, fontSize: 11, fontWeight: 600, cursor: 'pointer', background: 'transparent', display: 'inline-flex', alignItems: 'center', gap: 5 };
const btnGreen: React.CSSProperties = { ...btnBase, border: '1px solid #10b981', color: '#10b981' };
const btnAmber: React.CSSProperties = { ...btnBase, border: '1px solid #f59e0b', color: '#f59e0b' };
const btnGhost: React.CSSProperties = { ...btnBase, border: '1px solid var(--border)', color: 'var(--text-dim)' };
const btnGray: React.CSSProperties = { ...btnBase, border: '1px solid var(--text-dim)', color: 'var(--text-dim)' };
const btnDelete: React.CSSProperties = {
  position: 'absolute', top: 8, right: 8,
  width: 22, height: 22, padding: 0,
  borderRadius: 4, border: '1px solid transparent',
  background: 'transparent', color: 'var(--text-dim)',
  fontSize: 12, lineHeight: 1, cursor: 'pointer',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
};

/**
 * Month-grid calendar view of activities. Pivots around `month` (always
 * the 1st of the month). Each day cell shows up to 3 activities; extra
 * are summarised as "+N more". Activities are bucketed by completed_at
 * when present (those become a green tick chip), else due_at (red /
 * amber chip). Clicking an activity opens its parent record.
 */
/** The customer an activity is for — the Spark & Ray company, else the linked lead / account /
 *  contact / deal name the API stamps. Lets the calendar show "Industry Visit — Budge Budge
 *  Refineries" instead of a bare activity type. Empty when the activity is linked to nothing. */
function activityCustomer(a: Activity): string {
  const x = a as unknown as Record<string, unknown>;
  const name = (
    (x.company_name as string) ||
    (a.lead_id    && (x.lead_name as string))    ||
    (a.account_id && (x.account_name as string)) ||
    (a.contact_id && (x.contact_name as string)) ||
    (a.deal_id    && (x.deal_name as string))    ||
    ''
  );
  return (typeof name === 'string' ? name : '').trim();
}

/** Calendar label: the activity's subject/type, with the customer appended when we know it. */
function activityCalendarLabel(a: Activity): string {
  const base = a.subject || prettifySlug(a.type);
  const who = activityCustomer(a);
  return who ? `${base} — ${who}` : base;
}

function ActivityCalendar({
  month, onMonthChange, activities,
}: {
  month: Date;
  onMonthChange: (next: Date) => void;
  activities: Activity[];
}) {
  // Build a 6-row × 7-col grid starting on the Sunday that contains
  // (or precedes) the 1st of the month. Some months only need 5 rows
  // but rendering 6 keeps the layout stable as the user pages through.
  const monthStart = new Date(month.getFullYear(), month.getMonth(), 1);
  const gridStart = new Date(monthStart);
  gridStart.setDate(monthStart.getDate() - monthStart.getDay());
  const days: Date[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart);
    d.setDate(gridStart.getDate() + i);
    days.push(d);
  }

  // Group activities by YYYY-MM-DD using completed_at if present, else
  // due_at. Activities with neither date are skipped (they don't fit
  // on a calendar).
  const byDay = new Map<string, Activity[]>();
  for (const a of activities) {
    const iso = a.completed_at || a.due_at;
    if (!iso) continue;
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) continue;
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    const arr = byDay.get(key) ?? [];
    arr.push(a);
    byDay.set(key, arr);
  }

  // ── View: Month (grid) · Week (7-day) · Day (agenda). ────────────────────
  // Month view follows the parent's `month`; Week/Day pivot on an internal
  // `pivot` date so paging weeks/days never disturbs the month last browsed.
  // Switching keeps continuity: entering Week/Day lands on today (or the 1st
  // of the month you were on); returning to Month shows the pivot's month.
  const [view, setView] = useState<'month' | 'week' | 'day'>('month');
  const [pivot, setPivot] = useState<Date>(() => new Date());

  const addDays = (d: Date, n: number) => {
    const x = new Date(d);
    x.setDate(d.getDate() + n);
    return x;
  };

  const switchView = (next: 'month' | 'week' | 'day') => {
    if (next !== 'month' && view === 'month') {
      const t = new Date();
      const sameMonth = month.getFullYear() === t.getFullYear() && month.getMonth() === t.getMonth();
      setPivot(sameMonth ? t : new Date(month.getFullYear(), month.getMonth(), 1));
    } else if (next === 'month' && view !== 'month') {
      onMonthChange(new Date(pivot.getFullYear(), pivot.getMonth(), 1));
    }
    setView(next);
  };
  const openDay = (d: Date) => {
    setPivot(new Date(d.getFullYear(), d.getMonth(), d.getDate()));
    setView('day');
  };

  // Week containing the pivot (Sun → Sat) and the pivot day itself.
  const weekStart = addDays(pivot, -pivot.getDay());
  const weekDays: Date[] = [];
  for (let i = 0; i < 7; i++) weekDays.push(addDays(weekStart, i));
  const weekEnd = weekDays[6];
  const dayKey = `${pivot.getFullYear()}-${pivot.getMonth()}-${pivot.getDate()}`;
  const activityTime = (a: Activity) => {
    const iso = a.completed_at || a.due_at;
    const t = iso ? new Date(iso).getTime() : 0;
    return Number.isNaN(t) ? 0 : t;
  };
  const dayList = (byDay.get(dayKey) ?? []).slice().sort((x, y) => activityTime(x) - activityTime(y));

  const monthLabel = monthStart.toLocaleString('en-IN', { month: 'long', year: 'numeric' });
  const weekLabel = (() => {
    const sameMonth = weekStart.getMonth() === weekEnd.getMonth();
    const left = weekStart.toLocaleDateString('en-IN', sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'short' });
    const right = weekEnd.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    return `${left} – ${right}`;
  })();
  const dayLabel = pivot.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const headerLabel = view === 'month' ? monthLabel : view === 'week' ? weekLabel : dayLabel;

  const goPrev = () => {
    if (view === 'month') onMonthChange(new Date(monthStart.getFullYear(), monthStart.getMonth() - 1, 1));
    else setPivot((p) => addDays(p, view === 'week' ? -7 : -1));
  };
  const goNext = () => {
    if (view === 'month') onMonthChange(new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 1));
    else setPivot((p) => addDays(p, view === 'week' ? 7 : 1));
  };
  const goToday = () => {
    const t = new Date();
    if (view === 'month') onMonthChange(new Date(t.getFullYear(), t.getMonth(), 1));
    else setPivot(t);
  };

  const todayKey = (() => {
    const t = new Date();
    return `${t.getFullYear()}-${t.getMonth()}-${t.getDate()}`;
  })();

  // Phone-optimised fallback: a 7-column grid with 6 rows of 90px cells
  // turns into a ~640px-tall scrunched mess on a 360px-wide screen. At
  // narrow viewports we render an agenda-style list instead — every day
  // in the month with at least one activity gets a stacked card. Today
  // bubbles to the top so it's visible without scrolling.
  const [isNarrow, setIsNarrow] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 640px)');
    const update = () => setIsNarrow(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  const monthDayKeys: string[] = [];
  for (let i = 0; i < days.length; i++) {
    if (days[i].getMonth() !== monthStart.getMonth()) continue;
    monthDayKeys.push(`${days[i].getFullYear()}-${days[i].getMonth()}-${days[i].getDate()}`);
  }
  const monthDaysWithActivity = monthDayKeys
    .map((k) => ({ key: k, activities: byDay.get(k) ?? [] }))
    .filter((g) => g.activities.length > 0);

  const viewToggle = (
    <div style={{ display: 'inline-flex', border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden' }}>
      {(['month', 'week', 'day'] as const).map((v) => (
        <button
          key={v}
          type="button"
          onClick={() => switchView(v)}
          aria-pressed={view === v}
          style={{
            padding: '4px 12px', fontSize: 11, fontWeight: 700, textTransform: 'capitalize',
            border: 'none', borderLeft: v === 'month' ? 'none' : '1px solid var(--border)',
            cursor: 'pointer', fontFamily: 'inherit',
            background: view === v ? 'var(--primary)' : 'var(--s3)',
            color: view === v ? '#fff' : 'var(--text-dim)',
          }}
        >
          {v}
        </button>
      ))}
    </div>
  );

  const calendarHeader = (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 8, flexWrap: 'wrap' }}>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <button type="button" onClick={goPrev} style={calNavBtn} title={`Previous ${view}`}>‹</button>
        <strong style={{ fontSize: 14, color: 'var(--text)', minWidth: view === 'day' ? 200 : 160, textAlign: 'center' }}>{headerLabel}</strong>
        <button type="button" onClick={goNext} style={calNavBtn} title={`Next ${view}`}>›</button>
        <button type="button" onClick={goToday} style={{ ...calNavBtn, padding: '4px 12px', fontSize: 11 }}>Today</button>
      </div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        {viewToggle}
        <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
          {activities.length} activit{activities.length === 1 ? 'y' : 'ies'} on this page
        </div>
      </div>
    </div>
  );

  // ── Day view: a single day's activities as a vertical agenda. ────────────
  if (view === 'day') {
    const isToday = dayKey === todayKey;
    return (
      <div style={{ background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 12, padding: 12 }}>
        {calendarHeader}
        {isToday && (
          <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--primary)', letterSpacing: 0.4, marginBottom: 8 }}>TODAY</div>
        )}
        {dayList.length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--text-dim)', textAlign: 'center', padding: 24 }}>
            No activities on this day. Use ‹ / › to browse other days.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {dayList.map((a) => <AgendaRow key={a.id} a={a} />)}
          </div>
        )}
      </div>
    );
  }

  // ── Week view: seven day-columns (wide) or a stacked agenda (narrow). ────
  if (view === 'week') {
    const weekCells = weekDays.map((d) => {
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      return {
        d,
        key,
        isToday: key === todayKey,
        list: (byDay.get(key) ?? []).slice().sort((x, y) => activityTime(x) - activityTime(y)),
      };
    });
    if (isNarrow) {
      const withActivity = weekCells.filter((c) => c.list.length > 0);
      return (
        <div style={{ background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 12, padding: 12 }}>
          {calendarHeader}
          {withActivity.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--text-dim)', textAlign: 'center', padding: 20 }}>
              No activities this week. Use ‹ / › to browse other weeks.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {withActivity.map(({ d, key, isToday, list }) => (
                <div key={key} style={{ background: 'var(--s3)', borderRadius: 8, padding: 10, borderLeft: isToday ? '4px solid var(--primary)' : '4px solid transparent' }}>
                  <button type="button" onClick={() => openDay(d)} style={{ ...calDayHeaderBtn, color: isToday ? 'var(--primary)' : 'var(--text)' }}>
                    {d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}
                    {isToday && ' · TODAY'}
                  </button>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                    {list.map((a) => <AgendaRow key={a.id} a={a} />)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }
    return (
      <div style={{ background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 12, padding: 12 }}>
        {calendarHeader}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 1, background: 'var(--border)', borderRadius: 8, overflow: 'hidden' }}>
          {weekCells.map(({ d, key, isToday, list }) => (
            <div key={key} style={{
              background: 'var(--s2)', minHeight: 320, padding: '6px 6px 8px',
              borderTop: isToday ? '2px solid var(--primary)' : 'none',
              display: 'flex', flexDirection: 'column', gap: 4,
            }}>
              <button type="button" onClick={() => openDay(d)} title="Open day" style={{ ...calDayHeaderBtn, display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
                <span style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4, color: isToday ? 'var(--primary)' : 'var(--text-dim)' }}>
                  {d.toLocaleDateString('en-IN', { weekday: 'short' })}
                </span>
                <span style={{ fontSize: 15, fontWeight: isToday ? 800 : 700, color: isToday ? 'var(--primary)' : 'var(--text)' }}>{d.getDate()}</span>
              </button>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3, overflowY: 'auto' }}>
                {list.map((a) => <ActivityChip key={a.id} a={a} />)}
                {list.length === 0 && <span style={{ fontSize: 10, color: 'var(--text-dim)', opacity: 0.5, padding: '2px 4px' }}>—</span>}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (isNarrow) {
    if (monthDaysWithActivity.length === 0) {
      return (
        <div style={{ background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 12, padding: 12 }}>
          {calendarHeader}
          <div style={{ fontSize: 12, color: 'var(--text-dim)', textAlign: 'center', padding: 20 }}>
            No activities in this month. Use ‹ / › to browse other months.
          </div>
        </div>
      );
    }
    return (
      <div style={{ background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 12, padding: 12 }}>
        {calendarHeader}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {monthDaysWithActivity.map(({ key, activities: list }) => {
            const [yy, mm, dd] = key.split('-').map(Number);
            const cellDate = new Date(yy, mm, dd);
            const isToday = key === todayKey;
            return (
              <div key={key} style={{
                background: 'var(--s3)',
                borderRadius: 8,
                padding: 10,
                borderLeft: isToday ? '4px solid var(--primary)' : '4px solid transparent',
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
                  <div style={{ fontSize: 13, fontWeight: 800, color: isToday ? 'var(--primary)' : 'var(--text)' }}>
                    {cellDate.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}
                    {isToday && <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 700, color: 'var(--primary)' }}>· TODAY</span>}
                  </div>
                  <span style={{ fontSize: 11, color: 'var(--text-dim)', fontWeight: 700 }}>{list.length}</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {list.map((a) => (
                    <AgendaRow key={a.id} a={a} />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div style={{ background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 12, padding: 12 }}>
      {calendarHeader}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 1, background: 'var(--border)', borderRadius: 8, overflow: 'hidden' }}>
        {['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((d) => (
          <div key={d} style={{ background: 'var(--s3)', padding: '6px 8px', fontSize: 11, fontWeight: 700, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: 0.4 }}>{d}</div>
        ))}
        {days.map((d) => {
          const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
          const inMonth = d.getMonth() === monthStart.getMonth();
          const isToday = key === todayKey;
          const list = byDay.get(key) ?? [];
          return (
            <div key={key} style={{
              background: 'var(--s2)',
              minHeight: 90,
              padding: '6px 6px 4px',
              borderTop: isToday ? '2px solid var(--primary)' : 'none',
              opacity: inMonth ? 1 : 0.5,
              display: 'flex', flexDirection: 'column', gap: 3,
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <button type="button" onClick={() => openDay(d)} title="Open day" style={{ ...calDayHeaderBtn, fontSize: 11, fontWeight: isToday ? 800 : 600, color: isToday ? 'var(--primary)' : 'var(--text-dim)' }}>
                  {d.getDate()}
                </button>
                {list.length > 0 && (
                  <span style={{ fontSize: 9, fontWeight: 700, color: 'var(--text-dim)' }}>{list.length}</span>
                )}
              </div>
              {list.slice(0, 3).map((a) => <ActivityChip key={a.id} a={a} />)}
              {list.length > 3 && (
                <button type="button" onClick={() => openDay(d)} style={{ ...calDayHeaderBtn, fontSize: 9, fontWeight: 600, color: 'var(--text-dim)', padding: '0 6px' }}>
                  +{list.length - 3} more
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Compact agenda row used in the phone-optimised calendar layout.
 * Renders the type icon (date-aware where applicable), the subject /
 * type, and a status chip in one tappable line. Click → parent record.
 */
function AgendaRow({ a }: { a: Activity }) {
  const overdue = a.due_at && !a.completed_at && new Date(a.due_at) < new Date();
  const done = !!a.completed_at;
  const chipBg = done ? 'rgba(16,185,129,0.16)' : overdue ? 'rgba(239,68,68,0.16)' : 'rgba(62,158,255,0.16)';
  const chipFg = done ? '#10b981' : overdue ? '#ef4444' : '#3E9EFF';
  const href = a.lead_id
    ? `/dashboard/crm/leads/${a.lead_id}`
    : a.contact_id
    ? `/dashboard/crm/contacts/${a.contact_id}`
    : a.deal_id
    ? `/dashboard/crm/deals/${a.deal_id}`
    : a.account_id
    ? `/dashboard/crm/accounts/${a.account_id}`
    : '/dashboard/crm/activities';
  return (
    <Link
      href={href}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '8px 10px',
        borderRadius: 6,
        background: 'var(--s2)',
        textDecoration: 'none',
      }}
    >
      <ActivityTypeIcon
        type={a.type}
        size={20}
        date={a.due_at || a.completed_at}
        completed={done}
      />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {activityCalendarLabel(a)}
        </div>
        {(a.body || a.description) && (
          <div style={{ fontSize: 11, color: 'var(--text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {a.body || a.description}
          </div>
        )}
      </div>
      <span style={{
        fontSize: 9, fontWeight: 800, padding: '2px 6px', borderRadius: 4,
        background: chipBg, color: chipFg, textTransform: 'uppercase', letterSpacing: 0.4,
      }}>
        {done ? 'Done' : overdue ? 'Overdue' : 'Open'}
      </span>
    </Link>
  );
}

/**
 * One compact activity chip (type icon + "subject — customer") that links to the
 * parent record. Colour encodes status: green = done, red = overdue, blue =
 * open/upcoming. Shared by the month grid and the week view so a chip looks and
 * behaves the same in both.
 */
function ActivityChip({ a }: { a: Activity }) {
  const overdue = a.due_at && !a.completed_at && new Date(a.due_at) < new Date();
  const done = !!a.completed_at;
  const chipBg = done ? 'rgba(16,185,129,0.16)' : overdue ? 'rgba(239,68,68,0.16)' : 'rgba(62,158,255,0.16)';
  const chipFg = done ? '#10b981' : overdue ? '#ef4444' : '#3E9EFF';
  const href = a.lead_id
    ? `/dashboard/crm/leads/${a.lead_id}`
    : a.contact_id
    ? `/dashboard/crm/contacts/${a.contact_id}`
    : a.deal_id
    ? `/dashboard/crm/deals/${a.deal_id}`
    : a.account_id
    ? `/dashboard/crm/accounts/${a.account_id}`
    : '/dashboard/crm/activities';
  return (
    <Link
      href={href}
      title={`${activityCalendarLabel(a)}${a.body ? ` — ${a.body}` : ''}`}
      style={{
        display: 'flex', alignItems: 'center', gap: 4,
        fontSize: 10, fontWeight: 700, padding: '2px 6px', borderRadius: 4,
        background: chipBg, color: chipFg, textDecoration: 'none',
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      }}
    >
      <ActivityTypeIcon type={a.type} size={14} date={a.due_at || a.completed_at} completed={!!a.completed_at} />
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {activityCalendarLabel(a)}
      </span>
    </Link>
  );
}

/**
 * Server-side lead search picker for the Activities filter strip.
 *
 * Renders a dropdown trigger that, when expanded, shows a debounced
 * typeahead over the leads list. Picking a row sets the lead_id filter
 * on the parent and the picker collapses showing the selected lead's
 * name. The 🔍 affordance is intentionally identical to the other
 * inline-styled selects in this header so the filters read as one row.
 */
function LeadFilterPicker(props: Omit<React.ComponentProps<typeof FilterPicker>, 'noun'>) {
  return <FilterPicker noun="lead" {...props} />;
}

// Searchable single-pick filter (lead / account): a button that opens a search box + results, with a × to clear.
function FilterPicker({
  noun, value, label, open, query, options, searching,
  onOpenChange, onQueryChange, onPick, onClear,
}: {
  noun: 'lead' | 'account';
  value: string;
  label: string;
  open: boolean;
  query: string;
  options: Array<{ id: string; label: string }>;
  searching: boolean;
  onOpenChange: (open: boolean) => void;
  onQueryChange: (q: string) => void;
  onPick: (opt: { id: string; label: string }) => void;
  onClear: () => void;
}) {
  return (
    <div style={{ position: 'relative' }}>
      <button
        type="button"
        onClick={() => onOpenChange(!open)}
        title={`Filter activities by linked ${noun}`}
        style={{
          background: value ? 'var(--primary)' : 'var(--s3)',
          border: `1px solid ${value ? 'var(--primary)' : 'var(--border)'}`,
          color: value ? '#fff' : 'var(--text)',
          padding: '8px 12px',
          borderRadius: 8,
          fontSize: 13,
          fontWeight: value ? 700 : 400,
          cursor: 'pointer',
          maxWidth: 240,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          display: 'inline-flex', alignItems: 'center', gap: 6,
        }}
      >
        <InlineIcon icon={Search} size={14} />{value ? label : `Search by ${noun}`}
        {value && (
          <span
            role="button"
            tabIndex={0}
            onClick={(e) => { e.stopPropagation(); onClear(); }}
            style={{ marginLeft: 4, fontSize: 12, opacity: 0.85 }}
            aria-label={`Clear ${noun} filter`}
          >×</span>
        )}
      </button>
      {open && (
        <div style={{
          position: 'absolute', top: '100%', left: 0, marginTop: 4,
          background: 'var(--s1)', border: '1px solid var(--border)',
          borderRadius: 10, padding: 8, width: 320, zIndex: 50,
          boxShadow: '0 6px 24px rgba(0,0,0,0.35)',
        }}>
          <input
            autoFocus
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder={noun === 'lead' ? 'Type a lead name, phone, email…' : 'Type an account name…'}
            style={{
              width: '100%', boxSizing: 'border-box',
              background: 'var(--s3)', border: '1px solid var(--border)',
              color: 'var(--text)', padding: '7px 10px',
              borderRadius: 6, fontSize: 13,
            }}
          />
          <div style={{ marginTop: 6, maxHeight: 260, overflowY: 'auto' }}>
            {searching ? (
              <div style={{ padding: 10, fontSize: 12, color: 'var(--text-dim)' }}>Searching…</div>
            ) : options.length === 0 ? (
              <div style={{ padding: 10, fontSize: 12, color: 'var(--text-dim)' }}>
                {query ? `No ${noun}s match.` : 'Start typing to search.'}
              </div>
            ) : options.map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => onPick(o)}
                style={{
                  display: 'block', width: '100%', textAlign: 'left',
                  background: 'transparent', border: 'none',
                  color: 'var(--text)', padding: '7px 10px',
                  borderRadius: 6, fontSize: 13, cursor: 'pointer',
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--s3)')}
                onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const calNavBtn: React.CSSProperties = {
  background: 'var(--s3)',
  border: '1px solid var(--border)',
  color: 'var(--text)',
  padding: '4px 10px',
  borderRadius: 6,
  fontSize: 13,
  cursor: 'pointer',
};

// Reset-styled button used where a calendar day label/number doubles as a
// "jump to Day view" affordance (month grid date, week-column header, "+N more").
const calDayHeaderBtn: React.CSSProperties = {
  background: 'transparent',
  border: 'none',
  padding: 0,
  margin: 0,
  cursor: 'pointer',
  textAlign: 'left',
  fontFamily: 'inherit',
  lineHeight: 1.2,
};
