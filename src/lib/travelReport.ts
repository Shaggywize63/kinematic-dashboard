/**
 * Daily Travel Report — the pure parts: reading the API answers defensively, building the time-ordered timeline
 * (check-in, travel legs, visits, halts, check-out), the map's route path, and the CSV rows.
 *
 * No React and no network in here, so the ordering and CSV rules can be unit-tested directly.
 */
import type {
  AttendanceTravelLeg, AttendanceTravelMethod, DailyReport, DailyReportHalt, DailyReportRemark,
  DailyReportOdometer, DailyReportRemarkAnswer, DailyReportRoutePoint, DailyReportTeam, DailyReportTeamRow,
  DailyReportVisit,
} from './api';
import { csvStamp, fmtClock, stampMs } from './visitTime';
import { tidyAddress } from './placeName';

export interface LatLng { lat: number; lng: number }

// ── Small formatters ─────────────────────────────────────────────────────────

/** "23.4 km" — at most two decimals, no trailing zeros. */
export const fmtKm = (km: number | null | undefined): string => `${Number((Number(km) || 0).toFixed(2))} km`;

/** "7h 30m" from decimal hours; "—" when unknown. */
export function fmtHours(h: number | null | undefined): string {
  if (h == null || !Number.isFinite(Number(h))) return '—';
  const total = Math.round(Number(h) * 60);
  return `${Math.floor(total / 60)}h ${total % 60}m`;
}

/** Today's calendar date in IST (the attendance day), YYYY-MM-DD. */
export const istToday = (): string => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

export const isYmd = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

