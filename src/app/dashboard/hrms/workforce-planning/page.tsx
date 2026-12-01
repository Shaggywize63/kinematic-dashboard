'use client';
// Workforce planning: plan vs actual headcount for the financial year, budget, attrition and what-if scenarios.
// The Recruitment page reads its approved headcount from this plan.
//
// Sample mode runs on data kept in this browser. In live mode (phase 15) the plan, the planned average CTC, the
// open-positions start month and the scenarios are read from, and saved to, the server (GET /planning/bootstrap plus
// the plan / scenario endpoints). The plan itself starts EMPTY there, on purpose — a headcount plan is a commitment a
// company makes, so none is invented — while the three starting scenarios are the product's own reference points and
// are created once. The page degrades on its own when the planning tables are not set up yet (503).
//
// WHAT THE SERVER DOES WITH THIS PLAN: it is the figure the approved-seats rule on an opening is measured against.
// Before this phase the browser had to send that figure with any call that could take an opening live; the server
// reads it from the plan now, so the rule cannot be talked out of by a request.

import { useEffect } from 'react';
import Link from 'next/link';
import { Badge, Button, Card, EmptyState, HrmsPage, Loading, Note, Stat, StatGrid, TabBar, useTabParam } from '../../../../components/hrms/ui';
import { useHrmsDb } from '../../../../lib/hrms/db';
import { setSource, useLiveStatus } from '../../../../lib/hrms/live/store';
import { hiringStore } from '../../../../lib/hrms/hiring/store';
import { ensurePlanningLoaded, reloadPlanning, useLivePlanningStatus } from '../../../../lib/hrms/hiring/live/planningSource';
import { PREVIEW_TODAY } from '../../../../lib/hrms/seed';
import { fmtMonth } from '../../../../lib/hrms/format';
import { attritionSeries, exitRecords, fiscalMonths, headcountOn, openSeats, planAt } from '../../../../lib/hrms/hiring/engines';
import { VizStyle } from '../../../../components/hrms/hiring/charts';
import { Principle } from '../../../../components/hrms/hiring/shared';
import PlanningHeadcount from '../../../../components/hrms/hiring/PlanningHeadcount';
import PlanningBudget from '../../../../components/hrms/hiring/PlanningBudget';
import PlanningAttrition from '../../../../components/hrms/hiring/PlanningAttrition';
import PlanningScenarios from '../../../../components/hrms/hiring/PlanningScenarios';

const TABS = ['headcount', 'budget', 'attrition', 'scenarios'] as const;
type Tab = (typeof TABS)[number];
const THIS_MONTH = PREVIEW_TODAY.slice(0, 7);

