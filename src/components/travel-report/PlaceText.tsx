'use client';
/**
 * A place name for a point on the Daily Travel Report, from the same reverse-geocode helper the Live Trailing page
 * uses (src/lib/placeName.ts: cached per ~11 m cell, in-flight lookups shared, a few at a time).
 *
 * It NEVER blocks the row: the coordinates are on screen immediately and are swapped for the name when (if) the
 * lookup answers. A lookup starts only once the row has scrolled into view — or when `eager` is set, which the
 * print / CSV buttons do so every row is named in the output.
 */
import { formatLatLngShort, getPlaceName, peekPlaceName, usePlaceName, useSeen } from '../../lib/placeName';
import { T } from '../ui';
import type { LatLng } from '../../lib/travelReport';

export default function PlaceText({ at, eager, label }: { at: LatLng | null; eager: boolean; label?: string }) {
  const [ref, seen] = useSeen<HTMLSpanElement>();
  const { place } = usePlaceName(at?.lat, at?.lng, seen || eager);
  // Keep the ref'd element even with no point, so the row is still observed if a refresh later gives it one.
  if (!at) return <span ref={ref} style={{ color: T.mute }}>—</span>;
  // When `eager` flips on, read the cache in the same render instead of waiting for the hook's effect to land.
  const name = place ?? (eager ? peekPlaceName(at.lat, at.lng) : null);
  return (
    <span ref={ref} data-testid="place" style={{ display: 'inline-flex', flexDirection: 'column', gap: 1, minWidth: 0 }} title={name?.full}>
      <span style={{ color: T.text, overflowWrap: 'anywhere' }}>
        {label && <span style={{ color: T.mute }}>{label} </span>}
        {name ? name.full : formatLatLngShort(at.lat, at.lng)}
      </span>
      {name && <span style={{ fontFamily: T.mono, fontSize: 11, color: T.mute }}>{formatLatLngShort(at.lat, at.lng)}</span>}
    </span>
  );
}

/**
 * Looks up every given point (shared cache, so repeats are free) and resolves when they are all answered or when
 * the budget runs out — a slow or unavailable geocoder delays an export by seconds, never forever.
 *
 * The budget SCALES WITH THE WORK. It used to be a flat 6 s, while placeName.ts runs at most two geocodes at a
 * time, so a day with more than ~30 unnamed points could not finish: the race expired and the export was written
 * with the tail of the timeline still showing bare coordinates. That read as "the report doesn't show location
 * names" even though the names were on their way. Points the server already named cost nothing (they are cache
 * hits), so this budget only ever applies to the remainder.
 */
const PLACE_BUDGET_MS_PER_POINT = 400;
const PLACE_BUDGET_MIN_MS = 6000;
const PLACE_BUDGET_MAX_MS = 45_000;

export async function resolvePlaces(points: LatLng[], timeoutMs?: number): Promise<void> {
  if (points.length === 0) return;
  const budget = timeoutMs ?? Math.min(
    PLACE_BUDGET_MAX_MS,
    Math.max(PLACE_BUDGET_MIN_MS, points.length * PLACE_BUDGET_MS_PER_POINT),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => { timer = setTimeout(resolve, budget); });
  try {
    await Promise.race([Promise.all(points.map((p) => getPlaceName(p.lat, p.lng))).then(() => undefined), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * The name known for a point right now ("" if none yet) — what the CSV and the print view carry.
 *
 * The FULL address, not the compact label: a row read away from the map has nothing else to locate
 * it by, and "KPS layout, Arasikere" leaves out the state and postcode that make it findable.
 */
export function knownPlaceName(p: LatLng): string {
  return peekPlaceName(p.lat, p.lng)?.full ?? '';
}