/** "10 Oct 2026" from YYYY-MM-DD. */
export function fmtDay(ymd: string): string {
  if (!isYmd(ymd)) return ymd || '—';
  return new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** "Own Bike" from the server label, else a readable form of the id ("own_bike" -> "Own bike"), else "—". */
export function modeText(mode?: string | null, label?: string | null): string {
  const l = (label || '').trim();
  if (l) return l;
  const m = (mode || '').trim();
  if (!m) return '—';
  const words = m.replace(/[_-]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : '—';
}

/** A name that starts with = + - @ would run as a formula when the CSV is opened in a spreadsheet. */
export const csvSafe = (v: string): string => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

/** A file-name-safe slug of a person's name. */
export const slug = (s: string): string => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'employee';

// ── Reading the API answers ──────────────────────────────────────────────────

const num = (v: unknown, fallback = 0): number => (v == null || v === '' || !Number.isFinite(Number(v)) ? fallback : Number(v));
const numOrNull = (v: unknown): number | null => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

/** A usable map point: both numbers, in range. Numeric strings (Postgres numerics) are accepted. */
export function point(lat: unknown, lng: unknown): LatLng | null {
  const a = numOrNull(lat);
  const b = numOrNull(lng);
  if (a == null || b == null || Math.abs(a) > 90 || Math.abs(b) > 180) return null;
  return { lat: a, lng: b };
}

const unwrap = (res: unknown): Record<string, any> | null => {
  const r = res as { data?: unknown } | null;
  const d = r && typeof r === 'object' && r.data && typeof r.data === 'object' && !Array.isArray(r.data) ? r.data : r;
  return d && typeof d === 'object' && !Array.isArray(d) ? (d as Record<string, any>) : null;
};

/**
 * Reads `{success, data}` or the bare payload into a DailyReport with every list present and every number a number.
 * Anything that does not look like a daily report (no shift, no summary, no lists) is not one: null.
 */
export function readDailyReport(res: unknown): DailyReport | null {
  const d = unwrap(res);
  if (!d || !(d.shift || d.summary || Array.isArray(d.visits) || Array.isArray(d.halts) || d.travel)) return null;

  const visits: DailyReportVisit[] = (Array.isArray(d.visits) ? d.visits : []).map((v: any, i: number) => {
    const p = point(v?.lat, v?.lng);
    return {
      submission_id: String(v?.submission_id ?? `visit-${i}`), label: str(v?.label) || 'Customer Visit',
      customer_name: str(v?.customer_name),
      arrival_at: String(v?.arrival_at ?? ''), departure_at: String(v?.departure_at ?? ''),
      minutes: num(v?.minutes), lat: p ? p.lat : null, lng: p ? p.lng : null, place: str(v?.place) || null,
    };
  });
  const halts: DailyReportHalt[] = (Array.isArray(d.halts) ? d.halts : []).map((h: any, i: number) => ({
    index: num(h?.index, i), start_at: String(h?.start_at ?? ''), end_at: String(h?.end_at ?? ''),
    minutes: num(h?.minutes), lat: num(h?.lat), lng: num(h?.lng), points: num(h?.points), place: str(h?.place) || null,
  }));
  const legs: AttendanceTravelLeg[] = Array.isArray(d.travel?.legs) ? d.travel.legs : [];
  const routePoints: DailyReportRoutePoint[] = (Array.isArray(d.route?.points) ? d.route.points : [])
    .map((p: any) => ({ p: point(p?.lat, p?.lng), at: String(p?.at ?? '') }))
    .filter((x: { p: LatLng | null }) => !!x.p)
    .map((x: { p: LatLng | null; at: string }) => ({ lat: (x.p as LatLng).lat, lng: (x.p as LatLng).lng, at: x.at }));

  const totalKm = num(d.travel?.total_km, num(d.summary?.total_km));
  const visitMinutes = visits.reduce((s, v) => s + v.minutes, 0);
  const haltMinutes = halts.reduce((s, h) => s + h.minutes, 0);
  const s = d.summary || {};
  return {
    date: String(d.date ?? ''),
    user: {
      id: String(d.user?.id ?? ''), name: String(d.user?.name || '—'),
      employee_id: str(d.user?.employee_id), role: str(d.user?.role),
    },
    shift: {
      attendance_id: str(d.shift?.attendance_id),
      checkin_at: str(d.shift?.checkin_at), checkout_at: str(d.shift?.checkout_at),
      total_hours: numOrNull(d.shift?.total_hours), in_progress: d.shift?.in_progress === true,
      // Where the two punches happened, with the server's name for each. A server that predates
      // these fields simply sends nothing, and the timeline falls back to the travel legs as before.
      checkin_lat: numOrNull(d.shift?.checkin_lat), checkin_lng: numOrNull(d.shift?.checkin_lng),
      checkin_place: str(d.shift?.checkin_place),
      checkout_lat: numOrNull(d.shift?.checkout_lat), checkout_lng: numOrNull(d.shift?.checkout_lng),
      checkout_place: str(d.shift?.checkout_place),
    },
    transport: { mode: str(d.transport?.mode), label: str(d.transport?.label) },
    travel: { total_km: totalKm, method: (str(d.travel?.method) as AttendanceTravelMethod | null) || 'none', legs },
    visits, halts,
    route: { points: routePoints, thinned: d.route?.thinned === true },
    // The server's own summary wins; a missing field is worked out from the lists.
    summary: {
      visits: num(s.visits, visits.length), visit_minutes: num(s.visit_minutes, visitMinutes),
      halts: num(s.halts, halts.length), halt_minutes: num(s.halt_minutes, haltMinutes),
      total_km: num(s.total_km, totalKm),
    },
    remarks: readRemarks(d.remarks),
    odometer: readOdometer(d.odometer),
  };
}

/**
 * The day's odometer trip, read leniently. A backend that predates it sends nothing, and a day with no
 * reading sends null — both come out as null and the card is simply left off the report.
 *
 * A row with neither reading is treated as no reading at all: an empty card saying "— to —" tells a
 * manager less than no card does.
 */
export function readOdometer(raw: unknown): DailyReportOdometer | null {
  const d = raw as any;
  if (!d || typeof d !== 'object') return null;
  const opening = numOrNull(d.opening_km);
  const closing = numOrNull(d.closing_km);
  if (opening == null && closing == null) return null;
  const startAt = point(d.start_lat, d.start_lng);
  const endAt = point(d.end_lat, d.end_lng);
  const distance = numOrNull(d.distance_km);
  return {
    claim_id: String(d.claim_id ?? ''),
    claim_status: String(d.claim_status ?? ''),
    vehicle_type: str(d.vehicle_type),
    opening_km: opening,
    closing_km: closing,
    // The server computes it; a backend that does not falls back to the subtraction a reader would do.
    distance_km: distance ?? (opening != null && closing != null && closing >= opening
      ? Math.round((closing - opening) * 100) / 100
      : null),
    start_photo_url: str(d.start_photo_url),
    end_photo_url: str(d.end_photo_url),
    start_lat: startAt ? startAt.lat : null,
    start_lng: startAt ? startAt.lng : null,
    start_at: str(d.start_at),
    end_lat: endAt ? endAt.lat : null,
    end_lng: endAt ? endAt.lng : null,
    end_at: str(d.end_at),
  };
}

/**
 * The remark submissions a daily report carries, read leniently: a row with no printable
 * answer is still kept (it still says the rep filed the form, and when), but an answer
 * with a blank label or value is dropped so the card never shows an empty line.
 */
export function readRemarks(raw: unknown): DailyReportRemark[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x: any) => ({
      submission_id: String(x?.submission_id ?? ''),
      form_id: str(x?.form_id),
      form_title: str(x?.form_title),
      ref_no: str(x?.ref_no),
      submitted_at: str(x?.submitted_at),
      answers: Array.isArray(x?.answers)
        ? x.answers
            .map((a: any) => ({ label: String(a?.label ?? '').trim(), value: String(a?.value ?? '').trim() }))
            .filter((a: DailyReportRemarkAnswer) => a.label !== '' && a.value !== '')
        : [],
    }))
    .filter((r: DailyReportRemark) => r.submission_id !== '');
}

