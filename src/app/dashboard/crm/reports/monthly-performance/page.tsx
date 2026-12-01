'use client';
import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { PageHeader, T, useIsCompact } from '../../../../../components/ui';
import { usePageTitle } from '../../../../../lib/pageTitle';
import { useReportCityKey } from '../../../../../components/crm/reports/ReportFilters';
import { crmAnalytics, crmPipelines } from '../../../../../lib/crmApi';
import { crmAnalyticsExt, crmAnalyticsPlus, type LeadTemperatureRow, type CustomerVisitRow } from '../../../../../lib/crmAnalyticsExtApi';
import type { AnalyticsSummary, Pipeline } from '../../../../../types/crm';

// Sales Monthly performance dashboard — one KPI page for a chosen month,
// stitching the dashboard-summary, lead-temperature, customer-visits and
// follow-up-compliance endpoints. "Quotations" = deals that reached the
// Proposal stage of the default pipeline. City-scoped via useReportCityKey.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function istMonth(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).format(new Date());
}
function shiftMonth(ym: string, d: number): string {
  const [y, m] = ym.split('-').map(Number);
  const t = y * 12 + (m - 1) + d;
  return `${String(Math.floor(t / 12)).padStart(4, '0')}-${String((t % 12) + 1).padStart(2, '0')}`;
}
function monthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return m >= 1 && m <= 12 ? `${MONTHS[m - 1]} ${y}` : ym;
}
function monthRange(ym: string): { from: string; to: string } {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const p = (n: number) => String(n).padStart(2, '0');
  return { from: `${y}-${p(m)}-01`, to: `${y}-${p(m)}-${p(last)}` };
}
function inr(n: number | null | undefined): string {
  const v = Number(n || 0);
  if (!v) return '₹0';
  if (v >= 1e7) return `₹${(v / 1e7).toFixed(2)}Cr`;
  if (v >= 1e5) return `₹${(v / 1e5).toFixed(2)}L`;
  if (v >= 1e3) return `₹${(v / 1e3).toFixed(1)}K`;
  return `₹${Math.round(v)}`;
}

