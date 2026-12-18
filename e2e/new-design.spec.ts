import { test, expect } from '@playwright/test';
import { NEW_DESIGN_FOR_ALL } from '../src/lib/newDesign';
import {
  getDesignSnapshot,
  getServerDesignSnapshot,
  initDesign,
  resetDesignForTests,
  setDesignEnabled,
  subscribeDesign,
} from '../src/lib/designStore';

/**
 * Contract test for the NEW DESIGN (src/lib/newDesign.ts + designStore.ts).
 *
 * It is now PERMANENT for everyone: there is no more staged rollout, no per-user stored preference,
 * and no toggle to switch back to Classic. What matters is: every account gets it after `initDesign`
 * runs, it never depends on who is signed in, and nothing (not even a stale `setDesignEnabled` call
 * from removed UI) can turn it off.
 */

test.describe('the new design is permanent', () => {
  test('the shipped constant says so', () => {
    expect(NEW_DESIGN_FOR_ALL).toBe(true);
  });

  test('reports classic before init, and to the server — so hydration never mismatches', () => {
    resetDesignForTests();
    expect(getDesignSnapshot()).toEqual({ available: false, enabled: false });
    expect(getServerDesignSnapshot()).toEqual({ available: false, enabled: false });
  });

  test('every account is on the new design after init — customers, demo accounts, and no email at all', () => {
    for (const email of ['rep@tata.com', 's@kinematicapp.com', 'demo@kinematic.com', 'anyone@example.com', null, undefined]) {
      resetDesignForTests();
      initDesign(email);
      expect(getDesignSnapshot()).toEqual({ available: true, enabled: true });
    }
  });

  test('setDesignEnabled is a no-op — there is nothing left to switch back to', () => {
    resetDesignForTests();
    initDesign('rep@tata.com');
    expect(getDesignSnapshot()).toEqual({ available: true, enabled: true });
    setDesignEnabled(false);
    expect(getDesignSnapshot()).toEqual({ available: true, enabled: true });
  });

  test('init notifies subscribers once, and the snapshot object is stable between repeat inits', () => {
    resetDesignForTests();
    let calls = 0;
    const off = subscribeDesign(() => { calls += 1; });

    initDesign('demo@kinematicapp.com');
    expect(calls).toBe(1);
    const a = getDesignSnapshot();

    initDesign('demo@kinematicapp.com');     // same result -> no new notification, no new object
    expect(calls).toBe(1);
    expect(getDesignSnapshot()).toBe(a);
    off();
  });
});
