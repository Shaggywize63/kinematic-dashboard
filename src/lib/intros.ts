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

/** Bump the date to re-announce Help & Support to everyone. */
export const SUPPORT_INTRO_ID = 'support-2026-12-01';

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
