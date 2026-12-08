'use client';
import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { crmAi } from '../../../lib/crmApi';
import type { LeadEnrichmentResult } from '../../../types/crm';
import { Badge, Button, T, type Tone } from '../../ui';
import SectionCard from './SectionCard';
import { fmtIST, relTime } from './format';

const SIZE_LABEL: Record<string, string> = { micro: 'Micro', small: 'Small', medium: 'Medium', large: 'Large', enterprise: 'Enterprise' };
const BAND_TONE: Record<string, Tone> = { low: 'neutral', medium: 'warn', high: 'red' };
const BAND_LABEL: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High' };

type EnrichmentFields = {
  industry?: string | null;
  company_size_band?: LeadEnrichmentResult['company_size_band'];
  value_band?: LeadEnrichmentResult['value_band'];
  urgency?: LeadEnrichmentResult['urgency'];
  summary?: string | null;
  updated_at?: string | null;
};

/**
 * Module 4 (lead enrichment). Reads straight off the lead's own
 * `enrichment_*` columns (written once by a fire-and-forget call right
 * after create — see leadEnrichment.service.ts) — no fetch of its own. The
 * "Enrich now" button re-runs it on demand (a never-enriched older lead, or
 * one whose requirement changed since) and overrides local state with
 * whatever comes back; nothing is written server-side when the model call
 * fails, so a null result here just means "still showing the last known
 * values".
 */
export default function LeadEnrichmentCard({
  leadId, industry, companySize, valueBand, urgency, summary, updatedAt,
}: {
  leadId: string;
  industry?: string | null;
  companySize?: LeadEnrichmentResult['company_size_band'];
  valueBand?: LeadEnrichmentResult['value_band'];
  urgency?: LeadEnrichmentResult['urgency'];
  summary?: string | null;
  updatedAt?: string | null;
}) {
  const [override, setOverride] = useState<EnrichmentFields | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const f: EnrichmentFields = override ?? { industry, company_size_band: companySize, value_band: valueBand, urgency, summary, updated_at: updatedAt };
  const hasAny = !!(f.industry || f.company_size_band || f.value_band || f.urgency || f.summary);

  const run = async () => {
    setRunning(true);
    setError(null);
    try {
      const res = await crmAi.enrichLead(leadId);
      if (res.data) setOverride(res.data);
      else setError('Not enough information on this lead to enrich it yet.');
    } catch (e) {
      setError((e as Error).message || 'Could not enrich this lead.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <SectionCard
      title="AI enrichment"
      icon={Sparkles}
      aside={<Button size="sm" variant="ghost" onClick={run} disabled={running}>{running ? 'Enriching…' : 'Enrich now'}</Button>}
    >
      {error && <div style={{ fontSize: 13, color: T.red, marginBottom: hasAny ? 12 : 0 }}>{error}</div>}

      {!hasAny && !error && (
        <div style={{ fontSize: 13.5, color: T.dim }}>
          A quick AI read of this lead's industry, company size, likely deal size and urgency — inferred from what's already on the record.
        </div>
      )}

      {hasAny && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {f.industry && <Badge tone="neutral">{f.industry}</Badge>}
            {f.company_size_band && <Badge tone="neutral">{SIZE_LABEL[f.company_size_band]} company</Badge>}
            {f.value_band && <Badge tone={BAND_TONE[f.value_band]} dot>Deal size: {BAND_LABEL[f.value_band]}</Badge>}
            {f.urgency && <Badge tone={BAND_TONE[f.urgency]} dot>Urgency: {BAND_LABEL[f.urgency]}</Badge>}
            {f.updated_at && (
              <span style={{ fontSize: 12, color: T.mute }} title={fmtIST(f.updated_at)}>
                Updated {relTime(f.updated_at)}
              </span>
            )}
          </div>
          {f.summary && <div style={{ fontSize: 13.5, color: T.text, lineHeight: 1.5 }}>{f.summary}</div>}
        </div>
      )}
    </SectionCard>
  );
}
