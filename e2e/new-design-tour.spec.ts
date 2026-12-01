import { test, expect, type Page } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';
import { apiPath, ok } from './spark';
import { keepPlace, placeStep, tourSteps, TOUR_QUERY_KEY, TOUR_QUERY_VALUE } from '../src/lib/newDesignTour';

/**
 * The guided tour of the new design: components/tour/NewDesignTour.tsx, with its step rules in
 * lib/newDesignTour.ts.
 *
 * The first block is pure Node — which steps a person gets, and what happens to their place when the
 * list changes under them. The rest drives the REAL overlay against mocked APIs: it opens once per
 * browser, walks, spotlights the actual header control, turns the new design on from inside itself,
 * and can be replayed from a link.
 *
 * SEED_USER is a super admin with no client_id, so the Help & Support popup is suppressed for it
 * (see the dashboard layout) and the tour is the only overlay in play. That is why these specs can
 * ask for `seenIntros: false` without fighting a second modal.
 */

const LEAD_SETTINGS = { success: true, data: { business_type: 'b2b', config: { field_overrides: {} } } };

async function setup(page: Page, design: 'classic' | 'new', opts: { seen?: boolean } = {}) {
  await seedSession(page, SEED_USER, { design, seenIntros: opts.seen ?? false });
  await mockApi(page, {
    settings: LEAD_SETTINGS,
    me: { success: true, data: SEED_USER },
    onRequest: async (route, url, method) => {
      const p = apiPath(url);
      if (method === 'GET' && p === '/api/v1/crm/leads/lead-1') return ok(route, { id: 'lead-1' });
      return false;
    },
  });
}

const openHome = async (page: Page, path = '/dashboard') => {
  await page.goto(path);
  await expect(page.getByText('Total forms filled').first()).toBeVisible({ timeout: 30_000 });
};

const card = (page: Page) => page.getByTestId('tour-card');
/** The gap the card keeps from a screen edge (NewDesignTour's EDGE). */
const EDGE_PX = 12;
const toggle = (page: Page, name: 'Classic' | 'New') =>
  page.getByTestId('design-toggle').getByRole('button', { name, exact: true });

/** Walk to the step with this id, clicking Next (bounded, so a missing step fails rather than hangs). */
async function walkTo(page: Page, id: string) {
  for (let i = 0; i < 12; i++) {
    if (await card(page).getAttribute('data-step') === id) return;
    await page.getByTestId('tour-next').click();
  }
  throw new Error(`never reached the "${id}" step`);
}

// ─────────────────────────── the step rules (pure) ───────────────────────────

test.describe('tour steps', () => {
  test('on Classic the switch step tells you how to turn it on, and offers to', () => {
    const ids = tourSteps({ isNew: false, compact: false }).map((s) => s.id);
    expect(ids).toContain('switch-on');
    expect(ids).not.toContain('switch-back');
    const on = tourSteps({ isNew: false, compact: false }).find((s) => s.id === 'switch-on')!;
    expect(on.action).toBe('enable-new');
    expect(on.anchor).toBe('[data-testid="design-toggle"]');
  });

  test('on New the same control is shown, with no button to press', () => {
    const steps = tourSteps({ isNew: true, compact: false });
    const ids = steps.map((s) => s.id);
    expect(ids).toContain('switch-back');
    expect(ids).not.toContain('switch-on');
    expect(steps.find((s) => s.id === 'switch-back')!.action).toBeUndefined();
  });

  test('a phone drops the steps whose control is desktop-only, and says so instead', () => {
    const ids = tourSteps({ isNew: true, compact: true }).map((s) => s.id);
    expect(ids).toContain('phone-note');
    expect(ids).not.toContain('switch-back');
    expect(ids).not.toContain('tiles');
    // What is left still has something to say about the new look.
    expect(ids).toEqual(expect.arrayContaining(['welcome', 'look', 'icons', 'updates', 'done']));
  });

  test('a desktop gets the controls and not the phone note', () => {
    const ids = tourSteps({ isNew: true, compact: false }).map((s) => s.id);
    expect(ids).toContain('tiles');
    expect(ids).not.toContain('phone-note');
  });

  test('every step has an eyebrow, a title and a body — no placeholder copy', () => {
    for (const s of tourSteps({ isNew: true, compact: false })) {
      expect(s.eyebrow.length).toBeGreaterThan(2);
      expect(s.title.length).toBeGreaterThan(8);
      expect(s.body.length).toBeGreaterThan(40);
    }
  });

  test('a step whose control is not on the page is centred, not dropped', () => {
    const tiles = tourSteps({ isNew: true, compact: false }).find((s) => s.id === 'tiles')!;
    expect(placeStep(tiles, true)).toEqual({ spotlight: true, placement: 'bottom' });
    expect(placeStep(tiles, false)).toEqual({ spotlight: false, placement: 'center' });
  });

  test('turning the design on mid-tour keeps the reader on the switch step, not back at the start', () => {
    const before = tourSteps({ isNew: false, compact: false });
    const after = tourSteps({ isNew: true, compact: false });
    const i = before.findIndex((s) => s.id === 'switch-on');
    // 'switch-on' is gone from the new list, so the position is kept — which is where 'switch-back' is.
    expect(keepPlace(after, 'switch-on', i)).toBe(i);
    expect(after[i]!.id).toBe('switch-back');
    // A step that still exists is kept by id, wherever it moved to.
    expect(after[keepPlace(after, 'done', 0)]!.id).toBe('done');
  });

  test('keepPlace never points past the end of a shorter list', () => {
    const short = tourSteps({ isNew: true, compact: true });
    expect(keepPlace(short, 'tiles', 99)).toBe(short.length - 1);
    expect(keepPlace([], 'anything', 3)).toBe(0);
  });
});

