import type { Page, Route } from '@playwright/test';
// The real id, not a copy: bumping it to re-announce an intro must never silently stop the harness
// from suppressing the popup (which would flake every other spec).
import { NEW_DESIGN_TOUR_ID, SUPPORT_INTRO_ID } from '../src/lib/intros';

/**
 * Shared helpers for the Kinematic dashboard E2E suite.
 *
 * Two auth strategies are used across the specs:
 *
 *  1. DEMO MODE (offline) — logging in as `demo@kinematic.com` short-circuits
 *     the whole API client on the client side and serves canned fixtures from
 *     src/lib/demoMocks.ts. No backend, no interception. Used for read /
 *     navigation flows.
 *
 *  2. SEEDED SESSION + ROUTE INTERCEPTION — for write assertions we seed a
 *     NON-demo session into localStorage (so the client actually issues
 *     fetches) and intercept every `**​/api/v1/**` request with page.route().
 */

export const DEMO_EMAIL = 'demo@kinematic.com';
export const DEMO_PASSWORD = 'demo1234';

/** Every one-time product popup, marked seen. Both helpers below write the same set. */
export const SEEN_INTRO_IDS = [SUPPORT_INTRO_ID, NEW_DESIGN_TOUR_ID] as const;

/**
 * Mark the one-time popups seen before the first navigation. Used by `demoLogin`, which goes through
 * the real login screen and so has no session to seed.
 */
export async function markIntrosSeen(page: Page): Promise<void> {
  await page.addInitScript((ids) => {
    try {
      const seen: Record<string, string> = {};
      for (const id of ids as string[]) seen[id] = '2026-01-01T00:00:00.000Z';
      window.localStorage.setItem('kinematic_seen_intros', JSON.stringify(seen));
    } catch { /* blocked storage: the popup shows and the spec says so */ }
  }, [...SEEN_INTRO_IDS]);
}

/**
 * A non-demo super-admin user matching the /auth/me payload shape. Seeded into
 * localStorage so the dashboard guard (getStoredUser() + isSessionValid())
 * passes without a real backend. `client_id: null` + super_admin means the
 * lead form treats us as a platform admin: not Tata, not Kinematic-tenant, so
 * geolocation capture runs and the B2B/B2C toggle behaves normally.
 */
export const SEED_USER = {
  id: 'e2e-user-1',
  org_id: 'e2e-org-1',
  client_id: null,
  name: 'E2E Admin',
  email: 'e2e@example.com',
  role: 'super_admin',
  permissions: [] as string[],
  enabled_modules: ['crm', 'analytics', 'distribution', 'people', 'reports'],
  enabled_packages: ['crm', 'field_force', 'distribution', 'business', 'system', 'people'],
  is_active: true,
};

/** UI login as the offline demo account; lands on /dashboard. */
export async function demoLogin(page: Page, opts: { seenIntros?: boolean } = {}): Promise<void> {
  // The one-time popups are marked seen BEFORE the first navigation, for the same reason seedSession
  // does it: the guided tour of the new design opens a full-screen overlay a beat after any dashboard
  // page settles, and would swallow the clicks of every spec that signs in this way. Only the spec
  // about the tour itself passes `seenIntros: false`.
  if (opts.seenIntros !== false) await markIntrosSeen(page);
  await page.goto('/login');
  await page.getByPlaceholder('you@company.com').fill(DEMO_EMAIL);
  await page.getByPlaceholder('Enter your password').fill(DEMO_PASSWORD);
  const signIn = page.getByRole('button', { name: /Sign In/ });
  await signIn.click();
  await page.waitForURL('**/dashboard', { timeout: 30_000 });
}

/**
 * Seed a NON-demo session into localStorage before the first navigation, so the dashboard shell
 * renders without a UI login. Pair with mockApi() so the layout's own /auth/me + ui-flags calls
 * resolve. The new design is permanent for every account now (src/lib/newDesign.ts) — there is no
 * more per-user Classic/New choice to pin — so this only seeds the user, the token and, by default,
 * the one-time intro popups.
 *
 * `seenIntros` (default true) marks EVERY one-time product popup as already seen (SEEN_INTRO_IDS).
 * Without it, two overlays with a full-page scrim open about a second after ANY dashboard page
 * settles — the Help & Support introduction (customer-shaped users) and the guided tour of the new
 * design (everyone) — which would intermittently swallow the clicks of every other spec, as a
 * timing-dependent failure that looks like a flake. Only the spec that tests one of them passes
 * `false`.
 */
