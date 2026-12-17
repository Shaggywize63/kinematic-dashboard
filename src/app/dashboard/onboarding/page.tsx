'use client';
// Client onboarding — the KINI-led setup a new client's admin walks through on first sign-in.
//
// The steps come from the server, which works them out from the modules the operator activated; this page
// renders what it is handed and nothing else. Answers are saved as the person moves on, so they can stop
// and resume on any device. The last step turns the answers into ordinary API calls (lib/onboarding.ts →
// planJobs) and shows them landing one by one.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import BrandLogo from '../../../components/shared/BrandLogo';
import { T, useIsCompact } from '../../../components/ui';
import Kini, { KiniBubble, KiniConfetti, KiniStyles, type KiniMood } from '../../../components/onboarding/Kini';
import {
  Activities, Business, Expenses, Field, Forms, Heading, HrLifecycle, HrOrg, HrPayroll, HrPrivacy, HrTime, Insights, Leads, Supply, Team, Welcome, type StepProps,
} from '../../../components/onboarding/Steps';
import {
  onboardingApi, onboardingError, planJobs, runJobs,
  type Answers, type OnboardingState, type RunProgress, type StepId,
} from '../../../lib/onboarding';

const STEP_VIEW: Partial<Record<StepId, (p: StepProps) => JSX.Element>> = {
  welcome: Welcome, team: Team, business: Business, leads: Leads, activities: Activities, forms: Forms,
  field: Field, supply: Supply, expenses: Expenses,
  hr_org: HrOrg, hr_time: HrTime, hr_payroll: HrPayroll, hr_lifecycle: HrLifecycle, hr_privacy: HrPrivacy,
  insights: Insights,
};

/** What has to be answered before a step lets you move on. Deliberately little: most things can wait. */
function blockedReason(step: StepId, a: Answers): string {
  if (step === 'business') {
    if (!a.business?.industry) return 'Pick the closest match for your business so I can tailor the rest.';
    if (!a.business?.sell_to) return 'Tell me who you sell to — businesses, consumers or both.';
  }
  // The legal entity is the one HR answer with no sensible default: a site, a department and every
  // employee record hangs off it, and the name on a payslip is not something to guess at.
  if (step === 'hr_org' && !(a.hr_org?.entity_name ?? '').trim()) return 'I need the registered name of the company — every employee record belongs to it.';
  return '';
}

