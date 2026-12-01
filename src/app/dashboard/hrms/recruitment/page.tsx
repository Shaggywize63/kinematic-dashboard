'use client';
// Recruitment: pipeline board, openings with an approval step, candidates, and insights.
// Openings are held to the headcount the Workforce planning page approves. Tab is kept in ?tab=.
//
// Sample mode runs on data kept in this browser. In live mode (phase 13) the openings and candidates — with their
// approval trail, stage history, scorecards and offers — are read from, and saved to, the server (GET
// /recruitment/bootstrap plus the opening / candidate / offer endpoints). Unlike the other live slices NOTHING is
// seeded there: an opening is a real commitment and a candidate a real person, so live mode starts empty and says so.
// The page degrades on its own when the recruitment tables are not set up yet (503).

import { useEffect, useState } from 'react';
import { Badge, Button, Card, EmptyState, HrmsPage, Loading, Note, Stat, StatGrid, TabBar, useTabParam } from '../../../../components/hrms/ui';
import { useHrmsDb } from '../../../../lib/hrms/db';
import { setSource, useLiveStatus } from '../../../../lib/hrms/live/store';
import { hiringStore } from '../../../../lib/hrms/hiring/store';
import { ensureRecruitmentLoaded, reloadRecruitment, useLiveRecruitmentStatus } from '../../../../lib/hrms/hiring/live/recruitmentSource';
import { isLive as isOpeningLive, seatsLeft } from '../../../../lib/hrms/hiring/engines';
import { VizStyle } from '../../../../components/hrms/hiring/charts';
import { Principle } from '../../../../components/hrms/hiring/shared';
import PipelineTab from '../../../../components/hrms/hiring/PipelineTab';
import OpeningsTab from '../../../../components/hrms/hiring/OpeningsTab';
import CandidatesTab from '../../../../components/hrms/hiring/CandidatesTab';
import InsightsTab from '../../../../components/hrms/hiring/InsightsTab';
import CandidateModal from '../../../../components/hrms/hiring/CandidateModal';

const TABS = ['pipeline', 'openings', 'candidates', 'insights'] as const;
type Tab = (typeof TABS)[number];

