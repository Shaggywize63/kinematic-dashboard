// Demo mock layer for the demo@kinematic.com user. Intercepts client API
// calls and returns hand-crafted India-FMCG seed data so the demo can be
// driven without a backend. Heavy data tables live in ./demo/* helpers
// to keep this entry file small enough to be edited and pushed via the
// platform's MCP tooling.

export const DEMO_USER_EMAIL = 'demo@kinematic.com';

/**
 * Every HRMS module, so the demo account sees the whole HR section.
 *
 * It is read off the module registry rather than written out, because `canUseHrms` tests the grant
 * STRICTLY (an empty or short list hides the section rather than opening it), and a module added to
 * the registry would otherwise quietly go missing from the demo. The HRMS pages themselves run on
 * browser-local sample data and never call the API, so granting these costs nothing at the network.
 */
export const DEMO_HRMS_MODULES: string[] = ALL_MODULES.filter((m) => m.package === 'hrms').map((m) => m.id);

export * from './demo/factoriesA';
export * from './demo/factoriesB';

import {
  mockDashboardInit, mockSummary, mockTrends, mockFeed, mockHeatmap,
  mockLocations, mockUsers, mockAttendanceTeam, mockStores, mockFormTemplates,
  mockActivities, mockAssets, mockSecurityAlerts, mockVisitLogs,
  mockSubmissions, mockSubmissionDetail,
} from './demo/factoriesA';
import {
  mockSOS, mockGrievances, mockCities, mockZones, mockClients, mockInventory,
  mockWarehouseSummary, mockMovements, mockWeeklyContacts, mockCityPerformance,
  mockOutletCoverage, mockBroadcasts, mockBroadcastAdmin, mockLearningMaterials,
  mockMobileHome,
} from './demo/factoriesB';
import { mockDealHistory, mockWinProbability, mockNextBestAction } from './demo/crmAiMocks';
import { getActiveSeed, isInsuranceDemo, isPharmaceuticalDemo } from './demo/activeSeed';
import {
  demoExpensePending, demoExpenseAwaiting, demoExpenseMine, demoExpenseAll, demoExpenseClaim,
  demoExpenseSummary, demoMyPolicy, demoExpensePolicies,
} from './demoExpenses';
import {
  mockLocationTrail, buildDemoConversations, demoConversationDetail,
  demoConversationAnalytics, mockLeadTracker, mockTeamPerformance,
  mockTeamDaily, mockSuggestFromUpdate,
} from './demo/demoExtrasSeed';
import type { ConversationRow } from './conversationsApi';
import { ALL_MODULES } from './modules';
import {
  DEMO_AUTOPLAN_METHODS, DEMO_VEHICLE_TYPES, getDemoPolicy, setDemoPolicy,
  listDemoFieldExecs, setDemoFieldExecBase, buildDemoTeamPlan, runDemoTeamPlan,
  type DemoUser,
} from './demo/routeAutoplanDemo';
import { demoDailyReport, demoDailyReportTeam } from './demo/travelReportDemo';
import { matchFfmPlusDemo } from './demo/ffmPlusDemo';
import { demoCrmReportsPlus } from './demo/crmReportsPlusDemo';

// Conversation rows must be stable across list → detail navigation, but the
// active vertical can change at runtime — cache per seed identity.
const __convoCache = new Map<string, ConversationRow[]>();

// ── CRM org-hierarchy demo data (Settings → Hierarchy) ──────────────────
// Without these handlers the demo's /crm/hierarchy/* GETs fall through to a
// real network call and the page shows "Failed to load hierarchy".
const INS_HIER_LEVELS = [
  { id: 'hl-1', name: 'Managing Director / CEO', level_order: 1, parent_level_id: null,  capabilities: {} },
  { id: 'hl-2', name: 'Zonal Manager',           level_order: 2, parent_level_id: 'hl-1', capabilities: {} },
  { id: 'hl-3', name: 'Regional Manager',        level_order: 3, parent_level_id: 'hl-2', capabilities: {} },
  { id: 'hl-4', name: 'Branch Manager',          level_order: 4, parent_level_id: 'hl-3', capabilities: {} },
  { id: 'hl-5', name: 'Sales Manager',           level_order: 5, parent_level_id: 'hl-4', capabilities: {} },
  { id: 'hl-6', name: 'Insurance Advisor',       level_order: 6, parent_level_id: 'hl-5', capabilities: {} },
];
const INS_HIER_MEMBERS = [
  { id: 'fe-md', name: 'Rajiv Malhotra', email: 'rajiv.malhotra@aviva.demo', role: 'super_admin', supervisor_id: null,    hierarchy_level_id: 'hl-1', client_id: null },
  { id: 'fe-zm', name: 'Vikas Bansal',   email: 'vikas.bansal@aviva.demo',   role: 'admin',       supervisor_id: 'fe-md', hierarchy_level_id: 'hl-2', client_id: null },
  { id: 'fe-rm', name: 'Anita Desai',    email: 'anita.desai@aviva.demo',    role: 'admin',       supervisor_id: 'fe-zm', hierarchy_level_id: 'hl-3', client_id: null },
  { id: 'fe4',   name: 'Sneha Rao',      email: 'sneha@demo.in',             role: 'supervisor',  supervisor_id: 'fe-rm', hierarchy_level_id: 'hl-4', client_id: null },
  { id: 'fe3',   name: 'Rahul Verma',    email: 'rahul@demo.in',             role: 'executive',   supervisor_id: 'fe4',   hierarchy_level_id: 'hl-5', client_id: null },
  { id: 'fe1',   name: 'Arjun Sharma',   email: 'arjun@demo.in',             role: 'executive',   supervisor_id: 'fe3',   hierarchy_level_id: 'hl-6', client_id: null },
  { id: 'fe2',   name: 'Priya Patel',    email: 'priya@demo.in',             role: 'executive',   supervisor_id: 'fe3',   hierarchy_level_id: 'hl-6', client_id: null },
  { id: 'fe5',   name: 'Amit Singh',     email: 'amit@demo.in',              role: 'executive',   supervisor_id: 'fe3',   hierarchy_level_id: 'hl-6', client_id: null },
];
const GEN_HIER_LEVELS = [
  { id: 'hl-1', name: 'Sales Director',  level_order: 1, parent_level_id: null,  capabilities: {} },
  { id: 'hl-2', name: 'Regional Manager',level_order: 2, parent_level_id: 'hl-1', capabilities: {} },
  { id: 'hl-3', name: 'Area Manager',    level_order: 3, parent_level_id: 'hl-2', capabilities: {} },
  { id: 'hl-4', name: 'Field Executive', level_order: 4, parent_level_id: 'hl-3', capabilities: {} },
];
const PHARMA_HIER_LEVELS = [
  { id: 'hl-1', name: 'Country Head',                level_order: 1, parent_level_id: null,  capabilities: {} },
  { id: 'hl-2', name: 'National Sales Manager',      level_order: 2, parent_level_id: 'hl-1', capabilities: {} },
  { id: 'hl-3', name: 'Zonal Sales Manager',         level_order: 3, parent_level_id: 'hl-2', capabilities: {} },
  { id: 'hl-4', name: 'Regional Sales Manager',      level_order: 4, parent_level_id: 'hl-3', capabilities: {} },
  { id: 'hl-5', name: 'Area Sales Manager',          level_order: 5, parent_level_id: 'hl-4', capabilities: {} },
  { id: 'hl-6', name: 'Medical Representative (MR)', level_order: 6, parent_level_id: 'hl-5', capabilities: {} },
];
const PHARMA_HIER_MEMBERS = [
  { id: 'fe-ch', name: 'Rajiv Malhotra', email: 'rajiv.malhotra@lilly.demo', role: 'super_admin', supervisor_id: null,    hierarchy_level_id: 'hl-1', client_id: null },
  { id: 'fe-nm', name: 'Vikas Bansal',   email: 'vikas.bansal@lilly.demo',   role: 'admin',       supervisor_id: 'fe-ch', hierarchy_level_id: 'hl-2', client_id: null },
  { id: 'fe-zm', name: 'Anita Desai',    email: 'anita.desai@lilly.demo',    role: 'admin',       supervisor_id: 'fe-nm', hierarchy_level_id: 'hl-3', client_id: null },
  { id: 'fe4',   name: 'Sneha Rao',      email: 'sneha@demo.in',             role: 'supervisor',  supervisor_id: 'fe-zm', hierarchy_level_id: 'hl-4', client_id: null },
  { id: 'fe3',   name: 'Rahul Verma',    email: 'rahul@demo.in',             role: 'executive',   supervisor_id: 'fe4',   hierarchy_level_id: 'hl-5', client_id: null },
  { id: 'fe1',   name: 'Arjun Sharma',   email: 'arjun@demo.in',             role: 'executive',   supervisor_id: 'fe3',   hierarchy_level_id: 'hl-6', client_id: null },
  { id: 'fe2',   name: 'Priya Patel',    email: 'priya@demo.in',             role: 'executive',   supervisor_id: 'fe3',   hierarchy_level_id: 'hl-6', client_id: null },
  { id: 'fe5',   name: 'Amit Singh',     email: 'amit@demo.in',              role: 'executive',   supervisor_id: 'fe3',   hierarchy_level_id: 'hl-6', client_id: null },
];
// ── Form builder demo forms ─────────────────────────────────────────────
// /builder/forms had no demo handler → the Form Builder list came back empty.
const _bnow = new Date().toISOString();
const KYC_FORM = {
  id: 'kyc-form-1', title: 'Customer KYC Form', description: 'Aadhaar / PAN / address verification captured on the visit',
  status: 'published', version: 2, icon: '🪪', cover_color: '#3E9EFF', created_at: _bnow,
  _pages: [
    { id: 'kyc-p1', form_id: 'kyc-form-1', title: 'Identity', description: 'Government ID proof', page_order: 1 },
    { id: 'kyc-p2', form_id: 'kyc-form-1', title: 'Address & Nominee', description: 'Address proof and nominee', page_order: 2 },
  ],
  _questions: [
    { id: 'kyc-q1', form_id: 'kyc-form-1', page_id: 'kyc-p1', qtype: 'short_text', label: 'Full Name (as per PAN)', is_required: true,  q_order: 1, options: [], validation: {}, logic: [], media_config: {} },
    { id: 'kyc-q2', form_id: 'kyc-form-1', page_id: 'kyc-p1', qtype: 'date',       label: 'Date of Birth',          is_required: true,  q_order: 2, options: [], validation: {}, logic: [], media_config: {} },
    { id: 'kyc-q3', form_id: 'kyc-form-1', page_id: 'kyc-p1', qtype: 'short_text', label: 'PAN Number',              is_required: true,  q_order: 3, options: [], validation: {}, logic: [], media_config: {} },
    { id: 'kyc-q4', form_id: 'kyc-form-1', page_id: 'kyc-p1', qtype: 'image',      label: 'PAN Card Photo',          is_required: true,  q_order: 4, options: [], validation: {}, logic: [], media_config: { image_count: 1 } },
    { id: 'kyc-q5', form_id: 'kyc-form-1', page_id: 'kyc-p1', qtype: 'short_text', label: 'Aadhaar Number',          is_required: true,  q_order: 5, options: [], validation: {}, logic: [], media_config: {} },
    { id: 'kyc-q6', form_id: 'kyc-form-1', page_id: 'kyc-p1', qtype: 'image',      label: 'Aadhaar Card Photo',      is_required: true,  q_order: 6, options: [], validation: {}, logic: [], media_config: { image_count: 2 } },
    { id: 'kyc-q7', form_id: 'kyc-form-1', page_id: 'kyc-p2', qtype: 'long_text',  label: 'Residential Address',     is_required: true,  q_order: 1, options: [], validation: {}, logic: [], media_config: {} },
    { id: 'kyc-q8', form_id: 'kyc-form-1', page_id: 'kyc-p2', qtype: 'dropdown',   label: 'Nominee Relationship',    is_required: true,  q_order: 2, options: ['Spouse','Child','Parent','Sibling','Other'], validation: {}, logic: [], media_config: {} },
    { id: 'kyc-q9', form_id: 'kyc-form-1', page_id: 'kyc-p2', qtype: 'signature',  label: 'Customer Signature',      is_required: true,  q_order: 3, options: [], validation: {}, logic: [], media_config: {} },
  ],
};
const INS_BUILDER_FORMS = [
  KYC_FORM,
  { id: 'na-form-1', title: 'Customer Needs Analysis', description: 'Capture goals, dependents and protection gap', status: 'published', version: 1, icon: '📋', cover_color: '#7B61FF', created_at: _bnow },
  { id: 'rnw-form-1', title: 'Policy Renewal Visit',   description: 'Renewal confirmation and premium mode',        status: 'published', version: 1, icon: '🔁', cover_color: '#28B463', created_at: _bnow },
  { id: 'clm-form-1', title: 'Claim Documentation',    description: 'Collect claim forms and supporting documents',  status: 'draft',     version: 1, icon: '🧾', cover_color: '#F7B538', created_at: _bnow },
];
const GEN_BUILDER_FORMS = [
  { id: 'audit-form-1', title: 'Daily Store Audit',  description: 'Shelf, stock and planogram compliance', status: 'published', version: 3, icon: '🏪', cover_color: '#3E9EFF', created_at: _bnow },
  { id: 'comp-form-1',  title: 'Competitor Tracking', description: 'Competitor pricing and promos',          status: 'published', version: 1, icon: '📊', cover_color: '#F7B538', created_at: _bnow },
];
const PHARMA_BUILDER_FORMS = [
  {
    id: 'pharma-detail-1', title: 'HCP Detailing Form', description: 'Detail visit summary, key messages and next-best action',
    status: 'published', version: 2, icon: '🩺', cover_color: '#3E9EFF', created_at: _bnow,
    _pages: [
      { id: 'pd-p1', form_id: 'pharma-detail-1', title: 'Visit & HCP',     description: 'Who you met and what you detailed', page_order: 1 },
      { id: 'pd-p2', form_id: 'pharma-detail-1', title: 'Outcome & Proof',  description: 'Intent, next step and on-site proof', page_order: 2 },
    ],
    _questions: [
      { id: 'pd-q1', form_id: 'pharma-detail-1', page_id: 'pd-p1', qtype: 'dropdown',   label: 'HCP Specialty',             is_required: true,  q_order: 1, options: ['Endocrinologist','Oncologist','Diabetologist','Cardiologist','General Physician'], validation: {}, logic: [], media_config: {} },
      { id: 'pd-q2', form_id: 'pharma-detail-1', page_id: 'pd-p1', qtype: 'checkbox',    label: 'Products Detailed',        is_required: true,  q_order: 2, options: ['Mounjaro','Trulicity','Humalog','Verzenio','Olumiant','Emgality'], validation: {}, logic: [], media_config: {} },
      { id: 'pd-q3', form_id: 'pharma-detail-1', page_id: 'pd-p1', qtype: 'long_text',   label: 'Key Message Delivered',     is_required: true,  q_order: 3, placeholder: 'e.g. A1c reduction + weight loss vs DPP-4i', options: [], validation: {}, logic: [], media_config: {} },
      { id: 'pd-q4', form_id: 'pharma-detail-1', page_id: 'pd-p2', qtype: 'number',      label: 'Trial Rx Intent (0–10)',   is_required: true,  q_order: 1, options: [], validation: { min: 0, max: 10 }, logic: [], media_config: {} },
      { id: 'pd-q5', form_id: 'pharma-detail-1', page_id: 'pd-p2', qtype: 'short_text',  label: 'Next Best Action',          is_required: false, q_order: 2, placeholder: 'e.g. Share SURMOUNT-1 reprint', options: [], validation: {}, logic: [], media_config: {} },
      { id: 'pd-q6', form_id: 'pharma-detail-1', page_id: 'pd-p2', qtype: 'image',       label: 'MR Selfie at Clinic',       is_required: true,  q_order: 3, options: [], validation: {}, logic: [], media_config: { image_count: 1 } },
      { id: 'pd-q7', form_id: 'pharma-detail-1', page_id: 'pd-p2', qtype: 'signature',   label: 'HCP Signature',             is_required: false, q_order: 4, options: [], validation: {}, logic: [], media_config: {} },
    ],
  },
  {
    id: 'pharma-sample-1', title: 'Sample Drop Acknowledgement', description: 'Capture HCP signature for samples handed over',
    status: 'published', version: 1, icon: '💊', cover_color: '#7B61FF', created_at: _bnow,
    _pages: [
      { id: 'ps-p1', form_id: 'pharma-sample-1', title: 'Samples Handed Over', description: 'Product, quantity and acknowledgement', page_order: 1 },
    ],
    _questions: [
      { id: 'ps-q1', form_id: 'pharma-sample-1', page_id: 'ps-p1', qtype: 'dropdown',  label: 'Product Sample',        is_required: true,  q_order: 1, options: ['Mounjaro','Trulicity','Verzenio','Olumiant','Emgality'], validation: {}, logic: [], media_config: {} },
      { id: 'ps-q2', form_id: 'pharma-sample-1', page_id: 'ps-p1', qtype: 'number',    label: 'Units Dispensed',       is_required: true,  q_order: 2, options: [], validation: { min: 1 }, logic: [], media_config: {} },
      { id: 'ps-q3', form_id: 'pharma-sample-1', page_id: 'ps-p1', qtype: 'short_text', label: 'Batch Number',         is_required: true,  q_order: 3, options: [], validation: {}, logic: [], media_config: {} },
      { id: 'ps-q4', form_id: 'pharma-sample-1', page_id: 'ps-p1', qtype: 'image',     label: 'Sample Pack Photo',     is_required: false, q_order: 4, options: [], validation: {}, logic: [], media_config: { image_count: 1 } },
      { id: 'ps-q5', form_id: 'pharma-sample-1', page_id: 'ps-p1', qtype: 'signature', label: 'HCP Signature',         is_required: true,  q_order: 5, options: [], validation: {}, logic: [], media_config: {} },
    ],
  },
  {
    id: 'pharma-cme-1', title: 'CME Invitation RSVP', description: 'Send + track CME / symposium invites',
    status: 'published', version: 1, icon: '📅', cover_color: '#28B463', created_at: _bnow,
    _pages: [
      { id: 'pc-p1', form_id: 'pharma-cme-1', title: 'RSVP', description: 'Event and attendance', page_order: 1 },
    ],
    _questions: [
      { id: 'pc-q1', form_id: 'pharma-cme-1', page_id: 'pc-p1', qtype: 'short_text', label: 'HCP Name',            is_required: true,  q_order: 1, options: [], validation: {}, logic: [], media_config: {} },
      { id: 'pc-q2', form_id: 'pharma-cme-1', page_id: 'pc-p1', qtype: 'dropdown',   label: 'Event',               is_required: true,  q_order: 2, options: ['Diabetes Update 2026 — Mumbai','Oncology Forum — Bengaluru','Endocrine Masterclass — Delhi'], validation: {}, logic: [], media_config: {} },
      { id: 'pc-q3', form_id: 'pharma-cme-1', page_id: 'pc-p1', qtype: 'dropdown',   label: 'Attendance',          is_required: true,  q_order: 3, options: ['Confirmed','Tentative','Declined'], validation: {}, logic: [], media_config: {} },
      { id: 'pc-q4', form_id: 'pharma-cme-1', page_id: 'pc-p1', qtype: 'long_text',  label: 'Notes',               is_required: false, q_order: 4, options: [], validation: {}, logic: [], media_config: {} },
    ],
  },
  {
    id: 'pharma-ae-1', title: 'Adverse Event Report', description: 'Pharmacovigilance — capture & escalate AE within 24h',
    status: 'published', version: 1, icon: '⚠️', cover_color: '#E0282C', created_at: _bnow,
    _pages: [
      { id: 'pa-p1', form_id: 'pharma-ae-1', title: 'Event', description: 'What happened', page_order: 1 },
      { id: 'pa-p2', form_id: 'pharma-ae-1', title: 'Reporter', description: 'Reporter and sign-off', page_order: 2 },
    ],
    _questions: [
      { id: 'pa-q1', form_id: 'pharma-ae-1', page_id: 'pa-p1', qtype: 'dropdown',   label: 'Suspect Product',        is_required: true,  q_order: 1, options: ['Mounjaro','Trulicity','Humalog','Verzenio','Olumiant','Emgality','Cyramza'], validation: {}, logic: [], media_config: {} },
      { id: 'pa-q2', form_id: 'pharma-ae-1', page_id: 'pa-p1', qtype: 'long_text',  label: 'Event Description',      is_required: true,  q_order: 2, options: [], validation: {}, logic: [], media_config: {} },
      { id: 'pa-q3', form_id: 'pharma-ae-1', page_id: 'pa-p1', qtype: 'dropdown',   label: 'Severity',               is_required: true,  q_order: 3, options: ['Mild','Moderate','Severe','Life-threatening'], validation: {}, logic: [], media_config: {} },
      { id: 'pa-q4', form_id: 'pharma-ae-1', page_id: 'pa-p1', qtype: 'date',       label: 'Onset Date',             is_required: true,  q_order: 4, options: [], validation: {}, logic: [], media_config: {} },
      { id: 'pa-q5', form_id: 'pharma-ae-1', page_id: 'pa-p2', qtype: 'short_text', label: 'Patient Initials',       is_required: true,  q_order: 1, options: [], validation: {}, logic: [], media_config: {} },
      { id: 'pa-q6', form_id: 'pharma-ae-1', page_id: 'pa-p2', qtype: 'short_text', label: 'Reporting HCP',          is_required: true,  q_order: 2, options: [], validation: {}, logic: [], media_config: {} },
      { id: 'pa-q7', form_id: 'pharma-ae-1', page_id: 'pa-p2', qtype: 'signature',  label: 'Reporter Signature',     is_required: true,  q_order: 3, options: [], validation: {}, logic: [], media_config: {} },
    ],
  },
  {
    id: 'pharma-audit-1', title: 'Pharmacy Stock Audit', description: 'On-shelf availability of Eli Lilly SKUs',
    status: 'draft', version: 1, icon: '🏬', cover_color: '#F7B538', created_at: _bnow,
    _pages: [
      { id: 'pau-p1', form_id: 'pharma-audit-1', title: 'Shelf Check', description: 'On-shelf availability and expiry', page_order: 1 },
    ],
    _questions: [
      { id: 'pau-q1', form_id: 'pharma-audit-1', page_id: 'pau-p1', qtype: 'short_text', label: 'Outlet / Pharmacy Name', is_required: true,  q_order: 1, options: [], validation: {}, logic: [], media_config: {} },
      { id: 'pau-q2', form_id: 'pharma-audit-1', page_id: 'pau-p1', qtype: 'dropdown',   label: 'SKU Audited',            is_required: true,  q_order: 2, options: ['Mounjaro 5mg','Trulicity 1.5mg','Humalog 100IU','Verzenio 150mg','Emgality 120mg'], validation: {}, logic: [], media_config: {} },
      { id: 'pau-q3', form_id: 'pharma-audit-1', page_id: 'pau-p1', qtype: 'number',     label: 'On-shelf Quantity',      is_required: true,  q_order: 3, options: [], validation: { min: 0 }, logic: [], media_config: {} },
      { id: 'pau-q4', form_id: 'pharma-audit-1', page_id: 'pau-p1', qtype: 'dropdown',   label: 'Expiry Status',          is_required: true,  q_order: 4, options: ['OK (>6 months)','Near expiry (<3 months)','Expired'], validation: {}, logic: [], media_config: {} },
      { id: 'pau-q5', form_id: 'pharma-audit-1', page_id: 'pau-p1', qtype: 'image',      label: 'Shelf Photo',            is_required: false, q_order: 5, options: [], validation: {}, logic: [], media_config: { image_count: 1 } },
    ],
  },
];

const GEN_HIER_MEMBERS = [
  { id: 'fe-sd', name: 'Vikas Bansal', email: 'vikas@demo.in', role: 'admin',      supervisor_id: null,    hierarchy_level_id: 'hl-1', client_id: null },
  { id: 'fe4',   name: 'Sneha Rao',    email: 'sneha@demo.in', role: 'supervisor', supervisor_id: 'fe-sd', hierarchy_level_id: 'hl-2', client_id: null },
  { id: 'fe3',   name: 'Rahul Verma',  email: 'rahul@demo.in', role: 'executive',  supervisor_id: 'fe4',   hierarchy_level_id: 'hl-3', client_id: null },
  { id: 'fe1',   name: 'Arjun Sharma', email: 'arjun@demo.in', role: 'executive',  supervisor_id: 'fe3',   hierarchy_level_id: 'hl-4', client_id: null },
  { id: 'fe2',   name: 'Priya Patel',  email: 'priya@demo.in', role: 'executive',  supervisor_id: 'fe3',   hierarchy_level_id: 'hl-4', client_id: null },
  { id: 'fe5',   name: 'Amit Singh',   email: 'amit@demo.in',  role: 'executive',  supervisor_id: 'fe3',   hierarchy_level_id: 'hl-4', client_id: null },
];
import {
  CRM_LEADS, CRM_PIPELINES, CRM_ACCOUNTS, CRM_CONTACTS, CRM_DEALS, CRM_ACTIVITIES,
  CRM_SOURCES, CRM_DASHBOARD_SUMMARY, CRM_PIPELINE_VALUE, CRM_FUNNEL, CRM_WIN_RATE,
  CRM_FORECAST, CRM_HEATMAP, CRM_LEAD_SOURCE_ROI, CRM_SCORE_DIST, CRM_SALES_CYCLE,
  CRM_DASHBOARD_COMPLETE, CRM_TERRITORIES, CRM_PRODUCTS, CRM_LEAD_VELOCITY,
  CRM_TIME_TO_FIRST_TOUCH, CRM_STUCK_LEADS_KPI, CRM_LOST_REASONS, CRM_WON_REASONS,
  CRM_DISQUAL_REASONS, CRM_STAGE_CONVERSION, CRM_LEAD_AGING, CRM_COHORT_CONVERSION,
  CRM_ENGAGEMENT_COMPARISON, CRM_DAYS_SINCE_TOUCH, CRM_SCORE_BAND_CONVERSION,
  CRM_TERRITORY_CONVERSION, CRM_TOUCHPOINTS_TO_RESPONSE, CRM_LEADS_AT_RISK,
  CRM_ANALYTICS_LAYOUT, CRM_OVERVIEW_LAYOUT, CRM_WA_TEMPLATES_SEED,
  readDemoWaTemplates, writeDemoWaTemplates, pushDemoWaTemplate,
  readDemoCustomFields, writeDemoCustomFields,
  PLANOGRAMS, PLAN_ASSIGNMENTS, PLAN_CAPTURES, planRecognitionFor, planComplianceFor,
  PLAN_TREND, PLAN_STORE_RANKING, PLAN_CHRONIC_GAPS, PLAN_SKU_VISIBILITY,
  PLAN_OSA_BY_CHANNEL, PLAN_RISK_FORECAST, HR_CANDIDATES,
} from './demo/seedData';

