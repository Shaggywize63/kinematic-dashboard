import { test, expect, type Page } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';

/**
 * Three reported bugs, each pinned by the measurement that exposed it.
 *
 * 1. The activity KPI tiles are FILTER CONTROLS, so nothing a tile does may move or remove a tile.
 *    Both halves of that were broken: selecting a tile swapped its sub-label for a longer one and the
 *    content-width tile grew 110→125px, shifting every tile to its right by 15px; and the rows were
 *    gated on the LIST's own total, which the tiles filter, so a status with no matches unmounted the
 *    whole view-tile row and the page jumped 91px. "Mark Complete" is the first button of every
 *    activity row, and it rode that jump up under the pointer.
 * 2. `<input type="datetime-local">` clips its own value when it is a few pixels too narrow —
 *    "07/12/2026, 10:1" — with no scrollbar and no ellipsis. Note that `scrollWidth` does NOT report
 *    this (the value lives in the control's internal shadow DOM), so the guard here is the rendered
 *    width of the control, checked at the narrowest column the form actually produces.
 * 3. Under the New design `--s2` is glass, and the win-probability explainer set neither
 *    role="dialog" nor aria-modal, so Aurora's "dialogs are a solid pane" rule skipped it: the deal
 *    page read straight through the dialog while the --s3 boxes inside it stayed opaque. The reasoning
 *    sentence also printed its markdown verbatim.
 */

const ADMIN = { ...SEED_USER, role: 'admin' };

function activity(i: number, over: Record<string, unknown> = {}) {
  return {
    id: `act-${i}`, type: 'task', subject: `Task ${i}`, body: 'b',
    status: 'open', due_at: '2026-12-20T10:00:00Z', completed_at: null,
    owner_id: 'u1', assigned_to: 'u1', assigned_to_name: 'Rep One',
    created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z', lead_id: null, ...over,
  };
}
/** 'cancelled' deliberately matches NOTHING — the case that used to collapse the page. */
const rowsFor = (s: string | null) => (s === 'cancelled' ? [] : [activity(1), activity(2), activity(3)]);

/** Every KPI tile, with the geometry that must not change. */
const tileBoxes = (page: Page) => page.evaluate(() =>
  Array.from(document.querySelectorAll('button[aria-pressed]'))
    .map((b) => {
      const r = b.getBoundingClientRect();
      return { t: (b.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 10), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) };
    })
    .filter((b) => /Pending|Ongoing|Completed|Cancelled|Unset|Total|Overdue|Upcoming|No Date/i.test(b.t)));

