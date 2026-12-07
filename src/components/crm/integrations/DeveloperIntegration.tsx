'use client';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Code2, Copy, Key, Plus, Trash2, Webhook } from 'lucide-react';
import {
  crmDeveloperApi,
  type DeveloperApiKey,
  type WebhookSubscription,
} from '../../../lib/crmApi';
import { useConfirm } from '../../ConfirmProvider';

const WEBHOOK_BASE = 'https://api.kinematicapp.com/api/v1/public-api';

function copy(text: string, label: string) {
  navigator.clipboard?.writeText(text).then(
    () => toast.success(`${label} copied`),
    () => toast.error(`Could not copy ${label}`),
  );
}

function RevealOnce({ value, label }: { value: string; label: string }) {
  return (
    <div style={{
      background: 'var(--s3)', border: '1px solid var(--border)', borderRadius: 8,
      padding: '10px 12px', display: 'flex', alignItems: 'center', gap: 8, marginTop: 8,
    }}>
      <code style={{ fontSize: 12, flex: 1, overflow: 'auto', whiteSpace: 'nowrap', color: 'var(--text)' }}>{value}</code>
      <button onClick={() => copy(value, label)} style={iconBtn} aria-label={`Copy ${label}`}>
        <Copy aria-hidden size={13} strokeWidth={2} />
      </button>
    </div>
  );
}

function ApiKeysCard() {
  const confirm = useConfirm();
  const [keys, setKeys] = useState<DeveloperApiKey[] | null>(null);
  const [label, setLabel] = useState('');
  const [creating, setCreating] = useState(false);
  const [justCreated, setJustCreated] = useState<{ label: string; key: string } | null>(null);

  const reload = async () => {
    try {
      const r = await crmDeveloperApi.listKeys();
      setKeys(r.data ?? []);
    } catch {
      setKeys([]);
    }
  };
  useEffect(() => { reload(); }, []);

  const create = async () => {
    if (!label.trim()) { toast.error('Give the key a label'); return; }
    setCreating(true);
    try {
      const r = await crmDeveloperApi.createKey(label.trim());
      setJustCreated({ label: label.trim(), key: r.data.key });
      setLabel('');
      await reload();
    } catch (e: any) {
      toast.error(e?.message || 'Failed to create key');
    } finally {
      setCreating(false);
    }
  };

  const revoke = async (k: DeveloperApiKey) => {
    const confirmed = await confirm({
      title: `Revoke "${k.label}"?`,
      message: 'Any Zap or Scenario using this key will stop working immediately.',
      confirmLabel: 'Revoke',
      confirmingLabel: 'Revoking…',
      tone: 'danger',
      irreversible: true,
    });
    if (!confirmed) return;
    try {
      await crmDeveloperApi.revokeKey(k.id);
      toast.success('Key revoked');
      await reload();
    } catch (e: any) {
      toast.error(e?.message || 'Failed to revoke key');
    }
  };

  return (
    <div style={cardStyle}>
      <div style={cardHeaderStyle}><Key aria-hidden size={14} strokeWidth={2} /> API keys</div>
      <div style={cardDescStyle}>
        Paste a key into Zapier&rsquo;s or Make&rsquo;s HTTP module as a Bearer token so your Zap/Scenario
        can look up a lead or deal. Each key is scoped to your org (and client, if you have one selected).
      </div>

      {justCreated && (
        <div style={{ marginBottom: 4 }}>
          <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
            &ldquo;{justCreated.label}&rdquo; — copy this now, it won&rsquo;t be shown again:
          </div>
          <RevealOnce value={justCreated.key} label="API key" />
        </div>
      )}

      <div style={{ display: 'flex', gap: 6 }}>
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Label, e.g. Zapier"
          style={inputStyle}
          onKeyDown={(e) => { if (e.key === 'Enter') create(); }}
        />
        <button onClick={create} disabled={creating} style={primaryBtn}>
          <Plus aria-hidden size={13} strokeWidth={2} />{creating ? 'Creating…' : 'New key'}
        </button>
      </div>

      {keys && keys.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
          {keys.map((k) => (
            <div key={k.id} style={rowStyle}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)' }}>{k.label}</div>
                <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                  <code>{k.key_prefix}…</code>
                  {k.last_used_at ? ` · last used ${new Date(k.last_used_at).toLocaleDateString()}` : ' · never used'}
                </div>
              </div>
              <button onClick={() => revoke(k)} style={iconBtnDanger} aria-label={`Revoke ${k.label}`}>
                <Trash2 aria-hidden size={13} strokeWidth={2} />
              </button>
            </div>
          ))}
        </div>
      )}
      {keys && keys.length === 0 && !justCreated && (
        <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>No keys yet.</div>
      )}
    </div>
  );
}

