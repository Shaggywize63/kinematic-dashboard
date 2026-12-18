import { test, expect, type Page } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';

/**
 * The designed icon family in the real app (src/lib/kicons). The new design is permanent for every
 * account now, so the Kinematic glyphs are what ANY signed-in user sees across the page and the
 * sidebar — there is no more header toggle and no Classic fallback to switch back to.
 */

const DEMO_USER = { ...SEED_USER, id: 'u-demo', name: 'Demo Rep', email: 'demo@kinematicapp.com' };
const OTHER_USER = { ...SEED_USER, id: 'u-other', name: 'Other Rep', email: 'rep@tata.com' };

async function open(page: Page, user: Record<string, unknown>) {
  await seedSession(page, user);
  await mockApi(page, { me: { success: true, data: user } });
  await page.goto('/dashboard');
  await expect(page.getByText('Total forms filled').first()).toBeVisible({ timeout: 30_000 });
}

const kicons = (page: Page) => page.locator('svg.kicon');

test.describe('Designed icons — any account', () => {
  test('the page and the sidebar draw the Kinematic glyphs', async ({ page }) => {
    await open(page, DEMO_USER);
    await expect.poll(() => kicons(page).count()).toBeGreaterThan(15);
    // sidebar nav icons are among them
    await expect(page.locator('nav svg.kicon, aside svg.kicon').first()).toBeVisible();
    // each is a layered drawing: line work, plus (for most) an offset plate and a node
    const sample = await kicons(page).first().evaluate((el) => ({ paths: el.querySelectorAll('path').length, vb: el.getAttribute('viewBox') }));
    expect(sample.paths).toBeGreaterThan(0);
    expect(sample.vb).toBe('0.9 0.9 22.2 22.2');
  });

  test('the active nav item picks up the brand red (its duotone plate); the others keep their own colour', async ({ page }) => {
    await open(page, DEMO_USER);
    const plateFill = (selector: string) => page.evaluate((sel) => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el).fill : null;
    }, selector);
    const channels = (rgb: string | null) => (rgb ?? '').match(/\d+(\.\d+)?/g)?.map(Number) ?? [];

    // the Dashboard row is the active one
    const active = channels(await plateFill('[aria-current="page"] svg.kicon path[fill-opacity]'));
    expect(active.length, 'the active nav icon has a plate').toBeGreaterThanOrEqual(3);
    expect(active[0]).toBeGreaterThan(150);   // brand red: strongly red…
    expect(active[1]).toBeLessThan(80);       // …and not grey
    expect(active[2]).toBeLessThan(90);

    // a nav icon that is NOT active keeps its own (neutral) colour
    const other = channels(await plateFill('nav a:not([aria-current="page"]) svg.kicon path[fill-opacity], aside a:not([aria-current="page"]) svg.kicon path[fill-opacity]'));
    expect(other.length).toBeGreaterThanOrEqual(3);
    expect(other[1], 'an inactive icon is not red').toBeGreaterThan(80);
  });
});

test.describe('Designed icons — an ordinary customer account', () => {
  test('gets the Kinematic glyphs, same as any other account — there is no toggle to opt out', async ({ page }) => {
    await open(page, OTHER_USER);
    await expect.poll(() => kicons(page).count()).toBeGreaterThan(15);
    await expect(page.getByTestId('design-toggle')).toHaveCount(0);
  });
});
