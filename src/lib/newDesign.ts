/**
 * Rollout gate for the dashboard's NEW DESIGN (the Aurora theme, the redesigned Recent updates, the
 * custom icon family, and the movable / resizable tiles).
 *
 * ROLLED OUT TO EVERYONE. `NEW_DESIGN_FOR_ALL` is true, so every signed-in account has the new design
 * and the Classic ⇄ New toggle in the header — the same control the demo accounts have had while it was
 * staged. The choice is remembered per signed-in user in this browser, and New is the default for anyone
 * who has never chosen, so an existing customer sees the new design on their next load and can switch
 * back to Classic whenever they want.
 *
 * `NEW_DESIGN_EMAILS` is kept, and still means "who has it while staged", so flipping that one constant
 * back to `false` returns the rollout to the demo accounts alone without touching anything else.
 *
 * No React, no DOM and no imports, so it is unit-testable in Node (e2e/new-design.spec.ts).
 */

// ── Rollout gate ─────────────────────────────────────────────────────────────

/** True: every client has the new design and the header toggle. `false` stages it to NEW_DESIGN_EMAILS. */
export const NEW_DESIGN_FOR_ALL = true;

/**
 * Accounts that get the new design WHILE IT IS STAGED (lowercase). Unused while `NEW_DESIGN_FOR_ALL`
 * is true; kept so the rollout can be narrowed again by flipping that one constant.
 *
 * Two demo identities, on purpose: `demo@kinematic.com` is the built-in public demo login (the offline showcase
 * that signs in without the backend — see login/page.tsx and demoMocks.ts), and `demo@kinematicapp.com` is the
 * Kinematic-tenant demo address. Neither is a customer account.
 */
export const NEW_DESIGN_EMAILS: ReadonlySet<string> = new Set(['demo@kinematic.com', 'demo@kinematicapp.com']);

const norm = (email?: string | null) => (email ?? '').trim().toLowerCase();

/** May this signed-in account use (and toggle) the new design? */
export function isNewDesignAvailable(
  email?: string | null,
  forAll: boolean = NEW_DESIGN_FOR_ALL,
  allowed: ReadonlySet<string> = NEW_DESIGN_EMAILS,
): boolean {
  if (forAll) return true;
  const e = norm(email);
  return e !== '' && allowed.has(e);
}

/**
 * The new design is on when it's available AND the user hasn't switched back to classic.
 * `stored === null` (never chosen) defaults to the new design.
 */
export function isNewDesignActive(available: boolean, stored: boolean | null): boolean {
  return available && (stored ?? true);
}

// ── Per-user preference (localStorage) ───────────────────────────────────────

type KV = Pick<Storage, 'getItem' | 'setItem'>;

/** Scoped to the signed-in user so a shared browser doesn't leak one rep's choice onto another. */
export function designPrefKey(email?: string | null): string {
  return `km_new_design:${norm(email)}`;
}

function browserStorage(): KV | null {
  try { return typeof window !== 'undefined' ? window.localStorage : null; } catch { return null; }
}

/** `null` = never chosen. Never throws (private mode / blocked storage → null). */
export function readDesignPref(email?: string | null, storage: KV | null = browserStorage()): boolean | null {
  try {
    const v = storage?.getItem(designPrefKey(email));
    return v === '1' ? true : v === '0' ? false : null;
  } catch { return null; }
}

export function writeDesignPref(email: string | null | undefined, useNew: boolean, storage: KV | null = browserStorage()): void {
  try { storage?.setItem(designPrefKey(email), useNew ? '1' : '0'); } catch { /* storage unavailable — the choice just won't persist */ }
}
