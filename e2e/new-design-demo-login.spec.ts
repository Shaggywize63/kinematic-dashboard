import { test, expect } from '@playwright/test';
import { demoLogin } from './utils';

/**
 * The built-in demo login (`demo@kinematic.com`) gets the new design too, same as any other account —
 * the new design is now permanent for everyone (src/lib/newDesign.ts), with no Classic fallback and
 * no header toggle.
 */

test.describe('New design — built-in demo login (demo@kinematic.com)', () => {
  test('signing in as the demo account shows the designed icons and the movable tiles, with no toggle', async ({ page }) => {
    await demoLogin(page);

    await expect(page.locator('html')).toHaveAttribute('data-design', 'new');
    await expect(page.getByTestId('design-toggle')).toHaveCount(0);

    // designed icons are drawn (the swap renders <svg class="kicon">)
    await expect(page.locator('svg.kicon').first()).toBeVisible();

    // the page-wide tile controls are in the header
    await expect(page.getByTestId('tiles-customize')).toBeVisible();
  });

  test('stays on the new design across a reload', async ({ page }) => {
    await demoLogin(page);
    await expect(page.locator('html')).toHaveAttribute('data-design', 'new');

    await page.reload();
    await expect(page.getByText('Total forms filled').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('html')).toHaveAttribute('data-design', 'new');
  });
});
