'use client';
/**
 * Daily sales incentive (CRM → unit-slab plans).
 *
 * One day at a time, because the plan is a daily one: reaching a slab re-prices
 * every unit sold THAT day, so a weekly or monthly roll-up of this page would
 * be a sum of days, never a bigger slab.
 *
 * Data: GET /api/v1/incentives/sales/team (one row per person the caller may
 * see) and /plans (the rate tables in force). Both are derived from won deals
 * on read, so a cancelled deal drops out of the figure by itself — what you see
 * is always what the deals currently say.
 *
 * A manager sees themselves plus their direct reports; an admin sees the whole
 * client; a rep has no access here and reads their own figure in the app. That
 * is the server's org-role data_scope rule, not something re-decided here.
 */
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../../../lib/api';
import { useClient } from '../../../../context/ClientContext';
import { usePageTitle } from '../../../../lib/pageTitle';
import { Card, EmptyState, Input, PageHeader, T, Badge, useIsCompact, IconButton } from '../../../../components/ui';
import { RefreshCw } from 'lucide-react';

interface Slab { minQty: number; maxQty: number | null; ratePerUnit: number }
interface Plan {
  id: string; name: string; kind: 'direct' | 'referral';
  unit_label: string; slabs: Slab[]; effective_from: string; applies_to_me: boolean;
}
interface Outcome {
  qty: number; ratePerUnit: number; amount: number;
  zeroReason?: 'no_sales' | 'below_first_slab' | 'no_plan';
}
interface ReferralLine extends Outcome { userId: string; name: string | null }
interface Row {
  user_id: string; name: string | null; employee_id: string | null;
  data_scope: string | null; units: number;
  direct: Outcome;
  referral: { lines: ReferralLine[]; total: number } | null;
  total: number;
}
interface TeamResponse {
  date: string; unit_label?: string; rows: Row[];
  totals: { direct: number; referral: number; total: number };
  undated_won_deals?: number; noPlan: boolean;
}

