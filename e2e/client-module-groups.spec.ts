import { test, expect, type Page } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';

/**
 * Client Management → Module Access Control, as an accordion.
 *
 * The grant list runs to ~80 modules across nine groups. Open flat, the groups that matter to this client are
 * buried among the ones they hold nothing in, so each group folds — and a folded group still has to say how
 * much is switched on inside it.
 */
const CLIENT = { id: 'cl-1', name: 'Acme Field Co', is_active: true, modules: ['crm_leads', 'crm_deals', 'users'], created_at: '2026-01-01T00:00:00Z', email: 'o@acme.co' };
// A second client holding a DIFFERENT group, so "whose grants decide what is open" is actually tested.
const OTHER = { id: 'cl-2', name: 'Bharat Distributors', is_active: true, modules: ['inventory'], created_at: '2026-01-02T00:00:00Z', email: 'o@bharat.co' };

async function openClient(page: Page) {
  await seedSession(page, SEED_USER);
  await mockApi(page, {
    onRequest: async (route, url, method) => {
      const path = new URL(url).pathname;
      if (method === 'GET' && path === '/api/v1/clients') { await route.fulfill({ json: { success: true, data: [CLIENT, OTHER] } }); return true; }
      if (method === 'GET' && path === '/api/v1/onboarding/clients') { await route.fulfill({ json: { success: true, data: { clients: [] } } }); return true; }
      return false;
    },
  });
  await page.goto('/dashboard/clients');
  await expect(page.getByText(CLIENT.name, { exact: true })).toBeVisible({ timeout: 45_000 });
  await page.getByTestId(`client-admins-btn-${CLIENT.id}`).click();
  await expect(page.getByText('Edit Client')).toBeVisible();
}

test.describe('Client Management: module groups', () => {
  test('a group this client holds something in opens; the rest stay folded', async ({ page }) => {
    await openClient(page);
    // crm_leads + crm_deals are granted, so Lead Management is open on sight.
    await expect(page.getByTestId('module-group-CRM')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('module-group-CRM')).toContainText('2/18');
    await expect(page.getByText('Leads', { exact: true })).toBeVisible();

    // Nothing granted here, so it is folded — and says so without being opened.
    const dist = page.getByTestId('module-group-Distribution');
    await expect(dist).toHaveAttribute('aria-expanded', 'false');
    await expect(dist).toContainText('0/');
  });

  test('a group opens and closes on click', async ({ page }) => {
    await openClient(page);
    const dist = page.getByTestId('module-group-Distribution');
    await dist.click();
    await expect(dist).toHaveAttribute('aria-expanded', 'true');
    await dist.click();
    await expect(dist).toHaveAttribute('aria-expanded', 'false');
  });

  test('Select all ticks the group and leaves it open, and Clear does not fold it under the cursor', async ({ page }) => {
    await openClient(page);
    const crm = page.getByTestId('module-group-CRM');
    const row = crm.locator('xpath=..');

    await row.getByText('Select all').click();
    await expect(crm).toContainText('18/18');
    await expect(crm).toHaveAttribute('aria-expanded', 'true');

    // Clearing takes the count to zero. The fallback is "open if anything is on", so without an explicit
    // hold the group would snap shut mid-click — it must not.
    await row.getByText('Clear').click();
    await expect(crm).toContainText('0/18');
    await expect(crm).toHaveAttribute('aria-expanded', 'true');
  });

  test('what one client left open does not carry to the next', async ({ page }) => {
    await openClient(page);
    // Open a group this client holds nothing in.
    await page.getByTestId('module-group-Distribution').click();
    await expect(page.getByTestId('module-group-Distribution')).toHaveAttribute('aria-expanded', 'true');
    await page.getByTestId('client-modal-close').click();

    // A different client: the accordion starts from THEIR grants, not the last client's clicks.
    await page.getByTestId(`client-admins-btn-${OTHER.id}`).click();
    await expect(page.getByText('Edit Client')).toBeVisible();
    await expect(page.getByTestId('module-group-Distribution')).toHaveAttribute('aria-expanded', 'false');
    // ...and this one's own grants decide what is open.
    await expect(page.getByTestId('module-group-SupplyChain')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('module-group-CRM')).toHaveAttribute('aria-expanded', 'false');
  });
});
