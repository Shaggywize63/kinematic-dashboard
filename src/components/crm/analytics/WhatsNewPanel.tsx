'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronUp, Megaphone } from 'lucide-react';
import { LEAD_MANAGEMENT_CHANGELOG } from '../../../lib/leadManagementChangelog';
import { istDate } from '../../../lib/istTime';
import { Button, Card, Eyebrow, T } from '../../ui';

const ACK_KEY = 'kinematic_whats_new_leads_ack';

function readAck(): string | null {
  if (typeof window === 'undefined') return null;
  try { return window.localStorage.getItem(ACK_KEY); } catch { return null; }
}
function writeAck(id: string): void {
  if (typeof window === 'undefined') return;
  try { window.localStorage.setItem(ACK_KEY, id); } catch { /* ignore (private mode / disabled storage) */ }
}

/**
 * Always-on changelog for the Lead Management module, at the very top of the
 * CRM dashboard. Unlike PipelineAnomalyBanner / VoiceOfCustomerBanner right
 * below it, this never returns null \u2014 LEAD_MANAGEMENT_CHANGELOG is a static
 * list, not a live feed, so there's always something to show.
 *
 * It opens expanded the first time a browser sees the newest entry, and
 * collapses to a slim bar once acknowledged ("Got it") or manually collapsed.
 * Prepending a new entry to LEAD_MANAGEMENT_CHANGELOG with a new id
 * re-opens it for every browser \u2014 same "bump the id to re-announce"
 * convention as lib/intros.ts and lib/whatsNew.ts.
 */
export default function WhatsNewPanel() {
  const latest = LEAD_MANAGEMENT_CHANGELOG[0];
  const [mounted, setMounted] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    setExpanded(readAck() !== latest?.id);
    setMounted(true);
  }, [latest?.id]);

  if (!latest || !mounted) return null; // SSR-safe: expand state depends on localStorage, avoid a hydration flash

  const dismiss = () => {
    writeAck(latest.id);
    setExpanded(false);
  };

  return (
    <div data-testid="whats-new-panel">
      <Card padding={16}>
        <div
          role="button"
          tabIndex={0}
          onClick={() => setExpanded((e) => !e)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setExpanded((v) => !v); } }}
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, cursor: 'pointer' }}
        >
          <Eyebrow style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Megaphone aria-hidden size={13} style={{ color: T.info }} />
            What&rsquo;s new in Lead Management
          </Eyebrow>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            {!expanded && (
              <span style={{ fontSize: 12, color: T.dim, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {latest.title}
              </span>
            )}
            {expanded ? <ChevronUp aria-hidden size={16} style={{ color: T.dim, flexShrink: 0 }} /> : <ChevronDown aria-hidden size={16} style={{ color: T.dim, flexShrink: 0 }} />}
          </div>
        </div>

        {expanded && (
          <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {LEAD_MANAGEMENT_CHANGELOG.map((c) => (
              <div key={c.id} style={{ padding: '8px 10px', borderRadius: 8, background: 'var(--s1)', border: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: T.text }}>{c.title}</div>
                  <div style={{ fontSize: 11, color: T.mute, flexShrink: 0 }}>{istDate(c.date)}</div>
                </div>
                <div style={{ fontSize: 12, color: T.dim, lineHeight: 1.45, marginTop: 2 }}>{c.description}</div>
                {c.href && (
                  <Link href={c.href} style={{ fontSize: 12, color: T.info, textDecoration: 'none' }}>
                    Open Leads &rarr;
                  </Link>
                )}
              </div>
            ))}
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button size="sm" variant="secondary" onClick={dismiss}>Got it</Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