// ── Org roles (Settings → Roles "role hierarchy") ───────────────────────
// /roles/tree and /roles/:id/users had no demo handler → the page errored.
const _rnow = new Date().toISOString();
const INS_ROLES = [
  { id: 'role-md',    org_id: 'demo-org-999', client_id: null, name: 'Managing Director / CEO', description: 'Heads the insurance business.',                 parent_id: null,      position: 0, color: '#E0282C', permissions: ['*'],                         permissions_write: ['*'],            assigned_cities: [],                  created_at: _rnow, updated_at: _rnow, user_count: 1 },
  { id: 'role-zm',    org_id: 'demo-org-999', client_id: null, name: 'Zonal Manager',           description: 'Owns a zone across multiple regions.',          parent_id: 'role-md', position: 1, color: '#3B82F6', permissions: ['crm.*', 'analytics.*'],      permissions_write: ['crm.*'],        assigned_cities: ['Mumbai', 'Pune'],  created_at: _rnow, updated_at: _rnow, user_count: 3 },
  { id: 'role-rm',    org_id: 'demo-org-999', client_id: null, name: 'Regional Manager',        description: 'Owns a region — supervises branches.',          parent_id: 'role-zm', position: 2, color: '#8B5CF6', permissions: ['crm.read', 'crm.deals.write'], permissions_write: ['crm.deals.write'], assigned_cities: ['Bengaluru'],     created_at: _rnow, updated_at: _rnow, user_count: 6 },
  { id: 'role-bm',    org_id: 'demo-org-999', client_id: null, name: 'Branch Manager',          description: 'Runs a branch — supervises sales managers.',    parent_id: 'role-rm', position: 3, color: '#F59E0B', permissions: ['crm.read', 'crm.leads.write'], permissions_write: ['crm.leads.write'], assigned_cities: ['Hyderabad'],     created_at: _rnow, updated_at: _rnow, user_count: 14 },
  { id: 'role-sm',    org_id: 'demo-org-999', client_id: null, name: 'Sales Manager',           description: 'Leads a team of advisors.',                     parent_id: 'role-bm', position: 4, color: '#14B8A6', permissions: ['crm.read', 'crm.leads.write'], permissions_write: [],               assigned_cities: ['Delhi'],           created_at: _rnow, updated_at: _rnow, user_count: 28 },
  { id: 'role-adv',   org_id: 'demo-org-999', client_id: null, name: 'Insurance Advisor',       description: 'On-ground advisor — prospects, KYC, renewals.', parent_id: 'role-sm', position: 5, color: '#10B981', permissions: ['crm.read', 'crm.leads.create', 'crm.activities.create'], permissions_write: [], assigned_cities: ['Chennai'], created_at: _rnow, updated_at: _rnow, user_count: 120 },
  { id: 'role-banca', org_id: 'demo-org-999', client_id: null, name: 'Bancassurance Partner',   description: 'Bank channel partner sourcing leads.',          parent_id: 'role-zm', position: 6, color: '#94A3B8', permissions: ['crm.leads.read', 'crm.leads.create'], permissions_write: [], assigned_cities: [], created_at: _rnow, updated_at: _rnow, user_count: 8 },
];
const GEN_ROLES = [
  { id: 'demo-role-1', org_id: 'demo-org-999', client_id: null, name: 'Super Admin',       description: 'Full access to every module + settings.',                parent_id: null,          position: 0, color: '#E0282C', permissions: ['*'], permissions_write: ['*'], assigned_cities: [], created_at: _rnow, updated_at: _rnow, user_count: 1 },
  { id: 'demo-role-2', org_id: 'demo-org-999', client_id: null, name: 'Sales Director',    description: 'Owns the entire sales org — pipelines, forecasts, team.', parent_id: 'demo-role-1', position: 1, color: '#3B82F6', permissions: ['crm.*', 'analytics.*'], permissions_write: ['crm.*'], assigned_cities: [], created_at: _rnow, updated_at: _rnow, user_count: 2 },
  { id: 'demo-role-3', org_id: 'demo-org-999', client_id: null, name: 'Regional Manager',  description: 'Owns a region — supervises area managers and FEs.',       parent_id: 'demo-role-2', position: 2, color: '#8B5CF6', permissions: ['crm.read', 'crm.leads.write', 'crm.deals.write'], permissions_write: ['crm.leads.write'], assigned_cities: ['Mumbai', 'Pune'], created_at: _rnow, updated_at: _rnow, user_count: 4 },
  { id: 'demo-role-4', org_id: 'demo-org-999', client_id: null, name: 'Area Manager',      description: 'Owns a beat / cluster — supervises 5-10 FEs.',           parent_id: 'demo-role-3', position: 3, color: '#F59E0B', permissions: ['crm.read', 'crm.leads.write'], permissions_write: [], assigned_cities: ['Bengaluru'], created_at: _rnow, updated_at: _rnow, user_count: 6 },
  { id: 'demo-role-5', org_id: 'demo-org-999', client_id: null, name: 'Field Executive',   description: 'On-ground rep — captures orders, runs visit plans.',     parent_id: 'demo-role-4', position: 4, color: '#10B981', permissions: ['crm.read', 'crm.leads.create', 'crm.activities.create'], permissions_write: [], assigned_cities: ['Delhi', 'Chennai'], created_at: _rnow, updated_at: _rnow, user_count: 24 },
];
function buildRoleTree(roles: ReadonlyArray<{ id: string; parent_id: string | null; [k: string]: unknown }>) {
  const byId: Record<string, any> = {};
  roles.forEach((r) => { byId[r.id] = { ...r, children: [] }; });
  const roots: any[] = [];
  roles.forEach((r) => { if (r.parent_id && byId[r.parent_id]) byId[r.parent_id].children.push(byId[r.id]); else roots.push(byId[r.id]); });
  return roots;
}
const INS_ROLE_USERS: Record<string, Array<{ id: string; name: string; email: string; role: string }>> = {
  'role-md':    [{ id: 'fe-md', name: 'Rajiv Malhotra', email: 'rajiv.malhotra@aviva.demo', role: 'super_admin' }],
  'role-zm':    [{ id: 'fe-zm', name: 'Vikas Bansal',   email: 'vikas.bansal@aviva.demo',   role: 'admin' }],
  'role-rm':    [{ id: 'fe-rm', name: 'Anita Desai',    email: 'anita.desai@aviva.demo',    role: 'admin' }],
  'role-bm':    [{ id: 'fe4',   name: 'Sneha Rao',      email: 'sneha@demo.in',             role: 'supervisor' }],
  'role-sm':    [{ id: 'fe3',   name: 'Rahul Verma',    email: 'rahul@demo.in',             role: 'executive' }],
  'role-adv':   [{ id: 'fe1', name: 'Arjun Sharma', email: 'arjun@demo.in', role: 'executive' }, { id: 'fe2', name: 'Priya Patel', email: 'priya@demo.in', role: 'executive' }, { id: 'fe5', name: 'Amit Singh', email: 'amit@demo.in', role: 'executive' }],
  'role-banca': [{ id: 'fe-banca', name: 'Sunita Menon', email: 'sunita.menon@policybazaar.demo', role: 'executive' }],
};

const PHARMA_ROLES = [
  { id: 'role-ch',  org_id: 'demo-org-999', client_id: null, name: 'Country Head',                description: 'Heads Eli Lilly India operations.',                       parent_id: null,      position: 0, color: '#E0282C', permissions: ['*'],                              permissions_write: ['*'],            assigned_cities: [],                  created_at: _rnow, updated_at: _rnow, user_count: 1 },
  { id: 'role-nsm', org_id: 'demo-org-999', client_id: null, name: 'National Sales Manager',      description: 'Owns the national sales org and forecasts.',              parent_id: 'role-ch', position: 1, color: '#3B82F6', permissions: ['crm.*', 'analytics.*'],            permissions_write: ['crm.*'],        assigned_cities: [],                  created_at: _rnow, updated_at: _rnow, user_count: 2 },
  { id: 'role-zsm', org_id: 'demo-org-999', client_id: null, name: 'Zonal Sales Manager',         description: 'Owns a zone (West/South/North/East).',                    parent_id: 'role-nsm', position: 2, color: '#8B5CF6', permissions: ['crm.read', 'crm.deals.write'],     permissions_write: ['crm.deals.write'], assigned_cities: ['Mumbai', 'Pune'],  created_at: _rnow, updated_at: _rnow, user_count: 4 },
  { id: 'role-rsm', org_id: 'demo-org-999', client_id: null, name: 'Regional Sales Manager',      description: 'Owns a region — supervises ASMs.',                        parent_id: 'role-zsm', position: 3, color: '#F59E0B', permissions: ['crm.read', 'crm.leads.write'],     permissions_write: ['crm.leads.write'], assigned_cities: ['Bengaluru'],     created_at: _rnow, updated_at: _rnow, user_count: 8 },
  { id: 'role-asm', org_id: 'demo-org-999', client_id: null, name: 'Area Sales Manager',          description: 'Leads a team of MRs in a sub-region.',                    parent_id: 'role-rsm', position: 4, color: '#14B8A6', permissions: ['crm.read', 'crm.leads.write'],     permissions_write: [],               assigned_cities: ['Delhi'],          created_at: _rnow, updated_at: _rnow, user_count: 18 },
  { id: 'role-mr',  org_id: 'demo-org-999', client_id: null, name: 'Medical Representative (MR)', description: 'On-ground MR — detailing, sampling, CME outreach to HCPs.',parent_id: 'role-asm', position: 5, color: '#10B981', permissions: ['crm.read', 'crm.leads.create', 'crm.activities.create'], permissions_write: [], assigned_cities: ['Chennai'], created_at: _rnow, updated_at: _rnow, user_count: 142 },
  { id: 'role-kam', org_id: 'demo-org-999', client_id: null, name: 'Key Account Manager (Institutional)', description: 'Owns hospital chains and government tenders.', parent_id: 'role-zsm', position: 6, color: '#94A3B8', permissions: ['crm.deals.read', 'crm.deals.write'], permissions_write: ['crm.deals.write'], assigned_cities: [], created_at: _rnow, updated_at: _rnow, user_count: 6 },
];

const PHARMA_ROLE_USERS: Record<string, Array<{ id: string; name: string; email: string; role: string }>> = {
  'role-ch':  [{ id: 'fe-ch', name: 'Rajiv Malhotra', email: 'rajiv.malhotra@lilly.demo', role: 'super_admin' }],
  'role-nsm': [{ id: 'fe-nm', name: 'Vikas Bansal',   email: 'vikas.bansal@lilly.demo',   role: 'admin' }],
  'role-zsm': [{ id: 'fe-zm', name: 'Anita Desai',    email: 'anita.desai@lilly.demo',    role: 'admin' }],
  'role-rsm': [{ id: 'fe4',   name: 'Sneha Rao',      email: 'sneha@demo.in',             role: 'supervisor' }],
  'role-asm': [{ id: 'fe3',   name: 'Rahul Verma',    email: 'rahul@demo.in',             role: 'executive' }],
  'role-mr':  [{ id: 'fe1', name: 'Arjun Sharma', email: 'arjun@demo.in', role: 'executive' }, { id: 'fe2', name: 'Priya Patel', email: 'priya@demo.in', role: 'executive' }, { id: 'fe5', name: 'Amit Singh', email: 'amit@demo.in', role: 'executive' }],
  'role-kam': [{ id: 'fe-kam', name: 'Sunita Menon', email: 'sunita.menon@apollopharmacy.demo', role: 'executive' }],
};

const DIST_BRANDS = [
  { id: 'demo-brand-1', name: 'HUL',       code: 'HUL',  is_active: true,  created_at: new Date(Date.now() - 200*86400000).toISOString() },
  { id: 'demo-brand-2', name: 'ITC',       code: 'ITC',  is_active: true,  created_at: new Date(Date.now() - 180*86400000).toISOString() },
  { id: 'demo-brand-3', name: 'Nestle',    code: 'NEST', is_active: true,  created_at: new Date(Date.now() - 160*86400000).toISOString() },
  { id: 'demo-brand-4', name: 'Tata Consumer', code: 'TATA', is_active: true, created_at: new Date(Date.now() - 140*86400000).toISOString() },
  { id: 'demo-brand-5', name: 'Britannia', code: 'BRIT', is_active: true,  created_at: new Date(Date.now() - 120*86400000).toISOString() },
  { id: 'demo-brand-6', name: 'Parle',     code: 'PARL', is_active: true,  created_at: new Date(Date.now() - 100*86400000).toISOString() },
  { id: 'demo-brand-7', name: 'Marico',    code: 'MAR',  is_active: true,  created_at: new Date(Date.now() -  80*86400000).toISOString() },
  { id: 'demo-brand-8', name: 'Dabur',     code: 'DAB',  is_active: true,  created_at: new Date(Date.now() -  60*86400000).toISOString() },
];

const DIST_DISTRIBUTORS = [
  { id: 'demo-dist-1',  name: 'Mahalakshmi Trading Co',    code: 'MAH-MUM-01', legal_name: 'Mahalakshmi Trading Company Pvt Ltd', gstin: '27AABCM1234M1ZQ', state_code: '27', pan: 'AABCM1234M', region: 'West', customer_class: 'super_stockist', credit_limit:  4500000, payment_terms_days: 30, is_active: true, place_of_supply: '27', created_at: new Date(Date.now() - 220*86400000).toISOString() },
  { id: 'demo-dist-2',  name: 'Bengaluru Wholesale Hub',   code: 'BWH-BLR-02', legal_name: 'BWH Distributors LLP',                gstin: '29ABCDE5678F1ZR', state_code: '29', pan: 'ABCDE5678F', region: 'South', customer_class: 'distributor',   credit_limit:  3200000, payment_terms_days: 21, is_active: true, place_of_supply: '29', created_at: new Date(Date.now() - 200*86400000).toISOString() },
  { id: 'demo-dist-3',  name: 'North Delhi Distributors',  code: 'NDD-DEL-03', legal_name: 'North Delhi Distributors',             gstin: '07GHIJK9012L1ZS', state_code: '07', pan: 'GHIJK9012L', region: 'North', customer_class: 'distributor',   credit_limit:  2800000, payment_terms_days: 30, is_active: true, place_of_supply: '07', created_at: new Date(Date.now() - 180*86400000).toISOString() },
  { id: 'demo-dist-4',  name: 'Coromandel Sales',          code: 'COR-CHE-04', legal_name: 'Coromandel Sales (P) Ltd',             gstin: '33MNOPQ3456R1ZT', state_code: '33', pan: 'MNOPQ3456R', region: 'South', customer_class: 'distributor',   credit_limit:  2100000, payment_terms_days: 15, is_active: true, place_of_supply: '33', created_at: new Date(Date.now() - 160*86400000).toISOString() },
  { id: 'demo-dist-5',  name: 'Hyderabad Bulk Foods',      code: 'HBF-HYD-05', legal_name: 'Hyderabad Bulk Foods Pvt Ltd',         gstin: '36UVWXY7890Z1ZU', state_code: '36', pan: 'UVWXY7890Z', region: 'South', customer_class: 'wholesaler',    credit_limit:  1800000, payment_terms_days: 21, is_active: true, place_of_supply: '36', created_at: new Date(Date.now() - 140*86400000).toISOString() },
  { id: 'demo-dist-6',  name: 'Pune Modern Trade Co',      code: 'PMT-PUN-06', legal_name: 'Pune Modern Trade Co',                 gstin: '27ABCDE1234F2ZV', state_code: '27', pan: 'ABCDE1234F', region: 'West',  customer_class: 'distributor',   credit_limit:  2400000, payment_terms_days: 30, is_active: true, place_of_supply: '27', created_at: new Date(Date.now() - 120*86400000).toISOString() },
  { id: 'demo-dist-7',  name: 'Gujarat Stockists',         code: 'GUJ-AHD-07', legal_name: 'Gujarat Stockists & Distributors',     gstin: '24LMNOP5678Q1ZW', state_code: '24', pan: 'LMNOP5678Q', region: 'West',  customer_class: 'super_stockist',credit_limit:  3800000, payment_terms_days: 30, is_active: true, place_of_supply: '24', created_at: new Date(Date.now() - 100*86400000).toISOString() },
  { id: 'demo-dist-8',  name: 'Bengal Provisions',         code: 'BEN-KOL-08', legal_name: 'Bengal Provisions (Howrah)',           gstin: '19RSTUV9012W1ZX', state_code: '19', pan: 'RSTUV9012W', region: 'East',  customer_class: 'wholesaler',    credit_limit:  1450000, payment_terms_days: 15, is_active: true, place_of_supply: '19', created_at: new Date(Date.now() -  80*86400000).toISOString() },
  { id: 'demo-dist-9',  name: 'Rajasthan FMCG Hub',        code: 'RAJ-JAI-09', legal_name: 'Rajasthan FMCG Hub',                   gstin: '08XYZAB3456C1ZY', state_code: '08', pan: 'XYZAB3456C', region: 'North', customer_class: 'distributor',   credit_limit:  1900000, payment_terms_days: 30, is_active: true, place_of_supply: '08', created_at: new Date(Date.now() -  60*86400000).toISOString() },
  { id: 'demo-dist-10', name: 'Kerala Coastal Trade',      code: 'KER-KOC-10', legal_name: 'Kerala Coastal Trade Co',              gstin: '32DEFGH7890I1ZZ', state_code: '32', pan: 'DEFGH7890I', region: 'South', customer_class: 'wholesaler',    credit_limit:  1250000, payment_terms_days: 21, is_active: true, place_of_supply: '32', created_at: new Date(Date.now() -  40*86400000).toISOString() },
];

const DIST_PRICE_LISTS = [
  { id: 'demo-pl-1', name: 'Standard Wholesale Q3 2026',  code: 'STD-Q3-26',    status: 'active',   currency: 'INR', valid_from: new Date(Date.now() -  90*86400000).toISOString().slice(0,10), valid_to: new Date(Date.now() +  30*86400000).toISOString().slice(0,10), item_count: 142, created_at: new Date(Date.now() - 100*86400000).toISOString() },
  { id: 'demo-pl-2', name: 'Festive Premium Tier-1',      code: 'FEST-T1-26',   status: 'active',   currency: 'INR', valid_from: new Date(Date.now() -  60*86400000).toISOString().slice(0,10), valid_to: new Date(Date.now() +  20*86400000).toISOString().slice(0,10), item_count:  88, created_at: new Date(Date.now() -  70*86400000).toISOString() },
  { id: 'demo-pl-3', name: 'Tier-2 Towns Discount',       code: 'T2-DISC-26',   status: 'active',   currency: 'INR', valid_from: new Date(Date.now() -  30*86400000).toISOString().slice(0,10), valid_to: new Date(Date.now() +  60*86400000).toISOString().slice(0,10), item_count: 104, created_at: new Date(Date.now() -  35*86400000).toISOString() },
  { id: 'demo-pl-4', name: 'Modern Trade Special',        code: 'MT-SPL-25',    status: 'draft',    currency: 'INR', valid_from: new Date(Date.now() +   5*86400000).toISOString().slice(0,10), valid_to: new Date(Date.now() +  95*86400000).toISOString().slice(0,10), item_count:  62, created_at: new Date(Date.now() -  10*86400000).toISOString() },
];

const DIST_ORDERS = (() => {
  const statuses = ['draft', 'approved', 'approved', 'approved', 'cancelled', 'approved'] as const;
  return Array.from({ length: 14 }, (_, i) => {
    const status = statuses[i % statuses.length];
    const dist = DIST_DISTRIBUTORS[i % DIST_DISTRIBUTORS.length];
    const amount = 84000 + (i * 18500) + Math.round(Math.random() * 25000);
    return {
      id: `demo-dorder-${i + 1}`,
      order_no: `SO-2026-${String(1042 + i).padStart(5, '0')}`,
      distributor_id: dist.id,
      distributor_name: dist.name,
      distributor_code: dist.code,
      status,
      currency: 'INR',
      total_amount: amount,
      tax_amount: Math.round(amount * 0.18),
      grand_total: Math.round(amount * 1.18),
      item_count: 4 + (i % 7),
      placed_at: new Date(Date.now() - (i + 1) * 86400000).toISOString(),
      approved_at: status === 'approved' ? new Date(Date.now() - i * 86400000).toISOString() : null,
      cancelled_reason: status === 'cancelled' ? 'Distributor requested change' : null,
      created_by: 'demo-user-id',
      created_at: new Date(Date.now() - (i + 1) * 86400000).toISOString(),
    };
  });
})();

const DIST_INVOICES = (() => {
  const approved = DIST_ORDERS.filter(o => o.status === 'approved');
  return approved.map((o, i) => ({
    id: `demo-inv-${i + 1}`,
    invoice_no: `INV-FY26-${String(8210 + i).padStart(6, '0')}`,
    order_id: o.id,
    order_no: o.order_no,
    distributor_id: o.distributor_id,
    distributor_name: o.distributor_name,
    distributor_code: o.distributor_code,
    invoice_date: new Date(Date.now() - (i * 4 + 2) * 86400000).toISOString().slice(0, 10),
    due_date: new Date(Date.now() - (i * 4 + 2) * 86400000 + 30 * 86400000).toISOString().slice(0, 10),
    sub_total: o.total_amount,
    tax_amount: o.tax_amount,
    grand_total: o.grand_total,
    status: i < 2 ? 'cancelled' : (i < 4 ? 'partial' : (i < 7 ? 'paid' : 'open')),
    paid_amount: i < 2 ? 0 : (i < 4 ? Math.round(o.grand_total * 0.5) : (i < 7 ? o.grand_total : 0)),
    balance: i < 2 ? 0 : (i < 4 ? Math.round(o.grand_total * 0.5) : (i < 7 ? 0 : o.grand_total)),
    currency: 'INR',
    place_of_supply: '27',
    eway_bill_no: i % 3 === 0 ? `EWB${String(880011001234 + i).slice(-12)}` : null,
    created_at: new Date(Date.now() - (i * 4 + 2) * 86400000).toISOString(),
  }));
})();

const DIST_DISPATCHES = (() => {
  return DIST_INVOICES.slice(0, 8).map((inv, i) => ({
    id: `demo-disp-${i + 1}`,
    dispatch_no: `DSP-${String(2026101 + i).padStart(7, '0')}`,
    invoice_id: inv.id,
    invoice_no: inv.invoice_no,
    distributor_id: inv.distributor_id,
    distributor_name: inv.distributor_name,
    vehicle_no: ['MH-12-AB-3421', 'KA-05-CD-7890', 'DL-04-EF-2341', 'TN-22-GH-9012', 'TS-09-IJ-1122', 'GJ-01-KL-3344', 'WB-19-MN-5566', 'RJ-14-OP-7788'][i],
    transporter: ['TCI Express', 'Safexpress', 'Delhivery B2B', 'Gati', 'V-Trans', 'TCI Express', 'Safexpress', 'Gati'][i],
    eway_bill_no: `EWB${String(880011002000 + i * 7).slice(-12)}`,
    status: i < 2 ? 'dispatched' : (i < 6 ? 'in_transit' : 'delivered'),
    dispatched_at: new Date(Date.now() - (i * 2 + 1) * 86400000).toISOString(),
    expected_delivery: new Date(Date.now() + (8 - i) * 86400000).toISOString().slice(0, 10),
    created_at: new Date(Date.now() - (i * 2 + 1) * 86400000).toISOString(),
  }));
})();

const DIST_PAYMENTS = Array.from({ length: 16 }, (_, i) => {
  const dist = DIST_DISTRIBUTORS[i % DIST_DISTRIBUTORS.length];
  const amount = 125000 + (i * 47500) + Math.round(Math.random() * 35000);
  return {
    id: `demo-pay-${i + 1}`,
    payment_no: `PMT-${String(50101 + i).padStart(6, '0')}`,
    distributor_id: dist.id,
    distributor_name: dist.name,
    distributor_code: dist.code,
    method: (['UPI', 'NEFT', 'Cheque', 'RTGS', 'NEFT', 'UPI'] as const)[i % 6],
    reference_no: ['UTR' + (240511000000 + i * 1234).toString(), 'CHK-' + (220011 + i).toString(), 'NEFT' + (i + 1).toString().padStart(8, '0')][i % 3],
    amount,
    received_at: new Date(Date.now() - (i + 1) * 86400000).toISOString(),
    status: 'cleared',
    notes: i % 4 === 0 ? 'Against multiple invoices' : null,
    created_at: new Date(Date.now() - (i + 1) * 86400000).toISOString(),
  };
});

const DIST_RETURNS = [
  { id: 'demo-ret-1', return_no: 'RET-26-0014', distributor_id: 'demo-dist-2', distributor_name: 'Bengaluru Wholesale Hub',  invoice_no: 'INV-FY26-008212', reason: 'Damaged in transit',     value: 12450, status: 'approved', created_at: new Date(Date.now() - 6*86400000).toISOString() },
  { id: 'demo-ret-2', return_no: 'RET-26-0015', distributor_id: 'demo-dist-5', distributor_name: 'Hyderabad Bulk Foods',      invoice_no: 'INV-FY26-008215', reason: 'Wrong item shipped',     value:  8200, status: 'approved', created_at: new Date(Date.now() - 4*86400000).toISOString() },
  { id: 'demo-ret-3', return_no: 'RET-26-0016', distributor_id: 'demo-dist-1', distributor_name: 'Mahalakshmi Trading Co',    invoice_no: 'INV-FY26-008210', reason: 'Near expiry',            value: 18750, status: 'pending',  created_at: new Date(Date.now() - 2*86400000).toISOString() },
  { id: 'demo-ret-4', return_no: 'RET-26-0017', distributor_id: 'demo-dist-8', distributor_name: 'Bengal Provisions',          invoice_no: 'INV-FY26-008218', reason: 'Quality complaint',       value:  5100, status: 'rejected', rejected_reason: 'Outside return window', created_at: new Date(Date.now() - 9*86400000).toISOString() },
  { id: 'demo-ret-5', return_no: 'RET-26-0018', distributor_id: 'demo-dist-3', distributor_name: 'North Delhi Distributors',   invoice_no: 'INV-FY26-008214', reason: 'Distributor overstocked', value: 24300, status: 'pending',  created_at: new Date(Date.now() - 1*86400000).toISOString() },
];

