import { test, expect, type Page, type Route } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';
import { ffmWidgetByType } from '../src/lib/ffmAnalyticsConfig';

/**
 * The Field Force analytics layout for a client who holds field-force modules but not `crm`.
 *
 * The layout is stored at /api/v1/crm/dashboard-layouts/ffm. Every other /crm route needs the `crm`
 * module, and this one used to as well: such a client got 403 on the read (the page fell back to its
 * starter grid) and 403 on every save ("Failed to save", gone on reload). The server now admits them on
 * `analytics`, and answers `saved: false` until they have saved something.
 *
 * What is held here is the page's half of that: someone who has never saved a layout sees the starter
 * grid, not an empty page; what they change is saved and is what they see after a reload; and a layout
 * they emptied on purpose stays empty.
 *
 * The API stand-in below behaves like the server for this client: it keeps the saved row, and refuses
 * every other /crm route with the module error.
 */

const LAYOUT = '/api/v1/crm/dashboard-layouts/ffm';
const FIELD_ADMIN = {
  ...SEED_USER, id: 'u-field-1', role: 'client', client_id: 'cl-field-1', name: 'Imran Shaikh', email: 'imran@fieldco.example',
  enabled_modules: ['users', 'attendance', 'activities', 'analytics'], enabled_packages: ['field_force', 'people'],
};
const CRM_ADMIN = { ...FIELD_ADMIN, id: 'u-crm-1', email: 'asha@crmco.example', enabled_modules: ['users', 'crm', 'crm_leads', 'analytics'], enabled_packages: ['crm', 'field_force', 'people'] };

/** The starter grid, in order, by the widget types FfmAnalyticsSection seeds for a first visit. */
const STARTER_TYPES = ['beat_adherence', 'outlet_coverage', 'top_performers', 'aov', 'stuck_fes', 'distance'];
const title = (type: string) => ffmWidgetByType(type)!.title;

interface Row { widgets: Array<{ id: string; widget_type: string; chart_type: string }>; layouts: Record<string, Array<{ i: string; x: number; y: number; w: number; h: number }>> }
type LayoutAnswer = { status: number; body: unknown } | null;

/**
 * Open /dashboard/analytics against a stateful layout store.
 *  - `row`: what is already saved for this user (null = never saved).
 *  - `flag`: whether the API sends `saved` (false = an API that predates it).
 *  - `refuse`: answer the layout read and save with this instead (the old 403).
 */
async function open(page: Page, o: { user?: typeof FIELD_ADMIN; row?: Row | null; flag?: boolean; refuse?: LayoutAnswer } = {}) {
  const user = o.user ?? FIELD_ADMIN;
  const hasCrm = user.enabled_modules.includes('crm');
  const store: { row: Row | null } = { row: o.row ?? null };
  const saves: Row[] = [];
  const refused: string[] = [];
  await seedSession(page, user);
  await mockApi(page, {
    me: { success: true, data: user },
    onRequest: async (route: Route, url, method) => {
      const path = new URL(url).pathname;
      if (path === LAYOUT) {
        if (o.refuse) { await route.fulfill({ status: o.refuse.status, json: o.refuse.body }); return true; }
        if (method === 'PUT') {
          const body = route.request().postDataJSON() as Row;
          store.row = { widgets: body.widgets, layouts: body.layouts };
          saves.push(store.row);
          await route.fulfill({ json: { success: true, data: store.row } });
          return true;
        }
        if (method === 'GET') {
          const data = { ...(store.row ?? { widgets: [], layouts: {} }), ...(o.flag === false ? {} : { saved: !!store.row }) };
          await route.fulfill({ json: { success: true, data } });
          return true;
        }
      }
      // One widget has figures, so a table view of it has rows to show.
      if (method === 'GET' && path === '/api/v1/analytics/ffm/beat-adherence') {
        await route.fulfill({ json: { success: true, data: [{ fe_id: 'r1', fe_name: 'Asha', planned: 12, visited: 9, adherence_pct: 75 }] } });
        return true;
      }
      // As the server does for a client without crm: every other /crm route is refused.
      if (!hasCrm && path.startsWith('/api/v1/crm/')) {
        refused.push(`${method} ${path}`);
        await route.fulfill({ status: 403, json: { success: false, error: 'Module not enabled for your account: crm' } });
        return true;
      }
      return false;
    },
  });
  await page.goto('/dashboard/analytics');
  await expect(page.getByText('Field Force Analytics', { exact: true })).toBeVisible({ timeout: 60_000 });
  return { store, saves, refused };
}

// Scoped to this section's own board: the page above it (analytics-kpis, analytics-leaderboards, …) now also
// renders through TileGrid's New-design TileBoard, so an unscoped `.react-grid-item` picks up their tiles too.
const section = (page: Page) => page.getByTestId('ffm-analytics-section');
const tile = (page: Page, name: string) => section(page).locator('.react-grid-item').filter({ has: page.getByText(name, { exact: true }) });
const tiles = (page: Page) => section(page).locator('.react-grid-item');
const EMPTY_STATE = 'No FFM widgets yet';