// ───────────────────────────── the real overlay ─────────────────────────────

test.describe('the tour in the dashboard', () => {
  test('opens by itself once, walks, and does not come back after it is finished', async ({ page }) => {
    await setup(page, 'new');
    await openHome(page);

    await expect(page.getByTestId('new-design-tour')).toBeVisible({ timeout: 15_000 });
    await expect(card(page)).toHaveAttribute('data-step', 'welcome');
    await expect(page.getByTestId('tour-progress')).toContainText('1 /');

    // Walk to the end; the last step's button finishes rather than advancing.
    await walkTo(page, 'done');
    await page.getByTestId('tour-next').click();
    await expect(page.getByTestId('new-design-tour')).toHaveCount(0);

    await page.reload();
    await expect(page.getByText('Total forms filled').first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(2_500);                       // past the 1.4s it would have opened on
    await expect(page.getByTestId('new-design-tour')).toHaveCount(0);
  });

  test('Back returns to the previous step', async ({ page }) => {
    await setup(page, 'new');
    await openHome(page);
    await expect(card(page)).toHaveAttribute('data-step', 'welcome');

    await page.getByTestId('tour-next').click();
    const second = await card(page).getAttribute('data-step');
    expect(second).not.toBe('welcome');
    await page.getByTestId('tour-back').click();
    await expect(card(page)).toHaveAttribute('data-step', 'welcome');
  });

  test('the spotlight sits on the real header control', async ({ page }) => {
    await setup(page, 'new');
    await openHome(page);
    await walkTo(page, 'switch-back');

    const spot = page.getByTestId('tour-spotlight');
    await expect(spot).toBeVisible();
    const a = (await spot.boundingBox())!;
    const b = (await page.getByTestId('design-toggle').boundingBox())!;
    // The ring is drawn 8px outside the control on every side.
    expect(Math.abs(a.x - (b.x - 8))).toBeLessThan(2);
    expect(Math.abs(a.y - (b.y - 8))).toBeLessThan(2);
    expect(Math.abs(a.width - (b.width + 16))).toBeLessThan(2);
  });

  test('on Classic it shows the switch and turns the new design on from inside the tour', async ({ page }) => {
    await setup(page, 'classic');
    await openHome(page);
    await walkTo(page, 'switch-on');

    await expect(toggle(page, 'Classic')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('tour-enable-new').click();

    // The design is on, and the step has become the one written for someone already on New.
    await expect(toggle(page, 'New')).toHaveAttribute('aria-pressed', 'true');
    await expect(card(page)).toHaveAttribute('data-step', 'switch-back');
    await expect(page.getByTestId('tour-enable-new')).toHaveCount(0);
    // ...and the tiles step now has a real control to point at.
    await walkTo(page, 'tiles');
    await expect(page.getByTestId('tour-spotlight')).toBeVisible();
  });

  test('Escape leaves the tour', async ({ page }) => {
    await setup(page, 'new');
    await openHome(page);
    await expect(page.getByTestId('new-design-tour')).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('new-design-tour')).toHaveCount(0);
  });

  test('a link replays it even once it has been seen, and closing drops the parameter', async ({ page }) => {
    await setup(page, 'new', { seen: true });        // already dismissed: it must not open on its own
    await openHome(page);
    await page.waitForTimeout(2_000);
    await expect(page.getByTestId('new-design-tour')).toHaveCount(0);

    await openHome(page, `/dashboard?${TOUR_QUERY_KEY}=${TOUR_QUERY_VALUE}`);
    await expect(page.getByTestId('new-design-tour')).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'Close the tour' }).click();
    await expect(page.getByTestId('new-design-tour')).toHaveCount(0);
    // The overlay goes at once; dropping the parameter is a soft navigation, so wait for the URL
    // rather than reading it in the same tick.
    await page.waitForURL((u) => !u.search.includes(`${TOUR_QUERY_KEY}=${TOUR_QUERY_VALUE}`), { timeout: 10_000 });
  });

  test('My account offers the tour and says which design you are on', async ({ page }) => {
    await setup(page, 'new', { seen: true });
    await page.goto('/dashboard/profile');
    const appearance = page.getByTestId('appearance-card');
    await expect(appearance).toBeVisible({ timeout: 30_000 });
    await expect(appearance).toContainText('new');
    await expect(appearance.getByTestId('appearance-take-tour')).toHaveAttribute(
      'href', `/dashboard?${TOUR_QUERY_KEY}=${TOUR_QUERY_VALUE}`,
    );

    // The card's own switch flips the design in place.
    await appearance.getByTestId('appearance-switch').click();
    await expect(appearance).toContainText('classic');
  });
});

