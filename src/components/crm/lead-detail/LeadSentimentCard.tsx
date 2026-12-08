'use client';
import { useState } from 'react';
import { Gauge } from 'lucide-react';
import { crmAi } from '../../../lib/crmApi';
import { Badge, Button, T, type Tone } from '../../ui';
import SectionCard from './SectionCard';
import { fmtIST, relTime } from './format';

const LABEL_TONE: Record<string, Tone> = { negative: 'red', neutral: 'neutral', positive: 'ok' };
const LABEL_TEXT: Record<string, string> = { negative: 'Negative', neutral: 'Neutral', positive: 'Positive' };

/**
 * Module 6 (sentiment-triggered escalation). Reads straight off the lead's
 * own sentiment_* / last_escalated_at / escalation_acknowledged_at columns — no
 * fetch of its own, and no "re-check" button like Modules 4/5 have: a
 * reading only ever comes from an actual inbound WhatsApp reply or rep note
 * (see sentimentEscalation.service.ts), there's nothing static to re-infer
 * from on demand. The only action here is a manager acknowledging an open
 * escalation.
 */
export default function LeadSentimentCard({
  leadId, label, score, reason, updatedAt, lastEscalatedAt, acknowledgedAt,
}: {
  leadId: string;
  label?: 'negative' | 'neutral' | 'positive' | null;
  score?: number | null;
  reason?: string | null;
  updatedAt?: string | null;
  lastEscalatedAt?: string | null;
  acknowledgedAt?: string | null;
}) {
  const [ackOverride, setAckOverride] = useState<string | null>(null);
  const [acking, setAcking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const effectiveAck = ackOverride ?? acknowledgedAt ?? null;
  const needsAttention = !!lastEscalatedAt && (!effectiveAck || new Date(effectiveAck).getTime() < new Date(lastEscalatedAt).getTime());

  const acknowledge = async () => {
    setAcking(true);
    setError(null);
    try {
      await crmAi.acknowledgeSentimentEscalation(leadId);
      setAckOverride(new Date().toISOString());
    } catch (e) {
      setError((e as Error).message || 'Could not acknowledge this.');
    } finally {
      setAcking(false);
    }
  };

  return (
    <SectionCard title="Sentiment" icon={Gauge} accent={needsAttention ? T.red : undefined}>
      {error && <div style={{ fontSize: 13, color: T.red, marginBottom: 12 }}>{error}</div>}

      {!label && !error && (
        <div style={{ fontSize: 13.5, color: T.dim }}>
          No sentiment read yet — this fills in once the lead replies on WhatsApp, or a rep logs a note about what they said.
        </div>
      )}

      {label && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Badge tone={LABEL_TONE[label]} dot>
              {LABEL_TEXT[label]}{score != null ? ` · ${score}` : ''}
            </Badge>
            {updatedAt && (
              <span style={{ fontSize: 12, color: T.mute }} title={fmtIST(updatedAt)}>
                Updated {relTime(updatedAt)}
              </span>
            )}
          </div>
          {reason && <div style={{ fontSize: 13.5, color: T.text, lineHeight: 1.5 }}>{reason}</div>}

          {needsAttention && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 2 }}>
              <span style={{ fontSize: 13, color: T.red, fontWeight: 600 }}>This lead sounds upset and hasn&apos;t been acknowledged yet.</span>
              <Button size="sm" variant="secondary" onClick={acknowledge} disabled={acking}>
                {acking ? 'Acknowledging…' : 'Acknowledge'}
              </Button>
            </div>
          )}
        </div>
      )}
    </SectionCard>
  );
}
