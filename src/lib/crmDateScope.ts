/**
 * Which CRM screens the global date-range picker belongs on.
 *
 * `CrmLayout` renders one <DateRangePicker /> for the whole CRM area, so the
 * picker appears on every page under /dashboard/crm whether or not the page
 * reads it. That was the bug behind "the report filters don't work": a report
 * showed the picker, the user moved it, and nothing happened — the page had
 * never subscribed to `crmDateRangeStore`.
 *
 * The fix came in two halves:
 *   1. Every report whose data has a date window now reads the global window
 *      (`useReportRange()` in components/crm/reports/ReportFilters) instead of
 *      rendering a second From / To pair of its own.
 *   2. The screens below genuinely cannot honour it, so the picker is hidden
 *      rather than left there lying. Two reasons, both listed per route:
 *        • the screen owns a different kind of date control (a month, a single
 *          day, a forward-looking window the backward-only presets cannot
 *          express), or
 *        • the figures are a snapshot of "now" — age, current stage, open
 *          pipeline — with no window to narrow at all.
 *
 * If you give one of these screens a real date window, delete its entry here
 * and point it at `useReportRange()`; don't add a third date control.
 */

/** Route prefixes (matched on the pathname, so child routes are covered too). */
const DATE_PICKER_HIDDEN_PATHS: readonly string[] = [
  // ── Owns its own, different date control ──────────────────────────
  // Looks FORWARD (close dates up to +180 days); the global presets are
  // all backward-looking, so they cannot express this report's window.
  '/dashboard/crm/reports/forecast',
  // One calendar month at a time, with prev/next arrows.
  '/dashboard/crm/reports/monthly-performance',
  // A single day.
  '/dashboard/crm/reports/team-daily',
  // Last N months (6 / 12), not an arbitrary from–to.
  '/dashboard/crm/reports/lead-tracker',
  // The ad-hoc report builder carries its own date inputs per query.
  '/dashboard/crm/reports/builder',

  // ── Snapshot of "now" — no window to narrow ───────────────────────
  // Open leads by age; the threshold is the control.
  '/dashboard/crm/reports/lead-aging',
  // Open deals by days-since-stage-change; the threshold is the control.
  '/dashboard/crm/reports/stuck-deals',
  // Deals counted by the stage they are in NOW.
  '/dashboard/crm/reports/stage-funnel',
  // Time-in-stage across all history; the endpoint takes no window.
  '/dashboard/crm/reports/stage-velocity',
  // Fixed trailing 31 days, baked into the endpoint.
  '/dashboard/crm/reports/activity-heatmap',
  // All-time ROI per source; the endpoint takes no window.
  '/dashboard/crm/reports/lead-source-roi',
  // Current lead book by group / company / plant / make / product.
  '/dashboard/crm/reports/lead-structure',

  // ── Not a report at all ───────────────────────────────────────────
  // Scheduled-email admin, and the report index itself.
  '/dashboard/crm/reports/schedules',
];

/**
 * Routes where the picker is hidden on THAT page only — a child route keeps it.
 *
 * The report index is a menu, and /reports/salesperson is a people picker:
 * neither has a figure to window. But /reports/salesperson/<id> does — its
 * "Sales (won deals)" block reads the global window (its Month control drives
 * only the separate monthly-target board below), so the picker belongs there.
 */
const DATE_PICKER_HIDDEN_EXACT: readonly string[] = [
  '/dashboard/crm/reports',
  '/dashboard/crm/reports/salesperson',
];

/** True when the global date-range picker must NOT be rendered for `pathname`. */
export function hidesCrmDatePicker(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const path = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  if (DATE_PICKER_HIDDEN_EXACT.includes(path)) return true;
  return DATE_PICKER_HIDDEN_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
}

export { DATE_PICKER_HIDDEN_PATHS, DATE_PICKER_HIDDEN_EXACT };
