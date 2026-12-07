import { test, expect, type Page } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';
import { scopeToSpark } from './spark';

/**
 * Activities as a status board — the third view on the Activities toolbar
 * (Table / Cards / Kanban), alongside the stacked list and the cards grid.
 *
 * What is worth pinning here is not that four boxes render, it is the four
 * places a board like this normally goes wrong:
 *
 * 1. SCOPE. A board is read as "the whole pipeline". If it showed the current
 *    page it would silently hide most of the work, so it fetches its own set
 *    with no paging — and it must DROP a single-status filter, or picking
 *    "Pending" leaves the other three columns empty, which reads as "nothing
 *    is in progress" rather than "you filtered it out". Every other filter
 *    (city, owner, date range, the Overdue/Upcoming tiles) must survive.
 * 2. BUCKETING. `crm_activities.status` was added after the table shipped, so
 *    older rows carry null; `done` is a historical synonym for `completed`.
 *    A row that matches no column must not vanish from the board.
 * 3. THE WRITE. Dropping a card must go through the page's own updateStatus —
 *    the one place that stamps and clears `completed_at`. A board that PATCHed
 *    `status` alone would leave a "completed" activity with no completion time.
 * 4. SPRING-BACK. For Spark & Ray, completing asks for an Outcome first and
 *    writes NOTHING until that dialog is submitted. A card dropped on
 *    Completed must therefore return to where it came from, or the board shows
 *    a completion that never happened. Same for a failed request.
 */

const ADMIN = { ...SEED_USER, role: 'admin' };

function activity(i: number, over: Record<string, unknown> = {}) {
  return {
    id: `act-${i}`, type: 'task', subject: `Task ${i}`, body: 'b',
    status: 'open', due_at: '2026-12-20T10:00:00Z', completed_at: null,
    owner_id: 'u1', owner_name: 'Rep One',
    created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z', lead_id: null, ...over,
  };
}

/**
 * One row per bucket the board has to get right, including the three that
 * match no column name.
 */
const BOARD_ROWS = [
  activity(1),                                                            // open
  activity(2, { status: 'in_progress' }),                                 // in progress
  activity(3, { status: 'completed', completed_at: '2026-12-02T09:00:00Z' }),
  activity(4, { status: 'cancelled' }),
  activity(5, { status: 'done', completed_at: '2026-12-02T09:00:00Z' }),   // legacy synonym → Completed
  activity(6, { status: null }),                                          // never assigned → Open
  activity(7, { status: null, completed_at: '2026-12-02T09:00:00Z' }),     // inferred → Completed
  activity(8, { status: 'something_else' }),                              // unknown → Open, not dropped
];

interface Harness {
  /** Query strings of every GET /crm/activities, newest last. */
  listCalls: string[];
  /** Bodies of every PATCH /crm/activities/:id. */
  patches: Array<{ id: string; body: Record<string, unknown> }>;
  /** Set to make the next PATCH fail. */
  failPatch: { on: boolean };
}

