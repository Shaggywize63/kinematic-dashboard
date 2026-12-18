// What's new: the per-section "New" badge, and the panel that outlives it.
//
// Each entry maps a nav/section route to the date it last gained a notable change, a `label` (what to
// call it in the panel) and a `note` (what changed).
//
// TWO SURFACES, ONE REGISTRY:
//
//  * the BADGE — a "New" pill on that section for NEW_WINDOW_DAYS days from `since`, cleared the moment
//    the viewer opens the section (tracked per browser). It is a nudge, and it is meant to expire.
//  * the PANEL — the header's What's new list, which shows the whole history newest-first and does NOT
//    expire. The badge used to be the only surface, so when the last entry aged out the product had no
//    answer at all to "what changed recently" — which is exactly what happened through December.
//
// To announce a change: add (or bump) an entry here. A bumped `since` re-raises the badge for everyone,
// including people who had already dismissed the previous one, and moves the row to the top of the panel.

/** How long a "New" badge stays up after `since`, when nobody opens the section. */
export const NEW_WINDOW_DAYS = 15;
const SEEN_KEY = 'kinematic_seen_sections';

export interface WhatsNewEntry {
  /** The day the change landed, YYYY-MM-DD. */
  since: string;
  /** What to call the section in the panel. */
  label: string;
  /** One line on what changed. */
  note: string;
}

export const WHATS_NEW: Record<string, WhatsNewEntry> = {
  // December 2026
  '/dashboard/crm/settings/integrations':    { since: '2026-12-17', label: 'Lead capture', note: 'WhatsApp quick update — log an activity on an existing lead by text or voice' },
  '/dashboard/crm/calls':                    { since: '2026-12-17', label: 'Calls', note: 'Call log with missed calls and answer time' },
  '/dashboard/hrms':                         { since: '2026-12-14', label: 'HRMS (preview)', note: 'Employees, attendance, payroll and 24 more modules — guided setup included' },
  '/dashboard/travel-report':                { since: '2026-12-14', label: 'Daily Travel Report', note: 'The people who did not check in, not only those who did' },
  '/dashboard/finance':                      { since: '2026-12-13', label: 'Finance', note: 'Profit & Loss by month, quarter or year' },
  // CRM
  '/dashboard/crm/leads':                    { since: '2026-12-17', label: 'Leads', note: 'One-tap quick-log, follow-up tracking, tags and ghost-risk' },
  '/dashboard/crm/settings':                 { since: '2026-08-23', label: 'CRM settings', note: 'Automations, Custom Objects, new lead channels' },
  '/dashboard/crm/settings/automations':     { since: '2026-08-23', label: 'Automations', note: 'Rules + timed Sequences in one canvas' },
  '/dashboard/crm/settings/custom-objects':  { since: '2026-08-23', label: 'Custom objects', note: 'Custom record types' },
  // Field Force
  '/dashboard/expenses':                     { since: '2026-10-05', label: 'Expenses', note: 'Receipt upload, multiple policies, approve / reject with remarks' },
  '/dashboard/attendance-overview':          { since: '2026-08-18', label: 'Attendance', note: 'Face-recognition attendance' },
  '/dashboard/live-tracking':                { since: '2026-10-05', label: 'Live tracking', note: 'Place names, exact coordinates & clickable trail pings' },
  '/dashboard/beat-productivity':            { since: '2026-08-18', label: 'Beat productivity', note: 'Beat productivity' },
  // Planograms
  '/dashboard/planograms':                   { since: '2026-08-18', label: 'Planograms', note: 'Stock count + POSM compliance' },
  '/dashboard/planograms/competitors':       { since: '2026-08-11', label: 'Competitors', note: 'Competitors library' },
  '/dashboard/planograms/insights':          { since: '2026-08-10', label: 'Planogram insights', note: 'Cross-store trend insights' },
  // Support
  // Dated the 28th, not the 27th the module actually shipped on: the team opened Support repeatedly while
  // it was being built, and the layout marks a section seen the moment you land on it — so a 27th-dated
  // badge was already cleared for everyone who touched it, us included, and could never come back. A later
  // date re-announces it to every browser, which is the documented way to re-raise a badge.
  '/dashboard/support':                      { since: '2026-11-28', label: 'Support', note: 'Raise and track support tickets (beta)' },
  // Distribution
  '/dashboard/distribution/control-tower':   { since: '2026-08-19', label: 'Control Tower', note: 'Distribution Control Tower' },
  '/dashboard/distribution/ai':              { since: '2026-08-19', label: 'Distribution AI', note: 'Distribution AI Copilot' },
  '/dashboard/distribution/stock':           { since: '2026-08-19', label: 'Distributor stock', note: 'Distributor stock ledger' },
  '/dashboard/distribution/van-loads':       { since: '2026-08-19', label: 'Van loads', note: 'Van Sales load in/out' },
  '/dashboard/distribution/damage':          { since: '2026-08-19', label: 'Damage register', note: 'Damaged / expiry register' },
  '/dashboard/distribution/claims':          { since: '2026-08-19', label: 'Claims', note: 'Claims & settlements' },
  '/dashboard/distribution/receivables':     { since: '2026-08-19', label: 'Receivables', note: 'Receivables & ageing' },
  '/dashboard/distribution/promotions':      { since: '2026-08-19', label: 'Trade promotions', note: 'Trade promotions' },
};

