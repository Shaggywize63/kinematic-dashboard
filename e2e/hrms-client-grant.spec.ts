import { test, expect } from '@playwright/test';
import { demoLogin, mockApi, seedSession, SEED_USER } from './utils';

/**
 * HRMS, now that it can be granted to a client per area in Client Management.
 *
 * WHERE HRMS APPEARS. The sidebar's default layout is `workspace`, which shows ONE section at a time with a
 * switcher for the rest (Sidebar.tsx — `showAllSections = navLayout !== 'workspace'`). So HRMS is not on
 * /dashboard: it is the open workspace on an HRMS route, or chosen from the switcher. Checking /dashboard for
 * HRMS links proves nothing — not even for the master admin, who has always been allowed.
 */
const CLIENT = (modules: string[]) => ({
  ...SEED_USER,
  id: 'client-admin-1', email: 'admin@acme.co', name: 'Acme Admin',
  role: 'client', client_id: 'cl-1', org_id: 'org-acme',
  enabled_modules: modules, enabled_packages: ['crm', 'hrms'],
});

async function openAt(page: any, user: Record<string, unknown>, path: string) {
  await seedSession(page, user);
  // The layout writes /auth/me back over the stored user, so it MUST return the one we seeded — mockApi's
  // default is the super-admin SEED_USER, which would silently replace this client and void the test.
  await mockApi(page, { me: { success: true, data: user } });
  await page.goto(path);
  await page.waitForLoadState('domcontentloaded');
}

test.describe('HRMS visibility for a client', () => {
  test('a granted client gets the HRMS workspace, holding exactly the areas they were given', async ({ page }) => {
    await openAt(page, CLIENT(['crm_leads', 'hrms_recruitment', 'hrms_time']), '/dashboard/hrms/recruitment');
    const aside = page.locator('aside').first();
    await expect(aside).toContainText('HRMS · Talent', { timeout: 45_000 });
    await expect(aside).toContainText('Recruitment');

    // Areas they do NOT hold stay out of that workspace — payroll and the employee record above all.
    await expect(aside).not.toContainText('Payroll');
    await expect(aside).not.toContainText('Wage access');
  });

  test('an ungranted client gets no HRMS, even deep-linked onto an HRMS route', async ({ page }) => {
    await openAt(page, CLIENT(['crm_leads']), '/dashboard/hrms/recruitment');
    const aside = page.locator('aside').first();
    await expect(aside).toContainText('Lead Management', { timeout: 45_000 });
    await expect(aside).not.toContainText('HRMS');
    await expect(aside).not.toContainText('Recruitment');
  });

  test('an EMPTY entitlement list grants no HRMS — the allow-everything fallback must not reach it', async ({ page }) => {
    // An empty list elsewhere means "un-provisioned legacy client, allow". Never for personal data.
    await openAt(page, CLIENT([]), '/dashboard/hrms/recruitment');
    const aside = page.locator('aside').first();
    await expect(aside).toBeVisible({ timeout: 45_000 });
    await expect(aside).not.toContainText('HRMS');
  });
});

/**
 * The demo account. It is granted every HRMS area so the whole section can be shown, and it runs on the
 * module's own browser-local sample data — the demo mock layer answers no HRMS endpoint, so Live would load
 * nothing and save nothing. That is why Live is refused here rather than merely discouraged.
 */
test.describe('HRMS in the demo account', () => {
  test('shows the whole HRMS section, populated, with Live refused', async ({ page }) => {
    await demoLogin(page);
    await page.goto('/dashboard/hrms/employees');
    await page.waitForLoadState('domcontentloaded');

    // The HRMS workspace is the one open, and it holds its own items. (The switcher shows ONE group at a
    // time, so the other HRMS groups — Talent, Workplace, Control — are reachable from it, not listed here.)
    const aside = page.locator('aside').first();
    await expect(aside).toContainText('HRMS', { timeout: 45_000 });
    await expect(aside).toContainText('Employees');
    await expect(aside).toContainText('Payroll');
    await expect(aside).toContainText('Time & Leave');

    // The rest of HRMS is granted too: every group appears in the workspace switcher.
    await aside.getByRole('button', { name: /HRMS \(Preview\)/ }).first().click();
    for (const group of ['HRMS · Field force', 'HRMS · Talent', 'HRMS · Workplace', 'HRMS · Control & compliance']) {
      await expect(aside).toContainText(group);
    }
    await page.keyboard.press('Escape');

    // Populated from the sample seed, with no network call behind it.
    await expect(page.getByText('Ritu Malhotra').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Arvind Nair').first()).toBeVisible();

    // Sample is the source, and Live cannot be chosen.
    await expect(page.getByTestId('hrms-preview-banner')).toHaveAttribute('data-source', 'sample');
    await expect(page.getByTestId('hrms-source-sample')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('hrms-source-live')).toBeDisabled();
  });
});
