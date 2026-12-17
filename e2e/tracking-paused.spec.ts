import { test, expect } from '@playwright/test';
import { seedSession, mockApi } from './utils';
import { FAKE_MAPS } from './fakeMaps';
import { trackingPausedMinutes, trackingPausedText, fmtSilence, backgroundRestrictedLabel, TRACKING_PAUSED_AFTER_MIN } from '../src/lib/trackingPaused';

/**
 * A rep's phone can stop reporting (battery saver, app closed by the phone, no signal) and their pin then just
 * says "30m ago". Live Trailing now says what is happening: "Tracking paused". Only for someone who is on shift,
 * whose last fix was a real GPS ping, and who has been silent for two missed reports.
 */
const NOW = Date.parse('2026-10-09T06:30:00Z');
const minsAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();

test.describe('trackingPausedMinutes', () => {
  test('on shift and silent for 25+ minutes is paused', () => {
    expect(trackingPausedMinutes({ status: 'active', location_source: 'live', location_captured_at: minsAgo(30) }, NOW)).toBe(30);
    expect(trackingPausedMinutes({ status: 'on_break', last_location_updated_at: minsAgo(68) }, NOW)).toBe(68);
    expect(trackingPausedMinutes({ status: 'active', location_captured_at: minsAgo(TRACKING_PAUSED_AFTER_MIN) }, NOW)).toBe(TRACKING_PAUSED_AFTER_MIN);
  });

  test('a phone that reported recently is not paused (one missed 10-minute report is normal)', () => {
    expect(trackingPausedMinutes({ status: 'active', location_captured_at: minsAgo(3) }, NOW)).toBeNull();
    expect(trackingPausedMinutes({ status: 'active', location_captured_at: minsAgo(TRACKING_PAUSED_AFTER_MIN - 1) }, NOW)).toBeNull();
  });

  test('silence is expected when the rep is off shift', () => {
    expect(trackingPausedMinutes({ status: 'checked_out', location_captured_at: minsAgo(300) }, NOW)).toBeNull();
    expect(trackingPausedMinutes({ status: 'absent', location_captured_at: minsAgo(300) }, NOW)).toBeNull();
  });

  test('a check-in point or zone pin has no live fix to be stale', () => {
    expect(trackingPausedMinutes({ status: 'active', location_source: 'checkin', location_captured_at: minsAgo(300) }, NOW)).toBeNull();
    expect(trackingPausedMinutes({ status: 'active', location_source: 'zone' }, NOW)).toBeNull();
  });

  test('a phone that says its location is switched off keeps its own, more specific message', () => {
    for (const s of ['services_off', 'denied', 'restricted']) {
      expect(trackingPausedMinutes({ status: 'active', location_status: s, location_captured_at: minsAgo(90) }, NOW)).toBeNull();
    }
    expect(trackingPausedMinutes({ status: 'active', location_status: 'on', location_captured_at: minsAgo(90) }, NOW)).toBe(90);
  });

  test('no timestamp or a bad one is never "paused"', () => {
    expect(trackingPausedMinutes({ status: 'active' }, NOW)).toBeNull();
    expect(trackingPausedMinutes({ status: 'active', location_captured_at: 'nonsense' }, NOW)).toBeNull();
  });

  test('wording', () => {
    expect(fmtSilence(30)).toBe('30 min');
    expect(fmtSilence(68)).toBe('1 h 8 min');
    expect(fmtSilence(120)).toBe('2 h');
    expect(trackingPausedText(45)).toMatch(/^Tracking paused — no location from this phone for 45 min/);
  });
});

/**
 * The phone reports whether it is allowed to run in the background. `false` is the ONE case where the
 * cause of a hole in the trail is known rather than guessed, so it must read as a cause, not a maybe —
 * and `null` (an older build, or the rep hasn't opened the app since) must never be shown as restricted.
 */
test.describe('background-run telemetry', () => {
  test('a restricted phone is named as the cause, not listed as a possibility', () => {
    const t = trackingPausedText(40, { background_unrestricted: false });
    expect(t).toContain('has NOT allowed Kinematic to run in the background');
    expect(t).toContain('that is the cause until it is changed');
    expect(t).not.toContain('It may be switched off');          // no hedging once we know
  });

  test('being restricted outranks the low-battery hint, and still mentions the battery', () => {
    const t = trackingPausedText(40, { background_unrestricted: false, battery_percentage: 8 });
    expect(t).toContain('has NOT allowed Kinematic to run in the background');
    expect(t).toContain('The battery was 8%');
  });

  test('a phone that IS allowed points away from the OS as the cause', () => {
    const t = trackingPausedText(40, { background_unrestricted: true });
    expect(t).toContain('IS allowed to run in the background');
    expect(t).not.toContain('has NOT allowed');
  });

  test('no report keeps the old honest list of possibilities', () => {
    for (const fe of [{}, { background_unrestricted: null }]) {
      const t = trackingPausedText(40, fe);
      expect(t).toContain('It may be switched off, out of signal, or stopped by the phone');
      expect(t).not.toContain('allowed Kinematic to run in the background');
    }
  });

  test('a low battery still speaks for itself when nothing was reported', () => {
    expect(trackingPausedText(40, { battery_percentage: 12 })).toContain("battery saver has most likely stopped it");
  });

  test('the badge appears only for a phone we KNOW is restricted', () => {
    expect(backgroundRestrictedLabel({ background_unrestricted: false })).toBe('Background off');
    expect(backgroundRestrictedLabel({ background_unrestricted: true })).toBeNull();
    expect(backgroundRestrictedLabel({ background_unrestricted: null })).toBeNull();
    expect(backgroundRestrictedLabel({})).toBeNull();            // an older build is not an accusation
  });
});

