'use client';
// Wage access (earned wage access): let a person draw part of what they have already earned this month, before payday.
// The notice is always on screen because who may offer this, and how it is taxed, is not settled here.
//
// Sample mode runs on data kept in this browser. In live mode (phase 17) the policy, the requests and EVERY PERSON'S
// STANDING are read from the server (GET /wage/bootstrap), and an approval creates a real advance in the core loans
// through it. Nothing is seeded there but the policy, because a request is a real person asking for their own money.
//
// WHY THE STANDINGS COME FROM THE SERVER IN LIVE MODE. How much a person may draw is worked out from their payslip,
// the days they have actually been paid for, the recoveries already due and the policy share. The browser can do that
// arithmetic — and does, in sample mode — but the figure that matters is the one the server will measure an approval
// against. So in live mode the slider, the inbox and the "available" figures are the server's, and the two never
// disagree on screen.

import { useEffect, useMemo } from 'react';
import { Badge, Button, Card, ConfidenceBadge, EmptyState, HrmsPage, Loading, Note, TabBar, useIsCompact, useTabParam } from '../ui';
import { useHrmsDb } from '../../../lib/hrms/db';
import { setSource, useLiveStatus } from '../../../lib/hrms/live/store';
import { fmtDate } from '../../../lib/hrms/format';
import { workforceStore, TODAY } from '../../../lib/hrms/workforce/store';
import {
  ensureWageLoaded, reloadWage, useLiveWageSnapshot, useLiveWageStatus,
} from '../../../lib/hrms/workforce/live/wageSource';
import { wageStanding, type WageStanding } from '../../../lib/hrms/workforce/wageEngine';
import WageHr from './WageHr';
import WageEmployee from './WageEmployee';

const TABS = ['hr', 'employee'] as const;
type Tab = (typeof TABS)[number];

export default function WageAccess() {
  const db = useHrmsDb();
  const wf = workforceStore.use();
  const core = useLiveStatus();
  const wStatus = useLiveWageStatus();
  const liveWage = useLiveWageSnapshot();
  const live = wStatus.source === 'live';
  const narrow = useIsCompact(900);
  const [tab, setTab] = useTabParam<Tab>(TABS, 'hr');

  useEffect(() => { ensureWageLoaded(); }, [core.source, core.phase, core.inputsVersion]);

  /**
   * The standings: the SERVER's in live mode (it is the figure an approval is measured against), this browser's
   * arithmetic in sample mode.
   */
  const standings = useMemo(() => {
    if (live) return liveWage.standings;
    const m = new Map<string, WageStanding>();
    if (!db || !wf) return m;
    for (const e of db.employees.filter((x) => x.status === 'active' || x.status === 'on_notice')) {
      const s = wageStanding(db, wf.wage.policy, wf.wage.requests, e.id, TODAY);
      if (s) m.set(e.id, s);
    }
    return m;
  }, [live, liveWage, db, wf]);

  if (!db || !wf) return <Loading />;

  const loading = live && (wStatus.phase === 'idle' || wStatus.phase === 'loading');
  const notReady = live && wStatus.phase === 'not_ready';
  const errored = live && wStatus.phase === 'error';
  const ready = !live || wStatus.phase === 'ok';
  const blank = live && ready && wf.wage.requests.length === 0;

  const pending = wf.wage.requests.filter((r) => r.status === 'pending').length;
  const today = live && wStatus.phase === 'ok' ? (liveWage.standings.values().next().value?.month ?? TODAY) : TODAY;

  return (
    <HrmsPage
      eyebrow="HRMS · Wage access"
      title="Wage access"
      description={live
        ? <>Let a person draw part of what they have <b>already earned</b> this month, before payday. Saved on the server, and an approval becomes an advance in Payroll.</>
        : <>Let a person draw part of what they have <b>already earned</b> this month, before payday. Today in the sample company is {fmtDate(TODAY)}.</>}
      actions={<Badge tone={live ? 'info' : 'warn'} mono>{live ? 'Live' : 'Preview'}</Badge>}
    >
      <div data-testid="wage-access-notice" role="note" style={{ padding: '12px 14px', borderRadius: 8, background: 'var(--warn-w)', color: 'var(--warn)', fontSize: 13.5, lineHeight: 1.55, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
        <span>
          <b>{live ? 'Check this before any live use.' : 'Preview only.'}</b> The regulatory and tax treatment of wage advances, and who may offer them, must be confirmed with counsel before any live use.
          {live ? ' An approval here does create an advance against the next payroll run.' : ' Nothing here moves real money.'}
        </span>
        <ConfidenceBadge level="indicative" />
      </div>

      {loading && <div data-testid="wage-loading"><Loading /></div>}

      {notReady && (
        <div data-testid="wage-not-ready">
          <Card>
            <EmptyState title="HRMS storage is not set up yet on the server"
              description="The tables that hold live wage access have not been created on the server, so there is nothing to load or save yet. The sample data still works."
              action={<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                <Button variant="primary" onClick={() => reloadWage()} style={{ minHeight: 40 }}>Try again</Button>
                <Button onClick={() => setSource('sample')} style={{ minHeight: 40 }}>Use sample data</Button>
              </div>} />
          </Card>
        </div>
      )}

      {errored && (
        <div data-testid="wage-error">
          <Card>
            <EmptyState title="Could not load wage access"
              description={<span data-testid="wage-error-message">{wStatus.message || 'Could not reach the server.'} Nothing was changed. Try again, or use the sample data meanwhile.</span>}
              action={<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                <Button variant="primary" onClick={() => reloadWage()} style={{ minHeight: 40 }}>Try again</Button>
                <Button onClick={() => setSource('sample')} style={{ minHeight: 40 }}>Use sample data</Button>
              </div>} />
          </Card>
        </div>
      )}

      {ready && (
        <>
          {live && (
            <Note tone="info"><span data-testid="wage-server-figures">
              The amounts available are the server&rsquo;s, worked out for {today} from each person&rsquo;s pay, the days
              they have been paid for so far, the recoveries already due and the policy. An approval is checked against
              them again at the moment it is approved.
            </span></Note>
          )}

          {blank && (
            <Note tone="info"><span data-testid="wage-blank">
              No requests yet. Live wage access starts empty on purpose — a request is a real person asking for their
              own money, so none are invented for you. The policy below is in force and the Employee view can raise one.
            </span></Note>
          )}

          <TabBar<Tab> value={tab} onChange={setTab} tabs={[
            { key: 'hr', label: 'HR view', count: pending },
            { key: 'employee', label: 'Employee view' },
          ]} />
          <div role="tabpanel" aria-label={tab}>
            {tab === 'hr' && <WageHr db={db} wf={wf} standings={standings} narrow={narrow} live={live} />}
            {tab === 'employee' && <WageEmployee db={db} wf={wf} standings={standings} narrow={narrow} />}
          </div>
        </>
      )}
    </HrmsPage>
  );
}