/** Reads `{success, data:{date, rows}}` (or a bare rows list) into rows with numeric counts. */
export function readTeamReport(res: unknown): DailyReportTeam | null {
  const r = res as { data?: unknown } | null;
  const raw = r && typeof r === 'object' && !Array.isArray(r) && 'data' in r ? r.data : res;
  const d = Array.isArray(raw) ? { rows: raw } : unwrap(raw);
  if (!d || !Array.isArray(d.rows)) return null;
  const rows: DailyReportTeamRow[] = d.rows.map((x: any, i: number) => ({
    user_id: String(x?.user_id ?? `row-${i}`), name: String(x?.name || '—'), employee_id: str(x?.employee_id),
    checkin_at: str(x?.checkin_at), checkout_at: str(x?.checkout_at), total_hours: numOrNull(x?.total_hours),
    mode: str(x?.mode), label: str(x?.label),
    total_km: num(x?.total_km), visits: num(x?.visits), visit_minutes: num(x?.visit_minutes),
    halts: num(x?.halts), halt_minutes: num(x?.halt_minutes),
    // Where the day started and ended, with the server's name for each. A server that predates
    // these fields sends nothing and the location columns simply come out empty.
    checkin_lat: numOrNull(x?.checkin_lat), checkin_lng: numOrNull(x?.checkin_lng),
    checkin_place: str(x?.checkin_place),
    checkout_lat: numOrNull(x?.checkout_lat), checkout_lng: numOrNull(x?.checkout_lng),
    checkout_place: str(x?.checkout_place),
    // What the vehicle says, beside what the GPS measured. Empty on a backend that predates it.
    opening_km: numOrNull(x?.opening_km), closing_km: numOrNull(x?.closing_km),
    odometer_km: numOrNull(x?.odometer_km),
  }));
  return { date: String(d.date ?? ''), rows };
}

// ── The timeline ─────────────────────────────────────────────────────────────

export type TimelineKind = 'checkin' | 'travel' | 'visit' | 'halt' | 'checkout';

export interface TimelineItem {
  key: string;
  kind: TimelineKind;
  /** 1-based position in time order. */
  seq: number;
  /** The number on the map: visits and halts share one count, in time order. null for the other kinds. */
  marker: number | null;
  start: string | null;
  end: string | null;
  /** A travel leg that runs to "now" (the shift is still open). */
  openEnd: boolean;
  /** Visits and halts only. */
  minutes: number | null;
  /** Travel legs only. */
  km: number | null;
  title: string;
  detail: string;
  /** Visits only: the outlet / customer the visit was logged at (null for other kinds, or when unnamed). */
  customerName: string | null;
  /** Where it happened (for a travel leg: where it started). */
  at: LatLng | null;
  /** Travel legs only: where it ended. */
  to: LatLng | null;
  /** Server-resolved name of `at` (null when the server didn't send one — the view then reverse-geocodes). */
  place: string | null;
  /** Server-resolved name of `to` (travel legs only). */
  placeTo: string | null;
}

