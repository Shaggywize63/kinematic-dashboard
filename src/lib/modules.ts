// Single source of truth for the module catalog. Used by the user form
// (settings/page.tsx), the role hierarchy edit panel (settings/roles/page.tsx),
// and the client-edit module-toggle UI. Matches the backend `modules` table
// and the `package` taxonomy seeded in migration_module_packaging_and_client_entitlements.
//
// Group ↔ package mapping (kept aligned so admin UI groups map directly to
// the SKU model the backend enforces via client_modules):
//   FieldForce   → package: field_force
//   CRM          → package: crm
//   Distribution → package: distribution
//   Business     → package: business
//   System       → package: system
//   People       → package: people
// No module is always-on: every module here is a tick in Client Management and a client sees exactly what was ticked.
//   Finance      → package: finance  (invoicing; master admin today, per-client grant later)
//   Audit        → package: audit    (super-admin only)

export type ModulePackage =
  | 'field_force'
  | 'crm'
  | 'distribution'
  | 'business'
  | 'system'
  | 'people'
  | 'finance'
  | 'hrms'
  | 'audit';

export type ModuleGroup =
  | 'FieldForce'
  | 'CRM'
  | 'Distribution'
  | 'SupplyChain'
  | 'Business'
  | 'System'
  | 'People'
  | 'Finance'
  // HRMS is split the way the sidebar is, so a long list stays navigable in the collapsible
  // Client Management selector. Every id below maps 1:1 to a backend route mount, which is what
  // makes per-area enforcement possible rather than one all-or-nothing HRMS switch.
  | 'HRMS'
  | 'HRMSField'
  | 'HRMSControl'
  | 'HRMSTalent'
  | 'HRMSWorkplace'
  | 'Audit';

export interface ModuleEntry {
  id: string;
  l: string;
  group: ModuleGroup;
  package: ModulePackage;
  /** Legacy flag (no module is universal any more; kept so older callers still type-check). */
  universal?: boolean;
}

