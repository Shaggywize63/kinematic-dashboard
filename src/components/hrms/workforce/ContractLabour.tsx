'use client';
// Contract labour: proof that contractors paid wages and deposited PF and ESI. The principal employer carries the risk if
// they did not, so every number here comes with the proof or the check behind it. Advice is advisory; a person decides.
//
// Sample mode runs on data kept in this browser. In live mode (phase 16) the contractors, workers, invoices, proofs and
// the invoice decisions are read from, and saved to, the server (GET /contract/bootstrap plus the contractor / worker /
// proof / decision endpoints). Nothing is seeded there — a contractor is a real company with a real licence number and
// a proof is a real document someone verified — so the page says so when it is empty.
//
// WHAT THE ADVICE IS, IN LIVE MODE. A decision records what the checks advised at the time, and the server computes
// that figure because the "say why you are clearing it" rule is measured against it. So this page asks the server for
// it (GET /contract/assessment) instead of showing its own, and the banner then says what the record will say. The
// detail panel below still reads the local engine, which works from the same data.

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Badge, Button, Card, ConfidenceBadge, EmptyState, HrmsPage, Loading, Note, Stat, StatGrid, T, useIsCompact } from '../ui';
import { Segmented } from '../../ui';
import { useHrmsDb } from '../../../lib/hrms/db';
import { setSource, useLiveStatus } from '../../../lib/hrms/live/store';
import { fmtDate, fmtMonth, inr } from '../../../lib/hrms/format';
import { workforceStore, TODAY, decideInvoice, reopenDecision } from '../../../lib/hrms/workforce/store';
import {
  ensureContractLoaded, liveAssessment, reloadContract, useLiveContractStatus, type ServerAssessment,
} from '../../../lib/hrms/workforce/live/contractSource';
import {
  CONTRACT_MONTHS, assessContractor, portfolio, registrationBlockers, type ContractorMonth,
} from '../../../lib/hrms/workforce/contractEngine';
import { ReasonModal, RiskMeter, Row, muted, report, strong } from './shared';
import ContractorDetail from './ContractorDetail';
import { decisionBadge, licenceBadge } from './contractParts';

