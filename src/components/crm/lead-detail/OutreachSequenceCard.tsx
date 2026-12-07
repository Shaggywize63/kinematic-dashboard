'use client';
import { useCallback, useEffect, useState } from 'react';
import { Send, Mail, CheckSquare, Pencil } from 'lucide-react';
import { crmAi } from '../../../lib/crmApi';
import type { ApiError } from '../../../lib/api';
import type { OutreachSequence, OutreachStep } from '../../../types/crm';
import { Badge, Button, T, type Tone } from '../../ui';
import SectionCard from './SectionCard';
import { fmtIST, relTime } from './format';

const SEQ_STATUS_LABEL: Record<OutreachSequence['status'], string> = {
  draft: 'Draft — not sent yet',
  active: 'Active',
  paused: 'Paused',
  completed: 'Completed',
  cancelled: 'Cancelled',
};
const SEQ_STATUS_TONE: Record<OutreachSequence['status'], Tone> = {
  draft: 'neutral', active: 'info', paused: 'warn', completed: 'ok', cancelled: 'neutral',
};
const STEP_STATUS_TONE: Record<OutreachStep['status'], Tone> = {
  pending: 'neutral', sent: 'ok', failed: 'red', skipped: 'neutral',
};

/**
 * Module 8 (AI-drafted outreach sequences). ONE LLM call drafts 3-5 steps
 * (email or task); the rep can edit any step while it's still a draft, then
 * activates it. From there it's purely mechanical — a backend sweep sends
 * each due step on its own, no further LLM calls and nothing to re-poll
 * here beyond a plain refetch.
 */
