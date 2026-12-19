'use client';
import { useEffect, useState } from 'react';
import { useCityScope } from '../../../context/CityScopeContext';
import { useCrmDateRange } from '../../../stores/crmDateRangeStore';

/**
 * Shared filter hooks for CRM reports.
 *
 * Why this exists: every report page used to roll its own filter UI
 * (or skip filters entirely), and almost none of them subscribed to
 * the global CityScopeContext. Because the city is silently appended
 * to GET requests by api.ts but isn't part of any useEffect dep, the
 * data stayed stale after the user changed the picker mid-session.
 *
 * The date range used to live here too, as a per-page From / To pair in
 * the page's own state. That was the second half of the same bug:
 * `CrmLayout` already renders the GLOBAL <DateRangePicker /> (Today /
 * 7d / 30d / MTD / QTD / YTD / All time / Custom) on every CRM page,
 * so a report that kept its own window showed two date controls side by
 * side and the global one — the one users reach for, because it is the
 * same control as on Leads and Deals — did nothing at all.
 *
 * So the window now comes from one place for every report:
 * `useReportRange()`, reading the same `crmDateRangeStore` the Leads /
 * Deals / Contacts / Activities lists read. A report renders no date
 * control of its own; it lists `range.from` / `range.to` in its fetch
 * deps and the global picker drives it.
 */

export interface ReportRange { from: string; to: string }

/** Hook that returns the current city-scope string. Reports add this
 *  to their useEffect deps so changing the picker refetches data. */
export function useReportCityKey(): string {
  const { selectedCity } = useCityScope();
  return selectedCity;
}

/**
 * The date window a report runs on — the GLOBAL picker CrmLayout renders
 * next to the city scope, NOT per-page state.
 *
 * Returns ISO strings straight from the store; `''` means that end is
 * unbounded ("All time"), and `qs()` drops empty params, so a report can
 * spread the pair into its API call as-is. `to` is already end-of-day
 * local time, so a row created today is inside a window that ends today.
 *
 * Reports list `range.from` / `range.to` in their fetch deps — without
 * that the picker moves and the report sits there showing the old window.
 */
export function useReportRange(): ReportRange {
  const { from, to } = useCrmDateRange((s) => ({ from: s.from, to: s.to }));
  return { from: toLocalYmd(from), to: toLocalYmd(to) };
}

/**
 * The same window as `useReportRange()`, but as the store's raw ISO instants.
 *
 * Which one a page wants depends on the COLUMN the endpoint filters:
 *   • The analytics report endpoints compare against DATE columns, and the
 *     per-report pickers they replaced always sent YYYY-MM-DD — so those pages
 *     use `useReportRange()`.
 *   • The generic list endpoints (crmDeals / crmLeads / … via crud.service)
 *     compare against `created_at`, a TIMESTAMP. Handing those YYYY-MM-DD makes
 *     `to` mean midnight at the start of that day, which silently drops
 *     everything created today — so those pages use this hook, whose `to` is
 *     already local end-of-day.
 */
export function useReportRangeIso(): ReportRange {
  const { from, to } = useCrmDateRange((s) => ({ from: s.from, to: s.to }));
  return { from: from ?? '', to: to ?? '' };
}

/**
 * The store keeps the window as full ISO instants built from LOCAL midnight /
 * local end-of-day, so `from` for an IST user reads 2026-11-19T18:30:00.000Z
 * for a window that starts on the 20th. Report endpoints compare against date
 * columns, so handing them that raw string widens the window by a day at the
 * start — and the per-report pickers these reports used to carry always sent
 * plain YYYY-MM-DD. Converting back through the local calendar round-trips
 * exactly what the user picked, so every converted report keeps the contract
 * it had before.
 *
 * An unbounded window ("All time") is `undefined` in the store and becomes ''
 * here; `qs()` in lib/crmApi drops empty params, so the request simply carries
 * no from/to.
 */
/**
 * The inverse of `toLocalYmd` — a YYYY-MM-DD from a deep link becomes the
 * local midnight / local end-of-day instant the store expects. Built with the
 * component constructor rather than `new Date('YYYY-MM-DDTHH:mm:ss')`, which
 * older Safari reads as UTC and so shifts the window by the user's offset.
 */
function fromLocalYmd(ymd: string, kind: 'start' | 'end'): string {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return '';
  const dt = kind === 'start'
    ? new Date(y, m - 1, d, 0, 0, 0, 0)
    : new Date(y, m - 1, d, 23, 59, 59, 999);
  return dt.toISOString();
}

function toLocalYmd(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Seed the global window from `?from=&to=` on a deep link (the Management
 *  dashboard links into the Business report with an explicit window). Call
 *  it once on mount; it is a no-op when the link carries no window. */
export function useSeedReportRangeFromUrl(from?: string | null, to?: string | null): void {
  const setCustom = useCrmDateRange((s) => s.setCustom);
  useEffect(() => {
    if (from && to) setCustom(fromLocalYmd(from, 'start'), fromLocalYmd(to, 'end'));
    // Only ever on mount: re-running would fight the picker.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/**
 * A backward-looking YYYY-MM-DD window, `days` back from today.
 *
 * Only for a report whose window the global picker CANNOT express. The global
 * picker offers Today / 7d / 30d / MTD / QTD / YTD / All time / Custom — all
 * of them looking BACK — so a report that filters on a future closing date
 * (Forecast) still needs its own control. Everything else uses
 * `useReportRange()`; adding a second date control to a report that could use
 * the global one is the bug this module exists to prevent.
 */
export function defaultReportRange(days = 30): ReportRange {
  const today = new Date();
  const past = new Date(today);
  past.setDate(today.getDate() - days);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { from: iso(past), to: iso(today) };
}

/** From / To inputs for a report that owns its own window — see
 *  `defaultReportRange` for when that is justified. Pair it with
 *  `DATE_RANGE_SELF_MANAGED_PATHS` in `lib/crmDateScope.ts` so the global
 *  picker is hidden and the user is not shown two of them. */
export function ReportRangePicker({ range, onChange }: { range: ReportRange; onChange: (r: ReportRange) => void }) {
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
      <DateInput label="From" value={range.from} onChange={(v) => onChange({ ...range, from: v })} />
      <DateInput label="To"   value={range.to}   onChange={(v) => onChange({ ...range, to: v })} />
    </div>
  );
}

function DateInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11, color: 'var(--text-dim)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: 0.5 }}>
      {label}
      <input
        type="date"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        style={{
          background: 'var(--s2)', border: '1px solid var(--border)',
          borderRadius: 8, color: 'var(--text)', padding: '8px 10px', fontSize: 13,
        }}
      />
    </label>
  );
}
