import { NEW_DESIGN_FOR_ALL } from './newDesign';

/**
 * Tiny external store for "is the new design on?". Module-level (not React context) on purpose: the custom
 * icon swap reads it from inside icon components that live anywhere in the tree, and the dashboard's many
 * render sites that branch on it must re-render without remounting the page. React reads it through
 * `useNewDesign` (useSyncExternalStore).
 *
 * The new design is now permanent for everyone — there is no more Classic fallback, no per-user stored
 * preference, and no toggle to flip it back (see newDesign.ts). This store still reports "classic"
 * (available:false, enabled:false) until `initDesign` runs (after mount), purely so the server render and
 * the first client render are identical and hydration never mismatches; `initDesign` then turns it on for
 * good.
 */
export interface DesignSnapshot { available: boolean; enabled: boolean }

const PRE_INIT: DesignSnapshot = { available: false, enabled: false };
const NEW: DesignSnapshot = { available: NEW_DESIGN_FOR_ALL, enabled: NEW_DESIGN_FOR_ALL };

let snapshot: DesignSnapshot = PRE_INIT;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());

/** Mirror the state on <html data-design> so plain CSS can adapt (`html[data-design="new"] …`). */
function applyToDom() {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-design', snapshot.enabled ? 'new' : 'classic');
}

function set(next: DesignSnapshot) {
  if (next.available === snapshot.available && next.enabled === snapshot.enabled) return;
  snapshot = next;
  applyToDom();
  emit();
}

export const subscribeDesign = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const getDesignSnapshot = (): DesignSnapshot => snapshot;
/** What the server (and the first client render) sees. */
export const getServerDesignSnapshot = (): DesignSnapshot => PRE_INIT;

/**
 * Turn the new design on after mount. Takes (and ignores) the signed-in user's email so every
 * existing call site — there's no longer a per-user preference to resolve — keeps compiling as-is.
 */
export function initDesign(_userEmail?: string | null): void {
  set(NEW);
}

/**
 * No-op. Kept only so old callers (the removed header toggle, the tour's "turn on the new design"
 * button) still compile — there is nothing left to switch back to.
 */
export function setDesignEnabled(_useNew: boolean): void {}

/** Test seam: back to the pre-init state. */
export function resetDesignForTests() {
  snapshot = PRE_INIT;
  listeners.clear();
}