export default function OutreachSequenceCard({ leadId }: { leadId: string }) {
  const [sequences, setSequences] = useState<OutreachSequence[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [goal, setGoal] = useState('');
  const [showGoalInput, setShowGoalInput] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingStep, setEditingStep] = useState<string | null>(null);
  const [editSubject, setEditSubject] = useState('');
  const [editBody, setEditBody] = useState('');

  const load = useCallback(() => {
    setLoaded(false);
    crmAi.getOutreachSequences(leadId)
      .then((res) => setSequences(res.data ?? []))
      .catch(() => setSequences([]))
      .finally(() => setLoaded(true));
  }, [leadId]);

  useEffect(() => { load(); }, [load]);

  const draft = async () => {
    setDrafting(true);
    setError(null);
    try {
      const res = await crmAi.draftOutreachSequence(leadId, goal.trim() || undefined);
      if (!res.data) {
        setError('Could not draft a sequence right now — try again in a moment.');
      } else {
        setSequences((prev) => [res.data!, ...prev]);
        setShowGoalInput(false);
        setGoal('');
      }
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 404) setError('Lead not found.');
      else if (err.status === 409) setError('This lead already has an outreach sequence in progress.');
      else setError(err.message || 'Could not draft a sequence.');
    } finally {
      setDrafting(false);
    }
  };

  const act = async (seq: OutreachSequence, action: 'activate' | 'pause' | 'resume' | 'cancel') => {
    setBusyId(seq.id);
    setError(null);
    try {
      if (action === 'activate') {
        const res = await crmAi.activateOutreachSequence(seq.id);
        setSequences((prev) => prev.map((s) => (s.id === seq.id ? res.data : s)));
      } else {
        const fn = action === 'pause' ? crmAi.pauseOutreachSequence : action === 'resume' ? crmAi.resumeOutreachSequence : crmAi.cancelOutreachSequence;
        await fn(seq.id);
        load();
      }
    } catch (e) {
      setError((e as ApiError).message || 'Could not update the sequence.');
    } finally {
      setBusyId(null);
    }
  };

  const startEditStep = (step: OutreachStep) => {
    setEditingStep(step.id);
    setEditSubject(step.subject ?? '');
    setEditBody(step.body);
  };

  const saveStep = async (seq: OutreachSequence, step: OutreachStep) => {
    setBusyId(step.id);
    try {
      const updated = await crmAi.updateOutreachStep(step.id, {
        subject: step.channel === 'email' ? editSubject.trim() || null : null,
        body: editBody.trim(),
      });
      setSequences((prev) => prev.map((s) => (s.id !== seq.id ? s : {
        ...s, steps: s.steps.map((st) => (st.id === step.id ? updated.data : st)),
      })));
      setEditingStep(null);
    } catch (e) {
      setError((e as ApiError).message || 'Could not save this step.');
    } finally {
      setBusyId(null);
    }
  };

  if (!loaded) return null;

  const latest = sequences[0] ?? null;
  const canDraftNew = !latest || latest.status === 'completed' || latest.status === 'cancelled';
  const earlier = sequences.slice(1);

  return (
    <SectionCard
      title="AI outreach sequence"
      icon={Send}
      aside={canDraftNew && !showGoalInput && (
        <Button size="sm" onClick={() => setShowGoalInput(true)} disabled={drafting}>
          {latest ? 'Draft new sequence' : 'Draft outreach sequence'}
        </Button>
      )}
    >
      {error && <div style={{ fontSize: 13, color: T.red, marginBottom: 12 }}>{error}</div>}

      {showGoalInput && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: latest ? 16 : 0 }}>
          <input
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder={'Optional goal (e.g. "re-engage, gone quiet for 2 weeks")'}
            style={{ width: '100%', boxSizing: 'border-box', background: T.field, color: T.text, border: `1px solid ${T.border}`, borderRadius: T.radius.sm, padding: '7px 10px', fontSize: 12.5, fontFamily: 'inherit' }}
          />
          <div style={{ display: 'flex', gap: 8 }}>
            <Button size="sm" onClick={draft} disabled={drafting}>{drafting ? 'Drafting…' : 'Draft with AI'}</Button>
            <Button size="sm" variant="ghost" onClick={() => { setShowGoalInput(false); setGoal(''); }} disabled={drafting}>Cancel</Button>
          </div>
        </div>
      )}

      {!latest && !showGoalInput && !error && (
        <div style={{ fontSize: 13.5, color: T.dim }}>
          Draft a multi-step follow-up plan — a ready-to-send email or two, plus reminder tasks — for a rep to review and activate.
        </div>
      )}

      {latest && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Badge tone={SEQ_STATUS_TONE[latest.status]} dot>{SEQ_STATUS_LABEL[latest.status]}</Badge>
            {latest.goal && <span style={{ fontSize: 12.5, color: T.dim }}>&ldquo;{latest.goal}&rdquo;</span>}
            <span style={{ fontSize: 12, color: T.mute }} title={fmtIST(latest.created_at)}>
              Drafted {relTime(latest.created_at)}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {latest.steps.map((step) => {
              const isEditing = editingStep === step.id;
              const canEdit = latest.status === 'draft';
              return (
                <div key={step.id} style={{ display: 'flex', gap: 10, padding: '8px 10px', background: 'var(--s3)', borderRadius: T.radius.sm }}>
                  <div style={{ flexShrink: 0, color: T.mute, paddingTop: 1 }}>
                    {step.channel === 'email' ? <Mail size={15} /> : <CheckSquare size={15} />}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 11.5, color: T.mute, fontWeight: 600 }}>
                        Day {step.day_offset}{step.channel === 'email' ? ' · Email' : ' · Task'}
                      </span>
                      <Badge tone={STEP_STATUS_TONE[step.status]} dot>{step.status}</Badge>
                      {step.scheduled_at && step.status === 'pending' && (
                        <span style={{ fontSize: 11, color: T.mute }} title={fmtIST(step.scheduled_at)}>
                          due {relTime(step.scheduled_at)}
                        </span>
                      )}
                      {step.failure_reason && <span style={{ fontSize: 11, color: T.red }}>{step.failure_reason}</span>}
                      {canEdit && !isEditing && (
                        <button type="button" onClick={() => startEditStep(step)} title="Edit this step"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: 'transparent', border: 'none', color: 'var(--accent)', fontSize: 11, fontWeight: 700, cursor: 'pointer', padding: 0, fontFamily: 'inherit' }}>
                          <Pencil size={11} strokeWidth={2} />Edit
                        </button>
                      )}
                    </div>

                    {isEditing ? (
                      <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {step.channel === 'email' && (
                          <input
                            value={editSubject}
                            onChange={(e) => setEditSubject(e.target.value)}
                            placeholder="Subject"
                            style={{ width: '100%', boxSizing: 'border-box', background: T.field, color: T.text, border: `1px solid ${T.border}`, borderRadius: T.radius.sm, padding: '6px 9px', fontSize: 12.5, fontFamily: 'inherit' }}
                          />
                        )}
                        <textarea
                          value={editBody}
                          onChange={(e) => setEditBody(e.target.value)}
                          rows={3}
                          autoFocus
                          style={{ width: '100%', boxSizing: 'border-box', background: T.field, color: T.text, border: `1px solid ${T.border}`, borderRadius: T.radius.sm, padding: '6px 9px', fontSize: 12.5, lineHeight: 1.5, fontFamily: 'inherit', resize: 'vertical' }}
                        />
                        <div style={{ display: 'flex', gap: 8 }}>
                          <Button size="sm" onClick={() => saveStep(latest, step)} disabled={busyId === step.id}>
                            {busyId === step.id ? 'Saving…' : 'Save'}
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setEditingStep(null)} disabled={busyId === step.id}>Cancel</Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {step.subject && <div style={{ fontSize: 12.5, color: T.text, fontWeight: 600, marginTop: 4 }}>{step.subject}</div>}
                        <div style={{ fontSize: 12.5, color: T.dim, marginTop: 2, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{step.body}</div>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {latest.status === 'draft' && (
              <>
                <Button size="sm" onClick={() => act(latest, 'activate')} disabled={busyId === latest.id}>
                  {busyId === latest.id ? 'Activating…' : 'Activate sequence'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => act(latest, 'cancel')} disabled={busyId === latest.id}>Discard draft</Button>
              </>
            )}
            {latest.status === 'active' && (
              <>
                <Button size="sm" variant="secondary" onClick={() => act(latest, 'pause')} disabled={busyId === latest.id}>Pause</Button>
                <Button size="sm" variant="ghost" onClick={() => act(latest, 'cancel')} disabled={busyId === latest.id}>Cancel</Button>
              </>
            )}
            {latest.status === 'paused' && (
              <>
                <Button size="sm" onClick={() => act(latest, 'resume')} disabled={busyId === latest.id}>Resume</Button>
                <Button size="sm" variant="ghost" onClick={() => act(latest, 'cancel')} disabled={busyId === latest.id}>Cancel</Button>
              </>
            )}
          </div>

          {earlier.length > 0 && (
            <details style={{ marginTop: 4 }}>
              <summary style={{ fontSize: 12, color: T.mute, cursor: 'pointer' }}>{earlier.length} earlier sequence{earlier.length > 1 ? 's' : ''}</summary>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
                {earlier.map((s) => (
                  <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                    <Badge tone={SEQ_STATUS_TONE[s.status]} dot>{SEQ_STATUS_LABEL[s.status]}</Badge>
                    <span style={{ color: T.mute }} title={fmtIST(s.created_at)}>{relTime(s.created_at)}</span>
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>
      )}
    </SectionCard>
  );
}
