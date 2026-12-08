'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import TileGrid from '../../../components/ui/TileGrid';
import { Client } from '../../../types';
import ConfirmModal from '../../../components/ConfirmModal';
import { useAuth } from '../../../hooks/useAuth';
import { ALL_MODULES, MODULE_GROUPS, MODULE_GROUP_LABELS, type ModuleGroup } from '../../../lib/modules';
import { type AppCustomization } from '../../../lib/appCustomization';
import AppCustomizationPanel from '../../../components/clients/AppCustomizationPanel';
import ClientNotificationsPanel from '../../../components/clients/ClientNotificationsPanel';
import ClientWhatsappAlertsPanel, { type WhatsappAlertsHandle } from '../../../components/clients/ClientWhatsappAlertsPanel';
import ClientAccountPanel from '../../../components/clients/ClientAccountPanel';
import ClientAdminsPanel from '../../../components/clients/ClientAdminsPanel';
import ClientOnboardingPanel from '../../../components/clients/ClientOnboardingPanel';
import ClientDocumentsPanel from '../../../components/clients/ClientDocumentsPanel';
import ClientSectionsPanel from '../../../components/clients/ClientSectionsPanel';
import AppLayoutEditor from '../../../components/clients/AppLayoutEditor';
import api, { setActingAs } from '../../../lib/api';
import { getStoredProjectKey, DEFAULT_PROJECT, setStoredProjectKey } from '../../../lib/projects';
import { useTableSort, SortLabel } from '../../../lib/tableSort';
import ImpersonationControl from '../../../components/ImpersonationControl';