const EVENT_LABEL: Record<WebhookSubscription['event'], string> = {
  'lead.created': 'New lead created',
  'deal.won': 'Deal won',
};

function WebhooksCard() {
  const confirm = useConfirm();
  const [subs, setSubs] = useState<WebhookSubscription[] | null>(null);
  const [label, setLabel] = useState('');
  const [event, setEvent] = useState<WebhookSubscription['event']>('lead.created');
  const [targetUrl, setTargetUrl] = useState('');
  const [creating, setCreating] = useState(false);
  const [justCreated, setJustCreated] = useState<{ label: string; secret: string } | null>(null);

  const reload = async () => {
    try {
      const r = await crmDeveloperApi.listWebhooks();
      setSubs(r.data ?? []);
    } catch {
      setSubs([]);
    }
  };
  useEffect(() => { reload(); }, []);

  const create = async () => {
    if (!label.trim()) { toast.error('Give the webhook a label'); return; }
    if (!/^https:\/\//.test(targetUrl.trim())) { toast.error('Target URL must start with https://'); return; }
    setCreating(true);
    try {
      const r = await crmDeveloperApi.createWebhook({ label: label.trim(), event, target_url: targetUrl.trim() });
      setJustCreated({ label: label.trim(), secret: r.data.secret });
      setLabel(''); setTargetUrl('');
      await reload();
    } catch (e: any) {
      toast.error(e?.message || 'Failed to create webhook');
    } finally {
      setCreating(false);
    }
  };

  const toggle = async (s: WebhookSubscription) => {
    try {
      await crmDeveloperApi.toggleWebhook(s.id, !s.is_active);
      await reload();
    } catch (e: any) {
      toast.error(e?.message || 'Failed to update webhook');
    }
  };

  const remove = async (s: WebhookSubscription) => {
    const confirmed = await confirm({
      title: `Delete "${s.label}"?`,
      message: 'This Zap/Scenario will stop receiving events.',
      confirmLabel: 'Delete',
      confirmingLabel: 'Deleting…',
      tone: 'danger',
      irreversible: true,
    });
    if (!confirmed) return;
    try {
      await crmDeveloperApi.removeWebhook(s.id);
      toast.success('Webhook deleted');
      await reload();
    } catch (e: any) {
      toast.error(e?.message || 'Failed to delete webhook');
    }
  };

  return (
    <div style={cardStyle}>
      <div style={cardHeaderStyle}><Webhook aria-hidden size={14} strokeWidth={2} /> Outbound webhooks</div>
      <div style={cardDescStyle}>
        Paste your Zapier &ldquo;Catch Hook&rdquo; or Make &ldquo;Custom webhook&rdquo; URL here — Kinematic
        POSTs a signed JSON payload the moment the event happens.
      </div>

      {justCreated && (
        <div style={{ marginBottom: 4 }}>
          <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
            Signing secret for &ldquo;{justCreated.label}&rdquo; — copy this now, it won&rsquo;t be shown again:
          </div>
          <RevealOnce value={justCreated.secret} label="Signing secret" />
        </div>
      )}

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Label, e.g. Make scenario" style={{ ...inputStyle, flex: '1 1 140px' }} />
        <select value={event} onChange={(e) => setEvent(e.target.value as WebhookSubscription['event'])} style={{ ...inputStyle, flex: '0 0 160px' }}>
          <option value="lead.created">New lead created</option>
          <option value="deal.won">Deal won</option>
        </select>
        <input value={targetUrl} onChange={(e) => setTargetUrl(e.target.value)} placeholder="https://hooks.zapier.com/…" style={{ ...inputStyle, flex: '2 1 220px' }} />
        <button onClick={create} disabled={creating} style={primaryBtn}>
          <Plus aria-hidden size={13} strokeWidth={2} />{creating ? 'Creating…' : 'Add webhook'}
        </button>
      </div>

      {subs && subs.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
          {subs.map((s) => (
            <div key={s.id} style={rowStyle}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)' }}>
                  {s.label} <span style={{ fontWeight: 400, color: 'var(--text-dim)' }}>· {EVENT_LABEL[s.event]}</span>
                </div>
                <div style={{
                  fontSize: 11, color: 'var(--text-dim)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                }}>
                  {s.target_url}
                  {s.last_triggered_at && ` · last fired ${new Date(s.last_triggered_at).toLocaleDateString()}`}
                  {s.last_status != null && s.last_status >= 400 && (
                    <span style={{ color: 'rgb(239, 68, 68)' }}> · last call failed ({s.last_status})</span>
                  )}
                </div>
              </div>
              <button onClick={() => toggle(s)} style={ghostBtn}>{s.is_active ? 'Pause' : 'Resume'}</button>
              <button onClick={() => remove(s)} style={iconBtnDanger} aria-label={`Delete ${s.label}`}>
                <Trash2 aria-hidden size={13} strokeWidth={2} />
              </button>
            </div>
          ))}
        </div>
      )}
      {subs && subs.length === 0 && !justCreated && (
        <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>No webhooks yet.</div>
      )}
    </div>
  );
}

function DocsCard() {
  const snippet = `curl ${WEBHOOK_BASE}/leads?phone=9876543210 \\\n  -H "Authorization: Bearer kin_live_..."`;
  return (
    <div style={cardStyle}>
      <div style={cardHeaderStyle}><Code2 aria-hidden size={14} strokeWidth={2} /> Using it in Zapier / Make</div>
      <div style={cardDescStyle}>
        <strong>Trigger (Kinematic → Zap/Scenario):</strong> add a webhook above with your Zap&rsquo;s
        &ldquo;Catch Hook&rdquo; URL. Each call carries a <code>X-Kinematic-Signature: sha256=…</code> header —
        an HMAC-SHA256 of the raw body using the signing secret shown at creation, if you want to verify it.
        <br /><br />
        <strong>Lookup (Zap/Scenario → Kinematic):</strong> in an HTTP / Webhooks action, call:
      </div>
      <RevealOnce value={snippet} label="Example request" />
      <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>
        Available: <code>GET /leads?phone=…</code>, <code>GET /leads/:id</code>, <code>GET /deals/:id</code> —
        a small, read-only surface for look-up steps, not the full CRM API.
      </div>
    </div>
  );
}

/**
 * "Developer" section for Settings → Integrations: the Zapier/Make
 * marketplace card's real surface — a scoped API key for inbound lookups
 * plus outbound webhook subscriptions for lead.created / deal.won, since a
 * listed native Zapier app needs a separate platform submission.
 */
export default function DeveloperIntegrationSection() {
  return (
    <div style={{ marginBottom: 24 }}>
      <div style={{
        fontSize: 13, fontWeight: 700, color: 'var(--text)', marginBottom: 4,
        display: 'flex', alignItems: 'center', gap: 6,
      }}>
        <Code2 aria-hidden size={14} strokeWidth={2} /> Developer
      </div>
      <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 12, maxWidth: 560 }}>
        Powers the Zapier and Make marketplace cards — a scoped API key plus outbound webhooks,
        instead of waiting on a listed native app.
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))', gap: 12 }}>
        <ApiKeysCard />
        <WebhooksCard />
        <DocsCard />
      </div>
    </div>
  );
}