const DIST_AGEING = DIST_DISTRIBUTORS.slice(0, 8).map((d, i) => {
  const current = 75000 + i * 22000;
  const b30 = i % 3 === 0 ? 45000 + i * 8500 : 0;
  const b60 = i % 4 === 1 ? 28000 + i * 4500 : 0;
  const b90 = i % 5 === 2 ? 15000 + i * 3200 : 0;
  const b90p = i === 4 ? 32000 : 0;
  return {
    distributor_id: d.id,
    distributor_name: d.name,
    distributor_code: d.code,
    current,
    bucket_1_30: b30,
    bucket_31_60: b60,
    bucket_61_90: b90,
    bucket_90_plus: b90p,
    total_outstanding: current + b30 + b60 + b90 + b90p,
    credit_limit: d.credit_limit,
    available_credit: Math.max(0, d.credit_limit - (current + b30 + b60 + b90 + b90p)),
  };
});

const DIST_SCHEMES = [
  { id: 'demo-sch-1', name: 'Buy 10 Cases + Get 1 Free — Maggi Noodles', code: 'BUYXGETY-MAG-26', scheme_type: 'buy_x_get_y', brand: 'Nestle', start_date: new Date(Date.now() - 14*86400000).toISOString().slice(0,10), end_date: new Date(Date.now() + 16*86400000).toISOString().slice(0,10), status: 'active', applies_to: 'all_distributors',  uses: 84, created_at: new Date(Date.now() - 20*86400000).toISOString() },
  { id: 'demo-sch-2', name: 'Diwali ₹50/Case Slab — Cookies',            code: 'SLAB-DIW-26',    scheme_type: 'slab_discount', brand: 'Britannia', start_date: new Date(Date.now() - 30*86400000).toISOString().slice(0,10), end_date: new Date(Date.now() +  5*86400000).toISOString().slice(0,10), status: 'active', applies_to: 'super_stockist',   uses: 31, created_at: new Date(Date.now() - 35*86400000).toISOString() },
  { id: 'demo-sch-3', name: '5% Trade Discount — Tea',                   code: 'PCT-TEA-26',     scheme_type: 'percentage', brand: 'Tata Consumer', start_date: new Date(Date.now() - 60*86400000).toISOString().slice(0,10), end_date: new Date(Date.now() - 10*86400000).toISOString().slice(0,10), status: 'expired', applies_to: 'all_distributors', uses: 142, created_at: new Date(Date.now() - 65*86400000).toISOString() },
  { id: 'demo-sch-4', name: 'Q4 Volume Bonus — Cooking Oil',             code: 'VOL-OIL-26',     scheme_type: 'volume_bonus', brand: 'Marico',     start_date: new Date(Date.now() +  3*86400000).toISOString().slice(0,10), end_date: new Date(Date.now() + 93*86400000).toISOString().slice(0,10), status: 'upcoming',applies_to: 'distributor',      uses: 0,   created_at: new Date(Date.now() -  5*86400000).toISOString() },
  { id: 'demo-sch-5', name: 'Festive Combo Pack — Surf + Lifebuoy',      code: 'COMBO-FEST-26',  scheme_type: 'combo',        brand: 'HUL',        start_date: new Date(Date.now() - 21*86400000).toISOString().slice(0,10), end_date: new Date(Date.now() + 14*86400000).toISOString().slice(0,10), status: 'active', applies_to: 'wholesaler',       uses: 47, created_at: new Date(Date.now() - 25*86400000).toISOString() },
];

const DIST_GSTIN_STATES = [
  { code: '27', name: 'Maharashtra' }, { code: '29', name: 'Karnataka' }, { code: '07', name: 'Delhi' },
  { code: '33', name: 'Tamil Nadu' }, { code: '36', name: 'Telangana' }, { code: '24', name: 'Gujarat' },
  { code: '19', name: 'West Bengal' }, { code: '08', name: 'Rajasthan' }, { code: '32', name: 'Kerala' },
  { code: '06', name: 'Haryana' }, { code: '09', name: 'Uttar Pradesh' }, { code: '23', name: 'Madhya Pradesh' },
];

const DIST_AGEING_SUMMARY = (() => {
  const tot = DIST_AGEING.reduce((s, r) => ({
    current: s.current + r.current, b30: s.b30 + r.bucket_1_30,
    b60: s.b60 + r.bucket_31_60, b90: s.b90 + r.bucket_61_90, b90p: s.b90p + r.bucket_90_plus,
  }), { current: 0, b30: 0, b60: 0, b90: 0, b90p: 0 });
  return {
    total_outstanding: tot.current + tot.b30 + tot.b60 + tot.b90 + tot.b90p,
    buckets: { '0_30': tot.current + tot.b30, '31_60': tot.b60, '61_90': tot.b90, '90_plus': tot.b90p },
  };
})();

const DIST_LEDGER_ENTRIES = (() => {
  type Row = { id: string; posted_at: string; entry_type: string; ref_table: string; ref_id: string; dr: number; cr: number; running_balance: number; notes: string };
  const rows: Row[] = [];
  let bal = 0;
  for (let i = 0; i < 22; i++) {
    const isInvoice = i % 3 !== 2;
    const amount = isInvoice ? 180000 + (i * 24500) : 120000 + (i * 18500);
    if (isInvoice) bal += amount; else bal -= amount;
    rows.push({
      id: `demo-led-${i + 1}`,
      posted_at: new Date(Date.now() - (22 - i) * 86400000).toISOString(),
      entry_type: isInvoice ? 'invoice' : 'payment',
      ref_table: isInvoice ? 'invoices' : 'payments',
      ref_id: isInvoice ? `demo-inv-${(i % 8) + 1}` : `demo-pay-${(i % 16) + 1}`,
      dr: isInvoice ? amount : 0,
      cr: isInvoice ? 0 : amount,
      running_balance: bal,
      notes: isInvoice ? 'Invoice raised' : 'Payment received against open invoices',
    });
  }
  return rows.reverse();
})();

const DIST_SECONDARY_FEED = Array.from({ length: 14 }, (_, i) => {
  const sources = ['manual', 'estimated', 'qr'] as const;
  const periodEnd = new Date(Date.now() - (i + 1) * 86400000);
  const periodStart = new Date(periodEnd.getTime() - 6 * 86400000);
  return {
    id: `demo-secsale-${i + 1}`,
    outlet_id: `demo-outlet-${String(1000 + i).padEnd(8, '0')}-aaaa-bbbb-cccc-${String(i).padStart(12, '0')}`,
    sku_id:    `demo-sku-${String(2000 + (i % 8)).padEnd(7, '0')}-dddd-eeee-ffff-${String(i % 8).padStart(12, '0')}`,
    qty: 6 + (i % 12),
    period_start: periodStart.toISOString().slice(0, 10),
    period_end:   periodEnd.toISOString().slice(0, 10),
    source: sources[i % sources.length],
    notes: ([
      'Captured at Sharma Kirana, Mumbai', 'QR-scanned at Anand General Store, Bengaluru',
      'Estimated based on visible stock at Modern Mart, Delhi', 'Captured at Quick Stop, Chennai',
      'Padma Stores Hyderabad — bill 70014', 'Sai Provisions Pune — bill 70015',
      'Maharaja Bazaar Ahmedabad — bill 70016', null,
    ] as Array<string | null>)[i % 8],
    created_at: new Date(Date.now() - (i + 1) * 86400000).toISOString(),
  };
});

// ── Last-mile (Phase 1) demo data ─────────────────────────────────
// Reuse a small set of stable retailer / distributor / sku ids so the
// "Top retailers" leaderboard on the overview has a meaningful cluster
// instead of a flat sea of one-off ids. Mock data deliberately spans
// every captured_by / registered_via value so the channel-mix bars on
// the overview render populated by default.

const DEMO_LAST_MILE_RETAILERS = [
  'demo-retailer-acme-tyres-mumbai',
  'demo-retailer-shantipur-motors-pune',
  'demo-retailer-roadway-tyres-hyderabad',
  'demo-retailer-grand-auto-bengaluru',
  'demo-retailer-popular-tyres-delhi',
];
const DEMO_LAST_MILE_DISTRIBUTORS = [
  'demo-distributor-coastal-west',
  'demo-distributor-deccan-south',
  'demo-distributor-northern-hub',
];
const DEMO_LAST_MILE_SKUS = [
  'demo-sku-tyre-145-80-r13',
  'demo-sku-tyre-185-65-r15',
  'demo-sku-tyre-205-55-r16',
  'demo-sku-tyre-235-65-r17',
];
const DEMO_LAST_MILE_CONSUMERS = [
  { name: 'Rohit Sharma',  phone: '9876543210', email: 'rohit@example.com',  vehicle: 'MH 02 AB 4521' },
  { name: 'Anita Iyer',    phone: '9123456780', email: null,                  vehicle: 'KA 03 CD 1812' },
  { name: 'Vikram Rao',    phone: '9988776655', email: 'vikram@example.com', vehicle: 'TS 09 EF 9087' },
  { name: 'Priya Menon',   phone: '9012345678', email: null,                  vehicle: 'TN 22 GH 3344' },
  { name: 'Sandeep Bhat',  phone: '9876123456', email: 'sandeep@example.com', vehicle: 'MH 14 JK 5566' },
  { name: 'Meera Verma',   phone: '8800123456', email: null,                  vehicle: 'DL 03 LM 7788' },
  { name: 'Arjun Pillai',  phone: '7011223344', email: null,                  vehicle: 'KL 07 NO 9912' },
  { name: 'Kavya Reddy',   phone: '8908765432', email: null,                  vehicle: 'AP 16 PQ 6677' },
];

const DIST_TERTIARY_FEED = (() => {
  const captureMethods = [
    'consumer_self', 'retailer_app', 'fe_visit',
    'whatsapp_bot', 'ocr_invoice', 'mechanic_install', 'integration',
  ] as const;
  return Array.from({ length: 22 }, (_, i) => {
    const consumer = DEMO_LAST_MILE_CONSUMERS[i % DEMO_LAST_MILE_CONSUMERS.length];
    const retailer = DEMO_LAST_MILE_RETAILERS[i % DEMO_LAST_MILE_RETAILERS.length];
    const distributor = DEMO_LAST_MILE_DISTRIBUTORS[i % DEMO_LAST_MILE_DISTRIBUTORS.length];
    const sku = DEMO_LAST_MILE_SKUS[i % DEMO_LAST_MILE_SKUS.length];
    const captured_by = captureMethods[i % captureMethods.length];
    const qty = 1 + (i % 4);
    const unit_price = 3800 + (i % 5) * 450;
    return {
      id: `demo-tertiary-${i + 1}`,
      retailer_id: retailer,
      distributor_id: distributor,
      sku_id: sku,
      serial_id: i % 3 === 0 ? null : `demo-serial-${i + 1}`,
      consumer_phone: consumer.phone,
      consumer_name: consumer.name,
      consumer_email: consumer.email,
      vehicle_reg: consumer.vehicle,
      qty,
      unit_price,
      discount: i % 4 === 0 ? 200 : 0,
      total: qty * unit_price - (i % 4 === 0 ? 200 : 0),
      sold_at: new Date(Date.now() - (i + 1) * 86400000).toISOString(),
      captured_by,
      captured_user_id: 'demo-user-999',
      referrer_id: captured_by === 'mechanic_install' ? `demo-mechanic-${(i % 3) + 1}` : null,
      evidence_url: captured_by === 'ocr_invoice' ? 'https://example.com/demo-bill.jpg' : null,
      notes: captured_by === 'fe_visit'
        ? 'Captured during dealer audit visit'
        : captured_by === 'mechanic_install'
          ? 'Installed at Sharma Tyre Works'
          : null,
      verified_at: i % 5 === 0 ? new Date(Date.now() - i * 43200000).toISOString() : null,
      verified_by: i % 5 === 0 ? 'demo-supervisor-1' : null,
      created_at: new Date(Date.now() - (i + 1) * 86400000).toISOString(),
      updated_at: new Date(Date.now() - (i + 1) * 86400000).toISOString(),
    };
  });
})();

const DIST_CONSUMER_REGISTRATIONS = (() => {
  const channels = ['whatsapp', 'app', 'dealer', 'cashback_form', 'sms', 'webform'] as const;
  return Array.from({ length: 18 }, (_, i) => {
    const consumer = DEMO_LAST_MILE_CONSUMERS[i % DEMO_LAST_MILE_CONSUMERS.length];
    const retailer = DEMO_LAST_MILE_RETAILERS[i % DEMO_LAST_MILE_RETAILERS.length];
    const sku = DEMO_LAST_MILE_SKUS[i % DEMO_LAST_MILE_SKUS.length];
    const channel = channels[i % channels.length];
    return {
      id: `demo-consumer-reg-${i + 1}`,
      serial_id: i % 4 === 0 ? null : `demo-serial-${i + 1}`,
      serial_text: i % 4 === 0 ? null : `DOT-${1000 + i}-${20 + (i % 8)}24`,
      sku_id: sku,
      retailer_id: retailer,
      consumer_phone: consumer.phone,
      consumer_name: consumer.name,
      consumer_email: consumer.email,
      vehicle_reg: consumer.vehicle,
      registered_via: channel,
      cashback_amount: channel === 'cashback_form' ? 100 : (channel === 'whatsapp' ? 50 : 0),
      cashback_paid_at: channel === 'cashback_form' ? new Date(Date.now() - i * 86400000).toISOString() : null,
      evidence_url: channel === 'cashback_form' ? 'https://example.com/demo-bill.jpg' : null,
      tertiary_sale_id: `demo-tertiary-${i + 1}`,
      // Pretend every registration auto-created a lead so the "Leads
      // auto-created" KPI on the overview is non-zero out of the box.
      lead_id: `demo-lead-cr-${i + 1}`,
      registered_at: new Date(Date.now() - (i + 1) * 86400000).toISOString(),
      created_at:    new Date(Date.now() - (i + 1) * 86400000).toISOString(),
    };
  });
})();

const SECURITY_ALERTS = (() => {
  const users = [
    { id: 'demo-fe-1', name: 'Arjun Sharma',   employee_id: 'FE-1042', role: 'executive',  zones: { name: 'Mumbai West' } },
    { id: 'demo-fe-2', name: 'Priya Patel',    employee_id: 'FE-1051', role: 'executive',  zones: { name: 'Bangalore North' } },
    { id: 'demo-fe-3', name: 'Rahul Verma',    employee_id: 'FE-1063', role: 'supervisor', zones: { name: 'Delhi Central' } },
    { id: 'demo-fe-4', name: 'Sneha Rao',      employee_id: 'FE-1078', role: 'executive',  zones: { name: 'Chennai South' } },
    { id: 'demo-fe-5', name: 'Amit Singh',     employee_id: 'FE-1085', role: 'executive',  zones: { name: 'Hyderabad East' } },
    { id: 'demo-fe-6', name: 'Karthik Pillai', employee_id: 'FE-1092', role: 'executive',  zones: { name: 'Pune Central' } },
  ];
  const actions = ['ATTENDANCE_CHECKIN', 'FORM_SUBMIT', 'VISIT_CHECKIN', 'ATTENDANCE_CHECKOUT', 'PHOTO_UPLOAD'];
  const out: Array<{ id: string; type: 'MOCK_LOCATION' | 'VPN_DETECTED'; action: string; lat: number | null; lng: number | null; created_at: string; user: typeof users[number] }> = [];
  const cities: Array<[number, number]> = [
    [19.0760, 72.8777], [12.9716, 77.5946], [28.6139, 77.2090], [13.0827, 80.2707],
    [17.3850, 78.4867], [18.5204, 73.8567], [22.5726, 88.3639], [26.9124, 75.7873],
  ];
  for (let i = 0; i < 8; i++) {
    const isVpn = i % 3 === 0;
    const u = users[i % users.length];
    const c = cities[i % cities.length];
    out.push({
      id: `demo-sec-${i + 1}`,
      type: isVpn ? 'VPN_DETECTED' : 'MOCK_LOCATION',
      action: actions[i % actions.length],
      lat: isVpn ? null : c[0] + (Math.random() - 0.5) * 0.02,
      lng: isVpn ? null : c[1] + (Math.random() - 0.5) * 0.02,
      created_at: new Date(Date.now() - i * 86400000 * 1.25).toISOString(),
      user: u,
    });
  }
  return out;
})();

const ROUTE_PLANS = (() => {
  const fes = [
    { id: 'demo-fe-1', name: 'Arjun Sharma',   employee_id: 'FE-1042', mobile: '+91 98201 11111', zone: 'Mumbai West',      city: 'Mumbai' },
    { id: 'demo-fe-2', name: 'Priya Patel',    employee_id: 'FE-1051', mobile: '+91 98202 22222', zone: 'Bangalore North',  city: 'Bengaluru' },
    { id: 'demo-fe-3', name: 'Rahul Verma',    employee_id: 'FE-1063', mobile: '+91 98203 33333', zone: 'Delhi Central',    city: 'Delhi' },
    { id: 'demo-fe-4', name: 'Sneha Rao',      employee_id: 'FE-1078', mobile: '+91 98204 44444', zone: 'Chennai South',    city: 'Chennai' },
    { id: 'demo-fe-5', name: 'Amit Singh',     employee_id: 'FE-1085', mobile: '+91 98205 55555', zone: 'Hyderabad East',   city: 'Hyderabad' },
    { id: 'demo-fe-6', name: 'Karthik Pillai', employee_id: 'FE-1092', mobile: '+91 98206 66666', zone: 'Pune Central',     city: 'Pune' },
    { id: 'demo-fe-7', name: 'Pooja Joshi',    employee_id: 'FE-1107', mobile: '+91 98207 77777', zone: 'Ahmedabad West',   city: 'Ahmedabad' },
    { id: 'demo-fe-8', name: 'Manish Khanna',  employee_id: 'FE-1118', mobile: '+91 98208 88888', zone: 'Kolkata North',    city: 'Kolkata' },
  ];
  const cityCoords: Record<string, [number, number]> = {
    Mumbai: [19.0760, 72.8777], Bengaluru: [12.9716, 77.5946], Delhi: [28.6139, 77.2090],
    Chennai: [13.0827, 80.2707], Hyderabad: [17.3850, 78.4867], Pune: [18.5204, 73.8567],
    Ahmedabad: [23.0225, 72.5714], Kolkata: [22.5726, 88.3639],
  };
  const storeNames = ['Sharma Kirana', 'Anand General Store', 'Modern Mart', 'Quick Stop', 'Padma Stores', 'Sai Provisions', 'Maharaja Bazaar', 'Vinayak Traders', 'Krishna Foods', 'Lakshmi Mart'];
  const statuses = ['completed', 'in_progress', 'partial', 'pending', 'completed', 'in_progress', 'pending', 'partial', 'completed', 'in_progress'] as const;
  const vehicles = ['2w_petrol', '4w_petrol', '4w_diesel', '2w_ev', '4w_ev', '2w_petrol', 'auto_rickshaw', '4w_petrol', '2w_petrol', 'public_bus'];

  // Permanent demo assignment — a fixed set of outlets that is ALWAYS present
  // for "today", independent of the date-relative generation below (which
  // shifts day to day). This mirrors the backend demo mock's own fixed plan
  // (Arjun Sharma, Bangalore North), so the web route-plan page and the mobile
  // "My Route Plan" show the same stable, permanently-assigned outlets. Bypasses
  // the daily-shifting so the demo is never empty for the current day.
  const _pt = new Date().toISOString().slice(0, 10);
  const PERMANENT_TODAY = {
    id: 'demo-plan-permanent',
    user_id: 'demo-fe-1',
    plan_date: _pt,
    total_outlets: 5,
    visited_outlets: 2,
    missed_outlets: 0,
    completion_pct: 40,
    status: 'partial' as const,
    notes: 'Permanent demo beat — always assigned for today',
    frequency: 'daily',
    territory_label: 'Bangalore North Beat (Demo)',
    fe_name: 'Arjun Sharma',
    fe_employee_id: 'FE-1042',
    fe_mobile: '+91 98201 11111',
    zone_name: 'Bangalore North',
    city_name: 'Bengaluru',
    vehicle_type: '2w_petrol',
    outlets: [
      { id: 'demo-perm-o1', visit_order: 1, target_type: 'order',         target_notes: 'Push festive combo',   target_value: 8500,  status: 'visited', checkin_at: `${_pt}T10:00:00Z`, checkout_at: `${_pt}T10:30:00Z`, order_amount: 6500, actual_duration_min: 28, planned_duration_min: 30, store_id: 'demo-perm-st1', store_name: 'Reliance Fresh - Koramangala',  store_code: 'STR-30001', store_address: '123 Koramangala, Bengaluru',   store_type: 'modern_trade', store_lat: 12.9352, store_lng: 77.6245, store_phone: '+91 98300 10001', store_owner: 'Mr Sharma', zone_name: 'Bangalore North', checkin_distance_m: 12 },
      { id: 'demo-perm-o2', visit_order: 2, target_type: 'merchandising', target_notes: 'Q4 visibility audit',  target_value: 10700, status: 'visited', checkin_at: `${_pt}T11:15:00Z`, checkout_at: `${_pt}T11:50:00Z`, order_amount: 8350, actual_duration_min: 35, planned_duration_min: 30, store_id: 'demo-perm-st2', store_name: 'Big Bazaar - Indiranagar',      store_code: 'STR-30002', store_address: '456 Indiranagar, Bengaluru',    store_type: 'modern_trade', store_lat: 12.9784, store_lng: 77.6408, store_phone: '+91 98300 10002', store_owner: 'Mrs Iyer',  zone_name: 'Bangalore North', checkin_distance_m: 20 },
      { id: 'demo-perm-o3', visit_order: 3, target_type: 'survey',        target_notes: 'Display refresh',       target_value: 12900, status: 'pending', planned_duration_min: 20, store_id: 'demo-perm-st3', store_name: 'Star Market - HSR Layout',      store_code: 'STR-30003', store_address: '789 HSR Layout, Bengaluru',     store_type: 'kirana',       store_lat: 12.9116, store_lng: 77.6389, store_phone: '+91 98300 10003', store_owner: 'Mr Kumar',  zone_name: 'Bangalore North' },
      { id: 'demo-perm-o4', visit_order: 4, target_type: 'collection',    target_notes: 'Collect outstanding',   target_value: 15100, status: 'pending', planned_duration_min: 45, store_id: 'demo-perm-st4', store_name: 'Metro Cash & Carry - Whitefield', store_code: 'STR-30004', store_address: '101 Whitefield, Bengaluru',      store_type: 'wholesaler',   store_lat: 12.9698, store_lng: 77.7500, store_phone: '+91 98300 10004', store_owner: 'Mrs Gupta', zone_name: 'Bangalore North' },
      { id: 'demo-perm-o5', visit_order: 5, target_type: 'order',         target_notes: 'Push festive combo',    target_value: 17300, status: 'pending', planned_duration_min: 30, store_id: 'demo-perm-st5', store_name: "Spencer's - MG Road",           store_code: 'STR-30005', store_address: '202 MG Road, Bengaluru',        store_type: 'modern_trade', store_lat: 12.9757, store_lng: 77.6050, store_phone: '+91 98300 10005', store_owner: 'Mr Pillai', zone_name: 'Bangalore North' },
    ],
  };

  const generated = Array.from({ length: 10 }, (_, i) => {
    const fe = fes[i % fes.length];
    const status = statuses[i];
    const [baseLat, baseLng] = cityCoords[fe.city] ?? [19.0760, 72.8777];
    const total = 4 + (i % 4);
    const visited = status === 'completed' ? total : status === 'in_progress' ? Math.max(1, Math.floor(total / 2)) : status === 'partial' ? Math.max(1, total - 2) : 0;
    const missed = status === 'pending' ? 0 : total - visited;
    const completion = Math.round((visited / total) * 100);
    const planDate = new Date(Date.now() - (i - 2) * 86400000).toISOString().slice(0, 10);

    const outlets = Array.from({ length: total }, (_, j) => {
      const outletStatus = j < visited ? 'visited' : j === visited && status === 'in_progress' ? 'in_progress' : 'pending';
      return {
        id: `demo-stop-${i}-${j}`,
        visit_order: j + 1,
        target_type: ['order', 'survey', 'merchandising', 'collection'][j % 4],
        target_notes: ['Push festive combo', 'Q4 visibility audit', 'Display refresh', 'Collect outstanding'][j % 4],
        target_value: 8500 + j * 2200,
        status: outletStatus,
        checkin_at:  outletStatus === 'visited' ? new Date(Date.now() - (i - 2) * 86400000 + (8 + j) * 3600000).toISOString() : undefined,
        checkout_at: outletStatus === 'visited' ? new Date(Date.now() - (i - 2) * 86400000 + (8 + j) * 3600000 + 25 * 60000).toISOString() : undefined,
        order_amount: outletStatus === 'visited' ? 6500 + j * 1850 : undefined,
        actual_duration_min: outletStatus === 'visited' ? 20 + (j * 4) % 18 : undefined,
        planned_duration_min: 25,
        store_id: `demo-store-${i}-${j}`,
        store_name: `${storeNames[(i + j) % storeNames.length]} - ${fe.city} ${j + 1}`,
        store_code: `STR-${String(20000 + i * 10 + j).padStart(5, '0')}`,
        store_address: `Shop ${j + 1}, ${['MG Road', 'Park Street', 'Linking Road', 'FC Road', 'Brigade Road'][j % 5]}, ${fe.city}`,
        store_type: ['kirana', 'modern_trade', 'wholesaler', 'pharmacy'][j % 4],
        store_lat: baseLat + (Math.random() - 0.5) * 0.08,
        store_lng: baseLng + (Math.random() - 0.5) * 0.08,
        store_phone: `+91 98${String(300 + i * 10 + j).slice(-3)} ${String(10000 + i * 100 + j).slice(-5)}`,
        store_owner: ['Mr Sharma', 'Mrs Iyer', 'Mr Kumar', 'Mrs Gupta', 'Mr Pillai', 'Mr Joshi'][(i + j) % 6],
        zone_name: fe.zone,
        checkin_distance_m: outletStatus === 'visited' ? Math.round(8 + Math.random() * 35) : undefined,
      };
    });

    return {
      id: `demo-plan-${i + 1}`,
      user_id: fe.id,
      plan_date: planDate,
      total_outlets: total,
      visited_outlets: visited,
      missed_outlets: missed,
      completion_pct: completion,
      status,
      notes: i % 4 === 0 ? 'Festive beat — push combo packs' : undefined,
      frequency: ['weekly', 'biweekly', 'daily'][i % 3],
      territory_label: `${fe.zone} Beat ${(i % 3) + 1}`,
      fe_name: fe.name,
      fe_employee_id: fe.employee_id,
      fe_mobile: fe.mobile,
      zone_name: fe.zone,
      city_name: fe.city,
      vehicle_type: vehicles[i],
      outlets,
    };
  });
  // Permanent plan first so it always heads the demo route-plan list for today.
  return [PERMANENT_TODAY, ...generated];
})();

