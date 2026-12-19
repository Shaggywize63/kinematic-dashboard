'use client';
/**
 * CRM Settings → DSR Requests (DPDP §11-§14) — admin triage.
 *
 * Correction/erasure requests a rep raised about their own data (see the "My
 * Data & Privacy" panel on /dashboard/profile) land here as dsr_requests
 * rows. Defaults to open + in_progress since those are the ones that need
 * attention; the full history is one filter away. Mirrors the grievance
 * triage shape — a list with a status filter, and a small modal to change
 * status + leave a note — rather than inventing a new one.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, type DsrRequest, type DsrRequestStatus } from '../../../../../lib/api';
import { useClient } from '../../../../../context/ClientContext';
import { usePageTitle } from '../../../../../lib/pageTitle';
import {
  Badge, Button, Card, EmptyState, Field, PageHeader, Select, Textarea, T, Tone, useIsCompact,
} from '../../../../../components/ui';

type FilterValue = 'active' | 'all' | DsrRequestStatus;

const FILTERS: Array<{ value: FilterValue; label: string }> = [
  { value: 'active', label: 'Open & in progress' },
  { value: 'all', label: 'All' },
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'rejected', label: 'Rejected' },
];

const STATUS_TONE: Record<DsrRequestStatus, Tone> = {
  open: 'warn',
  in_progress: 'info',
  resolved: 'ok',
  rejected: 'neutral',
};
const STATUS_LABEL: Record<DsrRequestStatus, string> = {
  open: 'Open',
  in_progress: 'In progress',
  resolved: 'Resolved',
  rejected: 'Rejected',
};
const TYPE_LABEL: Record<DsrRequest['request_type'], string> = {
  correction: 'Correction',
  erasure: 'Erasure',
};

function fmt(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export default function DsrRequestsPage() {
  usePageTitle('DSR Requests');
  const compact = useIsCompact();
  const { selectedClientId } = useClient();

  const [requests, setRequests] = useState<DsrRequest[]>([]);
  const [requesterNames, setRequesterNames] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterValue>('active');

  const [selected, setSelected] = useState<DsrRequest | null>(null);
  const [draftStatus, setDraftStatus] = useState<DsrRequestStatus>('open');
  const [draftNote, setDraftNote] = useState('');
  const [updating, setUpdating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [rRes, uRes] = await Promise.allSettled([
        api.getDsrRequestsAdmin(),
        api.getFieldExecutives({ limit: '1000' }),
      ]);
      if (rRes.status === 'fulfilled') {
        const d = (rRes.value as any)?.data ?? rRes.value;
        setRequests(Array.isArray(d) ? d : []);
      } else {
        setError((rRes.reason as Error)?.message || 'Could not load DSR requests');
      }
      if (uRes.status === 'fulfilled') {
        const d = (uRes.value as any)?.data ?? uRes.value;
        const rows = Array.isArray(d) ? d : Array.isArray(d?.data) ? d.data : [];
        setRequesterNames(new Map(rows.map((u: any) => [String(u.id), String(u.name || u.email || u.id)])));
      }
    } finally {
      setLoading(false);
    }
  }, [selectedClientId]);

  useEffect(() => { void load(); }, [load]);

  const filtered = useMemo(() => {
    if (filter === 'all') return requests;
    if (filter === 'active') return requests.filter((r) => r.status === 'open' || r.status === 'in_progress');
    return requests.filter((r) => r.status === filter);
  }, [requests, filter]);

  const counts = useMemo(() => ({
    active: requests.filter((r) => r.status === 'open' || r.status === 'in_progress').length,
    all: requests.length,
  }), [requests]);

  function openAction(r: DsrRequest) {
    setSelected(r);
    setDraftStatus(r.status);
    setDraftNote(r.resolution_note || '');
    setNotice(null);
  }

  async function saveAction() {
    if (!selected) return;
    setUpdating(true);
    setError(null);
    try {
      const body: { status: DsrRequestStatus; note?: string } = { status: draftStatus };
      if (draftNote.trim()) body.note = draftNote.trim();
      const r = await api.updateDsrRequestStatus(selected.id, body);
      const updated = ((r as any)?.data ?? r) as DsrRequest;
      setRequests((list) => list.map((x) => (x.id === updated.id ? updated : x)));
      setSelected(null);
      setNotice(`Marked ${STATUS_LABEL[updated.status].toLowerCase()}.`);
    } catch (e) {
      setError((e as Error)?.message || 'Could not update the request');
    } finally {
      setUpdating(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, minWidth: 0 }}>
      <PageHeader
        icon="inbox"
        eyebrow="CRM Settings"
        title="DSR Requests"
        description="Correction and erasure requests reps have raised about their own data."
        compact={compact}
      />

      {error && (
        <Card padding={14} style={{ borderColor: T.red, background: T.redWash }}>
          <div style={{ fontSize: 13 }}>{error}</div>
        </Card>
      )}
      {notice && (
        <Card padding={14} style={{ borderColor: T.ok, background: T.okWash }}>
          <div style={{ fontSize: 13 }}>{notice}</div>
        </Card>
      )}

      <Card padding={0} style={{ overflow: 'hidden' }}>
        <div style={{ padding: '12px 16px', borderBottom: `1px solid ${T.rule}`, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setFilter(f.value)}
              style={{
                height: 28, padding: '0 12px', borderRadius: T.radius.pill, fontSize: 12.5, fontWeight: 600, cursor: 'pointer',
                border: `1px solid ${filter === f.value ? T.red : T.border}`,
                background: filter === f.value ? T.redWash : T.card,
                color: filter === f.value ? T.red : T.dim,
              }}
            >
              {f.label}{f.value === 'active' ? ` (${counts.active})` : f.value === 'all' ? ` (${counts.all})` : ''}
            </button>
          ))}
        </div>

        {loading ? (
          <div style={{ padding: 30, textAlign: 'center', color: T.mute, fontSize: 13 }}>Loading…</div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: 20 }}>
            <EmptyState title="Nothing here" description="No requests match this filter." />
          </div>
        ) : (
          <div>
            {filtered.map((r) => (
              <div key={r.id} style={{ padding: '14px 16px', borderBottom: `1px solid ${T.rule}`, display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: compact ? 'wrap' : 'nowrap' }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 600, fontSize: 13.5 }}>{requesterNames.get(r.requested_by) || r.requested_by}</span>
                    <Badge tone="neutral" mono>{TYPE_LABEL[r.request_type]}</Badge>
                    <Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge>
                  </div>
                  <div style={{ fontSize: 13, color: T.text, marginTop: 6, lineHeight: 1.5, maxWidth: 640 }}>{r.details}</div>
                  <div style={{ fontSize: 11.5, color: T.mute, marginTop: 6 }}>
                    Raised {fmt(r.created_at)}
                    {r.resolved_at && <> · {STATUS_LABEL[r.status]} {fmt(r.resolved_at)}</>}
                  </div>
                  {r.resolution_note && (
                    <div style={{ fontSize: 12, color: T.dim, marginTop: 6, background: 'var(--s3)', borderRadius: 6, padding: '6px 10px' }}>
                      {r.resolution_note}
                    </div>
                  )}
                </div>
                <Button variant="secondary" size="sm" onClick={() => openAction(r)}>Update</Button>
              </div>
            ))}
          </div>
        )}
      </Card>

      {selected && (
        <div
          onClick={(e) => { if (e.target === e.currentTarget) setSelected(null); }}
          style={{ position: 'fixed', inset: 0, background: 'var(--scrim, rgba(0,0,0,0.5))', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}
        >
          <Card padding={20} style={{ width: '100%', maxWidth: 480 }}>
            <div style={{ fontWeight: 650, fontSize: 14, marginBottom: 4 }}>Update request</div>
            <div style={{ fontSize: 12, color: T.mute, marginBottom: 14 }}>
              {TYPE_LABEL[selected.request_type]} · {requesterNames.get(selected.requested_by) || selected.requested_by}
            </div>
            <div style={{ fontSize: 13, color: T.text, background: 'var(--s3)', borderRadius: 8, padding: 10, marginBottom: 14, lineHeight: 1.5 }}>
              {selected.details}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Field label="Status">
                <Select value={draftStatus} onChange={(e) => setDraftStatus(e.target.value as DsrRequestStatus)}>
                  <option value="open">Open</option>
                  <option value="in_progress">In progress</option>
                  <option value="resolved">Resolved</option>
                  <option value="rejected">Rejected</option>
                </Select>
              </Field>
              <Field label="Note" hint="Visible to other admins; shown to the rep is not implemented — keep it internal-safe.">
                <Textarea rows={3} value={draftNote} onChange={(e) => setDraftNote(e.target.value)} placeholder="What was done, or why it was rejected…" />
              </Field>
            </div>
            <div style={{ marginTop: 16, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Button variant="primary" onClick={() => void saveAction()} disabled={updating}>
                {updating ? 'Saving…' : 'Save'}
              </Button>
              <Button variant="secondary" onClick={() => setSelected(null)} disabled={updating}>Cancel</Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