export const ALL_MODULES: ModuleEntry[] = [
  // Field Force (bundle + per-feature toggles)
  { id: 'dashboard',       l: 'Dashboard',        group: 'FieldForce', package: 'field_force' },
  { id: 'attendance',      l: 'Attendance',       group: 'FieldForce', package: 'field_force' },
  // Per-client toggle (OFF by default): face-recognition selfie verification
  // for attendance check-in/out. Backend module id 'face_attendance'.
  { id: 'face_attendance', l: 'Face Attendance',  group: 'FieldForce', package: 'field_force' },
  // Per-client toggle (OFF by default): the mobile apps' Timeline — a day's check-in, travel,
  // visits, halts and check-out (own day for field executives, team for managers). Backend module
  // id 'timeline'. The web Daily Travel Report stays under 'attendance'; this only gates the apps' menu.
  { id: 'timeline',        l: 'Timeline',         group: 'FieldForce', package: 'field_force' },
  { id: 'analytics',       l: 'Analytics',        group: 'FieldForce', package: 'field_force' },
  { id: 'ffm_analytics',   l: 'FFM Analytics',    group: 'FieldForce', package: 'field_force' },
  // FFM Reports hub — attendance, visit coverage, hours & idle, route
  // adherence, leaderboard, etc. Mirrors `crm_reports` for the CRM side.
  // Surfaced under Field Force in the sidebar.
  { id: 'ffm_reports',     l: 'FFM Reports',      group: 'FieldForce', package: 'field_force' },
  { id: 'live_tracking',   l: 'Live Trailing',    group: 'FieldForce', package: 'field_force' },
  { id: 'activities',      l: 'Activity Mgmt',    group: 'FieldForce', package: 'field_force' },
  { id: 'planograms',      l: 'Planograms',       group: 'FieldForce', package: 'field_force' },
  { id: 'form_builder',    l: 'Form Builder',     group: 'FieldForce', package: 'field_force' },
  { id: 'orders',          l: 'Route Plan',       group: 'FieldForce', package: 'field_force' },
  // Phase B — Beat/route/journey per-client toggles (OFF by default). Backend
  // module ids route_optimization / route_deviation / beat_productivity.
  { id: 'route_optimization', l: 'Route Optimization',    group: 'FieldForce', package: 'field_force' },
  { id: 'route_deviation',    l: 'Route Deviation Alerts', group: 'FieldForce', package: 'field_force' },
  { id: 'beat_productivity',  l: 'Beat Productivity',      group: 'FieldForce', package: 'field_force' },
  { id: 'work_activities', l: 'Work Activities',  group: 'FieldForce', package: 'field_force' },

  // CRM / Lead Management (bundle + per-feature toggles)
  { id: 'crm',                l: 'CRM (all)',        group: 'CRM', package: 'crm' },
  { id: 'crm_dashboard',      l: 'CRM Dashboard',    group: 'CRM', package: 'crm' },
  { id: 'crm_lead_analytics', l: 'Lead Analytics',   group: 'CRM', package: 'crm' },
  { id: 'crm_leads',          l: 'Leads',            group: 'CRM', package: 'crm' },
  { id: 'crm_contacts',       l: 'Contacts',         group: 'CRM', package: 'crm' },
  { id: 'crm_people_directory', l: 'People Directory', group: 'CRM', package: 'crm' },
  { id: 'crm_accounts',       l: 'Accounts',         group: 'CRM', package: 'crm' },
  { id: 'crm_deals',          l: 'Deals',            group: 'CRM', package: 'crm' },
  { id: 'crm_pipeline',       l: 'Pipeline',         group: 'CRM', package: 'crm' },
  { id: 'crm_products',       l: 'CRM Products',     group: 'CRM', package: 'crm' },
  // Daily unit-slab incentive (rep's own earnings + a manager's team referral,
  // plus the admin rate editor). NOT 'distribution_incentives', which is the
  // flat-percentage-of-order-value engine in the Distribution package.
  { id: 'crm_incentives',     l: 'Daily Incentive',  group: 'CRM', package: 'crm' },
  { id: 'crm_activities',     l: 'CRM Activities',   group: 'CRM', package: 'crm' },
  { id: 'crm_conversation_intel', l: 'Call Insights', group: 'CRM', package: 'crm' },
  // Per-client toggle (OFF by default): the "IVR Call" button (recorded click-to-call
  // through the org's IVR provider, CallerDesk). Backend module id 'ivr_call'.
  { id: 'ivr_call',           l: 'IVR Call',         group: 'CRM', package: 'crm' },
  { id: 'crm_tasks',          l: 'CRM Tasks',        group: 'CRM', package: 'crm' },
  { id: 'crm_whatsapp',       l: 'CRM WhatsApp',     group: 'CRM', package: 'crm' },
  { id: 'crm_email',          l: 'CRM Email',        group: 'CRM', package: 'crm' },
  { id: 'crm_reports',        l: 'CRM Reports',      group: 'CRM', package: 'crm' },
  { id: 'crm_settings',       l: 'CRM Settings',     group: 'CRM', package: 'crm' },

  // Supply Chain & Distribution (bundle + per-feature toggles)
  { id: 'distribution',                l: 'Overview',     group: 'Distribution', package: 'distribution' },
  { id: 'distribution_brands',         l: 'Brands',       group: 'Distribution', package: 'distribution' },
  { id: 'distribution_distributors',   l: 'Distributors', group: 'Distribution', package: 'distribution' },
  { id: 'distribution_pricing',        l: 'Price Lists',  group: 'Distribution', package: 'distribution' },
  { id: 'distribution_schemes',        l: 'Schemes',      group: 'Distribution', package: 'distribution' },
  { id: 'distribution_promotions',     l: 'Trade Promotions', group: 'Distribution', package: 'distribution' },
  { id: 'distribution_orders',         l: 'Orders',       group: 'Distribution', package: 'distribution' },
  { id: 'distribution_invoicing',      l: 'Invoicing',    group: 'Distribution', package: 'distribution' },
  { id: 'distribution_payments',       l: 'Payments',     group: 'Distribution', package: 'distribution' },
  { id: 'distribution_returns',        l: 'Returns',      group: 'Distribution', package: 'distribution' },
  { id: 'distribution_ledger',         l: 'Ledger',       group: 'Distribution', package: 'distribution' },
  { id: 'distribution_incentives',     l: 'Incentives',   group: 'Distribution', package: 'distribution' },
  { id: 'distribution_consumer',       l: 'Consumer',     group: 'Distribution', package: 'distribution' },
  // Last-mile (Phase 1) — surfaces the new tertiary_sales +
  // consumer_registrations data. Shares the distribution_consumer SKU on
  // the backend so granting "Consumer" implicitly unlocks last-mile.
  { id: 'distribution_last_mile',      l: 'Last Mile',    group: 'Distribution', package: 'distribution' },
  // Stock-side modules live in the Supply Chain group (below) but keep their
  // distribution package — deny-by-default per module, grantable individually.
  { id: 'distribution_stock',          l: 'Distributor Stock', group: 'SupplyChain', package: 'distribution' },
  { id: 'distribution_receiving',      l: 'Goods Receiving', group: 'SupplyChain', package: 'distribution' },
  { id: 'distribution_batches',        l: 'Batch & Expiry', group: 'SupplyChain', package: 'distribution' },
  { id: 'distribution_van',            l: 'Van Sales',    group: 'Distribution', package: 'distribution' },
  { id: 'distribution_damage',         l: 'Damaged / Expiry', group: 'SupplyChain', package: 'distribution' },
  { id: 'distribution_claims',         l: 'Claims',       group: 'Distribution', package: 'distribution' },
  { id: 'distribution_reconciliation', l: 'Reconciliation', group: 'Distribution', package: 'distribution' },

  // Supply Chain — core inventory masters, grouped with the stock/batch modules
  // above so the whole SCM surface reads as one area.
  { id: 'inventory', l: 'Warehouse',      group: 'SupplyChain', package: 'business' },
  { id: 'skus',      l: 'SKU Management', group: 'SupplyChain', package: 'business' },
  { id: 'assets',    l: 'Asset Mgmt',     group: 'SupplyChain', package: 'business' },

  // Business
  { id: 'clients',   l: 'Clients',        group: 'Business', package: 'business' },

  // System
  { id: 'cities',          l: 'Cities',          group: 'System', package: 'system' },
  { id: 'zones',           l: 'Zones',           group: 'System', package: 'system' },
  { id: 'stores',          l: 'Outlets',         group: 'System', package: 'system' },
  { id: 'security_alerts', l: 'Security Alerts', group: 'System', package: 'system' },
  { id: 'settings',        l: 'Settings',        group: 'System', package: 'system' },

  // People
  // Sections of the mobile apps that used to have no module of their own (Learning Hub, Leaderboard, Activity Feed,
  // Emergency SOS). Ticking one is what shows that screen in the app.
  { id: 'learning',      l: 'Learning Hub',   group: 'People',     package: 'people' },
  { id: 'leaderboard',   l: 'Leaderboard',    group: 'People',     package: 'people' },
  { id: 'activity_feed', l: 'Activity Feed',  group: 'FieldForce', package: 'field_force' },
  { id: 'emergency_sos', l: 'Emergency SOS',  group: 'People',     package: 'people' },
  { id: 'users',      l: 'Manpower',     group: 'People', package: 'people' },
  { id: 'broadcast',    l: 'Broadcast',     group: 'People', package: 'people' },
  { id: 'notifications', l: 'Notifications', group: 'People', package: 'people' },
  { id: 'hr',         l: 'HR & Payroll', group: 'People', package: 'people' },
  { id: 'leave',      l: 'Leave',        group: 'People', package: 'people' },
  { id: 'field_expenses', l: 'Field Expenses', group: 'People', package: 'people' },
  { id: 'grievances', l: 'Grievances',   group: 'People', package: 'people' },
  { id: 'reports',    l: 'Reports',      group: 'People', package: 'people' },
  { id: 'visit_logs', l: 'Visit Logs',   group: 'People', package: 'people' },

  // Finance (invoicing: customers, items, quotes, invoices, payments, reports).
  // Non-universal and never implied: master admin today; shared with a client by
  // granting this module in Client Management. Backend module id 'finance'.
  { id: 'finance', l: 'Finance (Invoicing)', group: 'Finance', package: 'finance' },

  // ── HRMS ────────────────────────────────────────────────────────────────────
  //
  // One module per backend route mount (src/routes/hrms.routes.ts), NOT per sidebar page: the mount is where
  // the server can actually enforce the grant, so a client given Recruitment cannot reach payroll bank details.
  // `hrms_core` covers the base router — employees, organisation, the overview, HR reports and the org chart.
  //
  // HRMS holds personal data (PAN, bank accounts, dates of birth) and its rows are org-level, so the backend
  // additionally refuses a client whose org is shared with another client. See middleware/hrmsAccess.ts.
  { id: 'hrms_core',         l: 'Employees & Org',      group: 'HRMS', package: 'hrms' },
  { id: 'hrms_time',         l: 'Time & Leave',         group: 'HRMS', package: 'hrms' },
  { id: 'hrms_payroll',      l: 'Payroll',              group: 'HRMS', package: 'hrms' },
  { id: 'hrms_lifecycle',    l: 'Lifecycle',            group: 'HRMS', package: 'hrms' },
  { id: 'hrms_privacy',      l: 'Privacy & Access',     group: 'HRMS', package: 'hrms' },

  { id: 'hrms_bridge',       l: 'Visit attendance',     group: 'HRMSField', package: 'hrms' },
  { id: 'hrms_paychecks',    l: 'Pay-run checks',       group: 'HRMSField', package: 'hrms' },
  { id: 'hrms_fieldpay',     l: 'Field incentives',     group: 'HRMSField', package: 'hrms' },
  { id: 'hrms_leave_bridge', l: 'Leave bridge',         group: 'HRMSField', package: 'hrms' },
  { id: 'hrms_identity',     l: 'Identity link',        group: 'HRMSField', package: 'hrms' },

  { id: 'hrms_simulate',     l: 'What-if simulator',    group: 'HRMSControl', package: 'hrms' },
  { id: 'hrms_radar',        l: 'Rule radar',           group: 'HRMSControl', package: 'hrms' },
  { id: 'hrms_contract',     l: 'Contract labour',      group: 'HRMSControl', package: 'hrms' },
  { id: 'hrms_wage',         l: 'Wage access',          group: 'HRMSControl', package: 'hrms' },
  { id: 'hrms_kiosk',        l: 'Site kiosk',           group: 'HRMSControl', package: 'hrms' },
  { id: 'hrms_verify',       l: 'Verified onboarding',  group: 'HRMSControl', package: 'hrms' },
  { id: 'hrms_monitoring',   l: 'Monitoring ledger',    group: 'HRMSControl', package: 'hrms' },

  { id: 'hrms_recruitment',  l: 'Recruitment',          group: 'HRMSTalent', package: 'hrms' },
  { id: 'hrms_performance',  l: 'Performance',          group: 'HRMSTalent', package: 'hrms' },
  { id: 'hrms_learning',     l: 'Learning',             group: 'HRMSTalent', package: 'hrms' },
  { id: 'hrms_talent',       l: 'Talent & succession',  group: 'HRMSTalent', package: 'hrms' },
  { id: 'hrms_planning',     l: 'Workforce planning',   group: 'HRMSTalent', package: 'hrms' },

  { id: 'hrms_engagement',   l: 'Engagement',           group: 'HRMSWorkplace', package: 'hrms' },
  { id: 'hrms_assets',       l: 'Assets',               group: 'HRMSWorkplace', package: 'hrms' },
  { id: 'hrms_benefits',     l: 'Benefits',             group: 'HRMSWorkplace', package: 'hrms' },
  { id: 'hrms_compensation', l: 'Compensation',         group: 'HRMSWorkplace', package: 'hrms' },
  { id: 'hrms_timesheets',   l: 'Timesheets',           group: 'HRMSWorkplace', package: 'hrms' },

  // Audit (super-admin only — never granted to clients)
  { id: 'audit_log', l: 'Activity Log', group: 'Audit', package: 'audit' },
];

