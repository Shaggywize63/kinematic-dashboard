'use client';
// Profit & Loss (actuals): revenue − expenses from the books, by month / quarter / year, with a
// by-category expense breakdown. Links to the Projection & Growth Plan (forward 12-month P&L) and the
// ARR valuation, which share the same revenue/expense basis.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Button, Card, Segmented, Select, T, useIsCompact } from '../../../../../components/ui';
import { FinancePage, Stat, errMsg } from '../../../../../components/finance/ui';
import { financeApi, type PnlData, type PnlGrain, type ProjectionData } from '../../../../../lib/financeApi';
import { num } from '../../../../../lib/financeFormat';
import { getStoredUser } from '../../../../../lib/auth';
import { isMasterAdmin } from '../../../../../lib/clientFeatures';

const PnlActualsChart = dynamic(
  () => import('../../../../../components/finance/ProjectionCharts').then((m) => m.PnlActualsChart),
  { ssr: false, loading: () => <div style={{ height: 300, display: 'grid', placeItems: 'center', color: T.dim, fontSize: 13 }}>Loading chart…</div> },
) as unknown as React.ComponentType<{ rows: PnlData['rows']; compact?: boolean }>;

const rs = (n: unknown) => `₹${Math.round(num(n)).toLocaleString('en-IN')}`;
const titleCase = (s: string) => s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const th: React.CSSProperties = { padding: '9px 12px', fontSize: 11.5, fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase', color: T.mute, borderBottom: `1px solid ${T.border}`, textAlign: 'left', whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '9px 12px', fontSize: 13, color: T.text, borderBottom: `1px solid ${T.border}`, fontVariantNumeric: 'tabular-nums' };
const right = { textAlign: 'right' as const };

function CardTitle({ children, hint, right: r }: { children: React.ReactNode; hint?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
      <div>
        <h2 style={{ margin: 0, fontFamily: T.heading, fontSize: 15, fontWeight: 700, color: T.text }}>{children}</h2>
        {hint && <div style={{ fontSize: 12.5, color: T.mute, marginTop: 3, maxWidth: 760, lineHeight: 1.45 }}>{hint}</div>}
      </div>
      {r}
    </div>
  );
}

export default function FinancePnlPage() {
  const narrow = useIsCompact(900);
  const router = useRouter();
  // Master-admin only, like the Projection report: this is the owner's whole-company P&L. The backend
  // enforces the same rule (GET /reports/pnl is master-only); this guard keeps a client off the screen.
  const [access, setAccess] = useState<'checking' | 'allowed' | 'denied'>('checking');
  useEffect(() => {
    const ok = isMasterAdmin(getStoredUser() as Parameters<typeof isMasterAdmin>[0]);
    setAccess(ok ? 'allowed' : 'denied');
    if (!ok) router.replace('/dashboard/finance/reports');
  }, [router]);

  const [grain, setGrain] = useState<PnlGrain>('month');
  const [period, setPeriod] = useState<'this_fy' | 'last_fy'>('this_fy');
  const [data, setData] = useState<PnlData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [reload, setReload] = useState(0);

  // Linked context: the forward 12-month P&L (growth plan) and the ARR valuation, from the projection.
  const [proj, setProj] = useState<ProjectionData | null>(null);
  const [multiple, setMultiple] = useState(4);
  useEffect(() => {
    try { const v = Number(window.localStorage.getItem('kinematic_valuation_multiple')); if (Number.isFinite(v) && v > 0) setMultiple(v); } catch { /* private mode */ }
  }, []);

  useEffect(() => {
    if (access !== 'allowed') return;
    let off = false;
    setBusy(true); setError(null);
    financeApi.reports.pnl({ grain, ...(grain !== 'year' ? { period } : {}) })
      .then((r) => { if (!off) setData(r.data); })
      .catch((e) => { if (!off) setError(errMsg(e, 'Could not build the P&L')); })
      .finally(() => { if (!off) setBusy(false); });
    return () => { off = true; };
  }, [grain, period, reload, access]);

  useEffect(() => {
    if (access !== 'allowed') return;
    let off = false;
    financeApi.reports.projection().then((r) => { if (!off) setProj(r.data); }).catch(() => undefined);
    return () => { off = true; };
  }, [access]);

  const retry = useCallback(() => setReload((n) => n + 1), []);
  const catTotal = useMemo(() => (data?.by_category ?? []).reduce((x, c) => x + c.amount, 0), [data]);

  if (access !== 'allowed') {
    return (
      <FinancePage title="Profit & Loss" description="Revenue, expenses and profit from your books">
        <div style={{ padding: 24, color: T.dim }}>{access === 'checking' ? 'Checking access…' : 'This report is not available for your account.'}</div>
      </FinancePage>
    );
  }

  const arr = proj ? num(proj.summary.arr) : 0;
  const valuation = arr * multiple;
  const forwardNet = proj ? num(proj.growth.plans.base.pnl.net) : 0;

  return (
    <FinancePage title="Profit & Loss" description="Revenue, expenses and profit from your books — by month, quarter or year"
      actions={<Button href="/dashboard/finance/reports">All reports</Button>}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <Segmented value={grain} onChange={(v) => setGrain(v as PnlGrain)} options={[{ value: 'month', label: 'Monthly' }, { value: 'quarter', label: 'Quarterly' }, { value: 'year', label: 'Yearly' }]} />
          {grain !== 'year' && (
            <Select aria-label="Period" value={period} onChange={(e) => setPeriod(e.target.value as 'this_fy' | 'last_fy')} style={{ width: 170 }}>
              <option value="this_fy">This fiscal year</option>
              <option value="last_fy">Last fiscal year</option>
            </Select>
          )}
        </div>
        <span style={{ fontSize: 12.5, color: T.mute }}>
          {data ? `${data.period.label}` : ''} · Revenue is before GST; expenses are net of reclaimable GST (ITC){busy ? ' …' : ''}.
        </span>
      </div>

      {error && !data ? (
        <Card padding={32} style={{ textAlign: 'center' }}>
          <div role="alert" style={{ color: T.red, fontSize: 14, marginBottom: 12 }}>{error}</div>
          <Button onClick={retry}>Try again</Button>
        </Card>
      ) : !data ? (
        <Card padding={32} style={{ textAlign: 'center', color: T.mute, fontSize: 14 }}>Building the P&L…</Card>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18, opacity: busy ? 0.6 : 1, transition: 'opacity .15s ease' }} aria-busy={busy}>
          {error && <div role="alert" style={{ fontSize: 13, color: T.red }}>{error} <button type="button" onClick={retry} style={{ border: 0, background: 'transparent', color: T.info, cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, fontWeight: 600 }}>Retry</button></div>}

          <Card>
            <div style={{ display: 'grid', gridTemplateColumns: narrow ? '1fr 1fr' : 'repeat(4, minmax(0, 1fr))', gap: 18 }}>
              <Stat label="Revenue" value={rs(data.totals.revenue)} tone="info" hint="Invoiced sales, before GST" />
              <Stat label="Expenses" value={rs(data.totals.expenses)} tone="warn" hint="Bills + claims, net of ITC" />
              <Stat label="Net profit / (loss)" value={rs(data.totals.net)} tone={data.totals.net >= 0 ? 'ok' : 'red'} hint={`${data.period.label}`} />
              <Stat label="Net margin" value={`${data.totals.margin}%`} tone={data.totals.net >= 0 ? 'ok' : 'red'} hint="Net ÷ revenue" />
            </div>
          </Card>

          <Card>
            <CardTitle hint="Revenue and expenses for each period, with the net profit or loss line.">Revenue, expenses & profit</CardTitle>
            <PnlActualsChart rows={data.rows} compact={narrow} />
          </Card>

          <Card padding={0} style={{ overflow: 'hidden' }}>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 560 }}>
                <thead><tr>
                  <th style={th}>Period</th>
                  <th style={{ ...th, ...right }}>Revenue</th>
                  <th style={{ ...th, ...right }}>Expenses</th>
                  <th style={{ ...th, ...right }}>Net</th>
                  <th style={{ ...th, ...right }}>Margin</th>
                </tr></thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={r.key}>
                      <td style={{ ...td, fontWeight: 600 }}>{r.label}</td>
                      <td style={{ ...td, ...right }}>{rs(r.revenue)}</td>
                      <td style={{ ...td, ...right }}>{rs(r.expenses)}</td>
                      <td style={{ ...td, ...right, color: r.net < 0 ? T.red : T.text, fontWeight: 600 }}>{rs(r.net)}</td>
                      <td style={{ ...td, ...right, color: T.mute }}>{r.margin}%</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot><tr>
                  <td style={{ ...td, fontWeight: 700, borderBottom: 'none' }}>Total</td>
                  <td style={{ ...td, ...right, fontWeight: 700, borderBottom: 'none' }}>{rs(data.totals.revenue)}</td>
                  <td style={{ ...td, ...right, fontWeight: 700, borderBottom: 'none' }}>{rs(data.totals.expenses)}</td>
                  <td style={{ ...td, ...right, fontWeight: 700, borderBottom: 'none', color: data.totals.net < 0 ? T.red : T.text }}>{rs(data.totals.net)}</td>
                  <td style={{ ...td, ...right, fontWeight: 700, borderBottom: 'none', color: T.mute }}>{data.totals.margin}%</td>
                </tr></tfoot>
              </table>
            </div>
          </Card>

          <div style={{ display: 'grid', gridTemplateColumns: narrow ? '1fr' : '1fr 1fr', gap: 18 }}>
            <Card>
              <CardTitle hint="Where the money went, over this range — highest first.">Expenses by category</CardTitle>
              {data.by_category.length === 0 ? (
                <div style={{ fontSize: 13.5, color: T.dim }}>No expenses recorded in this range.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {data.by_category.map((c) => {
                    const pct = catTotal > 0 ? Math.round((c.amount / catTotal) * 100) : 0;
                    return (
                      <div key={c.category}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13, marginBottom: 4 }}>
                          <span style={{ color: T.text }}>{titleCase(c.category)}</span>
                          <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{rs(c.amount)} <span style={{ color: T.mute, fontWeight: 400 }}>· {pct}%</span></strong>
                        </div>
                        <div style={{ height: 6, borderRadius: 3, background: 'var(--s3)', overflow: 'hidden' }}>
                          <div style={{ width: `${pct}%`, height: '100%', background: T.warn }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>

            <Card>
              <CardTitle hint="This P&L shares its revenue and expense basis with your forward plan and company valuation.">Linked to your plan</CardTitle>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'baseline' }}>
                  <div>
                    <div style={{ fontSize: 12.5, color: T.mute }}>Forward 12-month P&L (base case)</div>
                    <div style={{ fontSize: 20, fontWeight: 700, color: forwardNet >= 0 ? T.ok : T.red, fontVariantNumeric: 'tabular-nums' }}>{proj ? rs(forwardNet) : '—'}</div>
                  </div>
                  <Link href="/dashboard/finance/reports/projection" style={{ color: T.info, fontWeight: 600, fontSize: 13, textDecoration: 'none', whiteSpace: 'nowrap' }}>Growth plan →</Link>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'baseline', borderTop: `1px solid ${T.border}`, paddingTop: 12 }}>
                  <div>
                    <div style={{ fontSize: 12.5, color: T.mute }}>Company valuation ({multiple}× ARR)</div>
                    <div style={{ fontSize: 20, fontWeight: 700, color: T.text, fontVariantNumeric: 'tabular-nums' }}>{proj ? rs(valuation) : '—'}</div>
                    {proj && <div style={{ fontSize: 11.5, color: T.mute, marginTop: 2 }}>{rs(arr)} ARR</div>}
                  </div>
                  <Link href="/dashboard/finance/reports/projection" style={{ color: T.info, fontWeight: 600, fontSize: 13, textDecoration: 'none', whiteSpace: 'nowrap' }}>Valuation →</Link>
                </div>
              </div>
            </Card>
          </div>
        </div>
      )}
    </FinancePage>
  );
}