const ROUTE_PLAN_SUMMARY = (() => {
  const total_outlets = ROUTE_PLANS.reduce((s, p) => s + p.total_outlets, 0);
  const visited       = ROUTE_PLANS.reduce((s, p) => s + p.visited_outlets, 0);
  const missed        = ROUTE_PLANS.reduce((s, p) => s + p.missed_outlets, 0);
  const completed     = ROUTE_PLANS.filter(p => p.status === 'completed').length;
  const partial       = ROUTE_PLANS.filter(p => p.status === 'partial').length;
  const in_progress   = ROUTE_PLANS.filter(p => p.status === 'in_progress').length;
  const pending       = ROUTE_PLANS.filter(p => p.status === 'pending').length;
  const total_fes     = new Set(ROUTE_PLANS.map(p => p.user_id)).size;
  return {
    total_fes, total_outlets,
    visited_outlets: visited, missed_outlets: missed,
    completed_plans: completed, partial_plans: partial,
    in_progress_plans: in_progress, pending_plans: pending,
    avg_completion: Math.round(ROUTE_PLANS.reduce((s, p) => s + p.completion_pct, 0) / ROUTE_PLANS.length),
  };
})();

const list = <T,>(rows: T[]) => ({ success: true, data: rows });
const wrap = <T,>(body: T)  => ({ success: true, data: body });

// Distribution → Control Tower demo payload. Mirrors the backend's demoTower()
// shape (spine / kpis / signals / forecast / narrative) so the page renders
// populated instead of falling through to the empty catch-all (which set an
// array payload and crashed the strongly-typed render).
const DEMO_CONTROL_TOWER = {
  spine: {
    brand:       { count: 1, skus: 15, price_lists: 2, schemes: 4 },
    distributor: { count: 3, healthy: 2, at_risk: 1 },
    retailer:    { count: 28, covered: 17, coverage_pct: 61, dormant: 5 },
    consumer:    { count: 312, new_this_week: 18 },
  },
  kpis: { gmv_today: 428000, gmv_30d: 4200000, orders_30d: 109, outstanding: 190000, coverage_pct: 61, dormant_outlets: 5 },
  signals: [
    { type: 'stockout', severity: 'critical', title: 'Demand surge — Nova Atta 5kg', detail: 'Off-take up 22% vs the prior 30 days. Replenish distributor stock before it runs dry.', action: 'Draft primary order' },
    { type: 'dormant',  severity: 'warning',  title: '5 outlets going dormant', detail: 'No order in 21+ days on Beat 12. Add them to today’s beats before the relationship cools.', action: 'Add to beat' },
    { type: 'coverage', severity: 'ai',       title: 'Coverage is 61%', detail: '11 of 28 outlets had no order in the last 30 days. Re-balancing beats can lift reach.', action: 'Optimise beats' },
  ],
  forecast: [
    { sku_id: 'demo1', name: 'Nova Atta 5kg', qty30: 340, prior30: 279, trendPct: 22, projectedNext30: 414 },
    { sku_id: 'demo2', name: 'Nova Poha 1kg', qty30: 190, prior30: 205, trendPct: -7, projectedNext30: 176 },
  ],
  narrative: 'Network is broadly healthy — 3 distributors, 28 outlets, ₹4.2L off-take this month. Attention: Nova Atta demand is up 22% and risks a stockout, and 5 outlets on Beat 12 have gone quiet. Highest-value move: draft the Nova Atta replenishment order now.',
  generated_at: new Date().toISOString(),
};

// Demo equivalent of the backend's sendPaginated() — slices the
// in-memory dataset by ?page=X&limit=Y from the original URL and
// stamps the same {data, pagination} envelope the real backend now
// returns. Keeps the demo UI rendering page controls instead of
// pretending everything is one page.
const paginate = <T,>(rows: T[], query: URLSearchParams) => {
  const page = Math.max(1, parseInt(query.get('page') || '1', 10) || 1);
  const limit = Math.min(500, Math.max(1, parseInt(query.get('limit') || '50', 10) || 50));
  const total = rows.length;
  const start = (page - 1) * limit;
  const slice = rows.slice(start, start + limit);
  return {
    success: true,
    data: slice,
    pagination: {
      total, page, limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      hasNext: page * limit < total,
      hasPrev: page > 1,
    },
  };
};

// Generic (non-pharma / non-insurance) fallback for the Work Activities →
// Insights tab, so flipping the demo to the default vertical still shows a
// believable field form-response breakdown instead of pharma molecules.
function genericFormInsights() {
  return {
    success: true,
    data: {
      period_label: 'Last 30 days',
      labels: {
        preferred: 'Most-preferred SKU',
        respondent_mix: 'Channel mix',
        sentiment: 'Retailer sentiment, by SKU',
        objections: 'Top objections raised',
        volume: 'Weekly response volume',
        intent: 'Avg purchase intent (0–10) by week',
        by_form: 'Responses by form',
        kpi_responses: 'Form responses',
        kpi_people: 'Outlets covered',
        kpi_intent: 'Avg purchase intent',
        kpi_signoff: 'Proof-capture rate',
        kpi_top: 'Top SKU',
      },
      kpis: {
        total_responses: 1460,
        unique_hcps: 318,
        avg_trial_intent: 6.8,
        sample_signoff_rate: 82,
        top_molecule: 'Premium SKU',
      },
      preferred_drug: [
        { name: 'Premium SKU',  value: 512 },
        { name: 'Value SKU',    value: 388 },
        { name: 'Bulk Pack',    value: 296 },
        { name: 'Trial Pack',   value: 168 },
        { name: 'Other',        value: 96 },
      ],
      specialty_mix: [
        { name: 'General Trade',  value: 142 },
        { name: 'Modern Trade',   value: 88 },
        { name: 'Wholesale',      value: 52 },
        { name: 'Institutional',  value: 24 },
        { name: 'E-commerce',     value: 12 },
      ],
      sentiment: [
        { name: 'Premium SKU', positive: 64, neutral: 24, objection: 12 },
        { name: 'Value SKU',   positive: 58, neutral: 28, objection: 14 },
        { name: 'Bulk Pack',   positive: 52, neutral: 31, objection: 17 },
      ],
      objections: [
        { name: 'Prefers competitor brand', value: 118 },
        { name: 'Margin too low',           value: 102 },
        { name: 'Slow-moving stock',        value: 84 },
        { name: 'Credit terms',             value: 61 },
        { name: 'No shelf space',           value: 44 },
      ],
      weekly_volume: [
        { week: 'W1', responses: 302 }, { week: 'W2', responses: 331 },
        { week: 'W3', responses: 318 }, { week: 'W4', responses: 356 },
        { week: 'W5', responses: 372 }, { week: 'W6', responses: 344 },
        { week: 'W7', responses: 401 }, { week: 'W8', responses: 428 },
      ],
      trial_intent_trend: [
        { week: 'W1', intent: 6.1 }, { week: 'W2', intent: 6.3 },
        { week: 'W3', intent: 6.2 }, { week: 'W4', intent: 6.6 },
        { week: 'W5', intent: 6.7 }, { week: 'W6', intent: 6.6 },
        { week: 'W7', intent: 6.9 }, { week: 'W8', intent: 7.1 },
      ],
      responses_by_form: [
        { name: 'Store Audit',    value: 612 },
        { name: 'Order Capture',  value: 428 },
        { name: 'Merchandising',  value: 236 },
        { name: 'Competitor Scan', value: 184 },
      ],
    },
  };
}

// Global smart-search results for the demo account. The palette (⌘K) only
// renders its result UI — entity icons, type badges, match-highlighting and the
// grouped animation — when the endpoint returns groups, and demo mode had no
// /crm/search handler, so a demo session saw an almost-empty palette. This
// synthesises plausible cross-entity hits whose titles contain the query so the
// highlighting always shows.
function mockGlobalSearch(q: string) {
  const term = (q || '').trim();
  if (!term) return { success: true, data: { query: q, groups: [], total: 0 } };
  const cap = term.charAt(0).toUpperCase() + term.slice(1);
  const grp = (type: string, label: string, items: Array<{ id: string; title: string; subtitle: string; score: number }>) =>
    ({ type, label, count: items.length, items });
  const groups = [
    grp('lead', 'Leads', [
      { id: 'ld-1', title: `${cap} Textiles Pvt Ltd`, subtitle: 'New · Bangalore · ₹4.2L', score: 0.98 },
      { id: 'ld-2', title: `${cap} Traders`, subtitle: 'Contacted · Mumbai', score: 0.90 },
      { id: 'ld-3', title: `${cap} Kumar`, subtitle: 'Qualified · Delhi · +91 90000 12345', score: 0.82 },
    ]),
    grp('deal', 'Deals', [
      { id: 'dl-1', title: `${cap} Q3 Supply Deal`, subtitle: 'Proposal · ₹8.5L · 60%', score: 0.88 },
      { id: 'dl-2', title: `${cap} Annual Contract`, subtitle: 'Negotiation · ₹22L', score: 0.79 },
    ]),
    grp('contact', 'Contacts', [
      { id: 'ct-1', title: `${cap} Sharma`, subtitle: `Purchase Head · ${cap} Textiles`, score: 0.80 },
      { id: 'ct-2', title: `${cap} Reddy`, subtitle: 'Owner · +91 90000 55555', score: 0.70 },
    ]),
    grp('account', 'Accounts', [
      { id: 'ac-1', title: `${cap} Retail Group`, subtitle: '12 outlets · Bangalore', score: 0.76 },
    ]),
    grp('store', 'Stores', [
      { id: 'st-1', title: `${cap} Supermart`, subtitle: 'SM-204 · Koramangala', score: 0.72 },
    ]),
    grp('user', 'Team', [
      { id: 'fe1', title: `${cap} (Field Executive)`, subtitle: 'KIN-001 · Bangalore', score: 0.60 },
    ]),
  ];
  const total = groups.reduce((s, g) => s + g.items.length, 0);
  return { success: true, data: { query: q, groups, total } };
}

// ── Email alerts / templates / verified senders (demo) ──────────────────────
// These surfaces were empty in demo mode because there was no seed data and no
// interceptor (and the composer stays disabled until a verified sender exists).
// Seed a couple of verified senders, a few templates and a mix of sent/
// scheduled/draft alerts so the pages are populated.
const DEMO_SENDERS = [
  { id: 'snd-1', email: 'sales@kinematic.in', display_name: 'Kinematic Sales', verified_at: new Date(Date.now() - 30 * 86400000).toISOString(), is_default: true, created_at: new Date(Date.now() - 32 * 86400000).toISOString() },
  { id: 'snd-2', email: 'noreply@kinematic.in', display_name: 'Kinematic Notifications', verified_at: new Date(Date.now() - 20 * 86400000).toISOString(), is_default: false, created_at: new Date(Date.now() - 22 * 86400000).toISOString() },
];
const DEMO_EMAIL_TEMPLATES = [
  { id: 'tpl-1', name: 'Welcome — New Lead', subject: 'Welcome to Kinematic, {{first_name}}!', category: 'Onboarding',
    body_html: '<p>Hi {{first_name}},</p><p>Thanks for your interest — your account manager will reach out shortly.</p>', body_text: 'Hi {{first_name}}, thanks for your interest — your account manager will reach out shortly.',
    variables: ['first_name'], is_active: true, created_at: new Date(Date.now() - 25 * 86400000).toISOString(), updated_at: new Date(Date.now() - 5 * 86400000).toISOString() },
  { id: 'tpl-2', name: 'Follow-up — Proposal Sent', subject: 'Following up on your {{deal_name}} proposal', category: 'Sales',
    body_html: '<p>Hi {{first_name}},</p><p>Just checking in on the proposal for {{deal_name}}. Happy to walk you through it.</p>', body_text: 'Hi {{first_name}}, just checking in on the proposal for {{deal_name}}.',
    variables: ['first_name', 'deal_name'], is_active: true, created_at: new Date(Date.now() - 18 * 86400000).toISOString(), updated_at: new Date(Date.now() - 3 * 86400000).toISOString() },
  { id: 'tpl-3', name: 'Monthly Field-Force Digest', subject: 'Your {{month}} field-force digest', category: 'Newsletter',
    body_html: '<p>Here is your {{month}} summary: coverage, TFF and top performers.</p>', body_text: 'Here is your {{month}} summary: coverage, TFF and top performers.',
    variables: ['month'], is_active: true, created_at: new Date(Date.now() - 40 * 86400000).toISOString(), updated_at: new Date(Date.now() - 8 * 86400000).toISOString() },
];
const DEMO_EMAIL_ALERTS = [
  { id: 'al-1', name: 'Q3 Scheme Announcement', template_id: 'tpl-3', from_email: 'sales@kinematic.in', from_name: 'Kinematic Sales', to_emails: ['team@demo.in'], cc_emails: null, bcc_emails: null, scheduled_at: null, status: 'sent', sent_at: new Date(Date.now() - 2 * 86400000).toISOString(), recipients_total: 145, recipients_sent: 145, recipients_failed: 0, created_at: new Date(Date.now() - 3 * 86400000).toISOString(), error: null },
  { id: 'al-2', name: 'Weekly Digest', template_id: 'tpl-3', from_email: 'noreply@kinematic.in', from_name: 'Kinematic Notifications', to_emails: ['team@demo.in'], cc_emails: null, bcc_emails: null, scheduled_at: new Date(Date.now() + 1 * 86400000).toISOString(), status: 'scheduled', sent_at: null, recipients_total: 145, recipients_sent: 0, recipients_failed: 0, created_at: new Date(Date.now() - 1 * 86400000).toISOString(), error: null },
  { id: 'al-3', name: 'New Lead Welcome Blast', template_id: 'tpl-1', from_email: 'sales@kinematic.in', from_name: 'Kinematic Sales', to_emails: [], cc_emails: null, bcc_emails: null, scheduled_at: null, status: 'draft', sent_at: null, recipients_total: 0, recipients_sent: 0, recipients_failed: 0, created_at: new Date(Date.now() - 6 * 3600000).toISOString(), error: null },
];

