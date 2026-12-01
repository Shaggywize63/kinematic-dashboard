/**
 * Client-specific feature gates.
 *
 * The dashboard is a single SaaS shipped to many tenants, but a handful
 * of behaviours are bespoke for a particular client. Rather than
 * sprinkle hardcoded UUIDs through every component, gates live here so
 * the comparison + falsy-default logic is in one place.
 *
 *   isTataTiscon(user)        → true for users on TATA Tiscon's tenant.
 *   isConsumerChampion(user)  → true when the user's designation /
 *                               org_role.name is "Consumer Champion".
 *                               TATA's frontline FE designation; gates
 *                               score / boost / analytics surfaces.
 */

export const TATA_TISCON_CLIENT_ID = 'a1f67468-526e-4734-be3a-2cb132cc2804';

/** BMW — the second steel-dealer-style tenant. Shares Tata's bespoke
 * behaviours (tonne/kg deal pricing, product-basket at convert, the SRS
 * lead-report CSV export) but keeps its own navigation. */
export const BMW_CLIENT_ID = '2ee5e03a-3a56-41c9-aaa0-16468920f871';

/** PASA — the third steel-dealer tenant, onboarded to match SRS's behaviour
 * set (tonne/kg deal pricing, product-basket at convert, the deals Volume
 * column + Total Volume tile, the SRS lead report). The backend recognises
 * PASA via the data-driven `steel_dealer_deal_amount` client flag; the
 * dashboard has no flag lookup, so PASA is listed in STEEL_DEALER_CLIENT_IDS
 * below so every steel-dealer web surface turns on for it too. */
export const PASA_CLIENT_ID = '1fcda02a-8af6-4019-bef9-2a9dfacae4a3';

/** The parent Kinematic tenant. Used to trim CRM surfaces Kinematic
 * doesn't use (Pipeline, Products, People Directory, leads-on-map). */
export const KINEMATIC_CLIENT_ID = '7ecd47d7-9268-4ea2-a8ce-384978c13667';

/** Rajkamal Jewellers — a hybrid field-force + CRM tenant running the ad-hoc
 * "Marketing Visit" flow (GPS Start→End tied to a lead). Surfaces the Field
 * Visits + Area-wise Leads reports. Mirrors iOS/Android `isRajkamal`. */
export const RAJKAMAL_CLIENT_ID = '0490f34d-d9a3-4f39-99e2-8f3adba8c583';

/** Vanrakshak (A&S Creations) — wildlife / conservation field-force + CRM
 * tenant. Co-brands the dashboard: the client's own logo renders in the top
 * bar (and on mobile after login) for Vanrakshak users. Gate the co-brand on
 * `isVanrakshakActive` so it never leaks to another tenant. Mirrors
 * iOS/Android `isVanrakshak`. */
export const VANRAKSHAK_CLIENT_ID = '4413a585-cce9-473e-a7b0-793650427ace';

/** Maa Mansha Pharma — a pharma distribution tenant (Field-Force + CRM) running
 * the daily tele-calling desk + customer-intelligence surfaces. The client row
 * is created under the Kinematic tenant via Client Management; fill this id
 * after onboarding (onboard-maa-mansha.ts prints it), or set it via the
 * NEXT_PUBLIC_MAA_MANSHA_CLIENT_ID env so the Desk / Customer Intelligence tabs
 * light up for this client only. Mirrors iOS/Android `isMaaMansha`. */
export const MAA_MANSHA_CLIENT_ID = (process.env.NEXT_PUBLIC_MAA_MANSHA_CLIENT_ID || '40034845-5c91-4619-992e-473e07856059').trim();

/** Aadinath Peripherals & Consumables — a field-force + CRM tenant under the
 * Kinematic org. Runs the sales-target "won deals" achievement basis and the
 * field-visit reports (Field Visits + Area-wise Leads). Env-overridable so the
 * id can be corrected without a redeploy. Mirrors the backend client id. */
export const AADINATH_CLIENT_ID = (process.env.NEXT_PUBLIC_AADINATH_CLIENT_ID || 'c8114586-86f5-446e-8944-287d6bdd273a').trim();

