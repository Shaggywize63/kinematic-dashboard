'use client';
import { useState, useEffect, useCallback } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import dynamic from 'next/dynamic';
import { getStoredUser, isSessionValid, clearSession, getDesignationLabel } from '../../lib/auth';
import api, { getActingAs, setActingAs, getImpersonateUser, stopImpersonation, type ImpersonateUser } from '../../lib/api';
import { webChatsApi } from '../../lib/webChatsApi';
import { crmLeads } from '../../lib/crmApi';
import { WHATS_NEW, markSectionSeen } from '../../lib/whatsNew';
import { NEW_DESIGN_TOUR_ID, SUPPORT_INTRO_ID, hasSeenIntro, markIntroSeen } from '../../lib/intros';
import { TOUR_QUERY_KEY, TOUR_QUERY_VALUE } from '../../lib/newDesignTour';
import SupportIntroModal from '../../components/support/SupportIntroModal';
import NewDesignTour from '../../components/tour/NewDesignTour';
import { onboardingApi } from '../../lib/onboarding';
import StagingBoot from './StagingBoot';
import NewDesignBoot from '../../components/shared/NewDesignBoot';
import AuroraSky from '../../components/shared/AuroraSky';
import StagingDeployModal from './StagingDeployModal';
import { getStoredProjectKey } from '../../lib/projects';
import { isMasterAdmin, BMW_CLIENT_ID } from '../../lib/clientFeatures';
import { canUseHrms } from '../../lib/hrms/access';
import { ClientProvider } from '../../context/ClientContext';
import { ConfirmProvider } from '../../components/ConfirmProvider';
import { CityScopeProvider } from '../../context/CityScopeContext';
import { IndustryScopeProvider } from '../../context/IndustryScopeContext';
import { useNavPrefs, applyNavOrder, DEFAULT_NAV_LAYOUT } from '../../lib/navPrefs';
import { deriveCrumbs } from '../../lib/pageTitle';
import Sidebar, { SIDEBAR_W, SIDEBAR_RAIL_W } from '../../components/dashboard/Sidebar';
import TopBar from '../../components/dashboard/TopBar';
import { visibleInterval } from '../../lib/visibleInterval';

// KINI chat is ~250 lines + 4 card components + markdown helpers; load it on
// demand so the main dashboard JS stays lean. ssr:false avoids hydration cost.
const KinematicAI = dynamic(() => import('../../components/KinematicAI'), { ssr: false });
// Sidebar "Customise menu" editor (drag-to-reorder). Only mounted when the
// user opens it, so @dnd-kit stays out of the main dashboard bundle.
const SidebarEditor = dynamic(() => import('../../components/dashboard/SidebarEditor'), { ssr: false });
// Global smart-search command palette (⌘/Ctrl-K). Lazy — only pulled in when
// the shell mounts; the panel itself renders nothing until opened.
const SmartSearch = dynamic(() => import('../../components/shared/SmartSearch'), { ssr: false });


