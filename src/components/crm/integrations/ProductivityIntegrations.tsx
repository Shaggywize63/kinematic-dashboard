'use client';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Calendar, Plug, RefreshCw, Unplug } from 'lucide-react';
import { SiGooglecalendar, SiGmail, SiGoogledrive } from 'react-icons/si';
import api from '../../../lib/api';
import { useConfirm } from '../../ConfirmProvider';

type Status = { connected: boolean; email?: string; configured?: boolean; pickerReady?: boolean };
type SyncResult = { imported?: number; updated?: number; cancelled?: number };

interface ProviderDef {
  id: 'google' | 'outlook' | 'gmail' | 'drive';
  label: string;
  desc: string;
  /** What this connects, for the subtitle/disconnect copy. 'drive' has no
   *  sync step (pick-and-attach, not a background pull/push). */
  kind: 'calendar' | 'inbox' | 'drive';
  brandColor: string;
  Icon: typeof SiGooglecalendar;
  /** e.g. '/api/v1/integrations/google' — status/authorize/sync are GET/GET/POST
   *  under this, disconnect is DELETE on the base path itself. */
  base: string;
}

// Outlook/Microsoft 365 has no mark in Simple Icons (same gap as Salesforce
// on the lead-source grid above) — a generic tinted Lucide glyph, not an
// invented brand logo, per this page's own rule on that.
const PROVIDERS: ProviderDef[] = [
  {
    id: 'google',
    label: 'Google Calendar',
    desc: 'Two-way sync: activities mirror onto Google Calendar, and events booked there appear as CRM activities.',
    kind: 'calendar',
    brandColor: '#4285F4',
    Icon: SiGooglecalendar,
    base: '/api/v1/integrations/google',
  },
  {
    id: 'outlook',
    label: 'Outlook Calendar',
    desc: 'Same two-way sync for Microsoft 365 / Outlook.com calendars.',
    kind: 'calendar',
    brandColor: '#0078D4',
    Icon: Calendar,
    base: '/api/v1/integrations/outlook',
  },
  {
    id: 'gmail',
    label: 'Gmail',
    desc: 'One-way (Gmail → CRM): recent email threads with a known lead or contact are logged as activities. A separate connection from Google Calendar — different permissions, so connecting one doesn’t connect the other.',
    kind: 'inbox',
    brandColor: '#EA4335',
    Icon: SiGmail,
    base: '/api/v1/integrations/gmail',
  },
  {
    id: 'drive',
    label: 'Google Drive',
    desc: 'Attach a Drive file to a lead, deal or account via Google’s own picker — Kinematic never browses or lists your Drive, only the file you pick.',
    kind: 'drive',
    brandColor: '#4285F4',
    Icon: SiGoogledrive,
    base: '/api/v1/integrations/google-drive',
  },
];

const STATUS_STYLES = {
  connected: { bg: 'rgba(34, 197, 94, 0.12)', color: 'rgb(34, 197, 94)', label: 'Connected' },
  disconnected: { bg: 'rgba(156, 163, 175, 0.12)', color: 'rgb(156, 163, 175)', label: 'Not connected' },
  unconfigured: { bg: 'rgba(251, 146, 60, 0.12)', color: 'rgb(251, 146, 60)', label: 'Not set up' },
};

