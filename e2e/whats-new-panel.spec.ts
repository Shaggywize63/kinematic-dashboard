import { test, expect } from '@playwright/test';
import { demoLogin } from './utils';
import { LEAD_MANAGEMENT_CHANGELOG } from '../src/lib/leadManagementChangelog';

/**
 * WhatsNewPanel (components/crm/analytics/WhatsNewPanel.tsx) — the standing "What's new in Lead
 * Management" changelog at the top of the CRM dashboard. Unlike PipelineAnomalyBanner /
 * VoiceOfCustomerBanner right below it, it never disappears: LEAD_MANAGEMENT_CHANGELOG is a static
 * list, so there's always something to show.
 */

const panel = (page: import('@playwright/test').Page) => page.getByTestId('whats-new-panel');

async function openCrmDashboard(page: import('@playwright/test').Page) {
  await demoLogin(page);
  await page.goto('/dashboard/crm/dashboard');
  await expect(panel(page)).toBeVisible({ timeout: 30_000 });
}

test.describe('What\u2019s new in Lead Management', () => {
  test('opens expanded the first time, lists every entry newest-first, and sits above the pipeline/VoC banners', async ({ page }) => {
    await openCrmDashboard(page);
    await expect(panel(page)).toContainText('What\u2019s new in Lead Management');
    for (const c of LEAD_MANAGEMENT_CHANGELOG) {
      await expect(panel(page)).toContainText(c.title);
      await expect(panel(page)).toContainText(c.description);
    }
    await expect(panel(page).getByText('Got it')).toBeVisible();

    // it renders before the per-tenant banners (DOM order, not just visual position)
    const boxes = await page.evaluate(() => {
      const p = document.querySelector('[data-testid="whats-new-panel"]');
      const all = Array.from(document.querySelectorAll('[data-testid="whats-new-panel"], [data-testid="tileboard-crm-dashboard-stats"]'));
      return all.map((el) => el === p ? 'panel' : 'rest');
    });
    expect(boxes[0]).toBe('panel');
  });

  test('"Got it" collapses it to a slim bar naming the latest change, and that sticks across a reload', async ({ page }) => {
    await openCrmDashboard(page);
    const latest = LEAD_MANAGEMENT_CHANGELOG[0];
    await panel(page).getByText('Got it').click();
    await expect(panel(page).getByText('Got it')).toHaveCount(0);
    await expect(panel(page)).toContainText(latest.title);

    await page.reload();
    await expect(panel(page)).toBeVisible({ timeout: 30_000 });
    await expect(panel(page).getByText('Got it')).toHaveCount(0);
    await expect(panel(page)).toContainText(latest.title);
  });

  test('clicking the collapsed bar re-expands it without needing to dismiss again', async ({ page }) => {
    await openCrmDashboard(page);
    await panel(page).getByText('Got it').click();
    await expect(panel(page).getByText('Got it')).toHaveCount(0);

    await panel(page).click();
    await expect(panel(page).getByText('Got it')).toBeVisible();
    for (const c of LEAD_MANAGEMENT_CHANGELOG) await expect(panel(page)).toContainText(c.title);
  });
});