function useIsMobile(breakpoint = 1024) {
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia(`(max-width: ${breakpoint - 1}px)`);
    const handler = () => setIsMobile(mq.matches);
    handler();
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [breakpoint]);
  return isMobile;
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<any>(null);
  // Super-admin "acting as client" context (set from Client Management → Login).
  // Resolved after mount to avoid SSR hydration mismatch.
  const [actingAs, setActingAsState] = useState<{ name?: string; modules?: string[]; staging?: boolean; project?: string; org_id?: string } | null>(null);
  const [showDeploy, setShowDeploy] = useState(false);
  useEffect(() => { setActingAsState(getActingAs()); }, []);
  // Master-admin user impersonation ("Viewing as <user>"). Resolved after mount
  // to avoid SSR hydration mismatch. Drives the fixed top banner below.
  const [impersonate, setImpersonateState] = useState<ImpersonateUser | null>(null);
  useEffect(() => { setImpersonateState(getImpersonateUser()); }, []);
  const stagingProject = actingAs?.project || getStoredProjectKey() || 'default';
  // Per-org UI flags (e.g. hide the global client filter). Re-fetched on mount;
  // entering an org triggers a full reload so this reflects the current org.
  const [hideClientFilter, setHideClientFilter] = useState(false);
  useEffect(() => { (async () => {
    try {
      const r: any = await api.get('/api/v1/org-settings/ui-flags');
      const d = r?.data ?? r;
      const hide = !!d?.hide_client_filter;
      setHideClientFilter(hide);
      if (typeof window !== 'undefined') {
        if (hide) {
          // The org hides the global client filter → no client scope should be
          // sent. Persist a flag api.ts reads BEFORE attaching X-Client-Id, and
          // drop any stale selection (+ its cached responses) so the admin sees
          // the full org instead of whatever client was last picked.
          window.localStorage.setItem('kinematic_hide_client_filter', '1');
          if (window.localStorage.getItem('kinematic_selected_client')) {
            window.localStorage.removeItem('kinematic_selected_client');
            Object.keys(window.localStorage).filter((k) => k.startsWith('kapi:')).forEach((k) => window.localStorage.removeItem(k));
          }
        } else {
          window.localStorage.removeItem('kinematic_hide_client_filter');
        }
      }
    }
    catch { /* default: show */ }
  })(); }, []);
  // Persist the desktop collapse preference so the rep gets the same
  // sidebar width on every reload. Mobile uses a hamburger drawer and
  // ignores this flag.
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    try {
      const v = localStorage.getItem('kin_sidebar_collapsed');
      if (v === '1') setCollapsed(true);
    } catch { /* ignore */ }
  }, []);
  const toggleCollapsed = useCallback(() => {
    setCollapsed(prev => {
      const next = !prev;
      try { localStorage.setItem('kin_sidebar_collapsed', next ? '1' : '0'); } catch { /* ignore */ }
      return next;
    });
  }, []);
  const [otherOpen, setOtherOpen] = useState(false);
  const [token, setToken] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Per-user sidebar customisation (drag-to-reorder sections + items). The
  // saved order is applied to the entitlement-filtered nav below; the editor
  // modal opens from the "Customise" button in the nav.
  const [editingNav, setEditingNav] = useState(false);
  const [navQuery, setNavQuery] = useState('');
  // Global smart-search command palette open state (⌘/Ctrl-K, and the header
  // Search button). See the keydown effect below.
  const [searchOpen, setSearchOpen] = useState(false);
  const { prefs: navPrefs, save: saveNavPrefs, reset: resetNavPrefs } = useNavPrefs(user?.id ?? null);
  // True once /auth/me has resolved. Until then, if the cached profile has no
  // explicit permissions, we hold the role-gated nav back to avoid a flash of
  // modules (e.g. Settings) the user shouldn't see.
  const [hydrated, setHydrated] = useState(false);
  const isMobile = useIsMobile(1024);
  const router = useRouter();
  const pathname = usePathname();

  // Clear a section's "New" highlight once the viewer opens it (this route or
  // any sub-route of it). Runs on every navigation; the badges recompute on the
  // resulting re-render.
  useEffect(() => {
    if (!pathname) return;
    for (const key of Object.keys(WHATS_NEW)) {
      if (pathname === key || pathname.startsWith(key + '/')) markSectionSeen(key);
    }
  }, [pathname]);

  // Global ⌘/Ctrl-K toggles the smart-search command palette from anywhere in
  // the dashboard. preventDefault stops the browser's own bookmark shortcut.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setSearchOpen((v) => !v);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const u = getStoredUser();
    if (!u || !isSessionValid()) { clearSession(); router.push('/login'); return; }
    // Force a password change before the app is usable. Redirect fast off the
    // cached flag; the /auth/me refresh below re-checks for sessions that
    // pre-date the flag (existing users flagged by the backfill).
    if ((u as any).must_change_password) { router.replace('/set-password'); return; }
    // Org-wide 2FA requirement (CRM Settings → Two-Factor Authentication).
    // Checked AFTER the password gate: a user on a temporary password should
    // fix that first, and the backend clears neither flag for the other.
    if ((u as any).mfa_setup_required) { router.replace('/setup-2fa'); return; }
    setUser(u);
    if (typeof window !== 'undefined') {
      setToken(localStorage.getItem('kinematic_token') || '');
      // Register the push service worker once per dashboard session so a
      // user who already granted notification permission keeps receiving
      // them without visiting /dashboard/inbox first.
      void import('../../lib/webPush').then((wp) => wp.registerServiceWorker()).catch(() => { /* ignore */ });
    }
    (async () => {
      try {
        const fresh: any = await api.get('/api/v1/auth/me');
        const next = fresh?.data ?? fresh;
        if (next && (next.enabled_modules || next.enabled_packages)) {
          try {
            localStorage.setItem('kinematic_user', JSON.stringify(next));
          } catch { /* ignore */ }
          // Existing users flagged by the backfill won't have the flag on
          // their cached profile — catch it here on the fresh /me and force
          // the set-password screen.
          if (next.must_change_password) { router.replace('/set-password'); return; }
          // Re-checked on the fresh /me so a policy an admin switched on
          // mid-session takes effect on the next page load, not the next login.
          if (next.mfa_setup_required) { router.replace('/setup-2fa'); return; }
          setUser(next);
        }
      } catch { /* keep cached user */ }
      finally { setHydrated(true); }
    })();
  }, [router]);

  const handleLogout = () => { clearSession(); router.push('/login'); };
  const userRole = user?.role || '';
  const userPerms = user?.permissions || [];

  // ── Website-chat unread badge (super-admin only) ──────────────────────────
  // The public-site KINI chatbot has no server-side read flag, so "new" means
  // any conversation whose last_seen_at is newer than the last time this admin
  // opened the Website Chats page (persisted in localStorage). Poll every 60s;
  // the badge clears the moment the page is opened. Purely additive — the item
  // itself is already super-admin-only in the nav.
  const [webChatUnread, setWebChatUnread] = useState(0);
  const isSuperAdminRole = (userRole || '').toLowerCase().replace(/-/g, '_') === 'super_admin';
  useEffect(() => {
    if (!isSuperAdminRole) { setWebChatUnread(0); return; }
    let alive = true;
    const SEEN_KEY = 'kinematic_webchats_seen_at';
    const readSeen = (): number => {
      try {
        const v = localStorage.getItem(SEEN_KEY);
        if (v) return Number(v) || 0;
        // First run: baseline to now so we only flag genuinely NEW activity,
        // never light up with the entire backlog of historical conversations.
        const now = Date.now();
        localStorage.setItem(SEEN_KEY, String(now));
        return now;
      } catch { return Date.now(); }
    };
    const poll = async () => {
      try {
        const { rows } = await webChatsApi.list({ limit: 50 });
        if (!alive) return;
        const seen = readSeen();
        const n = rows.reduce((acc, r) => {
          const t = new Date(r.last_seen_at || r.created_at).getTime();
          return acc + (Number.isFinite(t) && t > seen ? 1 : 0);
        }, 0);
        setWebChatUnread(n);
      } catch { /* transient — keep the last known count */ }
    };
    poll();
    const stop = visibleInterval(poll, 60000);
    return () => { alive = false; stop(); };
  }, [isSuperAdminRole]);

  // Clear the badge the moment the admin opens the Website Chats surface.
  useEffect(() => {
    if (pathname.startsWith('/dashboard/crm/website-chats')) {
      try { localStorage.setItem('kinematic_webchats_seen_at', String(Date.now())); } catch { /* ignore */ }
      setWebChatUnread(0);
    }
  }, [pathname]);

  // New inbound leads (Google Ads / website forms / other integrations that are
  // still status='new') — badged on the sidebar "Leads" item so a rep/admin
  // notices arrivals from anywhere in the app. Count is scoped to what the user
  // can see (city scope auto-attached; backend role-scopes) and drops naturally
  // as those leads get worked. Re-polled on navigation and every 60s. Anyone
  // without leads access simply gets 403 → stays 0 (no badge).
  const [inboundLeadsCount, setInboundLeadsCount] = useState(0);
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const r = await crmLeads.list({ inbound: 'true', status: 'new', limit: 1 });
        if (!alive) return;
        setInboundLeadsCount(r.pagination?.total ?? (r.data?.length ?? 0));
      } catch { /* transient / no access — keep the last known count */ }
    };
    poll();
    const stop = visibleInterval(poll, 60000);
    return () => { alive = false; stop(); };
  }, [pathname]);
  // Fetch the hierarchy role label once so the top header can show "Name ·
  // Business Manager" (the hierarchy name) instead of just the legacy
  // preset role. Cached in localStorage so repeat visits skip the round
  // trip. Resolves quietly if the API isn't reachable — falls back to the
  // preset label.
  const [hierarchyRoleName, setHierarchyRoleName] = useState<string>('');
  useEffect(() => {
    // Prefer the role name baked into the user object itself —
    // /auth/me now joins org_roles and returns `org_role: { id, name }`.
    // Falls back to a one-time fetch + cache for older sessions that
    // pre-date the join, so a stale localStorage doesn't blank the
    // designation forever.
    const joined = (user as any)?.org_role?.name as string | undefined;
    if (joined) { setHierarchyRoleName(joined); return; }
    const orgRoleId = (user as any)?.org_role_id;
    if (!orgRoleId) { setHierarchyRoleName(''); return; }
    const cacheKey = `kin_role_name_${orgRoleId}`;
    try {
      const cached = localStorage.getItem(cacheKey);
      if (cached) { setHierarchyRoleName(cached); return; }
    } catch { /* ignore */ }
    api.get<any>(`/api/v1/roles/${orgRoleId}`)
      .then((r: any) => {
        const name = (r?.data?.name || r?.name || '') as string;
        if (name) {
          setHierarchyRoleName(name);
          try { localStorage.setItem(cacheKey, name); } catch { /* ignore */ }
        }
      })
      .catch(() => { /* fall back to preset role */ });
  }, [user?.id]);
  const enabledModules: string[] = Array.isArray(user?.enabled_modules) ? user.enabled_modules : [];
  const enabledPackages: string[] = Array.isArray(user?.enabled_packages) ? user.enabled_packages : [];
  // Exact-match hrefs: the root '/dashboard' AND the planogram Overview
  // ('/dashboard/planograms'). The latter is a *prefix* of every other
  // planogram route (/captures, /review, /library, …), so a plain
  // `startsWith` would keep Overview highlighted on all those sub-pages.
  // Match those two only when the path is exactly them; everything else
  // keeps the normal prefix match.
  //
  // That prefix match is per PATH SEGMENT, not per character. A bare `startsWith`
  // made '/dashboard/hr' (People & Support → HR & Recruitment) match every one of
  // the 38 '/dashboard/hrms/*' routes: HR & Recruitment lit up on every HRMS page,
  // and because the sidebar picks the open workspace from the first group holding an
  // active item, HRMS pages opened in the People & Support workspace instead of
  // their own. Comparing segments fixes that class of collision for good — it is
  // the only one in the nav today, but '/dashboard/hr' + '/dashboard/hrms' is
  // exactly the shape that recurs.
  const isActive = (href: string) =>
    (href === '/dashboard' || href === '/dashboard/planograms' || href === '/dashboard/finance' || href === '/dashboard/hrms')
      ? pathname === href
      : pathname === href || pathname.startsWith(`${href}/`);
  // Per-user menu layout (workspace switcher / classic full list / icon rail).
  // The 'rail' layout renders at the narrow rail width even when not collapsed,
  // so the main column's left margin must follow it too.
  const navLayout = navPrefs.layout ?? DEFAULT_NAV_LAYOUT;
  const railWidth = navLayout === 'rail' || collapsed;
  const sideW = isMobile ? 0 : (railWidth ? SIDEBAR_RAIL_W : SIDEBAR_W);
  const sidebarVisible = isMobile ? drawerOpen : true;

  useEffect(() => { if (isMobile) setDrawerOpen(false); }, [pathname, isMobile]);

  const isPlatformAdmin = (() => {
    // Same camelCase/snake_case defence as tataActive below — a Tata
    // sub_admin whose session returns `clientId` (not `client_id`)
    // would otherwise be incorrectly treated as a platform admin
    // and the role-gated nav (and the Tata hide list) would mis-apply.
    if ((user as any)?.client_id || (user as any)?.clientId) return false;
    const role = (userRole || '').toLowerCase().trim().replace(/-/g, '_');
    const name = (user?.name || '').toLowerCase().trim();
    return ['super_admin', 'admin', 'main_admin', 'sub_admin', 'master_admin'].includes(role) ||
           role.includes('admin') ||
           name === 'sagar';
  })();

  const isSuperAdmin = (userRole || '').toLowerCase().replace(/-/g, '_') === 'super_admin';

  // ── Help & Support introduction ─────────────────────────────────────────────
  // Shown once per browser, a beat after the first dashboard page settles so it never lands on a
  // half-painted screen. Suppressed for the Kinematic team (an operator gets the cross-customer
  // inbox, and this copy is written for a customer) and while a super admin is viewing AS a client
  // or user, so that view stays a faithful picture of theirs.
  //
  // The operator test is deliberately a touch broader than the API's own allow-list
  // (`isPlatformOperator`: named emails): a stray super admin who sees nothing is a non-event,
  // whereas an operator shown "tell us what's wrong" reads as a bug.
  const introSuppressed = isMasterAdmin(user) || (isSuperAdmin && !((user as any)?.client_id || (user as any)?.clientId));
  const [supportIntroOpen, setSupportIntroOpen] = useState(false);
  // Never over the setup wizard: a new client's first minute should be KINI's welcome, not two overlays
  // competing. It waits for whichever page they land on next.
  const onOnboarding = !!pathname && pathname.startsWith('/dashboard/onboarding');
  useEffect(() => {
    if (!user || actingAs || impersonate || introSuppressed || onOnboarding) return;
    if (hasSeenIntro(SUPPORT_INTRO_ID)) return;
    const t = setTimeout(() => setSupportIntroOpen(true), 1000);
    return () => clearTimeout(t);
  }, [user, actingAs, impersonate, introSuppressed, onOnboarding]);

  // ── Client onboarding ───────────────────────────────────────────────────────
  // A client the operator has opened for onboarding is taken to KINI's setup the first time their
  // admin signs in, once per browser session; after that a slim banner offers to resume, so someone
  // who chose "Not now" is never trapped in a loop. Every other client gets `available: false` and
  // nothing happens at all. A failed lookup is silent on purpose: onboarding must never be the
  // reason the dashboard does not load.
  //
  // The status is read again each time the wizard is left, not just once: "Not now" and "You are all
  // set" both change it, and a banner still offering "Start setup" after either would be wrong. While
  // the wizard is open it owns the state, so nothing is fetched here.
  const [setupPending, setSetupPending] = useState<'none' | 'pending' | 'in_progress'>('none');
  useEffect(() => {
    if (!user || actingAs || impersonate || onOnboarding) return;
    let alive = true;
    onboardingApi.state()
      .then((s) => {
        if (!alive) return;
        if (!s.available || !s.can_run || (s.status !== 'pending' && s.status !== 'in_progress')) { setSetupPending('none'); return; }
        setSetupPending(s.status);
        let offered = false;
        try { offered = window.sessionStorage.getItem('kinematic_onboarding_offered') === '1'; } catch { /* treated as not offered */ }
        if (s.status === 'pending' && !offered && !window.location.pathname.startsWith('/dashboard/onboarding')) {
          try { window.sessionStorage.setItem('kinematic_onboarding_offered', '1'); } catch { /* the banner still covers it */ }
          router.push('/dashboard/onboarding');
        }
      })
      .catch(() => undefined);
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, actingAs, impersonate, onOnboarding]);
  const closeSupportIntro = useCallback(() => {
    markIntroSeen(SUPPORT_INTRO_ID);
    setSupportIntroOpen(false);
  }, []);

  // ── Guided tour of the new design ───────────────────────────────────────────
  // Shown once per browser, and NOT suppressed for the Kinematic team the way the Support popup is:
  // this is about the interface, which is the same interface we use. It is still held back while
  // acting as a client or impersonating, so that view stays a faithful picture of theirs.
  //
  // It waits for the Support popup to have had its turn — two full-screen cards at once is nobody's
  // idea of a welcome. "Had its turn" means seen OR suppressed, not just seen: an operator never sees
  // that popup, so waiting for its flag would hold the tour back for ever.
  const [tourOpen, setTourOpen] = useState(false);
  useEffect(() => {
    // Not over the setup wizard either: that page is a new client's first minute, and it is KINI's.
    if (!user || actingAs || impersonate || onOnboarding) return undefined;
    if (hasSeenIntro(NEW_DESIGN_TOUR_ID)) return undefined;
    if (supportIntroOpen || !(introSuppressed || hasSeenIntro(SUPPORT_INTRO_ID))) return undefined;
    const t = setTimeout(() => setTourOpen(true), 1400);
    return () => clearTimeout(t);
  }, [user, actingAs, impersonate, introSuppressed, supportIntroOpen, onOnboarding]);

  // Replay on demand: ?tour=new-design on any dashboard page. This is the link the announcement
  // email carries, and what My account → Appearance opens.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (new URLSearchParams(window.location.search).get(TOUR_QUERY_KEY) === TOUR_QUERY_VALUE) setTourOpen(true);
  }, [pathname]);

  const closeTour = useCallback(() => {
    markIntroSeen(NEW_DESIGN_TOUR_ID);
    setTourOpen(false);
    // Drop the tour key so a refresh doesn't reopen it, keeping every other param on the page.
    if (typeof window === 'undefined') return;
    const q = new URLSearchParams(window.location.search);
    if (!q.has(TOUR_QUERY_KEY)) return;
    q.delete(TOUR_QUERY_KEY);
    const rest = q.toString();
    router.replace(rest ? `${pathname}?${rest}` : pathname);
  }, [pathname, router]);

  // A scoped, read-only cross-tenant VIEWER (e.g. the SRS + BMW "Lead Viewer"
  // account). Such a user IS treated as a platform admin for the client picker
  // — it must switch between the tenants it may view — but must NOT inherit the
  // platform-admin nav bypass: its sidebar is gated to the modules its org_role
  // grants, exactly like an ordinary rep. Detected as read-only + non-super_admin
  // (a read-only super_admin, the older look-but-don't-touch account, keeps full
  // nav). This is the ONLY thing that un-bypasses the platform-admin nav below.
  //
  // A master-admin "View as user" mirror is ALSO read-only, but it must render
  // the target's EXACT nav — so it is explicitly excluded here. Its writes are
  // still blocked (client guard + backend readOnlyGuard both key off
  // is_read_only); only the nav-restriction is skipped so the mirror matches
  // what the target really sees.
  const isViewer = !!(user?.is_read_only) && !isSuperAdmin && !impersonate;

  // Only build the nav once we can trust the permission set. Platform admins
  // and cached profiles that already carry permissions render immediately;
  // everyone else waits for the fresh /auth/me so role-gated items don't flash.
  const cachedHasPerms = Array.isArray(user?.permissions) && (user!.permissions as string[]).length > 0;
  const navReady = hydrated || isPlatformAdmin || cachedHasPerms;

  const hasModule = (m: string) => {
    if (!m) return true;
    // Two independent gates must BOTH pass:
    //   1. Entitlement — the client must own the module SKU.
    //   2. Role grant — the user's designation must include the module.
    // Previously an entitlement alone was sufficient, so every user in an
    // entitled client saw modules (e.g. Settings) their role omitted. We now
    // intersect: when the user has an explicit permission set, the module must
    // be in it; legacy accounts with no granular permissions fall back to the
    // entitlement so they aren't locked out.
    // Supply Chain & Distribution is a paid SKU: NEVER grant its modules via the
    // empty-entitlement fallback — they must be explicitly present. (Every other
    // module keeps the legacy "empty = allow" behaviour for un-provisioned
    // sessions.) This stops SCM leaking in by default.
    const isSellableDist = m === 'distribution' || m.startsWith('distribution_');
    // `entitlements_strict`: the list is complete (exactly what Client Management ticked), so empty means nothing.
    const strictList = (user as any)?.entitlements_strict === true;
    const entitled = isSellableDist || strictList
      ? enabledModules.includes(m)
      : (enabledModules.length === 0 || enabledModules.includes(m));
    if (!entitled) return false;
    if (userPerms.length > 0) return userPerms.includes(m);
    return true;
  };

  // Detect the active Tata Tiscon scope so we can hide the Home nav
  // entry for now. Users pinned to Tata (client_id in JWT) always count;
  // super-admins viewing-as-Tata via the picker also count, so the
  // experience is consistent with whichever scope the rep is in.
  // selectedClientId lives on the ClientProvider context which is
  // mounted further down the tree, so we read the persisted picker
  // value off localStorage directly — same key the api client uses.
  const TATA_TISCON_CLIENT_ID = 'a1f67468-526e-4734-be3a-2cb132cc2804';
  // Read client_id defensively: the /auth/me endpoint has historically
  // returned both snake_case (`client_id`) and camelCase (`clientId`)
  // depending on which controller path normalised the user record. If
  // we only checked `client_id`, a logged-in Tata rep whose session
  // happened to carry `clientId` would silently fall through to the
  // generic nav (Contacts / Accounts / Email-* re-appearing) — exactly
  // the bug Sagar reported on Hema's session.
  const u = user as any;
  const userClientId = (u?.client_id || u?.clientId) as string | undefined;
  const [pickerClientId, setPickerClientId] = useState<string | null>(null);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try { setPickerClientId(localStorage.getItem('kinematic_selected_client')); }
    catch { /* ignore — storage disabled */ }
  }, []);
  // Re-read the picker on every window focus too — the API client
  // store updates `kinematic_selected_client` synchronously, but if
  // the rep switches tenants in another tab the layout would
  // otherwise keep the stale value until a full reload.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const refresh = () => {
      try { setPickerClientId(localStorage.getItem('kinematic_selected_client')); }
      catch { /* ignore */ }
    };
    window.addEventListener('focus', refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);
  // My account saves a new profile picture (or name) and announces it here, so the header and
  // sidebar avatar update immediately instead of waiting for the next /auth/me.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onProfile = (e: Event) => {
      const patch = (e as CustomEvent<Record<string, unknown>>).detail;
      if (patch && typeof patch === 'object') setUser((u: any) => (u ? { ...u, ...patch } : u));
    };
    window.addEventListener('kinematic:profile-updated', onProfile);
    return () => window.removeEventListener('kinematic:profile-updated', onProfile);
  }, []);
  const tataActive = userClientId === TATA_TISCON_CLIENT_ID || pickerClientId === TATA_TISCON_CLIENT_ID;
  // The Kaiyo/TATA production org (internally "Horizon", org id
  // 00000000-…-0001). Its only real client is TATA Tiscon (a1f67468), but
  // the org also has a super-admin and a login "client" account that carry
  // a NULL client_id and so slip past the client-scoped `tataActive` check
  // above. Gating on the org id too ensures `hiddenForTata` items are
  // removed for the WHOLE org, not just its client-pinned reps.
  const KAIYO_TATA_ORG_ID = '00000000-0000-0000-0000-000000000001';
  const userOrgId = (u?.org_id || u?.orgId) as string | undefined;
  const tataOrgActive = userOrgId === KAIYO_TATA_ORG_ID || (actingAs as any)?.org_id === KAIYO_TATA_ORG_ID;
  // Combined driver for the tenant hide list: bound client, super-admin
  // picker, OR membership in the Kaiyo/TATA org.
  const tataHideActive = tataActive || tataOrgActive;
  // Parent Kinematic tenant — trims CRM surfaces it doesn't use. Same
  // bound-client-OR-picker logic as Tata above.
  const KINEMATIC_CLIENT_ID = '7ecd47d7-9268-4ea2-a8ce-384978c13667';
  const kinematicActive = userClientId === KINEMATIC_CLIENT_ID || pickerClientId === KINEMATIC_CLIENT_ID;
  // BMW — hides the Pipeline (Kanban) CRM surface. Same bound-client-OR-picker
  // logic as the other tenant hide lists above.
  const bmwActive = userClientId === BMW_CLIENT_ID || pickerClientId === BMW_CLIENT_ID;
  // PM Corporation — a lean van-sales distribution + field-force demo tenant.
  // Hides Lead Management, Business, People & Support and the Distribution →
  // Integrations item. Driven by PMC's client OR org id (same bound-client-OR-
  // picker-OR-org membership logic used for Tata above).
  const PMC_CLIENT_ID = 'c0000000-0000-4000-a000-000000000002';
  const PMC_ORG_ID = 'c0000000-0000-4000-a000-000000000001';
  const pmcHideActive =
    userClientId === PMC_CLIENT_ID || pickerClientId === PMC_CLIENT_ID ||
    userOrgId === PMC_ORG_ID || (actingAs as any)?.org_id === PMC_ORG_ID;
  // MoiSoi — a retail-execution (planogram) demo tenant. Hides the Business
  // and People & Support sections wholesale (it doesn't use them). Driven by
  // MoiSoi's client OR org id (same bound-client-OR-picker-OR-org membership
  // logic used for PMC/Tata above), so the MoiSoi client-admin is covered too.
  const MOISOI_CLIENT_ID = 'd0000000-0000-4000-a000-000000000002';
  const MOISOI_ORG_ID = 'd0000000-0000-4000-a000-000000000001';
  const moisoiHideActive =
    userClientId === MOISOI_CLIENT_ID || pickerClientId === MOISOI_CLIENT_ID ||
    userOrgId === MOISOI_ORG_ID || (actingAs as any)?.org_id === MOISOI_ORG_ID;
  // ByteBack — a FIELD-FORCE-ONLY client (onboarded without the crm /
  // distribution packages). Its client-admins are client-bound `sub_admin`s,
  // which useAuth still flags as `isPlatformAdmin`, so the entitlement gate in
  // sectionVisible is bypassed and the CRM (Lead Management) + Distribution
  // sections leak into their nav. Hide those two sections outright for ByteBack
  // (by client OR org membership), same tenant-scoped pattern as PMC/MoiSoi.
  const BYTEBACK_CLIENT_ID = '9c8d7e6f-5a4b-4c3d-8e1f-0a1b2c3d4e5f';
  const BYTEBACK_ORG_ID = '7e3b1c9a-2f44-4a6e-9b1d-0a2b3c4d5e6f';
  const byteBackHideActive =
    userClientId === BYTEBACK_CLIENT_ID || pickerClientId === BYTEBACK_CLIENT_ID ||
    userOrgId === BYTEBACK_ORG_ID || (actingAs as any)?.org_id === BYTEBACK_ORG_ID;

  // Finance is the master admin's today; a client sees it only when the `finance`
  // module was explicitly granted (checked directly — hasModule() treats an empty
  // entitlement list as "allow all", which must never unlock billing data).
  const financeAllowed = isMasterAdmin(user) || (!isPlatformAdmin && enabledModules.includes('finance'));
  // HRMS is the master admin's, and a client's where it was granted in Client Management. canUseHrms() decides
  // whether the section shows at all (the module's own layout enforces it too, for deep links); each ITEM is
  // then gated on its own module below, so a client sees exactly the areas they hold. `user` is set after
  // mount, so this cannot differ between the server render and the first client paint.
  const hrmsAllowed = canUseHrms(user);
  // The demo account. It is a platform admin (super_admin, no client_id), which the item filter below otherwise
  // refuses HRMS to — rightly, since a platform admin has no HR of their own. The demo is the exception worth
  // making: it is granted every HRMS area (DEMO_HRMS_MODULES) and the module runs there on browser-local sample
  // data, because the demo mock layer answers no HRMS endpoint. So showing it exposes nobody's personal data —
  // there is no server behind it to expose. The HRMS layout pins the demo to that sample source.
  const hrmsDemo = api.isDemoAccount();

  const filterNav = (items: any[]) => {
    const visibleAfterRole = items
      .filter((i) => !i.financeOnly || financeAllowed)
      // WHERE HRMS APPEARS, if you are ever hunting for it: the sidebar's default layout is `workspace`, which
      // shows ONE section at a time with a switcher for the rest (Sidebar.tsx — `showAllSections =
      // navLayout !== 'workspace'`). So HRMS is not on /dashboard; it is the open workspace on an HRMS route,
      // or picked from the switcher. Looking for HRMS links on /dashboard proves nothing, not even for the
      // master admin. e2e/hrms-client-grant.spec.ts pins the real behaviour.
      //
      // Not shown while the master admin is viewing AS a client or user: that view should look like theirs.
      // For everyone else the item's own module decides, read STRICTLY — hasModule() treats an empty
      // entitlement list as "allow everything", and that must never unlock personal data (PAN, bank
      // accounts, dates of birth). Finance is gated the same way, for the same reason.
      .filter((i) => !i.hrmsOnly || (
        (actingAs || impersonate) ? false
          : isMasterAdmin(user) ? true
            : hrmsDemo ? true
              : (hrmsAllowed && !isPlatformAdmin && !!i.module && enabledModules.includes(i.module))
      ))
      .filter((i) => !i.superAdminOnly || isSuperAdmin)
      // A platform-operator surface (Website Chats): not shown while a super admin is viewing AS a client / user.
      .filter((i) => !i.hideWhenViewingAsClient || !(actingAs || impersonate));
    // Hide demo-only nav items (e.g. the Nurturing module preview) for
    // every account except demo@kinematic.com. Real customers shouldn't
    // see a half-built feature surfaced as if it's ready.
    const visibleAfterDemo = visibleAfterRole.filter(
      (i) => !i.demoOnly || user?.email === 'demo@kinematic.com'
    );
    // Tenant-specific hide list. Each item can opt-in via `hiddenForTata`.
    // Driven by client OR org membership so the whole Kaiyo/TATA org is covered.
    const visibleAfterTata = visibleAfterDemo.filter((i) => !(i.hiddenForTata && tataHideActive));
    // Parent Kinematic tenant hide list (opt-in via `hiddenForKinematic`).
    const visibleAfterKinematic = visibleAfterTata.filter((i) => !(i.hiddenForKinematic && kinematicActive));
    // BMW hide list (opt-in via `hiddenForBmw`, e.g. Pipeline / Kanban).
    const visibleAfterBmw = visibleAfterKinematic.filter((i) => !(i.hiddenForBmw && bmwActive));
    // PM Corporation hide list (opt-in via `hiddenForPMC`, e.g. Integrations).
    const visibleAfterPmc = visibleAfterBmw.filter((i) => !(i.hiddenForPMC && pmcHideActive));
    // While acting-as a client (super-admin "Login as"), restrict the nav to
    // the modules granted to that client in Client Management — even though the
    // impersonated account itself may be a full admin in its own project.
    const actingModules = actingAs?.modules;
    const scoped = Array.isArray(actingModules) && actingModules.length
      ? visibleAfterPmc.filter(i => !i.module || actingModules.includes(i.module))
      : visibleAfterPmc;
    // Scoped viewers are gated to their granted modules (fall through to
    // hasModule); only a true platform admin gets the unfiltered nav.
    if (isPlatformAdmin && !isViewer) return scoped;
    return scoped.filter(i => hasModule(i.module));
  };

  const isCrmOnlyClient =
    !isPlatformAdmin &&
    enabledPackages.includes('crm') &&
    !enabledPackages.includes('field_force') &&
    !enabledPackages.includes('distribution');

  const sectionVisible = (pkg: string | undefined, items: any[]) => {
    if (items.length === 0) return false;
    if (!pkg) return true;
    // Finance items were already gated per user in filterNav (master admin / explicit grant).
    if (pkg === 'finance') return true;
    // HRMS items were already gated in filterNav (demo account only).
    if (pkg === 'hrms') return true;
    // ByteBack (field-force-only): never surface the CRM (Lead Management) or
    // Distribution sections, even for its client-admins (flagged isPlatformAdmin).
    if (byteBackHideActive && (pkg === 'crm' || pkg === 'distribution')) return false;
    // Planogram section — a promoted group whose items are ALL
    // `module:'planograms'`. Its visibility is driven purely by that module,
    // NOT by a package SKU (there is no 'planograms' entry in
    // `enabled_packages`). `filterNav` has already dropped every item the
    // user/tenant can't access, so a non-empty item list here means the
    // planograms module is enabled (or the viewer is a platform admin, who
    // should always see it) — mirroring exactly where the old single
    // Field-Force "Planograms" item used to appear. Returned early so the
    // section is NEVER wholesale-hidden for MoiSoi (the planogram demo
    // tenant), whose only wholesale hides are Business + People & Support.
    if (pkg === 'planograms') return true;
    // PM Corporation: lean distribution + field-force nav — drop Lead
    // Management, Business and People & Support sections wholesale.
    if (pmcHideActive && ['crm', 'business', 'people'].includes(pkg)) return false;
    // MoiSoi: retail-execution demo tenant — drop the Business and People &
    // Support sections wholesale. Placed before the platform-admin bypass
    // below so the MoiSoi client-admin loses them too, not just its reps.
    if (moisoiHideActive && ['business', 'people'].includes(pkg)) return false;
    // Supply Chain & Distribution is a paid SKU — its whole section is
    // deny-by-default. Show it ONLY when 'distribution' is an explicitly
    // enabled package. Placed BEFORE the platform-admin and empty-packages
    // bypasses below so a tenant/client-admin (isPlatformAdmin, but with a
    // client_id-less org-admin role) doesn't get SCM leaking in by default.
    // The true platform operator (super_admin) is exempt so support/config
    // still sees every section; while a super-admin is "Login as" a client,
    // filterNav has already scoped the items to that client's modules.
    if (pkg === 'distribution' && !isSuperAdmin && !enabledPackages.includes('distribution')) return false;
    // A scoped viewer shows a section only if it contains at least one module
    // its role grants — so the SRS+BMW Lead Viewer sees just the CRM section.
    if (isViewer) return items.some((i: any) => hasModule(i.module));
    if (isPlatformAdmin) return true;
    // CRM-only clients hide every non-CRM section. A universal item may opt
    // back in via `crmVisible`, but NOTHING is flagged `crmVisible` today (Leave
    // used to be, and was removed so People & Support disappears entirely for
    // these tenants), so this currently resolves to `false` for every non-CRM
    // package — i.e. a CRM-only client sees only the CRM section. The hook is
    // kept so a future must-show universal can be re-surfaced without new logic.
    if (isCrmOnlyClient && pkg !== 'crm') return items.some((i: any) => i.crmVisible);
    if (['business', 'system', 'people', 'audit'].includes(pkg)) return true;
    if (enabledPackages.length === 0) return true;
    return enabledPackages.includes(pkg);
  };

  // WhatsApp keeps its brand glyph as a raw path (NavIcon draws unknown names as paths).
  const ICON_WHATSAPP = 'M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z';

  // KEEP-IN-SYNC: every `module` ID below MUST exist in `ALL_MODULES`
  // (src/lib/modules.ts). The module access checklist (settings/page.tsx,
  // settings/roles/page.tsx, clients/page.tsx) renders permissions from
  // ALL_MODULES — a menu item whose module ID is missing from that list
  // cannot be granted to anyone and will silently disappear from the nav
  // for non-super-admin roles.
  const rawNavGroups = [
    { label: 'Field Force', package: 'field_force', items: [
      { href: '/dashboard',                              label: 'Dashboard',           icon: 'home', module: 'dashboard' },
      { href: '/dashboard/attendance-overview',          label: 'Attendance',          icon: 'calendarCheck', module: 'attendance' },
      // Per-day route, customer visits, halts, distance and mode of transport. Same `attendance` module as the
      // Attendance page (it is built from attendance records), so it is granted and revoked together with it.
      { href: '/dashboard/travel-report',                label: 'Daily Travel Report', icon: 'route', module: 'attendance' },
      { href: '/dashboard/analytics',                    label: 'Analytics',           icon: 'analytics', module: 'analytics' },
      { href: '/dashboard/live-tracking',                label: 'Live Trailing',       icon: 'mapPinned', module: 'live_tracking' },
      { href: '/dashboard/other-management/activities',  label: 'Activity Management', icon: 'activity', module: 'activities' },
      { href: '/dashboard/form-builder',                 label: 'Form Builder',        icon: 'clipboard', module: 'form_builder' },
      { href: '/dashboard/route-plan',                   label: 'Route Plan',          icon: 'route', module: 'orders' },
      { href: '/dashboard/route-priorities',             label: 'Outlet Priorities',   icon: 'listChecks', module: 'route_optimization' },
      { href: '/dashboard/route-automation',             label: 'Automated Route Plans', icon: 'route', module: 'route_optimization' },
      { href: '/dashboard/route-deviations',             label: 'Route Deviations',    icon: 'mapPinned', module: 'route_deviation' },
      { href: '/dashboard/beat-productivity',            label: 'Beat Productivity',   icon: 'trending', module: 'beat_productivity' },
      { href: '/dashboard/work-activities',              label: 'Work Activities',     icon: 'listChecks', module: 'work_activities' },
      { href: '/dashboard/sos',                          label: 'SOS Alerts',          icon: 'alert', module: 'emergency_sos' },
      // Field executives' own filled forms: view / edit / export their own
      // submissions and see the form number. No `module` gate — available to
      // every authenticated user (the backend scopes each read by user_id), so
      // it is never behind a Spark / entitlement SKU.
      { href: '/dashboard/forms/my-submissions',         label: 'My Submissions',      icon: 'clipboardCheck' },
      // FFM Reports hub — parity with the Lead Management Reports entry
      // a few groups down. Surfaces attendance, visit coverage, hours &
      // idle time, route adherence, and the rep leaderboard in one place
      // so admins don't have to hop between sidebar surfaces to build a
      // monthly review pack.
      { href: '/dashboard/ffm-reports',                  label: 'Reports',             icon: 'fileText', module: 'ffm_reports' },
    ]},
    // Planogram — retail-execution module, promoted from a single Field-Force
    // item to its own section. Every item is `module:'planograms'` so the
    // whole group is gated exactly like the old single item (visible wherever
    // the planograms module is enabled, including MoiSoi). The `planograms`
    // package is NOT an entitlement SKU — sectionVisible() special-cases it to
    // show whenever the module-gated items survive filterNav (see above).
    { label: 'Planogram', package: 'planograms', items: [
      { href: '/dashboard/planograms',             label: 'Overview',     icon: 'dashboard', module: 'planograms' },
      { href: '/dashboard/planograms/captures',    label: 'Captures',     icon: 'camera', module: 'planograms' },
      { href: '/dashboard/planograms/review',      label: 'Review queue', icon: 'clipboardCheck', module: 'planograms' },
      { href: '/dashboard/planograms/library',     label: 'Planograms',   icon: 'layers', module: 'planograms' },
      { href: '/dashboard/planograms/competitors', label: 'Competitors',  icon: 'target', module: 'planograms' },
      { href: '/dashboard/planograms/insights',    label: 'Insights',     icon: 'lineChart', module: 'planograms' },
      { href: '/dashboard/planograms/billing',     label: 'API Billing',  icon: 'banknote', module: 'planograms' },
    ]},
    { label: 'Lead Management', package: 'crm', items: [
      // Daily mission control — target + near-to-close + next actions
      // + productivity tips. Mounted above Dashboard so reps land on
      // their action list, not the analytics widgets.
      // Hidden for Tata Tiscon (a1f67468-…) while the surface is
      // being tuned for their consumer-only workflow; reachable on
      // every other tenant. Toggle the `tataHideKeys` filter below.
      { href: '/dashboard/crm/home',             label: 'Home',           icon: 'home', module: 'crm_dashboard', hiddenForTata: true },
      { href: '/dashboard/crm/dashboard',        label: 'Dashboard',      icon: 'dashboard', module: 'crm_dashboard' },
      { href: '/dashboard/crm/leads',            label: 'Leads',          icon: 'users', module: 'crm_leads' },
      { href: '/dashboard/crm/leads/analytics',  label: 'Lead Analytics', icon: 'lineChart', module: 'crm_leads' },
      // Conversation Analysis — positioned directly under the lead entries:
      // managers review consented sales / service calls (transcript +
      // diarization + AI insights). Gated by crm_conversation_intel; hidden
      // for the Kaiyo/TATA org.
      { href: '/dashboard/crm/conversations',    label: 'Call Insights', icon: 'mic', module: 'crm_conversation_intel', hiddenForTata: true },
      { href: '/dashboard/crm/market-intelligence', label: 'Market Intelligence', icon: 'trending', module: 'crm_lead_analytics' },
      { href: '/dashboard/crm/contacts',         label: 'Contacts',       icon: 'contact', module: 'crm_contacts', hiddenForTata: true },
      // Address book for dealers / influencers / referrers — per-client,
      // CRM-Admin gated (the entitlement key matches the module the
      // backend's requireModuleAccess gate honours).
      { href: '/dashboard/crm/people-directory', label: 'People Directory', icon: 'book', module: 'crm_people_directory', hiddenForKinematic: true },
      { href: '/dashboard/crm/accounts',         label: 'Accounts',       icon: 'building', module: 'crm_accounts', hiddenForTata: true },
      { href: '/dashboard/crm/deals',            label: 'Deals',          icon: 'rupee', module: 'crm_deals' },
      { href: '/dashboard/crm/pipeline',         label: 'Pipeline',       icon: 'kanban', module: 'crm_pipeline', hiddenForBmw: true },
      { href: '/dashboard/crm/incentives',       label: 'Daily Incentive', icon: 'rupee', module: 'crm_incentives' },
      { href: '/dashboard/crm/products',         label: 'Products',       icon: 'package', module: 'crm_products', hiddenForKinematic: true },
      { href: '/dashboard/crm/activities',       label: 'Activities',     icon: 'clipboardCheck', module: 'crm_activities' },
      // Core CRM surface for EVERY tenant (no Spark gate): each signed-in user's
      // own assigned tasks, grouped by urgency, showing who assigned each. Gated
      // on the base crm_dashboard module so any CRM user reaches it.
      { href: '/dashboard/crm/my-tasks',         label: 'My Tasks',       icon: 'listChecks', module: 'crm_dashboard' },
      // Incoming / outgoing / missed call log + answer-time report (IVR tenants; the `ivr_call` module).
      { href: '/dashboard/crm/calls',            label: 'Calls',          icon: 'phone', module: 'ivr_call' },
      { href: '/dashboard/crm/whatsapp',         label: 'WhatsApp',       icon: ICON_WHATSAPP, module: 'crm_whatsapp' },
      { href: '/dashboard/crm/campaigns',        label: 'Campaigns',      icon: 'megaphone', module: 'crm_whatsapp' },
      { href: '/dashboard/crm/email-campaigns',  label: 'Email Campaigns', icon: 'send', module: 'crm_email', hiddenForTata: true },
      // KINI website-chatbot conversations from kinematicapp.com + the leads
      // they capture. This is the Kinematic platform's own website funnel, so
      // it's restricted to the Kinematic super admin — no client tenant (BMW,
      // Tata, …) or client-admin should see it. `superAdminOnly` already
      // subsumes the old `hiddenForTata` gate (no super admin is on Tata).
      // Also explicitly hidden for BMW (no chat UI) — belt-and-suspenders on top
      // of superAdminOnly, matching how Pipeline is hidden for BMW.
      { href: '/dashboard/crm/website-chats',    label: 'Website Chats',  icon: 'chatText', module: 'crm_dashboard', superAdminOnly: true, hideWhenViewingAsClient: true, hiddenForBmw: true },
      // Email alerts + verified senders — the marketing-side email surface.
      // Templates live at the existing /crm/email-templates page; alerts
      // composes them with a verified From + scheduler.
      { href: '/dashboard/crm/email-alerts',     label: 'Email Alerts',   icon: 'mailPlus', module: 'crm_email', hiddenForTata: true },
      { href: '/dashboard/crm/email-templates',  label: 'Email Templates', icon: 'fileText', module: 'crm_email', hiddenForTata: true },
      { href: '/dashboard/crm/email-senders',    label: 'Email Senders',  icon: 'mailCheck', module: 'crm_email', hiddenForTata: true },
      { href: '/dashboard/crm/reports',          label: 'Reports',        icon: 'fileSheet', module: 'crm_reports' },
      { href: '/dashboard/crm/settings',         label: 'Settings',       icon: 'settings', module: 'crm_settings' },
      { href: '/dashboard/crm/help',             label: 'Help',           icon: 'help', module: 'crm_dashboard' },
    ]},
    { label: 'Finance', package: 'finance', items: [
      { href: '/dashboard/finance',                  label: 'Overview',          icon: 'rupee',    module: 'finance', financeOnly: true },
      { href: '/dashboard/finance/customers',        label: 'Customers',         icon: 'users',    module: 'finance', financeOnly: true },
      { href: '/dashboard/finance/items',            label: 'Items',             icon: 'tag',      module: 'finance', financeOnly: true },
      { href: '/dashboard/finance/quotes',           label: 'Quotes',            icon: 'fileText', module: 'finance', financeOnly: true },
      { href: '/dashboard/finance/invoices',         label: 'Invoices',          icon: 'receipt',  module: 'finance', financeOnly: true },
      { href: '/dashboard/finance/payments',         label: 'Payments Received', icon: 'wallet',   module: 'finance', financeOnly: true },
      { href: '/dashboard/finance/expenses',         label: 'Expenses & GST',    icon: 'banknote',  module: 'finance', financeOnly: true },
      { href: '/dashboard/finance/reports',          label: 'Reports',           icon: 'trending', module: 'finance', financeOnly: true },
      { href: '/dashboard/finance/settings',         label: 'Finance Settings',  icon: 'settings', module: 'finance', financeOnly: true },
    ]},
    { label: 'Distribution', package: 'distribution', items: [
      { href: '/dashboard/distribution/control-tower',    label: 'Control Tower', icon: 'gauge', module: 'distribution' },
      { href: '/dashboard/distribution/ai',               label: 'AI Copilot',    icon: 'sparkles', module: 'distribution' },
      { href: '/dashboard/distribution/setup',            label: 'Network Setup', icon: 'network', module: 'distribution' },
      { href: '/dashboard/distribution',                  label: 'Overview',     icon: 'dashboard', module: 'distribution' },
      { href: '/dashboard/distribution/brands',           label: 'Brands',       icon: 'tag', module: 'distribution_brands' },
      { href: '/dashboard/distribution/distributors',     label: 'Distributors', icon: 'truck', module: 'distribution_distributors' },
      { href: '/dashboard/distribution/receivables',       label: 'Receivables',  icon: 'wallet', module: 'distribution_distributors' },
      // Products (the SKU master) for clients with Distribution pricing; the API accepts either
      // the 'skus' or the 'distribution_pricing' module, so Solar Seeds sees its 884 products here.
      { href: '/dashboard/other-management/skus',         label: 'Products',     icon: 'boxes', module: 'distribution_pricing' },
      { href: '/dashboard/distribution/price-lists',      label: 'Price Lists',  icon: 'receipt', module: 'distribution_pricing' },
      { href: '/dashboard/distribution/schemes',          label: 'Schemes',      icon: 'badgePercent', module: 'distribution_schemes' },
      { href: '/dashboard/distribution/promotions',       label: 'Promotions',   icon: 'gift', module: 'distribution_promotions' },
      { href: '/dashboard/distribution/orders',           label: 'Orders',       icon: 'cart', module: 'distribution_orders' },
      { href: '/dashboard/distribution/invoices',         label: 'Invoices',     icon: 'fileText', module: 'distribution_invoicing' },
      { href: '/dashboard/distribution/dispatches',       label: 'Dispatches',   icon: 'send', module: 'distribution_invoicing' },
      { href: '/dashboard/distribution/payments',         label: 'Payments',     icon: 'creditCard', module: 'distribution_payments' },
      { href: '/dashboard/distribution/returns',          label: 'Returns',      icon: 'undo', module: 'distribution_returns' },
      { href: '/dashboard/distribution/ledger',           label: 'Ledger',       icon: 'book', module: 'distribution_ledger' },
      { href: '/dashboard/distribution/incentives',       label: 'Incentives',   icon: 'award', module: 'distribution_incentives' },
      { href: '/dashboard/distribution/van-loads',        label: 'Van Sales',    icon: 'truck', module: 'distribution_van' },
      { href: '/dashboard/distribution/claims',           label: 'Claims',       icon: 'claims', module: 'distribution_claims' },
      { href: '/dashboard/distribution/reconciliation',   label: 'Reconciliation', icon: 'swap', module: 'distribution_reconciliation' },
      // Reports hub — sales, collections, receivables, stock and target reports for the Distribution module.
      // Gated on the `reports` module (field reps omit it; admins/supervisors and super-admins have it).
      { href: '/dashboard/distribution/reports',          label: 'Reports',      icon: 'fileText', module: 'reports' },
      { href: '/dashboard/distribution/collection-targets', label: 'Collection Targets', icon: 'target', module: 'reports' },
      { href: '/dashboard/distribution/secondary-sales',  label: 'Consumer',     icon: 'store', module: 'distribution_consumer' },
      // Last-mile dashboards (Phase 1): retailer → consumer visibility.
      { href: '/dashboard/distribution/last-mile',                  label: 'Last Mile',          icon: 'route', module: 'distribution_consumer' },
      { href: '/dashboard/distribution/last-mile/consumers',        label: 'Consumer Registry',  icon: 'users', module: 'distribution_consumer' },
      { href: '/dashboard/distribution/last-mile/tertiary-sales',   label: 'Retailer Sales',     icon: 'check', module: 'distribution_consumer' },
      { href: '/dashboard/distribution/capture',                    label: 'Consumer Capture',   icon: 'camera', module: 'distribution_consumer' },
      { href: '/dashboard/distribution/integrations',     label: 'Integrations', icon: 'link', module: 'distribution', hiddenForPMC: true },
    ]},
    // Supply Chain — the stock/inventory surface, unified in one section.
    // package:'business' keeps it universal (always-visible, and hidden
    // wholesale for the same MoiSoi/PMC/CRM-only tenants as the old Business
    // section — no access change). The universal masters (Warehouse/SKU/Asset)
    // always show; the distribution_* items self-gate deny-by-default via
    // filterNav, so they appear only for clients granted those SCM modules.
    { label: 'Supply Chain', package: 'business', items: [
      { href: '/dashboard/warehouse',                label: 'Warehouse',      icon: 'warehouse', module: 'inventory' },
      { href: '/dashboard/other-management/skus',    label: 'SKU Management', icon: 'boxes', module: 'skus' },
      { href: '/dashboard/other-management/assets',  label: 'Assets',         icon: 'package', module: 'assets' },
      { href: '/dashboard/distribution/stock',       label: 'Distributor Stock', icon: 'packageCheck', module: 'distribution_stock' },
      { href: '/dashboard/distribution/closing-stock', label: 'Closing Stock', icon: 'packageCheck', module: 'distribution_stock' },
      { href: '/dashboard/distribution/batches',     label: 'Batch & Expiry', icon: 'timer', module: 'distribution_batches' },
      { href: '/dashboard/distribution/damage',      label: 'Damaged / Expiry', icon: 'packageX', module: 'distribution_damage' },
      // Same Reports hub (it covers the stock & inventory reports too), surfaced in Supply Chain for discoverability.
      { href: '/dashboard/distribution/reports',     label: 'Stock Reports', icon: 'fileText', module: 'reports' },
    ]},
    { label: 'Business', package: 'business', items: [
      { href: '/dashboard/clients',                  label: 'Clients',   icon: 'briefcase', module: 'clients' },
    ]},
    { label: 'People & Support', package: 'people', items: [
      { href: '/dashboard/manpower-directory', label: 'Users',         icon: 'users', module: 'users' },
      { href: '/dashboard/hr',                 label: 'HR & Recruitment', icon: 'userPlus', module: 'hr' },
      // Leave Management + Attendance Regularization. The top-level entry is
      // universal (every rep applies for leave / sees their balances). The
      // Approvals + Settings surfaces inside the module self-gate to manager /
      // admin via useLeaveRoles, so they never render for a plain field rep.
      // `leave` is a universal module so it can't be revoked via entitlement.
      // The entire People & Support section is now hidden for CRM-only clients
      // (BMW, SRS, and every new lean-CRM tenant), so Leave carries NO
      // `crmVisible` — it must not survive into a CRM-only tenant's nav. Full
      // field-force tenants still see it; `hiddenForTata` removes it for the
      // Kaiyo/TATA org among those.
      { href: '/dashboard/leave',              label: 'Leave',         icon: 'calendar', module: 'leave', hiddenForTata: true },
      // Field Expense / Travel Claims. Non-universal (entitlement-gated), so it
      // only appears for clients granted `field_expenses` — hidden for Tata and
      // any tenant without the grant automatically (no hiddenForTata needed).
      { href: '/dashboard/expenses',           label: 'Expenses',      icon: 'banknote', module: 'field_expenses' },
      { href: '/dashboard/grievances',         label: 'Grievances',    icon: 'alert', module: 'grievances' },
      { href: '/dashboard/visit-logs',         label: 'Visit Logs',    icon: 'mapPin', module: 'visit_logs' },
      { href: '/dashboard/broadcast',          label: 'Broadcast',     icon: 'radio', module: 'broadcast' },
      { href: '/dashboard/notifications',      label: 'Notifications', icon: 'bell', module: 'notifications' },
    ]},
    // HRMS (preview): core HR, payroll, statutory compliance and employee lifecycle. Demo account only (sample data).
    { label: 'HRMS (Preview)', package: 'hrms', items: [
      { href: '/dashboard/hrms',                label: 'Overview',        icon: 'dashboard',  hrmsOnly: true, module: 'hrms_core' },
      { href: '/dashboard/hrms/employees',      label: 'Employees',       icon: 'users',      hrmsOnly: true, module: 'hrms_core' },
      { href: '/dashboard/hrms/organization',   label: 'Organization',    icon: 'building',   hrmsOnly: true, module: 'hrms_core' },
      { href: '/dashboard/hrms/time',           label: 'Time & Leave',    icon: 'clock',      hrmsOnly: true, module: 'hrms_time' },
      { href: '/dashboard/hrms/payroll',        label: 'Payroll',         icon: 'banknote',   hrmsOnly: true, module: 'hrms_payroll' },
      { href: '/dashboard/hrms/statutory',      label: 'Statutory',       icon: 'landmark',   hrmsOnly: true, module: 'hrms_payroll' },
      { href: '/dashboard/hrms/lifecycle',      label: 'Lifecycle',       icon: 'userCheck',  hrmsOnly: true, module: 'hrms_lifecycle' },
      { href: '/dashboard/hrms/my',             label: 'My HR',           icon: 'contact',    hrmsOnly: true, module: 'hrms_core' },
      { href: '/dashboard/hrms/reports',        label: 'HR Reports',      icon: 'trending',   hrmsOnly: true, module: 'hrms_core' },
      { href: '/dashboard/hrms/privacy',        label: 'Privacy & Access', icon: 'shield',    hrmsOnly: true, module: 'hrms_privacy' },
    ]},
    { label: 'HRMS · Field force', package: 'hrms', items: [
      { href: '/dashboard/hrms/field', label: 'Visit attendance', icon: 'mapPinned', hrmsOnly: true, module: 'hrms_bridge' },
      { href: '/dashboard/hrms/integrity', label: 'Integrity checks', icon: 'alert', hrmsOnly: true, module: 'hrms_bridge' },
      { href: '/dashboard/hrms/pay-checks', label: 'Pay-run checks', icon: 'listChecks', hrmsOnly: true, module: 'hrms_paychecks' },
      { href: '/dashboard/hrms/incentives', label: 'Incentives', icon: 'gift', hrmsOnly: true, module: 'hrms_fieldpay' },
      { href: '/dashboard/hrms/travel', label: 'Travel & GPS', icon: 'route', hrmsOnly: true, module: 'hrms_bridge' },
      { href: '/dashboard/hrms/territory', label: 'Territory & beats', icon: 'map', hrmsOnly: true, module: 'hrms_bridge' },
      { href: '/dashboard/hrms/team-health', label: 'Team health', icon: 'activity', hrmsOnly: true, module: 'hrms_bridge' },
    ]},
    { label: 'HRMS · Control & compliance', package: 'hrms', items: [
      { href: '/dashboard/hrms/simulator', label: 'What-if simulator', icon: 'gauge', hrmsOnly: true, module: 'hrms_simulate' },
      { href: '/dashboard/hrms/rule-radar', label: 'Rule radar', icon: 'radio', hrmsOnly: true, module: 'hrms_radar' },
      { href: '/dashboard/hrms/autopilot', label: 'Compliance autopilot', icon: 'clipboardCheck', hrmsOnly: true, module: 'hrms_radar' },
      { href: '/dashboard/hrms/contract-labour', label: 'Contract labour', icon: 'briefcase', hrmsOnly: true, module: 'hrms_contract' },
      { href: '/dashboard/hrms/wage-access', label: 'Wage access', icon: 'wallet', hrmsOnly: true, module: 'hrms_wage' },
      { href: '/dashboard/hrms/kiosk', label: 'Site kiosk', icon: 'camera', hrmsOnly: true, module: 'hrms_kiosk' },
      { href: '/dashboard/hrms/verified-onboarding', label: 'Verified onboarding', icon: 'userPlus', hrmsOnly: true, module: 'hrms_verify' },
      { href: '/dashboard/hrms/monitoring', label: 'Monitoring ledger', icon: 'audit', hrmsOnly: true, module: 'hrms_monitoring' },
    ]},
    { label: 'HRMS · Assistant & policy', package: 'hrms', items: [
      { href: '/dashboard/hrms/assistant', label: 'HR assistant', icon: 'sparkles', hrmsOnly: true, module: 'hrms_core' },
      { href: '/dashboard/hrms/policies', label: 'Policies & POSH', icon: 'fileText', hrmsOnly: true, module: 'hrms_core' },
      { href: '/dashboard/hrms/org-chart', label: 'Org chart', icon: 'network', hrmsOnly: true, module: 'hrms_core' },
    ]},
    { label: 'HRMS · Talent', package: 'hrms', items: [
      { href: '/dashboard/hrms/recruitment', label: 'Recruitment', icon: 'userCheck', hrmsOnly: true, module: 'hrms_recruitment' },
      { href: '/dashboard/hrms/performance', label: 'Performance', icon: 'target', hrmsOnly: true, module: 'hrms_performance' },
      { href: '/dashboard/hrms/learning', label: 'Learning', icon: 'book', hrmsOnly: true, module: 'hrms_learning' },
      { href: '/dashboard/hrms/talent', label: 'Talent & succession', icon: 'layers', hrmsOnly: true, module: 'hrms_talent' },
      { href: '/dashboard/hrms/workforce-planning', label: 'Workforce planning', icon: 'lineChart', hrmsOnly: true, module: 'hrms_planning' },
    ]},
    { label: 'HRMS · Workplace', package: 'hrms', items: [
      { href: '/dashboard/hrms/engagement', label: 'Engagement', icon: 'chatText', hrmsOnly: true, module: 'hrms_engagement' },
      { href: '/dashboard/hrms/assets', label: 'Assets', icon: 'package', hrmsOnly: true, module: 'hrms_assets' },
      { href: '/dashboard/hrms/benefits', label: 'Benefits', icon: 'creditCard', hrmsOnly: true, module: 'hrms_benefits' },
      { href: '/dashboard/hrms/compensation', label: 'Compensation', icon: 'rupee', hrmsOnly: true, module: 'hrms_compensation' },
      { href: '/dashboard/hrms/work-logs', label: 'Timesheets', icon: 'timer', hrmsOnly: true, module: 'hrms_timesheets' },
    ]},
    { label: 'System Management', package: 'system', items: [
      { href: '/dashboard/other-management/cities',  label: 'Cities',          icon: 'landmark', module: 'cities' },
      { href: '/dashboard/other-management/zones',   label: 'Zones',           icon: 'map', module: 'zones' },
      { href: '/dashboard/other-management/stores',  label: 'Outlets',         icon: 'store', module: 'stores' },
      { href: '/dashboard/security-alerts',          label: 'Security Alerts', icon: 'shield', module: 'security_alerts' },
      { href: '/dashboard/settings',                 label: 'Settings',        icon: 'settings', module: 'settings' },
    ]},
    // Messaging is surfaced as a floating chat box at the bottom-right of
    // every dashboard page (see ChatLauncher) — there is intentionally no
    // sidebar entry. The full-page /dashboard/inbox route still works for
    // direct links from notifications but isn't promoted in the nav.
    { label: 'Audit', package: 'audit', items: [
      { href: '/dashboard/audit-log', label: 'Activity Log', icon: 'audit', module: 'audit_log', superAdminOnly: true },
      { href: '/dashboard/audit-log/messages', label: 'Message Log', icon: 'chat', module: 'audit_log', superAdminOnly: true },
    ]},
    // Help & Support — raise / follow support tickets with the Kinematic team. Deliberately ungated: no `package`
    // (sectionVisible() always shows a package-less section, and the CRM-only / tenant hide lists only act on
    // packaged sections) and no `module` (hasModule('') and the acting-as scope both pass an item without one), so
    // every signed-in dashboard user can reach support. The platform operator gets the same page as the
    // cross-customer "Support inbox" (the API's `is_operator`), so there is no separate operator entry.
    // People — Training Materials for the app's Learning Hub. Package-less +
    // gated on the `learning` module, so the section shows only for clients
    // granted Learning Hub (e.g. Vanrakshak) and auto-hides otherwise.
    { label: 'People', items: [
      { href: '/dashboard/people/training', label: 'Training Materials', icon: 'book', module: 'learning' },
    ]},
    { label: 'Support', items: [
      { href: '/dashboard/support', label: 'Help & Support', icon: 'help' },
      // Support Documents for the app's Learning Hub (gated on `learning`).
      { href: '/dashboard/support/documents', label: 'Documents', icon: 'fileText', module: 'learning' },
    ]},
  ];

  const navGroups = !navReady ? [] : rawNavGroups
    .map(g => {
      let items = filterNav(g.items);
      // A CRM-only client hides non-CRM sections wholesale. Only universal
      // items flagged `crmVisible` would survive — but none are flagged today
      // (Leave's flag was removed so People & Support no longer leaks into
      // CRM-only tenants like BMW / SRS), so this filters every non-CRM section
      // down to an empty list, and sectionVisible then drops it entirely.
      // HRMS is exempt: it is granted per area in Client Management, so a CRM client who was given
      // Recruitment must still see it. Without this a CRM-only tenant would have the grant and never the nav.
      if (isCrmOnlyClient && g.package && g.package !== 'crm' && g.package !== 'hrms') {
        items = items.filter((i: any) => i.crmVisible);
      }
      return { ...g, items };
    })
    .filter(g => sectionVisible(g.package, g.items));

  // Apply the user's saved section/item order on top of the entitlement-
  // filtered nav. Unknown (newly added) sections/items append after the
  // remembered ones, so a saved order never hides anything.
  const orderedNavGroups = applyNavOrder(navGroups, navPrefs);
  // Header breadcrumb: derived from the route + the user's own nav labels.
  const crumbs = deriveCrumbs(pathname, navReady ? orderedNavGroups : rawNavGroups);
  // Pinned nav items (per-user). The Sidebar now owns menu search + the
  // workspace switcher, so it receives the full entitled group set and filters
  // internally; pins are a flat list of hrefs it resolves against that set.
  const pinnedHrefs = navPrefs.pinned ?? [];
  const togglePin = (href: string) => {
    const cur = navPrefs.pinned ?? [];
    const next = cur.includes(href) ? cur.filter((h) => h !== href) : [...cur, href];
    saveNavPrefs({ ...navPrefs, pinned: next });
  };

  // Collapsible nav sections (Field Force, Lead Management, …). Per-section
  // open/closed state persisted to localStorage so it survives reloads.
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  useEffect(() => {
    try { const s = localStorage.getItem('nav.collapsedSections'); if (s) setCollapsedSections(JSON.parse(s)); } catch { /* ignore */ }
  }, []);
  const toggleSection = (label: string) => setCollapsedSections((prev) => {
    const next = { ...prev, [label]: !prev[label] };
    try { localStorage.setItem('nav.collapsedSections', JSON.stringify(next)); } catch { /* ignore */ }
    return next;
  });



  // Master-admin impersonation banner height. Pushes the whole shell (fixed
  // sidebar + main column) down so the fixed bar never overlaps content.
  const impBannerH = impersonate ? 44 : 0;
  const exitImpersonation = () => {
    stopImpersonation(); // drops minted token + acting-as, restores the master's project, clears caches
    window.location.reload();
  };

  return (
    <ClientProvider>
      <CityScopeProvider>
      <IndustryScopeProvider>
      <ConfirmProvider>
      {impersonate && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, height: impBannerH,
          zIndex: 1000, background: 'var(--warn)', color: '#fff',
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 14,
          padding: '0 16px', fontSize: 13, fontWeight: 600,
        }}>
          <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
              Viewing as <strong>{impersonate.name || 'user'}</strong>
              {impersonate.email ? <> ({impersonate.email})</> : null}
            </span>
            {impersonate.read_only !== false && (
              <span style={{
                flexShrink: 0, padding: '2px 8px', borderRadius: 999,
                background: 'rgba(255,255,255,0.22)', fontSize: 11, fontWeight: 800, letterSpacing: 0.4,
              }}>
                READ-ONLY
              </span>
            )}
          </span>
          <button
            onClick={exitImpersonation}
            style={{
              background: '#fff', color: 'var(--warn)', border: 'none', borderRadius: 6, height: 28,
              padding: '0 12px', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit',
            }}
          >
            Exit impersonation
          </button>
        </div>
      )}
      <div style={{ display:'flex', minHeight:'100vh', background:'var(--canvas)', color:'var(--text)', paddingTop: impBannerH }}>
        <StagingBoot />
        <NewDesignBoot />
        <AuroraSky />
        {showDeploy && actingAs?.staging && actingAs.org_id && (
          <StagingDeployModal project={stagingProject} stagingOrgId={actingAs.org_id} name={actingAs.name} onClose={() => setShowDeploy(false)} />
        )}
        {isMobile && drawerOpen && (
          <div onClick={() => setDrawerOpen(false)} style={{
            position:'fixed', inset:0, background: 'var(--scrim)', zIndex:998,
          }}/>
        )}

        <Sidebar
          groups={orderedNavGroups as any}
          hasAnyGroups={orderedNavGroups.length > 0}
          navReady={navReady}
          isMobile={isMobile}
          collapsed={collapsed}
          navLayout={navLayout}
          onNavLayout={(l) => saveNavPrefs({ ...navPrefs, layout: l })}
          visible={sidebarVisible}
          top={impBannerH}
          onToggleCollapsed={toggleCollapsed}
          onCloseDrawer={() => setDrawerOpen(false)}
          navQuery={navQuery}
          onNavQuery={setNavQuery}
          onOpenSearch={() => setSearchOpen(true)}
          onEditNav={() => setEditingNav(true)}
          collapsedSections={collapsedSections}
          onToggleSection={toggleSection}
          isActive={isActive}
          webChatUnread={webChatUnread}
          inboundLeadsCount={inboundLeadsCount}
          pinned={pinnedHrefs}
          onTogglePin={togglePin}
          user={user}
          roleLabel={hierarchyRoleName || getDesignationLabel(user)}
          onLogout={handleLogout}
          isDemo={user?.email === 'demo@kinematic.com'}
        />

        <main style={{ marginLeft:sideW, flex:1, display:'flex', flexDirection:'column', minWidth:0 }}>
          <TopBar
            isMobile={isMobile}
            onOpenDrawer={() => setDrawerOpen(true)}
            crumbs={crumbs}
            token={token}
            onOpenSearch={() => setSearchOpen(true)}
            user={user}
            isPlatformAdmin={isPlatformAdmin}
            showClientFilter={!actingAs?.staging && !hideClientFilter}
            hideChat={bmwActive}
          />
          {/* data-testid: the page itself, without the header chrome — so a spec can assert on what a page
              renders (e.g. that a read-only page offers no write buttons) without matching the top bar's
              own controls, which now include the Classic ⇄ New design toggle on every page. */}
          <div data-testid="page-content" style={{ padding: isMobile ? '16px 14px 32px' : '24px 32px 40px', flex:1, minWidth:0 }}>
            {/* Impersonation sets acting-as under the hood to scope org/client,
                so suppress the "Acting as client" banner while impersonating —
                the fixed top "Viewing as" banner owns that state (and its Exit). */}
            {actingAs && !impersonate && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 14px', marginBottom: 20, background: actingAs.staging ? 'var(--warn-w)' : 'var(--info-w)', color: 'var(--text)', fontSize: 13, borderRadius: 8, border: `1px solid ${actingAs.staging ? 'var(--warn)' : 'var(--info)'}` }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <span aria-hidden style={{ width: 8, height: 8, borderRadius: 999, background: actingAs.staging ? 'var(--warn)' : 'var(--info)', flexShrink: 0 }} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{actingAs.staging
                    ? <>Editing <strong>{actingAs.name || 'Staging'}</strong> — pick changes to deploy to production.</>
                    : <>Acting as client <strong>{actingAs.name || 'Unknown'}</strong> — you are viewing their data.</>}</span>
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                {actingAs.staging && (
                  <button onClick={() => setShowDeploy(true)}
                    style={{ background: 'var(--warn)', border: 'none', color: '#fff', height: 28, padding: '0 12px', borderRadius: 6, fontSize: 12.5, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit' }}>
                    Deploy to production
                  </button>
                )}
                <button onClick={() => {
                  // Restore the saved super-admin session (token/refresh/user/project/client).
                  try {
                    const raw = localStorage.getItem('kinematic_su_session');
                    if (raw) {
                      const su = JSON.parse(raw);
                      const set = (k: string, v: any) => { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); };
                      set('kinematic_token', su.token);
                      set('kinematic_refresh_token', su.refresh);
                      set('kinematic_user', su.user);
                      set('kinematic_supabase_project', su.project);
                      set('kinematic_selected_client', su.client);
                    }
                  } catch { /* ignore */ }
                  localStorage.removeItem('kinematic_su_session');
                  setActingAs(null);
                  window.location.href = '/dashboard/clients';
                }} style={{ background: 'var(--card)', border: '1px solid var(--border-l)', color: 'var(--text)', height: 28, padding: '0 12px', borderRadius: 6, fontSize: 12.5, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit' }}>{actingAs.staging ? 'Exit staging' : 'Exit client view'}</button>
                </div>
              </div>
            )}
            {setupPending !== 'none' && !onOnboarding && (
              <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '10px 14px', marginBottom: 14, borderRadius: 10, border: '1px solid var(--border)', borderLeft: '3px solid var(--red)', background: 'var(--panel)' }}>
                <span style={{ fontSize: 13.5, color: 'var(--text)', flex: 1, minWidth: 200 }}>
                  <b>{setupPending === 'pending' ? 'Your workspace is ready to set up.' : 'Your setup is part-way done.'}</b>{' '}
                  KINI will arrange Kinematic around how you work — about ten minutes.
                </span>
                <button onClick={() => router.push('/dashboard/onboarding')} style={{ background: 'var(--red)', border: '1px solid var(--red)', color: '#fff', height: 30, padding: '0 14px', borderRadius: 7, fontSize: 13, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit' }}>
                  {setupPending === 'pending' ? 'Start setup' : 'Resume setup'}
                </button>
              </div>
            )}
            {children}
          </div>
        </main>
        {supportIntroOpen && <SupportIntroModal onClose={closeSupportIntro} />}
        {tourOpen && !supportIntroOpen && <NewDesignTour onClose={closeTour} />}
        {/* KINI AI assistant — removed entirely for BMW (no KINI surfaces). Also off on the setup wizard:
            KINI is already hosting that page, and the floating button sat on top of its Continue button. */}
        {token && !bmwActive && !onOnboarding && <KinematicAI token={token} />}
        {token && (
          <SmartSearch
            open={searchOpen}
            onClose={() => setSearchOpen(false)}
            navGroups={orderedNavGroups}
            userId={user?.id}
            hideKini={bmwActive}
          />
        )}
        {editingNav && (
          <SidebarEditor
            groups={orderedNavGroups.map((g: any) => ({
              label: g.label,
              items: g.items.map((i: any) => ({ href: i.href, label: i.label, icon: i.icon })),
            }))}
            onSave={(prefs) => saveNavPrefs({ ...prefs, pinned: navPrefs.pinned })}
            onReset={resetNavPrefs}
            onClose={() => setEditingNav(false)}
          />
        )}
      </div>
      </ConfirmProvider>
      </IndustryScopeProvider>
      </CityScopeProvider>
    </ClientProvider>
  );
}
