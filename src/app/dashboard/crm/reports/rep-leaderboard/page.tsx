'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { crmDeals } from '../../../../../lib/crmApi';
import api from '../../../../../lib/api';
import type { Deal } from '../../../../../types/crm';
import { downloadCsv } from '../../../../../lib/exportCsv';
import { useReportCityKey } from '../../../../../components/crm/reports/ReportFilters';
import { useCrmDateRange } from '../../../../../stores/crmDateRangeStore';
import { useTableSort, SortLabel } from '../../../../../lib/tableSort';
import { Download } from 'lucide-react';
import { InlineIcon } from '../../../../../components/ui/PageIcon';
import { metricIconFor } from '../../../../../lib/labelIcons';
import { usePageTitle } from '../../../../../lib/pageTitle';
import { CrmToolbarRight } from '../../../../../components/crm/layout/CrmPageToolbar';
import TileGrid from '../../../../../components/ui/TileGrid';

const kpiIcon = (label: string) => { const I = metricIconFor(label); return I ? <InlineIcon icon={I} size={13} /> : null; };

interface RepRow {
  user_id: string;
  name: string;
  total: number;
  won: number;
  lost: number;
  open: number;
  win_rate: number;
  revenue: number;
  avg_deal: number;
  avg_cycle_days: number | null;
  // Additive columns (also exported to CSV): value view, size, ageing and slippage.
  lost_value: number;
  open_value: number;
  largest_won: number;
  win_rate_by_value: number;
  avg_open_age_days: number | null;
  past_close_date: number;
}

// Raw underlying value per sortable column (numbers stay numeric).
const repVal = (r: RepRow, key: string): unknown => {
  switch (key) {
    case 'name': return r.name;
    case 'won': return r.won;
    case 'lost': return r.lost;
    case 'open': return r.open;
    case 'win_rate': return r.win_rate;
    case 'revenue': return r.revenue;
    case 'avg_deal': return r.avg_deal;
    case 'avg_cycle_days': return r.avg_cycle_days;
    case 'lost_value': return r.lost_value;
    case 'open_value': return r.open_value;
    case 'largest_won': return r.largest_won;
    case 'win_rate_by_value': return r.win_rate_by_value;
    case 'avg_open_age_days': return r.avg_open_age_days;
    case 'past_close_date': return r.past_close_date;
    default: return undefined;
  }
};

