'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import api, { API_BASE_URL } from '../../../../lib/api';
import { Modal, Field, input, primaryBtn, ghostBtn, ghostBtnDanger, miniBtn, codeStyle, th, td } from './ui';
import { PairingPanel, SetupModal, DownloadConnectorButton } from './TallySetup';
import { AlertTriangle, BookOpen, CheckCircle2, Copy, Download, Eye, History, Lightbulb, Link2, Plug, Plus, RotateCcw, Settings2, Unplug } from 'lucide-react';
import { IconTile, InlineIcon, PageIcon } from '../../../../components/ui/PageIcon';
import { useConfirm } from '../../../../components/ConfirmProvider';

interface Integration {
  id: string;
  org_id: string;
  provider: 'tally' | 'quickbooks' | 'zoho_books' | 'busy' | 'marg';
  label: string;
  status: 'pending' | 'active' | 'error' | 'disabled';
  config: Record<string, unknown>;
  last_seen_at: string | null;
  last_sync_at: string | null;
  last_error: string | null;
  last_event_count: number;
  agent_version?: string | null;
  latest_agent_version?: string;
  agent_update_available?: boolean;
  created_at: string;
  updated_at: string;
  agent_secret?: string;
  agent_config?: {
    integration_id: string;
    agent_secret: string;
    polling_endpoint: string;
    report_endpoint: string;
    tally_url: string;
    poll_interval_seconds: number;
  };
}


const PROVIDERS = [
  { id: 'tally',      label: 'Tally',      desc: 'Tally Prime / Tally ERP 9 on-premise. Bridge agent runs alongside Tally on the distributor PC.', available: true,  icon: BookOpen },
  { id: 'quickbooks', label: 'QuickBooks', desc: 'Coming soon.', available: false, icon: BookOpen },
  { id: 'zoho_books', label: 'Zoho Books', desc: 'Coming soon.', available: false, icon: BookOpen },
  { id: 'busy',       label: 'Busy ERP',   desc: 'Coming soon.', available: false, icon: BookOpen },
  { id: 'marg',       label: 'Marg ERP',   desc: 'Coming soon.', available: false, icon: BookOpen },
] as const;

const STATUS_STYLES: Record<Integration['status'], { bg: string; color: string; label: string }> = {
  active:   { bg: 'rgba(34, 197, 94, 0.12)',   color: 'rgb(34, 197, 94)',   label: 'Active'   },
  pending:  { bg: 'rgba(251, 146, 60, 0.12)',  color: 'rgb(251, 146, 60)',  label: 'Pending'  },
  error:    { bg: 'rgba(239, 68, 68, 0.12)',   color: 'rgb(239, 68, 68)',   label: 'Error'    },
  disabled: { bg: 'rgba(156, 163, 175, 0.12)', color: 'rgb(156, 163, 175)', label: 'Disabled' },
};


function formatLastSeen(when: string | null): string {
  if (!when) return 'Never';
  const ms = Date.now() - new Date(when).getTime();
  const min = Math.round(ms / 60000);
  if (min < 1)  return 'just now';
  if (min < 60) return `${min} min ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.round(hr / 24)}d ago`;
}

const BASE = '/api/v1/distribution/integrations';