// Uses the Next.js proxy routes (/api/v1/clients) which seed the modules table
// before forwarding to the Supabase edge function, preventing FK constraint errors.
async function clientsFetch(method: string, path: string, body?: unknown) {
  const token = typeof window !== 'undefined' ? localStorage.getItem('kinematic_token') : null;
  // Forward the same tenant/project headers the main api client sends. Without
  // X-Kinematic-Project the Next proxy route defaults to the Tata project and
  // sends a Kinematic session's token to the wrong Supabase ("Failed to load
  // clients"); X-Org-Id scopes the lookup the same way the rest of the app does.
  let orgId: string | null = null;
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem('kinematic_user') : null;
    orgId = raw ? (JSON.parse(raw)?.org_id ?? null) : null;
  } catch { /* ignore */ }
  const project = getStoredProjectKey();
  const res = await fetch(path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(orgId ? { 'X-Org-Id': orgId } : {}),
      ...(project && project !== DEFAULT_PROJECT ? { 'X-Kinematic-Project': project } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json();
  if (!res.ok) throw { response: { data } };
  return data;
}

const C = {
  bg: 'var(--bg)', 
  s2: 'var(--s2)', 
  s3: 'var(--s3)', 
  s4: 'var(--s4)',
  border: 'var(--border)', 
  borderL: 'var(--borderL)',
  white: 'var(--text)', 
  gray: 'var(--textSec)', 
  grayd: 'var(--textTert)', 
  graydd: 'var(--border)',
  red: '#E01E2C', 
  redD: 'var(--redD)', 
  redB: 'rgba(224,30,44,0.2)',
  green: '#00D97E', 
  greenD: 'var(--greenD)',
  blue: '#3E9EFF', 
  blueD: 'var(--blueD)',
};

// Module access list is derived from the sidebar module catalog
// (lib/modules.ts) so it is COMPLETE and stays in sync automatically — any
// module added to the sidebar in future shows up here without touching this
// file. Audit is super-admin-only and never granted to clients, so it is
// excluded from the client access selector.
const GRANTABLE_GROUPS: ModuleGroup[] = MODULE_GROUPS.filter(g => g !== 'Audit');

/**
 * The jump targets in the Edit Client dialog, in the order they appear in it. Each `id` is on the matching
 * section wrapper; keep the two in step — a chip pointing at an id that is not rendered scrolls nowhere.
 */
const MODAL_SECTIONS: { id: string; label: string }[] = [
  { id: 'client-section-account', label: 'Billing' },
  { id: 'client-section-onboarding', label: 'Onboarding' },
  { id: 'client-section-admins', label: 'Admins' },
  { id: 'client-section-documents', label: 'Documents' },
  { id: 'client-section-ivr', label: 'IVR' },
  { id: 'client-section-notifications', label: 'Notifications' },
  { id: 'client-section-whatsapp', label: 'WhatsApp' },
  { id: 'client-section-modules', label: 'Modules' },
  { id: 'client-section-pages', label: 'Pages & sections' },
  { id: 'client-section-app-layout', label: 'App layout' },
  { id: 'client-section-customization', label: 'Branding' },
];
const MODULES: { id: string; label: string; group: ModuleGroup }[] = ALL_MODULES
  .filter(m => m.group !== 'Audit')
  .map(m => ({ id: m.id, label: m.l, group: m.group }));

// Modules that are intentionally OFF by default when a new client is onboarded.
// The customer only gets them switched on when they explicitly ask. These are:
// Conversation Analysis (crm_conversation_intel), People Directory
// (crm_people_directory), Market Intelligence (crm_lead_analytics) and Email
// (crm_email), plus IVR Call. Existing clients are unaffected — this only seeds the "Add client"
// form default.
// IVR Call is a deliberate per-client switch (its own card in the form) and is OFF for a new client too.
const IVR_MODULE = 'ivr_call';
const NEW_CLIENT_EXCLUDED_MODULES = ['crm_conversation_intel', 'crm_people_directory', 'crm_lead_analytics', 'crm_email', IVR_MODULE];
// A brand-new client starts with the standard CRM working set pre-selected
// (every CRM module except the excluded four above) rather than a blank grant.
// Derived from the module catalog so any CRM module added later is included
// automatically, and a non-empty grant means the nav never falls open to
// "show everything" for a freshly-created client.
// A new client also starts with the basics every workspace needs. No module is always-on any more (a client sees exactly
// what is ticked), so these are pre-ticked here — visibly, and the admin can untick any of them.
const NEW_CLIENT_BASELINE_MODULES = ['users', 'settings', 'reports'];
const NEW_CLIENT_DEFAULT_MODULES = Array.from(new Set([
  ...ALL_MODULES
    .filter(m => m.group === 'CRM' && !NEW_CLIENT_EXCLUDED_MODULES.includes(m.id))
    .map(m => m.id),
  ...NEW_CLIENT_BASELINE_MODULES,
]));

const BLANK = { name: '', contact_person: '', email: '', phone: '', password: '', is_active: true, modules: [] as string[], login_org_id: '', data_project_key: '', data_client_id: '', max_active_users: '' as number | '', kini_user_monthly_limit: '' as number | '', kini_org_monthly_limit: '' as number | '', app_ui: {} as AppCustomization, trial_start_date: '', trial_days: '' as number | '' };

// Trial period helpers: end date = start date + N calendar days (mirrors the
// server's computeTrial). Returns '' when either input is missing/invalid.
const computeTrialEnd = (startISO: string, days: number | ''): string => {
  if (!startISO || days === '' || !Number.isFinite(Number(days)) || Number(days) <= 0) return '';
  const d = new Date(`${startISO}T00:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  d.setDate(d.getDate() + Math.round(Number(days)));
  return d.toISOString().slice(0, 10);
};
const fmtDate = (iso?: string | null): string => {
  if (!iso) return '—';
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
// Whole days from today (local) to an ISO date; negative = already past.
const daysUntil = (iso?: string | null): number | null => {
  if (!iso) return null;
  const end = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(end.getTime())) return null;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return Math.round((end.getTime() - today.getTime()) / 86400000);
};
// Read the trial record off a client row (API returns it at top-level and/or under settings).
type TrialRec = { start_date?: string; days?: number; end_date?: string };
const clientTrial = (c: unknown): TrialRec | null => {
  const o = c as { trial?: TrialRec; settings?: { trial?: TrialRec } } | null;
  return (o?.trial ?? o?.settings?.trial) ?? null;
};

const Spinner = () => <div style={{ width: 15, height: 15, border: '2.5px solid rgba(255,255,255,0.18)', borderTopColor: '#fff', borderRadius: '50%', animation: 'kspin .65s linear infinite', flexShrink: 0 }} />;
const Label = ({ t, req }: { t: string; req?: boolean }) => <div style={{ fontSize: 11, fontWeight: 700, color: C.gray, letterSpacing: '0.7px', textTransform: 'uppercase', marginBottom: 7 }}>{t}{req && <span style={{ color: C.red }}> *</span>}</div>;
const inp: React.CSSProperties = { width: '100%', background: C.s3, border: `1.5px solid ${C.border}`, color: C.white, borderRadius: 11, padding: '10px 13px', fontSize: 13, outline: 'none', fontFamily: "'DM Sans', sans-serif", transition: 'border-color .15s' };

const Overlay = ({ onClose, children }: { onClose: () => void; children: React.ReactNode }) => (
  <div onClick={e => { if (e.target === e.currentTarget) onClose(); }} style={{ position: 'fixed', inset: 0, background: 'var(--scrim)', zIndex: 500, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, backdropFilter: 'blur(6px)' }}>
    {children}
  </div>
);

export default function ClientManagement() {
  const { user } = useAuth();
  const [clients, setClients] = useState<Client[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [search, setSearch] = useState('');
  // Active / Inactive view. The list is split into two tabs; flipping a client's
  // status (toggleActive) drops it from the current tab into the other, since
  // `filtered` re-derives from is_active on every render.
  const [tab, setTab] = useState<'active' | 'inactive'>('active');
  const [showModal, setShowModal] = useState(false);
  // Section the Edit modal should scroll to once it is open (the App Layout button on a client card sets it).
  const jumpRef = useRef<string | null>(null);
  // The WhatsApp alerts panel saves through its own button; Update Client saves its unsaved changes too.
  const waAlertsRef = useRef<WhatsappAlertsHandle>(null);
  // The KINI limits the open client had when its form opened (see save()).
  const kiniInitRef = useRef<{ user: number | ''; org: number | '' }>({ user: '', org: '' });
  const [editing, setEditing] = useState<Client | null>(null);
  const [form, setForm] = useState({ ...BLANK });
  const [saving, setSaving] = useState(false);
  const [fErr, setFErr] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState<{show:boolean; item:Client|null}>({show:false, item:null});
  const [deleting, setDeleting] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState<string | null>(null);
  const [creatingStaging, setCreatingStaging] = useState<string | null>(null);
  const [bulkStagingBusy, setBulkStagingBusy] = useState(false);
  const [bulkStagingMsg, setBulkStagingMsg] = useState('');
  // Automated onboarding: is a dedicated Supabase project (separate DB) per
  // client available on this deployment? Drives the create-form toggle.
  const [provisionAvail, setProvisionAvail] = useState<{ ok: boolean; reason?: string } | null>(null);
  const [provisionMode, setProvisionMode] = useState(false);
  const [provisionResult, setProvisionResult] = useState<{ projectRef: string; adminEmail: string; adminPassword?: string; projectUrl: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // Use the shared api client (direct to backend, with project/org headers,
      // acting-as token and 401-refresh) — the same proven path the rest of the
      // dashboard uses. Avoids the fragile extra Next-proxy hop that caused
      // "Failed to load clients".
      const r: any = await api.get('/api/v1/clients', { noCache: true } as RequestInit);
      const d = Array.isArray(r) ? r
        : Array.isArray(r?.data) ? r.data
        : Array.isArray(r?.data?.data) ? r.data.data : [];
      setClients(d); setErr('');
    } catch (e: any) { setErr(e?.response?.data?.error || e?.message || 'Failed to load clients'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);
  // Open the Edit modal at a given section (the App layout button on a client card).
  useEffect(() => {
    if (!showModal || !jumpRef.current) return;
    const t = setTimeout(() => {
      const id = jumpRef.current; jumpRef.current = null;
      if (id) document.getElementById(id)?.scrollIntoView({ block: 'start' });
    }, 0);
    return () => clearTimeout(t);
  }, [showModal]);

  // One-shot: does this deployment support provisioning a dedicated project per
  // client? (super-admin only; a plain 403/400 just leaves the toggle hidden.)
  useEffect(() => {
    let alive = true;
    api.provisionPreflight().then(r => { if (alive) setProvisionAvail(r); }).catch(() => { if (alive) setProvisionAvail({ ok: false }); });
    return () => { alive = false; };
  }, []);

  // Which module groups are expanded. A group the admin has not touched falls back to "open if this client
  // already holds something in it", so opening a client shows what they have and keeps the rest folded away —
  // the list is long enough that an all-open accordion buries the groups that matter. Reset per modal open so
  // one client's choices don't carry to the next.
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  const openAdd = () => { setEditing(null); setForm({ ...BLANK, modules: [...NEW_CLIENT_DEFAULT_MODULES] }); setFErr(''); setProvisionMode(false); setProvisionResult(null); setOpenGroups({}); setShowModal(true); };
  // Super-admin "Login as client": authenticate with the client's stored
  // account credentials and swap into that real session (e.g. the live Tata
  // account). The current super-admin session is saved so the banner's Exit
  // can restore it. No manual credential entry.
  const loginAsClient = async (c: Client, env: 'production' | 'staging' = 'production') => {
    setLoggingIn(`${c.id}:${env}`);
    try {
      const res: any = await api.loginAsCredentials(c.id, env);
      const d = res?.data ?? res;
      // Save the super-admin session for Exit/restore.
      const su = {
        token: localStorage.getItem('kinematic_token'),
        refresh: localStorage.getItem('kinematic_refresh_token'),
        user: localStorage.getItem('kinematic_user'),
        project: localStorage.getItem('kinematic_supabase_project'),
        client: localStorage.getItem('kinematic_selected_client'),
      };
      localStorage.setItem('kinematic_su_session', JSON.stringify(su));
      const modules = (c as { modules?: string[] }).modules || [];
      const label = env === 'staging' ? `${c.name} (Staging)` : c.name;
      const isStaging = !!d?.staging;

      // Same-project client: no stored password — enter it by impersonating the
      // target (prod or staging) org on the EXISTING super-admin session.
      if (d?.mode === 'impersonate' && d?.org_id) {
        localStorage.removeItem('kinematic_selected_client');
        if (d.project) setStoredProjectKey(d.project);
        setActingAs({ org_id: d.org_id, client_id: d.client_id, name: label, modules, staging: isStaging, project: d.project });
        window.location.href = '/dashboard/crm/leads';
        return;
      }

      // Cross-project client: swap into the account's real returned session, then
      // scope to the target (prod or staging) org.
      if (!d?.access_token) throw new Error('No session returned');
      localStorage.setItem('kinematic_token', d.access_token);
      if (d.refresh_token) localStorage.setItem('kinematic_refresh_token', d.refresh_token);
      localStorage.removeItem('kinematic_selected_client'); // avoid stale client scope
      setStoredProjectKey(d.project || null);               // route to the account's project
      try {
        const me: any = await api.get('/api/v1/auth/me');
        const meUser = me?.data ?? me;
        if (meUser) localStorage.setItem('kinematic_user', JSON.stringify(meUser));
      } catch { /* layout will retry /auth/me */ }
      // Scope to the target org (prod vs staging) + banner + module restriction.
      setActingAs({ org_id: d.org_id, name: label, modules, staging: isStaging, project: d.project });
      window.location.href = '/dashboard/crm/leads';
    } catch (e: any) {
      setLoggingIn(null);
      alert(e?.response?.data?.error || e?.message || 'Login failed');
    }
  };
  // Self-service config staging: create this client's staging org on demand
  // (idempotent server-side), then mark it as staged locally so the row swaps
  // from "Create staging" to "Login" without a full reload.
  const createStaging = async (c: Client) => {
    setCreatingStaging(c.id);
    try {
      await api.createClientStaging(c.id);
      setClients(prev => prev.map(x => x.id === c.id ? { ...x, has_staging: true } : x));
    } catch (e: any) {
      alert(e?.response?.data?.error || e?.message || 'Could not create the staging environment');
    } finally {
      setCreatingStaging(null);
    }
  };
  // Backfill: create a staging org for every client that doesn't have one yet.
  const bulkCreateStagingForAll = async () => {
    setBulkStagingBusy(true); setBulkStagingMsg('');
    try {
      const r: any = await api.bulkCreateStaging();
      const d = r?.data ?? r;
      setBulkStagingMsg(`Done — ${d?.created ?? 0} created, ${d?.existing ?? 0} already had one${d?.failed ? `, ${d.failed} failed` : ''}.`);
      await load();
    } catch (e: any) {
      setBulkStagingMsg(e?.response?.data?.error || e?.message || 'Bulk create failed');
    } finally {
      setBulkStagingBusy(false);
    }
  };
  const openEdit = (c: Client, jumpTo?: string) => {
    jumpRef.current = jumpTo ?? null;
    // Filter out any legacy module IDs that might exist in the database (e.g. master_data)
    // but are not part of the new 20-module granular architecture.
    const validIds = (c.modules || []).filter(m => MODULES.some(mod => mod.id === m));
    setEditing(c); 
    // What the server had, so a save only sends the KINI limits the admin actually changed (a limit that failed to
    // load must never be wiped by an untouched save).
    kiniInitRef.current = {
      user: (c as { kini_user_monthly_limit?: number | null }).kini_user_monthly_limit ?? '',
      org: (c as { kini_org_monthly_limit?: number | null }).kini_org_monthly_limit ?? '',
    };
    setForm({ 
      name: c.name, 
      contact_person: c.contact_person || '', 
      email: c.email || '', 
      phone: c.phone || '', 
      password: '',
      is_active: c.is_active,
      modules: validIds,
      login_org_id: (c as { login_org_id?: string }).login_org_id || '',
      data_project_key: (c as { data_project_key?: string }).data_project_key || '',
      data_client_id: (c as { data_client_id?: string }).data_client_id || '',
      max_active_users: (c as { max_active_users?: number | null }).max_active_users ?? '',
      kini_user_monthly_limit: (c as { kini_user_monthly_limit?: number | null }).kini_user_monthly_limit ?? '',
      kini_org_monthly_limit: (c as { kini_org_monthly_limit?: number | null }).kini_org_monthly_limit ?? '',
      // Per-client app customization — the API returns it as `app_ui`, but a
      // freshly-listed client may carry it under settings.app_ui; accept both.
      app_ui: ((c as { app_ui?: AppCustomization }).app_ui
        || (c as { settings?: { app_ui?: AppCustomization } }).settings?.app_ui
        || {}) as AppCustomization,
      // Trial-period record (top-level or under settings.trial).
      trial_start_date: clientTrial(c)?.start_date || '',
      trial_days: (typeof clientTrial(c)?.days === 'number' ? clientTrial(c)!.days! : '') as number | '',
    });
    setFErr('');
    setProvisionMode(false); setProvisionResult(null);
    setOpenGroups({});
    setShowModal(true);
  };

  const save = async () => {
    if (!form.name.trim()) { setFErr('Client name is required'); return; }
    for (const v of [form.kini_user_monthly_limit, form.kini_org_monthly_limit]) {
      if (v !== '' && !(Number.isInteger(v) && v >= 1)) { setFErr('KINI limits must be a whole number of at least 1, or left blank to use the default.'); return; }
    }
    setSaving(true); setFErr('');

    // Unsaved WhatsApp alert changes go first, so a failure (e.g. no template chosen) keeps the form open to fix it.
    if (editing && waAlertsRef.current && !(await waAlertsRef.current.saveIfDirty())) {
      setSaving(false);
      setFErr('WhatsApp alerts were not saved. See the message in the WhatsApp alerts section, fix it, then save again.');
      return;
    }

    // Final verification: ensure we only send recognized module IDs to the API
    const finalForm = {
      ...form,
      modules: form.modules.filter(m => MODULES.some(mod => mod.id === m)),
      // KINI limits: on create send what was typed; on edit send only a limit that changed ('' = back to the default).
      kini_user_monthly_limit: editing ? (form.kini_user_monthly_limit === kiniInitRef.current.user ? undefined : form.kini_user_monthly_limit) : (form.kini_user_monthly_limit === '' ? undefined : form.kini_user_monthly_limit),
      kini_org_monthly_limit: editing ? (form.kini_org_monthly_limit === kiniInitRef.current.org ? undefined : form.kini_org_monthly_limit) : (form.kini_org_monthly_limit === '' ? undefined : form.kini_org_monthly_limit),
      // Trial-period record. Send the object when both fields are set (server
      // recomputes end_date); null clears it. Sent only when the admin touched
      // it — otherwise leave `trial` undefined so an untouched save never wipes
      // an existing record. (Both empty on an edit that HAD a trial = clear.)
      trial: (form.trial_start_date && form.trial_days)
        ? { start_date: form.trial_start_date, days: Number(form.trial_days) }
        : (editing && clientTrial(editing) ? null : undefined),
    };

    try {
      if (!editing && provisionMode) {
        // Automated onboarding: create a dedicated Supabase project (separate
        // DB) + org + admin user, and link it into the control plane. Slow
        // (project spin-up ~1–2 min) so keep the modal open until it returns.
        // Idempotency key = name+timestamp so a retry after a network blip
        // doesn't create a second billable project.
        const idem = `${finalForm.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '')}-${Date.now()}`;
        const res: any = await api.provisionClient({
          name: finalForm.name.trim(),
          contact_person: finalForm.contact_person,
          phone: finalForm.phone,
          email: finalForm.email || undefined,
          password: finalForm.password || undefined,
          modules: finalForm.modules,
        }, idem);
        const r = res?.data ?? res;
        setProvisionResult({ projectRef: r.projectRef, adminEmail: r.adminEmail, adminPassword: r.adminPassword, projectUrl: r.projectUrl });
        load();
        return; // keep modal open to show the generated credentials
      }
      const saved: any = editing ? await api.patch(`/api/v1/clients/${editing.id}`, finalForm) : await api.post('/api/v1/clients', finalForm);
      // The client saved, but a part of it (the KINI limits) may not have: say so instead of closing silently.
      const warnings = (saved?.data ?? saved)?.warnings;
      if (Array.isArray(warnings) && warnings.length) alert(warnings.join(' '));
      setShowModal(false); load();
    } catch (e: any) { setFErr(e.response?.data?.error || e.message || 'Save failed'); }
    finally { setSaving(false); }
  };

  const handleDelete = async () => {
    if(!deleteConfirm.item) return;
    setDeleting(true);
    try {
      await api.delete(`/api/v1/clients/${deleteConfirm.item.id}`);
      setDeleteConfirm({show:false, item:null});
      load();
    } catch(e:any){
      alert(e.response?.data?.error || e.message || 'Delete failed');
    } finally {
      setDeleting(false);
    }
  };

  const toggleModule = (id: string) => {
    setForm(p => {
      const modules = p.modules.includes(id) 
        ? p.modules.filter(m => m !== id) 
        : [...p.modules, id];
      return { ...p, modules };
    });
  };

  const matchesSearch = (c: Client) => c.name.toLowerCase().includes(search.toLowerCase()) || (c.contact_person || '').toLowerCase().includes(search.toLowerCase());
  const active = clients.filter(c => c.is_active).length;
  const inactive = clients.length - active;
  // Split the list by the selected tab. Flipping a client's status moves it to
  // the other tab automatically (it stops matching this predicate).
  const filtered = clients.filter(c => (tab === 'active' ? c.is_active : !c.is_active) && matchesSearch(c));

  // Type-aware column sorting for the client list (client-side; the full list
  // is already loaded). Sorts by the mapped value per column key.
  const clientVal = useCallback((c: Client, key: string): unknown => {
    switch (key) {
      case 'name': return c.name;
      case 'contact_person': return c.contact_person;
      case 'email': return c.email || c.phone;
      case 'modules': return c.modules?.length || 0;
      default: return (c as unknown as Record<string, unknown>)[key];
    }
  }, []);
  const { sorted, sort, toggle } = useTableSort<Client>(filtered, clientVal, { key: 'name', dir: 'asc' });

  // One-click activate / deactivate (optimistic; reverts on error). The backend
  // PATCH /clients/:id already accepts { is_active }.
  const toggleActive = async (c: Client) => {
    const next = !c.is_active;
    setClients(prev => prev.map(x => x.id === c.id ? { ...x, is_active: next } : x));
    try {
      await clientsFetch('PATCH', `/api/v1/clients/${c.id}`, { name: c.name, is_active: next });
    } catch (e: any) {
      setClients(prev => prev.map(x => x.id === c.id ? { ...x, is_active: !next } : x));
      setErr(e?.response?.data?.error || e?.message || 'Failed to update client status');
    }
  };

  // Shared column template for the list header + rows (kept in one place so they stay aligned).
  // All tracks are minmax(0, …fr) so the row always fits the window — it never forces a horizontal
  // scrollbar; columns share the width and long values truncate with an ellipsis instead.
  const COLS = 'minmax(0,2.2fr) minmax(0,1.3fr) minmax(0,0.72fr) minmax(0,1.3fr) minmax(0,1.2fr) minmax(0,0.95fr) minmax(0,1.45fr)';

  return (
    <div>
      <style>{`@keyframes kspin{to{transform:rotate(360deg)}}`}</style>

      <div style={{ marginBottom: 32 }}>
        <h1 style={{ fontFamily: "'Syne', sans-serif", fontSize: 28, fontWeight: 800, color: C.white, marginBottom: 8 }}>Client Management</h1>
        <p style={{ color: C.gray, fontSize: 14 }}>Manage independent clients and configure their module access.</p>
      </div>

      {/* Stats */}
      <TileGrid id="clients-kpis" perRow={3} h={3} style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 14, marginBottom: 24 }}>
        {[{ l: 'Total Clients', v: clients.length, c: C.blue }, { l: 'Active', v: active, c: C.green }, { l: 'Inactive', v: clients.length - active, c: C.gray }].map((s, i) => (
          <div key={s.l} style={{ background: C.s2, border: `1px solid ${C.border}`, borderRadius: 16, padding: '18px 20px' }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: C.gray, letterSpacing: '0.8px', textTransform: 'uppercase', marginBottom: 10 }}>{s.l}</div>
            <div style={{ fontFamily: "'Syne', sans-serif", fontSize: 32, fontWeight: 800, color: s.c }}>{s.v}</div>
          </div>
        ))}
      </TileGrid>

      {/* Toolbar */}
      <div style={{ display: 'flex', gap: 12, marginBottom: 20, alignItems: 'center' }}>
        <div style={{ flex: 1, position: 'relative' }}>
          <svg style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: C.gray }} width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
          <input style={{ ...inp, paddingLeft: 38 }} placeholder="Search clients..." value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        {/* Master-admin only: impersonate any user (self-gates to null for
            everyone else). Sits next to "Login as client" (per-row Envs). */}
        <ImpersonationControl />
        {user?.role === 'super_admin' && (
          <button onClick={() => { if (confirm('Create a staging environment for every client that doesn\'t have one yet?')) bulkCreateStagingForAll(); }}
            disabled={bulkStagingBusy} title="Create a staging org for every client missing one"
            style={{ height: 40, padding: '0 16px', border: `1px solid #F5A623`, borderRadius: 11, background: 'rgba(245,166,35,0.1)', cursor: bulkStagingBusy ? 'default' : 'pointer', color: '#F5A623', fontSize: 13, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap', opacity: bulkStagingBusy ? 0.6 : 1 }}>
            {bulkStagingBusy
              ? <><svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} style={{ animation: 'kspin 0.7s linear infinite' }}><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg> Creating…</>
              : <><svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><circle cx="12" cy="12" r="9"/><path d="M12 7v10M7 12h10"/></svg> Create staging for all</>}
          </button>
        )}
        <button onClick={openAdd} style={{ background: C.red, color: '#fff', border: 'none', borderRadius: 11, padding: '10px 20px', fontSize: 13, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, fontFamily: "'DM Sans', sans-serif", whiteSpace: 'nowrap' }}>
          <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}><path d="M12 5v14M5 12h14"/></svg>
          Add Client
        </button>
      </div>
      {bulkStagingMsg && (
        <div style={{ marginTop: -8, marginBottom: 16, fontSize: 12.5, color: bulkStagingMsg.startsWith('Bulk create failed') ? C.red : '#F5A623', fontWeight: 600 }}>{bulkStagingMsg}</div>
      )}

      {/* Active / Inactive tabs — a client flipped inactive drops into the Inactive tab */}
      <div role="tablist" aria-label="Filter clients by status" style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        {([['active', 'Active', active], ['inactive', 'Inactive', inactive]] as const).map(([k, label, count]) => {
          const on = tab === k;
          return (
            <button key={k} role="tab" aria-selected={on} onClick={() => setTab(k)}
              style={{
                display: 'flex', alignItems: 'center', gap: 8, padding: '9px 16px', borderRadius: 11, cursor: 'pointer',
                fontSize: 13, fontWeight: 700, fontFamily: "'DM Sans', sans-serif", transition: 'all .15s',
                border: `1px solid ${on ? (k === 'active' ? 'rgba(0,217,126,0.4)' : C.border) : C.border}`,
                background: on ? (k === 'active' ? 'rgba(0,217,126,0.12)' : C.s3) : 'transparent',
                color: on ? (k === 'active' ? C.green : C.white) : C.gray,
              }}>
              <div style={{ width: 6, height: 6, borderRadius: '50%', background: on ? (k === 'active' ? C.green : C.gray) : C.graydd }} />
              {label}
              <span style={{ fontSize: 11, fontWeight: 700, padding: '1px 8px', borderRadius: 999, background: on ? 'rgba(255,255,255,0.1)' : C.s3, color: on ? 'inherit' : C.grayd }}>{count}</span>
            </button>
          );
        })}
      </div>

      {/* Table — fluid columns, fits the window (no horizontal scroll) */}
      <div style={{ background: C.s2, border: `1px solid ${C.border}`, borderRadius: 16, overflow: 'hidden' }}>
        <div style={{ display: 'grid', gridTemplateColumns: COLS, padding: '12px 20px', borderBottom: `1px solid ${C.border}`, gap: 12 }}>
          {([
            { h: 'Client', k: 'name' },
            { h: 'Modules', k: 'modules' },
            { h: 'Users', k: null },
            { h: 'Next Payment', k: null },
            { h: 'Renewal', k: null },
            { h: 'Trial', k: null },
            { h: 'Actions', k: null },
          ] as { h: string; k: string | null }[]).map(col => (
            <div key={col.h} style={{ fontSize: 11, fontWeight: 700, color: C.grayd, letterSpacing: '0.8px', textTransform: 'uppercase', minWidth: 0, textAlign: col.h === 'Actions' ? 'right' : 'left' }}>
              {col.k
                ? <SortLabel label={col.h} sortKey={col.k} sort={sort} onToggle={toggle} style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.8px', textTransform: 'uppercase' }} />
                : col.h}
            </div>
          ))}
        </div>
        {loading ? (
          <div style={{ padding: 40, textAlign: 'center' }}><Spinner /></div>
        ) : err ? (
          <div style={{ padding: 40, textAlign: 'center', color: C.red, fontSize: 13 }}>{err}</div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: 48, textAlign: 'center', color: C.grayd, fontSize: 13 }}>
            {search
              ? `No ${tab} clients match your search.`
              : clients.length === 0
                ? 'No clients yet. Add your first client to enable multi-tenancy.'
                : tab === 'active' ? 'No active clients.' : 'No inactive clients.'}
          </div>
        ) : sorted.map((c, i) => {
          const canLogin = user?.role === 'super_admin' && !!(c as { org_id?: string }).org_id;
          const expanded = expandedId === c.id;
          return (
          <div key={c.id} style={{ borderBottom: i < sorted.length - 1 ? `1px solid ${C.border}` : 'none' }}>
            <div style={{ display: 'grid', gridTemplateColumns: COLS, padding: '16px 20px', gap: 12, alignItems: 'center' }}
              onMouseEnter={e => e.currentTarget.style.background = C.s3}
              onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 15, color: C.white, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.name}</div>
                {c.contact_person && <div style={{ fontSize: 12.5, color: C.gray, marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.contact_person}</div>}
                <div style={{ fontSize: 11.5, color: C.grayd, marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{[c.email, c.phone].filter(Boolean).join(' · ') || `ID ${c.id.split('-')[0]}…`}</div>
              </div>
              <div style={{ minWidth: 0, padding: '4px 8px', background: c.modules?.length ? 'rgba(62,158,255,0.1)' : 'transparent', border: `1px solid ${c.modules?.length ? 'rgba(62,158,255,0.2)' : 'transparent'}`, borderRadius: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: c.modules?.length ? C.blue : C.grayd }}>{c.modules?.length || 0} Modules Assigned</div>
                <div style={{ fontSize: 10, color: C.grayd, marginTop: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {c.modules?.map(m => MODULES.find(mod => mod.id === m)?.label).filter(Boolean).join(', ') || 'No access granted'}
                </div>
              </div>
              {/* Seat usage: active / allocated (red at or over the cap). */}
              <div style={{ fontSize: 13, minWidth: 0 }}>
                {(() => {
                  const alloc = (c as { max_active_users?: number | null }).max_active_users ?? null;
                  const act = (c as { active_users?: number }).active_users ?? 0;
                  const over = alloc != null && act >= alloc;
                  return (
                    <>
                      <div style={{ fontWeight: 700, color: over ? C.red : C.white, fontVariantNumeric: 'tabular-nums' }}>
                        {act} <span style={{ color: C.grayd, fontWeight: 600 }}>/ {alloc == null ? '∞' : alloc}</span>
                      </div>
                      <div style={{ fontSize: 10, color: C.grayd, marginTop: 2 }}>{alloc == null ? 'active' : over ? 'at limit' : 'active'}</div>
                    </>
                  );
                })()}
              </div>
              {/* Next payment: the linked finance customer's next unpaid invoice, with an overdue
                  warning (precise day-count) and the 30-day deactivation notice once past due. */}
              <div style={{ fontSize: 13, minWidth: 0 }}>
                {(() => {
                  const np = (c as { next_payment?: { number?: string; due_date?: string | null; balance?: number } | null }).next_payment;
                  if (!np) return <span style={{ color: C.grayd }}>—</span>;
                  // Prefer the server-derived overdue day-count (only set for a REAL unpaid invoice
                  // past its due date — never a scheduled projection).
                  const od = (c as { overdue?: { days_overdue?: number } | null }).overdue;
                  const daysOverdue = od?.days_overdue ?? null;
                  const overdue = daysOverdue != null && daysOverdue > 0;
                  const graceGone = overdue && daysOverdue > 30;
                  return (
                    <>
                      <div style={{ fontWeight: 700, color: overdue ? C.red : C.white }}>{np.due_date ? fmtDate(np.due_date) : 'On receipt'}</div>
                      <div style={{ fontSize: 10, color: C.grayd, marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        ₹{Number(np.balance ?? 0).toLocaleString('en-IN')}{np.number ? ` · ${np.number}` : ''}
                      </div>
                      {overdue && (
                        <div style={{ fontSize: 10.5, marginTop: 4, fontWeight: 700, color: C.red }}>
                          Overdue by {daysOverdue}d
                        </div>
                      )}
                      {overdue && (
                        <div title={graceGone
                          ? 'Payment is more than 30 days overdue — this account is due for deactivation.'
                          : `Account will be deactivated if payment goes beyond 30 days overdue (${30 - daysOverdue!}d left).`}
                          style={{ fontSize: 9.5, marginTop: 3, fontWeight: 600, lineHeight: 1.3, color: graceGone ? C.red : '#E8A13B',
                            whiteSpace: 'normal', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                          {graceGone
                            ? '⚠ Past 30-day grace — subject to deactivation'
                            : `⚠ Deactivates if 30d+ overdue · ${30 - daysOverdue!}d left`}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
              {/* Renewal: days left in the current billing cycle (from the linked recurring
                  invoice). Red once 90%+ of the cycle is consumed. "—" when not finance-linked. */}
              <div style={{ fontSize: 13, minWidth: 0 }}>
                {(() => {
                  const r = (c as { renewal?: { cycle_end?: string; days_left?: number; percent_consumed?: number } | null }).renewal;
                  if (!r?.cycle_end) return <span style={{ color: C.grayd }}>—</span>;
                  const left = r.days_left ?? 0;
                  const pct = r.percent_consumed ?? 0;
                  const ended = left <= 0;
                  const hot = pct >= 90 || ended; // ≥90% consumed → highlight red
                  return (
                    <>
                      <div style={{ fontWeight: 700, color: hot ? C.red : C.white }}>{fmtDate(r.cycle_end)}</div>
                      <div style={{ fontSize: 11, marginTop: 2, fontWeight: 600, color: hot ? C.red : C.green }}>
                        {ended ? (left === 0 ? 'Renews today' : `Overdue ${Math.abs(left)}d`) : `${left}d left`}
                      </div>
                      <div style={{ fontSize: 9.5, color: C.grayd, marginTop: 2 }}>{pct}% of cycle used</div>
                    </>
                  );
                })()}
              </div>
              {/* Trial end date + status (—) when none set. */}
              <div style={{ fontSize: 13, minWidth: 0 }}>
                {(() => {
                  const t = clientTrial(c);
                  if (!t?.end_date) return <span style={{ color: C.grayd }}>—</span>;
                  const left = daysUntil(t.end_date);
                  const expired = left !== null && left < 0;
                  return (
                    <>
                      <div style={{ fontWeight: 700, color: expired ? C.red : C.white }}>{fmtDate(t.end_date)}</div>
                      <div style={{ fontSize: 11, marginTop: 2, fontWeight: 600, color: expired ? C.red : C.green }}>
                        {expired ? `Ended ${Math.abs(left!)}d ago` : `${left}d left`}
                      </div>
                    </>
                  );
                })()}
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end', minWidth: 0 }}>
                {canLogin && (
                  <button onClick={() => setExpandedId(expanded ? null : c.id)} title="Show environments" style={{ height: 32, padding: '0 12px', border: `1px solid ${C.blue}`, borderRadius: 10, background: 'rgba(62,158,255,0.1)', cursor: 'pointer', color: C.blue, fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                    Envs {expanded ? '▴' : '▾'}
                  </button>
                )}
                <button onClick={() => openEdit(c, 'client-section-admins')} title="Admins" aria-label={`Admins of ${c.name}`} data-testid={`client-admins-btn-${c.id}`} style={{ height: 32, padding: '0 10px', border: `1px solid ${C.border}`, borderRadius: 10, background: 'transparent', cursor: 'pointer', color: C.gray, fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}
                  onMouseEnter={e => { e.currentTarget.style.borderColor = C.blue; e.currentTarget.style.color = C.blue; }}
                  onMouseLeave={e => { e.currentTarget.style.borderColor = C.border; e.currentTarget.style.color = C.gray; }}>
                  <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/></svg>
                  Admins
                </button>
                <button onClick={() => openEdit(c)} title="Edit client" aria-label={`Edit ${c.name}`} data-testid={`client-edit-btn-${c.id}`} style={{ width: 32, height: 32, border: `1px solid ${C.border}`, borderRadius: 10, background: 'transparent', cursor: 'pointer', color: C.gray, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  onMouseEnter={e => { e.currentTarget.style.borderColor = C.blue; e.currentTarget.style.color = C.blue; }}
                  onMouseLeave={e => { e.currentTarget.style.borderColor = C.border; e.currentTarget.style.color = C.gray; }}>
                  <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4z"/></svg>
                </button>
                <button onClick={() => toggleActive(c)} title={c.is_active ? 'Active — click to deactivate' : 'Inactive — click to activate'}
                  style={{ height: 24, padding: '0 8px', border: `1px solid ${c.is_active ? 'rgba(0,217,126,0.4)' : C.border}`, borderRadius: 7, background: c.is_active ? 'rgba(0,217,126,0.1)' : 'transparent', cursor: 'pointer', color: c.is_active ? C.green : C.gray, display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, fontWeight: 700 }}>
                   <div style={{ width: 5, height: 5, borderRadius: '50%', background: c.is_active ? C.green : C.gray }} />
                   {c.is_active ? 'Active' : 'Inactive'}
                </button>
                {user?.role !== 'client' && (
                  <button onClick={() => setDeleteConfirm({show:true, item:c})} title="Delete Client" style={{ width: 32, height: 32, border: `1px solid ${C.border}`, borderRadius: 10, background: 'transparent', cursor:'pointer', color: C.gray, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                    onMouseEnter={e => { e.currentTarget.style.borderColor = C.red; e.currentTarget.style.color = C.red; }}
                    onMouseLeave={e => { e.currentTarget.style.borderColor = C.border; e.currentTarget.style.color = C.gray; }}>
                    <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path d="M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>
                  </button>
                )}
              </div>
            </div>
            {expanded && canLogin && (
              <div style={{ padding: '0 20px 16px 20px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                {(['production', 'staging'] as const).map(envK => {
                  const needsStaging = envK === 'staging' && !c.has_staging;
                  return (
                  <div key={envK} style={{ display: 'flex', alignItems: 'center', gap: 12, background: C.s3, border: `1px solid ${C.border}`, borderRadius: 10, padding: '10px 14px' }}>
                    <div style={{ width: 8, height: 8, borderRadius: '50%', background: envK === 'production' ? C.green : '#F5A623' }} />
                    <div style={{ flex: 1, fontSize: 13, fontWeight: 700, color: C.white, textTransform: 'capitalize' }}>
                      {envK} org
                      {needsStaging && <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 600, color: C.grayd, textTransform: 'none' }}>— not set up yet</span>}
                    </div>
                    {needsStaging ? (
                      <button onClick={() => createStaging(c)} disabled={creatingStaging === c.id} title="Create a staging environment for this client" style={{ height: 30, padding: '0 14px', border: '1px solid #F5A623', borderRadius: 9, background: 'rgba(245,166,35,0.1)', cursor: creatingStaging === c.id ? 'default' : 'pointer', color: '#F5A623', fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6, opacity: creatingStaging === c.id ? 0.6 : 1 }}>
                        {creatingStaging === c.id
                          ? <><svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} style={{ animation: 'kspin 0.7s linear infinite' }}><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg> Creating…</>
                          : <><svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><circle cx="12" cy="12" r="9"/><path d="M12 7v10M7 12h10"/></svg> Create staging</>}
                      </button>
                    ) : (() => { const k = `${c.id}:${envK}`; const busy = loggingIn === k; return (
                    <button onClick={() => loginAsClient(c, envK)} disabled={!!loggingIn} title={`Login to ${envK}`} style={{ height: 30, padding: '0 14px', border: `1px solid ${C.blue}`, borderRadius: 9, background: 'rgba(62,158,255,0.1)', cursor: loggingIn ? 'default' : 'pointer', color: C.blue, fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6, opacity: (loggingIn && !busy) ? 0.5 : 1 }}>
                      {busy
                        ? <><svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} style={{ animation: 'kspin 0.7s linear infinite' }}><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg> Logging in…</>
                        : <><svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path d="M15 3h4a2 2 0 012 2v14a2 2 0 01-2 2h-4M10 17l5-5-5-5M15 12H3"/></svg> Login</>}
                    </button>
                    ); })()}
                  </div>
                  );
                })}
              </div>
            )}
          </div>
          );
        })}
      </div>

      {/* Modal */}
      {showModal && (
        <Overlay onClose={() => setShowModal(false)}>
          <div style={{ background: C.s2, border: `1px solid ${C.border}`, borderRadius: 24, padding: 32, width: '100%', maxWidth: 1240, maxHeight: '92vh', overflowY: 'auto', boxShadow: '0 20px 40px rgba(0,0,0,0.4)', position:'relative' }}>
            {/* Close Button (X) */}
            <button onClick={() => setShowModal(false)} data-testid="client-modal-close" style={{ position:'absolute', top:22, right:22, width:36, height:36, borderRadius:12, border:'none', background:C.s3, color:C.gray, cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center' }}
              onMouseEnter={e => { e.currentTarget.style.color = C.white; e.currentTarget.style.background = C.border; }}
              onMouseLeave={e => { e.currentTarget.style.color = C.gray; e.currentTarget.style.background = C.s3; }}>
              <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}><path d="M18 6L6 18M6 6l12 12"/></svg>
            </button>

            <div style={{ fontFamily: "'Syne', sans-serif", fontSize: 22, fontWeight: 800, marginBottom: 8 }}>{editing ? 'Edit Client' : 'Add New Client'}</div>
            <p style={{ fontSize: 13, color: C.gray, marginBottom: editing ? 14 : 28 }}>{editing ? `Update configurations for ${editing.name}` : 'Setup a new isolated client environment'}</p>

            {/* Jump nav. This dialog is a dozen stacked sections tall and scrolls inside itself, so an
                operator who wants Pages & Sections or Module access was previously left dragging a
                scrollbar past everything else. Only on an existing client, since the panels these point at
                are the ones that need a client to exist. */}
            {editing && !provisionMode && (
              <div
                data-testid="client-modal-jump"
                style={{ position: 'sticky', top: 0, zIndex: 3, background: C.s2, display: 'flex', flexWrap: 'wrap', gap: 6, padding: '8px 0 12px', marginBottom: 16, borderBottom: `1px solid ${C.border}` }}
              >
                {MODAL_SECTIONS.map(sec => (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => document.getElementById(sec.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                    data-testid={`client-jump-${sec.id}`}
                    style={{ background: C.s3, border: `1px solid ${C.border}`, borderRadius: 999, padding: '4px 11px', fontSize: 11.5, fontWeight: 600, color: C.gray, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' }}
                    onMouseEnter={e => { e.currentTarget.style.borderColor = C.blue; e.currentTarget.style.color = C.blue; }}
                    onMouseLeave={e => { e.currentTarget.style.borderColor = C.border; e.currentTarget.style.color = C.gray; }}
                  >
                    {sec.label}
                  </button>
                ))}
              </div>
            )}
            
            {fErr && <div style={{ background: 'rgba(224,30,44,0.1)', border: '1px solid rgba(224,30,44,0.2)', borderRadius: 12, padding: '12px 16px', color: C.red, fontSize: 13, marginBottom: 20 }}>{fErr}</div>}
            
            <div style={{ marginBottom: 18 }}>
              <Label t="Client Name" req />
              <input style={inp} placeholder="e.g. Horizonn Studio" value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} />
            </div>

            {/* Automated onboarding toggle — creates a dedicated Supabase
                project (separate DB) for true isolation, just like Tata. Only
                shown when the deployment is configured for it. */}
            {!editing && provisionAvail?.ok && !provisionResult && (
              <div onClick={() => setProvisionMode(v => !v)} style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '12px 14px', marginBottom: 20, borderRadius: 12, cursor: 'pointer', background: provisionMode ? 'rgba(62,158,255,0.1)' : C.s3, border: `1px solid ${provisionMode ? C.blue : C.border}` }}>
                <div style={{ width: 18, height: 18, marginTop: 1, borderRadius: 5, flexShrink: 0, background: provisionMode ? C.blue : C.s4, border: `1.5px solid ${provisionMode ? C.blue : C.border}`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {provisionMode && <svg width={11} height={11} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={4}><path d="M20 6L9 17l-5-5"/></svg>}
                </div>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: provisionMode ? C.white : C.gray }}>Provision a dedicated project &amp; database</div>
                  <div style={{ fontSize: 11, color: C.grayd, marginTop: 3 }}>Creates a brand-new Supabase project (separate DB, ~$10/mo), loads the schema, and sets up the client&apos;s org + a <code>test@{(form.name.trim().toLowerCase().replace(/[^a-z0-9]+/g,'') || 'client')}.com</code> admin login. Takes ~1–2 minutes.</div>
                </div>
              </div>
            )}

            {/* Provisioning result — the generated admin credentials. Shown
                once; the password is not recoverable afterwards. */}
            {provisionResult && (
              <div style={{ background: 'rgba(46,204,113,0.08)', border: '1px solid rgba(46,204,113,0.3)', borderRadius: 12, padding: '16px 18px', marginBottom: 20 }}>
                <div style={{ fontSize: 14, fontWeight: 800, color: '#2ecc71', marginBottom: 10 }}>✓ Client provisioned</div>
                <div style={{ fontSize: 12, color: C.gray, lineHeight: 1.9 }}>
                  <div>Project ref: <b style={{ color: C.white }}>{provisionResult.projectRef}</b></div>
                  <div>Admin email: <b style={{ color: C.white }}>{provisionResult.adminEmail}</b></div>
                  {provisionResult.adminPassword && <div>Admin password: <b style={{ color: C.white, fontFamily: 'monospace' }}>{provisionResult.adminPassword}</b> <span style={{ color: C.grayd }}>(save it now — shown once)</span></div>}
                </div>
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 24 }}>
              <div><Label t="Contact Person" /><input style={inp} placeholder="Name" value={form.contact_person} onChange={e => setForm(p => ({ ...p, contact_person: e.target.value }))} /></div>
              <div><Label t="Phone" /><input style={inp} placeholder="+91..." value={form.phone} onChange={e => setForm(p => ({ ...p, phone: e.target.value }))} /></div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 24 }}>
              <div><Label t="Email Address" /><input style={inp} placeholder="client@example.com" value={form.email} onChange={e => setForm(p => ({ ...p, email: e.target.value }))} /></div>
              <div><Label t="Login Password" req={!editing} /><input type="password" style={inp} placeholder={editing ? "(Unchanged)" : "Create password"} value={form.password} onChange={e => setForm(p => ({ ...p, password: e.target.value }))} /></div>
            </div>
            {!editing && (
              <div style={{ fontSize: 11, color: C.grayd, marginTop: -16, marginBottom: 24 }}>
                The email and password create this client&apos;s first admin login. Add more admins under Admins once the client exists.
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 8 }}>
              <div><Label t="Data Project (optional)" /><input style={inp} placeholder="e.g. default (Tata) — blank = this project" value={form.data_project_key} onChange={e => setForm(p => ({ ...p, data_project_key: e.target.value.trim() }))} /></div>
              <div><Label t="Linked Client ID (target project)" /><input style={inp} placeholder="UUID of the client in that project" value={form.data_client_id} onChange={e => setForm(p => ({ ...p, data_client_id: e.target.value.trim() }))} /></div>
            </div>
            <div style={{ fontSize: 11, color: C.grayd, marginBottom: 24 }}>
              Set these to control another org&apos;s module ceiling from here. Checked modules become the maximum available in that org; unchecking decommissions a module there. Leave blank for a same-project client.
            </div>

            <div style={{ marginBottom: 24 }}>
              <Label t="Max Active Users (optional)" />
              <input
                type="number" min={1} style={{ ...inp, maxWidth: 220 }}
                placeholder="No limit"
                value={form.max_active_users === '' ? '' : String(form.max_active_users)}
                onChange={e => {
                  const v = e.target.value.trim();
                  setForm(p => ({ ...p, max_active_users: v === '' ? '' : Math.max(0, parseInt(v, 10) || 0) }));
                }}
              />
              <div style={{ fontSize: 11, color: C.grayd, marginTop: 6 }}>
                Caps how many <b>active</b> users this client&apos;s org can have. New/activated users
                beyond the limit are blocked. Blank = no limit. Staff domains (kinematicapp.com,
                horizontechstudio.com, kinematic.com, kaiyotechnologylabs.com) don&apos;t count toward it.
              </div>
            </div>

            <div style={{ marginBottom: 24 }} data-testid="kini-limits">
              <Label t="KINI AI usage (optional)" />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                <div>
                  <div style={{ fontSize: 12, color: C.gray, marginBottom: 6 }}>Questions per user, per month</div>
                  <input
                    type="number" min={1} step={1} style={inp} aria-label="KINI questions per user per month"
                    placeholder="Default"
                    value={form.kini_user_monthly_limit === '' ? '' : String(form.kini_user_monthly_limit)}
                    onChange={e => {
                      const v = e.target.value.trim();
                      setForm(p => ({ ...p, kini_user_monthly_limit: v === '' ? '' : Math.floor(Number(v)) || 0 }));
                    }}
                  />
                </div>
                <div>
                  <div style={{ fontSize: 12, color: C.gray, marginBottom: 6 }}>Questions for the whole client, per month</div>
                  <input
                    type="number" min={1} step={1} style={inp} aria-label="KINI questions for the whole client per month"
                    placeholder="Default"
                    value={form.kini_org_monthly_limit === '' ? '' : String(form.kini_org_monthly_limit)}
                    onChange={e => {
                      const v = e.target.value.trim();
                      setForm(p => ({ ...p, kini_org_monthly_limit: v === '' ? '' : Math.floor(Number(v)) || 0 }));
                    }}
                  />
                </div>
              </div>
              <div style={{ fontSize: 11, color: C.grayd, marginTop: 6 }}>
                Each question to KINI counts once, across web, iOS and Android, and the count restarts every calendar month (UTC).
                A user who reaches their own limit is stopped; when the client&apos;s total is used up, nobody in this client can
                use KINI until next month. Blank uses the platform default. Platform admins are never limited.
              </div>
              {editing && (() => {
                const used = (editing as { kini_org_used_this_month?: number | null }).kini_org_used_this_month;
                if (used == null) return null;
                const cap = kiniInitRef.current.org;
                return (
                  <div data-testid="kini-used" style={{ fontSize: 12, color: C.white, marginTop: 8, fontVariantNumeric: 'tabular-nums' }}>
                    Used this month: <b>{used}</b>{cap === '' ? ' (client total has no custom limit)' : <> of <b>{cap}</b></>}
                  </div>
                );
              })()}
            </div>

            <div style={{ marginBottom: 28 }}>
              <Label t="Trial Period (optional)" />
              <div style={{ background: C.s3, borderRadius: 16, padding: 16, border: `1px solid ${C.border}` }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 14 }}>
                  <div>
                    <Label t="Start Date" />
                    <input type="date" style={inp} value={form.trial_start_date}
                      onChange={e => setForm(p => ({ ...p, trial_start_date: e.target.value }))} />
                  </div>
                  <div>
                    <Label t="Trial Days" />
                    <input type="number" min={1} style={inp} placeholder="e.g. 14"
                      value={form.trial_days === '' ? '' : String(form.trial_days)}
                      onChange={e => { const v = e.target.value.trim(); setForm(p => ({ ...p, trial_days: v === '' ? '' : Math.max(1, parseInt(v, 10) || 0) })); }} />
                  </div>
                  <div>
                    <Label t="End Date (auto)" />
                    <input style={{ ...inp, background: C.s4, color: C.gray, cursor: 'not-allowed' }} readOnly tabIndex={-1}
                      value={computeTrialEnd(form.trial_start_date, form.trial_days) ? fmtDate(computeTrialEnd(form.trial_start_date, form.trial_days)) : '—'} />
                  </div>
                </div>
                {(() => {
                  const end = computeTrialEnd(form.trial_start_date, form.trial_days);
                  if (!end) return (
                    <div style={{ fontSize: 11, color: C.grayd, marginTop: 10 }}>
                      Enter a start date and the number of trial days — the end date is calculated automatically (start date + days). Leave both blank for no trial.
                    </div>
                  );
                  const left = daysUntil(end);
                  const expired = left !== null && left < 0;
                  return (
                    <div style={{ fontSize: 12, color: expired ? C.red : C.green, fontWeight: 600, marginTop: 10 }}>
                      Trial: {fmtDate(form.trial_start_date)} → {fmtDate(end)} ({form.trial_days} days){left !== null ? (expired ? ` · ended ${Math.abs(left)}d ago` : ` · ${left}d left`) : ''}
                      <span onClick={() => setForm(p => ({ ...p, trial_start_date: '', trial_days: '' }))} style={{ color: C.blue, cursor: 'pointer', fontWeight: 600, marginLeft: 8 }}>Clear</span>
                    </div>
                  );
                })()}
              </div>
            </div>

            <div id="client-section-account" style={{ marginBottom: 28, scrollMarginTop: 12 }}>
              <Label t="Account & Billing" />
              {editing && !provisionMode
                ? <ClientAccountPanel key={editing.id} clientId={editing.id} />
                : (
                  <div style={{ background: C.s3, borderRadius: 16, padding: 16, border: `1px solid ${C.border}`, fontSize: 12, color: C.grayd }}>
                    Seat usage (allocated vs active), the next payment date and the welcome / payment-reminder emails appear here once the client exists. Create the client, then reopen it.
                  </div>
                )}
            </div>

            <div id="client-section-onboarding" style={{ marginBottom: 28, scrollMarginTop: 12 }}>
              <Label t="Onboarding" />
              {editing && !provisionMode
                ? <ClientOnboardingPanel key={editing.id} clientId={editing.id} />
                : (
                  <div style={{ background: C.s3, borderRadius: 16, padding: 16, border: `1px solid ${C.border}`, fontSize: 12, color: C.grayd }}>
                    A new client starts with KINI&apos;s setup waiting for their admin, asking only about the modules you tick here. Create the client, then reopen it to follow their progress.
                  </div>
                )}
            </div>

            <div id="client-section-admins" style={{ marginBottom: 28, scrollMarginTop: 12 }}>
              <Label t="Admins" />
              {editing && !provisionMode
                ? <ClientAdminsPanel key={editing.id} clientId={editing.id} clientName={editing.name} />
                : (
                  <div style={{ background: C.s3, borderRadius: 16, padding: 16, border: `1px solid ${C.border}`, fontSize: 12, color: C.grayd }}>
                    The Email Address and Login Password above become this client&apos;s first admin. Create the client, then reopen it to add more admins.
                  </div>
                )}
            </div>

            <div id="client-section-documents" style={{ marginBottom: 28, scrollMarginTop: 12 }}>
              <Label t="Documents" />
              {editing && !provisionMode
                ? <ClientDocumentsPanel key={editing.id} clientId={editing.id} />
                : (
                  <div style={{ background: C.s3, borderRadius: 16, padding: 16, border: `1px solid ${C.border}`, fontSize: 12, color: C.grayd }}>
                    Reference files like a price list or contract. Create the client, then reopen it to attach documents.
                  </div>
                )}
            </div>

            <div id="client-section-ivr" style={{ marginBottom: 28, scrollMarginTop: 12 }}>
              <Label t="IVR Calling" />
              <div style={{ background: C.s3, borderRadius: 16, padding: 16, border: `1px solid ${C.border}` }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                  <button
                    type="button" id="client-ivr-switch" role="switch" aria-checked={form.modules.includes(IVR_MODULE)}
                    aria-describedby="client-ivr-note" onClick={() => toggleModule(IVR_MODULE)}
                    title={form.modules.includes(IVR_MODULE) ? 'On — click to turn off' : 'Off — click to turn on'}
                    style={{
                      position: 'relative', width: 38, height: 22, borderRadius: 999, flexShrink: 0, padding: 0, cursor: 'pointer', marginTop: 1,
                      border: `1px solid ${form.modules.includes(IVR_MODULE) ? 'var(--primary)' : C.border}`,
                      background: form.modules.includes(IVR_MODULE) ? 'var(--primary)' : C.s2, transition: 'background .15s, border-color .15s',
                    }}
                  >
                    <span style={{ position: 'absolute', top: 2, left: form.modules.includes(IVR_MODULE) ? 18 : 2, width: 16, height: 16, borderRadius: '50%', background: form.modules.includes(IVR_MODULE) ? '#fff' : C.grayd, transition: 'left .15s, background .15s' }} />
                  </button>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <label htmlFor="client-ivr-switch" style={{ fontSize: 13, fontWeight: 700, color: C.white, cursor: 'pointer' }}>Show IVR Call to this client</label>
                    <span id="client-ivr-note" style={{ fontSize: 11, color: C.grayd }}>
                      Adds the recorded &ldquo;IVR Call&rdquo; button on leads in the dashboard and apps, and allows the server to place the call. Off = hidden for
                      everyone, including platform admins viewing this client, and calls are refused. The IVR provider itself is configured under CRM → Integrations.
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div id="client-section-notifications" style={{ marginBottom: 28, scrollMarginTop: 12 }}>
              <Label t="Notifications" />
              {editing && !provisionMode
                ? <ClientNotificationsPanel key={editing.id} clientId={editing.id} />
                : (
                  <div style={{ background: C.s3, borderRadius: 16, padding: 16, border: `1px solid ${C.border}`, fontSize: 12, color: C.grayd }}>
                    A new client starts with <b>no notifications</b>. Create the client, then reopen it to choose which notifications it receives.
                  </div>
                )}
            </div>

            <div id="client-section-whatsapp" style={{ marginBottom: 28, scrollMarginTop: 12 }}>
              <Label t="WhatsApp alerts" />
              {editing && !provisionMode
                ? <ClientWhatsappAlertsPanel ref={waAlertsRef} key={editing.id} clientId={editing.id} />
                : (
                  <div style={{ background: C.s3, borderRadius: 16, padding: 16, border: `1px solid ${C.border}`, fontSize: 12, color: C.grayd }}>
                    WhatsApp alerts start <b>off</b>. Create the client, then reopen it to choose who gets alerts on WhatsApp and for which updates.
                  </div>
                )}
            </div>

            <div id="client-section-modules" style={{ marginBottom: 28, scrollMarginTop: 12 }}>
              <Label t="Module Access Control" />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18, background: C.s3, borderRadius: 16, padding: 16, border: `1px solid ${C.border}` }}>
                {GRANTABLE_GROUPS.map(group => {
                  const groupModules = MODULES.filter(m => m.group === group && m.id !== IVR_MODULE);
                  if (!groupModules.length) return null;
                  const groupIds = groupModules.map(m => m.id);
                  const onCount = groupIds.filter(id => form.modules.includes(id)).length;
                  const allOn = onCount === groupIds.length;
                  const expanded = openGroups[group] ?? onCount > 0;
                  const setOpen = (v: boolean) => setOpenGroups(p => ({ ...p, [group]: v }));
                  const toggleGroup = () => {
                    // Keep the group open while they tick or clear it: falling back to "open if anything is on"
                    // would snap it shut under the cursor on Clear.
                    setOpen(true);
                    setForm(p => {
                      const set = new Set(p.modules);
                      if (allOn) groupIds.forEach(id => set.delete(id));
                      else groupIds.forEach(id => set.add(id));
                      return { ...p, modules: [...set] };
                    });
                  };
                  return (
                    <div key={group}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: expanded ? 8 : 0 }}>
                        <button
                          type="button"
                          onClick={() => setOpen(!expanded)}
                          aria-expanded={expanded}
                          data-testid={`module-group-${group}`}
                          style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'transparent', border: 'none', padding: '4px 0', cursor: 'pointer', fontFamily: 'inherit', color: 'inherit', textAlign: 'left', minWidth: 0 }}
                        >
                          <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke={C.grayd} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" style={{ transform: expanded ? 'rotate(90deg)' : 'none', transition: 'transform .15s', flexShrink: 0 }}><path d="M9 18l6-6-6-6"/></svg>
                          <span style={{ fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: 0.5, color: C.grayd }}>{MODULE_GROUP_LABELS[group]}</span>
                          {/* A folded group still has to say what is on inside it. */}
                          <span style={{ fontSize: 11, fontWeight: 700, color: onCount ? C.blue : C.grayd }}>{onCount}/{groupIds.length}</span>
                        </button>
                        <span onClick={toggleGroup} style={{ fontSize: 11, fontWeight: 600, color: C.blue, cursor: 'pointer' }}>{allOn ? 'Clear' : 'Select all'}</span>
                      </div>
                      <div hidden={!expanded} style={{ display: expanded ? 'grid' : 'none', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                        {groupModules.map(m => (
                          <div key={m.id} onClick={() => toggleModule(m.id)} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 8, cursor: 'pointer', background: form.modules.includes(m.id) ? 'rgba(62,158,255,0.1)' : 'transparent', border: `1px solid ${form.modules.includes(m.id) ? C.blue : 'transparent'}`, transition: 'all .15s' }}>
                            <div style={{ width: 16, height: 16, borderRadius: 4, background: form.modules.includes(m.id) ? C.blue : C.s4, border: `1.5px solid ${form.modules.includes(m.id) ? C.blue : C.border}`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                              {form.modules.includes(m.id) && <svg width={10} height={10} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={4}><path d="M20 6L9 17l-5-5"/></svg>}
                            </div>
                            <span style={{ fontSize: 12, color: form.modules.includes(m.id) ? C.white : C.gray, fontWeight: form.modules.includes(m.id) ? 600 : 500 }}>{m.label}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div id="client-section-pages" style={{ marginBottom: 28, scrollMarginTop: 12 }}>
              <Label t="Pages & Sections" />
              {editing && !provisionMode
                ? <ClientSectionsPanel key={editing.id} clientId={editing.id} clientName={editing.name} />
                : (
                  <div style={{ background: C.s3, borderRadius: 16, padding: 16, border: `1px solid ${C.border}`, fontSize: 12, color: C.grayd }}>
                    A new client starts with <b>every section shown</b>. Create the client, then reopen it to turn off or rename the cards on its pages — Next best action, Product of interest, Score and the rest.
                  </div>
                )}
            </div>

            <div id="client-section-app-layout" style={{ marginBottom: 28, scrollMarginTop: 12 }}>
              <Label t="App Layout" />
              <div style={{ background: C.s3, borderRadius: 16, padding: 16, border: `1px solid ${C.border}` }}>
                <AppLayoutEditor
                  value={form.app_ui}
                  onChange={(next) => setForm(p => ({ ...p, app_ui: next }))}
                  modules={form.modules}
                  title={form.name || editing?.name}
                />
              </div>
            </div>

            <div id="client-section-customization" style={{ marginBottom: 28, scrollMarginTop: 12 }}>
              <Label t="App Customization" />
              <div style={{ background: C.s3, borderRadius: 16, padding: 16, border: `1px solid ${C.border}` }}>
                <AppCustomizationPanel
                  value={form.app_ui}
                  onChange={(next) => setForm(p => ({ ...p, app_ui: next }))}
                />
              </div>
            </div>

            {provisionResult ? (
              <div style={{ display: 'flex', gap: 12 }}>
                <button onClick={() => setShowModal(false)} style={{ flex: 1, padding: '13px', border: 'none', borderRadius: 12, background: C.blue, color: '#fff', fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: "'DM Sans', sans-serif" }}>Done</button>
              </div>
            ) : (
              <div style={{ display: 'flex', gap: 12 }}>
                <button onClick={() => setShowModal(false)} disabled={saving} style={{ flex: 1, padding: '13px', border: `1px solid ${C.border}`, borderRadius: 12, background: 'transparent', color: C.gray, fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: "'DM Sans', sans-serif", opacity: saving ? 0.6 : 1 }}>Cancel</button>
                <button onClick={save} disabled={saving} style={{ flex: 1, padding: '13px', border: 'none', borderRadius: 12, background: C.red, color: '#fff', fontSize: 13, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, fontFamily: "'DM Sans', sans-serif", boxShadow: `0 8px 20px ${C.redB}`, opacity: saving ? 0.7 : 1 }}>
                  {saving ? <><Spinner />{provisionMode && !editing ? 'Provisioning… (~1–2 min)' : ''}</> : editing ? 'Update Client' : provisionMode ? 'Provision Project' : 'Create Client'}
                </button>
              </div>
            )}
          </div>
        </Overlay>
      )}

      <ConfirmModal
        show={deleteConfirm.show}
        onClose={() => setDeleteConfirm({show:false, item:null})}
        onConfirm={handleDelete}
        title="Delete Client"
        /**
         * The message must END where the dialog slots the name in: it renders
         * `{message} "{itemName}"? {undo}`. The previous copy was a whole sentence, so it came out as
         * "…and can be restored "Aadinath Peripherals & Consumables"? This action cannot be undone."
         * — broken mid-sentence, and claiming both that the data is restorable and that nothing can be
         * undone. `irreversible={false}` drops that contradiction; the restore note goes in `note`,
         * after the name, where it reads as the reassurance it is.
         */
        message="Remove this client from the list:"
        note="Its leads, deals, activities and users are kept and can be restored."
        irreversible={false}
        itemName={deleteConfirm.item?.name}
        loading={deleting}
      />
    </div>
  );
}
