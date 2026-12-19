import { test, expect } from '@playwright/test';
import { readdirSync, readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { hidesCrmDatePicker, DATE_PICKER_HIDDEN_PATHS, DATE_PICKER_HIDDEN_EXACT } from '../src/lib/crmDateScope';

const REPORTS_DIR = join(__dirname, '../src/app/dashboard/crm/reports');

test.describe('hidesCrmDatePicker', () => {
  test('hides the picker on the routes that cannot honour a from–to window', () => {
    for (const p of [...DATE_PICKER_HIDDEN_PATHS, ...DATE_PICKER_HIDDEN_EXACT]) {
      expect(hidesCrmDatePicker(p), p).toBe(true);
    }
    // A prefix entry covers its children — the builder's sub-routes included.
    expect(hidesCrmDatePicker('/dashboard/crm/reports/builder/new')).toBe(true);
    // A trailing slash must not slip past the match.
    expect(hidesCrmDatePicker('/dashboard/crm/reports/forecast/')).toBe(true);
  });

  test('keeps the picker everywhere it drives the data', () => {
    for (const p of [
      '/dashboard/crm/leads',
      '/dashboard/crm/deals',
      '/dashboard/crm/activities',
      '/dashboard/crm/reports/rep-leaderboard',
      '/dashboard/crm/reports/business',
      '/dashboard/crm/reports/management',
      '/dashboard/crm/reports/team-performance',
      '/dashboard/crm/reports/telecaller-performance',
      '/dashboard/crm/reports/campaign-insights',
      '/dashboard/crm/reports/win-loss',
      // A prefix must match a whole segment, not a name that merely starts the same.
      '/dashboard/crm/reports/forecasting-notes',
      // An EXACT entry must not swallow its children: the per-rep drill-down's
      // "Sales (won deals)" block does run on the global window, even though
      // the people picker at /salesperson has nothing to window.
      '/dashboard/crm/reports/salesperson/u-123',
    ]) expect(hidesCrmDatePicker(p), p).toBe(false);
    expect(hidesCrmDatePicker(null)).toBe(false);
    expect(hidesCrmDatePicker('')).toBe(false);
  });

  /**
   * The bug this whole change exists to kill: a report that shows the global
   * picker but never reads it, so moving the picker does nothing. Every report
   * route must therefore either read the window (directly, or through
   * ReportRunner / PlusReport) or be pinned in crmDateScope as unable to.
   */
  test('every report route either reads the global window or is pinned as unable to', () => {
    const SHARED = ['ReportRunner', 'PlusReport'];
    const offenders: string[] = [];
    // Walk nested routes too — /salesperson/[userId] is a page in its own right.
    const walk = (dir: string, route: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const sub = join(dir, entry.name);
        const subRoute = `${route}/${entry.name}`;
        const file = join(sub, 'page.tsx');
        if (existsSync(file)) {
          const src = readFileSync(file, 'utf8');
          const readsWindow = /useReportRange|useReportRangeIso|useCrmDateRange/.test(src)
            || SHARED.some((c) => src.includes(c));
          // A dynamic segment resolves to a real id at runtime.
          const pathname = subRoute.replace(/\[([^\]]+)\]/g, 'x-id');
          if (!readsWindow && !hidesCrmDatePicker(pathname)) offenders.push(subRoute);
        }
        walk(sub, subRoute);
      }
    };
    walk(REPORTS_DIR, '/dashboard/crm/reports');
    expect(offenders, 'reports showing a date picker they ignore').toEqual([]);
  });
});