export default function DistributionIntegrationsPage() {
  const confirm = useConfirm();
  const [integrations, setIntegrations] = useState<Integration[]>([]);
  const [loaded, setLoaded]             = useState(false);
  const [pickingProvider, setPickingProvider] = useState(false);
  const [connectFor, setConnectFor]     = useState<Integration['provider'] | null>(null);
  const [success, setSuccess]           = useState<Integration | null>(null);
  const [eventsFor, setEventsFor]       = useState<Integration | null>(null);
  const [setupFor, setSetupFor]         = useState<Integration | null>(null);

  const load = async () => {
    try {
      const r = await api.get<{ data: Integration[] }>(BASE);
      setIntegrations(r.data ?? []);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load integrations');
    } finally { setLoaded(true); }
  };

  useEffect(() => { load(); }, []);

  const disconnect = async (i: Integration) => {
    const ok = await confirm({
      title: 'Disconnect this integration?',
      message: 'Pending sync jobs will be discarded. Tally vouchers already pushed remain in Tally.',
      itemName: i.label,
      confirmLabel: 'Disconnect',
      confirmingLabel: 'Disconnecting…',
      tone: 'danger',
      irreversible: false,
    });
    if (!ok) return;
    try {
      await api.delete(`${BASE}/${i.id}`);
      toast.success(`${i.label} disconnected`);
      setIntegrations((l) => l.filter((x) => x.id !== i.id));
    } catch (e: any) { toast.error(e.message || 'Disconnect failed'); }
  };

  return (
    <div>
      <Link href="/dashboard/distribution" style={{ fontSize: 12, color: 'var(--text-dim)', textDecoration: 'none', marginBottom: 14, display: 'inline-block' }}>
        ← Back to Distribution
      </Link>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 12, marginBottom: 20 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <PageIcon />
            <h1 style={{ margin: 0, fontSize: 20, color: 'var(--text)', fontWeight: 800 }}>Accounting Integrations</h1>
          </div>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-dim)', maxWidth: 660 }}>
            Push invoices, payments, and returns from Kinematic into the distributor's accounting software in real time.
            Tally connects via a small Windows bridge agent that runs alongside Tally on the distributor's PC.
          </p>
        </div>
        <button onClick={() => setPickingProvider(true)} style={{ ...primaryBtn, display: 'inline-flex', alignItems: 'center', gap: 6 }}><InlineIcon icon={Plus} />Add integration</button>
      </div>

      {!loaded ? (
        <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-dim)', fontSize: 13 }}>Loading…</div>
      ) : integrations.length === 0 ? (
        <div style={{
          background: 'var(--s2)', border: '1px dashed var(--border)', borderRadius: 14,
          padding: 48, textAlign: 'center',
        }}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 10 }}><IconTile icon={BookOpen} size={40} iconSize={20} /></div>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)', marginBottom: 4 }}>No accounting integrations yet</div>
          <div style={{ fontSize: 12, color: 'var(--text-dim)', maxWidth: 420, margin: '0 auto 18px' }}>
            Connect Tally to skip the daily re-keying of vouchers. Every Kinematic invoice / payment / return flows into Tally within 30 seconds.
          </div>
          <button onClick={() => setPickingProvider(true)} style={{ ...primaryBtn, display: 'inline-flex', alignItems: 'center', gap: 6 }}><InlineIcon icon={Plug} />Connect Tally</button>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))', gap: 12 }}>
          {integrations.map((i) => {
            const style = STATUS_STYLES[i.status] ?? STATUS_STYLES.disabled;
            const meta = PROVIDERS.find((p) => p.id === i.provider);
            return (
              <div key={i.id} style={{
                background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 14,
                padding: 16, display: 'flex', flexDirection: 'column', gap: 10,
              }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                  <IconTile icon={meta?.icon ?? Plug} tone="brand" size={34} iconSize={17} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {i.label}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>{meta?.label ?? i.provider}</div>
                  </div>
                  <span style={{
                    fontSize: 10, fontWeight: 700, padding: '4px 8px', borderRadius: 20,
                    background: style.bg, color: style.color,
                  }}>{style.label}</span>
                </div>

                <div style={{ fontSize: 11, color: 'var(--text-dim)', display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                  <span>Agent seen {formatLastSeen(i.last_seen_at)}</span>
                  <span>{i.last_event_count} jobs pushed</span>
                </div>

                {i.provider === 'tally' && <ConnectorVersionBadge i={i} />}

                {i.last_error && (
                  <div style={{
                    fontSize: 11, color: 'rgb(239, 68, 68)', background: 'rgba(239, 68, 68, 0.08)',
                    border: '1px solid rgba(239, 68, 68, 0.2)', borderRadius: 6, padding: '6px 8px',
                  }}>
                    {i.last_error.slice(0, 200)}
                  </div>
                )}

                <div style={{ display: 'flex', gap: 6, marginTop: 'auto' }}>
                  {i.provider === 'tally' && <button onClick={() => setSetupFor(i)} style={{ ...primaryBtn, ...iconBtn }}><InlineIcon icon={Settings2} size={14} />Set up &amp; sync</button>}
                  <button onClick={() => setEventsFor(i)} style={{ ...ghostBtn, ...iconBtn }}><InlineIcon icon={History} size={14} />Sync log</button>
                  {i.provider === 'tally' && <DownloadConnectorButton />}
                  <button onClick={() => disconnect(i)} style={{ ...ghostBtnDanger, ...iconBtn }}><InlineIcon icon={Unplug} size={14} />Disconnect</button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {pickingProvider && (
        <Modal onClose={() => setPickingProvider(false)} title="Connect an accounting system" subtitle="Pick the accounting software the distributor uses." icon={Link2}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 10 }}>
            {PROVIDERS.map((p) => (
              <button
                key={p.id}
                disabled={!p.available}
                onClick={() => { setPickingProvider(false); setConnectFor(p.id as Integration['provider']); }}
                style={{
                  textAlign: 'left',
                  background: p.available ? 'var(--s3)' : 'var(--s2)',
                  border: '1px solid var(--border)',
                  borderRadius: 10, padding: 14, cursor: p.available ? 'pointer' : 'not-allowed',
                  color: 'var(--text)', opacity: p.available ? 1 : 0.55,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <IconTile icon={p.icon} tone={p.available ? 'brand' : 'neutral'} size={28} iconSize={15} />
                  <span style={{ fontSize: 13, fontWeight: 700, flex: 1 }}>{p.label}</span>
                  {!p.available && (
                    <span style={{
                      fontSize: 9, fontWeight: 700, color: 'var(--text-dim)', padding: '2px 6px',
                      background: 'var(--s4)', borderRadius: 4,
                    }}>SOON</span>
                  )}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-dim)', lineHeight: 1.4 }}>{p.desc}</div>
              </button>
            ))}
          </div>
        </Modal>
      )}

      {connectFor === 'tally' && (
        <ConnectTallyModal
          onClose={() => setConnectFor(null)}
          onCreated={(i) => { setConnectFor(null); setSuccess(i); load(); }}
        />
      )}

      {success && <SuccessModal integration={success} onClose={() => setSuccess(null)} onSetup={() => { setSetupFor(success); setSuccess(null); }} />}

      {setupFor && <SetupModal integration={setupFor} onClose={() => setSetupFor(null)} onChanged={load} />}

      {eventsFor && <EventsModal integration={eventsFor} onClose={() => setEventsFor(null)} />}
    </div>
  );
}

// ── Connect Tally ──────────────────────────────────────────────────────────────
function ConnectTallyModal({ onClose, onCreated }: { onClose: () => void; onCreated: (i: Integration) => void }) {
  const [label, setLabel]               = useState('');
  const [companyName, setCompanyName]   = useState('');
  const [salesLedger, setSalesLedger]   = useState('Sales Account');
  const [cashLedger, setCashLedger]     = useState('Cash');
  const [bankLedger, setBankLedger]     = useState('Bank');
  const [cgstLedger, setCgstLedger]     = useState('CGST');
  const [sgstLedger, setSgstLedger]     = useState('SGST');
  const [igstLedger, setIgstLedger]     = useState('IGST');
  const [creditLedger, setCreditLedger] = useState('Sales Returns');
  const [submitting, setSubmitting]     = useState(false);
  // Which Kinematic company this Tally company belongs to. Only asked when the org has more than one.
  const [orgCompanies, setOrgCompanies] = useState<{ id: string; name: string }[]>([]);
  const [clientId, setClientId]         = useState('');
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const r: any = await api.get('/api/v1/companies/all');
        const list = (r?.data || r || []) as { id: string; name: string }[];
        if (live && Array.isArray(list)) setOrgCompanies(list);
      } catch { /* single-company orgs / older backend: no picker */ }
    })();
    return () => { live = false; };
  }, []);

  const submit = async () => {
    if (!label.trim()) { toast.error('Give this connection a name'); return; }

    setSubmitting(true);
    try {
      const r = await api.post<{ data: Integration }>(BASE, {
        provider: 'tally',
        label: label.trim(),
        config: {
          ...(clientId ? { client_id: clientId } : {}),
          company_name:            companyName.trim(),
          sales_ledger_name:       salesLedger.trim(),
          cash_ledger_name:        cashLedger.trim(),
          bank_ledger_name:        bankLedger.trim(),
          cgst_ledger_name:        cgstLedger.trim(),
          sgst_ledger_name:        sgstLedger.trim(),
          igst_ledger_name:        igstLedger.trim(),
          credit_note_ledger_name: creditLedger.trim(),
        },
      });
      onCreated(r.data);
    } catch (e: any) {
      toast.error(e.message || 'Connection failed');
      setSubmitting(false);
    }
  };

  return (
    <Modal onClose={onClose} title="Connect Tally" subtitle="Configure how Kinematic vouchers map to ledgers in this distributor's Tally company." icon={Plug}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <Field label="Connection name" hint="Helps you identify it if a distributor has multiple Tally companies.">
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Mahalakshmi Trading — Mumbai Tally" autoFocus style={input} />
        </Field>

        {orgCompanies.length > 1 && (
          <Field label="Kinematic company" hint="Only this company's invoices, payments and returns are sent to this Tally company. Connect each company separately.">
            <select value={clientId} onChange={(e) => setClientId(e.target.value)} style={input}>
              <option value="">All companies (no filter)</option>
              {orgCompanies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        )}

        <Field label="Tally company name (optional now)" hint="Leave blank to pick it from the companies the connector finds in Tally. Must match Tally exactly.">
          <input value={companyName} onChange={(e) => setCompanyName(e.target.value)} placeholder="e.g. Mahalakshmi Trading Company Pvt Ltd" style={input} />
        </Field>

        <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: 0.6, marginTop: 4 }}>
          Ledger names (missing ones can be created in Tally for you afterwards)
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <Field label="Sales ledger">
            <input value={salesLedger} onChange={(e) => setSalesLedger(e.target.value)} style={input} />
          </Field>
          <Field label="Cash ledger">
            <input value={cashLedger} onChange={(e) => setCashLedger(e.target.value)} style={input} />
          </Field>
          <Field label="Bank ledger">
            <input value={bankLedger} onChange={(e) => setBankLedger(e.target.value)} style={input} />
          </Field>
          <Field label="CGST ledger">
            <input value={cgstLedger} onChange={(e) => setCgstLedger(e.target.value)} style={input} />
          </Field>
          <Field label="SGST ledger">
            <input value={sgstLedger} onChange={(e) => setSgstLedger(e.target.value)} style={input} />
          </Field>
          <Field label="IGST ledger">
            <input value={igstLedger} onChange={(e) => setIgstLedger(e.target.value)} style={input} />
          </Field>
          <Field label="Sales returns ledger (Credit Notes)">
            <input value={creditLedger} onChange={(e) => setCreditLedger(e.target.value)} style={input} />
          </Field>
        </div>

        <div style={{
          background: 'rgba(59, 130, 246, 0.06)', border: '1px solid rgba(59, 130, 246, 0.25)',
          borderRadius: 8, padding: 10, fontSize: 11, color: 'var(--text)', display: 'flex', alignItems: 'flex-start', gap: 8,
        }}>
          <InlineIcon icon={Lightbulb} size={14} style={{ color: 'var(--info)' }} />
          <span>Next you get a 6-character pairing code. Enter it in the Kinematic connector on the Windows PC where Tally is open — no files to copy. The dashboard then checks your Tally setup and fixes what it can.</span>
        </div>

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose} style={ghostBtn} disabled={submitting}>Cancel</button>
          <button onClick={submit} style={{ ...primaryBtn, ...iconBtn }} disabled={submitting}><InlineIcon icon={Plug} size={14} />{submitting ? 'Connecting…' : 'Connect'}</button>
        </div>
      </div>
    </Modal>
  );
}