export const KIND_LABEL: Record<TimelineKind, string> = {
  checkin: 'Check-in', travel: 'Travel', visit: 'Visit', halt: 'Halt', checkout: 'Check-out',
};

// At the same instant a check-in comes first and a check-out last; a leg starts when the previous stop ends.
const RANK: Record<TimelineKind, number> = { checkin: 0, travel: 1, halt: 2, visit: 3, checkout: 4 };

const POINT_FALLBACK: Record<string, string> = {
  checkin: 'Check-in', form_checkout: 'Visit', form_checkin: 'Visit', checkout: 'Check-out', now: 'Now',
};
type LegPoint = { kind?: string; label?: string; lat?: number | null; lng?: number | null } | undefined;

/** Key a coordinate so a leg endpoint can be matched to the numbered halt standing at the same spot. */
const ptKey = (lat?: number | null, lng?: number | null): string | null =>
  typeof lat === 'number' && typeof lng === 'number' ? `${lat.toFixed(5)},${lng.toFixed(5)}` : null;

/**
 * What to call one end of a travel leg.
 *
 * The old fallback was the bare word "Stop", which produced rows reading
 * "Stop → Stop" — naming nothing the reader could look up, and leaving "what
 * IS a stop?" unanswered. Every such endpoint is in fact a halt, and halts are
 * already numbered 1..n in this very table and on the map markers, so say which
 * one: "Halt 2". `numbered` maps a coordinate to that number; when a leg ends
 * somewhere no halt row matches, it degrades to a plain "halt" rather than
 * inventing a number.
 */
const pointLabel = (p: LegPoint, numbered?: Map<string, string>): string => {
  const own = p?.label && p.label.trim();
  if (own) return own;
  const preset = POINT_FALLBACK[p?.kind || ''];
  if (preset) return preset;
  const k = ptKey(p?.lat, p?.lng);
  return (k && numbered?.get(k)) || 'a halt';
};

/**
 * The note after a leg's endpoints, saying how its distance was measured.
 *
 * "straight line" alone did not say what it cost the reader: with no GPS for the
 * leg, the distance is point-to-point, so the real road distance is longer.
 */
const methodNote = (method: string | undefined): string =>
  method === 'straight_line' ? ' · straight-line distance, not by road (no GPS)'
    : method === 'none' ? ' · distance unknown (no GPS recorded)'
    : '';

/**
 * Every event of the day in time order: the check-in, each travel leg, each visit, each halt and the check-out.
 * Ordered by when each STARTS, so a halt in the middle of a long leg appears after that leg's row (the leg began
 * first) and before the visit that follows it. Visits and halts are numbered 1..n in that order — the same numbers
 * the map shows on its markers.
 */