function ProductivityCard({ def }: { def: ProviderDef }) {
  const confirm = useConfirm();
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const reload = async () => {
    try {
      const r = await api.get<Status>(`${def.base}/status`);
      setStatus(r);
    } catch {
      // Endpoint missing on older backends → read as unconfigured rather
      // than show a broken card.
      setStatus({ connected: false, configured: false });
    }
  };

  useEffect(() => { reload(); }, []);

  const connect = async () => {
    setBusy(true);
    try {
      const r = await api.get<{ url: string }>(`${def.base}/authorize`);
      window.location.href = r.url;
    } catch (e: any) {
      toast.error(e?.message || `Failed to start ${def.label} connection`);
      setBusy(false);
    }
  };

  const disconnect = async () => {
    const ok = await confirm({
      title: `Disconnect ${def.label}?`,
      message: def.kind === 'inbox'
        ? 'Email threads will stop being logged as activities.'
        : 'New activities will stop syncing to this calendar.',
      confirmLabel: 'Disconnect',
      confirmingLabel: 'Disconnecting…',
      tone: 'default',
      irreversible: false,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.delete(def.base);
      toast.success('Disconnected');
      await reload();
    } catch (e: any) {
      toast.error(e?.message || 'Failed to disconnect');
    } finally {
      setBusy(false);
    }
  };

  const sync = async () => {
    setSyncing(true);
    try {
      const r = await api.post<SyncResult & { connected?: boolean }>(`${def.base}/sync`, {});
      const changed = (r.imported || 0) + (r.updated || 0) + (r.cancelled || 0);
      toast.success(changed > 0
        ? `Synced — ${r.imported || 0} added, ${r.updated || 0} updated${r.cancelled ? `, ${r.cancelled} removed` : ''}`
        : `${def.label} already up to date`);
    } catch (e: any) {
      toast.error(e?.message || 'Sync failed');
    } finally {
      setSyncing(false);
    }
  };

  const pill = !status ? null
    : status.configured === false ? STATUS_STYLES.unconfigured
    : status.connected ? STATUS_STYLES.connected
    : STATUS_STYLES.disconnected;

  return (
    <div style={{
      background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 14,
      padding: 16, display: 'flex', flexDirection: 'column', gap: 12,
    }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
        <span aria-hidden style={{
          width: 36, height: 36, borderRadius: 8, flexShrink: 0, display: 'inline-flex',
          alignItems: 'center', justifyContent: 'center', background: 'var(--s3)',
        }}>
          <def.Icon size={18} color={def.brandColor} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)' }}>{def.label}</div>
          <div style={{
            fontSize: 11, color: 'var(--text-dim)', marginTop: 2,
            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          }}>
            {status?.connected ? (status.email || 'Connected') : (def.kind === 'inbox' ? 'Per-account email logging' : 'Per-account calendar sync')}
          </div>
        </div>
        {pill && (
          <span style={{
            fontSize: 10, fontWeight: 700, padding: '4px 8px', borderRadius: 20,
            background: pill.bg, color: pill.color,
          }}>{pill.label}</span>
        )}
      </div>

      <div style={{ fontSize: 11, color: 'var(--text-dim)', lineHeight: 1.4 }}>{def.desc}</div>

      {status?.configured === false ? (
        <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
          Ask your administrator to configure {def.label}&rsquo;s OAuth credentials on the server.
        </div>
      ) : (
        <>
          {def.kind === 'drive' && status?.connected && status.pickerReady === false && (
            <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
              Connected, but file picking isn&rsquo;t enabled yet — ask your administrator to configure the Drive picker key.
            </div>
          )}
          <div style={{ display: 'flex', gap: 6, marginTop: 'auto' }}>
            {status?.connected ? (
              <>
                {def.kind !== 'drive' && (
                  <button onClick={sync} disabled={syncing || busy} style={ghostBtn}>
                    <RefreshCw aria-hidden size={13} strokeWidth={2} />{syncing ? 'Syncing…' : 'Sync now'}
                  </button>
                )}
                <button onClick={disconnect} disabled={busy} style={ghostBtnDanger}>
                  <Unplug aria-hidden size={13} strokeWidth={2} />{busy ? '…' : 'Disconnect'}
                </button>
              </>
            ) : (
              <button onClick={connect} disabled={busy || !status} style={primaryBtn}>
                <Plug aria-hidden size={13} strokeWidth={2} />{busy ? 'Redirecting…' : `Connect ${def.label}`}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * "Productivity & SSO" category for Settings → Integrations: per-user
 * calendar connections (Google, Outlook), one card each, same connect /
 * status / sync / disconnect flow as the activities-page Google banner —
 * this is the single place to see whether a calendar is connected,
 * whether that's an admin checking org-wide adoption or a rep connecting
 * their own account.
 */
export default function ProductivityIntegrationsSection() {
  return (
    <div style={{ marginBottom: 24 }}>
      <div style={{
        fontSize: 13, fontWeight: 700, color: 'var(--text)', marginBottom: 4,
        display: 'flex', alignItems: 'center', gap: 6,
      }}>
        <Calendar aria-hidden size={14} strokeWidth={2} /> Productivity &amp; SSO
      </div>
      <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 12, maxWidth: 560 }}>
        Per-account calendar and email sync for reps. Each person connects their own account —
        nothing here is shared org-wide, and disconnecting only affects that person&rsquo;s sync.
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 12 }}>
        {PROVIDERS.map((p) => <ProductivityCard key={p.id} def={p} />)}
      </div>
    </div>
  );
}

// ── Inline style tokens — mirrors the lead-source cards above on this page ──
const primaryBtn: React.CSSProperties = {
  background: 'var(--primary)', border: 'none', color: '#fff',
  padding: '9px 18px', borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: 'pointer',
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
};
const ghostBtn: React.CSSProperties = {
  background: 'transparent', border: '1px solid var(--border)', color: 'var(--text)',
  padding: '9px 14px', borderRadius: 8, fontSize: 13, cursor: 'pointer', fontWeight: 600,
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
};
const ghostBtnDanger: React.CSSProperties = {
  ...ghostBtn,
  color: 'rgb(239, 68, 68)',
  borderColor: 'rgba(239, 68, 68, 0.4)',
};
