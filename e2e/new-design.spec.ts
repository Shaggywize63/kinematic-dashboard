import { test, expect } from '@playwright/test';
import {
  getDesignSnapshot,
  getServerDesignSnapshot,
  initDesign,
  resetDesignForTests,
  subscribeDesign,
} from '../src/lib/designStore';

/**
 * Contract test for the dashboard's design state (src/lib/designStore.ts).
 *
 * THERE IS ONE DESIGN. The Classic ⇄ New switch is gone, the per-user preference is gone, and the staged
 * rollout gate (the old src/lib/newDesign.ts) is gone with them — so what this pins is the invariant that
 * replaced all three: the design is on, for everyone, everywhere, and nothing can turn it off.
 *
 * The server/client agreement is the part worth keeping a test on. The store used to report "classic"
 * until the saved choice could be read out of localStorage, which is why the page visibly flipped a beat
 * after load; now both renders say the same thing and there is nothing to flip.
 */

test.describe('one design', () => {
  test('is on, before and after init', () => {
    resetDesignForTests();
    expect(getDesignSnapshot()).toEqual({ available: true, enabled: true });
    initDesign('anyone@example.com');
    expect(getDesignSnapshot()).toEqual({ available: true, enabled: true });
  });

  test('the server and the first client render agree, so hydration cannot mismatch', () => {
    resetDesignForTests();
    expect(getServerDesignSnapshot()).toEqual(getDesignSnapshot());
  });

  test('is the same for every account — demo, customer, or no email at all', () => {
    for (const email of ['demo@kinematic.com', 'rep@acme.co.in', '', null]) {
      resetDesignForTests();
      initDesign(email);
      expect(getDesignSnapshot().enabled).toBe(true);
    }
  });

  test('the snapshot is one stable object, so React never re-renders on it', () => {
    resetDesignForTests();
    const first = getDesignSnapshot();
    initDesign('someone@example.com');
    expect(getDesignSnapshot()).toBe(first);
  });

  test('a subscriber is never called, because nothing changes any more', () => {
    resetDesignForTests();
    let calls = 0;
    const off = subscribeDesign(() => { calls += 1; });
    initDesign('someone@example.com');
    initDesign('someone-else@example.com');
    expect(calls).toBe(0);
    off();
  });
});
