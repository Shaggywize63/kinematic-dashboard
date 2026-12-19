'use client';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Download, Loader2, ShieldCheck } from 'lucide-react';
import api, { type DsrRequest, type DsrRequestStatus, type DsrRequestType } from '../../lib/api';
import { Badge, Button, Card, Field, Select, T, Textarea, type Tone } from '../ui';

/**
 * "My Data & Privacy" — the rep-facing DPDP self-service panel on My account.
 * Export needs no approval (live query on the caller's own rows); correction
 * and erasure become a dsr_requests row for the client's own admins, triaged
 * at CRM Settings → DSR Requests.
 */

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
const TYPE_LABEL: Record<DsrRequestType, string> = {
  correction: 'Correction',
  erasure: 'Erasure',
};

export default function MyDataPrivacyCard() {
  const [downloading, setDownloading] = useState(false);
  const [requests, setRequests] = useState<DsrRequest[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(true);
  const [type, setType] = useState<DsrRequestType>('correction');
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadRequests = useCallback(async () => {
    setLoadingRequests(true);
    try {
      const r = await api.getMyDsrRequests();
      const d = (r as any)?.data ?? r;
      setRequests(Array.isArray(d) ? d : []);
    } catch { /* not fatal — the panel still works without history */ }
    finally { setLoadingRequests(false); }
  }, []);

  useEffect(() => { void loadRequests(); }, [loadRequests]);

  const downloadData = async () => {
    setDownloading(true);
    try {
      const r = await api.getMyDataExport();
      const bundle = (r as any)?.data ?? r;
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `my-data-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      toast.error(e?.message || 'Could not export your data');
    } finally {
      setDownloading(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!details.trim() || submitting) return;
    setSubmitting(true);
    try {
      await api.createDsrRequest({ request_type: type, details: details.trim() });
      setDetails('');
      toast.success('Request submitted — your admin will follow up.');
      await loadRequests();
    } catch (e: any) {
      toast.error(e?.message || 'Could not submit the request');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card padding={22} style={{ marginTop: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <div style={{ width: 36, height: 36, borderRadius: 10, background: T.raised, display: 'flex', alignItems: 'center', justifyContent: 'center', color: T.dim, flexShrink: 0 }}>
          <ShieldCheck size={17} strokeWidth={1.7} />
        </div>
        <div>
          <div style={{ fontSize: 16, fontWeight: 700, color: T.text }}>My data & privacy</div>
          <div style={{ fontSize: 12.5, color: T.dim }}>Download your own data, or ask for a correction or erasure.</div>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', padding: 14, background: 'var(--s3)', borderRadius: 10, marginBottom: 20 }}>
        <div style={{ fontSize: 13, color: T.dim, maxWidth: 380, lineHeight: 1.5 }}>
          A JSON file of everything your own activity has put in the system — leads/contacts you own,
          your GPS trail, visits, attendance, call recordings and consents.
        </div>
        <Button
          variant="secondary"
          onClick={downloadData}
          disabled={downloading}
          icon={downloading ? <Loader2 size={16} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} /> : <Download size={16} strokeWidth={1.8} />}
        >
          {downloading ? 'Preparing…' : 'Download my data'}
        </Button>
      </div>

      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14, marginBottom: 22 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: T.text }}>Ask for a correction or erasure</div>
        <Field label="Request type">
          <Select value={type} onChange={(e) => setType(e.target.value as DsrRequestType)}>
            <option value="correction">Correction — something about me is wrong</option>
            <option value="erasure">Erasure — delete my data</option>
          </Select>
        </Field>
        <Field label="Details" required>
          <Textarea
            rows={3}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            placeholder="What needs to change, and why…"
            required
          />
        </Field>
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Button type="submit" variant="primary" disabled={submitting || !details.trim()}>
            {submitting ? 'Submitting…' : 'Submit request'}
          </Button>
        </div>
      </form>

      <div>
        <div style={{ fontSize: 13, fontWeight: 600, color: T.text, marginBottom: 8 }}>Your past requests</div>
        {loadingRequests ? (
          <div style={{ fontSize: 12.5, color: T.mute }}>Loading…</div>
        ) : requests.length === 0 ? (
          <div style={{ fontSize: 12.5, color: T.mute }}>You haven&rsquo;t raised any requests yet.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {requests.map((r) => (
              <div key={r.id} style={{ padding: 10, borderRadius: 8, border: `1px solid ${T.rule}` }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
                  <Badge tone="neutral" mono>{TYPE_LABEL[r.request_type]}</Badge>
                  <Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge>
                  <span style={{ fontSize: 11.5, color: T.mute }}>
                    {new Date(r.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                  </span>
                </div>
                <div style={{ fontSize: 12.5, color: T.dim, lineHeight: 1.45 }}>{r.details}</div>
                {r.resolution_note && (
                  <div style={{ fontSize: 12, color: T.mute, marginTop: 4 }}>Note: {r.resolution_note}</div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </Card>
  );
}
