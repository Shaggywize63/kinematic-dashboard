'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Hourglass, RefreshCw, TrendingDown, type LucideIcon } from 'lucide-react';
import { crmAi } from '../../../lib/crmApi';
import type { PipelineAnomaly } from '../../../types/crm';
import { Button, Card, Eyebrow, T } from '../../ui';

const KIND_ICON: Record<PipelineAnomaly['kind'], LucideIcon> = {
  lead_volume_drop: TrendingDown,
  win_rate_drop: TrendingDown,
  stage_bottleneck: Hourglass,
};
const SEVERITY_COLOR: Record<PipelineAnomaly['severity'], string> = { high: T.red, medium: '#F59E0B', low: T.dim };

/**
 * Module 7 (pipeline anomaly detection). Unlike every other AI-module
 * component in this app, this isn't on a lead's detail page — it reads the
 * org-wide active-anomalies feed a periodic backend sweep keeps fresh (see
 * pipelineAnomaly.service.ts) and renders nothing when there's nothing open,
 * same "collapses cleanly" convention as PinnedOverviewSection/
 * TelecallerOverviewStrip right below it on this page.
 */
export default function PipelineAnomalyBanner() {
  const [anomalies, setAnomalies] = useState<PipelineAnomaly[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [ackingId, setAckingId] = useState<string | null>(null);

  const load = () => {
    crmAi.listPipelineAnomalies().then((r) => setAnomalies(r.data || [])).catch(() => setAnomalies([]));
  };
  useEffect(() => { load(); }, []);

  const checkNow = async () => {
    setChecking(true);
    try {
      const r = await crmAi.checkPipelineAnomaliesNow();
      setAnomalies(r.data.anomalies || []);
    } catch {
      load();
    } finally {
      setChecking(false);
    }
  };

  const acknowledge = async (id: string) => {
    setAckingId(id);
    try {
      await crmAi.acknowledgePipelineAnomaly(id);
      setAnomalies((prev) => (prev || []).filter((a) => a.id !== id));
    } finally {
      setAckingId(null);
    }
  };

  if (!anomalies || anomalies.length === 0) return null;

  return (
    <Card padding={16}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
        <Eyebrow style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <AlertTriangle aria-hidden size={13} style={{ color: T.red }} />
          Pipeline anomalies{anomalies.length ? ` · ${anomalies.length}` : ''}
        </Eyebrow>
        <Button size="sm" variant="secondary" onClick={checkNow} disabled={checking} icon={<RefreshCw size={13} />}>
          {checking ? 'Checking…' : 'Check now'}
        </Button>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {anomalies.map((a) => {
          const Icon = KIND_ICON[a.kind];
          const href = a.kind === 'stage_bottleneck' ? '/dashboard/crm/pipeline' : a.kind === 'win_rate_drop' ? '/dashboard/crm/deals' : '/dashboard/crm/leads';
          return (
            <div key={a.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '8px 10px', borderRadius: 8, background: 'var(--s1)', border: '1px solid var(--border)' }}>
              <Icon aria-hidden size={16} style={{ color: SEVERITY_COLOR[a.severity], flexShrink: 0, marginTop: 1 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, color: T.text, lineHeight: 1.45 }}>{a.reason}</div>
                <Link href={href} style={{ fontSize: 12, color: T.dim, textDecoration: 'none' }}>View pipeline →</Link>
              </div>
              <Button size="sm" variant="secondary" onClick={() => acknowledge(a.id)} disabled={ackingId === a.id} style={{ flexShrink: 0 }}>
                {ackingId === a.id ? 'Acknowledging…' : 'Acknowledge'}
              </Button>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