export function buildTimeline(report: DailyReport): TimelineItem[] {
  if (!report.shift.attendance_id) return [];
  const legs = report.travel.legs;
  const firstLeg = legs[0];
  const lastLeg = legs[legs.length - 1];
  const items: Omit<TimelineItem, 'seq' | 'marker'>[] = [];
  // A leg's endpoints keyed by its row, so the detail can be rebuilt below once
  // the halts have their numbers (which only exist after everything is ordered).
  const legEnds = new Map<string, { from: LegPoint; to: LegPoint; method?: string }>();

  if (report.shift.checkin_at) {
    items.push({
      key: 'checkin', kind: 'checkin', start: report.shift.checkin_at, end: null, openEnd: false, minutes: null, km: null,
      title: KIND_LABEL.checkin, detail: '', customerName: null,
      // The punch's own location first — it is always on the attendance row. The first leg's start
      // is the fallback for a server that predates `shift.checkin_lat`; before that fallback existed
      // alone, a day with no travel legs showed no location here at all, and so no place name.
      at: point(report.shift.checkin_lat, report.shift.checkin_lng)
        ?? (firstLeg?.from?.kind === 'checkin' ? point(firstLeg.from.lat, firstLeg.from.lng) : null),
      to: null,
      place: report.shift.checkin_place
        ?? (firstLeg?.from?.kind === 'checkin' ? (firstLeg.from.place ?? null) : null),
      placeTo: null,
    });
  }
  legs.forEach((l, i) => {
    const open = l.to?.kind === 'now';
    const key = `leg-${l.index ?? i}`;
    legEnds.set(key, { from: l.from, to: l.to, method: l.method });
    items.push({
      key, kind: 'travel', start: str(l.from?.at), end: open ? null : str(l.to?.at), openEnd: open,
      minutes: null, km: num(l.km), title: KIND_LABEL.travel, detail: `${pointLabel(l.from)} → ${pointLabel(l.to)}${methodNote(l.method)}`, customerName: null,
      at: point(l.from?.lat, l.from?.lng), to: point(l.to?.lat, l.to?.lng),
      place: l.from?.place ?? null, placeTo: l.to?.place ?? null,
    });
  });
  report.visits.forEach((v, i) => {
    items.push({
      key: `visit-${v.submission_id}-${i}`, kind: 'visit', start: str(v.arrival_at), end: str(v.departure_at), openEnd: false,
      minutes: v.minutes, km: null, title: KIND_LABEL.visit, detail: v.label, customerName: str(v.customer_name),
      at: point(v.lat, v.lng), to: null,
      place: v.place ?? null, placeTo: null,
    });
  });
  report.halts.forEach((h, i) => {
    items.push({
      key: `halt-${h.index}-${i}`, kind: 'halt', start: str(h.start_at), end: str(h.end_at), openEnd: false,
      minutes: h.minutes, km: null, title: KIND_LABEL.halt, detail: h.points > 0 ? `${h.points} GPS pings` : '', customerName: null,
      at: point(h.lat, h.lng), to: null,
      place: h.place ?? null, placeTo: null,
    });
  });
  if (report.shift.checkout_at) {
    items.push({
      key: 'checkout', kind: 'checkout', start: report.shift.checkout_at, end: null, openEnd: false, minutes: null, km: null,
      title: KIND_LABEL.checkout, detail: '', customerName: null,
      at: point(report.shift.checkout_lat, report.shift.checkout_lng)
        ?? (lastLeg?.to?.kind === 'checkout' ? point(lastLeg.to.lat, lastLeg.to.lng) : null),
      to: null,
      place: report.shift.checkout_place
        ?? (lastLeg?.to?.kind === 'checkout' ? (lastLeg.to.place ?? null) : null),
      placeTo: null,
    });
  }

  const ordered = items
    .map((it, i) => ({ it, i, ms: stampMs(it.start) }))
    .sort((a, b) => {
      // Rows with no readable time sink to the bottom rather than jumping to the top.
      if (a.ms == null && b.ms == null) return a.i - b.i;
      if (a.ms == null) return 1;
      if (b.ms == null) return -1;
      return a.ms - b.ms || RANK[a.it.kind] - RANK[b.it.kind] || a.i - b.i;
    })
    .map((x) => x.it);

  let marker = 0;
  const numbered = ordered.map((it, i) => ({
    ...it, seq: i + 1, marker: it.kind === 'visit' || it.kind === 'halt' ? ++marker : null,
  }));

  // Now that each halt / visit has the number its row and its map marker show,
  // rewrite the travel rows so they name it — "Halt 1 → Halt 2" instead of the
  // old "Stop → Stop". A leg whose endpoint matches no numbered row keeps the
  // plain wording, so a miss reads vaguely rather than wrongly.
  const labelAt = new Map<string, string>();
  for (const it of numbered) {
    const k = it.marker && it.at ? ptKey(it.at.lat, it.at.lng) : null;
    if (k && !labelAt.has(k)) labelAt.set(k, `${KIND_LABEL[it.kind]} ${it.marker}`);
  }
  if (!labelAt.size) return numbered;
  return numbered.map((it) => {
    const ends = it.kind === 'travel' ? legEnds.get(it.key) : undefined;
    if (!ends) return it;
    return { ...it, detail: `${pointLabel(ends.from, labelAt)} → ${pointLabel(ends.to, labelAt)}${methodNote(ends.method)}` };
  });
}

