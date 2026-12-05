'use client';
import { useCallback, useEffect, useState } from 'react';
import { onboardingApi, onboardingError, crmTiles, ffmTiles, type OperatorRow, type OperatorAnswers } from '../../lib/onboarding';

/**
 * The server reports insight tiles by their widget TYPE, not their title, because the titles live here in the
 * widget catalogue — duplicating them server-side would let the two drift. So this one step is relabelled from
 * the raw answers using the same catalogue the wizard offered them from.
 */
const TILE_TITLE: Record<string, string> = Object.fromEntries([...crmTiles(), ...ffmTiles()].map((t) => [t.type, t.title]));

const insightLines = (raw: Record<string, unknown> | undefined): string[] => {
  const ins = (raw?.insights ?? {}) as { crm?: unknown; ffm?: unknown };
  const named = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => TILE_TITLE[String(x)] ?? String(x)) : []);
  const crm = named(ins.crm);
  const ffm = named(ins.ffm);
  return [
    crm.length ? `Lead tiles (${crm.length}): ${crm.join(', ')}` : '',
    ffm.length ? `Field-force tiles (${ffm.length}): ${ffm.join(', ')}` : '',
  ].filter(Boolean);
};

/**
 * What a failed job was trying to do, from its id. The ids are minted by `planJobs` in lib/onboarding.ts, which
 * is the source of truth for this list; anything unrecognised falls back to showing the id itself, which is
 * still more use than hiding it.
 */
const JOB_LABEL: Array<[RegExp, string]> = [
  [/^lead\.source\./, 'Adding a lead source'],
  [/^lead\.(field|business_type)/, 'Building the lead form'],
  [/^lead\.(pipeline|stage\.)/, 'Laying out the pipeline'],
  [/^lead\.reminders$/, 'Setting follow-up reminders'],
  [/^activity\./, 'Setting up a field activity'],
  [/^form\./, 'Building a form'],
  [/^field\.attendance$/, 'Attendance and shift rules'],
  [/^expense\.policy$/, 'Writing the expense policy'],
  [/^insight\.crm\./, 'Pinning a lead tile to the dashboard'],
  [/^insight\.ffm\./, 'Pinning a field-force tile to the dashboard'],
];
const jobLabel = (id: string): string => {
  const hit = JOB_LABEL.find(([re]) => re.test(id));
  const tile = /^insight\.(crm|ffm)\.(.+)$/.exec(id);
  const named = tile ? `${hit?.[1] ?? id} — ${TILE_TITLE[tile[2]] ?? tile[2]}` : hit?.[1];
  return named ?? id;
};

const STATUS: Record<string, { label: string; tone: string; note: string }> = {
  none: { label: 'Not opened', tone: 'var(--mute)', note: 'This client has not been asked to set up. They see nothing until you open it.' },
  pending: { label: 'Waiting for the client', tone: 'var(--warn)', note: 'Their admin will be taken to the setup the next time they sign in.' },
  in_progress: { label: 'In progress', tone: 'var(--info)', note: 'Their admin has started and can resume from any device.' },
  completed: { label: 'Completed', tone: 'var(--ok)', note: 'The setup finished. Open it again to let them revise their answers.' },
  skipped: { label: 'Skipped by the client', tone: 'var(--mute)', note: 'They chose "Not now". Open it again to offer it once more.' },
};

const when = (iso: string | null): string => {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }) + ' IST';
  } catch { return ''; }
};

/**
 * Client Management → Onboarding. Where this client stands in the KINI-led setup, and the one control an
 * operator needs: open it (or open it again).
 *
 * Opening is what makes the client's admin see the setup on their next sign-in. A client that has never
 * been opened sees nothing at all, which is why every existing client is unaffected. Re-opening keeps
 * their answers and the record of what was already configured — asking again never configures twice.
 *
 * The questions the client is asked follow the modules ticked on this same page, so the order of work is:
 * tick the modules, save, then open the setup.
 *
 * "See their answers" is the other half: what the client actually chose, and — above all — the setup steps the
 * server REFUSED. A run can report "completed" with pieces of it failed, which is how four failed dashboard
 * pins went unnoticed until a client reported that onboarding "was not happening".
 */
