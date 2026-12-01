import type { Page, Route } from '@playwright/test';
// The real id, not a copy: bumping it to re-announce an intro must never silently stop the harness
// from suppressing the popup (which would flake every other spec).
import { SUPPORT_INTRO_ID } from '../src/lib/intros';
// Likewise the real key function: the Classic/New choice is a per-user preference, so the harness pins one
// rather than inheriting whatever the rollout currently defaults to (see seedSession's `design` option).
import { designPrefKey } from '../src/lib/newDesign';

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
export async function demoLogin(page: Page): Promise<void> {
  await page.goto('/login');
  await page.getByPlaceholder('you@company.com').fill(DEMO_EMAIL);
  await page.getByPlaceholder('Enter your password').fill(DEMO_PASSWORD);
  const signIn = page.getByRole('button', { name: /Sign In/ });
  await signIn.click();
  await page.waitForURL('**/dashboard', { timeout: 30_000 });
}

/**
 * Seed a NON-demo session into localStorage before the first navigation, so
 * the dashboard shell renders without a UI login. Pair with mockApi() so the
 * layout's own /auth/me + ui-flags calls resolve.
 */
/**
 * `seenIntros` (default true) marks the one-time product popups as already seen.
 *
 * Without it, the Help & Support introduction opens a modal with a full-page scrim about a second
 * after ANY dashboard page settles for a customer-shaped user — which would intermittently swallow
 * the clicks of every other spec, as a timing-dependent failure that looks like a flake. Only the
 * spec that tests the popup itself passes `false`.
 */
/**
 * Seeds a signed-in session.
 *
 * `design` PINS THE CLASSIC/NEW CHOICE, and defaults to 'classic'. The new design is rolled out to every
 * account (src/lib/newDesign.ts) and is the default for anyone who has never chosen, so without pinning it
 * every spec here would silently start testing the new design the day that rollout flag moved. These specs
 * were written against Classic; the ones that are about the new design ask for it explicitly, and the
 * demo-login spec goes through the real login screen instead of this helper.
 *
 * It pins only the STARTING choice: if the spec then clicks the header toggle, that click survives a reload,
 * because this seeds the key only when nothing is stored for that user yet.
 *
 * `design: 'unset'` stores nothing, so the account lands on whatever the rollout itself defaults to. Use it
 * only in a spec that is ABOUT that default — any other spec would then move with the rollout.
 */
export async function seedSession(
  page: Page,
  user: Record<string, unknown> = SEED_USER,
  opts: { seenIntros?: boolean; design?: 'classic' | 'new' | 'unset' } = {},
): Promise<void> {
  const seenIntros = opts.seenIntros !== false;
  const designKey = designPrefKey(String((user as { email?: unknown }).email ?? ''));
  const designValue = opts.design === 'unset' ? '' : opts.design === 'new' ? '1' : '0';
  await page.addInitScript(
    ([u, seen, introId, dKey, dValue]) => {
      const w = window as unknown as { localStorage: Storage };
      w.localStorage.setItem('kinematic_token', 'e2e-token');
      w.localStorage.setItem('kinematic_user', JSON.stringify(u));
      w.localStorage.setItem('kinematic_expiry', String(Math.floor(Date.now() / 1000) + 86_400));
      if (seen) w.localStorage.setItem('kinematic_seen_intros', JSON.stringify({ [introId as string]: '2026-01-01T00:00:00.000Z' }));
      // Only when nothing is stored yet. This script runs on EVERY navigation, so writing unconditionally would
      // undo a toggle click on the next reload — which is exactly what a spec about the choice sticking checks.
      // An empty value means 'unset': leave the key alone so the rollout's own default applies.
      if (dValue && w.localStorage.getItem(dKey as string) === null) w.localStorage.setItem(dKey as string, dValue as string);
    },
    [user, seenIntros, SUPPORT_INTRO_ID, designKey, designValue] as [Record<string, unknown>, boolean, string, string, string],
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