test.describe('Field Force analytics layout: a field-force client without crm', () => {
  test('first visit: the starter widgets are shown, not an empty page, and nothing is saved by just looking', async ({ page }) => {
    const { saves } = await open(page);
    for (const t of STARTER_TYPES) await expect(tile(page, title(t)), t).toBeVisible();
    await expect(tiles(page)).toHaveCount(STARTER_TYPES.length);
    await expect(page.getByText(EMPTY_STATE)).toHaveCount(0);
    // The save is debounced by 800 ms; well past that, the page has still written nothing.
    await page.waitForTimeout(2_000);
    expect(saves).toEqual([]);
    await expect(page.getByText(/Failed to save/)).toHaveCount(0);
  });

  test('what they change is saved, and is what they see after a reload', async ({ page }) => {
    const { saves, store } = await open(page);
    await expect(tiles(page)).toHaveCount(STARTER_TYPES.length);

    // Add a widget to the starter grid.
    await page.getByRole('button', { name: /Add widget/ }).click();
    await page.getByRole('button', { name: /^Time on Site/ }).click();
    await expect(tile(page, 'Time on Site')).toBeVisible();
    await expect.poll(() => saves.at(-1)?.widgets.map((w) => w.widget_type), { timeout: 15_000 }).toEqual([...STARTER_TYPES, 'dwell_time']);

    // Remove one of the starter widgets, and switch another to a table.
    await tile(page, title('stuck_fes')).getByLabel('Widget options').click();
    await page.getByRole('button', { name: /Remove widget/ }).click();
    await expect(tile(page, title('stuck_fes'))).toHaveCount(0);
    await tile(page, title('beat_adherence')).getByLabel('Widget options').click();
    await page.getByRole('button', { name: 'Table', exact: true }).click();
    const expected = [...STARTER_TYPES.filter((t) => t !== 'stuck_fes'), 'dwell_time'];
    await expect.poll(() => saves.at(-1)?.widgets.map((w) => w.widget_type), { timeout: 15_000 }).toEqual(expected);
    await expect.poll(() => saves.at(-1)?.widgets.find((w) => w.widget_type === 'beat_adherence')?.chart_type, { timeout: 15_000 }).toBe('table');
    // Every breakpoint's grid was saved for exactly the widgets that are left.
    const saved = saves.at(-1)!;
    for (const bp of ['lg', 'md', 'sm']) expect(saved.layouts[bp].map((it) => it.i).sort(), bp).toEqual(saved.widgets.map((w) => w.id).sort());
    await expect(page.getByText(/Failed to save/)).toHaveCount(0);

    // Reload: the server now has a row, and the page shows that row, not the starter grid again.
    await page.reload();
    await expect(page.getByText('Field Force Analytics', { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(tiles(page)).toHaveCount(expected.length);
    await expect(tile(page, 'Time on Site')).toBeVisible();
    await expect(tile(page, title('stuck_fes'))).toHaveCount(0);
    await expect(tile(page, title('beat_adherence')).getByRole('cell', { name: 'Asha' })).toBeVisible();
    // The grid may tidy positions and save them once more after a load; the widgets themselves never change by it.
    await page.waitForTimeout(2_000);
    expect(store.row!.widgets.map((w) => w.widget_type)).toEqual(expected);
    expect(store.row!.widgets.find((w) => w.widget_type === 'beat_adherence')!.chart_type).toBe('table');
    await expect(page.getByText(/Failed to save/)).toHaveCount(0);
  });

  test('dragging a widget to a new place is saved, and survives a reload', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const { saves } = await open(page);
    await expect(tiles(page)).toHaveCount(STARTER_TYPES.length);
    const first = tile(page, title('beat_adherence'));
    const second = tile(page, title('outlet_coverage'));
    // Reading order on screen (top to bottom, then left to right), whichever breakpoint the grid is in.
    const firstComesBeforeSecond = async () => {
      const a = (await first.boundingBox())!; const b = (await second.boundingBox())!;
      return a.y < b.y - 4 || (Math.abs(a.y - b.y) <= 4 && a.x < b.x);
    };
    // The starter grid puts Beat Adherence first and Outlet Coverage second.
    expect(await firstComesBeforeSecond()).toBe(true);

    // The page's other, now also-movable tile boards (analytics-kpis, analytics-leaderboards, …) push this
    // section below the fold at this viewport height — scroll it into view before reading drag coordinates,
    // since page.mouse works in raw viewport space and does not scroll for you the way click()/hover() do.
    await section(page).scrollIntoViewIfNeeded();
    await page.getByRole('button', { name: /Edit layout/ }).click();
    const from = (await first.locator('.widget-drag-handle').boundingBox())!;
    const to = (await second.boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 40, from.y + from.height / 2 + 5, { steps: 4 });
    await page.mouse.move(to.x + to.width / 2, to.y + 12, { steps: 12 });
    await page.mouse.up();
    await expect.poll(firstComesBeforeSecond, { timeout: 15_000 }).toBe(false);

    // The new order is in what was saved: on some breakpoint, Beat Adherence now sits after Outlet Coverage.
    const swappedIn = (row: Row | undefined): string[] => {
      const id = (type: string) => row?.widgets.find((w) => w.widget_type === type)?.id;
      const at = (bp: string, type: string) => { const it = row?.layouts[bp]?.find((x) => x.i === id(type)); return it ? it.y * 100 + it.x : -1; };
      return ['lg', 'md', 'sm'].filter((bp) => at(bp, 'beat_adherence') > at(bp, 'outlet_coverage'));
    };
    await expect.poll(() => swappedIn(saves.at(-1)).length, { timeout: 15_000 }).toBeGreaterThan(0);
    // Nothing was added or lost by moving it.
    expect(saves.at(-1)!.widgets.map((w) => w.widget_type)).toEqual(STARTER_TYPES);
    await page.getByRole('button', { name: /Done/ }).click();
    await expect(page.getByText(/Failed to save/)).toHaveCount(0);

    await page.reload();
    await expect(tiles(page)).toHaveCount(STARTER_TYPES.length, { timeout: 60_000 });
    // The tile count settling doesn't mean the fetched layout's positions have been applied yet — the
    // grid can still paint one frame at its default order first. Poll, as the pre-reload check above does.
    await expect.poll(firstComesBeforeSecond, { timeout: 15_000 }).toBe(false);
  });

  test('a layout they saved earlier is shown as saved, never replaced by the starter grid', async ({ page }) => {
    await open(page, { row: {
      widgets: [{ id: 'w1', widget_type: 'punctuality', chart_type: 'bar' }],
      layouts: { lg: [{ i: 'w1', x: 0, y: 0, w: 6, h: 4 }], md: [{ i: 'w1', x: 0, y: 0, w: 8, h: 4 }], sm: [{ i: 'w1', x: 0, y: 0, w: 2, h: 4 }] },
    } });
    await expect(tile(page, title('punctuality'))).toBeVisible();
    await expect(tiles(page)).toHaveCount(1);
    await expect(tile(page, title('top_performers'))).toHaveCount(0);
  });

  test('someone who removed every widget keeps their empty page, and is offered the presets', async ({ page }) => {
    const { saves } = await open(page, { row: { widgets: [], layouts: { lg: [], md: [], sm: [] } } });
    await expect(page.getByText(EMPTY_STATE)).toBeVisible();
    await expect(tiles(page)).toHaveCount(0);
    // And they can build it back up from there.
    await page.getByRole('button', { name: /Add preset/ }).click();
    await page.getByRole('button', { name: /^Time on Site/ }).click();
    await expect.poll(() => saves.at(-1)?.widgets.map((w) => w.widget_type), { timeout: 15_000 }).toEqual(['dwell_time']);
  });

  test('the only /crm route the page needs for this client is its own layout', async ({ page }) => {
    const { refused } = await open(page);
    await expect(tiles(page)).toHaveCount(STARTER_TYPES.length);
    expect(refused.filter((r) => r.includes('dashboard-layouts'))).toEqual([]);
  });
});

test.describe('Field Force analytics layout: compatibility', () => {
  test('a client with crm who never saved a layout gets the same starter grid', async ({ page }) => {
    await open(page, { user: CRM_ADMIN });
    await expect(tiles(page)).toHaveCount(STARTER_TYPES.length);
    await expect(page.getByText(EMPTY_STATE)).toHaveCount(0);
  });

  test('an API that does not send the flag is read as before: an empty layout is an empty page', async ({ page }) => {
    await open(page, { user: CRM_ADMIN, flag: false });
    await expect(page.getByText(EMPTY_STATE)).toBeVisible();
    await expect(tiles(page)).toHaveCount(0);
  });

  test('an API that does not send the flag still shows a stored layout', async ({ page }) => {
    await open(page, { user: CRM_ADMIN, flag: false, row: {
      widgets: [{ id: 'w1', widget_type: 'punctuality', chart_type: 'bar' }],
      layouts: { lg: [{ i: 'w1', x: 0, y: 0, w: 6, h: 4 }], md: [{ i: 'w1', x: 0, y: 0, w: 8, h: 4 }], sm: [{ i: 'w1', x: 0, y: 0, w: 2, h: 4 }] },
    } });
    await expect(tile(page, title('punctuality'))).toBeVisible();
    await expect(tiles(page)).toHaveCount(1);
  });

  test('a refused layout read still falls back to the starter grid', async ({ page }) => {
    await open(page, { refuse: { status: 403, body: { success: false, error: 'Module not enabled for your account: crm' } } });
    await expect(tiles(page)).toHaveCount(STARTER_TYPES.length);
  });
});