async function openBoard(
  page: Page,
  opts: { spark?: boolean; rows?: Array<Record<string, unknown>> } = {},
): Promise<Harness> {
  const listCalls: string[] = [];
  const patches: Array<{ id: string; body: Record<string, unknown> }> = [];
  const failPatch = { on: false };
  // A mutable copy: the mock APPLIES each PATCH, because the board re-reads
  // the server after a successful write and a fixture that ignored writes
  // would hand back the old status and look like a failed move.
  const rows = (opts.rows ?? BOARD_ROWS).map((r) => ({ ...r }));

  // Spark & Ray is gated on the EFFECTIVE CLIENT ID (b2bClient.ts), not on
  // /crm/settings — so scoping the dashboard to that client is what turns the
  // Outcome requirement on.
  if (opts.spark) await scopeToSpark(page);
  await seedSession(page, ADMIN, { design: 'new' });
  await mockApi(page, {
    onRequest: async (route, url, method) => {
      const u = new URL(url);

      // Returning no stored prefs keeps the local (clicked) mode authoritative,
      // so the test isn't racing the cross-device sync.
      if (u.pathname.includes('/crm/list-view-prefs')) {
        await route.fulfill({ json: { success: true, data: null } });
        return true;
      }
      if (method === 'GET' && u.pathname.endsWith('/crm/activities/summary')) {
        await route.fulfill({ json: { success: true, data: {
          total: rows.length, overdue: 0, upcoming: rows.length, completed: 3, undated: 0,
          by_status: { open: 3, in_progress: 1, completed: 3, cancelled: 1, unset: 0 } } } });
        return true;
      }
      if (method === 'GET' && u.pathname.endsWith('/crm/activities')) {
        listCalls.push(u.search);
        // Honour a status filter the way the backend would, so a test can prove
        // the board asked WITHOUT one.
        const want = u.searchParams.get('status');
        const data = want ? rows.filter((r) => r.status === want) : rows;
        await route.fulfill({ json: { success: true, data, pagination: {
          total: data.length, page: 1, limit: 50, totalPages: 1, hasNext: false, hasPrev: false } } });
        return true;
      }
      if (method === 'PATCH' && /\/crm\/activities\/[^/]+$/.test(u.pathname)) {
        const id = u.pathname.split('/').pop() as string;
        const body = JSON.parse(route.request().postData() || '{}');
        patches.push({ id, body });
        if (failPatch.on) {
          await route.fulfill({ status: 500, json: { success: false, error: 'nope' } });
          return true;
        }
        const row = rows.find((r) => r.id === id);
        if (row) Object.assign(row, body);
        await route.fulfill({ json: { success: true, data: { id } } });
        return true;
      }
      if (method === 'GET' && u.pathname.endsWith('/crm/activity-types')) {
        await route.fulfill({ json: { success: true, data: [{ slug: 'task', name: 'Task', icon: null, is_active: true }] } });
        return true;
      }
      return false;
    },
  });

  await page.goto('/dashboard/crm/activities');
  await expect(page.getByText('Task 1').first()).toBeVisible({ timeout: 45_000 });
  listCalls.length = 0;                       // from here on, only the board's calls
  await page.getByRole('button', { name: 'Kanban' }).click();
  await expect(page.getByTestId('activity-kanban')).toBeVisible({ timeout: 20_000 });
  return { listCalls, patches, failPatch };
}

const count = (page: Page, col: string) => page.getByTestId(`activity-kanban-count-${col}`);
const cardsIn = (page: Page, col: string) =>
  page.getByTestId(`activity-kanban-column-${col}`).getByTestId('activity-kanban-card');

/** dnd-kit's PointerSensor needs real movement past its 5px threshold. */
async function drag(page: Page, card: ReturnType<Page['getByTestId']>, toColumn: string) {
  const from = await card.boundingBox();
  const to = await page.getByTestId(`activity-kanban-column-${toColumn}`).boundingBox();
  if (!from || !to) throw new Error('card or column not on screen');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2 + 8, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + 90, { steps: 14 });
  await page.mouse.up();
}