test.describe('the tour on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('says where the controls are instead of pointing at a header it cannot show', async ({ page }) => {
    await setup(page, 'new');
    await openHome(page);
    await expect(page.getByTestId('new-design-tour')).toBeVisible({ timeout: 15_000 });

    await walkTo(page, 'phone-note');
    await expect(card(page)).toContainText('header on a computer');
    // The desktop-only steps are not in this tour at all.
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) {
      ids.push((await card(page).getAttribute('data-step'))!);
      if (ids[ids.length - 1] === 'done') break;
      await page.getByTestId('tour-next').click();
    }
    expect(ids).not.toContain('switch-back');
    expect(ids).not.toContain('tiles');
  });
});

// ───────────────────── the card stays on the screen ─────────────────────
//
// What this guards against, concretely: `position: fixed` is resolved against the viewport only
// while NO ancestor has a transform, filter, backdrop-filter, perspective, contain or will-change.
// Any one of those quietly becomes the containing block instead — and the Aurora theme puts
// backdrop-filter on glass surfaces. The card's placement arithmetic clamps to the window, so if the
// browser is laying out against a panel instead, the two disagree and the card hangs off the screen.
// The fix is structural (a portal onto document.body); these pin it.

test.describe('the tour card stays inside the screen', () => {
  for (const width of [1000, 1280, 1440, 1920]) {
    test(`every step is fully on screen at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await setup(page, 'new');
      await openHome(page);
      await expect(card(page)).toBeVisible({ timeout: 15_000 });

      for (let i = 0; i < 12; i++) {
        const step = await card(page).getAttribute('data-step');
        const box = (await card(page).boundingBox())!;
        expect(box.x, `step ${step} runs off the left at ${width}px`).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, `step ${step} runs off the right at ${width}px`).toBeLessThanOrEqual(width);
        expect(box.y, `step ${step} runs off the top at ${width}px`).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height, `step ${step} runs off the bottom at ${width}px`).toBeLessThanOrEqual(900);
        if (step === 'done') break;
        await page.getByTestId('tour-next').click();
        await page.waitForTimeout(220);
      }
    });
  }

  test('an ancestor that would capture `position: fixed` cannot drag it off screen', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await setup(page, 'new');
    // Exactly the trap: a transformed ancestor of where the overlay would otherwise be rendered.
    // Before the portal, the card's left was computed against the window but laid out against <main>,
    // which the sidebar offsets — so it sat a sidebar's width too far right, off the edge.
    await page.addStyleTag({ content: 'main { transform: translateZ(0); backdrop-filter: blur(1px); }' }).catch(() => {});
    await page.goto('/dashboard');
    await page.addStyleTag({ content: 'main { transform: translateZ(0); backdrop-filter: blur(1px); }' });
    await expect(page.getByText('Total forms filled').first()).toBeVisible({ timeout: 30_000 });
    await expect(card(page)).toBeVisible({ timeout: 15_000 });

    await walkTo(page, 'tiles');                     // the step anchored to the far-right header control
    const box = (await card(page).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(1280);

    // ...and it is on document.body, which is what makes that true rather than luck.
    const parentIsBody = await page.evaluate(() =>
      document.querySelector('[data-testid="new-design-tour"]')?.parentElement === document.body);
    expect(parentIsBody).toBe(true);
  });

  test('a card beside a far-right control is aligned to it, not jammed against the edge', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await setup(page, 'new');
    await openHome(page);
    await walkTo(page, 'tiles');
    // Aligned to the SPOTLIGHT RING, not the raw control: the ring is what a person sees, and it is
    // drawn 8px outside the control, so lining up with the control would look 8px wrong.
    //
    // Polled, because the ring SLIDES between steps (a 120ms transition) — reading it the instant
    // the step changes catches it still travelling from the previous anchor, which is a real thing
    // the UI does and not something to assert against.
    await expect.poll(async () => {
      const c = (await card(page).boundingBox())!;
      const ring = (await page.getByTestId('tour-spotlight').boundingBox())!;
      return Math.round(Math.abs((c.x + c.width) - (ring.x + ring.width)));
    }, { timeout: 5_000 }).toBeLessThan(2);

    // ...and it is genuinely aligned rather than merely clamped flush to the screen edge.
    const settled = (await card(page).boundingBox())!;
    expect(settled.x + settled.width).toBeLessThan(1440 - EDGE_PX);
  });
});
