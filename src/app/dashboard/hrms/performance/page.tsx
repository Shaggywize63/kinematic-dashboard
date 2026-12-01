'use client';
// Performance: the review cycle, goals, reviews with 360 feedback, calibration and 1:1s.
// Ratings never decide pay: that happens on the Compensation page, by people. Tab is kept in ?tab=.
//
// Sample mode runs on data kept in this browser. In live mode (phase 14) the cycle, goals, reviews and 1:1 threads are
// read from, and saved to, the server (GET /performance/bootstrap plus the cycle / goal / review / thread endpoints).
// Nothing is seeded there but the cycle skeleton, because a goal is a commitment someone made and a review is what
// their manager actually wrote. The page degrades on its own when the performance tables are not set up yet (503).
//
// THE ROLE IS PART OF THE READ IN LIVE MODE. What each role may see is decided on the server and the response is
// redacted before it leaves, so switching role is a RELOAD, not a filter over data already in the browser. The tabs
// below keep their own role control for the sample flow; this page's badge reports which role the live data belongs to.

import { useEffect } from 'react';
import Link from 'next/link';
import { Badge, Button, Card, EmptyState, HrmsPage, Loading, Note, TabBar, useTabParam } from '../../../../components/hrms/ui';
import { useHrmsDb } from '../../../../lib/hrms/db';
import { setSource, useLiveStatus } from '../../../../lib/hrms/live/store';
import { hiringStore } from '../../../../lib/hrms/hiring/store';
import { ensurePerformanceLoaded, reloadPerformance, useLivePerformanceStatus } from '../../../../lib/hrms/hiring/live/performanceSource';
import { VizStyle } from '../../../../components/hrms/hiring/charts';
import { Principle } from '../../../../components/hrms/hiring/shared';
import PerfCycle from '../../../../components/hrms/hiring/PerfCycle';
import PerfGoals from '../../../../components/hrms/hiring/PerfGoals';
import PerfReviews from '../../../../components/hrms/hiring/PerfReviews';
import PerfCalibration from '../../../../components/hrms/hiring/PerfCalibration';
import PerfOneOnOnes from '../../../../components/hrms/hiring/PerfOneOnOnes';

const TABS = ['cycle', 'goals', 'reviews', 'calibration', 'one-on-ones'] as const;
type Tab = (typeof TABS)[number];

export default function PerformancePage() {
  const db = useHrmsDb();
  const st = hiringStore.use();
  const core = useLiveStatus();
  const pStatus = useLivePerformanceStatus();
  const live = pStatus.source === 'live';
  const [tab, setTab] = useTabParam<Tab>(TABS, 'cycle');

  // Load the performance data when live and the core data is ready; the module also reloads it after a change and
  // whenever the role changes, because the server redacts per role.
  useEffect(() => { ensurePerformanceLoaded(); }, [core.source, core.phase, core.inputsVersion]);

  if (!db || !st) return <Loading />;

  const loading = live && (pStatus.phase === 'idle' || pStatus.phase === 'loading');
  const notReady = live && pStatus.phase === 'not_ready';
  const errored = live && pStatus.phase === 'error';
  const ready = !live || pStatus.phase === 'ok';
  const blank = live && ready && st.goals.length === 0 && st.reviews.length === 0;

  const description = live
    ? `${st.cycle.name}: goals, reviews, calibration and 1:1s. Saved on the server.`
    : `${st.cycle.name}: goals, reviews, calibration and 1:1s. Sample data, kept in this browser.`;

  return (
    <HrmsPage
      eyebrow="HRMS · Talent"
      title="Performance"
      description={description}
      actions={<Badge tone={live ? 'info' : 'warn'}>{live ? 'Live' : 'Preview'}</Badge>}
    >
      <VizStyle />

      {loading && <div data-testid="performance-loading"><Loading /></div>}

      {notReady && (
        <div data-testid="performance-not-ready">
          <Card>
            <EmptyState title="HRMS storage is not set up yet on the server"
              description="The tables that hold live performance have not been created on the server, so there is nothing to load or save yet. The sample data still works."
              action={<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                <Button variant="primary" onClick={() => reloadPerformance()} style={{ minHeight: 40 }}>Try again</Button>
                <Button onClick={() => setSource('sample')} style={{ minHeight: 40 }}>Use sample data</Button>
              </div>} />
          </Card>
        </div>
      )}

      {errored && (
        <div data-testid="performance-error">
          <Card>
            <EmptyState title="Could not load performance"
              description={<span data-testid="performance-error-message">{pStatus.message || 'Could not reach the server.'} Nothing was changed. Try again, or use the sample data meanwhile.</span>}
              action={<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                <Button variant="primary" onClick={() => reloadPerformance()} style={{ minHeight: 40 }}>Try again</Button>
                <Button onClick={() => setSource('sample')} style={{ minHeight: 40 }}>Use sample data</Button>
              </div>} />
          </Card>
        </div>
      )}

      {ready && (
        <>
          <Principle title="Ratings never drive pay automatically." testId="perf-principle">
            A rating is one input to a conversation. Pay decisions are made by people on the <Link href="/dashboard/hrms/compensation" style={{ color: 'var(--info)' }}>Compensation</Link> page, with the evidence in front of them and the employee&apos;s right of reply.
            Charts show groups of five or more people, and 360 answers appear only as an average of three or more.
          </Principle>

          {/* In live mode the server decides what each role may read, so say which role this data belongs to. */}
          {live && (
            <Note tone="info"><span data-testid="performance-role">
              Showing what <strong>{pStatus.role === 'hr' ? 'HR' : pStatus.role === 'manager' ? 'a manager' : 'an employee'}</strong> may read.
              The server leaves out what this role is not allowed to see, so changing the role on a tab below re-reads
              from the server rather than filtering what is already here.
            </span></Note>
          )}

          {blank && (
            <Note tone="info"><span data-testid="performance-blank">
              No goals or reviews yet. Live performance starts empty on purpose — a goal is a commitment someone made
              and a review is what their manager actually wrote, so none are invented for you. The cycle dates on the
              Cycle tab are ready to set.
            </span></Note>
          )}

          <TabBar<Tab> value={tab} onChange={setTab} tabs={[
            { key: 'cycle', label: 'Cycle' }, { key: 'goals', label: 'Goals', count: st.goals.length }, { key: 'reviews', label: 'Reviews', count: st.reviews.length },
            { key: 'calibration', label: 'Calibration' }, { key: 'one-on-ones', label: '1:1s', count: st.threads.length },
          ]} />
          <div role="tabpanel" aria-label={tab}>
            {tab === 'cycle' && <PerfCycle db={db} st={st} />}
            {tab === 'goals' && <PerfGoals db={db} st={st} />}
            {tab === 'reviews' && <PerfReviews db={db} st={st} />}
            {tab === 'calibration' && <PerfCalibration db={db} st={st} />}
            {tab === 'one-on-ones' && <PerfOneOnOnes db={db} st={st} />}
          </div>
        </>
      )}
    </HrmsPage>
  );
}