export default function RecruitmentPage() {
  const db = useHrmsDb();
  const st = hiringStore.use();
  const core = useLiveStatus();
  const rStatus = useLiveRecruitmentStatus();
  const live = rStatus.source === 'live';
  const [tab, setTab] = useTabParam<Tab>(TABS, 'pipeline');
  const [pipelineOpening, setPipelineOpening] = useState<string | null>(null);
  const [candidateId, setCandidateId] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);

  // Load the recruitment data when live and the core data is ready; the module also reloads it after a change.
  useEffect(() => { ensureRecruitmentLoaded(); }, [core.source, core.phase, core.inputsVersion]);

  if (!db || !st) return <Loading />;

  const loading = live && (rStatus.phase === 'idle' || rStatus.phase === 'loading');
  const notReady = live && rStatus.phase === 'not_ready';
  const errored = live && rStatus.phase === 'error';
  const ready = !live || rStatus.phase === 'ok';

  const openLive = st.openings.filter(isOpeningLive);
  const active = st.candidates.filter((c) => c.stage !== 'rejected' && c.stage !== 'hired');
  const offersOut = st.candidates.filter((c) => c.offer?.status === 'extended').length;
  const pending = st.openings.filter((o) => o.status === 'pending_approval').length;
  const defaultOpening = st.openings.find((o) => o.status === 'open' && st.candidates.some((c) => c.openingId === o.id))?.id ?? st.openings[0]?.id ?? '';
  const selected = pipelineOpening && st.openings.some((o) => o.id === pipelineOpening) ? pipelineOpening : defaultOpening;
  const blank = live && ready && st.openings.length === 0;

  const description = live
    ? 'Openings, candidates and offers, from requisition to a new employee in Lifecycle. Saved on the server.'
    : 'Openings, candidates and offers, from requisition to a new employee in Lifecycle. Sample data, kept in this browser.';

  return (
    <HrmsPage
      eyebrow="HRMS · Talent"
      title="Recruitment"
      description={description}
      actions={<Badge tone={live ? 'info' : 'warn'}>{live ? 'Live' : 'Preview'}</Badge>}
    >
      <VizStyle />

      {loading && <div data-testid="recruitment-loading"><Loading /></div>}

      {notReady && (
        <div data-testid="recruitment-not-ready">
          <Card>
            <EmptyState title="HRMS storage is not set up yet on the server"
              description="The tables that hold live recruitment have not been created on the server, so there is nothing to load or save yet. The sample data still works."
              action={<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                <Button variant="primary" onClick={() => reloadRecruitment()} style={{ minHeight: 40 }}>Try again</Button>
                <Button onClick={() => setSource('sample')} style={{ minHeight: 40 }}>Use sample data</Button>
              </div>} />
          </Card>
        </div>
      )}

      {errored && (
        <div data-testid="recruitment-error">
          <Card>
            <EmptyState title="Could not load recruitment"
              description={<span data-testid="recruitment-error-message">{rStatus.message || 'Could not reach the server.'} Nothing was changed. Try again, or use the sample data meanwhile.</span>}
              action={<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                <Button variant="primary" onClick={() => reloadRecruitment()} style={{ minHeight: 40 }}>Try again</Button>
                <Button onClick={() => setSource('sample')} style={{ minHeight: 40 }}>Use sample data</Button>
              </div>} />
          </Card>
        </div>
      )}

      {ready && (
        <>
          <Principle title="Fair hiring." testId="fairness-note">
            Scorecards rate competencies for the role, round by round. This page has no candidate photos and no age or gender columns, and rejections need a reason code about the role or the process.
            Nothing here ranks people or decides for you: a person reads the scorecards and decides.
          </Principle>

          {/* Live mode is deliberately not pre-filled: real openings and real applicants only. */}
          {blank && (
            <Note tone="info"><span data-testid="recruitment-blank">
              Nothing here yet. Live recruitment starts empty on purpose — an opening is a commitment against your
              headcount plan and a candidate is a real application, so none are invented for you. Create your first
              opening on the Openings tab; it needs a plan line on Workforce planning before it can go live.
            </span></Note>
          )}

          <StatGrid id="hrms-recruitment-kpis" perRow={4} h={3}>
            <Stat label="Open seats" value={openLive.reduce((s, o) => s + seatsLeft(o), 0)} hint={`On ${openLive.length} live openings`} />
            <Stat label="Candidates in process" value={active.length} hint="Applied, screen, interview or offer" />
            <Stat label="Offers out" value={offersOut} hint="Waiting for an answer" tone={offersOut ? 'warn' : undefined} />
            <Stat label="Waiting for approval" value={pending} hint="Openings sent to HR" tone={pending ? 'warn' : undefined} />
          </StatGrid>
          <TabBar<Tab> value={tab} onChange={setTab} tabs={[
            { key: 'pipeline', label: 'Pipeline' }, { key: 'openings', label: 'Openings', count: st.openings.length },
            { key: 'candidates', label: 'Candidates', count: st.candidates.length }, { key: 'insights', label: 'Insights' },
          ]} />
          <div role="tabpanel" aria-label={tab}>
            {tab === 'pipeline' && <PipelineTab db={db} st={st} openingId={selected} setOpeningId={setPipelineOpening} onOpen={setCandidateId} />}
            {tab === 'openings' && <OpeningsTab db={db} st={st} openId={openingId} setOpenId={setOpeningId} />}
            {tab === 'candidates' && <CandidatesTab db={db} st={st} onOpen={setCandidateId} />}
            {tab === 'insights' && <InsightsTab st={st} />}
          </div>
          {candidateId && <CandidateModal db={db} st={st} id={candidateId} onClose={() => setCandidateId(null)} />}
        </>
      )}
    </HrmsPage>
  );
}