/** The Kinematic tenant's ORG id. The "Kinematic" client above lives under
 * this org, but the tenant's own super-admin (e.g. s@kinematicapp.com) has
 * client_id = null and operates at org level — so a client-only check misses
 * them. isKinematicTenant() below matches by org too, for tenant-wide defaults
 * (like the leads/deals "newest first" resting sort) that should apply to the
 * super-admin's session regardless of the client picker. */
export const KINEMATIC_ORG_ID = '11111111-1111-4111-8111-111111111111';

/** Tenants that run the steel-dealer feature set (weight-based deal
 * pricing, product-basket capture at convert, the deals Volume column +
 * Total Volume summary, the SRS lead report). Tata Tiscon was the original;
 * BMW and then PASA are folded in. Gate every steel-dealer-specific surface
 * on membership in this set rather than a bare `=== TATA_TISCON_CLIENT_ID`
 * so all three tenants stay in sync. */
export const STEEL_DEALER_CLIENT_IDS = [TATA_TISCON_CLIENT_ID, BMW_CLIENT_ID, PASA_CLIENT_ID];

type AnyUser = {
  client_id?: string | null;
  /** Some controller paths normalise the user record to camelCase. The gates
   *  below must honour both spellings or a client-pinned user whose session
   *  carries `clientId` silently fails every client check. */
  clientId?: string | null;
  org_id?: string | null;
  org_role?: { name?: string | null } | null;
  org_role_name?: string | null;
  role?: string | null;
  org_role_data_scope?: 'own' | 'team' | 'all' | null;
} | null | undefined;

/** Platform roles that administer or manage (not a frontline rep). Mirrors the
 *  `isPlatformAdmin` ranks in useAuth plus the manager/supervisor designations. */
const MANAGER_ADMIN_ROLES = [
  'super_admin', 'main_admin', 'admin', 'sub_admin', 'hr', 'program_manager', 'city_manager', 'supervisor',
];

/**
 * Admin / manager visibility used to gate directors'-level report screens. True
 * for a platform admin/manager rank, or for any org-role whose data scope spans
 * a team or the whole org (a manager/director). A frontline rep (field_executive
 * / a `data_scope:'own'` designation like Consumer Champion) is excluded — the
 * same way other admin-only report tiles gate.
 */
export function isManagerOrAdmin(user: AnyUser): boolean {
  const role = (user?.role ?? '').toString().trim().toLowerCase();
  if (MANAGER_ADMIN_ROLES.includes(role)) return true;
  const scope = (user?.org_role_data_scope ?? '').toString().trim().toLowerCase();
  return scope === 'team' || scope === 'all';
}

export function isTataTiscon(user: AnyUser): boolean {
  return STEEL_DEALER_CLIENT_IDS.includes(user?.client_id ?? '');
}

/**
 * Match the user's org_role.name (or the flat `org_role_name` field
 * the API also exposes) against the Consumer Champion designation.
 * Case-insensitive + tolerant of surrounding whitespace so admin-edited
 * role names like " Consumer Champion " still match.
 */
export function isConsumerChampion(user: AnyUser): boolean {
  const name = (user?.org_role?.name ?? user?.org_role_name ?? '').toString().trim().toLowerCase();
  return name.includes('consumer champion');
}

/**
 * A telecaller is a phone agent whose org-role designation is "Telecaller".
 * Match the org_role.name (or the flat `org_role_name` the API also exposes),
 * case-insensitively and tolerant of spacing/underscores/dashes, so edited
 * names like "Tele Caller" / "Senior Telecaller" still resolve. Used to gate
 * the Telecaller Performance report.
 */
export function isTelecaller(user: AnyUser): boolean {
  const name = (user?.org_role?.name ?? user?.org_role_name ?? '').toString().toLowerCase().replace(/[\s_-]+/g, '');
  return name.includes('telecaller');
}

/**
 * A "Walk-in Executive" is a dedicated capture user whose ONLY lead form is the
 * walk-in "Not Purchased" form — the standard lead form is hidden for them, and
 * no other designation sees the walk-in form. Matched on the org-role
 * designation (`org_role.name`, normalised) containing "walkin", so an admin
 * just assigns the "Walk-in Executive" role (with the Leads module) to the user.
 */
