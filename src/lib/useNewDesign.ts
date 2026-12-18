'use client';
import { useSyncExternalStore } from 'react';
import { getDesignSnapshot, getServerDesignSnapshot, subscribeDesign } from './designStore';

/**
 * Is the new design on? It always is — there is one design now, and no switch (see designStore.ts).
 *
 * Kept while the last classic render paths are deleted, so the call sites can come out in one pass
 * rather than in the same change that removed the switch. Nothing flips any more, so the subscriber
 * is never called and this is effectively a constant.
 */
export function useNewDesign() {
  const s = useSyncExternalStore(subscribeDesign, getDesignSnapshot, getServerDesignSnapshot);
  return { available: s.available, enabled: s.enabled };
}