export default function ClientOnboardingPanel({ clientId }: { clientId: string }) {
  const [row, setRow] = useState<OperatorRow | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [answers, setAnswers] = useState<OperatorAnswers | null>(null);
  const [showing, setShowing] = useState(false);
  const [loadingAnswers, setLoadingAnswers] = useState(false);
  const [answersError, setAnswersError] = useState('');

  const load = useCallback(() => {
    onboardingApi.operatorList()
      .then((rows) => { setRow(rows.find((r) => r.client_id === clientId) ?? null); setError(''); })
      .catch((e) => setError(onboardingError(e, 'The onboarding status could not be loaded.')))
      .finally(() => setLoaded(true));
  }, [clientId]);
  useEffect(() => { load(); }, [load]);

  const open = async () => {
    setBusy(true); setError('');
    try { await onboardingApi.operatorStart(clientId); setAnswers(null); load(); }
    catch (e) { setError(onboardingError(e, 'Onboarding could not be opened for this client.')); }
    finally { setBusy(false); }
  };

  const reveal = async () => {
    if (showing) { setShowing(false); return; }
    setShowing(true);
    if (answers) return;              // already fetched this visit
    setLoadingAnswers(true); setAnswersError('');
    try { setAnswers(await onboardingApi.operatorAnswers(clientId)); }
    catch (e) { setAnswersError(onboardingError(e, 'Their answers could not be loaded.')); }
    finally { setLoadingAnswers(false); }
  };

  const s = STATUS[row?.status ?? 'none'] ?? STATUS.none;
  const canOpen = !row || row.status === 'completed' || row.status === 'skipped';
  return (
    <div style={{ background: 'var(--s3)', borderRadius: 16, padding: 16, border: '1px solid var(--border)' }}>
      {!loaded ? <span style={{ fontSize: 12, color: 'var(--dim)' }}>Loading…</span> : (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span data-testid="onboarding-status" style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: s.tone, border: `1px solid ${s.tone}`, borderRadius: 6, padding: '2px 8px' }}>{s.label}</span>
            {row && (row.jobs_done > 0 || row.jobs_failed > 0) && (
              <span style={{ fontSize: 12, color: 'var(--dim)' }}>{row.jobs_done} configured{row.jobs_failed ? ` · ${row.jobs_failed} need a look` : ''}</span>
            )}
            {row?.updated_at && <span style={{ fontSize: 12, color: 'var(--mute)' }}>Last activity {when(row.completed_at ?? row.updated_at)}</span>}
            {row && (
              <button type="button" onClick={reveal} data-testid="onboarding-answers-toggle" aria-expanded={showing} style={{ marginLeft: canOpen ? undefined : 'auto', background: 'transparent', border: '1px solid var(--border)', color: 'var(--fg)', height: 30, padding: '0 12px', borderRadius: 7, fontSize: 12.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
                {showing ? 'Hide their answers' : 'See their answers'}
              </button>
            )}
            {canOpen && (
              <button type="button" onClick={open} disabled={busy} style={{ marginLeft: 'auto', background: 'var(--red)', border: '1px solid var(--red)', color: '#fff', height: 30, padding: '0 14px', borderRadius: 7, fontSize: 12.5, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', opacity: busy ? 0.6 : 1 }}>
                {busy ? 'Opening…' : row ? 'Open the setup again' : 'Start onboarding'}
              </button>
            )}
          </div>
          <p style={{ fontSize: 12, color: 'var(--dim)', margin: '10px 0 0', lineHeight: 1.5 }}>
            {s.note} KINI asks only about the modules ticked above, so set those first.
          </p>
          {error && <p role="alert" style={{ fontSize: 12, color: 'var(--red)', margin: '8px 0 0' }}>{error}</p>}

          {showing && (
            <div data-testid="onboarding-answers" style={{ marginTop: 14, borderTop: '1px solid var(--border)', paddingTop: 14 }}>
              {loadingAnswers && <span style={{ fontSize: 12, color: 'var(--dim)' }}>Loading their answers…</span>}
              {answersError && <p role="alert" style={{ fontSize: 12, color: 'var(--red)', margin: 0 }}>{answersError}</p>}

              {answers && (
                <>
                  {/* The jobs that did NOT apply, first. A setup can read "completed" with pieces of it refused by
                      the server, and that is the one thing on this panel somebody has to act on. */}
                  {answers.failures.length > 0 && (
                    <div data-testid="onboarding-failures" style={{ background: 'color-mix(in srgb, var(--red) 8%, transparent)', border: '1px solid var(--red)', borderRadius: 10, padding: 12, marginBottom: 14 }}>
                      <p style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--red)', margin: '0 0 8px' }}>
                        {answers.failures.length} of {answers.jobs_done + answers.failures.length} setup steps did not apply
                      </p>
                      <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
                        {answers.failures.map((f) => (
                          <li key={f.id} style={{ fontSize: 12, color: 'var(--fg)', lineHeight: 1.5 }}>
                            <strong style={{ fontWeight: 600 }}>{jobLabel(f.id)}</strong>
                            <span style={{ color: 'var(--dim)' }}> — {f.detail}</span>
                            {f.at && <span style={{ color: 'var(--mute)' }}> ({when(f.at)})</span>}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {answers.sections.length === 0 ? (
                    <p style={{ fontSize: 12, color: 'var(--dim)', margin: 0 }}>
                      They have not answered anything yet.
                    </p>
                  ) : (
                    <div style={{ display: 'grid', gap: 14 }}>
                      {answers.sections.map((sec) => {
                        const tiles = sec.step === 'insights' ? insightLines(answers.raw) : [];
                        const lines = tiles.length > 0 ? tiles : sec.lines;
                        return (
                          <div key={sec.step} style={{ minWidth: 0 }}>
                            <p style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--mute)', margin: '0 0 6px' }}>{sec.label}</p>
                            <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }}>
                              {lines.map((l, i) => (
                                <li key={i} style={{ fontSize: 12.5, color: 'var(--fg)', lineHeight: 1.55, overflowWrap: 'anywhere' }}>{l}</li>
                              ))}
                            </ul>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Name the steps they were asked but left empty: on a completed setup that is the gap, and on one
                      still running it is simply where they are. Only steps that can hold an answer count. */}
                  {(() => {
                    const answered = new Set(answers.sections.map((x) => x.step));
                    const blank = answers.answerable.filter((x) => !answered.has(x.step));
                    if (blank.length === 0) return null;
                    return (
                      <p data-testid="onboarding-blank-steps" style={{ fontSize: 12, color: 'var(--mute)', margin: '12px 0 0', lineHeight: 1.5 }}>
                        {answers.status === 'completed' ? 'Left blank: ' : 'Not answered yet: '}
                        {blank.map((x) => x.label).join(', ')}
                      </p>
                    );
                  })()}
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
