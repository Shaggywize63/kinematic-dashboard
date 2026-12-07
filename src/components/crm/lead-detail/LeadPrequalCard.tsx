'use client';
import { useEffect, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { crmAi } from '../../../lib/crmApi';
import type { ApiError } from '../../../lib/api';
import type { PrequalSession } from '../../../types/crm';
import { Badge, Button, T, type Tone } from '../../ui';
import SectionCard from './SectionCard';
import { fmtIST, relTime } from './format';

const VERDICT_TONE: Record<string, Tone> = { qualified: 'ok', unqualified: 'red', needs_follow_up: 'warn' };
const VERDICT_LABEL: Record<string, string> = { qualified: 'Qualified', unqualified: 'Unqualified', needs_follow_up: 'Needs follow-up' };

const STATUS_LABEL: Record<PrequalSession['status'], string> = {
  active: 'Conversation in progress',
  completed: 'Conversation concluded',
  abandoned: 'Lead stopped replying',
};

/**
 * Module 2 (conversational pre-qualification bot). Self-contained: fetches
 * the lead's most recent pre-qual session on mount (GET is always allowed —
 * only the manual "start" below is gated by the org's opt-in flag) and lets
 * a rep kick off a new WhatsApp conversation when none is in flight.
 *
 * The actual back-and-forth happens over WhatsApp via the inbound webhook
 * (handleInboundReply in leadPrequal.service.ts) — this card is read +
 * kickoff only, not a live chat window.
 */
export default function LeadPrequalCard({ leadId }: { leadId: string }) {
  const [session, setSession] = useState<PrequalSession | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showTranscript, setShowTranscript] = useState(false);

  useEffect(() => {
    let live = true;
    setLoaded(false);
    crmAi.getLeadPrequal(leadId)
      // The contract is PrequalSession | null; guard against anything else (an
      // unexpected shape from a malformed response) collapsing to the `null`
      // branch the rest of this component already renders correctly, rather
      // than treating it as a session and crashing on a missing field below.
      .then((res) => { if (live) setSession(res.data && typeof res.data === 'object' && !Array.isArray(res.data) ? res.data : null); })
      .catch(() => { if (live) setSession(null); })
      .finally(() => { if (live) setLoaded(true); });
    return () => { live = false; };
  }, [leadId]);

  const start = async () => {
    setStarting(true);
    setError(null);
    try {
      const res = await crmAi.startLeadPrequal(leadId);
      setSession(res.data);
      setShowTranscript(true);
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 403) setError('AI pre-qualification is not turned on for your org yet — ask an admin to enable it.');
      else if (err.status === 400) setError("This lead has no phone number to message.");
      else if (err.status === 409) setError('A conversation is already in progress for this lead.');
      else setError(err.message || 'Could not start the pre-qualification conversation.');
    } finally {
      setStarting(false);
    }
  };

  if (!loaded) return null;

  const canStart = !session || session.status !== 'active';
  const q = session?.qualification;

  return (
    <SectionCard
      title="AI pre-qualification"
      icon={MessageCircle}
      aside={canStart && (
        <Button size="sm" onClick={start} disabled={starting}>
          {starting ? 'Starting…' : session ? 'Start new conversation' : 'Start AI pre-qualification'}
        </Button>
      )}
    >
      {error && <div style={{ fontSize: 13, color: T.red, marginBottom: session ? 12 : 0 }}>{error}</div>}

      {!session && !error && (
        <div style={{ fontSize: 13.5, color: T.dim }}>
          Send a short WhatsApp conversation (budget, timeline, decision authority) before a rep calls — the verdict is written back here automatically.
        </div>
      )}

      {session && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Badge tone={session.status === 'active' ? 'info' : session.status === 'abandoned' ? 'warn' : 'neutral'} dot>
              {STATUS_LABEL[session.status]}
            </Badge>
            {q && <Badge tone={VERDICT_TONE[q.verdict]} dot>{VERDICT_LABEL[q.verdict]} · {q.score}</Badge>}
            <span style={{ fontSize: 12, color: T.mute }} title={fmtIST(session.last_message_at)}>
              Last message {relTime(session.last_message_at)}
            </span>
          </div>

          {q?.requirement_summary && <div style={{ fontSize: 13.5, color: T.text, lineHeight: 1.5 }}>{q.requirement_summary}</div>}
          {q && (q.budget_band || q.timeline || q.decision_maker) && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '8px 16px' }}>
              {q.budget_band && (
                <div>
                  <div style={{ fontSize: 11, color: T.mute, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.4 }}>Budget</div>
                  <div style={{ fontSize: 13.5, color: T.text, marginTop: 2 }}>{q.budget_band}</div>
                </div>
              )}
              {q.timeline && (
                <div>
                  <div style={{ fontSize: 11, color: T.mute, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.4 }}>Timeline</div>
                  <div style={{ fontSize: 13.5, color: T.text, marginTop: 2 }}>{q.timeline}</div>
                </div>
              )}
              {q.decision_maker && (
                <div>
                  <div style={{ fontSize: 11, color: T.mute, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.4 }}>Decision maker</div>
                  <div style={{ fontSize: 13.5, color: T.text, marginTop: 2 }}>{q.decision_maker}</div>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowTranscript((v) => !v)}
            style={{ background: 'transparent', border: 'none', padding: 0, color: T.info, fontSize: 12.5, fontWeight: 600, cursor: 'pointer', textAlign: 'left', width: 'fit-content' }}
          >
            {showTranscript ? 'Hide transcript' : `Show transcript (${session.transcript.length})`}
          </button>

          {showTranscript && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 280, overflowY: 'auto', padding: 2 }}>
              {session.transcript.map((t, i) => (
                <div
                  key={i}
                  style={{
                    alignSelf: t.role === 'bot' ? 'flex-start' : 'flex-end',
                    maxWidth: '85%',
                    background: t.role === 'bot' ? 'var(--s3)' : T.infoWash,
                    color: T.text,
                    borderRadius: 10,
                    padding: '8px 11px',
                    fontSize: 13,
                    lineHeight: 1.45,
                    overflowWrap: 'anywhere',
                  }}
                >
                  {t.content}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </SectionCard>
  );
}