async function openActivities(page: Page) {
  const summaryCalls: string[] = [];
  await seedSession(page, ADMIN, { design: 'new' });
  await mockApi(page, {
    onRequest: async (route, url, method) => {
      const u = new URL(url);
      if (method === 'GET' && u.pathname.endsWith('/crm/activities/summary')) {
        summaryCalls.push(u.search);
        await route.fulfill({ json: { success: true, data: {
          total: 5, overdue: 1, upcoming: 2, completed: 2, undated: 0,
          by_status: { open: 3, in_progress: 0, completed: 2, cancelled: 0, unset: 0 } } } });
        return true;
      }
      if (method === 'GET' && u.pathname.endsWith('/crm/activities')) {
        const data = rowsFor(u.searchParams.get('status'));
        await route.fulfill({ json: { success: true, data, pagination: {
          total: data.length, page: 1, limit: 25, totalPages: 1, hasNext: false, hasPrev: false } } });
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
  return summaryCalls;
}

test.describe('Activities: the KPI tiles are filter controls, so they hold still', () => {
  const tile = (page: Page, name: string) => page.locator('button[aria-pressed]').filter({ hasText: name }).first();

  /** x and width must match exactly; a selected tile may differ by a pixel of vertical rounding. */
  function expectSamePlaces(after: Awaited<ReturnType<typeof tileBoxes>>, before: Awaited<ReturnType<typeof tileBoxes>>, why: string) {
    expect(after.map((b) => [b.t, b.x, b.w]), why).toEqual(before.map((b) => [b.t, b.x, b.w]));
    after.forEach((b, i) => expect(Math.abs(b.y - before[i].y), `${b.t}: ${why}`).toBeLessThanOrEqual(2));
  }

  test('selecting a tile does not shove its neighbours sideways', async ({ page }) => {
    await openActivities(page);
    const before = await tileBoxes(page);
    await tile(page, 'PENDING').click();
    await expect(tile(page, 'PENDING')).toHaveAttribute('aria-pressed', 'true');
    expectSamePlaces(await tileBoxes(page), before, 'no tile may move or resize when one is selected');
  });

  test('a filter that matches nothing still leaves every tile where it was', async ({ page }) => {
    await openActivities(page);
    const before = await tileBoxes(page);

    await tile(page, 'CANCELLED').click();
    await expect(page.getByText(/Showing 0 of 0/)).toBeVisible();

    expectSamePlaces(await tileBoxes(page), before, 'an empty result must not move any tile');
    // The row that used to vanish, taking the page 91px up with it.
    await expect(page.locator('button[aria-pressed]').filter({ hasText: /OVERDUE|UPCOMING|NO DATE/i }))
      .toHaveCount(3);
    // And there is always a way back out of a filter that found nothing.
    await expect(page.getByRole('button', { name: /clear filter/i })).toBeVisible();
  });

  test('the status breakdown is never filtered by the status it is breaking down', async ({ page }) => {
    const summaryCalls = await openActivities(page);
    await tile(page, 'PENDING').click();
    await expect(tile(page, 'PENDING')).toHaveAttribute('aria-pressed', 'true');
    // Every tile keeps its own org-wide count, so you can still see — and reach — the other statuses.
    await expect(tile(page, 'COMPLETED')).toContainText('2');
    expect(summaryCalls.some((q) => q.includes('status=')), 'summary must not carry the status filter').toBe(false);
  });

  test('choosing a filter changes nothing on the server', async ({ page }) => {
    const mutations: string[] = [];
    await seedSession(page, ADMIN, { design: 'new' });
    await mockApi(page, {
      onRequest: async (route, url, method) => {
        const u = new URL(url);
        if (method !== 'GET') mutations.push(`${method} ${u.pathname}`);
        if (method === 'GET' && u.pathname.endsWith('/crm/activities/summary')) {
          await route.fulfill({ json: { success: true, data: {
            total: 5, overdue: 1, upcoming: 2, completed: 2, undated: 0,
            by_status: { open: 3, in_progress: 0, completed: 2, cancelled: 0, unset: 0 } } } });
          return true;
        }
        if (method === 'GET' && u.pathname.endsWith('/crm/activities')) {
          const data = rowsFor(u.searchParams.get('status'));
          await route.fulfill({ json: { success: true, data, pagination: {
            total: data.length, page: 1, limit: 25, totalPages: 1, hasNext: false, hasPrev: false } } });
          return true;
        }
        return false;
      },
    });
    await page.goto('/dashboard/crm/activities');
    await expect(page.getByText('Task 1').first()).toBeVisible({ timeout: 45_000 });

    for (const name of ['PENDING', 'COMPLETED', 'OVERDUE', 'UPCOMING']) {
      await tile(page, name).click();
      await page.waitForTimeout(300);
    }
    // No activity may be completed, cancelled or otherwise written by FILTERING.
    expect(mutations, 'filtering must never write').toEqual([]);
  });
});

test('the activity form shows the whole date AND time, at every width', async ({ page }) => {
  await seedSession(page, ADMIN, { design: 'new' });
  await mockApi(page);
  await page.goto('/dashboard/crm/activities/new');
  const input = page.getByTestId('activity-scheduled');
  await expect(input).toBeVisible({ timeout: 45_000 });
  await input.fill('2026-12-07T22:15');

  // Desktop is the TIGHT case here, not the roomy one: the form goes two columns above ~1080px, so
  // the field's own column is 202px — narrower than on a phone.
  for (const width of [1280, 1080, 900, 420, 360]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(input).toBeVisible();
    const m = await input.evaluate((el) => ({
      input: Math.round(el.getBoundingClientRect().width),
      row: Math.round((el.parentElement as HTMLElement).getBoundingClientRect().width),
    }));
    // THE BUG. A datetime-local has a fixed intrinsic width — 213px here — and with nothing to cap
    // it, it was 11px WIDER than the 202px column the form gives it at desktop. It overflowed, and
    // what fell off the right-hand edge was the end of the value: "07/12/2026, 10:1".
    expect(m.input, `the control overflows its row at ${width}px, so it clips its own value`)
      .toBeLessThanOrEqual(m.row);
    // It must not be "fixed" by shrinking either: this is the floor for "dd/mm/yyyy, hh:mm AM"
    // plus the control's own picker icon.
    expect(m.input, `too narrow to render the whole value at ${width}px`).toBeGreaterThanOrEqual(195);
  }
});

test('the win-probability explainer is one opaque dialog, with its emphasis rendered', async ({ page }) => {
  await seedSession(page, ADMIN, { design: 'new' });
  await mockApi(page, {
    onRequest: async (route, url, method) => {
      const p = new URL(url).pathname;
      if (method === 'POST' && p.includes('/crm/ai/win-probability/')) {
        await route.fulfill({ json: { success: true, data: {
          probability: 7, confidence: 0.6,
          reasoning: 'This deal has a **7% baseline win probability**, which is very low. You need to take *immediate action* to move this forward.',
          breakdown: {
            stage_name: 'New Enquiry', stage_probability: 10,
            age_days: 1, age_multiplier: 1.0, age_label: 'Under 60 days — no penalty (×1.00)',
            activities_30d: 0, engagement_multiplier: 0.7, engagement_label: 'No activities in the last 30 days (×0.70)',
            final_probability: 7, formula_text: '10% × 1.00 (age) × 0.70 (engagement) = 7%',
            short_circuit: null, short_circuit_message: null,
          },
        } } });
        return true;
      }
      if (method === 'GET' && /\/crm\/deals\/[^/]+$/.test(p)) {
        await route.fulfill({ json: { success: true, data: {
          id: 'd1', title: 'Hindustan Unilever Limited — Garden Reach',
          amount: 112014, currency: 'INR', stage: 'New Enquiry', status: 'open',
          close_date: '2026-12-18', probability: 0, created_at: '2026-12-04T10:00:00Z',
        } } });
        return true;
      }
      return false;
    },
  });
  await page.goto('/dashboard/crm/deals/d1');
  const how = page.getByRole('button', { name: /how\?/i }).first();
  await expect(how).toBeVisible({ timeout: 45_000 });
  await how.click();

  // role="dialog" + aria-modal are what make Aurora paint this as a solid pane rather than glass.
  const dialog = page.getByRole('dialog', { name: /win probability is calculated/i });
  await expect(dialog).toBeVisible();

  const style = await dialog.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, backdrop: cs.backdropFilter || (cs as unknown as { webkitBackdropFilter: string }).webkitBackdropFilter };
  });
  // Chromium reports the color-mix result as either `rgba(r, g, b, a)` or `color(srgb r g b / a)`.
  const alpha = Number((style.bg.match(/[,/]\s*([\d.]+)\s*\)$/) || [])[1] ?? '1');
  expect(alpha, `the dialog pane must be effectively opaque, got ${style.bg}`).toBeGreaterThanOrEqual(0.85);
  expect(style.backdrop, 'and frosted, so the page cannot be read through it').toContain('blur');

  // The reasoning comes from KINI AI with markdown in it; reps must not see the asterisks.
  await expect(dialog).not.toContainText('**');
  await expect(dialog.locator('strong', { hasText: '7% baseline win probability' })).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});