export default function MonthlyPerformancePage() {
  usePageTitle('Monthly Performance');
  const narrow = useIsCompact(900);
  const cityKey = useReportCityKey();
  const maxMonth = istMonth();
  const [month, setMonth] = useState<string>(() => istMonth());
  const [loading, setLoading] = useState(true);

  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [temp, setTemp] = useState<LeadTemperatureRow[]>([]);
  const [visits, setVisits] = useState<CustomerVisitRow[]>([]);
  const [followPending, setFollowPending] = useState<number | null>(null);
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const range = monthRange(month);
    (async () => {
      const [s, t, v, f, p] = await Promise.allSettled([
        crmAnalytics.dashboardSummary(range),
        crmAnalyticsExt.leadTemperature(range),
        crmAnalyticsExt.customerVisits(range),
        crmAnalyticsPlus.followupCompliance(range),
        crmPipelines.list(),
      ]);
      if (cancelled) return;
      setSummary(s.status === 'fulfilled' ? (s.value?.data ?? null) : null);
      setTemp(t.status === 'fulfilled' ? (t.value?.data ?? []) : []);
      setVisits(v.status === 'fulfilled' ? (v.value?.data ?? []) : []);
      setFollowPending(f.status === 'fulfilled' ? ((f.value?.totals?.overdue ?? 0) + (f.value?.totals?.upcoming ?? 0)) : null);
      setPipelines(p.status === 'fulfilled' ? (((p.value as any)?.data ?? p.value) as Pipeline[]) || [] : []);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [month, cityKey]);

  const tempBy = useMemo(() => Object.fromEntries(temp.map((r) => [r.temperature, r])), [temp]) as Record<string, LeadTemperatureRow>;
  const totalVisits = visits.reduce((s, r) => s + r.visits, 0);

  // Quotations = deals currently in or past the Proposal stage of the default pipeline.
  const quotations = useMemo(() => {
    const def = pipelines.find((p) => p.is_default) || pipelines[0];
    const stages = (def?.stages || []).slice().sort((a, b) => a.position - b.position);
    const proposal = stages.find((s) => /propos|quot/i.test(s.name));
    if (!proposal || !summary?.by_stage) return null;
    const names = new Set(stages.filter((s) => s.position >= proposal.position && s.stage_type !== 'lost').map((s) => s.name));
    return summary.by_stage.filter((b) => names.has(b.stage)).reduce((s, b) => s + b.count, 0);
  }, [pipelines, summary]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        title="Sales Monthly Performance"
        description="Field activity and sales conversion for the month — visits, leads, lead temperature, quotations, conversions, revenue and pending follow-ups."
        compact={narrow}
      />

      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <button onClick={() => setMonth(shiftMonth(month, -1))} style={iconBtn} aria-label="Previous month"><ChevronLeft size={18} /></button>
        <div style={{ fontSize: 16, fontWeight: 700, color: T.text, minWidth: 110, textAlign: 'center' }}>{monthLabel(month)}</div>
        <button onClick={() => { const n = shiftMonth(month, 1); if (n <= maxMonth) setMonth(n); }} disabled={month >= maxMonth} style={{ ...iconBtn, opacity: month >= maxMonth ? 0.4 : 1 }} aria-label="Next month"><ChevronRight size={18} /></button>
        {loading && <span style={{ fontSize: 12, color: T.dim }}>Loading…</span>}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
        <Tile label="Total field visits" value={totalVisits.toLocaleString('en-IN')} />
        <Tile label="Customers approached" value={visits.length.toLocaleString('en-IN')} sub="distinct customers visited" />
        <Tile label="Leads generated" value={(summary?.new_leads_30d ?? 0).toLocaleString('en-IN')} />
        <Tile label="Quotations requested" value={quotations == null ? '—' : quotations.toLocaleString('en-IN')} sub="reached Proposal stage" />
        <Tile label="Sales converted" value={(summary?.won_deals_30d ?? 0).toLocaleString('en-IN')} strong />
        <Tile label="Revenue generated" value={inr(summary?.won_revenue_30d)} strong />
        <Tile label="Follow-ups pending" value={followPending == null ? '—' : followPending.toLocaleString('en-IN')} sub="overdue + upcoming" />
        <Tile label="Sales conversion %" value={`${(summary?.conversion_rate ?? 0)}%`} />
      </div>

      <section style={card}>
        <div style={{ fontSize: 13, fontWeight: 700, color: T.text, marginBottom: 12 }}>Hot / Warm / Cold leads</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
          {(['Hot', 'Warm', 'Cold'] as const).map((k) => {
            const tone = k === 'Hot' ? '#ef4444' : k === 'Warm' ? '#f59e0b' : '#3b82f6';
            const r = tempBy[k];
            return (
              <div key={k} style={{ background: 'var(--s3)', border: `1px solid ${T.border}`, borderRadius: 10, padding: 12, borderLeft: `3px solid ${tone}` }}>
                <div style={{ fontSize: 10, fontWeight: 800, color: tone, textTransform: 'uppercase', letterSpacing: 0.6 }}>{k}</div>
                <div style={{ fontSize: 20, fontWeight: 800, color: T.text, marginTop: 3 }}>{(r?.total ?? 0).toLocaleString('en-IN')}</div>
                <div style={{ fontSize: 11, color: T.dim }}>{r?.share ?? 0}% · {r?.rate ?? 0}% conv.</div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function Tile({ label, value, sub, strong }: { label: string; value: string; sub?: string; strong?: boolean }) {
  return (
    <div style={card}>
      <div style={{ fontSize: 10, fontWeight: 700, color: T.dim, textTransform: 'uppercase', letterSpacing: 0.6 }}>{label}</div>
      <div style={{ fontSize: strong ? 26 : 22, fontWeight: 800, color: T.text, marginTop: 4 }}>{value}</div>
      {sub && <div style={{ fontSize: 11, color: T.dim, marginTop: 2 }}>{sub}</div>}
    </div>
  );
}

const card: React.CSSProperties = { background: T.card, border: `1px solid ${T.border}`, borderRadius: 14, padding: 16 };
const iconBtn: React.CSSProperties = { background: 'var(--s3)', border: `1px solid ${T.border}`, color: T.text, borderRadius: 8, padding: 6, cursor: 'pointer', display: 'inline-flex', alignItems: 'center' };