/**
 * The line the map draws. The GPS trail when there is one; otherwise the stops joined by straight lines
 * (leg ends, in order), so a day with check-ins but no pings still shows where the person went.
 */
export function routePath(report: DailyReport): LatLng[] {
  if (report.route.points.length >= 2) return report.route.points.map((p) => ({ lat: p.lat, lng: p.lng }));
  const out: LatLng[] = [];
  const push = (p: LatLng | null) => {
    if (p && !(out.length && out[out.length - 1].lat === p.lat && out[out.length - 1].lng === p.lng)) out.push(p);
  };
  for (const l of report.travel.legs) { push(point(l.from?.lat, l.from?.lng)); push(point(l.to?.lat, l.to?.lng)); }
  return out.length >= 2 ? out : [];
}

/**
 * Where the map's start ("S", check-in) and end ("E", check-out / last seen) markers go.
 *
 * The check-in / check-out location the legs carry is preferred, but real days often don't
 * tag the first/last leg as check-in/check-out (or have no legs at all), which used to leave
 * both markers null so only the numbered stops drew. So fall back, in order, to: the ends of
 * the GPS trail (route points are time-ordered, check-in first / check-out last), then the
 * first/last leg endpoint. This way the start and end show whenever the day has any located
 * movement, not only when a leg is explicitly kind-tagged.
 */
export function routeEndpoints(report: DailyReport): { start: LatLng | null; end: LatLng | null } {
  if (!report.shift.attendance_id) return { start: null, end: null };
  const legs = report.travel.legs;
  const firstLeg = legs[0];
  const lastLeg = legs[legs.length - 1];
  const pts = report.route.points;
  const firstPt = pts.length ? point(pts[0].lat, pts[0].lng) : null;
  const lastPt = pts.length ? point(pts[pts.length - 1].lat, pts[pts.length - 1].lng) : null;

  const checkinAt = firstLeg?.from?.kind === 'checkin' ? point(firstLeg.from.lat, firstLeg.from.lng) : null;
  const checkoutAt = lastLeg?.to?.kind === 'checkout' ? point(lastLeg.to.lat, lastLeg.to.lng) : null;

  return {
    start: checkinAt ?? firstPt ?? point(firstLeg?.from?.lat, firstLeg?.from?.lng),
    end: checkoutAt ?? lastPt ?? point(lastLeg?.to?.lat, lastLeg?.to?.lng),
  };
}

/** Every distinct place a name could be looked up for (timeline points), in row order. */
export function timelinePlaces(items: TimelineItem[]): LatLng[] {
  const seen = new Set<string>();
  const out: LatLng[] = [];
  for (const it of items) {
    for (const p of [it.at, it.to]) {
      if (!p) continue;
      const k = `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`; // the same ~11 m cell the place-name cache uses
      if (!seen.has(k)) { seen.add(k); out.push(p); }
    }
  }
  return out;
}

// ── CSV ──────────────────────────────────────────────────────────────────────

export const TIMELINE_CSV_COLUMNS = [
  '#', 'Date', 'Employee', 'Employee ID', 'Event', 'Start', 'End', 'Duration', 'Minutes', 'Distance (km)',
  'Customer', 'Details',
  'Place', 'Latitude', 'Longitude', 'Map link',
  'To place', 'To latitude', 'To longitude', 'To map link',
  'Day check-in', 'Day check-out', 'Day hours', 'Mode of transport',
  'Day distance (km)', 'Day visits', 'Day visit minutes', 'Day halts', 'Day halt minutes',
] as const;

const coord = (n: number) => Number(n.toFixed(6));

/** A link anyone can open to see exactly where a row happened. */
const mapLink = (p: LatLng | null): string => (p ? `https://www.google.com/maps?q=${coord(p.lat)},${coord(p.lng)}` : '');

