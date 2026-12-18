/**
 * Tiny external store for the dashboard's design state.
 *
 * THERE IS ONLY ONE DESIGN NOW. The Classic ⇄ New switch is gone and every account is on the new
 * design, so this reports `enabled: true` always — on the server, on the first client render and
 * after mount alike, which is why hydration can no longer mismatch (it used to report "classic"
 * until the saved choice could be read out of localStorage, and the page visibly flipped).
 *
 * It stays as a store, rather than a constant inlined everywhere, for one reason: the custom icon
 * swap reads it from inside icon components that live anywhere in the tree. The remaining classic
 * render paths are being deleted; when the last one goes, this goes with it.
 */
export interface DesignSnapshot { available: boolean; enabled: boolean }

const NEW: DesignSnapshot = { available: true, enabled: true };

const snapshot: DesignSnapshot = NEW;

/** Mirror the state on <html data-design> so plain CSS can adapt (`html[data-design="new"] …`). */
function applyToDom() {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-design', 'new');
}

/** Nothing changes the snapshot any more, so a subscriber is never called. */
export const subscribeDesign = (_l: () => void) => () => {};
export const getDesignSnapshot = (): DesignSnapshot => snapshot;
/** What the server (and the first client render) sees — the same thing, so they agree. */
export const getServerDesignSnapshot = (): DesignSnapshot => NEW;

/** Stamp <html data-design="new"> after mount. Kept as the one call site the shell already makes. */
export function initDesign(_userEmail?: string | null) {
  applyToDom();
}

/** Test seam. The snapshot is constant now, so there is nothing to reset; kept so old tests still link. */
export function resetDesignForTests() {
  applyToDom();
}