test.describe('Activities kanban: a new view on the same data', () => {
  test('the toolbar offers Kanban, and the board buckets every status', async ({ page }) => {
    await openBoard(page);

    await expect(count(page, 'open')).toHaveText('3');          // open + null + unknown
    await expect(count(page, 'in_progress')).toHaveText('1');
    await expect(count(page, 'completed')).toHaveText('3');     // completed + done + inferred
    await expect(count(page, 'cancelled')).toHaveText('1');

    // Nothing may be lost between the list and the board.
    const total = await page.getByTestId('activity-kanban-card').count();
    expect(total, 'every row lands in exactly one column').toBe(BOARD_ROWS.length);
  });

  test('the board fetches the whole set, keeping the other filters and dropping status', async ({ page }) => {
    const h = await openBoard(page);

    await expect.poll(() => h.listCalls.length, { timeout: 20_000 }).toBeGreaterThan(0);
    const q = new URLSearchParams(h.listCalls[h.listCalls.length - 1]);
    expect(q.get('limit'), 'the board is not one page of rows').toBe('500');
    expect(q.get('page'), 'the board does not page').toBeNull();

    // Now narrow by status in the toolbar. The LIST sends it; the board must
    // not. (The board's follow-up fetch may be served from the api client's
    // 60s GET cache, since stripping `status` leaves the URL unchanged — so
    // the contract is "no board request ever carries status", not "another
    // request went out".)
    await page.selectOption('select[title="Filter by status"]', 'in_progress');
    await expect.poll(
      () => h.listCalls.some((c) => c.includes('status=in_progress')),
      { timeout: 20_000 },
    ).toBe(true);

    const boardCalls = h.listCalls.filter((c) => c.includes('limit=500'));
    expect(boardCalls.length).toBeGreaterThan(0);
    for (const c of boardCalls) {
      expect(new URLSearchParams(c).get('status'), 'a single-status filter would empty three columns').toBeNull();
    }
    // …and the board still shows every bucket populated.
    await expect(count(page, 'open')).toHaveText('3');
    await expect(count(page, 'completed')).toHaveText('3');
  });

  test('every OTHER filter does reach the board', async ({ page }) => {
    const h = await openBoard(page);
    await expect.poll(() => h.listCalls.length, { timeout: 20_000 }).toBeGreaterThan(0);

    // `status` is the one filter the board drops. The rest — type here, and
    // with it the city scope, owner, date range and KPI tile, which ride on
    // the same shared params object — must narrow the board as well, or the
    // toolbar would appear to do nothing in this view.
    h.listCalls.length = 0;
    await page.selectOption('select >> nth=0', 'task');
    await expect.poll(
      () => h.listCalls.some((c) => c.includes('limit=500') && c.includes('type=task')),
      { timeout: 20_000 },
    ).toBe(true);
  });

  test('the page picker is hidden on the board, which has no pages', async ({ page }) => {
    await openBoard(page);
    await expect(page.getByText(/Rows per page|per page/i)).toHaveCount(0);
  });

  test('dropping a card writes the status AND the completion time', async ({ page }) => {
    const h = await openBoard(page);
    const card = cardsIn(page, 'open').first();
    await drag(page, card, 'completed');

    await expect.poll(() => h.patches.length, { timeout: 20_000 }).toBe(1);
    expect(h.patches[0].body.status).toBe('completed');
    expect(h.patches[0].body.completed_at, 'a completed activity needs its completion time').toBeTruthy();

    await expect(count(page, 'completed')).toHaveText('4');
    await expect(count(page, 'open')).toHaveText('2');
  });

  test('moving back out of Completed clears the completion time', async ({ page }) => {
    const h = await openBoard(page);
    await drag(page, cardsIn(page, 'completed').first(), 'in_progress');

    await expect.poll(() => h.patches.length, { timeout: 20_000 }).toBe(1);
    expect(h.patches[0].body.status).toBe('in_progress');
    expect(h.patches[0].body.completed_at, 'a reopened activity is not still completed').toBeNull();
  });

  test('a failed move springs the card back', async ({ page }) => {
    const h = await openBoard(page);
    h.failPatch.on = true;
    await drag(page, cardsIn(page, 'open').first(), 'cancelled');

    await expect.poll(() => h.patches.length, { timeout: 20_000 }).toBe(1);
    // The board must not keep showing a change the server refused.
    await expect(count(page, 'cancelled')).toHaveText('1');
    await expect(count(page, 'open')).toHaveText('3');
  });

  test('Spark: dropping on Completed asks for the Outcome and writes nothing yet', async ({ page }) => {
    const h = await openBoard(page, { spark: true });
    await drag(page, cardsIn(page, 'open').first(), 'completed');

    // The Outcome dialog is the gate; no PATCH may go out before it is submitted.
    await expect(page.getByText(/outcome/i).first()).toBeVisible({ timeout: 20_000 });
    expect(h.patches, 'nothing is written until the Outcome is given').toEqual([]);
    // …and the card is back where it started, not sitting under Completed.
    await expect(count(page, 'completed')).toHaveText('3');
    await expect(count(page, 'open')).toHaveText('3');
  });

  test('the other two views still render', async ({ page }) => {
    await openBoard(page);
    await page.getByRole('button', { name: 'Table' }).click();
    await expect(page.getByTestId('activity-kanban')).toHaveCount(0);
    await expect(page.getByText('Task 1').first()).toBeVisible();

    await page.getByRole('button', { name: 'Cards' }).click();
    await expect(page.getByTestId('activity-kanban')).toHaveCount(0);
    await expect(page.getByText('Task 1').first()).toBeVisible();
  });
});