/** "1h 05m" / "45m" from a minute count; "" when the row is a point in time. */
function fmtMinutes(mins: number | null | undefined): string {
  if (mins == null || !Number.isFinite(Number(mins))) return '';
  const m = Math.max(0, Math.round(Number(mins)));
  return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
}

/** One remark flattened to "Question: answer; Question: answer". */
function remarkText(r: DailyReportRemark): string {
  const body = (r.answers || [])
    .map((a: DailyReportRemarkAnswer) => `${(a.label || '').trim()}: ${(a.value || '').trim()}`.replace(/^: /, ''))
    .filter((s) => s && s !== ':')
    .join('; ');
  const head = [r.form_title, r.ref_no].filter(Boolean).join(' ');
  return [head, body].filter(Boolean).join(' — ');
}

/**
 * One CSV row per timeline row, then one row per remark the rep filed.
 *
 * `placeOf` turns a point into whatever name is known for it (or ""), so the export carries the same place names
 * as the screen. Every row carries BOTH ends of its location: `Latitude`/`Longitude` is where it happened (for a
 * travel leg, where it started) and `To latitude`/`To longitude` where that leg ended — the destination used to be
 * dropped, so an exported leg said how far someone went without saying where to. `Map link` columns make either
 * end openable by someone who does not work in coordinates.
 *
 * The `Day …` columns repeat the shift's totals on every row. They are the same figures as the report header on
 * screen (check-in, check-out, hours, transport, distance, visits and halts with their minutes), so the export
 * stands on its own: a row can be read, filtered or pivoted without going back to the dashboard to find out whose
 * day it belonged to or how long that day was.
 */
export function timelineCsvRows(
  report: DailyReport, items: TimelineItem[], placeOf: (p: LatLng) => string,
): Array<Record<string, unknown>> {
  // The shift context every row carries, built once.
  const day = {
    Date: report.date,
    Employee: csvSafe(report.user.name),
    'Employee ID': csvSafe(report.user.employee_id || ''),
    'Day check-in': csvStamp(report.shift.checkin_at),
    'Day check-out': report.shift.in_progress && !report.shift.checkout_at ? 'in progress' : csvStamp(report.shift.checkout_at),
    'Day hours': report.shift.total_hours == null ? '' : Number(report.shift.total_hours.toFixed(2)),
    'Mode of transport': report.transport.mode || report.transport.label ? modeText(report.transport.mode, report.transport.label) : '',
    'Day distance (km)': Number((report.summary?.total_km ?? report.travel.total_km ?? 0).toFixed(2)),
    'Day visits': report.summary?.visits ?? report.visits.length,
    'Day visit minutes': report.summary?.visit_minutes ?? '',
    'Day halts': report.summary?.halts ?? report.halts.length,
    'Day halt minutes': report.summary?.halt_minutes ?? '',
  };

  const timeline = items.map((it) => {
    const from = it.at ? placeOf(it.at) : '';
    const to = it.to ? placeOf(it.to) : '';
    const place = it.kind === 'travel' ? (from || to ? `${from || '?'} → ${to || '?'}` : '') : from;
    return {
      '#': it.seq,
      ...day,
      Event: it.title,
      Start: csvStamp(it.start),
      End: it.openEnd ? 'now' : csvStamp(it.end),
      Duration: fmtMinutes(it.minutes),
      Minutes: it.minutes ?? '',
      'Distance (km)': it.km == null ? '' : Number(it.km.toFixed(2)),
      Customer: csvSafe(it.customerName || ''),
      Details: csvSafe(it.detail),
      Place: csvSafe(place),
      Latitude: it.at ? coord(it.at.lat) : '',
      Longitude: it.at ? coord(it.at.lng) : '',
      'Map link': mapLink(it.at),
      // Travel legs only — the other kinds happen at one point.
      'To place': csvSafe(it.kind === 'travel' ? to : ''),
      'To latitude': it.to ? coord(it.to.lat) : '',
      'To longitude': it.to ? coord(it.to.lng) : '',
      'To map link': mapLink(it.to),
    };
  });

  // The rep's own written account of the day. It is on screen beside the timeline, so it belongs in the export
  // too; as its own rows rather than a column repeated on every line, since it can run long.
  const remarks = (report.remarks || []).map((r, i) => ({
    '#': timeline.length + i + 1,
    ...day,
    Event: 'Remark',
    Start: csvStamp(r.submitted_at),
    End: '',
    Duration: '',
    Minutes: '',
    'Distance (km)': '',
    Customer: '',
    Details: csvSafe(remarkText(r)),
    Place: '', Latitude: '', Longitude: '', 'Map link': '',
    'To place': '', 'To latitude': '', 'To longitude': '', 'To map link': '',
  }));

  return [...timeline, ...remarks];
}

