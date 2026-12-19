'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { PageHeader, T, useIsCompact } from '../../../../../components/ui';
import { usePageTitle } from '../../../../../lib/pageTitle';
import { useReportCityKey, useReportRange } from '../../../../../components/crm/reports/ReportFilters';
import { crmAnalyticsExt, type CustomerVisitRow } from '../../../../../lib/crmAnalyticsExtApi';
import { downloadCsv } from '../../../../../lib/exportCsv';

// Customer-wise visit history: field (marketing) visits grouped by the customer
// visited — how many visits, how many completed, when last visited, and how many
// reps. Backed by GET /crm/analytics/customer-visits; city-scoped + date-ranged.
export default function CustomerVisitsPage() {
  usePageTitle('Customer Visit History');
  const narrow = useIsCompact(900);
  // The window comes from the global CRM date-range picker CrmLayout renders,
  // not from a second From / To pair of this report's own.
  const range = useReportRange();
  const scopeKey = useReportCityKey();
  const [rows, setRows] = useState<CustomerVisitRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    crmAnalyticsExt.customerVisits(range)
      .then((r) => { if (!cancelled) setRows(r?.data || []); })
      .catch(() => { if (!cancelled) setRows([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [range.from, range.to, scopeKey]);

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    const list = rows || [];
    return term ? list.filter((r) => r.customer.toLowerCase().includes(term)) : list;
  }, [rows, q]);
  const totalVisits = (rows || []).reduce((s, r) => s + r.visits, 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        title="Customer Visit History"
        description="Field visits grouped by the customer visited — total and completed visits, when last visited, and how many reps."
        compact={narrow}
        actions={
          <button
            onClick={() => downloadCsv('customer-visits.csv', shown.map((r) => ({
              customer: r.customer, visits: r.visits, completed: r.completed, last_visit: r.last_visit || '', reps: r.reps,
            })))}
            disabled={shown.length === 0}
            style={btn}
          >Export CSV</button>
        }
      />

      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search customer"
          style={{ background: 'var(--s2)', border: `1px solid ${T.border}`, borderRadius: 8, color: T.text, padding: '8px 10px', fontSize: 13, minWidth: 200 }} />
      </div>

      {!loading && rows && rows.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
          <Kpi label="Customers visited" value={rows.length.toLocaleString('en-IN')} />
          <Kpi label="Total visits" value={totalVisits.toLocaleString('en-IN')} />
          <Kpi label="Avg visits / customer" value={rows.length ? (totalVisits / rows.length).toFixed(1) : '0'} />
        </div>
      )}

      <section style={card}>
        {loading && !rows ? <Muted>Loading…</Muted>
          : shown.length === 0 ? <Muted>{(rows || []).length === 0 ? 'No field visits in this period.' : 'No match.'}</Muted>
          : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr>
                    <th style={th}>Customer</th>
                    <th style={thNum}>Visits</th>
                    <th style={thNum}>Completed</th>
                    <th style={thNum}>Reps</th>
                    <th style={thNum}>Last visit</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r, i) => (
                    <tr key={(r.account_id || r.customer) + i}>
                      <td style={td}>
                        {r.account_id
                          ? <Link href={`/dashboard/crm/accounts/${r.account_id}`} style={{ color: T.text, fontWeight: 600, textDecoration: 'none' }}>{r.customer}</Link>
                          : <span style={{ fontWeight: 600 }}>{r.customer}</span>}
                      </td>
                      <td style={{ ...tdNum, fontWeight: 700 }}>{r.visits}</td>
                      <td style={tdNum}>{r.completed}</td>
                      <td style={tdNum}>{r.reps}</td>
                      <td style={{ ...tdNum, color: T.dim }}>{fmtDate(r.last_visit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </section>
    </div>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div style={card}>
      <div style={{ fontSize: 10, fontWeight: 700, color: T.dim, textTransform: 'uppercase', letterSpacing: 0.6 }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 800, color: T.text, marginTop: 4 }}>{value}</div>
    </div>
  );
}

function Muted({ children }: { children: React.ReactNode }) {
  return <div style={{ color: T.dim, fontSize: 13, padding: 8 }}>{children}</div>;
}

function fmtDate(s?: string | null): string {
  if (!s) return '—';
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' });
}

const card: React.CSSProperties = { background: T.card, border: `1px solid ${T.border}`, borderRadius: 14, padding: 16 };
const btn: React.CSSProperties = { background: 'var(--s3)', border: `1px solid ${T.border}`, color: T.text, padding: '7px 12px', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' };
const th: React.CSSProperties = { textAlign: 'left', padding: '8px 10px', color: T.dim, fontSize: 11, textTransform: 'uppercase', fontWeight: 700, borderBottom: `1px solid ${T.border}` };
const thNum: React.CSSProperties = { ...th, textAlign: 'right' };
const td: React.CSSProperties = { padding: '9px 10px', color: T.text, borderBottom: `1px solid ${T.border}` };
const tdNum: React.CSSProperties = { ...td, textAlign: 'right' };