export function isWalkInExecutive(user: AnyUser): boolean {
  const name = (user?.org_role?.name ?? user?.org_role_name ?? '').toString().toLowerCase().replace(/[\s_-]+/g, '');
  return name.includes('walkin');
}

/**
 * Read the active tenant id the user is operating against — falls back
 * to the user's bound client_id, then to the super-admin client picker
 * value in localStorage. Returns null when none of these resolve.
 */
export function activeClientId(user: AnyUser): string | null {
  const bound = user?.client_id ?? user?.clientId;
  if (bound) return bound;
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem('kinematic_selected_client');
    if (raw && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) return raw;
  } catch { /* ignore */ }
  return null;
}

export function isTataTiscanActive(user: AnyUser): boolean {
  return STEEL_DEALER_CLIENT_IDS.includes(activeClientId(user) ?? '');
}

/**
 * Tenants that run the Tata "first site visit" flow: creating a lead hops the rep
 * to Log Activity with that lead + Meeting pre-filled, and that screen shows the
 * "Mark first visit done" card. Tata Tiscon and PASA (onboarded to match SRS).
 * BMW is a steel-dealer tenant but opted out of the create-then-composer hop (lead
 * create just lands on the lead), so it is left out here as well. Every other
 * client gets the plain Log Activity form. Keep in step with the redirect in
 * crm/leads/new (`isTata && !isBmw`), which sends reps into that screen.
 */
export const FIRST_VISIT_CLIENT_IDS = STEEL_DEALER_CLIENT_IDS.filter((id) => id !== BMW_CLIENT_ID);

/**
 * True when the active tenant runs the first-visit flow. The tenant is the user's bound client_id, else the
 * saved client picker; `pickedClientId` is the live picker from ClientContext, passed by pages that have it,
 * because it also reflects a super-admin's "Login as client" (which is deliberately not saved to the picker key).
 */
export function isFirstVisitTenant(user: AnyUser, pickedClientId?: string | null): boolean {
  return FIRST_VISIT_CLIENT_IDS.includes(activeClientId(user) ?? pickedClientId ?? '');
}

/**
 * The SRS / Tata field reports (Reports → "SRS Lead Report" + Activity /
 * Test / Day-Wise) are operational exports for three org roles: the Area
 * Sales Officer (sees only their own leads), the CRM Admin (sees the whole
 * tenant, i.e. Hema), and the Consumer Champion Manager (a team-scope
 * designation that sees its own pod of Consumer Champions — the backend
 * bounds the data to the manager's role-tree subtree). The backend enforces
 * the same role gate and 403s anyone else — this helper only decides whether
 * to render the tile / page, so the two must stay in sync with
 * SRS_REPORT_ROLES in the backend's crm.routes.ts.
 */
export const SRS_REPORT_ROLES = ['area sales officer', 'crm admin', 'consumer champion manager'];

// BMW is included as the second steel-dealer tenant: isTataTiscanActive now
// matches BMW's client id too, and BMW's admin carries the "CRM Admin"
// org_role (in SRS_REPORT_ROLES), so this gate lets BMW download the report.
export function canDownloadSrsReport(user: AnyUser): boolean {
  if (!isTataTiscanActive(user)) return false;
  const role = (user?.org_role?.name ?? user?.org_role_name ?? '').toString().trim().toLowerCase();
  return SRS_REPORT_ROLES.includes(role);
}

/** True when the active tenant is BMW. */
export function isBmwActive(user: AnyUser): boolean {
  return activeClientId(user) === BMW_CLIENT_ID;
}

/** True when the active tenant is Vanrakshak — the user is bound to Vanrakshak,
 * or a super-admin has the client picker / "Login as client" pinned to it. Used
 * to co-brand the dashboard with Vanrakshak's logo. */
export function isVanrakshakActive(user: AnyUser): boolean {
  return activeClientId(user) === VANRAKSHAK_CLIENT_ID;
}