// ── Success ───────────────────────────────────────────────────────────────────
function SuccessModal({ integration, onClose, onSetup }: { integration: Integration; onClose: () => void; onSetup: () => void }) {
  const cfg = integration.agent_config;

  const copy = (text: string, what: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast.success(`${what} copied`),
      () => toast.error('Copy failed — select and copy manually'),
    );

  const downloadConfig = () => {
    if (!cfg) return;
    const blob = new Blob([JSON.stringify(cfg, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'kinematic-tally-config.json';
    a.click(); URL.revokeObjectURL(url);
    toast.success('Config downloaded');
  };

  return (
    <Modal onClose={onClose} title="Tally connection created" subtitle="Now connect the PC where Tally runs, using the pairing code below." icon={CheckCircle2} iconColor="var(--ok)">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <PairingPanel integrationId={integration.id} autoGenerate />

        <details>
          <summary style={{ fontSize: 12, color: 'var(--text-dim)', cursor: 'pointer' }}>Advanced: use a manual config file instead</summary>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 10 }}>
            <button onClick={downloadConfig} style={{ ...ghostBtn, ...iconBtn }}><InlineIcon icon={Download} size={14} />Download kinematic-tally-config.json</button>
            <Field label="Polling endpoint (contains the agent secret)">
              <div style={{ display: 'flex', gap: 6 }}>
                <input value={cfg?.polling_endpoint ?? ''} readOnly style={{ ...input, fontFamily: 'monospace', fontSize: 11 }} />
                <button onClick={() => copy(cfg?.polling_endpoint ?? '', 'Polling URL')} style={{ ...ghostBtn, ...iconBtn }}><InlineIcon icon={Copy} size={14} />Copy</button>
              </div>
            </Field>
            <div style={{ fontSize: 11, color: 'var(--text)', display: 'flex', alignItems: 'flex-start', gap: 6 }}>
              <InlineIcon icon={AlertTriangle} size={14} style={{ color: 'var(--warn)' }} />
              <span>Anyone with this URL can submit fake voucher results. Keep it on the Tally PC only. The secret is only shown now.</span>
            </div>
          </div>
        </details>

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose} style={ghostBtn}>Close</button>
          <button onClick={onSetup} style={{ ...primaryBtn, ...iconBtn }}><InlineIcon icon={Eye} size={14} />Open setup checklist</button>
        </div>
      </div>
    </Modal>
  );
}