// Sales-rep leaderboard. Aggregates crm_deals on the client side: groups
// by owner_id, computes won/lost/open counts, win rate, total won revenue,
// average deal size, and average days-to-close. No new backend endpoint —
// pages through crmDeals.list() and merges in user names from /users.
//
// Filters (both were broken before — see the notes at each site):
//  • Date range — CrmLayout renders the global <DateRangePicker /> (Today /
//    7d / 30d / MTD / QTD / YTD / All time / Custom) on EVERY CRM page, this
//    report included. It was right there on screen and this page never read
//    it, so changing it did nothing. The page now subscribes to the same
//    crmDateRangeStore the Leads / Deals / Contacts / Activities lists use and
//    sends its window as ?from/?to, which the deals list applies to
//    crm_deals.created_at — the window the Win/Loss report uses too, so the
//    two reconcile.
//  • City — the global picker's ?city= is auto-attached by api.ts but the
//    deals list has no city filter (crm_deals has no city column), so it was
//    a no-op here. Scoped by the rep's assigned city instead; see below.
export default function RepLeaderboardPage() {
  const [rows, setRows] = useState<RepRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [sortBy, setSortBy] = useState<'revenue' | 'won' | 'win_rate' | 'avg_deal'>('revenue');
  usePageTitle('Rep Leaderboard');
  // True when the book is larger than MAX_DEALS and these numbers cover only
  // the pages we pulled.
  const [truncated, setTruncated] = useState(false);
  // How many reps the picked city hid, so the note below can say so.
  const [cityFiltered, setCityFiltered] = useState(0);
  // The global CRM date-range picker (rendered by CrmLayout, shared with the
  // Leads / Deals / Contacts / Activities lists) and the global city picker.
  // Both are in the fetch effect's dep array, so changing either refetches —
  // without that the picker moves and the table sits there unchanged.
  // `from`/`to` are full ISO strings and `to` is already end-of-day local, so
  // they need no massaging here; 'All time' leaves both undefined.
  const range = useCrmDateRange((s) => ({ from: s.from, to: s.to }));
  const cityKey = useReportCityKey();

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        // The deals list clamps `limit` to 200 a page (listDealsWithCount),
        // so the old `limit: 1000` silently returned 200 rows ordered by
        // expected_close_date — every figure below was computed from a slice
        // of the book, and the "first 1,000" banner could never fire. Page
        // through the filtered set instead.
        const PAGE = 200;
        const MAX_DEALS = 5000;
        const fetchPage = (page: number) => crmDeals.list({
          limit: PAGE,
          page,
          // The list's default order is expected_close_date, which is null on
          // plenty of deals — a poor key to page over. created_at desc is what
          // the backend's own CSV export loop uses.
          sort: 'created_at',
          order: 'desc',
          from: range.from,
          to: range.to,
        });
        const fetchAllDeals = async (): Promise<Deal[]> => {
          const first = await fetchPage(1);
          const pages = Math.min(
            Math.max(1, first.pagination?.totalPages ?? 1),
            Math.ceil(MAX_DEALS / PAGE),
          );
          const rest = pages > 1
            ? await Promise.all(
              Array.from({ length: pages - 1 }, (_, i) => fetchPage(i + 2)),
            )
            : [];
          // De-dupe by id: pages are cut with OFFSET, so a row can show up
          // twice (or not at all) when the ordering has ties — and counting a
          // deal twice would inflate that rep's revenue.
          const seen = new Set<string>();
          const out: Deal[] = [];
          for (const res of [first, ...rest]) {
            for (const d of ((res.data || []) as Deal[])) {
              if (d.id && seen.has(d.id)) continue;
              if (d.id) seen.add(d.id);
              out.push(d);
            }
          }
          return out;
        };
        const [deals, usersRes] = await Promise.all([
          fetchAllDeals(),
          api.getUsers({ limit: '500' }) as Promise<any>,
        ]);
        if (cancelled) return;
        setTruncated(deals.length >= MAX_DEALS);
        const today = new Date().toISOString().slice(0, 10);
        const openAges = new Map<string, number[]>();
        const users: Array<{ id: string; name?: string; full_name?: string; email?: string; assigned_city_names?: string[] }> =
          usersRes.data || usersRes || [];
        const nameById = new Map<string, string>();
        const citiesById = new Map<string, string[]>();
        for (const u of users) {
          nameById.set(u.id, u.name || u.full_name || u.email || 'User');
          citiesById.set(u.id, Array.isArray(u.assigned_city_names) ? u.assigned_city_names : []);
        }

        const byOwner = new Map<string, RepRow>();
        for (const d of deals) {
          const ownerId = (d as any).owner_id || 'unassigned';
          const key = ownerId;
          let row = byOwner.get(key);
          if (!row) {
            row = {
              user_id: key,
              name: ownerId === 'unassigned' ? 'Unassigned' : (nameById.get(ownerId) || 'Unknown'),
              total: 0, won: 0, lost: 0, open: 0,
              win_rate: 0, revenue: 0, avg_deal: 0, avg_cycle_days: null,
              lost_value: 0, open_value: 0, largest_won: 0, win_rate_by_value: 0, avg_open_age_days: null, past_close_date: 0,
            };
            byOwner.set(key, row);
          }
          row.total++;
          const status = (d as any).status;
          const amount = Number((d as any).amount || 0);
          if (status === 'won') {
            row.won++;
            row.revenue += amount;
            if (amount > row.largest_won) row.largest_won = amount;
            const closed = (d as any).actual_close_date;
            if (closed && (d as any).created_at) {
              const days = (new Date(closed).getTime() - new Date((d as any).created_at).getTime()) / 86_400_000;
              row.avg_cycle_days = ((row.avg_cycle_days ?? 0) * (row.won - 1) + days) / row.won;
            }
          } else if (status === 'lost') {
            row.lost++;
            row.lost_value += amount;
          } else {
            row.open++;
            row.open_value += amount;
            const created = (d as any).created_at;
            if (created) {
              const ages = openAges.get(key) ?? [];
              ages.push(Math.max(0, (Date.now() - new Date(created).getTime()) / 86_400_000));
              openAges.set(key, ages);
            }
            const exp = (d as any).expected_close_date;
            if (exp && String(exp).slice(0, 10) < today) row.past_close_date++;
          }
        }
        for (const r of byOwner.values()) {
          const denom = r.won + r.lost;
          r.win_rate = denom > 0 ? (r.won / denom) * 100 : 0;
          r.avg_deal = r.won > 0 ? r.revenue / r.won : 0;
          r.win_rate_by_value = r.revenue + r.lost_value > 0 ? (r.revenue / (r.revenue + r.lost_value)) * 100 : 0;
          const ages = openAges.get(r.user_id);
          r.avg_open_age_days = ages && ages.length ? ages.reduce((a, b) => a + b, 0) / ages.length : null;
        }
        // City scope. `crm_deals` has no city column and the deals list has no
        // `city` filter, so the ?city= api.ts auto-attaches is ignored
        // server-side — picking a city changed nothing on this page. The city
        // dimension this report does have is the rep's territory
        // (users.assigned_city_names, the same list that backs the picker), so
        // narrow to the reps assigned to the pick. An explicit pick excludes
        // reps with no city — the rule the leads list already uses
        // (includeNullCity = false once a city is picked).
        const all = Array.from(byOwner.values());
        const scoped = cityKey
          ? all.filter((r) => (citiesById.get(r.user_id) || []).includes(cityKey))
          : all;
        setCityFiltered(all.length - scoped.length);
        setRows(scoped);
      } catch (e: any) { toast.error(e.message || 'Load failed'); }
      finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [range.from, range.to, cityKey]);

  const sorted = useMemo(() => {
    const out = [...rows];
    out.sort((a, b) => Number(b[sortBy]) - Number(a[sortBy]));
    return out;
  }, [rows, sortBy]);

  // Client-side column sorting layered on top of the "Sort by" dropdown order.
  // No active column by default, so the dropdown order is preserved as-is.
  const { sorted: view, sort, toggle } = useTableSort<RepRow>(sorted, repVal);

  // Plain-language window for the empty state, from the global picker.
  const windowLabel = range.from && range.to
    ? `created between ${range.from.slice(0, 10)} and ${range.to.slice(0, 10)}`
    : range.from ? `created since ${range.from.slice(0, 10)}`
      : range.to ? `created up to ${range.to.slice(0, 10)}`
        : 'in this workspace';

  const totals = useMemo(() => rows.reduce(
    (acc, r) => ({ won: acc.won + r.won, revenue: acc.revenue + r.revenue, open: acc.open + r.open, lost: acc.lost + r.lost, lostValue: acc.lostValue + r.lost_value, openValue: acc.openValue + r.open_value }),
    { won: 0, revenue: 0, open: 0, lost: 0, lostValue: 0, openValue: 0 },
  ), [rows]);

  return (
    <div style={{ background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 14, padding: 18 }}>
      <CrmToolbarRight>
        <span style={{ fontSize: 11, color: 'var(--text-dim)', textTransform: 'uppercase', fontWeight: 700 }}>Sort by</span>
        <select value={sortBy} onChange={(e) => setSortBy(e.target.value as any)} style={sel}>
          <option value="revenue">Revenue</option>
          <option value="won">Deals Won</option>
          <option value="win_rate">Win Rate</option>
          <option value="avg_deal">Avg Deal Size</option>
        </select>
        <button onClick={() => downloadCsv('rep-leaderboard', view as any)} disabled={loading || view.length === 0} className="km-rbtn" style={csvBtn}><InlineIcon icon={Download} size={14} />CSV</button>
      </CrmToolbarRight>

      {/* Headline KPIs */}
      <TileGrid id="crm-reports-rep-leaderboard-kpis" perRow={6} h={3} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, marginBottom: 14 }}>
        <Kpi label="Reps Active" value={rows.filter((r) => r.total > 0).length} />
        <Kpi label="Total Deals Won" value={totals.won} />
        <Kpi label="Total Revenue" value={inr(totals.revenue)} />
        <Kpi label="Open Pipeline (count)" value={totals.open} />
        <Kpi label="Open Pipeline Value" value={inr(totals.openValue)} />
        <Kpi label="Lost Value" value={inr(totals.lostValue)} />
        <Kpi label="Win Rate by Value" value={totals.revenue + totals.lostValue > 0 ? `${((totals.revenue / (totals.revenue + totals.lostValue)) * 100).toFixed(1)}%` : '—'} />
      </TileGrid>
      {truncated && (
        <div role="status" className="km-warn" style={{ fontSize: 12, color: '#b45309', background: 'rgba(245,158,11,0.12)', borderRadius: 8, padding: '8px 12px', marginBottom: 12 }}>
          Showing the first 5,000 deals in this window, so these numbers may be partial. Narrow the date range for a complete view.
        </div>
      )}
      {cityKey && (
        <div role="status" style={{ fontSize: 12, color: 'var(--text-dim)', background: 'var(--s3)', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 12px', marginBottom: 12 }}>
          Showing reps assigned to {cityKey}
          {cityFiltered > 0 ? ` — ${cityFiltered} rep${cityFiltered === 1 ? '' : 's'} outside this city hidden` : ''}.
          {' '}Deals themselves carry no city, so this report scopes by the rep&apos;s assigned city.
        </div>
      )}

      {loading ? <div className="km-empty" data-state="loading" style={{ color: 'var(--text-dim)', fontSize: 13 }}>Loading…</div> : sorted.length === 0 ? (
        <div className="km-empty" style={{ color: 'var(--text-dim)', fontSize: 13, padding: 12 }}>
          {cityKey
            ? `No reps assigned to ${cityKey} have deals ${windowLabel}.`
            : `No deals ${windowLabel}.`}
        </div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="km-rt" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr>
                <th style={th}>#</th>
                <th style={th}><SortLabel label="Rep" sortKey="name" sort={sort} onToggle={toggle} /></th>
                <th style={thNum}><SortLabel label="Won" sortKey="won" sort={sort} onToggle={toggle} align="right" /></th>
                <th style={thNum}><SortLabel label="Lost" sortKey="lost" sort={sort} onToggle={toggle} align="right" /></th>
                <th style={thNum}><SortLabel label="Open" sortKey="open" sort={sort} onToggle={toggle} align="right" /></th>
                <th style={thNum}><SortLabel label="Win Rate" sortKey="win_rate" sort={sort} onToggle={toggle} align="right" /></th>
                <th style={thNum}><SortLabel label="Revenue" sortKey="revenue" sort={sort} onToggle={toggle} align="right" /></th>
                <th style={thNum}><SortLabel label="Avg Deal" sortKey="avg_deal" sort={sort} onToggle={toggle} align="right" /></th>
                <th style={thNum}><SortLabel label="Avg Cycle" sortKey="avg_cycle_days" sort={sort} onToggle={toggle} align="right" /></th>
                <th style={thNum}><SortLabel label="Largest Won" sortKey="largest_won" sort={sort} onToggle={toggle} align="right" /></th>
                <th style={thNum}><SortLabel label="Lost Value" sortKey="lost_value" sort={sort} onToggle={toggle} align="right" /></th>
                <th style={thNum}><SortLabel label="Win Rate by Value" sortKey="win_rate_by_value" sort={sort} onToggle={toggle} align="right" /></th>
                <th style={thNum}><SortLabel label="Open Value" sortKey="open_value" sort={sort} onToggle={toggle} align="right" /></th>
                <th style={thNum}><SortLabel label="Avg Open Age" sortKey="avg_open_age_days" sort={sort} onToggle={toggle} align="right" /></th>
                <th style={thNum}><SortLabel label="Past Close Date" sortKey="past_close_date" sort={sort} onToggle={toggle} align="right" /></th>
              </tr>
            </thead>
            <tbody>
              {view.map((r, i) => (
                <tr key={r.user_id}>
                  <td style={{ ...td, color: 'var(--text-dim)' }}>{i + 1}</td>
                  <td style={td}>
                    {r.user_id && r.user_id !== 'unassigned'
                      ? <Link href={`/dashboard/crm/reports/salesperson/${r.user_id}`} style={{ color: 'var(--text)', fontWeight: 600, textDecoration: 'none' }}>{r.name}</Link>
                      : r.name}
                  </td>
                  <td style={tdNum}>{r.won}</td>
                  <td style={tdNum}>{r.lost}</td>
                  <td style={tdNum}>{r.open}</td>
                  <td style={tdNum}>{r.win_rate.toFixed(1)}%</td>
                  <td style={{ ...tdNum, fontWeight: 700, color: 'var(--text)' }}>{inr(r.revenue)}</td>
                  <td style={tdNum}>{r.avg_deal > 0 ? inr(r.avg_deal) : '—'}</td>
                  <td style={tdNum}>{r.avg_cycle_days !== null ? `${r.avg_cycle_days.toFixed(0)}d` : '—'}</td>
                  <td style={tdNum}>{r.largest_won > 0 ? inr(r.largest_won) : '—'}</td>
                  <td style={tdNum}>{inr(r.lost_value)}</td>
                  <td style={tdNum}>{r.revenue + r.lost_value > 0 ? `${r.win_rate_by_value.toFixed(1)}%` : '—'}</td>
                  <td style={tdNum}>{inr(r.open_value)}</td>
                  <td style={tdNum}>{r.avg_open_age_days !== null ? `${r.avg_open_age_days.toFixed(0)}d` : '—'}</td>
                  <td style={{ ...tdNum, color: r.past_close_date > 0 ? '#ef4444' : 'var(--text)' }}>{r.past_close_date}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Kpi({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="km-kpi" style={{ background: 'var(--s3)', border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
      <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: 0.6, display: 'flex', alignItems: 'center', gap: 5 }}>{kpiIcon(label)}{label}</div>
      <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--text)', marginTop: 4 }}>{value}</div>
    </div>
  );
}

function inr(n: number): string {
  if (!n) return '₹0';
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(2)}Cr`;
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(2)}L`;
  if (n >= 1e3) return `₹${(n / 1e3).toFixed(1)}K`;
  return `₹${Math.round(n)}`;
}

const sel: React.CSSProperties = { background: 'var(--s3)', border: '1px solid var(--border)', color: 'var(--text)', padding: '6px 10px', borderRadius: 8, fontSize: 13 };
const csvBtn: React.CSSProperties = { background: 'var(--s3)', border: '1px solid var(--border)', color: 'var(--text)', padding: '6px 12px', borderRadius: 8, fontSize: 12, cursor: 'pointer', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 };
const th: React.CSSProperties = { textAlign: 'left', padding: '8px 10px', color: 'var(--text-dim)', fontSize: 11, textTransform: 'uppercase', fontWeight: 700, borderBottom: '1px solid var(--border)' };
const thNum: React.CSSProperties = { ...th, textAlign: 'right' };
const td: React.CSSProperties = { padding: '8px 10px', color: 'var(--text)', borderBottom: '1px solid var(--border)' };
const tdNum: React.CSSProperties = { ...td, textAlign: 'right' };
