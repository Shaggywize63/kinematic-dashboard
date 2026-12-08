'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Copy } from 'lucide-react';
import { crmAi, crmLeads } from '../../../lib/crmApi';
import type { DuplicateFlag } from '../../../types/crm';
import { Badge, Button, T } from '../../ui';
import SectionCard from './SectionCard';
import { fmtIST, relTime } from './format';

/**
 * Module 5 (semantic duplicate detection). Reads straight off the lead's own
 * duplicate_* columns (written once by a fire-and-forget call right after
 * create — see leadDuplicate.service.ts) — no fetch of its own for the flag
 * itself. Only fetches the matched lead's name/company to show which record
 * it's pointing at. "Check again" re-runs it on demand; "Not a duplicate"
 * dismisses the flag without touching the match data (a later re-check can
 * re-flag it).
 */
export default function LeadDuplicateCard({
  leadId, duplicateOfLeadId, confidence, reason, checkedAt, dismissed,
}: {
  leadId: string;
  duplicateOfLeadId?: string | null;
  confidence?: 'medium' | 'high' | null;
  reason?: string | null;
  checkedAt?: string | null;
  dismissed?: boolean;
}) {
  const [override, setOverride] = useState<DuplicateFlag | null>(null);
  const [dismissedOverride, setDismissedOverride] = useState<boolean | null>(null);
  const [matchName, setMatchName] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const flag: DuplicateFlag = override ?? {
    duplicate_of_lead_id: duplicateOfLeadId ?? null,
    confidence: confidence ?? null,
    reason: reason ?? null,
    checked_at: checkedAt ?? '',
  };
  const isDismissed = dismissedOverride ?? dismissed ?? false;
  const active = !!flag.duplicate_of_lead_id && !isDismissed;

  useEffect(() => {
    if (!active || !flag.duplicate_of_lead_id) { setMatchName(null); return; }
    let cancelled = false;
    crmLeads.get(flag.duplicate_of_lead_id).then((res) => {
      if (cancelled) return;
      const m = res.data;
      const name = m.display_name || [m.first_name, m.last_name].filter(Boolean).join(' ').trim() || m.company || null;
      setMatchName(name);
    }).catch(() => { if (!cancelled) setMatchName(null); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, flag.duplicate_of_lead_id]);

  const check = async () => {
    setRunning(true);
    setError(null);
    try {
      const res = await crmAi.checkLeadDuplicates(leadId);
      if (res.data) { setOverride(res.data); setDismissedOverride(false); }
      else setError('Could not check for duplicates right now — try again shortly.');
    } catch (e) {
      setError((e as Error).message || 'Could not check for duplicates.');
    } finally {
      setRunning(false);
    }
  };

  const dismiss = async () => {
    setDismissing(true);
    setError(null);
    try {
      await crmAi.dismissLeadDuplicate(leadId);
      setDismissedOverride(true);
    } catch (e) {
      setError((e as Error).message || 'Could not dismiss this flag.');
    } finally {
      setDismissing(false);
    }
  };

  return (
    <SectionCard
      title="Possible duplicate"
      icon={Copy}
      accent={active ? T.red : undefined}
      aside={
        <Button size="sm" variant="ghost" onClick={check} disabled={running}>
          {running ? 'Checking…' : flag.checked_at ? 'Check again' : 'Check for duplicates'}
        </Button>
      }
    >
      {error && <div style={{ fontSize: 13, color: T.red, marginBottom: active ? 12 : 0 }}>{error}</div>}

      {!active && !error && (
        <div style={{ fontSize: 13.5, color: T.dim }}>
          {flag.checked_at
            ? 'No likely duplicate found the last time this was checked.'
            : "Checks this lead against the org's other leads for a likely duplicate — the same person or enquiry under a different spelling, number or channel."}
        </div>
      )}

      {active && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Badge tone={flag.confidence === 'high' ? 'red' : 'warn'} dot>
              {flag.confidence === 'high' ? 'High confidence' : 'Medium confidence'}
            </Badge>
            {flag.checked_at && (
              <span style={{ fontSize: 12, color: T.mute }} title={fmtIST(flag.checked_at)}>
                Checked {relTime(flag.checked_at)}
              </span>
            )}
          </div>
          <div style={{ fontSize: 13.5, color: T.text, lineHeight: 1.5 }}>
            Looks like it might be the same as{' '}
            <Link href={`/dashboard/crm/leads/${flag.duplicate_of_lead_id}`} style={{ color: T.info, fontWeight: 600 }}>
              {matchName ?? 'another lead'}
            </Link>
            .
          </div>
          {flag.reason && <div style={{ fontSize: 13, color: T.dim, lineHeight: 1.5 }}>{flag.reason}</div>}
          <div>
            <Button size="sm" variant="secondary" onClick={dismiss} disabled={dismissing}>
              {dismissing ? 'Dismissing…' : 'Not a duplicate'}
            </Button>
          </div>
        </div>
      )}
    </SectionCard>
  );
}