export default function OnboardingPage() {
  const router = useRouter();
  const narrow = useIsCompact(820);
  const [state, setState] = useState<OnboardingState | null>(null);
  const [loadError, setLoadError] = useState('');
  const [answers, setAnswers] = useState<Answers>({});
  const [index, setIndex] = useState(0);
  const [mood, setMoodState] = useState<KiniMood>('idle');
  const [line, setLine] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [run, setRun] = useState<RunProgress | null>(null);
  const [finished, setFinished] = useState(false);
  const moodTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    onboardingApi.state()
      .then((s) => {
        setState(s); setAnswers(s.answers);
        // Resume where they stopped; a finished setup opens on its summary.
        const at = s.status === 'completed' ? s.steps.indexOf('done') : s.current_step ? s.steps.indexOf(s.current_step) : 0;
        setIndex(Math.max(0, at));
        if (s.status === 'completed') setFinished(true);
      })
      .catch((e) => setLoadError(onboardingError(e, 'The setup could not be loaded. Please try again.')));
  }, []);

  const steps = useMemo(() => state?.steps ?? [], [state?.steps]);
  const step: StepId | undefined = steps[index];

  const setMood = useCallback((m: KiniMood, forMs?: number) => {
    if (moodTimer.current) clearTimeout(moodTimer.current);
    setMoodState(m);
    if (forMs) moodTimer.current = setTimeout(() => setMoodState('idle'), forMs);
  }, []);
  const say = useCallback((text: string) => setLine(text), []);
  const patch = useCallback(<K extends keyof Answers>(key: K, value: Partial<NonNullable<Answers[K]>>) => {
    setAnswers((cur) => ({ ...cur, [key]: { ...(cur[key] ?? {}), ...value } }));
  }, []);

  const jobs = useMemo(() => (state ? planJobs({ ...state, answers }) : []), [state, answers]);

  /** Turn the answers into configuration, one ordinary API call at a time, then mark the setup done. */
  const build = useCallback(async () => {
    if (!state) return;
    setMood('think'); say('Almost there. I am wiring everything you told me into your workspace.');
    const latest = await onboardingApi.state().catch(() => state);
    const result = await runJobs(jobs, latest.applied, (p) => setRun(p));
    setRun(result);
    if (result.failed.length) {
      setMood('idle');
      say(`Most of it is in place. <b>${result.failed.length} ${result.failed.length === 1 ? 'thing needs' : 'things need'} another look</b> — the reason is beside each one.`);
      return;
    }
    await onboardingApi.complete().catch(() => undefined);
    setFinished(true); setIndex(steps.indexOf('done'));
    setMood('cheer', 2000);
    say('Done! Your workspace is ready. Everything I set up can be changed from Settings whenever you like.');
  }, [state, jobs, steps, setMood, say]);

  const next = useCallback(async () => {
    if (!state || !step || busy || saving) return;
    const reason = blockedReason(step, answers);
    if (reason) { say(reason); setMood('nod', 500); return; }
    const target = steps[index + 1];
    if (!target) return;
    setSaving(true);
    try {
      // Save on the way forward: the server keeps only steps this client is really asked.
      if (step !== 'welcome') await onboardingApi.save(target, answers);
    } catch (e) {
      say(onboardingError(e, 'I could not save that just now. Check your connection and try again.'));
      setSaving(false);
      return;
    }
    setSaving(false);
    setMood('idle');
    setIndex(index + 1);
    if (target === 'build') void build();
  }, [state, step, busy, saving, answers, steps, index, say, setMood, build]);

  const back = () => { if (index > 0 && !busy && !saving) { setMood('idle'); setIndex(index - 1); } };
  const skip = async () => { await onboardingApi.skip().catch(() => undefined); router.push('/dashboard'); };

  // ── Shell states ──
  if (loadError) return <Shell><Heading title="Something went wrong.">{loadError}</Heading></Shell>;
  if (!state) return <Shell><p style={{ color: T.dim }}>Loading your setup…</p></Shell>;
  if (!state.available) {
    return (
      <Shell>
        <Heading title="Nothing to set up here.">There is no setup waiting for this account. If you were expecting one, your Kinematic contact can open it for you.</Heading>
        <button type="button" onClick={() => router.push('/dashboard')} style={primary}>Back to the dashboard</button>
      </Shell>
    );
  }
  if (!state.can_run) {
    return (
      <Shell>
        <Heading title="Your workspace is being set up.">An admin of {state.client?.name ?? 'your company'} is working through the setup with KINI. Nothing is needed from you.</Heading>
        <button type="button" onClick={() => router.push('/dashboard')} style={primary}>Back to the dashboard</button>
      </Shell>
    );
  }

  const View = step ? STEP_VIEW[step] : undefined;
  const stepProps: StepProps = { state, answers, patch, say, setMood, setBusy };
  const onBuild = step === 'build';
  const onDone = step === 'done';
  const groups = Array.from(new Set(jobs.map((j) => j.group)));
  const groupState = (g: string): 'wait' | 'run' | 'done' | 'fail' => {
    if (!run) return 'wait';
    if (run.failed.some((f) => f.group === g)) return 'fail';
    const mine = jobs.filter((j) => j.group === g);
    const lastIndex = jobs.lastIndexOf(mine[mine.length - 1]);
    if (run.done > lastIndex) return 'done';
    return run.group === g ? 'run' : 'wait';
  };

  return (
    <div style={{ maxWidth: 1120, margin: '0 auto', padding: narrow ? '4px 0 28px' : '6px 0 40px' }}>
      <KiniStyles />
      <div style={{ position: 'relative', background: T.card, border: `1px solid ${T.border}`, borderRadius: 20, overflow: 'hidden', boxShadow: 'var(--shadow-pop)' }}>
        {finished && onDone && <KiniConfetti />}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 18px', borderBottom: `1px solid ${T.border}` }}>
          <BrandLogo size={22} />
          <span style={{ fontFamily: T.heading, fontWeight: 800, letterSpacing: '-0.3px' }}>Kinematic</span>
          <span style={{ marginLeft: 'auto', fontSize: 12.5, color: T.mute }}>Setting up <b style={{ color: T.dim }}>{state.client?.name}</b></span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: narrow ? 'minmax(0,1fr)' : '250px minmax(0,1fr)', gap: 8, minHeight: narrow ? 0 : 480 }}>
          <div style={{ display: 'flex', flexDirection: narrow ? 'row' : 'column', alignItems: narrow ? 'flex-start' : 'center', gap: 12, padding: narrow ? '16px 16px 0' : '26px 14px 12px' }}>
            <Kini mood={mood} size={narrow ? 76 : 132} />
            <KiniBubble text={line} />
          </div>

          <div style={{ padding: narrow ? '14px 16px' : '26px 26px 14px 14px', minWidth: 0 }}>
            <div key={step} className="kini-enter">
              {View && <View {...stepProps} />}

              {onBuild && (
                <>
                  <Heading title={run && run.failed.length ? 'Nearly there.' : 'Building your Kinematic…'}>
                    {run && run.failed.length ? 'Everything else is in place. Fix what is below and try again — nothing already done will be repeated.' : 'Sit back. This is the part I am good at.'}
                  </Heading>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {groups.map((g) => {
                      const s = groupState(g);
                      const failure = run?.failed.find((f) => f.group === g);
                      return (
                        <div key={g} data-job-state={s} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 14, color: s === 'wait' ? T.mute : T.text }}>
                          <span aria-hidden style={{
                            width: 20, height: 20, borderRadius: '50%', flexShrink: 0, marginTop: 1, display: 'grid', placeItems: 'center', fontSize: 11, color: '#fff',
                            border: `2px solid ${s === 'done' ? T.ok : s === 'fail' ? T.red : s === 'run' ? T.red : T.border}`,
                            background: s === 'done' ? T.ok : s === 'fail' ? T.red : 'transparent',
                            borderTopColor: s === 'run' ? 'transparent' : undefined, animation: s === 'run' ? 'kiniSpin .7s linear infinite' : undefined,
                          }}>{s === 'done' ? '✓' : s === 'fail' ? '!' : ''}</span>
                          <span>{g}{failure ? <span style={{ display: 'block', fontSize: 12.5, color: T.red }}>{failure.error}</span> : null}</span>
                        </div>
                      );
                    })}
                    {!groups.length && <p style={{ fontSize: 13.5, color: T.dim }}>Nothing needs configuring from your answers — finishing up.</p>}
                  </div>
                  <div style={{ height: 6, borderRadius: 4, background: T.border, overflow: 'hidden', marginTop: 16 }}>
                    <i style={{ display: 'block', height: '100%', width: `${run && run.total ? (run.done / run.total) * 100 : 0}%`, background: T.red, borderRadius: 4, transition: 'width .4s ease' }} />
                  </div>
                  {run && run.failed.length > 0 && (
                    <div style={{ display: 'flex', gap: 10, marginTop: 16, flexWrap: 'wrap' }}>
                      <button type="button" onClick={() => void build()} style={primary}>Try those again</button>
                      <button type="button" onClick={async () => { await onboardingApi.complete().catch(() => undefined); setFinished(true); setIndex(steps.indexOf('done')); }} style={ghost}>Finish anyway</button>
                    </div>
                  )}
                </>
              )}

              {onDone && (
                <>
                  <Heading title="You are all set.">{state.client?.name}&rsquo;s workspace is ready. Everything below can be changed from Settings whenever you like.</Heading>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 8, marginTop: 4 }}>
                    {summary(answers, state).map(([n, label], k) => (
                      <div key={label} className="kini-pop" style={{ border: `1px solid ${T.border}`, borderRadius: T.radius.lg, padding: '10px 12px', background: T.okWash, animationDelay: `${k * 80}ms` }}>
                        <b style={{ fontFamily: T.heading, fontSize: 22, display: 'block', fontVariantNumeric: 'tabular-nums' }}>{n}</b>
                        <span style={{ fontSize: 12.5, color: T.dim }}>{label}</span>
                      </div>
                    ))}
                  </div>
                  {state.modules.supply_chain && (
                    <p style={{ fontSize: 13, color: T.dim, marginTop: 14, maxWidth: '62ch' }}>
                      Next for supply chain: add your products and distributors from the Distribution menu{answers.supply?.uses_tally ? ', and connect Tally under Distribution → Integrations' : ''}.
                    </p>
                  )}
                  <button type="button" onClick={() => router.push('/dashboard')} style={{ ...primary, marginTop: 16 }}>Open my dashboard</button>
                </>
              )}
            </div>
          </div>
        </div>

        {/* The kinematic chain: one red disc leading its satellites. */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 18px', borderTop: `1px solid ${T.border}`, background: T.panel, flexWrap: 'wrap' }}>
          <div aria-hidden style={{ display: 'flex', alignItems: 'center', flex: 1, minWidth: 150 }}>
            {steps.map((s, k) => (
              <span key={s} style={{ display: 'flex', alignItems: 'center', flex: k ? 1 : 'none', maxWidth: k ? 45 : undefined }}>
                {k > 0 && <span style={{ height: 2, flex: 1, background: k <= index ? T.text : T.border, transition: 'background .35s' }} />}
                <span style={{
                  width: 11, height: 11, borderRadius: '50%', flexShrink: 0, transition: 'all .35s cubic-bezier(.3,1.6,.5,1)',
                  background: k === index ? T.red : k < index ? T.text : T.border, transform: k === index ? 'scale(1.5)' : 'none',
                }} />
              </span>
            ))}
          </div>
          <span style={{ fontFamily: T.mono, fontSize: 10.5, color: T.mute, letterSpacing: '0.06em' }}>{onDone ? 'ALL SET' : `STEP ${index + 1} OF ${steps.length}`}</span>
          {!onBuild && !onDone && (
            <>
              {index === 0
                ? <button type="button" onClick={skip} style={ghost}>Not now</button>
                : <button type="button" onClick={back} disabled={busy || saving} style={ghost}>Back</button>}
              <button type="button" onClick={() => void next()} disabled={busy || saving} style={{ ...primary, opacity: busy || saving ? 0.5 : 1 }}>
                {saving ? 'Saving…' : index === 0 ? "Let's go" : steps[index + 1] === 'build' ? 'Build my Kinematic' : 'Continue'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

const primary: React.CSSProperties = { fontFamily: T.heading, fontWeight: 700, fontSize: 14, borderRadius: T.radius.md, padding: '9px 18px', cursor: 'pointer', background: T.red, color: '#fff', border: `1.5px solid ${T.red}`, whiteSpace: 'nowrap' };
const ghost: React.CSSProperties = { fontFamily: T.heading, fontWeight: 700, fontSize: 14, borderRadius: T.radius.md, padding: '9px 18px', cursor: 'pointer', background: 'none', color: T.dim, border: `1.5px solid ${T.border}`, whiteSpace: 'nowrap' };

function Shell({ children }: { children: React.ReactNode }) {
  return <div style={{ maxWidth: 640, margin: '40px auto', padding: 24, background: T.card, border: `1px solid ${T.border}`, borderRadius: 16 }}>{children}</div>;
}

/** What was actually set up, in numbers. Only lines that are true for this client are shown. */
function summary(a: Answers, s: OnboardingState): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  if (a.team?.imported) out.push([String(a.team.imported), 'people added']);
  if (s.steps.includes('leads') && a.leads?.fields) out.push([String(a.leads.fields.filter((f) => f.enabled !== false).length), 'lead-form fields']);
  if (s.steps.includes('leads') && a.leads?.stages?.length) out.push([String(a.leads.stages.length), 'pipeline stages']);
  if (s.steps.includes('activities') && a.activities?.selected?.length) out.push([String(a.activities.selected.length), 'field activities']);
  if (s.steps.includes('forms') && a.forms?.forms?.length) out.push([String(a.forms.forms.filter((f) => f.enabled !== false).length), 'forms published']);
  if (s.steps.includes('field') && a.field?.shift_start) out.push([a.field.shift_start, 'shift starts']);
  if (s.steps.includes('expenses') && a.expenses) out.push([`₹${a.expenses.auto_approve_under ?? 0}`, 'auto-approval line']);
  const tiles = (a.insights?.crm?.length ?? 0) + (a.insights?.ffm?.length ?? 0);
  if (tiles) out.push([String(tiles), 'dashboard tiles']);
  return out;
}