export default function ContractLabour() {
  const db = useHrmsDb();
  const wf = workforceStore.use();
  const core = useLiveStatus();
  const cStatus = useLiveContractStatus();
  const live = cStatus.source === 'live';
  const narrow = useIsCompact(900);
  const [month, setMonth] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [asking, setAsking] = useState<null | 'hold' | 'override'>(null);
  const [serverAdvice, setServerAdvice] = useState<ServerAssessment | null>(null);

  useEffect(() => { ensureContractLoaded(); }, [core.source, core.phase, core.inputsVersion]);

  /**
   * Which months the chooser offers. Sample mode has the two the seed covers; live mode has whatever the data covers,
   * because a company's records are not going to stop at the two months a sample was written for.
   */
  const months = useMemo(() => {
    if (!live || !wf) return CONTRACT_MONTHS as string[];
    const seen = new Set<string>();
    for (const i of wf.contract.invoices) seen.add(i.month);
    for (const p of wf.contract.proofs) seen.add(p.month);
    for (const w of wf.contract.workers) for (const m of Object.keys(w.days)) seen.add(m);
    for (const d of wf.contract.decisions) seen.add(d.month);
    return seen.size ? [...seen].sort() : (CONTRACT_MONTHS as string[]);
  }, [live, wf]);
  const shown = month && months.includes(month) ? month : months[months.length - 1]!;

  const rows = useMemo(() => {
    if (!db || !wf) return [] as ContractorMonth[];
    return wf.contract.contractors.map((c) => assessContractor(db, wf.contract, c.id, shown, TODAY)).filter(Boolean) as ContractorMonth[];
  }, [db, wf, shown]);
  const blockers = useMemo(() => (db && wf ? registrationBlockers(db, wf.contract.contractors, TODAY) : []), [db, wf]);
  const selectedId = useMemo(
    () => (pick && rows.some((r) => r.contractor.id === pick) ? pick : rows[0]?.contractor.id),
    [pick, rows],
  );

  // In live mode the advisory a decision will be measured against is the server's, so ask for it. Re-asked whenever
  // the slice changes, because a proof arriving or an invoice being corrected is exactly what changes the answer.
  const slice = wf?.contract;
  useEffect(() => {
    if (!live || !selectedId) { setServerAdvice(null); return undefined; }
    let alive = true;
    void liveAssessment(selectedId, shown).then((r) => { if (alive && r.ok) setServerAdvice(r.assessment); });
    return () => { alive = false; };
  }, [live, selectedId, shown, slice]);

  if (!db || !wf) return <Loading />;

  const loading = live && (cStatus.phase === 'idle' || cStatus.phase === 'loading');
  const notReady = live && cStatus.phase === 'not_ready';
  const errored = live && cStatus.phase === 'error';
  const ready = !live || cStatus.phase === 'ok';
  const blank = live && ready && rows.length === 0;

  const sel = rows.find((r) => r.contractor.id === selectedId);
  const stats = portfolio(rows);

  /** The advice on screen: the server's in live mode, this browser's in sample mode. */
  const fresh = serverAdvice && serverAdvice.contractorId === selectedId && serverAdvice.month === shown ? serverAdvice : null;
  const advice = live && fresh
    ? { advice: fresh.advice, headline: fresh.headline, detail: fresh.detail }
    : sel?.advice;

  const clear = async () => {
    if (!sel || !advice) return;
    if (advice.advice === 'clear') {
      await report(
        decideInvoice({ contractorId: sel.contractor.id, month: shown, decision: 'cleared', reason: '', advisory: 'clear' }),
        `${sel.contractor.name}: ${fmtMonth(shown)} invoice cleared to pay.`,
      );
    } else setAsking('override');
  };

  return (
    <HrmsPage
      eyebrow="HRMS · Contract labour"
      title="Contract labour"
      description={live
        ? 'If a contractor does not pay the minimum wage or deposit PF and ESI, the company that hired them can be asked to pay. This page keeps the proof. Saved on the server.'
        : 'If a contractor does not pay the minimum wage or deposit PF and ESI, the company that hired them can be asked to pay. This page keeps the proof. Sample data, kept in this browser.'}
      actions={(
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <Badge tone={live ? 'info' : 'warn'}>{live ? 'Live' : 'Preview'}</Badge>
          {ready && rows.length > 0 && <Segmented value={shown} onChange={(m) => { setMonth(m); }} options={months.map((m) => ({ value: m, label: fmtMonth(m) }))} />}
        </div>
      )}
    >
      {loading && <div data-testid="contract-loading"><Loading /></div>}

      {notReady && (
        <div data-testid="contract-not-ready">
          <Card>
            <EmptyState title="HRMS storage is not set up yet on the server"
              description="The tables that hold live contract labour have not been created on the server, so there is nothing to load or save yet. The sample data still works."
              action={<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                <Button variant="primary" onClick={() => reloadContract()} style={{ minHeight: 40 }}>Try again</Button>
                <Button onClick={() => setSource('sample')} style={{ minHeight: 40 }}>Use sample data</Button>
              </div>} />
          </Card>
        </div>
      )}

      {errored && (
        <div data-testid="contract-error">
          <Card>
            <EmptyState title="Could not load contract labour"
              description={<span data-testid="contract-error-message">{cStatus.message || 'Could not reach the server.'} Nothing was changed. Try again, or use the sample data meanwhile.</span>}
              action={<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                <Button variant="primary" onClick={() => reloadContract()} style={{ minHeight: 40 }}>Try again</Button>
                <Button onClick={() => setSource('sample')} style={{ minHeight: 40 }}>Use sample data</Button>
              </div>} />
          </Card>
        </div>
      )}

      {blank && (
        <Note tone="info"><span data-testid="contract-blank">
          No contractors yet. Live contract labour starts empty on purpose — a contractor is a real company with a real
          licence number and a proof is a real document someone verified, so none are invented for you. Add a
          contractor to start keeping the proof for a month.
        </span></Note>
      )}

      {ready && blockers.map((b) => (
        <div key={b.entityId} data-testid="clra-blocker" role="alert" style={{ padding: '12px 14px', borderRadius: T.radius.md, background: T.redWash, color: T.red, fontSize: 13.5, lineHeight: 1.55, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
          <span>
            <b>Blocker.</b>{' '}
            {b.kind === 'expired'
              ? <>{b.entityName} holds contract labour registration {b.number}, which ended on {fmtDate(b.validTo)}{b.daysAgo != null ? ` (${b.daysAgo} days ago)` : ''}.</>
              : <>{b.entityName} has no contract labour registration on file.</>}
            {' '}It covers the site where {b.sites.length} {b.sites.length === 1 ? 'contractor works' : 'contractors work'}. Renew it before relying on contractors there.{' '}
            <ConfidenceBadge level="indicative" />
          </span>
          <Button size="sm" href="/dashboard/hrms/organization?tab=entities">Open Organization</Button>
        </div>
      ))}

      {ready && (
        <Note tone="info">
          The legal notes on this page are plain-words summaries, marked <b>Sample, confirm</b>. They are not legal advice and carry no section numbers. Confirm them with your advisor before you rely on them.
        </Note>
      )}

      {ready && !blank && (
      <StatGrid id="hrms-contract-labour-kpis" perRow={4} h={3}>
        <Stat label="Contractors" value={stats.contractors} hint={`${fmtMonth(shown)} invoices ${inr(stats.invoiceTotal)}`} />
        <Stat label="People on attendance" value={stats.workers} hint="Counted from attendance, not from invoices" />
        <Stat label="Proofs not held" value={stats.proofGaps} tone={stats.proofGaps ? 'warn' : 'ok'} hint={`Out of ${rows.length * 6} expected`} />
        <Stat label="High risk" value={stats.high} tone={stats.high ? 'red' : 'ok'} hint={stats.onHold ? `${stats.onHold} invoice${stats.onHold === 1 ? '' : 's'} on hold` : 'No invoice on hold'} />
      </StatGrid>
      )}

      {ready && rows.length > 0 && (
      <div style={{ display: 'grid', gridTemplateColumns: narrow ? '1fr' : 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12 }} role="list" aria-label="Contractors">
        {rows.map((r) => {
          const on = r.contractor.id === selectedId;
          return (
            <button key={r.contractor.id} type="button" role="listitem" aria-pressed={on} data-testid={`contractor-${r.contractor.id}`} onClick={() => setPick(r.contractor.id)}
              style={{ textAlign: 'left', padding: 14, borderRadius: T.radius.lg, border: `${on ? 2 : 1}px solid ${on ? T.info : T.border}`, background: T.card, color: T.text, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
              <span style={{ fontFamily: T.heading, fontWeight: 700, fontSize: 15 }}>{r.contractor.name}</span>
              <span style={muted}>{r.contractor.site}</span>
              <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{licenceBadge(r.contractor)}</span>
              <RiskMeter level={r.risk.level} />
              <span style={{ fontSize: 12.5, color: T.dim }}>
                {r.attendance} on attendance · invoice {inr(r.invoice?.amount)} · {r.proofsHeld} of 6 proofs held
              </span>
              <span>{decisionBadge(r)}</span>
            </button>
          );
        })}
      </div>
      )}

      {ready && sel && advice && (
        <>
          <Row testId="invoice-advice" tone={sel.advice.advice === 'hold' ? 'warn' : sel.advice.advice === 'clear' ? 'ok' : undefined}
            style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '14px 16px' }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontFamily: T.heading, fontWeight: 700, fontSize: 15 }}>
                  {sel.contractor.name}, {fmtMonth(shown)} invoice {inr(sel.invoice?.amount)}
                  {sel.invoice && <span style={{ ...muted, fontWeight: 400 }}> · {sel.invoice.reference}</span>}
                </div>
                <div style={{ fontSize: 13.5, marginTop: 4 }} data-testid="advice-line"><b>{advice?.headline}.</b> {advice?.detail}</div>
              </div>
              <Badge tone="info" mono>Advice only</Badge>
            </div>
            {sel.decision ? (
              <div data-testid="decision-summary" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', borderTop: `1px solid ${T.border}`, paddingTop: 10 }}>
                <div style={{ fontSize: 13.5, minWidth: 0 }}>
                  {decisionBadge(sel)}{' '}
                  <span style={strong}>{sel.decision.by}</span> on {fmtDate(sel.decision.on)}: {sel.decision.reason}
                  {sel.decision.decision === 'cleared' && sel.decision.advisory !== 'clear' && <span style={{ color: T.warn }}> (cleared against advice: {sel.decision.advisory === 'hold' ? 'hold' : 'review'} was advised)</span>}
                  {sel.decision.contractorReply && <div style={{ ...muted, marginTop: 4 }}>Contractor&rsquo;s reply: &ldquo;{sel.decision.contractorReply}&rdquo;</div>}
                </div>
                <Button size="sm" onClick={() => { void report(reopenDecision(sel.contractor.id, shown), 'Decision reopened.'); }}>Change decision</Button>
              </div>
            ) : (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', borderTop: `1px solid ${T.border}`, paddingTop: 10 }}>
                <Button variant="primary" data-testid="clear-pay" onClick={() => { void clear(); }}>Clear to pay</Button>
                <Button data-testid="hold-invoice" onClick={() => setAsking('hold')}>Hold invoice</Button>
                <span style={muted}>You decide. The decision, your reason and what the checks advised are kept.</span>
              </div>
            )}
          </Row>
          <ContractorDetail r={sel} narrow={narrow} />
        </>
      )}

      {asking && sel && (
        <ReasonModal
          title={asking === 'hold' ? `Hold ${sel.contractor.name}, ${fmtMonth(shown)}` : `Clear ${sel.contractor.name} against advice`}
          intro={asking === 'hold'
            ? <>The invoice of {inr(sel.invoice?.amount)} stays unpaid until you clear it. Give the contractor the list of what is missing and a chance to reply.</>
            : <>The checks advised <b>{advice?.advice === 'hold' ? 'a hold' : 'a review'}</b>: {advice?.detail} If you clear it anyway, write why. The reason is kept next to the advice.</>}
          label={asking === 'hold' ? 'Why is it on hold?' : 'Why are you clearing it?'}
          placeholder={asking === 'hold' ? 'For example: ESI challan for October not received' : 'For example: challan received by email, verified on call'}
          confirmLabel={asking === 'hold' ? 'Hold invoice' : 'Clear to pay'}
          danger={asking === 'hold'}
          second={asking === 'hold' ? { label: 'Contractor’s reply (optional)', placeholder: 'What the contractor said, if they have replied' } : undefined}
          onSubmit={async (text, reply) => {
            const r = await decideInvoice({
              contractorId: sel.contractor.id, month: shown, decision: asking === 'hold' ? 'hold' : 'cleared',
              reason: text, advisory: advice?.advice ?? 'hold', contractorReply: reply,
            });
            if (!r.ok) return r.error;
            toast.success(asking === 'hold' ? 'Invoice put on hold.' : 'Invoice cleared to pay.');
            return null;
          }}
          onClose={() => setAsking(null)}
        />
      )}
      {ready && (
      <div style={{ ...muted, marginTop: -6 }}>
        Minimum wages come from <Link href="/dashboard/hrms/statutory?tab=rules" style={{ color: T.info, fontWeight: 600 }}>Statutory, Rules and rates</Link>. They are sample values and need checking against the state notification.
      </div>
      )}
    </HrmsPage>
  );
}