const parseDate = (s: string): number => {
  const t = new Date(s + 'T00:00:00Z').getTime();
  return Number.isFinite(t) ? t : 0;
};
const daysSince = (s: string): number => (Date.now() - parseDate(s)) / 86_400_000;

function readSeen(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try { return JSON.parse(window.localStorage.getItem(SEEN_KEY) || '{}') || {}; }
  catch { return {}; }
}

/**
 * True when `href` has a recent change (within the window) that this browser
 * hasn't opened since it landed. SSR-safe: returns false on the server, so the
 * badge only appears after mount (avoids a hydration mismatch).
 */
export function isSectionNew(href: string): boolean {
  const entry = WHATS_NEW[href];
  if (!entry) return false;
  if (daysSince(entry.since) > NEW_WINDOW_DAYS) return false; // auto-expire at 15 days
  if (typeof window === 'undefined') return false;
  const seenAt = readSeen()[href];
  // Cleared only if the viewer opened it AT/AFTER the change landed.
  return !(seenAt && seenAt >= parseDate(entry.since));
}

/** Mark a section opened (clears its badge for this browser). */
export function markSectionSeen(href: string): void {
  if (typeof window === 'undefined' || !WHATS_NEW[href]) return;
  try {
    const seen = readSeen();
    seen[href] = Date.now();
    window.localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch { /* ignore (private mode / disabled storage) */ }
}

// ── the panel ────────────────────────────────────────────────────────────────
//
// The badge expires; the panel does not. These two are separate on purpose: a badge is "look here now",
// and the panel answers "what has changed lately" however long it has been since you last looked.

const PANEL_SEEN_KEY = 'kinematic_whats_new_opened';

export interface WhatsNewItem extends WhatsNewEntry { href: string }

/** Every entry, newest first. Ties break on the label so the order never wobbles between renders. */
export function whatsNewFeed(): WhatsNewItem[] {
  return Object.entries(WHATS_NEW)
    .map(([href, e]) => ({ href, ...e }))
    .sort((a, b) => (a.since === b.since ? a.label.localeCompare(b.label) : (a.since < b.since ? 1 : -1)));
}

/** When this browser last opened the panel (epoch ms), or 0 if it never has. */
function readPanelSeen(): number {
  if (typeof window === 'undefined') return 0;
  try { return Number(window.localStorage.getItem(PANEL_SEEN_KEY) || 0) || 0; }
  catch { return 0; }
}

/**
 * How many entries landed since this browser last opened the panel. SSR-safe: 0 on the server, so the
 * dot only appears after mount and hydration cannot mismatch.
 *
 * Someone who has never opened it sees the count of everything from the last 30 days rather than all 25
 * entries — an unread badge reading "25" on first sign-in is noise, not news.
 */
export function unseenCount(now: number = Date.now()): number {
  if (typeof window === 'undefined') return 0;
  const seen = readPanelSeen();
  const floor = seen || now - 30 * 86_400_000;
  return whatsNewFeed().filter((e) => parseDate(e.since) > floor).length;
}

/** Mark the panel opened, which clears the dot for this browser. */
export function markWhatsNewOpened(now: number = Date.now()): void {
  if (typeof window === 'undefined') return;
  try { window.localStorage.setItem(PANEL_SEEN_KEY, String(now)); }
  catch { /* ignore (private mode / disabled storage) */ }
}

/** "18 Dec 2026" — the date a change landed, for the panel. */
export function formatEntryDate(since: string): string {
  const t = parseDate(since);
  if (!t) return since;
  return new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