export async function seedSession(
  page: Page,
  user: Record<string, unknown> = SEED_USER,
  opts: { seenIntros?: boolean } = {},
): Promise<void> {
  const seenIntros = opts.seenIntros !== false;
  await page.addInitScript(
    ([u, seen, introIds]) => {
      const w = window as unknown as { localStorage: Storage };
      w.localStorage.setItem('kinematic_token', 'e2e-token');
      w.localStorage.setItem('kinematic_user', JSON.stringify(u));
      w.localStorage.setItem('kinematic_expiry', String(Math.floor(Date.now() / 1000) + 86_400));
      if (seen) {
        const seenMap: Record<string, string> = {};
        for (const id of introIds as string[]) seenMap[id] = '2026-01-01T00:00:00.000Z';
        w.localStorage.setItem('kinematic_seen_intros', JSON.stringify(seenMap));
      }
    },
    [user, seenIntros, [...SEEN_INTRO_IDS]] as [Record<string, unknown>, boolean, string[]],
  );
}

type MockOverrides = {
  /** Called for every intercepted request; return true if it was handled. */
  onRequest?: (route: Route, url: string, method: string) => Promise<boolean> | boolean;
  /** Response for GET /api/v1/crm/settings (drives field overrides + b2c/b2b). */
  settings?: unknown;
  /** Response for GET /api/v1/auth/me. */
  me?: unknown;
};

/**
 * Intercept every backend call. Custom handlers get first crack via
 * `onRequest`; otherwise we return sensible defaults so no request ever
 * reaches the (absent) real backend and hangs the page:
 *   - GET  -> { success: true, data: [] }
 *   - else -> { success: true, data: {} }
 * External assets (Google Maps, fonts) are left untouched, except Maps JS
 * which we abort so the address autocomplete never blocks on it.
 */
export async function mockApi(page: Page, overrides: MockOverrides = {}): Promise<void> {
  // Google Maps script would otherwise try to reach the network; abort it so
  // GoogleAddressAutocomplete falls back to a plain input immediately.
  await page.route(/https:\/\/maps\.googleapis\.com\/.*/, (route) => route.abort());

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = request.url();
    const method = request.method();

    if (overrides.onRequest) {
      const handled = await overrides.onRequest(route, url, method);
      if (handled) return;
    }

    const path = url.split('?')[0];

    if (method === 'GET' && path.endsWith('/crm/settings')) {
      return route.fulfill({
        json: overrides.settings ?? { success: true, data: { business_type: 'both', config: {} } },
      });
    }
    if (method === 'GET' && path.endsWith('/auth/me')) {
      return route.fulfill({ json: overrides.me ?? { success: true, data: SEED_USER } });
    }

    if (method === 'GET') {
      return route.fulfill({ json: { success: true, data: [] } });
    }
    return route.fulfill({ json: { success: true, data: {} } });
  });
}

/**
 * Drive the GLOBAL CRM date-range picker (the one `CrmLayout` renders on every
 * page under /dashboard/crm) to an explicit custom window.
 *
 * Reports used to carry their own From / To pair, which specs filled with
 * `getByLabel('From')`. They now read the global window instead — one control
 * for the whole CRM area, the same one Leads and Deals use — so specs drive it
 * through here. The picker's custom inputs sit in a popover behind the
 * "Custom…" preset and are plain `type="date"` inputs with a heading rather
 * than a bound <label>, hence the positional locators.
 *
 * `from` / `to` are YYYY-MM-DD. The store keeps local midnight → local
 * end-of-day as full ISO instants; `useReportRange()` converts back to the
 * same YYYY-MM-DD, so that is what the report's request carries.
 */
export async function setCrmDateRange(page: Page, from: string, to: string): Promise<void> {
  // The trigger shows the active preset's label (default "Last 30 days") or
  // the custom window itself once one is applied, so match the calendar
  // button by its role and the only thing that is always true of it.
  const trigger = page.getByRole('button', { name: /Last \d+ days|Today|Month to date|Quarter to date|Year to date|All time|\d{4}-\d{2}-\d{2} → \d{4}-\d{2}-\d{2}/ }).first();
  await trigger.click();
  await page.getByRole('button', { name: 'Custom…', exact: true }).click();
  const popover = page.locator('input[type="date"]');
  await popover.nth(0).fill(from);
  await popover.nth(1).fill(to);
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
}

/** Assert the global date-range picker is NOT on screen (a report that owns a
 *  month / day / forward-looking control, or whose figures are a snapshot of
 *  "now" — see src/lib/crmDateScope.ts). */
export async function expectNoCrmDatePicker(page: Page): Promise<void> {
  const { expect } = await import('@playwright/test');
  await expect(page.getByRole('button', { name: /Last \d+ days|Month to date|Quarter to date|Year to date|All time/ })).toHaveCount(0);
}