// ── Connector version ─────────────────────────────────────────────────────────
/**
 * Which connector the Tally PC runs, against the latest one the Download button serves: green when
 * current, amber with the version to install when behind, neutral before any connector reported.
 */
function ConnectorVersionBadge({ i }: { i: Integration }) {
  const latest = i.latest_agent_version;
  const have = i.agent_version;
  const pill = (bg: string, fg: string, border: string): React.CSSProperties => ({
    display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 700,
    padding: '4px 10px', borderRadius: 20, background: bg, color: fg, border: `1px solid ${border}`,
  });
  if (!have) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={pill('var(--s3)', 'var(--text-dim)', 'var(--border)')}>No connector yet</span>
        {latest && <span style={pill('rgba(34, 197, 94, 0.10)', 'rgb(34, 197, 94)', 'rgba(34, 197, 94, 0.35)')}>New: connector v{latest}</span>}
      </div>
    );
  }
  if (i.agent_update_available) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={pill('rgba(251, 146, 60, 0.12)', 'rgb(234, 88, 12)', 'rgba(251, 146, 60, 0.45)')}>
          <InlineIcon icon={AlertTriangle} size={12} />Connector v{have} · update to v{latest}
        </span>
        <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>Download it below and run it on the Tally PC.</span>
      </div>
    );
  }
  return (
    <div>
      <span style={pill('rgba(34, 197, 94, 0.10)', 'rgb(34, 197, 94)', 'rgba(34, 197, 94, 0.35)')}>
        <InlineIcon icon={CheckCircle2} size={12} />Connector v{have} · latest
      </span>
    </div>
  );
}