export const MODULE_GROUPS: ModuleGroup[] = ['FieldForce', 'CRM', 'SupplyChain', 'Distribution', 'Business', 'System', 'People', 'Finance', 'HRMS', 'HRMSField', 'HRMSControl', 'HRMSTalent', 'HRMSWorkplace', 'Audit'];

/** Friendly display labels for `MODULE_GROUPS` (used in admin permission UIs). */
export const MODULE_GROUP_LABELS: Record<ModuleGroup, string> = {
  FieldForce:   'Field Force',
  CRM:          'Lead Management (CRM)',
  SupplyChain:  'Supply Chain',
  Distribution: 'Distribution',
  Business:     'Business',
  System:       'System Management',
  People:       'People & Support',
  Finance:      'Finance',
  HRMS:          'HRMS',
  HRMSField:     'HRMS · Field force',
  HRMSControl:   'HRMS · Control & compliance',
  HRMSTalent:    'HRMS · Talent',
  HRMSWorkplace: 'HRMS · Workplace',
  Audit:        'Audit',
};

/** Helper: groups by package SKU label for the client-edit "Grant Package" UI. */
export const PACKAGE_LABELS: Record<ModulePackage, string> = {
  field_force:  'Field Force',
  crm:          'Lead Management',
  distribution: 'Supply Chain & Distribution',
  business:     'Business',
  system:       'System',
  people:       'People & Support',
  finance:      'Finance (Invoicing)',
  hrms:         'HRMS',
  audit:        'Audit (super-admin only)',
};

export const SELLABLE_PACKAGES: ModulePackage[] = ['field_force', 'crm', 'distribution', 'finance'];
