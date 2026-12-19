'use client';
import { useEffect, useMemo, useState } from 'react';
import { PageHeader, T, useIsCompact } from '../../../../../components/ui';
import { usePageTitle } from '../../../../../lib/pageTitle';
import { useReportCityKey, useReportRange } from '../../../../../components/crm/reports/ReportFilters';
import { crmAnalyticsExt, type LeadTemperatureRow } from '../../../../../lib/crmAnalyticsExtApi';
import { downloadCsv } from '../../../../../lib/exportCsv';

// Hot / Warm / Cold lead analysis. "Temperature" is the lead's AI score grade:
// A = Hot, B = Warm, C/D (and unscored) = Cold. Per bucket: how many leads,
// their share of the total, and how well they convert. Backed by the new
// GET /crm/analytics/lead-temperature endpoint; city-scoped + date-ranged.
const TONE: Record<string, string> = { Hot: '#ef4444', Warm: '#f59e0b', Cold: '#3b82f6' };
const ORDER = ['Hot', 'Warm', 'Cold'];

export default function HotWarmColdPage() {
  usePageTitle('Hot / Warm / Cold');
  const narrow = useIsCompact(900);
  // The window comes from the global CRM date-range picker CrmLayout renders,
  // not from a second From / To pair of this report's own.
  const range = useReportRange();
  const scopeKey = useReportCityKey();
  const [rows, setRows] = useState<LeadTemperatureRow[] | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    crmAnalyticsExt.leadTemperature(range)
      .then((r) => { if (!cancelled) setRows(r?.data || []); })
      .catch(() => { if (!cancelled) setRows([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [range.from, range.to, scopeKey]);

  const ordered = useMemo(
    () => ORDER.map((t) => (rows || []).find((r) => r.temperature === t)).filter(Boolean) as LeadTemperatureRow[],
    [rows],
  );
  const total = ordered.reduce((s, r) => s + r.total, 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        title="Hot / Warm / Cold Leads"
        description="Lead temperature by AI score grade — Hot (A), Warm (B), Cold (C/D) — with each bucket's share and conversion rate."
        compact={narrow}
        actions={
          <button
            onClick={() => downloadCsv('hot-warm-cold.csv', ordered.map((r) => ({
              temperature: r.temperature, leads: r.total, share_pct: r.share, converted: r.converted, conversion_pct: r.rate,
            })))}
            disabled={ordered.length === 0}
            style={btn}
          >Export CSV</button>
        }
      />


      {loading && !rows ? <Muted>Loading…</Muted>
        : ordered.length === 0 || total === 0 ? <Muted>No leads in this period.</Muted>
        : (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
              {ordered.map((r) => (
                <div key={r.temperature} style={{ ...card, borderTop: `3px solid ${TONE[r.temperature]}` }}>
                  <div style={{ fontSize: 11, fontWeight: 800, color: TONE[r.temperature], textTransform: 'uppercase', letterSpacing: 0.6 }}>{r.temperature}</div>
                  <div style={{ fontSize: 26, fontWeight: 800, color: T.text, marginTop: 4 }}>{r.total.toLocaleString('en-IN')}</div>
                  <div style={{ fontSize: 12, color: T.dim, marginTop: 2 }}>{r.share}% of leads · {r.rate}% converted</div>
                </div>
              ))}
            </div>

            <section style={card}>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr>
                      <th style={th}>Temperature</th>
                      <th style={thNum}>Leads</th>
                      <th style={thNum}>Share</th>
                      <th style={thNum}>Converted</th>
                      <th style={thNum}>Conversion %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ordered.map((r) => (
                      <tr key={r.temperature}>
                        <td style={td}>
                          <span style={{ display: 'inline-block', width: 9, height: 9, borderRadius: 999, background: TONE[r.temperature], marginRight: 8 }} />
                          {r.temperature}
                        </td>
                        <td style={tdNum}>{r.total.toLocaleString('en-IN')}</td>
                        <td style={tdNum}>{r.share}%</td>
                        <td style={tdNum}>{r.converted.toLocaleString('en-IN')}</td>
                        <td style={{ ...tdNum, fontWeight: 700 }}>{r.rate}%</td>
                      </tr>
                    ))}
                    <tr>
                      <td style={{ ...td, fontWeight: 700 }}>Total</td>
                      <td style={{ ...tdNum, fontWeight: 700 }}>{total.toLocaleString('en-IN')}</td>
                      <td style={tdNum}>100%</td>
                      <td style={{ ...tdNum, fontWeight: 700 }}>{ordered.reduce((s, r) => s + r.converted, 0).toLocaleString('en-IN')}</td>
                      <td style={tdNum}>—</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
    </div>
  );
}

function Muted({ children }: { children: React.ReactNode }) {
  return <div style={{ color: T.dim, fontSize: 13, padding: 8 }}>{children}</div>;
}

const card: React.CSSProperties = { background: T.card, border: `1px solid ${T.border}`, borderRadius: 14, padding: 16 };
const btn: React.CSSProperties = { background: 'var(--s3)', border: `1px solid ${T.border}`, color: T.text, padding: '7px 12px', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' };
const th: React.CSSProperties = { textAlign: 'left', padding: '8px 10px', color: T.dim, fontSize: 11, textTransform: 'uppercase', fontWeight: 700, borderBottom: `1px solid ${T.border}` };
const thNum: React.CSSProperties = { ...th, textAlign: 'right' };
const td: React.CSSProperties = { padding: '9px 10px', color: T.text, borderBottom: `1px solid ${T.border}` };
const tdNum: React.CSSProperties = { ...td, textAlign: 'right' };