// ── Inline style tokens — mirrors ProductivityIntegrations.tsx on this page ──
const cardStyle: React.CSSProperties = {
  background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 14,
  padding: 16, display: 'flex', flexDirection: 'column', gap: 10,
};
const cardHeaderStyle: React.CSSProperties = {
  fontSize: 13, fontWeight: 700, color: 'var(--text)', display: 'flex', alignItems: 'center', gap: 6,
};
const cardDescStyle: React.CSSProperties = { fontSize: 11, color: 'var(--text-dim)', lineHeight: 1.5 };
const rowStyle: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 8, background: 'var(--s3)',
  border: '1px solid var(--border)', borderRadius: 8, padding: '8px 10px',
};
const inputStyle: React.CSSProperties = {
  background: 'var(--s3)', border: '1px solid var(--border)', borderRadius: 8,
  padding: '9px 10px', fontSize: 12, color: 'var(--text)', minWidth: 0,
};
const primaryBtn: React.CSSProperties = {
  background: 'var(--primary)', border: 'none', color: '#fff',
  padding: '9px 14px', borderRadius: 8, fontWeight: 700, fontSize: 12, cursor: 'pointer',
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, whiteSpace: 'nowrap',
};
const ghostBtn: React.CSSProperties = {
  background: 'transparent', border: '1px solid var(--border)', color: 'var(--text)',
  padding: '7px 10px', borderRadius: 8, fontSize: 12, cursor: 'pointer', fontWeight: 600,
};
const iconBtn: React.CSSProperties = {
  background: 'transparent', border: '1px solid var(--border)', color: 'var(--text)',
  borderRadius: 6, padding: 6, cursor: 'pointer', display: 'inline-flex',
};
const iconBtnDanger: React.CSSProperties = {
  ...iconBtn, color: 'rgb(239, 68, 68)', borderColor: 'rgba(239, 68, 68, 0.4)',
};
