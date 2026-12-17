/**
 * Has a checked-in rep's phone stopped reporting its location?
 *
 * A rep's pin on Live Trailing is their LAST KNOWN fix. When the phone's tracking service is stopped (the
 * phone's battery saver, "app closed in background", no signal) that pin silently goes stale: the row just
 * says "30m ago". This names what is going on, so a manager reads "tracking paused", not "the app is slow".
 *
 * Phones report about every 10 minutes, so 25 minutes of silence is two missed reports. Not for someone who is
 * checked out (silence is expected) and not when the phone says its location is switched off (that has its own,
 * more specific message).
 */
export const TRACKING_PAUSED_AFTER_MIN = 25;

const LOCATION_OFF = new Set(['services_off', 'denied', 'restricted']);

export interface PausedInput {
  status?: string | null;
  location_source?: string | null;
  location_status?: string | null;
  location_captured_at?: string | null;
  last_location_updated_at?: string | null;
  /** From the latest heartbeat. Below ~20% the phone's own battery saver is the likely culprit. */
  battery_percentage?: number | null;
  /**
   * Does the phone let the app run in the background? Reported by the app on every foreground
   * (PATCH /users/location-status). `false` is the one case where we KNOW why tracking stopped;
   * `null` means no report yet (an older build, or the rep hasn't opened the app since) and must
   * never be read as "restricted".
   */
  background_unrestricted?: boolean | null;
}

/** Minutes of silence when tracking looks paused, otherwise null. */
export function trackingPausedMinutes(fe: PausedInput, now: number = Date.now()): number | null {
  if (fe.status !== 'active' && fe.status !== 'on_break') return null;
  if (fe.location_source && fe.location_source !== 'live') return null; // check-in point / zone: no live fix to be stale
  if (fe.location_status && LOCATION_OFF.has(fe.location_status)) return null;
  const seen = fe.location_captured_at ?? fe.last_location_updated_at;
  if (!seen) return null;
  const t = new Date(seen).getTime();
  if (!Number.isFinite(t)) return null;
  const mins = Math.floor((now - t) / 60_000);
  return mins >= TRACKING_PAUSED_AFTER_MIN ? mins : null;
}

/**
 * Adaptive units: minutes under an hour, hours up to a day, then days.
 * "45 min" / "1 h 8 min" / "2 d 3 h"
 */
export function fmtSilence(mins: number): string {
  if (mins < 60) return `${mins} min`;
  if (mins < 60 * 24) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  const d = Math.floor(mins / (60 * 24));
  const h = Math.floor((mins % (60 * 24)) / 60);
  return h ? `${d} d ${h} h` : `${d} d`;
}

/**
 * Why tracking looks paused.
 *
 * Takes the whole row rather than loose fields, so a new signal reaches every one of the five render
 * sites at once instead of being threaded through by hand (and silently dropped at the one that was
 * missed). Order matters: a phone we KNOW is barred from running in the background is not a guess, so
 * that reading beats the battery hint, which in turn beats the generic list of possibilities.
 */
export function trackingPausedText(mins: number, fe: PausedInput = {}): string {
  const base = `Tracking paused — no location from this phone for ${fmtSilence(mins)}.`;
  const batteryPct = fe.battery_percentage;

  // The certain case: the rep has not allowed the app to run in the background, so the phone stops it.
  if (fe.background_unrestricted === false) {
    const battery = batteryPct != null && batteryPct <= 20
      ? ` The battery was ${batteryPct}%, which makes it stop sooner.`
      : '';
    // Deliberately not naming Android's "Battery → Unrestricted" path: iOS reports this field from
    // Background App Refresh, where the setting lives elsewhere and matters less. The instruction has
    // to be true on both, so it names the outcome, not the menu.
    return `${base} This phone has NOT allowed Kinematic to run in the background, so it stops tracking once the app is off screen — that is the cause until it is changed.${battery} Ask the rep to allow Kinematic to run in the background in their phone's settings.`;
  }

  if (batteryPct != null && batteryPct <= 20) {
    return `${base} The battery was ${batteryPct}%, so the phone's battery saver has most likely stopped it; it may also be out of signal or closed in the background.`;
  }

  // Background-run is allowed (or we were never told), so the cause is genuinely open.
  if (fe.background_unrestricted === true) {
    return `${base} The phone IS allowed to run in the background, so it is more likely out of signal or switched off than stopped by the phone itself.`;
  }
  return `${base} It may be switched off, out of signal, or stopped by the phone's battery saver.`;
}

/**
 * Short badge for a phone barred from running in the background — worth showing whether or not tracking
 * has already paused, since it predicts the next hole in the trail. Null when the phone is allowed, or
 * has not reported (an older build): we never render a guess as a fact.
 */
export function backgroundRestrictedLabel(fe: PausedInput): string | null {
  return fe.background_unrestricted === false ? 'Background off' : null;
}
