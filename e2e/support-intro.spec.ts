import { test, expect, type Page } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';
import { SUPPORT_INTRO_ID } from '../src/lib/intros';

/**
 * The one-time popup introducing Help & Support.
 *
 * What matters: a customer is told once and never again, every way out counts as seen (the whole point
 * of a "shown once" promise), the Kinematic team is not shown customer copy, and dismissing the popup
 * does not quietly clear the sidebar's "New" dot — the two track separate things and have been wired
 * to separate storage for exactly that reason.
 */

const CUSTOMER = { ...SEED_USER, id: 'u1', role: 'sub_admin', client_id: 'cl-1', name: 'Ravi K', permissions: ['crm_leads'] };
const POPUP = 'Help and Support is here';

async function land(page: Page, user: Record<string, unknown> = CUSTOMER) {
  // The one spec that wants the popup: everywhere else the harness marks it seen.
  await seedSession(page, user, { seenIntros: false });
  await mockApi(page, { me: { success: true, data: user } });
  await page.goto('/dashboard');
}

const popup = (page: Page) => page.getByRole('dialog', { name: POPUP });

test.describe('Help & Support introduction', () => {
  test('a customer gets it once, and it stays gone after the reload', async ({ page }) => {
    await land(page);
    // It waits for the page to settle rather than racing the first paint.
    await expect(popup(page)).toBeVisible({ timeout: 45_000 });

    const dialog = popup(page);
    await expect(dialog.getByRole('heading', { name: 'Help & Support' })).toBeVisible();
    await expect(dialog.getByText('Beta', { exact: true })).toBeVisible();
    await expect(dialog.getByText(/raise tickets as normal/i)).toBeVisible();
    // The reference chip specifically — the ticket id also appears in the KINI example below it.
    await expect(dialog.locator('code', { hasText: 'KM-5007' })).toBeVisible();
    // KINI opens it, with alt text so a blocked image still reads.
    await expect(dialog.getByAltText('KINI, the Kinematic robot')).toBeVisible();

    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(popup(page)).toHaveCount(0);

    await page.reload();
    await page.waitForTimeout(2_500);
    await expect(popup(page)).toHaveCount(0);
  });

  test('every way out counts as seen', async ({ page }) => {
    // "Maybe later" — the explicit decline.
    await land(page);
    await popup(page).getByRole('button', { name: 'Maybe later' }).click({ timeout: 45_000 });
    await page.reload();
    await page.waitForTimeout(2_500);
    await expect(popup(page)).toHaveCount(0);
  });

  test('Escape also dismisses it for good', async ({ page }) => {
    await land(page);
    await expect(popup(page)).toBeVisible({ timeout: 45_000 });
    await page.keyboard.press('Escape');
    await expect(popup(page)).toHaveCount(0);
    await page.reload();
    await page.waitForTimeout(2_500);
    await expect(popup(page)).toHaveCount(0);
  });

  test('the button takes them to Support and does not come back', async ({ page }) => {
    await land(page);
    await popup(page).getByRole('button', { name: 'Open Help & Support' }).click({ timeout: 45_000 });
    await expect(page).toHaveURL(/\/dashboard\/support/);
    await expect(popup(page)).toHaveCount(0);
  });

  test('the Kinematic team is not shown customer copy', async ({ page }) => {
    // SEED_USER is a super_admin with no client_id — the operator shape.
    await land(page, SEED_USER);
    await page.waitForTimeout(2_500);
    await expect(popup(page)).toHaveCount(0);
  });

  test('dismissing the popup leaves the sidebar "New" dot alone', async ({ page }) => {
    await land(page);
    await popup(page).getByRole('button', { name: 'Close' }).click({ timeout: 45_000 });
    // Separate storage keys: the badge is cleared by VISITING Support, never by closing this.
    const seen = await page.evaluate(() => ({
      intros: window.localStorage.getItem('kinematic_seen_intros'),
      sections: window.localStorage.getItem('kinematic_seen_sections'),
    }));
    expect(seen.intros).toContain(SUPPORT_INTRO_ID);
    expect(seen.sections ?? '').not.toContain('/dashboard/support');
  });
});