/** True when the active tenant is Rajkamal Jewellers. */
export function isRajkamalActive(user: AnyUser): boolean {
  return activeClientId(user) === RAJKAMAL_CLIENT_ID;
}

/** True when the active tenant is Aadinath Peripherals & Consumables. */
export function isAadinathActive(user: AnyUser): boolean {
  return !!AADINATH_CLIENT_ID && activeClientId(user) === AADINATH_CLIENT_ID;
}

/**
 * Gate for the field-visit reports (Field Visits + Area-wise Leads). These are
 * generic, client-scoped exports; Rajkamal was the first tenant to run the
 * Marketing Visit flow that feeds them, and Aadinath has since adopted the
 * field-force reports too. Widen this (add client ids) when another tenant
 * adopts marketing visits.
 */
export function canViewFieldVisits(user: AnyUser): boolean {
  return isRajkamalActive(user) || isAadinathActive(user);
}

/**
 * Gate for the Telecaller Performance report. Client-scoped; today only
 * Rajkamal runs the telecaller "Call Tracker" flow that feeds it. Widen this
 * when another tenant adopts telecallers.
 */
export function canViewTelecallerReport(user: AnyUser): boolean {
  return isRajkamalActive(user);
}

/** True when the active tenant is Maa Mansha Pharma. */
export function isMaaManshaActive(user: AnyUser): boolean {
  return !!MAA_MANSHA_CLIENT_ID && activeClientId(user) === MAA_MANSHA_CLIENT_ID;
}

/**
 * Gate for the pharma daily tele-calling desk + customer-intelligence surfaces.
 * Client-scoped; today only Maa Mansha Pharma runs the calling desk. Widen this
 * (add client ids) when another pharma/distribution tenant adopts it.
 */
export function canUseCallingDesk(user: AnyUser): boolean {
  return isMaaManshaActive(user);
}

/**
 * Gate for the admin After-Sales Feedback Data Entry page (manual + CSV/Excel
 * bulk upload, auto-assigned to the telecaller). Client-scoped; today only
 * Rajkamal runs the after-sales calling programme. Widen this when another
 * tenant adopts it.
 */
export function canManageAfterSales(user: AnyUser): boolean {
  return isRajkamalActive(user);
}

/**
 * Client-aware label for the field lead report. The CSV format is shared,
 * but BMW should see it named for their own tenant ("BMW Lead Report")
 * rather than the SRS wording. Every render site (Reports tile + the report
 * page heading) routes its title through this so the two stay in sync.
 */
export function leadReportLabel(user: AnyUser): string {
  return isBmwActive(user) ? 'BMW Lead Report' : 'SRS Lead Report';
}

/** True when the active tenant (bound client_id or super-admin picker) is
 * the parent Kinematic tenant. */
export function isKinematicActive(user: AnyUser): boolean {
  return activeClientId(user) === KINEMATIC_CLIENT_ID;
}

/** True when the user belongs to the Kinematic tenant — either the active
 * client is the Kinematic client, OR the user's home org is the Kinematic org
 * (which catches the tenant's super-admin, whose client_id is null and who
 * therefore fails isKinematicActive unless the picker happens to be set).
 * Use this for tenant-wide UI defaults (e.g. the leads/deals "newest first"
 * resting sort) that must apply to the super-admin's session too. NOT a
 * substitute for isKinematicActive on client-scoped surfaces. */
export function isKinematicTenant(user: AnyUser): boolean {
  return isKinematicActive(user) || (user?.org_id ?? '') === KINEMATIC_ORG_ID;
}

/** The platform master admin. Finance (invoicing) is gated to this account until it is shared with a client. */
export const MASTER_ADMIN_EMAIL = 's@kinematicapp.com';

/** True for the master admin — also while impersonating (the backend keeps the real caller on `impersonated_by`). */
export function isMasterAdmin(user: AnyUser): boolean {
  const u = user as { email?: string | null; impersonated_by?: { email?: string | null } | null } | null | undefined;
  const real = u?.impersonated_by?.email ?? u?.email;
  return typeof real === 'string' && real.trim().toLowerCase() === MASTER_ADMIN_EMAIL;
}