export default function WorkforcePlanningPage() {
  const db = useHrmsDb();
  const st = hiringStore.use();
  const core = useLiveStatus();
  const pStatus = useLivePlanningStatus();
  const live = pStatus.source === 'live';
  const [tab, setTab] = useTabParam<Tab>(TABS, 'headcount');

  // Load the plan when live and the core data is ready; the module also reloads it in the background after a change.
  useEffect(() => { ensurePlanningLoaded(); }, [core.source, core.phase, core.inputsVersion]);

  if (!db || !st) return <Loading />;

  const loading = live && (pStatus.phase === 'idle' || pStatus.phase === 'loading');
  const notReady = live && pStatus.phase === 'not_ready';
  const errored = live && pStatus.phase === 'error';
  const ready = !live || pStatus.phase === 'ok';
  const blank = live && ready && st.plan.lines.length === 0;

  const actual = headcountOn(db.employees, PREVIEW_TODAY);
  const planned = planAt(st.plan, {}, THIS_MONTH);
  const gap = actual - planned;
  const recs = exitRecords(db.employees, db.exits, PREVIEW_TODAY);
  const rate = attritionSeries(db.employees, recs, fiscalMonths(), PREVIEW_TODAY).filter((p) => p.rate != null).pop();

  const description = live
    ? 'Plan against actual headcount for April 2026 to March 2027, what it costs, who is leaving, and what-if scenarios. Saved on the server.'
    : 'Plan against actual headcount for April 2026 to March 2027, what it costs, who is leaving, and what-if scenarios. Sample data, kept in this browser.';

  return (
    <HrmsPage
      eyebrow="HRMS · Talent"
      title="Workforce planning"
      description={description}
      actions={<Badge tone={live ? 'info' : 'warn'}>{live ? 'Live' : 'Preview'}</Badge>}
    >
      <VizStyle />

      {loading && <div data-testid="planning-loading"><Loading /></div>}

      {notReady && (
        <div data-testid="planning-not-ready">
          <Card>
            <EmptyState title="HRMS storage is not set up yet on the server"
              description="The tables that hold the live workforce plan have not been created on the server, so there is nothing to load or save yet. The sample data still works."
              action={<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                <Button variant="primary" onClick={() => reloadPlanning()} style={{ minHeight: 40 }}>Try again</Button>
                <Button onClick={() => setSource('sample')} style={{ minHeight: 40 }}>Use sample data</Button>
              </div>} />
          </Card>
        </div>
      )}

      {errored && (
        <div data-testid="planning-error">
          <Card>
            <EmptyState title="Could not load the workforce plan"
              description={<span data-testid="planning-error-message">{pStatus.message || 'Could not reach the server.'} Nothing was changed. Try again, or use the sample data meanwhile.</span>}
              action={<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                <Button variant="primary" onClick={() => reloadPlanning()} style={{ minHeight: 40 }}>Try again</Button>
                <Button onClick={() => setSource('sample')} style={{ minHeight: 40 }}>Use sample data</Button>
              </div>} />
          </Card>
        </div>
      )}

      {ready && (
        <>
          <Principle title="How the plan is used." testId="plan-principle">
            The plan is what leaders agree to hire. Recruitment reads it: an opening cannot go live for more seats than the plan approves at its department and location.
            These numbers inform decisions about teams. They are not a ranking of people, and no one is named as the reason for a gap.
            See the <Link href="/dashboard/hrms/recruitment?tab=openings" style={{ color: 'var(--info)' }}>openings</Link> that depend on it.
          </Principle>

          {blank && (
            <Note tone="info"><span data-testid="planning-blank">
              The plan has no lines yet. A live plan starts empty on purpose — it is a commitment your company makes,
              so none is invented for you. Add a line for a department at a location on the Headcount tab; it starts
              from the people already there or joining, so it does not begin as a gap.
            </span></Note>
          )}

          <StatGrid id="hrms-workforce-planning-kpis" perRow={4} h={3}>
            <div key="Headcount today" data-testid="top-actual"><Stat label="Headcount today" value={actual} hint="On the payroll, including people serving notice" /></div>
            <div key="Planned headcount" data-testid="top-plan"><Stat label={`Planned, ${fmtMonth(THIS_MONTH).slice(0, 3)}`} value={planned} hint={`Gap ${gap > 0 ? '+' : ''}${gap} against plan`} tone={gap < 0 ? 'warn' : undefined} /></div>
            <div key="Open seats" data-testid="top-seats"><Stat label="Open seats" value={openSeats(st.openings, {})} hint="Approved on live openings, not yet filled" /></div>
            <div key="Attrition, 12 months" data-testid="top-attrition"><Stat label="Attrition, 12 months" value={rate?.rate == null ? '—' : `${rate.rate}%`} hint="Rolling, by the formula on the Attrition tab" /></div>
          </StatGrid>
          <TabBar<Tab> value={tab} onChange={setTab} tabs={[{ key: 'headcount', label: 'Headcount' }, { key: 'budget', label: 'Budget' }, { key: 'attrition', label: 'Attrition' }, { key: 'scenarios', label: 'Scenarios', count: st.scenarios.length }]} />
          <div role="tabpanel" aria-label={tab}>
            {tab === 'headcount' && <PlanningHeadcount db={db} st={st} />}
            {tab === 'budget' && <PlanningBudget db={db} st={st} />}
            {tab === 'attrition' && <PlanningAttrition db={db} />}
            {tab === 'scenarios' && <PlanningScenarios db={db} st={st} />}
          </div>
        </>
      )}
    </HrmsPage>
  );
}