/**
 * The team export.
 *
 * It used to carry times, hours and counts but NO location at all — so it could report that someone
 * travelled 29.83 km and halted three times without saying where their day started or ended, which
 * is the first thing a reader asks of a day's summary. The place columns sit next to the punch they
 * belong to, each with its coordinates and an openable map link, as the per-employee day export does.
 */
export const TEAM_CSV_COLUMNS = [
  'Employee', 'Employee ID', 'Date',
  'Check-in', 'Check-in place', 'Check-in latitude', 'Check-in longitude', 'Check-in map link',
  'Check-out', 'Check-out place', 'Check-out latitude', 'Check-out longitude', 'Check-out map link',
  'Hours', 'Mode of transport', 'Distance (km)',
  // What the vehicle itself says, beside the GPS figure above: the pair a travel claim is checked on.
  'Opening km', 'Closing km', 'Odometer km',
  'Visits', 'Visit minutes', 'Halts', 'Halt minutes',
  // The report lists EVERYONE in scope, so a row with no times is somebody who did not punch in rather
  // than a gap in the data. Says which, in words, so an exported or printed day is not read as a 0 km trip.
  'Status',
] as const;

export function teamCsvRows(rows: DailyReportTeamRow[], date: string): Array<Record<string, unknown>> {
  return rows.map((r) => {
    const inAt = point(r.checkin_lat, r.checkin_lng);
    const outAt = point(r.checkout_lat, r.checkout_lng);
    return {
      Employee: csvSafe(r.name),
      'Employee ID': csvSafe(r.employee_id || ''),
      Date: date,
      'Check-in': csvStamp(r.checkin_at),
      'Check-in place': csvSafe(tidyAddress(r.checkin_place)),
      'Check-in latitude': inAt ? coord(inAt.lat) : '',
      'Check-in longitude': inAt ? coord(inAt.lng) : '',
      'Check-in map link': mapLink(inAt),
      'Check-out': csvStamp(r.checkout_at),
      'Check-out place': csvSafe(tidyAddress(r.checkout_place)),
      'Check-out latitude': outAt ? coord(outAt.lat) : '',
      'Check-out longitude': outAt ? coord(outAt.lng) : '',
      'Check-out map link': mapLink(outAt),
      Hours: r.total_hours == null ? '' : Number(r.total_hours.toFixed(2)),
      'Mode of transport': r.mode || r.label ? modeText(r.mode, r.label) : '',
      'Distance (km)': Number(r.total_km.toFixed(2)),
      'Opening km': r.opening_km == null ? '' : Number(r.opening_km.toFixed(2)),
      'Closing km': r.closing_km == null ? '' : Number(r.closing_km.toFixed(2)),
      'Odometer km': r.odometer_km == null ? '' : Number(r.odometer_km.toFixed(2)),
      Visits: r.visits,
      'Visit minutes': r.visit_minutes,
      Halts: r.halts,
      'Halt minutes': r.halt_minutes,
      Status: r.checkin_at ? 'Checked in' : 'No check-in',
    };
  });
}

/** "09:12 AM – 10:05 AM", "09:12 AM – now" or just "09:12 AM" for a point event. */
export function timeRange(it: Pick<TimelineItem, 'start' | 'end' | 'openEnd'>): string {
  const a = fmtClock(it.start);
  if (it.openEnd) return `${a} – now`;
  return it.end ? `${a} – ${fmtClock(it.end)}` : a;
}
