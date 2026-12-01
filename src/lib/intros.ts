// One-time product introductions — the popup a user sees once, the first time they sign in after a
// module ships.
//
// Deliberately NOT part of whatsNew.ts, even though both track "has this person seen it yet". The
// sidebar's "New" dot is marked seen the moment someone lands on the section, so sharing that state
// would mean a single visit to Support silently eats the popup for everyone who had it coming — and,
// the other way round, dismissing a popup would clear a badge the person never looked at. Separate
// key, separate lifecycle.
//
// Each id carries its own date, so re-introducing something later is a one-line bump: a new id is
// unseen by every browser and the popup comes back.

const SEEN_KEY = 'kinematic_seen_intros';

/**
 * Bump this to re-announce Help & Support to everyone: a new id is unseen by every browser, so the
 * popup comes back even for people who dismissed the previous one.
 *
 * The `b` suffix marks the SECOND announcement of the same day. The first (`support-2026-12-01`)
 * went out while most people were already signed in, and dismissing it is permanent — so a re-run
 * on the same date cannot just move the date forward. Hence a suffix rather than a false tomorrow.
 */
export const SUPPORT_INTRO_ID = 'support-2026-12-01b';

/**
 * The guided tour of the new design (components/tour/NewDesignTour.tsx). Bump to run it again for
 * everyone — a new id is unseen by every browser.
 *
 * Shown to EVERY signed-in user, operators included: unlike the Support popup this is about the
 * interface itself, which is the same interface the Kinematic team uses. It is still held back while
 * someone is acting as a client or impersonating a user, so that view stays a faithful picture of
 * theirs.
 */
export const NEW_DESIGN_TOUR_ID = 'new-design-tour-2026-12-01';

/**
 * localStorage is per-browser and can throw outright (private windows, blocked site data), so every
 * read and write is guarded. A failure reads as "not seen": at worst someone sees the popup twice,
 * which is far better than the module shipping unannounced.
 */
function readSeen(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(SEEN_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function hasSeenIntro(id: string): boolean {
  return !!readSeen()[id];
}

export function markIntroSeen(id: string): void {
  if (typeof window === 'undefined') return;
  try {
    const seen = readSeen();
    seen[id] = new Date().toISOString();
    window.localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch {
    // Nothing to do: the popup simply shows again next time.
  }
}