// ── Sync log ──────────────────────────────────────────────────────────────────
interface SyncRow {
  event_id: string;
  document_type: string;
  document_no: string | null;
  document_name: string | null;
  action: 'create' | 'alter' | 'cancel';
  tally_voucher_type: string | null;
  tally_voucher_no: string | null;
  tally_voucher_id: string | null;
  tally_status: 'present' | 'cancelled' | null;
  sync_status: 'success' | 'failed' | 'pending';
  attempts: number;
  synced_at: string | null;
  last_attempt_at: string | null;
  error: string | null;
}
interface SyncLog { totals: { synced: number; failed: number; pending: number }; rows: SyncRow[] }

const SYNC_STYLE: Record<SyncRow['sync_status'], { label: string; color: string }> = {
  success: { label: 'Synced',  color: 'var(--ok)' },
  failed:  { label: 'Failed',  color: 'var(--red)' },
  pending: { label: 'Waiting', color: 'var(--warn)' },
};
const ACTION_LABEL: Record<SyncRow['action'], string> = { create: 'Create', alter: 'Update', cancel: 'Cancel' };

function EventsModal({ integration, onClose }: { integration: Integration; onClose: () => void }) {
  const [log, setLog] = useState<SyncLog | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<'' | 'synced' | 'failed' | 'pending'>('');
  const [q, setQ] = useState('');
  const [retrying, setRetrying] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: '200' });
      if (status) params.set('status', status);
      if (q.trim()) params.set('q', q.trim());
      const r = await api.get<{ data: SyncLog }>(`${BASE}/${integration.id}/sync-log?${params.toString()}`);
      setLog(r.data ?? null);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load the sync log');
    } finally { setLoading(false); }
  }, [integration.id, status, q]);

  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);

  const retryFailed = async () => {
    setRetrying(true);
    try {
      const r = await api.post<{ data: { requeued: number } }>(`${BASE}/${integration.id}/retry-failed`, {});
      toast.success(`${r.data?.requeued ?? 0} failed push(es) queued again`);
      await load();
    } catch (e: any) { toast.error(e.message || 'Retry failed'); }
    finally { setRetrying(false); }
  };

  const downloadXml = (eventId: string) => {
    // GET with auth header — open in a new tab won't carry the JWT, so build a one-shot blob.
    api.get<string>(`${BASE}/events/${eventId}/xml`, { responseType: 'text' as any }).then(
      (xml) => {
        const blob = new Blob([xml as unknown as string], { type: 'application/xml' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = `${eventId}.tally.xml`;
        a.click(); URL.revokeObjectURL(url);
      },
      (e) => toast.error(e.message || 'XML download failed'),
    );
  };

  const when = (iso: string | null) => iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' }) : '—';
  const totals = log?.totals;
  const chips: Array<{ key: '' | 'synced' | 'failed' | 'pending'; label: string; n?: number }> = [
    { key: '', label: 'All' },
    { key: 'synced', label: 'Synced', n: totals?.synced },
    { key: 'failed', label: 'Failed', n: totals?.failed },
    { key: 'pending', label: 'Waiting', n: totals?.pending },
  ];

  return (
    <Modal onClose={onClose} title={`Sync log — ${integration.label}`} icon={History}
      subtitle="Every dealer, product, order, invoice, payment and return sent to Tally: its Tally voucher, whether it is present or cancelled there, and the error if a push failed.">
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
        {chips.map(c => (
          <button key={c.key || 'all'} onClick={() => setStatus(c.key)} aria-pressed={status === c.key} style={{
            ...miniBtn, padding: '6px 12px',
            background: status === c.key ? 'var(--primary)' : 'var(--s3)', color: status === c.key ? '#fff' : 'var(--text)',
          }}>{c.label}{typeof c.n === 'number' ? ` · ${c.n}` : ''}</button>
        ))}
        <input aria-label="Search by document number or name" placeholder="Search number or name" value={q} onChange={e => setQ(e.target.value)}
          style={{ ...input, width: 200, padding: '6px 10px', fontSize: 12 }} />
        {(totals?.failed ?? 0) > 0 && (
          <button onClick={retryFailed} disabled={retrying} style={{ ...miniBtn, ...iconBtn, gap: 4, padding: '6px 12px', marginLeft: 'auto' }}>
            <InlineIcon icon={RotateCcw} size={12} />{retrying ? 'Queuing…' : `Retry ${totals!.failed} failed`}
          </button>
        )}
      </div>
      {loading && !log ? (
        <div style={{ padding: 30, textAlign: 'center', color: 'var(--text-dim)' }}>Loading…</div>
      ) : !log || log.rows.length === 0 ? (
        <div style={{ padding: 30, textAlign: 'center', color: 'var(--text-dim)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
          <IconTile icon={History} size={40} iconSize={20} />
          {status || q ? 'Nothing matches this filter.' : 'Nothing sent yet. New invoices, payments and returns are picked up within 30 seconds.'}
        </div>
      ) : (
        <div style={{ maxHeight: '60vh', overflow: 'auto' }}>
          <table style={{ width: '100%', minWidth: 640, fontSize: 12, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ background: 'var(--s3)' }}>
                <th style={th}>Kinematic</th>
                <th style={th}>Tally</th>
                <th style={th}>Sync</th>
                <th style={th}>When</th>
                <th style={th}></th>
              </tr>
            </thead>
            <tbody>
              {log.rows.map((r) => {
                const st = SYNC_STYLE[r.sync_status];
                return (
                  <tr key={r.event_id} style={{ borderTop: '1px solid var(--border)', verticalAlign: 'top' }}>
                    <td style={td}>
                      <div style={{ fontWeight: 700 }}>{r.document_type} {r.document_no ?? ''}</div>
                      {r.document_name && <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>{r.document_name}</div>}
                      {r.action !== 'create' && <div style={{ fontSize: 10, color: 'var(--text-dim)', marginTop: 2 }}>{ACTION_LABEL[r.action]}</div>}
                    </td>
                    <td style={td}>
                      <div>{r.tally_voucher_type ?? '—'}{r.tally_voucher_no ? ` · ${r.tally_voucher_no}` : ''}</div>
                      {r.tally_voucher_id && <div style={{ fontSize: 10, color: 'var(--text-dim)' }}>ID {r.tally_voucher_id}</div>}
                      {r.tally_status && (
                        <div style={{ fontSize: 10, fontWeight: 700, marginTop: 2, color: r.tally_status === 'cancelled' ? 'var(--red)' : 'var(--ok)' }}>
                          {r.tally_status === 'cancelled' ? 'Cancelled in Tally' : 'Present in Tally'}
                        </div>
                      )}
                    </td>
                    <td style={td}>
                      <span style={{ color: st.color, fontWeight: 700 }}>{st.label}</span>
                      {r.attempts > 1 && <span style={{ fontSize: 10, color: 'var(--text-dim)' }}> · {r.attempts} tries</span>}
                      {r.error && <div style={{ fontSize: 11, color: 'var(--red)', marginTop: 2, maxWidth: 260, overflowWrap: 'anywhere' }}>{r.error}</div>}
                    </td>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}>{when(r.synced_at ?? r.last_attempt_at)}</td>
                    <td style={td}>
                      <button onClick={() => downloadXml(r.event_id)} style={{ ...miniBtn, ...iconBtn, gap: 4 }} title="Download the Tally XML for a manual import"><InlineIcon icon={Download} size={12} />XML</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
        <button onClick={onClose} style={ghostBtn}>Close</button>
      </div>
    </Modal>
  );
}

/** Hand-styled buttons that lead with an icon. */
const iconBtn: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6 };