test.describe('Live Trailing (stand-in Maps SDK)', () => {
  test('a silent rep is flagged in the list and the popup; a reporting rep is not', async ({ page }) => {
    const now = Date.now();
    const iso = (m: number) => new Date(now - m * 60_000).toISOString();
    await page.addInitScript(FAKE_MAPS);
    await seedSession(page);
    await mockApi(page, {
      onRequest: async (route, url, method) => {
        if (method === 'GET' && url.split('?')[0].endsWith('/analytics/live-locations')) {
          await route.fulfill({ json: { success: true, data: { locations: [
            { id: 'r1', name: 'Quiet Rep', role: 'field_executive', status: 'active', lat: 12.7588, lng: 75.9744, location_source: 'live', location_captured_at: iso(42), last_location_updated_at: iso(42), battery_percentage: 15 },
            { id: 'r2', name: 'Fresh Rep', role: 'field_executive', status: 'active', lat: 12.93, lng: 77.62, location_source: 'live', location_captured_at: iso(2), last_location_updated_at: iso(2), battery_percentage: 80 },
          ] } } });
          return true;
        }
        return false;
      },
    });
    await page.goto('/dashboard/live-tracking');
    const quiet = page.locator('.lt-row', { hasText: 'Quiet Rep' });
    const fresh = page.locator('.lt-row', { hasText: 'Fresh Rep' });
    await expect(quiet).toContainText('tracking paused');
    await expect(fresh).not.toContainText('tracking paused');

    // A field executive is shown in the bottom detail card (the duplicate
    // marker InfoWindow was removed), so the "Tracking paused" banner lives there.
    await quiet.click();
    const card = page.locator('.lt-detail');
    await expect(card).toContainText('Quiet Rep');
    await expect(card).toContainText('Tracking paused');
    await expect(card).toContainText(/no location from this phone for 4\d min/);

    await fresh.click();
    await expect(card).toContainText('Fresh Rep');
    await expect(card).not.toContainText('Tracking paused');
  });

  test('a restricted phone is flagged on the detail card, and a phone that never reported is not', async ({ page }) => {
    const now = Date.now();
    const iso = (m: number) => new Date(now - m * 60_000).toISOString();
    await page.addInitScript(FAKE_MAPS);
    await seedSession(page);
    await mockApi(page, {
      onRequest: async (route, url, method) => {
        if (method === 'GET' && url.split('?')[0].endsWith('/analytics/live-locations')) {
          await route.fulfill({ json: { success: true, data: { locations: [
            // Reporting normally, but the phone will not let the app run in the background: the badge
            // is a PREDICTION of the next hole, so it shows even though tracking has not paused yet.
            { id: 'r1', name: 'Restricted Rep', role: 'field_executive', status: 'active', lat: 12.7588, lng: 75.9744,
              location_source: 'live', location_captured_at: iso(2), last_location_updated_at: iso(2),
              battery_percentage: 70, background_unrestricted: false, background_unrestricted_updated_at: iso(600) },
            // Old build: never reported the setting. Must not be accused of anything.
            { id: 'r2', name: 'Unknown Rep', role: 'field_executive', status: 'active', lat: 12.93, lng: 77.62,
              location_source: 'live', location_captured_at: iso(2), last_location_updated_at: iso(2), battery_percentage: 80 },
          ] } } });
          return true;
        }
        return false;
      },
    });
    await page.goto('/dashboard/live-tracking');
    const card = page.locator('.lt-detail');

    await page.locator('.lt-row', { hasText: 'Restricted Rep' }).click();
    await expect(card).toContainText('Restricted Rep');
    await expect(card).toContainText('Not allowed to run in the background');

    await page.locator('.lt-row', { hasText: 'Unknown Rep' }).click();
    await expect(card).toContainText('Unknown Rep');
    await expect(card).not.toContainText('Not allowed to run in the background');
  });
});