/** IST today as YYYY-MM-DD — the server works in IST, so the picker must too. */
function istToday(): string {
  const d = new Date(Date.now() + 330 * 60000);
  return d.toISOString().slice(0, 10);
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/** "2–4", "10+" */
const slabRange = (s: Slab) => (s.maxQty == null ? `${s.minQty}+` : s.minQty === s.maxQty ? `${s.minQty}` : `${s.minQty}–${s.maxQty}`);

const SCOPE_LABEL: Record<string, string> = { all: 'Head', team: 'Manager', own: 'Rep' };

function why(o: Outcome, unit: string): string | null {
  if (o.amount > 0) return null;
  if (o.zeroReason === 'no_sales') return `No ${unit}s`;
  // The commonest case and the one people query: one sale earns nothing.
  if (o.zeroReason === 'below_first_slab') return `${o.qty} ${unit}${o.qty === 1 ? '' : 's'} — below the first slab`;
  if (o.zeroReason === 'no_plan') return 'No plan';
  return null;
}

/** The rate table, rendered from the plan so a change in the database shows here. */
function SlabTable({ plan, compact }: { plan: Plan; compact: boolean }) {
  return (
    <Card padding={compact ? 14 : 18} style={{ minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
        <div style={{ fontWeight: 650, fontSize: 14, color: T.text }}>{plan.name}</div>
        <Badge tone={plan.kind === 'direct' ? 'info' : 'neutral'}>
          {plan.kind === 'direct' ? 'Own sales' : 'Team referral'}
        </Badge>
      </div>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
        <thead>
          <tr style={{ textAlign: 'left', color: T.mute, fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            <th style={{ padding: '6px 8px 6px 0', fontWeight: 600 }}>{plan.unit_label}s / day</th>
            <th style={{ padding: '6px 8px', fontWeight: 600, textAlign: 'right' }}>Rate each</th>
            <th style={{ padding: '6px 0 6px 8px', fontWeight: 600, textAlign: 'right' }}>At the low end</th>
          </tr>
        </thead>
        <tbody>
          {plan.slabs
            .slice()
            .sort((a, b) => a.minQty - b.minQty)
            .map((s) => (
              <tr key={`${s.minQty}-${s.maxQty ?? 'up'}`} style={{ borderTop: `1px solid ${T.rule}` }}>
                <td style={{ padding: '7px 8px 7px 0', fontFamily: T.mono }}>{slabRange(s)}</td>
                <td style={{ padding: '7px 8px', textAlign: 'right', fontFamily: T.mono }}>{inr(s.ratePerUnit)}</td>
                <td style={{ padding: '7px 0 7px 8px', textAlign: 'right', fontFamily: T.mono, color: T.dim }}>
                  {inr(s.ratePerUnit * s.minQty)}
                </td>
              </tr>
            ))}
        </tbody>
      </table>
      <div style={{ marginTop: 10, fontSize: 11.5, color: T.mute, lineHeight: 1.5 }}>
        The slab reached re-prices the whole day — at {plan.slabs.length ? Math.min(...plan.slabs.map((s) => s.minQty)) : 2}{' '}
        {plan.unit_label}s every {plan.unit_label} pays the new rate, not just the last one.
        {plan.kind === 'referral' && ' Rated on each report’s own daily count, never on the team total.'}
      </div>
    </Card>
  );
}

export default function IncentivesPage() {
  usePageTitle('Daily incentive');
  const compact = useIsCompact();
  const { selectedClientId } = useClient();

  const [date, setDate] = useState(istToday());
  const [data, setData] = useState<TeamResponse | null>(null);
  const [plans, setPlans] = useState<{ direct: Plan | null; referral: Plan | null } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openRow, setOpenRow] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [teamRes, planRes] = await Promise.allSettled([
        api.getTeamSalesIncentive(date),
        api.getSalesIncentivePlans(date),
      ]);
      if (teamRes.status === 'fulfilled') {
        setData((teamRes.value?.data ?? teamRes.value) as TeamResponse);
      } else {
        setError((teamRes.reason as Error)?.message || 'Could not load the day');
        setData(null);
      }
      if (planRes.status === 'fulfilled') {
        const p = (planRes.value?.data ?? planRes.value) as { direct: Plan | null; referral: Plan | null };
        setPlans(p);
      }
    } finally {
      setLoading(false);
    }
    // selectedClientId is in the deps because the API attaches X-Client-Id from
    // the global picker: switching tenant must refetch, not leave the previous
    // client's day on screen.
  }, [date, selectedClientId]);

  useEffect(() => { void load(); }, [load]);

  const unit = data?.unit_label || plans?.direct?.unit_label || 'package';
  const rows = data?.rows ?? [];
  const earners = useMemo(() => rows.filter((r) => r.total > 0).length, [rows]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, minWidth: 0 }}>
      <PageHeader
        icon="analytics"
        eyebrow="CRM"
        title="Daily incentive"
        description={`What each person earned on ${unit}s won on the selected day.`}
        compact={compact}
        actions={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <Input
              type="date"
              value={date}
              max={istToday()}
              onChange={(e) => setDate(e.target.value)}
              style={{ width: 160 }}
              aria-label="Day"
            />
            <IconButton label={loading ? 'Loading…' : 'Refresh'} onClick={() => void load()} disabled={loading} style={{ border: '1px solid var(--border)' }}>
              <RefreshCw size={15} strokeWidth={1.8} />
            </IconButton>
          </div>
        }
      />

      {error && (
        <Card padding={14} style={{ borderColor: T.red, background: T.redWash }}>
          <div style={{ fontSize: 13, color: T.text }}>{error}</div>
        </Card>
      )}

      {!loading && data?.noPlan && (
        <EmptyState
          title="No incentive plan for this client"
          description="A plan is a row in incentive_slab_plans — once one is active, this page fills in by itself. Nothing is hard-coded per client."
        />
      )}

      {!loading && !data?.noPlan && (
        <>
          {/* Totals first: the figure a manager actually came for. */}
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: compact ? '1fr' : 'repeat(4, minmax(0, 1fr))' }}>
            {[
              { label: 'Payable for the day', value: inr(data?.totals.total ?? 0), strong: true },
              { label: 'Own sales', value: inr(data?.totals.direct ?? 0) },
              { label: 'Team referral', value: inr(data?.totals.referral ?? 0) },
              { label: 'People who earned', value: `${earners} of ${rows.length}` },
            ].map((t) => (
              <Card key={t.label} padding={16}>
                <div style={{ fontSize: 11.5, color: T.mute, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{t.label}</div>
                <div style={{ marginTop: 6, fontSize: t.strong ? 26 : 22, fontWeight: 700, fontFamily: T.mono, color: T.text }}>
                  {t.value}
                </div>
              </Card>
            ))}
          </div>

          {/* A won deal with no close date cannot be placed on a day, so say so
              rather than quietly under-reporting the total above. */}
          {!!data?.undated_won_deals && (
            <Card padding={14} style={{ borderColor: T.warn, background: T.warnWash }}>
              <div style={{ fontSize: 13, color: T.text }}>
                {data.undated_won_deals} won deal{data.undated_won_deals === 1 ? '' : 's'} {data.undated_won_deals === 1 ? 'has' : 'have'} no close date,
                so {data.undated_won_deals === 1 ? 'it is' : 'they are'} not counted on any day. Set the close date on the deal to include {data.undated_won_deals === 1 ? 'it' : 'them'}.
              </div>
            </Card>
          )}

          {rows.length === 0 ? (
            <EmptyState title="Nobody in view for this day" description="No one you can see has a deal won on this date." />
          ) : (
            <Card padding={0} style={{ overflow: 'hidden' }}>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 620 }}>
                  <thead>
                    <tr style={{ textAlign: 'left', color: T.mute, fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.04em', background: T.raised }}>
                      <th style={{ padding: '10px 14px', fontWeight: 600 }}>Person</th>
                      <th style={{ padding: '10px 14px', fontWeight: 600, textAlign: 'right' }}>{unit}s</th>
                      <th style={{ padding: '10px 14px', fontWeight: 600, textAlign: 'right' }}>Rate</th>
                      <th style={{ padding: '10px 14px', fontWeight: 600, textAlign: 'right' }}>Own</th>
                      <th style={{ padding: '10px 14px', fontWeight: 600, textAlign: 'right' }}>Referral</th>
                      <th style={{ padding: '10px 14px', fontWeight: 600, textAlign: 'right' }}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const open = openRow === r.user_id;
                      const hasTeam = !!r.referral && r.referral.lines.length > 0;
                      const note = why(r.direct, unit);
                      return (
                        <Fragment key={r.user_id}>
                          <tr
                            style={{ borderTop: `1px solid ${T.rule}`, cursor: hasTeam ? 'pointer' : 'default' }}
                            onClick={() => hasTeam && setOpenRow(open ? null : r.user_id)}
                          >
                            <td style={{ padding: '11px 14px', minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <span style={{ fontWeight: 600, color: T.text }}>{r.name || '—'}</span>
                                {r.data_scope && SCOPE_LABEL[r.data_scope] && (
                                  <Badge tone="neutral">{SCOPE_LABEL[r.data_scope]}</Badge>
                                )}
                                {hasTeam && (
                                  <span style={{ fontSize: 11.5, color: T.mute }}>
                                    {open ? '▾' : '▸'} {r.referral!.lines.length} report{r.referral!.lines.length === 1 ? '' : 's'}
                                  </span>
                                )}
                              </div>
                              {note && <div style={{ fontSize: 11.5, color: T.mute, marginTop: 2 }}>{note}</div>}
                            </td>
                            <td style={{ padding: '11px 14px', textAlign: 'right', fontFamily: T.mono }}>{r.units}</td>
                            <td style={{ padding: '11px 14px', textAlign: 'right', fontFamily: T.mono, color: T.dim }}>
                              {r.direct.ratePerUnit ? inr(r.direct.ratePerUnit) : '—'}
                            </td>
                            <td style={{ padding: '11px 14px', textAlign: 'right', fontFamily: T.mono }}>{inr(r.direct.amount)}</td>
                            <td style={{ padding: '11px 14px', textAlign: 'right', fontFamily: T.mono }}>
                              {r.referral ? inr(r.referral.total) : <span style={{ color: T.mute }}>—</span>}
                            </td>
                            <td style={{ padding: '11px 14px', textAlign: 'right', fontFamily: T.mono, fontWeight: 700, color: T.text }}>
                              {inr(r.total)}
                            </td>
                          </tr>
                          {open && hasTeam && (
                            <tr style={{ background: T.raised }}>
                              <td colSpan={6} style={{ padding: '4px 14px 12px' }}>
                                <div style={{ fontSize: 11.5, color: T.mute, margin: '8px 0 6px' }}>
                                  Referral is rated on each report&apos;s own daily count
                                </div>
                                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
                                  <tbody>
                                    {r.referral!.lines.map((l) => (
                                      <tr key={l.userId} style={{ borderTop: `1px solid ${T.border}` }}>
                                        <td style={{ padding: '7px 0' }}>{l.name || '—'}</td>
                                        <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: T.mono }}>
                                          {l.qty} {unit}{l.qty === 1 ? '' : 's'}
                                        </td>
                                        <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: T.mono, color: T.dim }}>
                                          {l.ratePerUnit ? `${inr(l.ratePerUnit)} each` : why(l, unit)}
                                        </td>
                                        <td style={{ padding: '7px 0', textAlign: 'right', fontFamily: T.mono, fontWeight: 600 }}>
                                          {inr(l.amount)}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {(plans?.direct || plans?.referral) && (
            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: compact ? '1fr' : 'repeat(2, minmax(0, 1fr))' }}>
              {plans?.direct && <SlabTable plan={plans.direct} compact={compact} />}
              {plans?.referral && <SlabTable plan={plans.referral} compact={compact} />}
            </div>
          )}

          <div style={{ fontSize: 11.5, color: T.mute, lineHeight: 1.6 }}>
            Counted from deals won on this date, so a cancelled or refunded deal stops counting as soon as it leaves
            the Won stage — including dropping the day back to a lower slab.
          </div>
        </>
      )}
    </div>
  );
}
