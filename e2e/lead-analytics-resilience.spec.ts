import { test, expect, type Page, type Route } from '@playwright/test';
import { mockApi, seedSession } from './utils';

/**
 * Lead Analytics must survive a payload it did not expect.
 *
 * Reported from production: `/dashboard/crm/leads/analytics` rendered nothing
 * but "Application error: a client-side exception has occurred". The cause was
 * not the data being empty — it was that every case in WidgetBody casts the
 * endpoint payload to the shape it expects and reads straight through it. One
 * widget whose payload came back a shape short threw, the throw escaped to the
 * route, and Next replaced the whole page. Eighteen working widgets went dark
 * because one had nothing to draw — and because the layout is saved per user,
 * it happened again on every reload.
 *
 * The layout below is the real one from the crashing account (17 preset
 * widgets, cohort_conversion among them as a heatmap).
 */

const PAGE = '/dashboard/crm/leads/analytics';

const WIDGETS = ([
  ['lead_velocity', 'bar'], ['stuck_leads', 'number'], ['lost_reasons', 'horizontal-bar'],
  ['time_to_first_touch', 'number'], ['cohort_conversion', 'heatmap'], ['engagement_comparison', 'bar'],
  ['days_since_touch', 'bar'], ['activity_mix', 'donut'], ['stage_velocity', 'bar'],
  ['lead_conversion_time', 'bar'], ['leads_at_risk', 'table'], ['disqualification_reasons', 'horizontal-bar'],
  ['score_band_conversion', 'bar'], ['lead_source_performance', 'table'], ['win_rate_trend', 'line'],
  ['stage_conversion', 'bar'], ['lead_aging', 'bar'],
] as const).map(([widget_type, chart_type], i) => ({ id: `w-${i}`, widget_type, chart_type, config: {} }));

/** Serve the saved layout, and `payload` from every analytics endpoint. */
async function serveLayout(page: Page, payload: unknown): Promise<string[]> {
  const crashes: string[] = [];
  page.on('pageerror', (e) => crashes.push(e.message));
  await seedSession(page);
  await mockApi(page, {
    onRequest: async (route: Route, url: string, method: string) => {
      if (method !== 'GET') return false;
      if (url.includes('/crm/dashboard-layouts')) {
        await route.fulfill({ json: { success: true, data: { widgets: WIDGETS, layouts: {} } } });
        return true;
      }
      if (url.includes('/crm/analytics') || url.includes('/analytics/')) {
        await route.fulfill({ json: { success: true, data: payload } });
        return true;
      }
      return false;
    },
  });
  return crashes;
}

/**
 * Every widget in the layout drew something, and the page is still a page.
 *
 * `boundaryCatches` says the throw is expected to be contained by the widget's
 * error boundary rather than avoided by a shape guard. React re-throws a
 * caught error to window.onerror in a DEV build (so devtools still sees it),
 * which Playwright reports as a pageerror — but it does not reach the route,
 * which is what the DOM assertions above prove and what production does.
 */
async function expectPageIntact(page: Page, crashes: string[], opts: { boundaryCatches?: boolean } = {}) {
  await expect(page.getByTestId('analytics-widget').first()).toBeVisible();
  await expect(page.getByTestId('analytics-widget')).toHaveCount(WIDGETS.length);
  await expect(page.getByText(/Application error/)).toHaveCount(0);
  if (!opts.boundaryCatches) {
    expect(crashes, `uncaught render errors: ${crashes.join(' | ')}`).toEqual([]);
  }
}

test.describe('Lead Analytics survives an unexpected payload', () => {
  for (const [label, payload] of [
    ['an empty list', []],
    ['null', null],
    ['an empty object where a list was expected', {}],
  ] as const) {
    test(`${label} leaves every widget standing`, async ({ page }) => {
      const crashes = await serveLayout(page, payload);
      await page.goto(PAGE);
      await expectPageIntact(page, crashes);
    });
  }

  test('a cohort row with no cells does not take the page down', async ({ page }) => {
    // The backend always sends `cells`, but a row without it used to reach
    // `r.cells.length` and blank the route — the exact shape of the bug.
    const crashes = await serveLayout(page, [
      { cohort_month: '2026-11', total: 10 },
      { cohort_month: '2026-12', total: 4, cells: [{ age_months: 0, rate: 25 }] },
    ]);
    await page.goto(PAGE);
    await expectPageIntact(page, crashes);
  });

  test('a widget that throws fails inside its own card, not the page', async ({ page }) => {
    // A null ROW inside an otherwise well-formed list is past every shape
    // guard — `rows.length` is 1 and then `r.month` throws. Only the error
    // boundary can keep that from reaching the route.
    const crashes = await serveLayout(page, [null, {}]);
    await page.goto(PAGE);
    await expectPageIntact(page, crashes, { boundaryCatches: true });
    // The widgets that threw say so, each in its own card.
    await expect(page.getByText(/could not be drawn from the data/).first()).toBeVisible();
  });
});