export function matchDemoMock<T>(rawPath: string, method: string, body?: unknown): T | undefined {
  const queryStart = rawPath.indexOf('?');
  const noQuery = queryStart === -1 ? rawPath : rawPath.slice(0, queryStart);
  const query = new URLSearchParams(queryStart === -1 ? '' : rawPath.slice(queryStart + 1));
  const path = noQuery.startsWith('/api/v1') ? noQuery.slice('/api/v1'.length) : noQuery;
  const m = method.toUpperCase();
  const bodyObj: Record<string, unknown> = (body && typeof body === 'object' && !Array.isArray(body))
    ? (body as Record<string, unknown>)
    : {};

  // Resolve the active industry-vertical fixture bundle (default = generic).
  // These locals shadow the module-level imports of the same name, so every
  // reference below transparently uses the selected vertical's data. Names
  // not listed here (mockSOS, mockInventory, distribution data, …) keep the
  // generic module imports — those surfaces are vertical-agnostic.
  const __seed = getActiveSeed();
  const {
    CRM_LEADS, CRM_DEALS, CRM_ACCOUNTS, CRM_CONTACTS, CRM_ACTIVITIES,
    CRM_PIPELINES, CRM_SOURCES, CRM_TERRITORIES, CRM_PRODUCTS, CRM_WA_TEMPLATES_SEED,
    readDemoCustomFields, writeDemoCustomFields, readDemoWaTemplates, CRM_SETTINGS,
    CRM_DASHBOARD_COMPLETE, CRM_DASHBOARD_SUMMARY, CRM_PIPELINE_VALUE, CRM_FUNNEL,
    CRM_WIN_RATE, CRM_SALES_CYCLE, CRM_FORECAST, CRM_HEATMAP, CRM_LEAD_SOURCE_ROI,
    CRM_SCORE_DIST, CRM_LEAD_VELOCITY, CRM_TIME_TO_FIRST_TOUCH, CRM_STUCK_LEADS_KPI,
    CRM_LOST_REASONS, CRM_WON_REASONS, CRM_DISQUAL_REASONS, CRM_STAGE_CONVERSION,
    CRM_LEAD_AGING, CRM_COHORT_CONVERSION, CRM_ENGAGEMENT_COMPARISON, CRM_DAYS_SINCE_TOUCH,
    CRM_SCORE_BAND_CONVERSION, CRM_TERRITORY_CONVERSION, CRM_TOUCHPOINTS_TO_RESPONSE,
    CRM_LEADS_AT_RISK, CRM_ANALYTICS_LAYOUT, CRM_OVERVIEW_LAYOUT,
    mockDashboardInit, mockSummary, mockTrends, mockFeed, mockHeatmap, mockLocations,
    mockUsers, mockAttendanceTeam, mockStores, mockFormTemplates, mockActivities,
    mockVisitLogs, mockSubmissions, mockCityPerformance, mockOutletCoverage,
    mockWeeklyContacts, mockBroadcasts, mockBroadcastAdmin, mockLearningMaterials, mockMobileHome,
  } = __seed;
  // ROUTE_PLANS lives as a local const in this file (generic). The insurance
  // bundle supplies its own; fall back to the generic when not set.
  const ACTIVE_ROUTE_PLANS = (__seed.ROUTE_PLANS as typeof ROUTE_PLANS | undefined) ?? ROUTE_PLANS;

  if (m === 'GET') {
    // ── Expenses (frontend prototype: forgery/forensics highlights over demo claims) ──
    // Literal paths MUST precede the /claims/:id regex (first-match-wins).
    if (path === '/expenses/policy')                        return wrap(demoMyPolicy()) as unknown as T;
    if (path === '/expenses/policies')                      return list(demoExpensePolicies()) as unknown as T;
    if (path === '/expenses/claims/pending')                return list(demoExpensePending()) as unknown as T;
    if (path === '/expenses/claims/awaiting-reimbursement') return list(demoExpenseAwaiting()) as unknown as T;
    if (path === '/expenses/claims/summary')                return wrap(demoExpenseSummary()) as unknown as T;
    if (path === '/expenses/claims/all') {
      const r = demoExpenseAll({
        status: query.get('status') || undefined, user_id: query.get('user_id') || undefined,
        category: query.get('category') || undefined, from: query.get('from') || undefined,
        to: query.get('to') || undefined, q: query.get('q') || undefined,
      });
      return { success: true, data: r.rows, pagination: { total: r.total, page: Number(query.get('page')) || 1, limit: Number(query.get('limit')) || 25 } } as unknown as T;
    }
    if (path === '/expenses/claims')                        return list(demoExpenseMine()) as unknown as T;
    {
      const mE = path.match(/^\/expenses\/claims\/([^/]+)$/);
      if (mE) { const c = demoExpenseClaim(mE[1]); if (c) return wrap(c) as unknown as T; }
    }

    if (path === '/analytics/dashboard-init')   return mockDashboardInit() as unknown as T;
    if (path === '/analytics/summary')          return mockSummary(new Date().toISOString().split('T')[0]) as unknown as T;
    if (path === '/analytics/trends')           return mockTrends() as unknown as T;
    if (path === '/analytics/tff-trends')       return mockTrends() as unknown as T;
    if (path === '/analytics/feed')             return mockFeed() as unknown as T;
    if (path === '/analytics/heatmap')          return mockHeatmap() as unknown as T;
    if (path === '/analytics/contact-heatmap')  return mockHeatmap() as unknown as T;
    if (path === '/analytics/locations')        return mockLocations() as unknown as T;
    if (path === '/analytics/live-locations')   return mockLocations() as unknown as T;
    if (path === '/analytics/weekly-contacts')  return mockWeeklyContacts() as unknown as T;
    if (path === '/analytics/city-performance') return mockCityPerformance() as unknown as T;
    if (path === '/analytics/outlet-coverage')  return mockOutletCoverage() as unknown as T;
    if (path === '/analytics/attendance-today') return mockAttendanceTeam() as unknown as T;
    if (path === '/analytics/mobile-home')      return mockMobileHome() as unknown as T;

    if (path === '/auth/me') {
      // Demo user is treated as a super_admin so every feature
      // surface (multi-tenant pickers, the global City filter,
      // hierarchy-scoped lists) renders with permissive access. The
      // fields below match what /auth/me now returns on the real
      // backend post-recent-changes — keep in lockstep with
      // src/controllers/auth.controller.ts.
      return wrap({
        id: 'demo-user-999',
        org_id: 'demo-org-999',
        client_id: null,
        name: 'Demo Admin',
        email: DEMO_USER_EMAIL,
        mobile: '9000000000',
        role: 'super_admin',
        employee_id: 'DEMO-ADMIN',
        zone_id: null,
        supervisor_id: null,
        city: 'Bangalore',
        state: 'Karnataka',
        avatar_url: null,
        org_role_id: null,
        org_role: null,
        is_active: true,
        joined_date: '2024-01-01',
        created_at: '2024-01-01T00:00:00Z',
        permissions: [],
        // ffm_reports = the new Field Force Reports hub at /dashboard/ffm-reports
        // (parity with crm_reports). Demo account always sees it.
        // distribution_consumer + distribution_last_mile gate the
        // Last-Mile pages in the sidebar; demo user always sees them.
        enabled_modules: ['activities','analytics','assets','attendance','audit_log','broadcast','cities','clients','crm','crm_accounts','crm_activities','crm_contacts','crm_conversation_intel','crm_dashboard','crm_deals','crm_email','crm_lead_analytics','crm_leads','crm_people_directory','crm_pipeline','crm_products','crm_reports','crm_settings','crm_tasks','crm_whatsapp','dashboard','distribution','distribution_brands','distribution_consumer','distribution_distributors','distribution_invoicing','distribution_last_mile','distribution_ledger','distribution_orders','distribution_payments','distribution_pricing','distribution_returns','distribution_schemes','ffm_analytics','ffm_reports','form_builder','grievances','hr','inventory','leave','live_tracking','notifications','orders','planograms','reports','security_alerts','settings','skus','stores','users','visit_logs','work_activities','zones',
          ...DEMO_HRMS_MODULES],
        enabled_packages: ['crm','distribution','field_force','business','system','people','audit','hrms'],
        location_ping_interval_seconds: 600,
        business_type: 'both',
        // No per-user / role city cap → effective scope is null →
        // demo admin sees every row. Picker still renders since the
        // tenant has cities (mockCities returns 10).
        assigned_cities: [],
        assigned_city_names: [],
        role_assigned_cities: [],
      }) as unknown as T;
    }
    if (path === '/users')                      return mockUsers() as unknown as T;
    if (path === '/attendance/team')            return mockAttendanceTeam() as unknown as T;
    // Per-client attendance rules (Settings) — an unconfigured client; saving is acknowledged by the generic PATCH mock.
    if (path === '/org-settings/attendance-rules') {
      const d = { shift_start: '09:30', shift_end: '18:00', grace_minutes: 15, weekly_off: [0], allow_offline_checkin: false, selfie_required: true, form_checkin_required: false, track_transport_mode: false };
      return wrap({ configured: false, rules: d, defaults: d, bounds: { grace_minutes: { min: 0, max: 120 } } }) as unknown as T;
    }
    // Distance travelled that day (attendance day-detail): check-in → a customer visit → check-out, two legs.
    if (path === '/attendance/travel') {
      const date = query.get('date') || new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
      const userId = query.get('user_id') || 'demo-user-999';
      const t = (hhmm: string) => `${date}T${hhmm}:00+05:30`;
      return wrap({
        date, user_id: userId, attendance_id: `demo-att-${date}`, started_at: t('09:12'), ended_at: t('18:05'), in_progress: false,
        total_km: 17.4, method: 'mixed',
        legs: [
          { index: 0, km: 9.1, method: 'gps_trail',
            from: { kind: 'checkin', at: t('09:12'), lat: 12.9716, lng: 77.5946, label: 'Check-in' },
            to: { kind: 'form_checkin', at: t('10:05'), lat: 12.9352, lng: 77.6245, label: 'Daily Store Audit' } },
          { index: 1, km: 8.3, method: 'straight_line',
            from: { kind: 'form_checkout', at: t('10:43'), lat: 12.9360, lng: 77.6250, label: 'Daily Store Audit' },
            to: { kind: 'checkout', at: t('18:05'), lat: 12.9716, lng: 77.5946, label: 'Check-out' } },
        ],
        stops: [{ submission_id: 's1', label: 'Daily Store Audit', check_in_at: t('10:05'), check_out_at: t('10:43'), minutes: 38 }],
        points_used: 84, points_excluded: 2,
      }) as unknown as T;
    }
    // Daily Travel Report: one person's day (route, visits, halts, mode) and the whole team's day.
    if (path === '/attendance/daily-report/team') {
      const date = query.get('date') || new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
      return wrap(demoDailyReportTeam(date, mockAttendanceTeam().data)) as unknown as T;
    }
    if (path === '/attendance/daily-report') {
      const date = query.get('date') || new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
      return wrap(demoDailyReport(date, query.get('user_id') || 'fe1', mockAttendanceTeam().data)) as unknown as T;
    }
    // Monthly attendance summary: deterministic numbers for the demo team over the requested range.
    if (path === '/attendance/summary') {
      const from = query.get('from') || '';
      const to = query.get('to') || '';
      const span = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1);
      const workingDays = Math.max(0, span - Math.floor(span / 7));
      const team = (mockUsers().data as Array<{ id: string; name: string; role?: string }>) || [];
      const field = team.filter((u) => /executive|supervisor/i.test(u.role || ''));
      const rows = (field.length ? field : team).slice(0, 12).map((u, i) => {
        const absent = Math.min(workingDays, i % 4);
        const halfDay = i % 3 === 0 ? 1 : 0;
        const onLeave = i % 6 === 0 ? 1 : 0;
        const present = Math.max(0, workingDays - absent - halfDay - onLeave);
        return { user_id: u.id, name: u.name, working_days: workingDays, present, late: Math.min(i % 5, present), half_day: halfDay, on_leave: onLeave, absent };
      });
      return wrap({ from, to, working_days: workingDays, rows }) as unknown as T;
    }
    if (path === '/zones')                      return mockZones() as unknown as T;
    if (path === '/clients')                    return mockClients() as unknown as T;
    if (path === '/inventory' || path === '/skus') return mockInventory() as unknown as T;
    if (path === '/warehouses' || path === '/warehouse/summary' || path === '/warehouses/summary') return mockWarehouseSummary() as unknown as T;
    if (path === '/movements' || path === '/wms/movements')      return mockMovements() as unknown as T;
    if (/^\/warehouses\/[^/]+\/movements$/.test(path))            return mockMovements() as unknown as T;
    if (path === '/cities')                     return mockCities() as unknown as T;
    if (path === '/grievances')                 return mockGrievances() as unknown as T;
    if (path === '/sos' || path === '/sos/active') return mockSOS() as unknown as T;
    if (path === '/broadcast' || path === '/broadcasts') return mockBroadcasts() as unknown as T;
    if (path === '/learning')                   return mockLearningMaterials() as unknown as T;
    if (path === '/visit-logs' || path === '/visits/team' || path === '/visits') return mockVisitLogs() as unknown as T;
    if (path === '/forms/templates' || path === '/form-templates') return mockFormTemplates() as unknown as T;
    if (path === '/forms/submissions' || path === '/submissions')  return mockSubmissions() as unknown as T;
    if (path === '/forms/admin/submissions')                       return mockSubmissions() as unknown as T;
    // Single submission (Work Activities → "View Data" detail modal). Served off
    // the same dataset so the modal shows the captured photos, GPS + answers.
    {
      const subOneM = path.match(/^\/forms\/(?:admin\/)?submissions\/([^/]+)$/);
      if (subOneM) return mockSubmissionDetail(subOneM[1]) as unknown as T;
    }
    // Global smart-search (⌘K palette) — synthesise cross-entity results so the
    // demo exercises the results UI (icons, badges, highlighting, animation).
    if (path === '/crm/search') return mockGlobalSearch(query.get('q') || '') as unknown as T;
    // Email alerts / templates / verified senders — seed so these pages populate.
    if (path === '/crm/verified-senders') return list(DEMO_SENDERS) as unknown as T;
    if (path === '/crm/email-templates')  return list(DEMO_EMAIL_TEMPLATES) as unknown as T;
    if (path === '/crm/email-alerts')     return list(DEMO_EMAIL_ALERTS) as unknown as T;
    // Aggregated form-response insights (Work Activities → Insights). The
    // active vertical bundle themes it (pharma ships molecules + HCP specialties);
    // verticals without their own fixture fall back to a generic field version.
    if (path === '/forms/admin/insights' || path === '/forms/insights') {
      const fn = (__seed as { mockFormInsights?: () => unknown }).mockFormInsights;
      return (typeof fn === 'function' ? fn() : genericFormInsights()) as unknown as T;
    }
    if (path === '/builder/forms')                                 return list(isPharmaceuticalDemo() ? PHARMA_BUILDER_FORMS : isInsuranceDemo() ? INS_BUILDER_FORMS : GEN_BUILDER_FORMS) as unknown as T;
    {
      // Builder form detail + its pages/questions (so opening the KYC form in
      // the builder shows its fields). KYC_FORM carries _pages/_questions.
      const forms = isPharmaceuticalDemo() ? PHARMA_BUILDER_FORMS : isInsuranceDemo() ? INS_BUILDER_FORMS : GEN_BUILDER_FORMS;
      const fPagesM = path.match(/^\/builder\/forms\/([^/]+)\/pages$/);
      if (fPagesM) { const f = forms.find((x: any) => x.id === fPagesM[1]) as any; return list((f?._pages) ?? []) as unknown as T; }
      const fQM = path.match(/^\/builder\/forms\/([^/]+)\/questions$/);
      if (fQM) { const f = forms.find((x: any) => x.id === fQM[1]) as any; return list((f?._questions) ?? []) as unknown as T; }
      const fOneM = path.match(/^\/builder\/forms\/([^/]+)$/);
      if (fOneM) { const f = forms.find((x: any) => x.id === fOneM[1]) as any; return wrap(f ?? forms[0]) as unknown as T; }
    }
    if (path === '/route-plans')                return list(ACTIVE_ROUTE_PLANS) as unknown as T;
    if (path === '/activity-mappings')          return list([]) as unknown as T;
    if (path === '/activities')                 return mockActivities() as unknown as T;
    if (path === '/assets')                     return mockAssets() as unknown as T;
    if (path === '/security/alerts')            return mockSecurityAlerts() as unknown as T;
    if (path === '/stores')                     return mockStores() as unknown as T;

    if (path === '/distribution/brands')                  return list(DIST_BRANDS) as unknown as T;
    if (path === '/distribution/distributors')            return list(DIST_DISTRIBUTORS) as unknown as T;
    if (path === '/distribution/price-lists')             return list(DIST_PRICE_LISTS) as unknown as T;
    if (path === '/distribution/orders')                  return list(DIST_ORDERS) as unknown as T;
    if (path === '/distribution/invoices')                return list(DIST_INVOICES) as unknown as T;
    if (path === '/distribution/dispatches')              return list(DIST_DISPATCHES) as unknown as T;
    if (path === '/distribution/payments')                return list(DIST_PAYMENTS) as unknown as T;
    if (path === '/distribution/returns')                 return list(DIST_RETURNS) as unknown as T;
    if (path === '/distribution/ledger')                  return wrap({ entries: DIST_LEDGER_ENTRIES }) as unknown as T;
    if (path === '/distribution/ledger/ageing')           return wrap(DIST_AGEING_SUMMARY) as unknown as T;
    if (path === '/distribution/schemes')                 return list(DIST_SCHEMES) as unknown as T;
    if (path === '/distribution/control-tower')           return wrap(DEMO_CONTROL_TOWER) as unknown as T;
    if (path === '/distribution/secondary-sales')         return list(DIST_SECONDARY_FEED) as unknown as T;
    // Last-mile (Phase 1) — tertiary sales + consumer registrations.
    // Mock data deliberately spans every captured_by / registered_via
    // value so the overview dashboard's channel-mix bars render
    // populated by default for demo users.
    if (path === '/distribution/tertiary-sales')          return list(DIST_TERTIARY_FEED) as unknown as T;
    if (path === '/distribution/consumer-registrations')  return list(DIST_CONSUMER_REGISTRATIONS) as unknown as T;
    if (path === '/distribution/gstin/states')            return list(DIST_GSTIN_STATES) as unknown as T;
    {
      const brandById = path.match(/^\/distribution\/brands\/([^/]+)$/);
      if (brandById) return wrap(DIST_BRANDS.find(b => b.id === brandById[1]) || DIST_BRANDS[0]) as unknown as T;
      const distById = path.match(/^\/distribution\/distributors\/([^/]+)$/);
      if (distById) return wrap(DIST_DISTRIBUTORS.find(d => d.id === distById[1]) || DIST_DISTRIBUTORS[0]) as unknown as T;
      const distBilling = path.match(/^\/distribution\/distributors\/([^/]+)\/billing-summary$/);
      if (distBilling) {
        const d = DIST_DISTRIBUTORS.find(x => x.id === distBilling[1]) || DIST_DISTRIBUTORS[0];
        const age = DIST_AGEING.find(a => a.distributor_id === d.id) ?? DIST_AGEING[0];
        return wrap({
          distributor_id: d.id, distributor_name: d.name,
          credit_limit: d.credit_limit, payment_terms_days: d.payment_terms_days,
          outstanding: age.total_outstanding, available_credit: age.available_credit,
          ytd_sales: 4_850_000 + Math.round(Math.random() * 2_400_000),
          last_payment_at: new Date(Date.now() - 7 * 86400000).toISOString(),
          last_invoice_at: new Date(Date.now() - 2 * 86400000).toISOString(),
          ageing: age,
        }) as unknown as T;
      }
      const plById = path.match(/^\/distribution\/price-lists\/([^/]+)$/);
      if (plById) {
        const pl = DIST_PRICE_LISTS.find(x => x.id === plById[1]) || DIST_PRICE_LISTS[0];
        return wrap({
          ...pl,
          items: Array.from({ length: 10 }, (_, i) => ({
            id: `${pl.id}-item-${i + 1}`,
            sku: ['Maggi 70g', 'Surf Excel 1kg', 'Tata Salt 1kg', 'Britannia Marie', 'Parle-G 100g', 'Lifebuoy Soap 125g', 'Dabur Honey 250g', 'Bru Coffee 100g', 'Saffola Oil 1L', 'Real Juice 1L'][i],
            unit: 'case', list_price: 240 + i * 18, min_qty: 1, max_qty: 999,
          })),
        }) as unknown as T;
      }
      const ordById = path.match(/^\/distribution\/orders\/([^/]+)$/);
      if (ordById) {
        const o = DIST_ORDERS.find(x => x.id === ordById[1]) || DIST_ORDERS[0];
        return wrap({
          ...o,
          items: Array.from({ length: o.item_count }, (_, i) => ({
            id: `${o.id}-line-${i + 1}`,
            sku: ['Maggi 70g x 12', 'Surf 1kg x 6', 'Tata Salt 1kg x 10', 'Marie 250g x 12', 'Parle-G 100g x 36', 'Lifebuoy 125g x 24', 'Honey 250g x 12'][i % 7],
            qty: 10 + (i * 4), unit_price: 240 + i * 22,
            total: (10 + (i * 4)) * (240 + i * 22), tax_pct: 18,
          })),
        }) as unknown as T;
      }
      const invById = path.match(/^\/distribution\/invoices\/([^/]+)$/);
      if (invById) {
        const inv = DIST_INVOICES.find(x => x.id === invById[1]) || DIST_INVOICES[0];
        return wrap({
          ...inv,
          items: Array.from({ length: 6 }, (_, i) => ({
            id: `${inv.id}-line-${i + 1}`,
            sku: ['Maggi 70g x 12', 'Surf 1kg x 6', 'Tata Salt 1kg x 10', 'Marie 250g x 12', 'Parle-G 100g x 36', 'Lifebuoy 125g x 24'][i],
            qty: 12 + i * 3, unit_price: 248 + i * 18,
            line_total: (12 + i * 3) * (248 + i * 18), tax_pct: 18,
          })),
        }) as unknown as T;
      }
      const schById = path.match(/^\/distribution\/schemes\/([^/]+)$/);
      if (schById) return wrap(DIST_SCHEMES.find(s => s.id === schById[1]) || DIST_SCHEMES[0]) as unknown as T;
    }

    // Geo-tagged leads for the dashboard map. MUST be matched before the
    // `/crm/leads/:id` singleton route below (otherwise `geo` is read as an
    // id and a single lead object comes back, crashing the map's .map()).
    if (path === '/crm/leads/geo') return list(CRM_LEADS) as unknown as T;

    // ── Lead Management plus widgets / reports + extra columns on the existing CRM reports (./demo/crmReportsPlusDemo) ──
    {
      const plus = demoCrmReportsPlus(path, query, {
        users: mockUsers().data, leads: CRM_LEADS, sources: CRM_SOURCES,
        base: { winRate: CRM_WIN_RATE, salesCycle: CRM_SALES_CYCLE, forecast: CRM_FORECAST, sourceRoi: CRM_LEAD_SOURCE_ROI },
      });
      if (plus !== undefined) return wrap(plus) as unknown as T;
    }
    // ── Demo extras: report analytics, live trails, conversation intel ──
    if (path === '/crm/analytics/lead-tracker')     return wrap(mockLeadTracker(CRM_LEADS)) as unknown as T;
    if (path === '/crm/analytics/team-performance') return wrap(mockTeamPerformance(mockUsers().data)) as unknown as T;
    if (path === '/crm/analytics/team-daily') {
      const anchors = new Map<string, { lat: number; lng: number; address?: string }>();
      for (const l of mockLocations().data.locations) anchors.set(l.id, { lat: l.lat, lng: l.lng, address: l.address });
      return wrap(mockTeamDaily(mockUsers().data, anchors)) as unknown as T;
    }
    {
      const trailM = path.match(/^\/users\/([^/]+)\/location-trail$/);
      if (trailM) {
        const fe = mockLocations().data.locations.find((l: { id: string }) => l.id === trailM[1]);
        return mockLocationTrail(trailM[1], fe ? { lat: fe.lat, lng: fe.lng } : undefined, query.get('date') || undefined) as unknown as T;
      }
    }
    {
      const seedKey = `${CRM_LEADS[0]?.id ?? 'none'}:${CRM_LEADS.length}`;
      let convos = __convoCache.get(seedKey);
      if (!convos) { convos = buildDemoConversations(CRM_LEADS, mockUsers().data); __convoCache.set(seedKey, convos); }
      if (path === '/crm/conversations/analytics') return wrap(demoConversationAnalytics(convos)) as unknown as T;
      if (path === '/crm/conversations') {
        const uid = query.get('user_id');
        return wrap(uid ? convos.filter(c => c.user_id === uid) : convos) as unknown as T;
      }
      const convoM = path.match(/^\/crm\/conversations\/([^/]+)$/);
      if (convoM) {
        const row = convos.find(c => c.id === convoM[1]) || convos[0];
        return wrap(demoConversationDetail(row)) as unknown as T;
      }
      const leadConvoM = path.match(/^\/crm\/leads\/([^/]+)\/conversations$/);
      if (leadConvoM) return wrap(convos.filter(c => c.lead_id === leadConvoM[1])) as unknown as T;
    }

    if (path === '/crm/leads') {
      // Apply the demo-side equivalent of the server filters so the
      // total + page slice line up with what the UI actually shows.
      const filtered = CRM_LEADS.filter((l: any) => {
        if (query.get('status') && l.status !== query.get('status')) return false;
        if (query.get('source_id') && l.source_id !== query.get('source_id')) return false;
        if (query.get('owner_id') && l.owner_id !== query.get('owner_id')) return false;
        if (query.get('score_grade') && l.score_grade !== query.get('score_grade')) return false;
        if (query.get('state') && l.state !== query.get('state')) return false;
        if (query.get('city') && l.city !== query.get('city')) return false;
        if (query.get('district') && l.district !== query.get('district')) return false;
        if (query.get('block') && l.block !== query.get('block')) return false;
        return true;
      });
      return paginate(filtered, query) as unknown as T;
    }
    if (path === '/crm/deals') {
      const filtered = CRM_DEALS.filter((d: any) => {
        if (query.get('status') && d.status !== query.get('status')) return false;
        if (query.get('pipeline_id') && d.pipeline_id !== query.get('pipeline_id')) return false;
        return true;
      });
      return paginate(filtered, query) as unknown as T;
    }
    if (path === '/crm/accounts')   return list(CRM_ACCOUNTS) as unknown as T;
    if (path === '/crm/contacts')   return list(CRM_CONTACTS) as unknown as T;
    if (path === '/crm/activities') {
      // Mirror the server filter set so demo pagination math matches
      // the visible result.
      const view = query.get('view') ?? 'all';
      const nowMs = Date.now();
      const filtered = CRM_ACTIVITIES.filter((a: any) => {
        if (query.get('type') && a.type !== query.get('type')) return false;
        if (query.get('status')) {
          const aStatus = (a.status as string) || (a.completed_at ? 'completed' : 'open');
          if (aStatus !== query.get('status')) return false;
        }
        if (query.get('owner_id') && a.owner_id !== query.get('owner_id') && a.assigned_to !== query.get('owner_id')) return false;
        // KPI-tile view filter — same predicates as the backend.
        if (view === 'overdue') {
          if (!a.due_at || a.completed_at) return false;
          if (new Date(a.due_at).getTime() >= nowMs) return false;
        } else if (view === 'upcoming') {
          if (!a.due_at || a.completed_at) return false;
          if (new Date(a.due_at).getTime() < nowMs) return false;
        } else if (view === 'completed') {
          if (!a.completed_at) return false;
        }
        return true;
      });
      return paginate(filtered, query) as unknown as T;
    }
    if (path === '/crm/tasks')      return list(CRM_ACTIVITIES.filter(a => a.type === 'task')) as unknown as T;
    if (path === '/crm/pipelines')  return wrap(CRM_PIPELINES) as unknown as T;
    if (path === '/crm/lead-sources')        return list(CRM_SOURCES)      as unknown as T;
    if (path === '/crm/territories')         return list(CRM_TERRITORIES)  as unknown as T;
    if (path === '/crm/products')            return list(CRM_PRODUCTS)     as unknown as T;
    if (path === '/crm/email-templates')     return list([])               as unknown as T;
    if (path === '/crm/whatsapp-templates') {
      const userMade = readDemoWaTemplates();
      return list([...userMade, ...CRM_WA_TEMPLATES_SEED]) as unknown as T;
    }
    if (path === '/crm/automations')         return list([
      { id: 'demo-auto-1', org_id: 'demo-org-999', client_id: null, name: 'Welcome new leads on WhatsApp',
        trigger_type: 'lead_created', trigger_config: { conditions: [] }, action_type: 'send_whatsapp',
        action_config: { template: 'welcome_intro' }, is_active: true, run_count: 284,
        last_run_at: new Date(Date.now() - 2 * 3600000).toISOString(),
        created_at: new Date(Date.now() - 62 * 86400000).toISOString(), updated_at: new Date(Date.now() - 2 * 3600000).toISOString() },
      { id: 'demo-auto-2', org_id: 'demo-org-999', client_id: null, name: 'Auto-assign new leads by territory',
        trigger_type: 'lead_created', trigger_config: { conditions: [] }, action_type: 'assign_owner',
        action_config: { strategy: 'round_robin' }, is_active: true, run_count: 306,
        last_run_at: new Date(Date.now() - 40 * 60000).toISOString(),
        created_at: new Date(Date.now() - 62 * 86400000).toISOString(), updated_at: new Date(Date.now() - 40 * 60000).toISOString() },
      { id: 'demo-auto-3', org_id: 'demo-org-999', client_id: null, name: 'Follow-up task if a lead is untouched 3 days',
        trigger_type: 'lead_idle', trigger_config: { conditions: [], days: 3 }, action_type: 'create_task',
        action_config: { title: 'Follow up with lead', due_in_days: 1 }, is_active: true, run_count: 141,
        last_run_at: new Date(Date.now() - 20 * 3600000).toISOString(),
        created_at: new Date(Date.now() - 48 * 86400000).toISOString(), updated_at: new Date(Date.now() - 20 * 3600000).toISOString() },
      { id: 'demo-auto-4', org_id: 'demo-org-999', client_id: null, name: 'Alert manager when a lead turns hot',
        trigger_type: 'lead_lifecycle_stage_changed', trigger_config: { conditions: [{ field: 'lifecycle_stage', op: 'eq', value: 'sql' }] }, action_type: 'send_notification',
        action_config: { to_role: 'manager' }, is_active: true, run_count: 63,
        last_run_at: new Date(Date.now() - 5 * 3600000).toISOString(),
        created_at: new Date(Date.now() - 40 * 86400000).toISOString(), updated_at: new Date(Date.now() - 5 * 3600000).toISOString() },
      { id: 'demo-auto-5', org_id: 'demo-org-999', client_id: null, name: 'Thank-you email when a deal is won',
        trigger_type: 'deal_won', trigger_config: { conditions: [] }, action_type: 'send_email',
        action_config: { template: 'deal_won_thanks' }, is_active: true, run_count: 38,
        last_run_at: new Date(Date.now() - 30 * 3600000).toISOString(),
        created_at: new Date(Date.now() - 35 * 86400000).toISOString(), updated_at: new Date(Date.now() - 30 * 3600000).toISOString() },
      { id: 'demo-auto-6', org_id: 'demo-org-999', client_id: null, name: 'Re-engage stalled deals after 14 days',
        trigger_type: 'deal_stalled', trigger_config: { conditions: [], days: 14 }, action_type: 'send_whatsapp',
        action_config: { template: 'nudge_stalled' }, is_active: false, run_count: 21,
        last_run_at: new Date(Date.now() - 9 * 86400000).toISOString(),
        created_at: new Date(Date.now() - 30 * 86400000).toISOString(), updated_at: new Date(Date.now() - 9 * 86400000).toISOString() },
    ]) as unknown as T;
    if (path === '/crm/assignment-rules')    return list([])               as unknown as T;
    if (path === '/crm/custom-fields')       return list(readDemoCustomFields()) as unknown as T;
    if (path === '/crm/settings')            return wrap(CRM_SETTINGS)      as unknown as T;

    // ── CRM → Campaigns (WhatsApp broadcasts) & Email Campaigns ─────────────
    // Both dashboard list pages first hit `.../entitlement` (must resolve to
    // { enabled: true } or the page shows the "paid add-on, not enabled" empty
    // state), then fetch the list + a usage counter. The generic catch-all at
    // the bottom of this file would otherwise return `{ data: [] }` for every
    // one of these, so the demo user saw no campaigns. Mock all three per side
    // with realistic sample data using the exact Broadcast / EmailCampaign
    // shapes from crmApi.ts. Demo-only — no effect on real tenants.
    if (path === '/crm/broadcasts/entitlement')      return wrap({ enabled: true }) as unknown as T;
    if (path === '/crm/broadcasts/usage')            return wrap({ month: new Date().toISOString().slice(0, 7), sent: 17600 }) as unknown as T;
    if (path === '/crm/broadcasts') return list([
      { id: 'demo-bc-1', org_id: 'demo-org-999', client_id: null, name: 'Monsoon Service Reminder',
        template_id: 'wa-tpl-service', template_meta_name: 'service_reminder_v2', template_language: 'en',
        variable_map: {}, audience: { statuses: ['customer'], cities: ['Bangalore', 'Mumbai'] }, status: 'completed', throttle_per_min: 120,
        scheduled_at: null, total_recipients: 5200, sent_count: 5200, delivered_count: 5061, read_count: 4187, failed_count: 61, skipped_count: 78, reply_count: 214,
        est_cost: 4160, actual_cost: 4108, started_at: new Date(Date.now() - 6 * 86400000).toISOString(), completed_at: new Date(Date.now() - 6 * 86400000 + 40 * 60000).toISOString(),
        hold_until: null, created_by: 'demo-user-999', created_at: new Date(Date.now() - 7 * 86400000).toISOString(), updated_at: new Date(Date.now() - 6 * 86400000).toISOString() },
      { id: 'demo-bc-2', org_id: 'demo-org-999', client_id: null, name: 'Festive Offer — Free Home Visit',
        template_id: 'wa-tpl-festive', template_meta_name: 'festive_offer', template_language: 'en',
        variable_map: {}, audience: { statuses: ['qualified', 'contacted'], min_score: 40 }, status: 'sending', throttle_per_min: 60,
        scheduled_at: null, total_recipients: 3800, sent_count: 2140, delivered_count: 1980, read_count: 1120, failed_count: 24, skipped_count: 36, reply_count: 88,
        est_cost: 3040, actual_cost: 1712, started_at: new Date(Date.now() - 22 * 60000).toISOString(), completed_at: null,
        hold_until: null, created_by: 'demo-user-999', created_at: new Date(Date.now() - 90 * 60000).toISOString(), updated_at: new Date(Date.now() - 30 * 1000).toISOString() },
      { id: 'demo-bc-3', org_id: 'demo-org-999', client_id: null, name: 'New Product Launch — TMT 550D',
        template_id: 'wa-tpl-launch', template_meta_name: 'product_launch', template_language: 'en',
        variable_map: {}, audience: { statuses: ['customer', 'qualified'], states: ['Karnataka', 'Maharashtra'] }, status: 'scheduled', throttle_per_min: 90,
        scheduled_at: new Date(Date.now() + 2 * 86400000).toISOString(), total_recipients: 4600, sent_count: 0, delivered_count: 0, read_count: 0, failed_count: 0, skipped_count: 52, reply_count: 0,
        est_cost: 3680, actual_cost: null, started_at: null, completed_at: null,
        hold_until: null, created_by: 'demo-user-999', created_at: new Date(Date.now() - 1 * 86400000).toISOString(), updated_at: new Date(Date.now() - 1 * 86400000).toISOString() },
      { id: 'demo-bc-4', org_id: 'demo-org-999', client_id: null, name: 'Dealer Meet Invite',
        template_id: 'wa-tpl-invite', template_meta_name: null, template_language: null,
        variable_map: {}, audience: { tags: ['dealer'] }, status: 'draft', throttle_per_min: 60,
        scheduled_at: null, total_recipients: 0, sent_count: 0, delivered_count: 0, read_count: 0, failed_count: 0, skipped_count: 0, reply_count: 0,
        est_cost: null, actual_cost: null, started_at: null, completed_at: null,
        hold_until: null, created_by: 'demo-user-999', created_at: new Date(Date.now() - 5 * 3600000).toISOString(), updated_at: new Date(Date.now() - 5 * 3600000).toISOString() },
      { id: 'demo-bc-5', org_id: 'demo-org-999', client_id: null, name: 'Payment Due Reminder',
        template_id: 'wa-tpl-payment', template_meta_name: 'payment_reminder', template_language: 'en',
        variable_map: {}, audience: { statuses: ['customer'], tags: ['credit'] }, status: 'paused', throttle_per_min: 120,
        scheduled_at: null, total_recipients: 2900, sent_count: 1200, delivered_count: 1150, read_count: 640, failed_count: 18, skipped_count: 30, reply_count: 45,
        est_cost: 2320, actual_cost: 960, started_at: new Date(Date.now() - 2 * 86400000).toISOString(), completed_at: null,
        hold_until: null, created_by: 'demo-user-999', created_at: new Date(Date.now() - 3 * 86400000).toISOString(), updated_at: new Date(Date.now() - 2 * 86400000 + 3 * 3600000).toISOString() },
      { id: 'demo-bc-6', org_id: 'demo-org-999', client_id: null, name: 'Diwali Greetings',
        template_id: 'wa-tpl-diwali', template_meta_name: 'seasonal_greeting', template_language: 'en',
        variable_map: {}, audience: { statuses: ['customer', 'qualified', 'contacted'] }, status: 'completed', throttle_per_min: 150,
        scheduled_at: null, total_recipients: 6100, sent_count: 6100, delivered_count: 5980, read_count: 5230, failed_count: 40, skipped_count: 60, reply_count: 310,
        est_cost: 4880, actual_cost: 4832, started_at: new Date(Date.now() - 12 * 86400000).toISOString(), completed_at: new Date(Date.now() - 12 * 86400000 + 52 * 60000).toISOString(),
        hold_until: null, created_by: 'demo-user-999', created_at: new Date(Date.now() - 13 * 86400000).toISOString(), updated_at: new Date(Date.now() - 12 * 86400000).toISOString() },
    ]) as unknown as T;

    if (path === '/crm/email-campaigns/entitlement') return wrap({ enabled: true }) as unknown as T;
    if (path === '/crm/email-campaigns/usage')       return wrap({ campaigns: 5, emails_this_month: 7878 }) as unknown as T;
    if (path === '/crm/email-campaigns') return list([
      { id: 'demo-ec-1', org_id: 'demo-org-999', client_id: null, name: 'July Newsletter — Product Updates',
        template_id: 'email-tpl-newsletter', subject: 'What’s new in Kinematic this month 🚀', body_html: '<p>Here’s what shipped this month…</p>',
        from_email: 'hello@kinematicapp.com', audience: { marketing_consent: true, status: ['customer'] }, status: 'completed', throttle_per_min: 240,
        total: 4200, sent: 4126, failed: 41, skipped: 33, launched_at: new Date(Date.now() - 9 * 86400000).toISOString(), completed_at: new Date(Date.now() - 9 * 86400000 + 25 * 60000).toISOString(),
        created_at: new Date(Date.now() - 11 * 86400000).toISOString(), updated_at: new Date(Date.now() - 9 * 86400000).toISOString() },
      { id: 'demo-ec-2', org_id: 'demo-org-999', client_id: null, name: 'Renewal Reminder — Policy Expiring Soon',
        template_id: 'email-tpl-renewal', subject: 'Your policy renews in 15 days — here’s how to continue', body_html: '<p>Your renewal is coming up…</p>',
        from_email: 'renewals@kinematicapp.com', audience: { status: ['customer'], tags: ['renewal'] }, status: 'completed', throttle_per_min: 180,
        total: 1875, sent: 1852, failed: 12, skipped: 11, launched_at: new Date(Date.now() - 4 * 86400000).toISOString(), completed_at: new Date(Date.now() - 4 * 86400000 + 18 * 60000).toISOString(),
        created_at: new Date(Date.now() - 5 * 86400000).toISOString(), updated_at: new Date(Date.now() - 4 * 86400000).toISOString() },
      { id: 'demo-ec-3', org_id: 'demo-org-999', client_id: null, name: 'Diwali Offer — 20% Off Premium Plans',
        template_id: 'email-tpl-diwali', subject: 'Celebrate Diwali with 20% off ✨', body_html: '<p>Festive savings inside…</p>',
        from_email: 'offers@kinematicapp.com', audience: { marketing_consent: true, city: ['Bangalore', 'Delhi', 'Mumbai'] }, status: 'sending', throttle_per_min: 300,
        total: 3100, sent: 1420, failed: 8, skipped: 22, launched_at: new Date(Date.now() - 20 * 60000).toISOString(), completed_at: null,
        created_at: new Date(Date.now() - 2 * 3600000).toISOString(), updated_at: new Date(Date.now() - 15 * 1000).toISOString() },
      { id: 'demo-ec-4', org_id: 'demo-org-999', client_id: null, name: 'Q3 Webinar Invite',
        template_id: 'email-tpl-webinar', subject: 'You’re invited: Scaling your sales team with CRM automation', body_html: '<p>Save your seat…</p>',
        from_email: 'events@kinematicapp.com', audience: { status: ['qualified', 'contacted'] }, status: 'draft', throttle_per_min: 240,
        total: 0, sent: 0, failed: 0, skipped: 0, launched_at: null, completed_at: null,
        created_at: new Date(Date.now() - 26 * 3600000).toISOString(), updated_at: new Date(Date.now() - 26 * 3600000).toISOString() },
      { id: 'demo-ec-5', org_id: 'demo-org-999', client_id: null, name: 'Win-back — Inactive Leads',
        template_id: 'email-tpl-winback', subject: 'We miss you — here’s 15% to come back', body_html: '<p>A little something to return…</p>',
        from_email: 'hello@kinematicapp.com', audience: { status: ['lost'], tags: ['inactive'] }, status: 'paused', throttle_per_min: 120,
        total: 2400, sent: 900, failed: 15, skipped: 40, launched_at: new Date(Date.now() - 2 * 86400000).toISOString(), completed_at: null,
        created_at: new Date(Date.now() - 3 * 86400000).toISOString(), updated_at: new Date(Date.now() - 2 * 86400000 + 4 * 3600000).toISOString() },
    ]) as unknown as T;

    // ── Campaign detail endpoints — so clicking a WhatsApp/email campaign in the
    // list opens a populated monitor page (single record + recipients + analytics)
    // instead of an empty one. Each echoes back the requested id. The `bcOne`/
    // `ecOne` guards exclude reserved sub-resources (segments / suppressions /
    // settings) so those pages keep falling through to their own handlers.
    {
      const bcRecips = path.match(/^\/crm\/broadcasts\/([^/]+)\/recipients$/);
      if (bcRecips) {
        const bid = bcRecips[1];
        return list([
          { id: `${bid}-r1`, broadcast_id: bid, lead_id: 'demo-lead-1', phone: '+91 98450 12345', status: 'read',      skip_reason: null, failure_kind: null, attempts: 1, provider_message_id: 'wamid.demo1', error: null, variables: { name: 'Rohan Mehta' }, sent_at: new Date(Date.now() - 40 * 60000).toISOString(), replied_at: new Date(Date.now() - 20 * 60000).toISOString(), updated_at: new Date(Date.now() - 20 * 60000).toISOString() },
          { id: `${bid}-r2`, broadcast_id: bid, lead_id: 'demo-lead-2', phone: '+91 99860 44210', status: 'read',      skip_reason: null, failure_kind: null, attempts: 1, provider_message_id: 'wamid.demo2', error: null, variables: { name: 'Anjali Nair' }, sent_at: new Date(Date.now() - 39 * 60000).toISOString(), replied_at: null, updated_at: new Date(Date.now() - 34 * 60000).toISOString() },
          { id: `${bid}-r3`, broadcast_id: bid, lead_id: 'demo-lead-3', phone: '+91 90080 77321', status: 'delivered', skip_reason: null, failure_kind: null, attempts: 1, provider_message_id: 'wamid.demo3', error: null, variables: { name: 'Suresh Rao' }, sent_at: new Date(Date.now() - 30 * 60000).toISOString(), replied_at: null, updated_at: new Date(Date.now() - 30 * 60000).toISOString() },
          { id: `${bid}-r4`, broadcast_id: bid, lead_id: 'demo-lead-4', phone: '+91 98111 90233', status: 'sent',      skip_reason: null, failure_kind: null, attempts: 1, provider_message_id: 'wamid.demo4', error: null, variables: { name: 'Kavya Iyer' }, sent_at: new Date(Date.now() - 29 * 60000).toISOString(), replied_at: null, updated_at: new Date(Date.now() - 29 * 60000).toISOString() },
          { id: `${bid}-r5`, broadcast_id: bid, lead_id: 'demo-lead-5', phone: '+91 97390 55118', status: 'failed',    skip_reason: null, failure_kind: 'undeliverable', attempts: 2, provider_message_id: null, error: 'Recipient number not on WhatsApp', variables: { name: 'Manoj Gupta' }, sent_at: new Date(Date.now() - 28 * 60000).toISOString(), replied_at: null, updated_at: new Date(Date.now() - 27 * 60000).toISOString() },
          { id: `${bid}-r6`, broadcast_id: bid, lead_id: 'demo-lead-6', phone: '+91 96540 33902', status: 'skipped',   skip_reason: 'not_opted_in', failure_kind: null, attempts: 0, provider_message_id: null, error: null, variables: null, sent_at: null, replied_at: null, updated_at: new Date(Date.now() - 45 * 60000).toISOString() },
        ]) as unknown as T;
      }
      const bcAnalytics = path.match(/^\/crm\/broadcasts\/([^/]+)\/analytics$/);
      if (bcAnalytics) {
        return wrap({
          total_recipients: 3800, sent: 3800, delivered: 3705, read: 2410, failed: 34, skipped: 36, queued: 0, replied: 142,
          delivery_rate: 0.975, read_rate: 0.650, reply_rate: 0.038, failure_rate: 0.009,
          skip_reasons: { not_opted_in: 22, frequency_capped: 9, suppressed: 5 },
          failure_kinds: { undeliverable: 24, invalid_number: 10 },
          est_cost: 3040, actual_cost: 3010, cost_currency: 'INR',
        }) as unknown as T;
      }
      const bcOne = path.match(/^\/crm\/broadcasts\/([^/]+)$/);
      if (bcOne && !['segments', 'suppressions', 'settings', 'entitlement', 'usage', 'preview'].includes(bcOne[1])) {
        const bid = bcOne[1];
        return wrap({ id: bid, org_id: 'demo-org-999', client_id: null, name: 'Festive Offer — Free Home Visit',
          template_id: 'wa-tpl-festive', template_meta_name: 'festive_offer', template_language: 'en',
          variable_map: {}, audience: { statuses: ['qualified', 'contacted'], min_score: 40 }, status: 'completed', throttle_per_min: 60,
          scheduled_at: null, total_recipients: 3800, sent_count: 3800, delivered_count: 3705, read_count: 2410, failed_count: 34, skipped_count: 36, reply_count: 142,
          est_cost: 3040, actual_cost: 3010, started_at: new Date(Date.now() - 5 * 86400000).toISOString(), completed_at: new Date(Date.now() - 5 * 86400000 + 42 * 60000).toISOString(),
          hold_until: null, created_by: 'demo-user-999', created_at: new Date(Date.now() - 6 * 86400000).toISOString(), updated_at: new Date(Date.now() - 5 * 86400000).toISOString() }) as unknown as T;
      }

      const ecRecips = path.match(/^\/crm\/email-campaigns\/([^/]+)\/recipients$/);
      if (ecRecips) {
        const cid = ecRecips[1];
        return list([
          { id: `${cid}-r1`, campaign_id: cid, email: 'rohan.mehta@example.com',  first_name: 'Rohan',  status: 'sent',    skip_reason: null, error: null, sent_at: new Date(Date.now() - 9 * 86400000).toISOString(), created_at: new Date(Date.now() - 9 * 86400000).toISOString() },
          { id: `${cid}-r2`, campaign_id: cid, email: 'anjali.nair@example.com',   first_name: 'Anjali', status: 'sent',    skip_reason: null, error: null, sent_at: new Date(Date.now() - 9 * 86400000).toISOString(), created_at: new Date(Date.now() - 9 * 86400000).toISOString() },
          { id: `${cid}-r3`, campaign_id: cid, email: 'suresh.rao@example.com',    first_name: 'Suresh', status: 'sent',    skip_reason: null, error: null, sent_at: new Date(Date.now() - 9 * 86400000).toISOString(), created_at: new Date(Date.now() - 9 * 86400000).toISOString() },
          { id: `${cid}-r4`, campaign_id: cid, email: 'kavya.iyer@example.com',    first_name: 'Kavya',  status: 'sent',    skip_reason: null, error: null, sent_at: new Date(Date.now() - 9 * 86400000).toISOString(), created_at: new Date(Date.now() - 9 * 86400000).toISOString() },
          { id: `${cid}-r5`, campaign_id: cid, email: 'delivery-fail@example.com', first_name: 'Manoj',  status: 'failed',  skip_reason: null, error: 'Mailbox full (452)', sent_at: new Date(Date.now() - 9 * 86400000).toISOString(), created_at: new Date(Date.now() - 9 * 86400000).toISOString() },
          { id: `${cid}-r6`, campaign_id: cid, email: 'bounced@invalid.example',   first_name: null,     status: 'skipped', skip_reason: 'suppressed_bounced', error: null, sent_at: null, created_at: new Date(Date.now() - 9 * 86400000).toISOString() },
        ]) as unknown as T;
      }
      const ecAnalytics = path.match(/^\/crm\/email-campaigns\/([^/]+)\/analytics$/);
      if (ecAnalytics) {
        const cid = ecAnalytics[1];
        return wrap({
          campaign: { id: cid, org_id: 'demo-org-999', client_id: null, name: 'July Newsletter — Product Updates', template_id: 'email-tpl-newsletter', subject: 'What’s new in Kinematic this month 🚀', body_html: '<p>Here’s what shipped this month…</p>', from_email: 'hello@kinematicapp.com', audience: { marketing_consent: true, status: ['customer'] }, status: 'completed', throttle_per_min: 240, total: 4200, sent: 4126, failed: 41, skipped: 33, launched_at: new Date(Date.now() - 9 * 86400000).toISOString(), completed_at: new Date(Date.now() - 9 * 86400000 + 25 * 60000).toISOString(), created_at: new Date(Date.now() - 11 * 86400000).toISOString(), updated_at: new Date(Date.now() - 9 * 86400000).toISOString() },
          totals: { recipients: 4200, queued: 0, sent: 4126, failed: 41, skipped: 33, delivered: 4061, bounced: 65, opened: 2489, clicked: 812, unsubscribed: 37 },
          open_rate: 0.613, click_rate: 0.200,
          skips: { no_email: 18, duplicate: 9, suppressed: 6 },
        }) as unknown as T;
      }
      const ecOne = path.match(/^\/crm\/email-campaigns\/([^/]+)$/);
      if (ecOne && !['entitlement', 'usage', 'preview', 'google'].includes(ecOne[1])) {
        const cid = ecOne[1];
        return wrap({ id: cid, org_id: 'demo-org-999', client_id: null, name: 'July Newsletter — Product Updates',
          template_id: 'email-tpl-newsletter', subject: 'What’s new in Kinematic this month 🚀', body_html: '<p>Here’s what shipped this month — smarter lead scoring, faster imports, and a refreshed pipeline board.</p>',
          from_email: 'hello@kinematicapp.com', audience: { marketing_consent: true, status: ['customer'] }, status: 'completed', throttle_per_min: 240,
          total: 4200, sent: 4126, failed: 41, skipped: 33, launched_at: new Date(Date.now() - 9 * 86400000).toISOString(), completed_at: new Date(Date.now() - 9 * 86400000 + 25 * 60000).toISOString(),
          created_at: new Date(Date.now() - 11 * 86400000).toISOString(), updated_at: new Date(Date.now() - 9 * 86400000).toISOString() }) as unknown as T;
      }
    }

    // CRM "Home" (lead-management home) — was empty (no demo handler).
    if (path === '/crm/home') {
      const near = CRM_LEADS.filter((l: any) => l.status === 'qualified').slice(0, 4).map((l: any) => ({
        id: l.id, name: `${l.first_name} ${l.last_name}`, score: l.score, score_grade: l.score_grade,
        lifecycle_stage: 'qualified', status: l.status, last_activity_at: l.last_activity_at ?? null,
        days_since_touch: 2, reason: 'High score, recently engaged',
      }));
      const acts = ['call', 'whatsapp', 'follow_up'] as const;
      const nextActions = CRM_LEADS.slice(0, 5).map((l: any, i: number) => ({
        lead_id: l.id, lead_name: `${l.first_name} ${l.last_name}`, action: acts[i % acts.length],
        label: `Follow up with ${l.first_name}`, reason: 'Due for next touch',
        urgency: (i < 2 ? 'high' : i < 4 ? 'medium' : 'low'),
        deeplink_path: `/dashboard/crm/leads/${l.id}`, score: l.score, score_grade: l.score_grade,
      }));
      return wrap({
        today_target: { has_target: true, achieved: 3, target: 6, progress_pct: 50, remaining: 3, headline: 'Halfway to today’s goal — 3 more conversions to hit target' },
        near_to_close: near,
        next_actions: nextActions,
        today_activity: { total: CRM_ACTIVITIES.length, by_type: { call: 4, email: 3, meeting: 2, task: 2, note: 1 }, last_activity_at: (CRM_ACTIVITIES[0] as any)?.completed_at ?? null },
        productivity_tips: [
          'Call your top-scored lead before noon — response rates are 2× higher.',
          'Send renewal reminders 15 days before the premium due date.',
          'Log every customer conversation to keep lead scores fresh.',
        ],
      }) as unknown as T;
    }

    // CRM org hierarchy (Settings → Hierarchy). Insurance shows a general
    // insurance org structure; generic shows a sales structure.
    if (path === '/crm/hierarchy/enabled')   return wrap({ enabled: true })                                       as unknown as T;
    if (path === '/crm/hierarchy/levels')    return list(isPharmaceuticalDemo() ? PHARMA_HIER_LEVELS : isInsuranceDemo() ? INS_HIER_LEVELS : GEN_HIER_LEVELS)   as unknown as T;
    if (path === '/crm/hierarchy/members')   return list(isPharmaceuticalDemo() ? PHARMA_HIER_MEMBERS : isInsuranceDemo() ? INS_HIER_MEMBERS : GEN_HIER_MEMBERS) as unknown as T;

    {
      const leadById = path.match(/^\/crm\/leads\/([^/]+)$/);
      if (leadById) return wrap(CRM_LEADS.find(l => l.id === leadById[1]) || CRM_LEADS[0]) as unknown as T;
      const dealById = path.match(/^\/crm\/deals\/([^/]+)$/);
      if (dealById) return wrap(CRM_DEALS.find(d => d.id === dealById[1]) || CRM_DEALS[0]) as unknown as T;
      const acctById = path.match(/^\/crm\/accounts\/([^/]+)$/);
      if (acctById) return wrap(CRM_ACCOUNTS.find(a => a.id === acctById[1]) || CRM_ACCOUNTS[0]) as unknown as T;
      const ctcById = path.match(/^\/crm\/contacts\/([^/]+)$/);
      if (ctcById) return wrap(CRM_CONTACTS.find(c => c.id === ctcById[1]) || CRM_CONTACTS[0]) as unknown as T;

      if (/^\/crm\/leads\/[^/]+\/activities$/.test(path))    return list(CRM_ACTIVITIES.slice(0, 4)) as unknown as T;
      if (/^\/crm\/leads\/[^/]+\/deals$/.test(path))         return list(CRM_DEALS.slice(0, 2)) as unknown as T;
      if (/^\/crm\/leads\/[^/]+\/score-history$/.test(path)) return list([]) as unknown as T;
      {
        // History gets a deal-id-keyed mock so the History card in the
        // deal-detail page has rows to render in the demo account.
        const dealHistM = path.match(/^\/crm\/deals\/([^/]+)\/history$/);
        if (dealHistM) return mockDealHistory(dealHistM[1]) as unknown as T;
      }
      if (/^\/crm\/deals\/[^/]+\/(activities|contacts|notes|line-items)$/.test(path)) return list([]) as unknown as T;
      if (/^\/crm\/accounts\/[^/]+\/contacts$/.test(path))   return list(CRM_CONTACTS.slice(0, 3))  as unknown as T;
      if (/^\/crm\/accounts\/[^/]+\/deals$/.test(path))      return list(CRM_DEALS.slice(0, 3))     as unknown as T;
      if (/^\/crm\/accounts\/[^/]+\/activities$/.test(path)) return list(CRM_ACTIVITIES.slice(0, 3))as unknown as T;
      if (/^\/crm\/accounts\/[^/]+\/notes$/.test(path))      return list([])                        as unknown as T;
      if (/^\/crm\/contacts\/[^/]+\/(activities|deals|notes|emails)$/.test(path)) return list([]) as unknown as T;
    }

    if (path === '/crm/analytics/dashboard-complete')      return wrap(CRM_DASHBOARD_COMPLETE) as unknown as T;
    if (path === '/crm/analytics/dashboard-summary')       return wrap(CRM_DASHBOARD_SUMMARY)  as unknown as T;
    if (path === '/crm/analytics/pipeline-value')          return wrap(CRM_PIPELINE_VALUE)     as unknown as T;
    if (path === '/crm/analytics/funnel')                  return wrap(CRM_FUNNEL)             as unknown as T;
    if (path === '/crm/analytics/win-rate')                return wrap(CRM_WIN_RATE)           as unknown as T;
    if (path === '/crm/analytics/sales-cycle')             return wrap(CRM_SALES_CYCLE)        as unknown as T;
    if (path === '/crm/analytics/forecast')                return wrap(CRM_FORECAST)           as unknown as T;
    if (path === '/crm/analytics/activity-heatmap')        return wrap(CRM_HEATMAP)            as unknown as T;
    if (path === '/crm/analytics/lead-source-roi')         return wrap(CRM_LEAD_SOURCE_ROI)    as unknown as T;
    if (path === '/crm/analytics/lead-score-distribution') return wrap(CRM_SCORE_DIST)         as unknown as T;
    if (path === '/crm/analytics/by-state')                return list([])                     as unknown as T;

    if (path === '/crm/analytics/lead-velocity')            return wrap(CRM_LEAD_VELOCITY)          as unknown as T;
    if (path === '/crm/analytics/time-to-first-touch')      return wrap(CRM_TIME_TO_FIRST_TOUCH)    as unknown as T;
    if (path === '/crm/analytics/stuck-leads')              return wrap(CRM_STUCK_LEADS_KPI)        as unknown as T;
    if (path === '/crm/analytics/lost-reasons')             return wrap(CRM_LOST_REASONS)           as unknown as T;
    if (path === '/crm/analytics/won-reasons')              return wrap(CRM_WON_REASONS)            as unknown as T;
    if (path === '/crm/analytics/disqualification-reasons') return wrap(CRM_DISQUAL_REASONS)        as unknown as T;
    if (path === '/crm/analytics/stage-conversion')         return wrap(CRM_STAGE_CONVERSION)       as unknown as T;
    if (path === '/crm/analytics/lead-aging')               return wrap(CRM_LEAD_AGING)             as unknown as T;
    if (path === '/crm/analytics/cohort-conversion')        return wrap(CRM_COHORT_CONVERSION)      as unknown as T;
    if (path === '/crm/analytics/engagement-comparison')    return wrap(CRM_ENGAGEMENT_COMPARISON)  as unknown as T;
    if (path === '/crm/analytics/days-since-touch')         return wrap(CRM_DAYS_SINCE_TOUCH)       as unknown as T;
    if (path === '/crm/analytics/score-band-conversion')    return wrap(CRM_SCORE_BAND_CONVERSION)  as unknown as T;
    if (path === '/crm/analytics/territory-conversion')     return wrap(CRM_TERRITORY_CONVERSION)   as unknown as T;
    if (path === '/crm/analytics/touchpoints-to-response')  return wrap(CRM_TOUCHPOINTS_TO_RESPONSE)as unknown as T;
    if (path === '/crm/analytics/leads-at-risk')            return wrap(CRM_LEADS_AT_RISK)          as unknown as T;

    // ── Market Intelligence demo (steel / Tata Tiscon flavour) ──
    if (path.startsWith('/crm/analytics/intel/')) {
      const DEMO_INTEL_SHARE = [
        { competitor_key: 'jindal panther', competitor: 'Jindal Panther', mentions: 28, we_winning: 9, we_losing: 19, lose_rate_pct: 67.9 },
        { competitor_key: 'jsw neosteel', competitor: 'JSW Neosteel', mentions: 21, we_winning: 12, we_losing: 9, lose_rate_pct: 42.9 },
        { competitor_key: 'sail', competitor: 'SAIL', mentions: 14, we_winning: 8, we_losing: 6, lose_rate_pct: 42.9 },
        { competitor_key: 'kamdhenu', competitor: 'Kamdhenu', mentions: 9, we_winning: 6, we_losing: 3, lose_rate_pct: 33.3 },
        { competitor_key: 'vizag', competitor: 'Vizag Steel', mentions: 6, we_winning: 5, we_losing: 1, lose_rate_pct: 16.7 },
      ];
      const DEMO_INTEL_PRICE = [
        { competitor_key: 'jindal panther', competitor: 'Jindal Panther', avg_price_delta: -1.8, samples: 14 },
        { competitor_key: 'jsw neosteel', competitor: 'JSW Neosteel', avg_price_delta: -0.6, samples: 11 },
        { competitor_key: 'sail', competitor: 'SAIL', avg_price_delta: 0.9, samples: 7 },
        { competitor_key: 'kamdhenu', competitor: 'Kamdhenu', avg_price_delta: -2.4, samples: 5 },
      ];
      const DEMO_INTEL_BREAKDOWN = [
        { signal_type: 'price', count: 31 },
        { signal_type: 'competitor_mention', count: 24 },
        { signal_type: 'intent', count: 12 },
        { signal_type: 'stockout', count: 7 },
        { signal_type: 'timeline', count: 6 },
        { signal_type: 'quality', count: 4 },
      ];
      const DEMO_INTEL_BYCITY = [
        { city: 'Mumbai', mentions: 22, we_winning: 7, we_losing: 15 },
        { city: 'Pune', mentions: 18, we_winning: 11, we_losing: 7 },
        { city: 'Nagpur', mentions: 12, we_winning: 8, we_losing: 4 },
        { city: 'Nashik', mentions: 9, we_winning: 6, we_losing: 3 },
        { city: 'Thane', mentions: 7, we_winning: 3, we_losing: 4 },
      ];
      const DEMO_INTEL_TREND = [
        { month: '2026-01', mentions: 9, we_losing: 5 },
        { month: '2026-02', mentions: 12, we_losing: 6 },
        { month: '2026-03', mentions: 15, we_losing: 7 },
        { month: '2026-04', mentions: 14, we_losing: 9 },
        { month: '2026-05', mentions: 18, we_losing: 8 },
        { month: '2026-06', mentions: 20, we_losing: 11 },
      ];
      const DEMO_INTEL_FEED = [
        { id: 'sig-1', created_at: '2026-06-28T09:12:00Z', signal_type: 'price', competitor_name: 'Jindal Panther', stance: 'we_losing', price_delta: -2, city: 'Mumbai', body: 'Contractor says Jindal quoted ₹2/kg less for 12mm at the Andheri site.', lead_id: null },
        { id: 'sig-2', created_at: '2026-06-27T15:40:00Z', signal_type: 'stockout', competitor_name: null, stance: 'we_winning', price_delta: null, city: 'Pune', body: 'Dealer out of 16mm from JSW — customer switched the order to us.', lead_id: null },
        { id: 'sig-3', created_at: '2026-06-27T11:05:00Z', signal_type: 'intent', competitor_name: 'SAIL', stance: 'we_losing', price_delta: null, city: 'Mumbai', body: 'Builder leaning to SAIL for the next two towers on credit terms.', lead_id: null },
        { id: 'sig-4', created_at: '2026-06-26T18:20:00Z', signal_type: 'quality', competitor_name: 'Kamdhenu', stance: 'we_winning', price_delta: null, city: 'Nagpur', body: 'Mason prefers our rebar bendability over Kamdhenu after a site trial.', lead_id: null },
        { id: 'sig-5', created_at: '2026-06-25T08:55:00Z', signal_type: 'timeline', competitor_name: null, stance: 'neutral', price_delta: null, city: 'Nashik', body: 'Purchase expected next month once slab work starts.', lead_id: null },
      ];
      if (path === '/crm/analytics/intel/competitor-share') return wrap(DEMO_INTEL_SHARE) as unknown as T;
      if (path === '/crm/analytics/intel/competitor-price') return wrap(DEMO_INTEL_PRICE) as unknown as T;
      if (path === '/crm/analytics/intel/signal-breakdown') return wrap(DEMO_INTEL_BREAKDOWN) as unknown as T;
      if (path === '/crm/analytics/intel/by-city') return wrap(DEMO_INTEL_BYCITY) as unknown as T;
      if (path === '/crm/analytics/intel/trend') return wrap(DEMO_INTEL_TREND) as unknown as T;
      if (path === '/crm/analytics/intel/feed') return wrap(DEMO_INTEL_FEED) as unknown as T;
    }

    if (path === '/crm/dashboard-layouts/analytics')        return wrap(CRM_ANALYTICS_LAYOUT)       as unknown as T;
    if (path === '/crm/dashboard-layouts/overview')         return wrap(CRM_OVERVIEW_LAYOUT)        as unknown as T;
    if (path === '/crm/dashboard-layouts/ffm')              return wrap(null)                       as unknown as T;

    // ── FFM analytics: added widgets + report endpoints (src/lib/demo/ffmPlusDemo.ts) ──
    { const ffmPlus = matchFfmPlusDemo(path, query, { outletCoverage: mockOutletCoverage(), users: mockUsers().data as never }); if (ffmPlus !== undefined) return ffmPlus as unknown as T; }

    // ── FFM (Field Force Management) analytics — 16 widgets ─────────────
    if (path.startsWith('/analytics/ffm/')) {
      const FES = [
        { id: 'fe-1', name: 'Arjun Sharma' },
        { id: 'fe-2', name: 'Priya Patel' },
        { id: 'fe-3', name: 'Rahul Verma' },
        { id: 'fe-4', name: 'Anjali Singh' },
        { id: 'fe-5', name: 'Vikram Reddy' },
        { id: 'fe-6', name: 'Suresh Kumar' },
        { id: 'fe-7', name: 'Kavita Rao' },
        { id: 'fe-8', name: 'Manish Iyer' },
      ];
      const sub = path.slice('/analytics/ffm/'.length);
      switch (sub) {
        case 'beat-adherence':
          return wrap(FES.map((fe, i) => {
            const planned = 12 + (i % 5);
            const visited = Math.max(0, planned - (i % 4));
            return { fe_id: fe.id, fe_name: fe.name, planned, visited, adherence_pct: Math.round((visited / planned) * 1000) / 10 };
          })) as unknown as T;
        case 'outlet-coverage':
          return wrap(FES.map((fe, i) => {
            const universe = 80 + i * 6;
            const visited_mtd = Math.round(universe * (0.62 + (i % 4) * 0.07));
            return { fe_id: fe.id, fe_name: fe.name, universe, visited_mtd, coverage_pct: Math.round((visited_mtd / universe) * 1000) / 10 };
          })) as unknown as T;
        case 'frequency-compliance':
          return wrap([
            { outlet_type: 'Kirana',       due_visits: 240, on_time: 198, compliance_pct: 82.5 },
            { outlet_type: 'Modern Trade', due_visits: 84,  on_time: 76,  compliance_pct: 90.5 },
            { outlet_type: 'Pharmacy',     due_visits: 56,  on_time: 48,  compliance_pct: 85.7 },
            { outlet_type: 'Cosmetics',    due_visits: 42,  on_time: 31,  compliance_pct: 73.8 },
            { outlet_type: 'Wholesale',    due_visits: 28,  on_time: 26,  compliance_pct: 92.9 },
          ]) as unknown as T;
        case 'productive-calls':
          return wrap(FES.map((fe, i) => {
            const visits = 35 + i * 4;
            const productive = Math.round(visits * (0.55 + (i % 5) * 0.06));
            return { fe_id: fe.id, fe_name: fe.name, visits, productive, productive_pct: Math.round((productive / visits) * 1000) / 10 };
          })) as unknown as T;
        case 'order-strike-rate':
          return wrap(FES.map((fe, i) => {
            const visits = 38 + i * 3;
            const orders = Math.round(visits * (0.42 + (i % 6) * 0.05));
            return { fe_id: fe.id, fe_name: fe.name, visits, orders, strike_pct: Math.round((orders / visits) * 1000) / 10 };
          })) as unknown as T;
        case 'aov':
          return wrap(Array.from({ length: 8 }, (_, i) => ({
            week: `W${i + 1}`,
            aov_inr: 4200 + i * 280 + (i % 3) * 150,
            orders:  120 + i * 14,
          }))) as unknown as T;
        case 'new-outlets':
          return wrap(FES.map((fe, i) => ({ fe_id: fe.id, fe_name: fe.name, new_outlet_count: 2 + ((i * 3) % 11) }))) as unknown as T;
        case 'visit-duration':
          return wrap([
            { bucket: '<2 min (drive-by)', visit_count: 42 },
            { bucket: '2-5 min',           visit_count: 128 },
            { bucket: '5-20 min',          visit_count: 312 },
            { bucket: '20-30 min',         visit_count: 96 },
            { bucket: '30 min+',           visit_count: 48 },
          ]) as unknown as T;
        case 'idle-heatmap': {
          const rows: Array<{ fe_name: string; hour: number; idle_min: number }> = [];
          for (const fe of FES.slice(0, 5)) {
            for (let h = 9; h <= 18; h++) {
              rows.push({ fe_name: fe.name, hour: h, idle_min: Math.max(0, (h * 7 + fe.name.length) % 45) });
            }
          }
          return wrap(rows) as unknown as T;
        }
        case 'distance-travelled':
          return wrap(Array.from({ length: 14 }, (_, i) => {
            const km = 38 + (i % 5) * 11 + (i % 3) * 4;
            return {
              day: new Date(Date.now() - (13 - i) * 86400000).toISOString().slice(0, 10),
              km_total: km,
            };
          })) as unknown as T;
        case 'off-route':
          return wrap([
            { outlet_name: 'Shree Krishna Stores', fe_name: 'Arjun Sharma', distance_km: 4.2, planned_beat: 'Andheri-W-Beat-3',  visited_at: new Date(Date.now() - 2 * 86400000).toISOString() },
            { outlet_name: 'Bansal Provision',     fe_name: 'Priya Patel',  distance_km: 7.8, planned_beat: 'Borivali-Beat-1',    visited_at: new Date(Date.now() - 3 * 86400000).toISOString() },
            { outlet_name: 'Saraswati Kirana',     fe_name: 'Rahul Verma',  distance_km: 3.1, planned_beat: 'Koramangala-Beat-2', visited_at: new Date(Date.now() - 1 * 86400000).toISOString() },
            { outlet_name: 'MK Modern Grocers',    fe_name: 'Anjali Singh', distance_km: 6.4, planned_beat: 'HSR-Beat-1',         visited_at: new Date(Date.now() - 4 * 86400000).toISOString() },
            { outlet_name: 'Annapurna Foods',      fe_name: 'Vikram Reddy', distance_km: 5.5, planned_beat: 'Jubilee-Beat-2',     visited_at: new Date(Date.now() - 5 * 86400000).toISOString() },
          ]) as unknown as T;
        case 'attendance-punctuality':
          return wrap(FES.map((fe, i) => ({
            fe_id: fe.id, fe_name: fe.name,
            on_time: 18 - (i % 4),
            late:    (i % 5),
            absent:  (i % 3),
          }))) as unknown as T;
        case 'stuck-fes':
          return wrap([
            { fe_id: 'fe-7', fe_name: 'Kavita Rao',  days_since_last_activity: 8,  last_visit_at: new Date(Date.now() -  8 * 86400000).toISOString() },
            { fe_id: 'fe-3', fe_name: 'Rahul Verma', days_since_last_activity: 4,  last_visit_at: new Date(Date.now() -  4 * 86400000).toISOString() },
            { fe_id: 'fe-8', fe_name: 'Manish Iyer', days_since_last_activity: 11, last_visit_at: new Date(Date.now() - 11 * 86400000).toISOString() },
          ]) as unknown as T;
        case 'security-violations':
          return wrap(FES.map((fe, i) => {
            const mock_location = (i % 5 === 0) ? 1 : 0;
            const vpn_detected  = (i % 7 === 0) ? 1 : 0;
            return { fe_id: fe.id, fe_name: fe.name, mock_location, vpn_detected, violation_count: mock_location + vpn_detected };
          })) as unknown as T;
        case 'form-completion':
          return wrap(FES.map((fe, i) => {
            const required = 24 + (i % 6) * 3;
            const submitted = Math.max(0, required - (i % 5) - 1);
            return { fe_id: fe.id, fe_name: fe.name, required, submitted, completion_pct: Math.round((submitted / required) * 1000) / 10 };
          })) as unknown as T;
        case 'top-performers':
          return wrap(FES.map((fe, i) => ({
            fe_id: fe.id, fe_name: fe.name,
            revenue_inr:      580000 - i * 42000,
            orders:           138 - i * 8,
            outlets_covered:   62 - i * 3,
          })).sort((a, b) => b.revenue_inr - a.revenue_inr)) as unknown as T;
      }
    }

    if (path === '/misc/clients') {
      return list([
        { id: 'demo-client-1', name: 'Acme Corp',         is_active: true },
        { id: 'demo-client-2', name: 'Globex Industries', is_active: true },
        { id: 'demo-client-3', name: 'Wayne Enterprises', is_active: true },
      ]) as unknown as T;
    }
    if (path === '/misc/security/alerts/all') return wrap({ data: SECURITY_ALERTS, totalCount: SECURITY_ALERTS.length }) as unknown as T;
    if (path === '/notifications/history') {
      // Sent-notification history (bell / push broadcasts). The page reads
      // `data.data` for rows and `data.totalCount` for paging, so mirror the
      // security-alerts wrap shape rather than a bare list.
      const notifs = [
        { id: 'ntf-1', title: 'Monthly targets published', body: 'Your August sales targets are live — check the dashboard for your beat-wise break-up.', priority: 'info',    audience_summary: 'All field executives (145)',   created_at: new Date(Date.now() - 3 * 3600000).toISOString(),  recipients_count: 145, read_count: 118, send_push: true },
        { id: 'ntf-2', title: 'App update required',       body: 'Please update the Kinematic app to v4.3 before your next beat to get the new visit form.', priority: 'warning', audience_summary: 'All users (162)',              created_at: new Date(Date.now() - 1 * 86400000).toISOString(), recipients_count: 162, read_count: 150, send_push: true },
        { id: 'ntf-3', title: 'Diwali holiday notice',     body: 'Office and all DCs remain closed on 20 Oct for Diwali. Field visits are optional that day.', priority: 'info',    audience_summary: 'Bangalore, Mumbai, Delhi (98)', created_at: new Date(Date.now() - 2 * 86400000).toISOString(), recipients_count: 98,  read_count: 92,  send_push: false },
        { id: 'ntf-4', title: 'New scheme: Aashirvaad Atta', body: 'Buy 2 get ₹30 off scheme is live — push at modern-trade outlets this week.', priority: 'info', audience_summary: 'Supervisors (18)', created_at: new Date(Date.now() - 4 * 86400000).toISOString(), recipients_count: 18, read_count: 16, send_push: true },
        { id: 'ntf-5', title: 'Attendance reminder',       body: 'Mark check-in with live location before starting your first visit of the day.', priority: 'warning', audience_summary: 'Executives below 80% (24)', created_at: new Date(Date.now() - 6 * 86400000).toISOString(), recipients_count: 24,  read_count: 20,  send_push: true },
        { id: 'ntf-6', title: 'Congrats to top performers', body: 'Priya Patel and Arjun Sharma topped last week’s conversions. Great work, team!', priority: 'success', audience_summary: 'All field executives (145)', created_at: new Date(Date.now() - 8 * 86400000).toISOString(), recipients_count: 145, read_count: 130, send_push: false },
      ];
      return wrap({ data: notifs, totalCount: notifs.length }) as unknown as T;
    }
    if (path === '/candidates' || path.startsWith('/candidates?')) {
      return list(HR_CANDIDATES) as unknown as T;
    }
    if (/^\/candidates\/[^/]+\/documents$/.test(path)) return list([]) as unknown as T;
    if (path === '/forms/submissions' || path === '/builder/forms/admin/submissions') {
      return wrap({ data: [], total: 0 }) as unknown as T;
    }
    if (path === '/broadcast/admin') return mockBroadcastAdmin() as unknown as T;
    // Automated Route Plans (/dashboard/route-automation): the method catalog,
    // saved policy and each rep's location readiness. Served in full so the demo
    // shows every method + vehicle option a real account has.
    if (path === '/route-plans/autoplan/methods')
      return wrap({ methods: DEMO_AUTOPLAN_METHODS, vehicle_types: DEMO_VEHICLE_TYPES }) as unknown as T;
    if (path === '/route-plans/autoplan/policy')
      return wrap(getDemoPolicy()) as unknown as T;
    if (path === '/route-plans/autoplan/field-execs')
      return wrap(listDemoFieldExecs(((mockUsers() as { data?: DemoUser[] })?.data ?? []))) as unknown as T;
    if (path === '/route-plans/summary')     return wrap(ROUTE_PLAN_SUMMARY) as unknown as T;
    // Route Deviations (module route_deviation). Previously unmocked, so the
    // path fell into the plan-by-id matcher below and came back as ONE PLAN
    // OBJECT — the page then called .map on it and crashed the whole route
    // ("Application error"). Serve a proper array of off-route check-ins.
    if (path === '/route-plans/deviations') {
      const dDate = query.get('date') || new Date().toISOString().slice(0, 10);
      const at = (h: number, mi: number) => `${dDate}T${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}:00+05:30`;
      return list([
        { outlet_id: 'demo-dev-1', rep_id: 'demo-fe-1', rep_name: 'Arjun Sharma',  plan_date: dDate, territory_label: 'Bangalore North Beat (Demo)', store_name: 'Star Market - HSR Layout',        store_lat: 12.9116, store_lng: 77.6389, checkin_at: at(10, 12), checkin_lat: 12.9051, checkin_lng: 77.6527, distance_m: 1240, geofence_radius_m: 100, status: 'visited', alerted_at: at(10, 13) },
        { outlet_id: 'demo-dev-2', rep_id: 'demo-fe-2', rep_name: 'Priya Patel',   plan_date: dDate, territory_label: 'Bangalore North Beat 2',      store_name: 'Big Bazaar - Indiranagar',        store_lat: 12.9784, store_lng: 77.6408, checkin_at: at(11, 35), checkin_lat: 12.9812, checkin_lng: 77.6455, distance_m: 620,  geofence_radius_m: 150, status: 'visited', alerted_at: null },
        { outlet_id: 'demo-dev-3', rep_id: 'demo-fe-3', rep_name: 'Rahul Verma',   plan_date: dDate, territory_label: 'Delhi Central Beat 1',        store_name: 'Maharaja Bazaar - Delhi 2',       store_lat: 28.6139, store_lng: 77.2090, checkin_at: at(12, 4),  checkin_lat: 28.6362, checkin_lng: 77.2210, distance_m: 2680, geofence_radius_m: 100, status: 'visited', alerted_at: at(12, 6) },
        { outlet_id: 'demo-dev-4', rep_id: 'demo-fe-5', rep_name: 'Amit Singh',    plan_date: dDate, territory_label: 'Hyderabad East Beat 3',       store_name: 'Sai Provisions - Hyderabad 1',    store_lat: 17.3850, store_lng: 78.4867, checkin_at: at(15, 48), checkin_lat: 17.3892, checkin_lng: 78.4920, distance_m: 340,  geofence_radius_m: 100, status: 'visited', alerted_at: null },
        { outlet_id: 'demo-dev-5', rep_id: 'demo-fe-6', rep_name: 'Karthik Pillai', plan_date: dDate, territory_label: 'Pune Central Beat 2',        store_name: 'Vinayak Traders - Pune 3',        store_lat: 18.5204, store_lng: 73.8567, checkin_at: at(16, 21), checkin_lat: 18.5304, checkin_lng: 73.8660, distance_m: 980,  geofence_radius_m: 200, status: 'visited', alerted_at: null },
      ]) as unknown as T;
    }
    // Outlet Priorities editor reads cadence/priority per store. Also
    // previously swallowed by the plan-by-id matcher (object instead of list).
    if (path === '/route-plans/outlet-frequency') {
      const sList = ((mockStores() as { data?: Array<{ id: string }> })?.data ?? []);
      const freqs = ['weekly', 'bi_weekly', 'monthly', 'daily'];
      const prios = ['high', 'normal', 'low'];
      return list(sList.slice(0, 12).map((s, i) => ({
        store_id: s.id, frequency: freqs[i % freqs.length], priority: prios[i % prios.length],
        last_visited_at: i % 3 === 0 ? null : new Date(Date.now() - (i + 3) * 86400000).toISOString(),
        is_active: true,
      }))) as unknown as T;
    }
    {
      const planById = path.match(/^\/route-plans\/([^/]+)$/);
      // Only real plan-detail fetches belong here — every known static
      // sub-route must be excluded or it comes back as a single plan object
      // and crashes list pages (.map is not a function → "Application error").
      const NOT_PLAN_IDS = ['summary', 'deviations', 'outlet-frequency', 'imports', 'me', 'my-plan', 'optimize', 'auto-plan', 'auto-generate', 'bulk-import'];
      if (planById && !NOT_PLAN_IDS.includes(planById[1])) {
        return wrap(ACTIVE_ROUTE_PLANS.find(p => p.id === planById[1]) || ACTIVE_ROUTE_PLANS[0]) as unknown as T;
      }
    }

    if (path === '/hr/dashboard' || path === '/hr/summary') {
      const by_stage: Record<string, number> = {};
      for (const c of HR_CANDIDATES) by_stage[c.stage] = (by_stage[c.stage] || 0) + 1;
      return wrap({ pipeline: HR_CANDIDATES, by_stage, total: HR_CANDIDATES.length }) as unknown as T;
    }

    // ── Leave Management (My Leave / Approvals / Regularize / Settings) ──────
    // leaveApi hits /api/v1/leave/* (base stripped to /leave/*). None were
    // mocked, so every leave surface fell through to the empty catch-all and
    // rendered "No leave …". Mock the list endpoints with internally consistent
    // sample data — requests + balances reference the same leave-type ids, and
    // holidays follow the current calendar year.
    {
      const yr = new Date().getFullYear();
      const dISO = (off: number) => new Date(Date.now() + off * 86400000).toISOString().slice(0, 10);
      const tISO = (off: number) => new Date(Date.now() + off * 86400000).toISOString();
      if (path === '/leave/types') return list([
        { id: 'lt-cl', name: 'Casual Leave', code: 'CL', is_paid: true,  annual_quota: 12,   allow_half_day: true,  max_carry_forward: 6,    requires_attachment: false, color: '#3E9EFF', is_active: true, position: 1 },
        { id: 'lt-sl', name: 'Sick Leave',   code: 'SL', is_paid: true,  annual_quota: 8,    allow_half_day: true,  max_carry_forward: 0,    requires_attachment: false, color: '#F5A623', is_active: true, position: 2 },
        { id: 'lt-el', name: 'Earned Leave', code: 'EL', is_paid: true,  annual_quota: 15,   allow_half_day: false, max_carry_forward: 30,   requires_attachment: false, color: '#00D97E', is_active: true, position: 3 },
        { id: 'lt-lop', name: 'Loss of Pay', code: 'LOP', is_paid: false, annual_quota: null, allow_half_day: true,  max_carry_forward: null, requires_attachment: false, color: '#9B6EFF', is_active: true, position: 4 },
      ]) as unknown as T;
      if (path === '/leave/holidays') return list([
        { id: 'hol-1', holiday_date: `${yr}-01-26`, name: 'Republic Day',      is_optional: false },
        { id: 'hol-2', holiday_date: `${yr}-03-14`, name: 'Holi',              is_optional: false },
        { id: 'hol-3', holiday_date: `${yr}-08-15`, name: 'Independence Day',  is_optional: false },
        { id: 'hol-4', holiday_date: `${yr}-10-02`, name: 'Gandhi Jayanti',    is_optional: false },
        { id: 'hol-5', holiday_date: `${yr}-10-20`, name: 'Diwali',            is_optional: false },
        { id: 'hol-6', holiday_date: `${yr}-12-25`, name: 'Christmas',         is_optional: true },
      ]) as unknown as T;
      if (path === '/leave/balances') return list([
        { leave_type_id: 'lt-cl', name: 'Casual Leave', code: 'CL', color: '#3E9EFF', is_paid: true,  unlimited: false, entitled: 12, used: 4, pending: 1, available: 7 },
        { leave_type_id: 'lt-sl', name: 'Sick Leave',   code: 'SL', color: '#F5A623', is_paid: true,  unlimited: false, entitled: 8,  used: 2, pending: 0, available: 6 },
        { leave_type_id: 'lt-el', name: 'Earned Leave', code: 'EL', color: '#00D97E', is_paid: true,  unlimited: false, entitled: 15, used: 5, pending: 2, available: 8 },
        { leave_type_id: 'lt-lop', name: 'Loss of Pay', code: 'LOP', color: '#9B6EFF', is_paid: false, unlimited: true,  entitled: 0,  used: 1, pending: 0, available: 0 },
      ]) as unknown as T;
      if (path === '/leave/requests') return list([
        { id: 'lv-1', user_id: 'demo-user-999', leave_type_id: 'lt-el', from_date: dISO(-20), to_date: dISO(-18), half_day_start: false, half_day_end: false, days: 3,   reason: 'Family function out of town', contact_number: '9000000001', attachment_url: null, status: 'approved',  approver_id: 'fe3', decided_by: 'fe3', decided_at: tISO(-22), decision_note: null, created_at: tISO(-25), leave_type_name: 'Earned Leave', leave_type_code: 'EL', color: '#00D97E' },
        { id: 'lv-2', user_id: 'demo-user-999', leave_type_id: 'lt-cl', from_date: dISO(6),   to_date: dISO(6),   half_day_start: false, half_day_end: false, days: 1,   reason: 'Personal work',              contact_number: '9000000001', attachment_url: null, status: 'pending',   approver_id: 'fe3', decided_by: null,  decided_at: null,     decision_note: null, created_at: tISO(-1),  leave_type_name: 'Casual Leave', leave_type_code: 'CL', color: '#3E9EFF' },
        { id: 'lv-3', user_id: 'demo-user-999', leave_type_id: 'lt-sl', from_date: dISO(-8),  to_date: dISO(-8),  half_day_start: false, half_day_end: false, days: 1,   reason: 'Fever',                      contact_number: '9000000001', attachment_url: null, status: 'rejected',  approver_id: 'fe3', decided_by: 'fe3', decided_at: tISO(-7),  decision_note: 'Please submit a medical certificate for sick leave.', created_at: tISO(-9), leave_type_name: 'Sick Leave', leave_type_code: 'SL', color: '#F5A623' },
        { id: 'lv-4', user_id: 'demo-user-999', leave_type_id: 'lt-cl', from_date: dISO(-3),  to_date: dISO(-3),  half_day_start: true,  half_day_end: false, days: 0.5, reason: 'Half day — bank work',       contact_number: null,         attachment_url: null, status: 'approved',  approver_id: 'fe3', decided_by: 'fe3', decided_at: tISO(-4),  decision_note: null, created_at: tISO(-5),  leave_type_name: 'Casual Leave', leave_type_code: 'CL', color: '#3E9EFF' },
        { id: 'lv-5', user_id: 'demo-user-999', leave_type_id: 'lt-el', from_date: dISO(-40), to_date: dISO(-38), half_day_start: false, half_day_end: false, days: 3,   reason: 'Vacation (plans changed)',   contact_number: null,         attachment_url: null, status: 'cancelled', approver_id: null,  decided_by: null,  decided_at: null,     decision_note: null, created_at: tISO(-45), leave_type_name: 'Earned Leave', leave_type_code: 'EL', color: '#00D97E' },
      ]) as unknown as T;
      if (path === '/leave/requests/pending') return list([
        { id: 'lvp-1', user_id: 'fe1', user_name: 'Arjun Sharma', leave_type_id: 'lt-cl', from_date: dISO(3), to_date: dISO(4), half_day_start: false, half_day_end: false, days: 2, reason: 'Sister’s wedding',    contact_number: '9812345678', attachment_url: null, status: 'pending', approver_id: 'demo-user-999', decided_by: null, decided_at: null, decision_note: null, created_at: tISO(-1), leave_type_name: 'Casual Leave', leave_type_code: 'CL', color: '#3E9EFF' },
        { id: 'lvp-2', user_id: 'fe2', user_name: 'Priya Patel',  leave_type_id: 'lt-sl', from_date: dISO(1), to_date: dISO(2), half_day_start: false, half_day_end: false, days: 2, reason: 'Viral fever',         contact_number: '9898111222', attachment_url: null, status: 'pending', approver_id: 'demo-user-999', decided_by: null, decided_at: null, decision_note: null, created_at: tISO(-1), leave_type_name: 'Sick Leave',   leave_type_code: 'SL', color: '#F5A623' },
        { id: 'lvp-3', user_id: 'fe3', user_name: 'Rahul Verma',  leave_type_id: 'lt-el', from_date: dISO(8), to_date: dISO(12), half_day_start: false, half_day_end: false, days: 5, reason: 'Annual vacation',     contact_number: '9765432109', attachment_url: null, status: 'pending', approver_id: 'demo-user-999', decided_by: null, decided_at: null, decision_note: null, created_at: tISO(-2), leave_type_name: 'Earned Leave', leave_type_code: 'EL', color: '#00D97E' },
        { id: 'lvp-4', user_id: 'fe4', user_name: 'Sneha Reddy',  leave_type_id: 'lt-cl', from_date: dISO(5), to_date: dISO(5), half_day_start: false, half_day_end: true, days: 0.5, reason: 'Half day — personal', contact_number: '9900887766', attachment_url: null, status: 'pending', approver_id: 'demo-user-999', decided_by: null, decided_at: null, decision_note: null, created_at: tISO(0),  leave_type_name: 'Casual Leave', leave_type_code: 'CL', color: '#3E9EFF' },
      ]) as unknown as T;
      if (path === '/leave/calendar') return list([
        { id: 'cal-1', user_id: 'fe1', user_name: 'Arjun Sharma', leave_type_id: 'lt-cl', from_date: dISO(3), to_date: dISO(4),  half_day_start: false, half_day_end: false, days: 2, status: 'pending',  leave_type_name: 'Casual Leave', color: '#3E9EFF' },
        { id: 'cal-2', user_id: 'fe3', user_name: 'Rahul Verma',  leave_type_id: 'lt-el', from_date: dISO(8), to_date: dISO(12), half_day_start: false, half_day_end: false, days: 5, status: 'pending',  leave_type_name: 'Earned Leave', color: '#00D97E' },
        { id: 'cal-3', user_id: 'demo-user-999', user_name: 'Demo Admin', leave_type_id: 'lt-cl', from_date: dISO(6), to_date: dISO(6), half_day_start: false, half_day_end: false, days: 1, status: 'pending', leave_type_name: 'Casual Leave', color: '#3E9EFF' },
      ]) as unknown as T;
      if (path === '/leave/regularizations') return list([
        { id: 'rg-1', user_id: 'demo-user-999', att_date: dISO(-2), type: 'missing_checkout', requested_checkin_at: null, requested_checkout_at: tISO(-2), reason: 'Forgot to check out after the last field visit', status: 'approved', decided_by: 'fe3', decided_at: tISO(-1), decision_note: null, created_at: tISO(-2), user_name: 'Demo Admin' },
        { id: 'rg-2', user_id: 'demo-user-999', att_date: dISO(-5), type: 'wfh',              requested_checkin_at: tISO(-5), requested_checkout_at: tISO(-5), reason: 'Worked from home — client calls', status: 'approved', decided_by: 'fe3', decided_at: tISO(-4), decision_note: null, created_at: tISO(-5), user_name: 'Demo Admin' },
        { id: 'rg-3', user_id: 'demo-user-999', att_date: dISO(-1), type: 'missing_checkin',  requested_checkin_at: tISO(-1), requested_checkout_at: null, reason: 'App crashed during morning check-in', status: 'pending', decided_by: null, decided_at: null, decision_note: null, created_at: tISO(-1), user_name: 'Demo Admin' },
      ]) as unknown as T;
      if (path === '/leave/regularizations/pending') return list([
        { id: 'rgp-1', user_id: 'fe2', user_name: 'Priya Patel', att_date: dISO(-1), type: 'wrong_time',      requested_checkin_at: tISO(-1), requested_checkout_at: tISO(-1), reason: 'Check-in punched at wrong location', status: 'pending', decided_by: null, decided_at: null, decision_note: null, created_at: tISO(-1) },
        { id: 'rgp-2', user_id: 'fe1', user_name: 'Arjun Sharma', att_date: dISO(-2), type: 'on_duty',        requested_checkin_at: tISO(-2), requested_checkout_at: tISO(-2), reason: 'On duty at distributor warehouse', status: 'pending', decided_by: null, decided_at: null, decision_note: null, created_at: tISO(-2) },
        { id: 'rgp-3', user_id: 'fe4', user_name: 'Sneha Reddy',  att_date: dISO(-3), type: 'missing_checkout', requested_checkin_at: null, requested_checkout_at: tISO(-3), reason: 'Phone battery died before checkout', status: 'pending', decided_by: null, decided_at: null, decision_note: null, created_at: tISO(-3) },
      ]) as unknown as T;
    }

    if (path === '/settings' || path === '/settings/org') return wrap({}) as unknown as T;
    if (path === '/roles') {
      return (isPharmaceuticalDemo() ? PHARMA_ROLES : isInsuranceDemo() ? INS_ROLES : GEN_ROLES) as unknown as T;
    }
    if (path === '/roles/tree') {
      return buildRoleTree(isPharmaceuticalDemo() ? PHARMA_ROLES : isInsuranceDemo() ? INS_ROLES : GEN_ROLES) as unknown as T;
    }
    {
      const roleUsersM = path.match(/^\/roles\/([^/]+)\/users$/);
      if (roleUsersM) {
        const lookup = isPharmaceuticalDemo() ? PHARMA_ROLE_USERS : INS_ROLE_USERS;
        return (lookup[roleUsersM[1]] ?? []) as unknown as T;
      }
    }
    if (path === '/modules') return list([]) as unknown as T;

    if (path === '/audit-log') {
      const sample = (() => {
        const reps = [
          { id: 'fe1', name: 'Arjun Sharma', email: 'arjun@kinematic.demo', role: 'executive' },
          { id: 'fe2', name: 'Priya Patel',  email: 'priya@kinematic.demo', role: 'executive' },
          { id: 'fe3', name: 'Rahul Verma',  email: 'rahul@kinematic.demo', role: 'supervisor' },
          { id: 'demo-user-id', name: 'Demo Admin', email: 'demo@kinematic.com', role: 'super_admin' },
        ];
        const clients = [
          { id: 'cl1', name: 'Hindustan Unilever' },
          { id: 'cl2', name: 'ITC Limited' },
          { id: null,  name: null },
        ];
        const actions = [
          { action: 'leads.create',        entity: 'leads',      method: 'POST',   status: 201 },
          { action: 'leads.update',        entity: 'leads',      method: 'PATCH',  status: 200 },
          { action: 'deals.move-stage',    entity: 'deals',      method: 'POST',   status: 200 },
          { action: 'deals.win',           entity: 'deals',      method: 'POST',   status: 200 },
          { action: 'orders.create',       entity: 'orders',     method: 'POST',   status: 201 },
          { action: 'orders.approve',      entity: 'orders',     method: 'POST',   status: 200 },
          { action: 'invoices.create',     entity: 'invoices',   method: 'POST',   status: 201 },
          { action: 'payments.create',     entity: 'payments',   method: 'POST',   status: 201 },
          { action: 'attendance.checkin',  entity: 'attendance', method: 'POST',   status: 201 },
          { action: 'attendance.checkout', entity: 'attendance', method: 'PATCH',  status: 200 },
          { action: 'planograms.update',   entity: 'planograms', method: 'PATCH',  status: 200 },
          { action: 'users.create',        entity: 'users',      method: 'POST',   status: 201 },
          { action: 'broadcast.send',      entity: 'broadcast',  method: 'POST',   status: 201 },
          { action: 'visit-logs.create',   entity: 'visit-logs', method: 'POST',   status: 201 },
          { action: 'leads.delete',        entity: 'leads',      method: 'DELETE', status: 204 },
        ];
        const rows = Array.from({ length: 60 }, (_, i) => {
          const a = actions[i % actions.length];
          const u = reps[i % reps.length];
          const c = clients[i % clients.length];
          const ts = new Date(Date.now() - i * 1000 * 60 * (3 + (i % 10))).toISOString();
          return {
            id: 'demo-audit-' + i, created_at: ts,
            action: a.action, entity_table: a.entity,
            entity_id: i % 4 === 0 ? null : 'demo-' + a.entity + '-' + (i + 1),
            actor: u, client: c.id ? c : null,
            ip_address: '203.0.113.' + (10 + (i % 200)),
            metadata: { method: a.method, path: `/api/v1/${a.entity.replace('-', '/')}${i % 4 === 0 ? '' : '/demo-' + a.entity + '-' + (i + 1)}`, status: a.status },
            payload: null,
          };
        });
        return { rows, limit: 100, offset: 0, has_more: false };
      })();
      return wrap(sample) as unknown as T;
    }

    if (path === '/planograms/captures')                 return list(PLAN_CAPTURES) as unknown as T;
    if (path === '/planograms/analytics/trend')          return list(PLAN_TREND) as unknown as T;
    if (path === '/planograms/analytics/store-ranking')  return list(PLAN_STORE_RANKING) as unknown as T;
    if (path === '/planograms/analytics/chronic-gaps')   return list(PLAN_CHRONIC_GAPS) as unknown as T;
    if (path === '/planograms/analytics/osa-by-channel')  return list(PLAN_OSA_BY_CHANNEL) as unknown as T;
    if (path === '/planograms/analytics/sku-visibility') return list(PLAN_SKU_VISIBILITY) as unknown as T;
    if (path === '/planograms/analytics/risk-forecast')  return list(PLAN_RISK_FORECAST) as unknown as T;
    if (path === '/planograms')                          return list(PLANOGRAMS) as unknown as T;
    {
      const capDetail = path.match(/^\/planograms\/captures\/([^/]+)$/);
      if (capDetail) {
        const cap = PLAN_CAPTURES.find(c => c.id === capDetail[1]) || PLAN_CAPTURES[0];
        return wrap({
          capture: cap,
          recognition: planRecognitionFor(cap.id),
          compliance: planComplianceFor(cap.id, cap.planogram_id, cap.score),
        }) as unknown as T;
      }
      const pgAssign = path.match(/^\/planograms\/([^/]+)\/assignments$/);
      if (pgAssign) return list(PLAN_ASSIGNMENTS.filter(a => a.planogram_id === pgAssign[1])) as unknown as T;
      const pgDetail = path.match(/^\/planograms\/([^/]+)$/);
      if (pgDetail) return wrap(PLANOGRAMS.find(p => p.id === pgDetail[1]) || PLANOGRAMS[0]) as unknown as T;
    }
  }

  if (m === 'POST' || m === 'PATCH' || m === 'PUT') {
    // ── Expenses: approve / reject / reimburse succeed in the demo (no network) ──
    {
      const mD = path.match(/^\/expenses\/claims\/([^/]+)\/decision$/);
      if (mD) return wrap({ ok: true, status: bodyObj.decision === 'rejected' ? 'rejected' : 'approved' }) as unknown as T;
    }
    if (path === '/expenses/claims/bulk-decision') {
      const ids = (Array.isArray(bodyObj.ids) ? bodyObj.ids : []) as string[];
      const status = bodyObj.decision === 'rejected' ? 'rejected' : 'approved';
      return wrap({ done: ids.map((id) => ({ id, status })), failed: [] }) as unknown as T;
    }
    {
      const mR = path.match(/^\/expenses\/claims\/([^/]+)\/reimburse$/);
      if (mR) return wrap({ ok: true, status: 'reimbursed' }) as unknown as T;
    }
    {
      const mX = path.match(/^\/expenses\/claims\/([^/]+)\/(submit|cancel)$/);
      if (mX) { const c = demoExpenseClaim(mX[1]); return wrap(c ? { ...c, status: mX[2] === 'cancel' ? 'cancelled' : 'submitted' } : { ok: true }) as unknown as T; }
    }

    // CRM AI endpoints — return realistic methodology / breakdown so the
    // new "How is this calculated?" popups have data in the demo account
    // (otherwise the generic noop response below would leave the cards empty).
    // Frontend calls live at `/api/v1/crm/ai/...` (see crmAi in crmApi.ts),
    // so the regex must keep the `/crm` prefix — earlier versions only
    // matched `/ai/...` and silently fell through to the noop.
    if (m === 'POST') {
      const winM = path.match(/^\/crm\/ai\/win-probability\/([^/]+)$/);
      if (winM) return mockWinProbability(winM[1]) as unknown as T;
      // Matches BOTH the deal route (/next-best-action/:dealId) and the lead
      // route (/next-best-action/lead/:leadId) — the lead variant previously
      // fell through to the network and errored in the demo account.
      const nbaM = path.match(/^\/crm\/ai\/next-best-action\/(?:lead\/)?([^/]+)$/);
      if (nbaM) return mockNextBestAction(nbaM[1]) as unknown as T;
      // Inline ✨ Suggest on the lead-update box.
      if (path === '/crm/ai/suggest-from-update') {
        const leadId = String((bodyObj as { lead_id?: string }).lead_id || '');
        const lead = __seed.CRM_LEADS.find((l: { id: string }) => l.id === leadId);
        const leadName = lead ? `${(lead as { first_name?: string }).first_name ?? ''} ${(lead as { last_name?: string }).last_name ?? ''}`.trim() : undefined;
        return mockSuggestFromUpdate(leadName, String((bodyObj as { draft?: string }).draft || '')) as unknown as T;
      }
      // Re-score a lead — return a stable, plausible score payload.
      const scoreM = path.match(/^\/crm\/ai\/score-lead\/([^/]+)$/);
      if (scoreM) {
        const lead = __seed.CRM_LEADS.find((l: { id: string }) => l.id === scoreM[1]) as { score?: number; score_grade?: string } | undefined;
        const score = lead?.score ?? 68;
        return wrap({
          lead_id: scoreM[1], score,
          grade: (lead?.score_grade ?? (score >= 80 ? 'A' : score >= 60 ? 'B' : score >= 40 ? 'C' : 'D')),
          confidence: 0.86,
          factors: [
            { key: 'recency', label: 'Recent activity', points: 22, detail: 'Contacted in the last 48 hours' },
            { key: 'stage', label: 'Construction stage', points: 18, detail: 'Slab stage — active buying window' },
            { key: 'engagement', label: 'Engagement', points: 15, detail: 'Replied on WhatsApp, accepted a visit' },
            { key: 'budget', label: 'Budget signal', points: 13, detail: 'Quantity discussed on last call' },
          ],
          generated_at: new Date().toISOString(),
        }) as unknown as T;
      }
    }
    // Last-mile (Phase 1) writes — echo the body back as a saved row.
    // Consumer registration also fakes the tertiary_sale + lead spawn so
    // the success toast on the form ("CRM lead auto-created") looks
    // realistic in the demo flow.
    if (m === 'POST' && path === '/distribution/tertiary-sales') {
      const id = `demo-tertiary-${Math.random().toString(36).slice(2, 8)}`;
      return wrap({
        id,
        sold_at: new Date().toISOString(),
        captured_user_id: 'demo-user-999',
        verified_at: null,
        verified_by: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        ...bodyObj,
      }) as unknown as T;
    }
    if (m === 'POST' && path === '/distribution/consumer-registrations') {
      const id = `demo-consumer-reg-${Math.random().toString(36).slice(2, 8)}`;
      const tertiary_sale_id = `demo-tertiary-${Math.random().toString(36).slice(2, 8)}`;
      const lead_id = `demo-lead-cr-${Math.random().toString(36).slice(2, 8)}`;
      return wrap({
        id,
        registered_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
        tertiary_sale_id,
        lead_id,
        ...bodyObj,
      }) as unknown as T;
    }
    if (m === 'POST' && path === '/distribution/gstin/verify') {
      const gstin = String((bodyObj as { gstin?: string }).gstin || '').toUpperCase();
      if (gstin.length !== 15) return wrap({ valid: false, reason: 'format', source: 'demo' }) as unknown as T;
      const state_code = gstin.slice(0, 2);
      const pan = gstin.slice(2, 12);
      const state = DIST_GSTIN_STATES.find(s => s.code === state_code);
      return wrap({
        valid: !!state, reason: state ? null : 'unknown_state',
        state_code, pan,
        legal_name: 'Demo Distributor Pvt Ltd',
        business_name: 'Demo Distributor', trade_name: 'Demo Distributor',
        status: 'Active', source: 'demo',
      }) as unknown as T;
    }
    // Outlet Priorities save — canned OK so the demo editor "saves".
    if (m === 'POST' && path === '/route-plans/outlet-frequency') {
      return wrap({ ok: true, demo: true }) as unknown as T;
    }
    // Auto Plan (generate + assign from cadence/priority). Must be mocked for
    // the demo account: the FE picker lists demo ids like 'demo-fe-1', which
    // the REAL /auto-generate endpoint rejects (not UUIDs) — so without this
    // mock every preview/assign errored. dry_run returns the live preview
    // draft; assign also inserts the plan into the mocked route-plan list so
    // the new card is actually visible for the rest of the session.
    if (m === 'POST' && path === '/route-plans/auto-generate') {
      const uid = String(bodyObj.user_id || 'demo-fe-1');
      const planDate = String(bodyObj.plan_date || new Date().toISOString().slice(0, 10));
      const TEMPLATE = [
        { store_id: 'demo-perm-st1', store_name: 'Reliance Fresh - Koramangala',   store_code: 'STR-30001', reason: 'overdue',       priority: 'high',   frequency: 'weekly',    overdue_days: 4,    never_visited: false, lat: 12.9352, lng: 77.6245 },
        { store_id: 'demo-perm-st3', store_name: 'Star Market - HSR Layout',       store_code: 'STR-30003', reason: 'overdue',       priority: 'normal', frequency: 'bi_weekly', overdue_days: null, never_visited: true,  lat: 12.9116, lng: 77.6389 },
        { store_id: 'demo-perm-st2', store_name: 'Big Bazaar - Indiranagar',       store_code: 'STR-30002', reason: 'high_priority', priority: 'high',   frequency: 'monthly',   overdue_days: null, never_visited: false, lat: 12.9784, lng: 77.6408 },
        { store_id: 'demo-perm-st5', store_name: "Spencer's - MG Road",            store_code: 'STR-30005', reason: 'overdue',       priority: 'normal', frequency: 'weekly',    overdue_days: 2,    never_visited: false, lat: 12.9757, lng: 77.6050 },
        { store_id: 'demo-perm-st4', store_name: 'Metro Cash & Carry - Whitefield', store_code: 'STR-30004', reason: 'high_priority', priority: 'high',  frequency: 'monthly',   overdue_days: null, never_visited: false, lat: 12.9698, lng: 77.7500 },
      ];
      const maxN = Math.max(1, Math.min(Number(bodyObj.max_outlets) || 15, TEMPLATE.length));
      const stops = TEMPLATE.slice(0, maxN).map((s, i) => ({ ...s, visit_order: i + 1 }));
      const totalKm = +(stops.length * 3.4).toFixed(1);
      const draft = {
        user_id: uid, plan_date: planDate,
        vehicle_type: String(bodyObj.vehicle_type || '2w_petrol'),
        stops, total_km: totalKm,
        start_source: 'live_location', start: { lat: 12.9352, lng: 77.6245 },
        considered: 12, skipped_already_planned: 0, skipped_no_geo: 0,
        existing_plan_ids: [] as string[],
      };
      if (bodyObj.dry_run === true) return wrap(draft) as unknown as T;
      const users = ((mockUsers() as { data?: Array<Record<string, unknown>> })?.data ?? []);
      const fe = users.find((u) => u.id === uid) as Record<string, unknown> | undefined;
      const newPlan = {
        id: `demo-plan-auto-${Date.now()}`,
        user_id: uid, plan_date: planDate,
        total_outlets: stops.length, visited_outlets: 0, missed_outlets: 0, completion_pct: 0,
        status: 'pending', notes: 'Auto-generated from outlet cadence & priority',
        frequency: 'daily', territory_label: 'Auto Plan (Demo)',
        fe_name: String(fe?.name ?? 'Arjun Sharma'),
        fe_employee_id: String(fe?.employee_id ?? 'FE-1042'),
        fe_mobile: String(fe?.mobile ?? '+91 98201 11111'),
        zone_name: String((fe as { zone?: string } | undefined)?.zone ?? 'Bangalore North'),
        city_name: String((fe as { city?: string } | undefined)?.city ?? 'Bengaluru'),
        vehicle_type: draft.vehicle_type,
        outlets: stops.map((s) => ({
          id: `demo-auto-stop-${s.visit_order}`, visit_order: s.visit_order,
          target_type: 'general', status: 'pending', planned_duration_min: 25,
          store_id: s.store_id, store_name: s.store_name, store_code: s.store_code,
          store_lat: s.lat, store_lng: s.lng, zone_name: 'Bangalore North',
        })),
      };
      (ACTIVE_ROUTE_PLANS as unknown as Array<Record<string, unknown>>).unshift(newPlan);
      return wrap({ plan_id: newPlan.id, replaced: 0, ...draft }) as unknown as T;
    }
    // Automated Route Plans — save policy / set a rep's base / preview / assign.
    // Errors are thrown so the page shows the same messages as a real account.
    if (m === 'PUT' && path === '/route-plans/autoplan/policy')
      return wrap(setDemoPolicy(bodyObj)) as unknown as T;
    if (m === 'PUT' && path === '/route-plans/autoplan/fe-location')
      return wrap(setDemoFieldExecBase(((mockUsers() as { data?: DemoUser[] })?.data ?? []), bodyObj)) as unknown as T;
    if (m === 'POST' && path === '/route-plans/autoplan/preview')
      return wrap(buildDemoTeamPlan(((mockUsers() as { data?: DemoUser[] })?.data ?? []), bodyObj)) as unknown as T;
    if (m === 'POST' && path === '/route-plans/autoplan/run')
      return wrap(runDemoTeamPlan(
        ACTIVE_ROUTE_PLANS as unknown as Array<Record<string, unknown>>,
        ((mockUsers() as { data?: DemoUser[] })?.data ?? []), bodyObj,
      )) as unknown as T;
    if (m === 'POST' && path === '/route-plans/optimize') {
      const outlets = ((bodyObj as { outlets?: Array<{ id: string }> }).outlets) ?? [];
      const original_km  = +(outlets.length * 5.2).toFixed(1);
      const optimized_km = +(outlets.length * 3.4).toFixed(1);
      return wrap({
        ordered: outlets.map(o => o.id),
        original_km, optimized_km,
        saved_km: +(original_km - optimized_km).toFixed(1),
        method: 'nearest_neighbour_2opt_haversine',
      }) as unknown as T;
    }
    if (m === 'PUT' && path === '/crm/dashboard-layouts/analytics') {
      return wrap((bodyObj as object) ?? CRM_ANALYTICS_LAYOUT) as unknown as T;
    }
    if (m === 'PUT' && path === '/crm/dashboard-layouts/overview') {
      return wrap((bodyObj as object) ?? CRM_OVERVIEW_LAYOUT) as unknown as T;
    }
    if (m === 'PUT' && path === '/crm/dashboard-layouts/ffm') {
      return wrap((bodyObj as object) ?? { widgets: [], layouts: { lg: [], md: [], sm: [] } }) as unknown as T;
    }
    if (m === 'POST' && path === '/crm/dashboard-layouts/overview/pin') {
      const w = bodyObj as { id?: string; widget_type?: string; chart_type?: string };
      if (w?.id && w?.widget_type) {
        const next = {
          widgets: [...CRM_OVERVIEW_LAYOUT.widgets, w],
          layouts: {
            lg: [...CRM_OVERVIEW_LAYOUT.layouts.lg, { i: w.id, x: 0, y: 8,  w: 6, h: 4 }],
            md: [...CRM_OVERVIEW_LAYOUT.layouts.md, { i: w.id, x: 0, y: 8,  w: 4, h: 4 }],
            sm: [...CRM_OVERVIEW_LAYOUT.layouts.sm, { i: w.id, x: 0, y: 16, w: 2, h: 4 }],
          },
        };
        return wrap(next) as unknown as T;
      }
      return wrap(CRM_OVERVIEW_LAYOUT) as unknown as T;
    }
    {
      const wonM = path.match(/^\/crm\/leads\/([^/]+)\/won$/);
      if (m === 'POST' && wonM) {
        const base = CRM_LEADS[0];
        return wrap({
          ...base, id: wonM[1], status: 'converted',
          won_reason: (bodyObj as { reason?: string }).reason ?? null,
          won_at: new Date().toISOString(),
        }) as unknown as T;
      }
      const reopenM = path.match(/^\/crm\/leads\/([^/]+)\/reopen$/);
      if (m === 'POST' && reopenM) {
        const base = CRM_LEADS[0];
        return wrap({ ...base, id: reopenM[1], status: 'working', is_converted: false }) as unknown as T;
      }
      // Lead PATCH (status switcher, inline edits) — merge onto the matching
      // demo lead and persist for the session so the detail page reflects the
      // change and a reload shows it too. Without this the status switcher's
      // PATCH fell through to the generic noop and the pill snapped back.
      const leadPatchM = path.match(/^\/crm\/leads\/([^/]+)$/);
      if (m === 'PATCH' && leadPatchM) {
        const idx = CRM_LEADS.findIndex((l: any) => l.id === leadPatchM[1]);
        const target = idx >= 0 ? CRM_LEADS[idx] : CRM_LEADS[0];
        const merged = { ...target, ...bodyObj, id: leadPatchM[1], updated_at: new Date().toISOString() };
        if (idx >= 0) (CRM_LEADS as any[])[idx] = merged;
        return wrap(merged) as unknown as T;
      }
    }
    // ── CRM Custom Fields write handlers ────────────────────────────
    // Persists through localStorage so admins can experiment in the
    // demo account without hitting a real DB. Mirrors the WhatsApp
    // template pattern below.
    if (m === 'POST' && path === '/crm/custom-fields') {
      const list = readDemoCustomFields();
      const row = {
        id: 'demo-cf-' + Math.random().toString(36).slice(2, 8),
        org_id: 'demo-org-999',
        client_id: null,
        is_active: true,
        position: list.length,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        ...bodyObj,
      };
      list.push(row);
      writeDemoCustomFields(list);
      return wrap(row) as unknown as T;
    }
    if (m === 'PATCH' && /^\/crm\/custom-fields\/[^/]+$/.test(path)) {
      const id = path.split('/').pop() || '';
      const list = readDemoCustomFields();
      const idx = list.findIndex((r) => (r as { id?: string }).id === id);
      if (idx >= 0) {
        list[idx] = { ...list[idx], ...bodyObj, updated_at: new Date().toISOString() };
        writeDemoCustomFields(list);
        return wrap(list[idx]) as unknown as T;
      }
      return wrap({ id, ...bodyObj }) as unknown as T;
    }
    if (m === 'POST' && path === '/crm/custom-fields/reorder') {
      // Body: { items: [{ id, position }] }
      const items = Array.isArray((bodyObj as { items?: unknown[] }).items)
        ? ((bodyObj as { items: Array<{ id: string; position: number }> }).items)
        : [];
      const list = readDemoCustomFields();
      const posById = new Map(items.map((it) => [it.id, it.position]));
      const updated = list.map((r) => {
        const id = (r as { id?: string }).id;
        return id && posById.has(id) ? { ...r, position: posById.get(id) as number } : r;
      });
      writeDemoCustomFields(updated);
      return wrap({ ok: true, count: items.length }) as unknown as T;
    }

    if (m === 'POST' && path === '/crm/whatsapp-templates') {
      const row = {
        id: 'demo-wa-tpl-' + Math.random().toString(36).slice(2, 8),
        org_id: 'demo-org-999',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        status: 'pending',
        ...bodyObj,
      };
      pushDemoWaTemplate(row);
      return wrap(row) as unknown as T;
    }
    if (m === 'PATCH' && path.startsWith('/crm/whatsapp-templates/')) {
      const id = path.split('/').pop() || '';
      const list = readDemoWaTemplates();
      const idx = list.findIndex((r) => r.id === id);
      if (idx >= 0) {
        list[idx] = { ...list[idx], ...bodyObj, updated_at: new Date().toISOString() };
        writeDemoWaTemplates(list);
        return wrap(list[idx]) as unknown as T;
      }
      const seed = CRM_WA_TEMPLATES_SEED.find((r) => r.id === id);
      if (seed) {
        const merged = { ...seed, ...bodyObj, updated_at: new Date().toISOString() };
        pushDemoWaTemplate(merged);
        return wrap(merged) as unknown as T;
      }
    }
    return wrap({ id: 'demo-noop-' + Math.random().toString(36).slice(2, 8), ok: true, demo: true }) as unknown as T;
  }
  if (m === 'DELETE') {
    {
      const layoutDelM = path.match(/^\/crm\/dashboard-layouts\/(analytics|overview)\/widgets\/([^/]+)$/);
      if (layoutDelM) {
        const src = layoutDelM[1] === 'overview' ? CRM_OVERVIEW_LAYOUT : CRM_ANALYTICS_LAYOUT;
        const wid = layoutDelM[2];
        return wrap({
          widgets: src.widgets.filter(w => w.id !== wid),
          layouts: {
            lg: src.layouts.lg.filter(it => it.i !== wid),
            md: src.layouts.md.filter(it => it.i !== wid),
            sm: src.layouts.sm.filter(it => it.i !== wid),
          },
        }) as unknown as T;
      }
    }
    if (path.startsWith('/crm/whatsapp-templates/')) {
      const id = path.split('/').pop() || '';
      const list = readDemoWaTemplates().filter((r) => r.id !== id);
      writeDemoWaTemplates(list);
    }
    if (/^\/crm\/custom-fields\/[^/]+$/.test(path)) {
      const id = path.split('/').pop() || '';
      const list = readDemoCustomFields().filter((r) => (r as { id?: string }).id !== id);
      writeDemoCustomFields(list);
    }
    return wrap({ ok: true, demo: true }) as unknown as T;
  }

  if (m === 'GET' && rawPath.startsWith('/api/v1/')) {
    return list([]) as unknown as T;
  }

  return undefined;
}
