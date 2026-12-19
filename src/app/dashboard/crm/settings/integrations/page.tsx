'use client';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { QRCodeCanvas } from 'qrcode.react';
import { crmIntegrations } from '../../../../../lib/crmApi';
import type { Integration, IntegrationProvider, IntegrationStatus } from '../../../../../types/integrations';
import type { LucideIcon } from 'lucide-react';
import {
  AlertTriangle, Check, CheckCircle2, Cloud, Code2, Copy, Database, ExternalLink, Eye, Facebook, FileText, Globe, Link2, ListChecks, Mail,
  MessageCircle, Mic, Palette, PhoneCall, Play, Plug, Plus, RefreshCw, Send, Settings2, Store, Terminal, Unplug, Webhook, XCircle,
} from 'lucide-react';
// Real brand marks (Simple Icons via react-icons) for third-party providers —
// never hand-redraw a trademarked logo; these are official, single-colour
// paths. Salesforce has no entry in Simple Icons (not distributed there), so
// it keeps a generic Lucide glyph below rather than an invented approximation.
import { SiMeta, SiFacebook, SiGoogleads, SiZoho } from 'react-icons/si';
import { IconTile, InlineIcon } from '../../../../../components/ui/PageIcon';
import { ICON_SIZE } from '../../../../../lib/labelIcons';
import { useConfirm } from '../../../../../components/ConfirmProvider';
import { usePageTitle } from '../../../../../lib/pageTitle';
import { CrmToolbarRight } from '../../../../../components/crm/layout/CrmPageToolbar';
import { TOOLBAR_BTN_MIN_WIDTH } from '../../../../../components/ui';
import ProductivityIntegrationsSection from '../../../../../components/crm/integrations/ProductivityIntegrations';
import DeveloperIntegrationSection from '../../../../../components/crm/integrations/DeveloperIntegration';

// ── Provider catalogue ─────────────────────────────────────────────────────────
const PROVIDERS: Array<{
  id: IntegrationProvider;
  label: string;
  desc: string;
  available: boolean;
  icon: LucideIcon;
}> = [
  {
    id: 'web_form',
    label: 'Web Form',
    desc: 'Drop a JS snippet on your site. Submissions land as leads instantly.',
    available: true,
    icon: FileText,
  },
  {
    id: 'generic_webhook',
    label: 'Generic Webhook',
    desc: 'Sign + POST any JSON. Works with Zapier, Make, custom backends.',
    available: true,
    icon: Webhook,
  },
  {
    id: 'meta_lead_ads',
    label: 'Meta Lead Ads',
    desc: 'Facebook + Instagram lead forms. Real-time push via Meta App.',
    available: true,
    icon: Facebook,
  },
  {
    id: 'google_ads',
    label: 'Google Ads',
    desc: 'Lead Form Extensions. Webhook-based, no OAuth needed.',
    available: true,
    icon: Globe,
  },
  {
    id: 'zoho',
    label: 'Zoho CRM',
    desc: 'Push from Zoho via Workflow → Webhook. Mirrors new / updated Leads into Kinematic.',
    available: true,
    icon: Database,
  },
  {
    id: 'salesforce',
    label: 'Salesforce',
    desc: 'Push from Salesforce via Flow → HTTP Callout (or Outbound Message). One Flow per object.',
    available: true,
    icon: Cloud,
  },
  {
    id: 'email_inbound',
    label: 'Inbound Email',
    desc: 'Forward or route enquiry emails to your capture address. KINI reads each one and creates a lead.',
    available: true,
    icon: Mail,
  },
  {
    id: 'ivr_missed_call',
    label: 'IVR / Missed Call',
    desc: 'Point your telephony provider (Exotel, Knowlarity, Twilio…) at the webhook. Every inbound / missed call becomes a lead from the caller’s number.',
    available: true,
    icon: PhoneCall,
  },
  {
    id: 'indiamart',
    label: 'IndiaMART',
    desc: 'Buyer enquiries, Buy-Leads, PNS calls and WhatsApp enquiries from your IndiaMART seller account — pushed in real time, with a 5-minute pull as backup.',
    available: true,
    icon: Store,
  },
  {
    id: 'call_recording',
    label: 'Call Recording → Analysis',
    desc: 'Point your telephony provider’s recording callback at the webhook. Each recorded call is transcribed and analysed by KINI on the matching lead.',
    available: true,
    icon: Mic,
  },
];

const STATUS_STYLES: Record<IntegrationStatus, { bg: string; color: string; label: string }> = {
  active:   { bg: 'rgba(34, 197, 94, 0.12)',  color: 'rgb(34, 197, 94)',  label: 'Active'   },
  pending:  { bg: 'rgba(251, 146, 60, 0.12)', color: 'rgb(251, 146, 60)', label: 'Pending'  },
  error:    { bg: 'rgba(239, 68, 68, 0.12)',  color: 'rgb(239, 68, 68)',  label: 'Error'    },
  disabled: { bg: 'rgba(156, 163, 175, 0.12)', color: 'rgb(156, 163, 175)', label: 'Disabled' },
};

function providerLabel(id: string): string {
  return PROVIDERS.find((p) => p.id === id)?.label ?? id;
}

function providerIcon(id: string): LucideIcon {
  return PROVIDERS.find((p) => p.id === id)?.icon ?? Plug;
}

// Real brand colour per provider (Simple Icons' own hex) — only set for
// providers that have an official mark; everything else falls through to
// the generic tinted Lucide tile below.
const PROVIDER_BRAND: Partial<Record<IntegrationProvider, { Icon: typeof SiMeta; color: string }>> = {
  meta_lead_ads: { Icon: SiMeta, color: '#0467DF' },
  google_ads: { Icon: SiGoogleads, color: '#4285F4' },
  zoho: { Icon: SiZoho, color: '#E42527' },
};

/** Provider tile: the real brand mark in its own colour when one exists,
 *  else the generic brand-tinted Lucide tile. Bypasses IconTile's tone
 *  recolouring for brand marks — a logo rendered in the app's own accent
 *  colour isn't the "exact logo" the brand owns. */
function ProviderTile({ id, icon, size = 28, iconSize = ICON_SIZE.stat, style }: {
  id: IntegrationProvider; icon: LucideIcon; size?: number; iconSize?: number; style?: React.CSSProperties;
}) {
  const brand = PROVIDER_BRAND[id];
  if (!brand) return <IconTile icon={icon} tone="brand" size={size} iconSize={iconSize} style={style} />;
  const { Icon } = brand;
  return (
    <span aria-hidden style={{
      width: size, height: size, borderRadius: 8, flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      background: 'var(--s3)', ...style,
    }}>
      <Icon size={iconSize} color={brand.color} />
    </span>
  );
}

function formatLastEvent(when: string | null, count: number): string {
  if (!when || count === 0) return 'No events yet';
  const ms = Date.now() - new Date(when).getTime();
  const min = Math.round(ms / 60000);
  if (min < 1)  return `${count} lead${count === 1 ? '' : 's'} · just now`;
  if (min < 60) return `${count} lead${count === 1 ? '' : 's'} · ${min} min ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${count} lead${count === 1 ? '' : 's'} · ${hr}h ago`;
  const d = Math.round(hr / 24);
  return `${count} lead${count === 1 ? '' : 's'} · ${d}d ago`;
}

// Generate a 32-char hex verify token for Meta — admin pastes this into
// the Meta App webhook subscription so we can echo the challenge back.
// Browser-safe (uses window.crypto.getRandomValues when available).
function genVerifyToken(): string {
  const bytes = new Uint8Array(16);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ── Page ────────────────────────────────────────────────────────────────────────
// Next.js 14 bails out of static rendering for any page that calls
// useSearchParams() unless the call site is wrapped in <Suspense>.
export default function IntegrationsPage() {
  return (
    <Suspense fallback={<div style={{ padding: 24, color: 'var(--text-dim)', fontSize: 13 }}>Loading…</div>}>
      <IntegrationsPageInner />
    </Suspense>
  );
}

function IntegrationsPageInner() {
  usePageTitle('Integrations', 'Connect lead sources (forms, ad platforms, other CRMs) and productivity apps (calendar sync) so leads and activities flow in automatically. Cross-channel lead duplicates merge by phone or email.');
  const router = useRouter();
  const searchParams = useSearchParams();
  const [integrations, setIntegrations] = useState<Integration[]>([]);
  const [loaded, setLoaded]     = useState(false);
  const [pickingProvider, setPickingProvider] = useState(false);
  const [connectFor, setConnectFor] = useState<IntegrationProvider | null>(null);
  const [success, setSuccess] = useState<Integration | null>(null);
  const confirm = useConfirm();

  // Deep-link from the Marketplace page: "?connect=web_form" opens that
  // provider's connect flow directly, same as picking it from the modal.
  useEffect(() => {
    const provider = searchParams.get('connect');
    if (!provider) return;
    if (PROVIDERS.some((p) => p.id === provider && p.available)) {
      setConnectFor(provider as IntegrationProvider);
    }
    const params = new URLSearchParams(window.location.search);
    params.delete('connect');
    const qs = params.toString();
    router.replace(window.location.pathname + (qs ? `?${qs}` : ''));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = async () => {
    try {
      const r = await crmIntegrations.list();
      setIntegrations(r.data ?? []);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load integrations');
    } finally { setLoaded(true); }
  };

  useEffect(() => { load(); }, []);

  // Land here after the Meta OAuth redirect-back (see metaOAuthCallback in
  // the backend) — toast the result once, then strip the params so a
  // refresh doesn't re-show it.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get('meta_connected');
    const err = params.get('meta_error');
    if (!connected && !err) return;
    if (connected) {
      const n = Number(connected) || 0;
      toast.success(n > 0 ? `Connected ${n} Facebook Page${n === 1 ? '' : 's'} for Lead Ads` : 'Connected to Facebook');
    } else if (err) {
      toast.error(`Facebook connection failed: ${err}`, { duration: 8000 });
    }
    params.delete('meta_connected');
    params.delete('meta_error');
    const qs = params.toString();
    window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : ''));
  }, []);

  const handleDisconnect = async (i: Integration) => {
    const ok = await confirm({
      title: 'Disconnect this integration?',
      message: 'Inbound leads will stop arriving immediately. Existing leads attributed to this source remain in your CRM.',
      itemName: i.label,
      confirmLabel: 'Disconnect',
      confirmingLabel: 'Disconnecting…',
      tone: 'default',
      irreversible: false,
    });
    if (!ok) return;
    try {
      await crmIntegrations.remove(i.id);
      toast.success(`${i.label} disconnected`);
      setIntegrations((list) => list.filter((x) => x.id !== i.id));
    } catch (e: any) {
      toast.error(e.message || 'Disconnect failed');
    }
  };

  // Reopen the setup/snippets modal for an existing integration. The list
  // payload omits the webhook_secret (and thus webhook_url), so fetch the full
  // row first — the Form Designer keys off the id regardless, but the share
  // link / embed snippets need the secret-bearing URL.
  const openSetup = async (i: Integration) => {
    try {
      const r = await crmIntegrations.get(i.id);
      setSuccess(r.data ?? i);
    } catch {
      setSuccess(i);
    }
  };

  return (
    <div>
      <CrmToolbarRight>
        <Link
          href="/dashboard/crm/settings/integrations/marketplace"
          style={{ ...ghostBtn, minWidth: TOOLBAR_BTN_MIN_WIDTH.md, justifyContent: 'center', textDecoration: 'none' }}
        >
          <InlineIcon icon={Store} />Browse Marketplace
        </Link>
        <button
          onClick={() => setPickingProvider(true)}
          style={{ ...primaryBtn, minWidth: TOOLBAR_BTN_MIN_WIDTH.md, justifyContent: 'center' }}
        >
          <InlineIcon icon={Plus} />Add integration
        </button>
      </CrmToolbarRight>

      <div id="productivity">
        <ProductivityIntegrationsSection />
      </div>

      <div id="developer">
        <DeveloperIntegrationSection />
      </div>

      {/* ── Active integrations ── */}
      {!loaded ? (
        <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-dim)', fontSize: 13 }}>Loading…</div>
      ) : integrations.length === 0 ? (
        <div style={{
          background: 'var(--s2)', border: '1px dashed var(--border)', borderRadius: 14,
          padding: 48, textAlign: 'center', marginBottom: 20,
        }}>
          <IconTile icon={Plug} size={40} iconSize={20} style={{ marginBottom: 10 }} />
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)', marginBottom: 4 }}>No integrations yet</div>
          <div style={{ fontSize: 12, color: 'var(--text-dim)', maxWidth: 380, margin: '0 auto 18px' }}>
            Pick a source below to start pulling leads in. The web form is the fastest — paste one line of JavaScript on your site.
          </div>
          <button onClick={() => setPickingProvider(true)} style={primaryBtn}><InlineIcon icon={Plug} />Connect your first source</button>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 12, marginBottom: 24 }}>
          {integrations.map((i) => {
            const style = STATUS_STYLES[i.status] ?? STATUS_STYLES.disabled;
            return (
              <div key={i.id} style={{
                background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 14,
                padding: 16, display: 'flex', flexDirection: 'column', gap: 12,
              }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                  <ProviderTile id={i.provider} icon={providerIcon(i.provider)} size={36} iconSize={18} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {i.label}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>{providerLabel(i.provider)}</div>
                  </div>
                  <span style={{
                    fontSize: 10, fontWeight: 700, padding: '4px 8px', borderRadius: 20,
                    background: style.bg, color: style.color,
                  }}>{style.label}</span>
                </div>

                <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                  {formatLastEvent(i.last_synced_at, i.last_event_count)}
                </div>

                {i.last_error && (
                  <div style={{
                    fontSize: 11, color: 'rgb(239, 68, 68)', background: 'rgba(239, 68, 68, 0.08)',
                    border: '1px solid rgba(239, 68, 68, 0.2)', borderRadius: 6, padding: '6px 8px',
                  }}>
                    {i.last_error.slice(0, 140)}
                  </div>
                )}

                <div style={{ display: 'flex', gap: 6, marginTop: 'auto' }}>
                  <button onClick={() => openSetup(i)} style={ghostBtn}>
                    <InlineIcon icon={i.provider === 'web_form' ? Palette : Settings2} />
                    {i.provider === 'web_form' ? 'Design form' : 'Setup'}
                  </button>
                  <button onClick={() => handleDisconnect(i)} style={ghostBtnDanger}><InlineIcon icon={Unplug} />Disconnect</button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── Add-integration: provider picker ── */}
      {pickingProvider && (
        <Modal onClose={() => setPickingProvider(false)} title="Connect a lead source" subtitle="Pick where your leads come from. New providers are added every release.">
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 10 }}>
            {PROVIDERS.map((p) => (
              <button
                key={p.id}
                disabled={!p.available}
                onClick={() => { setPickingProvider(false); setConnectFor(p.id); }}
                style={{
                  textAlign: 'left',
                  background: p.available ? 'var(--s3)' : 'var(--s2)',
                  border: '1px solid var(--border)',
                  borderRadius: 10, padding: 14, cursor: p.available ? 'pointer' : 'not-allowed',
                  color: 'var(--text)', opacity: p.available ? 1 : 0.55,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <ProviderTile id={p.id} icon={p.icon} />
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

      {/* ── Connect modal ── */}
      {connectFor && (
        <ConnectModal
          provider={connectFor}
          onClose={() => setConnectFor(null)}
          onCreated={(integration) => {
            setConnectFor(null);
            setSuccess(integration);
            // Refresh the list so the new card shows up under "Active".
            load();
          }}
        />
      )}

      {/* ── Success modal: show webhook URL once ── */}
      {success && (
        <SuccessModal integration={success} onClose={() => setSuccess(null)} />
      )}
    </div>
  );
}

// ── Connect modal ──────────────────────────────────────────────────────────────────────
function ConnectModal({
  provider, onClose, onCreated,
}: {
  provider: IntegrationProvider;
  onClose: () => void;
  onCreated: (i: Integration) => void;
}) {
  const meta = PROVIDERS.find((p) => p.id === provider)!;
  const [label, setLabel] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Meta-specific credential inputs (kept null/empty for other providers
  // so the same component covers everything).
  const [appSecret, setAppSecret] = useState('');
  const [pageAccessToken, setPageAccessToken] = useState('');
  const [pageId, setPageId] = useState('');
  // IndiaMART's "Pull API Key" (their glusr_crm_key). Optional at connect
  // time: the Push API needs no key at all, so an admin can wire real-time
  // push first and paste a pull key later.
  const [indiamartKey, setIndiamartKey] = useState('');
  // Auto-generate a fresh verify token per session; admin pastes this
  // into Meta's webhook subscription. Memoised so re-renders don't
  // reroll the token while the modal is open.
  const verifyToken = useMemo(() => provider === 'meta_lead_ads' ? genVerifyToken() : '', [provider]);
  // Meta Lead Ads defaults to the OAuth path ("Connect with Facebook") —
  // no App Secret / Page Access Token to hunt down, no App Dashboard
  // webhook config, just a consent screen + Page picker Meta itself shows.
  // The old bring-your-own-App form below still works for anyone who'd
  // rather not use Kinematic's shared Meta App — toggled via metaManual.
  const [metaManual, setMetaManual] = useState(false);
  const [metaConnecting, setMetaConnecting] = useState(false);
  const connectWithFacebook = async () => {
    setMetaConnecting(true);
    try {
      const r = await crmIntegrations.metaAuthorize();
      const url = (r as any)?.url ?? (r as any)?.data?.url;
      if (url) { window.location.href = url; return; }
      toast.error('Meta OAuth is not configured on the server.');
    } catch (e: any) {
      toast.error(e?.message || 'Could not start the Facebook connection');
    } finally {
      setMetaConnecting(false);
    }
  };

  const submit = async () => {
    if (!label.trim()) {
      toast.error('Give this connection a name so you can identify it later');
      return;
    }
    if (provider === 'meta_lead_ads') {
      if (!appSecret.trim() || !pageAccessToken.trim()) {
        toast.error('Meta needs both App Secret and Page Access Token');
        return;
      }
    }
    setSubmitting(true);
    try {
      const body: Parameters<typeof crmIntegrations.create>[0] = {
        provider,
        label: label.trim(),
      };
      if (provider === 'indiamart' && indiamartKey.trim()) {
        body.credentials = { glusr_crm_key: indiamartKey.trim() };
      }
      if (provider === 'meta_lead_ads') {
        body.config = {
          verify_token: verifyToken,
          ...(pageId.trim() ? { page_id: pageId.trim() } : {}),
        };
        body.credentials = {
          app_secret: appSecret.trim(),
          page_access_token: pageAccessToken.trim(),
        };
      }
      const r = await crmIntegrations.create(body);
      const integration = (r as any)?.data ?? r;
      if (!integration || !integration.id) {
        // Unexpected response shape — surface explicitly so the user
        // isn't left wondering whether the click did anything.
        console.error('[integrations.create] unexpected response', r);
        toast.error('Connection failed — the server returned an unexpected response. Check the browser network tab.');
        setSubmitting(false);
        return;
      }
      // Carry the verify_token forward so the success modal can show it
      // back to the admin (we generated it client-side; backend stored
      // it inside config, but echoing here avoids a second fetch).
      onCreated({
        ...integration,
        config: { ...(integration.config ?? {}), ...(provider === 'meta_lead_ads' ? { verify_token: verifyToken } : {}) },
      });
    } catch (e: any) {
      // Long-lived toast + console log so the actual error message is
      // visible. The integrations flow used to fail silently when the
      // backend returned a 4xx; users saw the modal hang and assumed
      // "nothing happens".
      const msg = e?.message || 'Connection failed';
      console.error('[integrations.create] failed', e);
      toast.error(msg, { duration: 8000 });
      setSubmitting(false);
    }
  };

  if (provider === 'meta_lead_ads' && !metaManual) {
    return (
      <Modal onClose={onClose} title="Connect Meta Lead Ads" subtitle="Facebook + Instagram lead forms, connected through your own Facebook login.">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{
            background: 'rgba(59, 130, 246, 0.08)', border: '1px solid rgba(59, 130, 246, 0.35)',
            borderRadius: 10, padding: 16, textAlign: 'center',
          }}>
            <span aria-hidden style={{
              width: 40, height: 40, borderRadius: 8, flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              background: 'var(--s3)', margin: '0 auto 10px',
            }}>
              <SiFacebook size={20} color="#0866FF" />
            </span>
            <div style={{ fontSize: 13, color: 'var(--text)', marginBottom: 14, lineHeight: 1.5 }}>
              Log in with Facebook, pick the Page(s) your lead forms are on, and we handle the
              rest — no App Secret, no Graph API Explorer, no webhook setup. Every Page you
              select starts sending leads immediately.
            </div>
            <button onClick={connectWithFacebook} disabled={metaConnecting} style={{ ...primaryBtn, width: '100%', justifyContent: 'center' }}>
              <SiFacebook aria-hidden size={ICON_SIZE.button} style={{ flexShrink: 0 }} />{metaConnecting ? 'Redirecting…' : 'Connect with Facebook'}
            </button>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <button onClick={() => setMetaManual(true)} style={{ fontSize: 11, color: 'var(--text-dim)', background: 'none', border: 'none', padding: 0, cursor: 'pointer', textDecoration: 'underline' }}>
              Have your own Meta App? Configure it manually instead
            </button>
            <button onClick={onClose} style={ghostBtn}>Cancel</button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal onClose={onClose} title={`Connect ${meta.label}`} subtitle={meta.desc}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div>
          <label style={fieldLabel}>Connection name</label>
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={
              provider === 'web_form'        ? 'e.g. Acme.com Contact Form'           :
              provider === 'generic_webhook' ? 'e.g. Zapier — Newsletter Signups'    :
              provider === 'meta_lead_ads'   ? 'e.g. Acme Facebook Page'              :
              provider === 'google_ads'      ? 'e.g. Festive Search Campaign'         :
              provider === 'indiamart'       ? 'e.g. UBSPL — IndiaMART'               : ''
            }
            autoFocus
            style={input}
          />
          <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>
            We&rsquo;ll auto-create a matching lead source so reports and assignment rules
            can target it. You can rename it later from Lead Sources.
          </div>
        </div>

        {/* IndiaMART: the Pull API Key, encrypted at rest in the vault.
            Optional here — real-time Push needs no key, and the key can be
            added later from this same screen. */}
        {provider === 'indiamart' && (
          <div>
            <label style={fieldLabel}>Pull API Key (optional)</label>
            <input
              type="password"
              value={indiamartKey}
              onChange={(e) => setIndiamartKey(e.target.value)}
              placeholder="From Lead Manager → Import/Export Leads → Pull API"
              style={{ ...input, fontFamily: 'monospace' }}
            />
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>
              Stored encrypted. Leave blank to set up real-time <strong>Push</strong> only —
              you can add the key afterwards. With it, we also pull every 5 minutes, which
              backfills older enquiries and covers any push that fails to get through.
            </div>
          </div>
        )}

        {/* Meta-specific credential inputs — the bring-your-own-App path.
            Only reachable via "Configure it manually instead" above, now
            that Connect with Facebook is the default. */}
        {provider === 'meta_lead_ads' && (
          <>
            <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
              Advanced: use this only if you&rsquo;d rather run your own Meta Developer App
              instead of Kinematic&rsquo;s shared one.
            </div>
            <div>
              <label style={fieldLabel}>App Secret</label>
              <input
                type="password"
                value={appSecret}
                onChange={(e) => setAppSecret(e.target.value)}
                placeholder="From Meta App → Settings → Basic"
                style={{ ...input, fontFamily: 'monospace' }}
              />
              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>
                Used to verify webhook signatures (HMAC-SHA256). Stored encrypted.
              </div>
            </div>
            <div>
              <label style={fieldLabel}>Page Access Token</label>
              <input
                type="password"
                value={pageAccessToken}
                onChange={(e) => setPageAccessToken(e.target.value)}
                placeholder="From Graph API Explorer → Page token"
                style={{ ...input, fontFamily: 'monospace' }}
              />
              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>
                Used to fetch each lead&rsquo;s field data via Graph API. Long-lived
                Page tokens are recommended (60-day expiry → refresh).
              </div>
            </div>
            <div>
              <label style={fieldLabel}>Page ID (optional)</label>
              <input
                value={pageId}
                onChange={(e) => setPageId(e.target.value)}
                placeholder="Multi-Page apps only — filter incoming events"
                style={input}
              />
              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>
                Leave blank to accept lead events from any Page your app is subscribed to.
              </div>
            </div>
            <div>
              <label style={fieldLabel}>Verify Token (we generated this)</label>
              <input value={verifyToken} readOnly style={{ ...input, fontFamily: 'monospace', fontSize: 11 }} />
              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>
                You&rsquo;ll paste this into Meta&rsquo;s webhook subscription on the next screen.
              </div>
            </div>
          </>
        )}

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose} style={ghostBtn} disabled={submitting}>Cancel</button>
          <button onClick={submit} style={primaryBtn} disabled={submitting}>
            {!submitting && <InlineIcon icon={Plug} />}{submitting ? 'Connecting…' : 'Connect'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ── Web-form Form Designer ───────────────────────────────────────────────────
// Fields the hosted /f/<id> page + embed.js know how to render (must match the
// FIELD_DEFS whitelist in the backend public/embed.js). Order here is the
// canonical display order.
type FormFieldCfg = { key: string; required: boolean };
const FORM_FIELD_CATALOG: Array<{ key: string; label: string }> = [
  { key: 'name',    label: 'Name' },
  { key: 'email',   label: 'Email' },
  { key: 'phone',   label: 'Mobile' },
  { key: 'city',    label: 'City' },
  { key: 'company', label: 'Company' },
  { key: 'message', label: 'Message' },
];
const DEFAULT_FORM_FIELDS: FormFieldCfg[] = [
  { key: 'name', required: true }, { key: 'email', required: false },
  { key: 'phone', required: true }, { key: 'city', required: true },
  { key: 'message', required: false },
];

// ── Success modal: show webhook URL + JS snippet ─────────────────────────────────────────────
function SuccessModal({ integration, onClose }: { integration: Integration; onClose: () => void }) {
  const url = integration.webhook_url ?? '';
  const provider = integration.provider;
  // The shared secret, pulled out of the webhook URL's ?key= so Google Ads
  // admins can paste it into Google's "Key" field (Google returns it in each
  // lead body as google_key and the backend verifies the match).
  const webhookKey = (() => {
    try { return new URL(url).searchParams.get('key') || ''; } catch { return ''; }
  })();
  const verifyToken = (integration.config as Record<string, unknown> | undefined)?.verify_token as string | undefined;

  // Test-lead state for the inline preview / live-check step. We POST
  // a known-good payload to the webhook URL the user just got — same
  // URL they're about to paste into their site — so they confirm the
  // round-trip works before embedding anywhere.
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string; leadId?: string } | null>(null);

  // IndiaMART's Push API form is path-shaped ("Attach Identifier …
  // https://abc.com/indiamart/{Identifier}") and some of the CRM-platform
  // entries in their dropdown drop query strings, so hand the admin the
  // `?key=` secret as a trailing path segment instead. The backend accepts
  // both spellings on the same handler.
  const indiamartPushUrl = (() => {
    if (provider !== 'indiamart' || !url) return '';
    try {
      const u = new URL(url);
      const key = u.searchParams.get('key') || '';
      if (!key) return url;
      u.searchParams.delete('key');
      return `${u.origin}${u.pathname.replace(/\/+$/, '')}/${key}`;
    } catch { return url; }
  })();

  // Let an admin paste (or rotate) the Pull API Key after the integration
  // exists — the connect modal keeps it optional so push-only setup works, and
  // IndiaMART invalidates the old key whenever a new one is generated.
  const [pullKey, setPullKey] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const savePullKey = async () => {
    if (!pullKey.trim()) { toast.error('Paste the Pull API Key first'); return; }
    setSavingKey(true);
    try {
      await crmIntegrations.update(integration.id, {
        credentials: { glusr_crm_key: pullKey.trim() },
        // A previous bad/expired key parks the integration in 'error'; a fresh
        // key should clear that rather than leave a red badge behind.
        ...(integration.status === 'error' ? { status: 'active' } : {}),
      });
      setPullKey('');
      toast.success('Pull API Key saved. Hit “Sync now” to pull straight away.');
    } catch (e: any) {
      toast.error(e?.message || 'Could not save the key');
    } finally {
      setSavingKey(false);
    }
  };

  const [syncing, setSyncing] = useState(false);
  const syncNow = async () => {
    setSyncing(true);
    try {
      const r = await crmIntegrations.sync(integration.id, true);
      const d = ((r as any)?.data ?? r) as { created?: number; merged?: number; skipped?: number; errors?: number };
      if (d?.errors) toast.error('IndiaMART refused the pull — check the Pull API Key, then look at Recent events below.');
      else if (d?.created || d?.merged) toast.success(`Pulled ${d.created ?? 0} new lead(s), merged ${d.merged ?? 0} onto existing ones.`);
      else toast.success('IndiaMART had no new enquiries in this window.');
    } catch (e: any) {
      toast.error(e?.message || 'Sync failed');
    } finally {
      setSyncing(false);
    }
  };

  // ── Form Designer state (web_form only) ──
  const savedForm = (integration.config as { form?: Record<string, unknown> } | undefined)?.form;
  const initFields: FormFieldCfg[] =
    Array.isArray(savedForm?.fields) && (savedForm!.fields as unknown[]).length
      ? (savedForm!.fields as unknown[])
          .map((f) => {
            const rec = f && typeof f === 'object' ? (f as { key?: unknown; required?: unknown }) : null;
            return { key: String(rec ? rec.key : f).toLowerCase(), required: !!(rec && rec.required) };
          })
          .filter((f) => FORM_FIELD_CATALOG.some((c) => c.key === f.key))
      : DEFAULT_FORM_FIELDS;
  const [dFields, setDFields] = useState<FormFieldCfg[]>(initFields);
  const [dTitle, setDTitle] = useState<string>(String((savedForm?.title as string) ?? integration.label ?? ''));
  const [dDesc, setDDesc] = useState<string>(String((savedForm?.description as string) ?? ''));
  const [dColor, setDColor] = useState<string>(String((savedForm?.primary_color as string) ?? '#E01E2C'));
  const [dSubmit, setDSubmit] = useState<string>(String((savedForm?.submit_label as string) ?? ''));
  const [dSuccessMsg, setDSuccessMsg] = useState<string>(String((savedForm?.success_message as string) ?? ''));
  const [dRedirect, setDRedirect] = useState<string>(String((savedForm?.redirect_url as string) ?? ''));
  const [savingForm, setSavingForm] = useState(false);
  const [formDirty, setFormDirty] = useState(false);

  const toggleField = (key: string) => {
    setDFields((prev) => {
      if (prev.some((f) => f.key === key)) return prev.filter((f) => f.key !== key);
      const order = FORM_FIELD_CATALOG.map((c) => c.key);
      return [...prev, { key, required: false }].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
    });
    setFormDirty(true);
  };
  const toggleRequired = (key: string) => {
    setDFields((prev) => prev.map((f) => (f.key === key ? { ...f, required: !f.required } : f)));
    setFormDirty(true);
  };
  const saveForm = async () => {
    if (dFields.length === 0) { toast.error('Pick at least one field'); return; }
    setSavingForm(true);
    try {
      const form = {
        fields: dFields.map((f) => ({ key: f.key, required: f.required })),
        title: dTitle.trim() || undefined,
        description: dDesc.trim() || undefined,
        primary_color: dColor,
        submit_label: dSubmit.trim() || undefined,
        success_message: dSuccessMsg.trim() || undefined,
        redirect_url: dRedirect.trim() || undefined,
      };
      await crmIntegrations.update(integration.id, {
        config: { ...((integration.config as Record<string, unknown>) ?? {}), form },
      });
      toast.success('Form design saved — the hosted link & embed now use it');
      setFormDirty(false);
    } catch (e: any) {
      toast.error(e?.message || 'Failed to save form design');
    } finally {
      setSavingForm(false);
    }
  };
  const sendTestLead = async () => {
    if (!url) return;
    setTesting(true);
    setTestResult(null);
    try {
      const payload = {
        name: 'Test Lead',
        email: `test+${Date.now()}@kinematic.test`,
        phone: '9999999999',
        city: 'Online',
        notes: 'Test submission from the Kinematic integration wizard',
        referrer_url: typeof window !== 'undefined' ? window.location.href : '',
      };
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const j: any = await r.json().catch(() => ({}));
      if (r.ok && j?.ok !== false) {
        const leadId = j?.lead_id || j?.data?.lead_id;
        setTestResult({ ok: true, msg: 'Lead created — check the Leads page in a moment.', leadId });
        toast.success('Test lead landed in your CRM');
      } else {
        setTestResult({ ok: false, msg: j?.error || j?.message || `HTTP ${r.status}` });
        toast.error('Test failed — see details below');
      }
    } catch (e: any) {
      setTestResult({ ok: false, msg: e?.message || 'Network error' });
      toast.error('Test failed — see details below');
    } finally {
      setTesting(false);
    }
  };

  const jsSnippet =
    provider === 'web_form'
      ? `<form id="kinematic-lead-form">
  <input name="name"    placeholder="Name"   required />
  <input name="email"   placeholder="Email"  type="email" />
  <input name="phone"   placeholder="Mobile" type="tel" required />
  <input name="city"    placeholder="City"   required />
  <input name="company" placeholder="Company" />
  <button type="submit">Get a callback</button>
</form>
<script>
  document.getElementById('kinematic-lead-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    data.referrer_url = location.href;
    await fetch(${JSON.stringify(url)}, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    e.target.reset();
    alert('Thanks! We\\'ll be in touch.');
  });
</script>`
      : null;

  // One-line embed — the recommended path. Loads Kinematic's hosted
  // embed.js which renders a branded, validated, CORS-safe form right
  // where the host <div> is placed. Customisable via data-attributes.
  const embedUrl = (() => {
    try {
      // Derive the embed.js host from the webhook URL we just got so
      // multi-tenant deploys (eu.kinematic.com, etc) pick up the right
      // CDN automatically without any extra config.
      const u = new URL(url);
      return `${u.protocol}//${u.host}/embed.js`;
    } catch { return ''; }
  })();
  // Embed snippet mirrors the Form Designer selections so pasting it on a site
  // matches the hosted /f/<id> page exactly. Only non-empty options are emitted.
  const designFieldsCsv = dFields.map((f) => f.key).join(',') || 'name,email,phone,city,message';
  const designRequiredCsv = dFields.filter((f) => f.required).map((f) => f.key).join(',');
  const attrLine = (k: string, v: string) => (v ? `\n     ${k}="${v.replace(/"/g, '&quot;')}"` : '');
  const embedSnippet =
    provider === 'web_form' && embedUrl
      ? `<div data-kinematic-form="${url}"${attrLine('data-title', dTitle || 'Get a callback')}${attrLine('data-description', dDesc)}${attrLine('data-primary-color', dColor || '#E01E2C')}${attrLine('data-fields', designFieldsCsv)}${attrLine('data-required', designRequiredCsv)}${attrLine('data-success', dSuccessMsg)}${attrLine('data-submit-label', dSubmit)}${attrLine('data-redirect', dRedirect)}></div>\n<script src="${embedUrl}" async></script>`
      : null;

  // Zero-code option: a hosted form on Kinematic's own domain. Derived
  // from the webhook URL — same id + key, just under /f/<id>. Share by
  // link, QR code, WhatsApp, email — no website needed. Behind the
  // scenes the page just embeds the same embed.js loader.
  const hostedFormUrl = (() => {
    if (provider !== 'web_form') return '';
    try {
      const u = new URL(url);
      const m = u.pathname.match(/\/webhook\/[^/]+\/([0-9a-f-]+)/i);
      const integrationId = m ? m[1] : '';
      const key = u.searchParams.get('key') || '';
      if (!integrationId || !key) return '';
      return `${u.protocol}//${u.host}/f/${integrationId}?key=${encodeURIComponent(key)}`;
    } catch { return ''; }
  })();
  // Drawn in the browser: the hosted-form link carries the integration's secret key, so it must never be sent to
  // an outside QR service (that used to put it in their request logs).
  const qrCanvasRef = useRef<HTMLDivElement | null>(null);
  const downloadQr = () => {
    const canvas = qrCanvasRef.current?.querySelector('canvas');
    if (!canvas) return;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = 'kinematic-form-qr.png';
    a.click();
  };

  // Includes `city` because city-scoped reps (the default for non-admin
  // users) won't see leads with a null city — backend filters them out
  // before the row reaches the leads list.
  const curlSnippet =
    `curl -X POST "${url}" \\
  -H "Content-Type: application/json" \\
  -d '{"name":"Test Lead","email":"test@example.com","phone":"+919876543210","city":"Mumbai"}'`;

  const copy = (text: string, what: string) => {
    navigator.clipboard.writeText(text).then(
      () => toast.success(`${what} copied to clipboard`),
      () => toast.error('Copy failed — select and copy manually'),
    );
  };

  // Provider-specific setup steps shown above the URL.
  const setupSteps =
    provider === 'meta_lead_ads' ? (
      <div style={{
        background: 'rgba(59, 130, 246, 0.06)', border: '1px solid rgba(59, 130, 246, 0.25)',
        borderRadius: 8, padding: 12, fontSize: 12, color: 'var(--text)',
      }}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>Wire it up in Meta:</div>
        <ol style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
          <li>Open your Meta App → <strong>Products → Webhooks → Page</strong>.</li>
          <li>Click <strong>Subscribe to this object → Edit subscription</strong>.</li>
          <li>Paste the <em>Webhook URL</em> below as Callback URL.</li>
          <li>Paste the <em>Verify Token</em> below.</li>
          <li>Subscribe to the <code style={{ background: 'var(--s3)', padding: '1px 4px', borderRadius: 3 }}>leadgen</code> field.</li>
          <li>For each Page you want leads from, click <strong>Subscribe</strong>.</li>
        </ol>
      </div>
    ) : provider === 'google_ads' ? (
      <div style={{
        background: 'rgba(59, 130, 246, 0.06)', border: '1px solid rgba(59, 130, 246, 0.25)',
        borderRadius: 8, padding: 12, fontSize: 12, color: 'var(--text)',
      }}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>Wire it up in Google Ads:</div>
        <ol style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
          <li>Open your campaign → <strong>Assets → Lead Form Asset</strong>.</li>
          <li>Edit the asset → <strong>Lead Delivery Options → Webhook integration</strong>.</li>
          <li>Paste the <em>Webhook URL</em> below into Google&rsquo;s <strong>Webhook URL</strong> field.</li>
          <li>Paste the <em>Webhook Key</em> below into Google&rsquo;s <strong>Key</strong> field. Google sends this key back inside every lead, and we reject anything that doesn&rsquo;t match — so this step is required.</li>
          <li>Click <strong>Send test data</strong> in Google Ads to verify the connection.</li>
        </ol>
      </div>
    ) : provider === 'zoho' ? (
      <div style={{
        background: 'rgba(59, 130, 246, 0.06)', border: '1px solid rgba(59, 130, 246, 0.25)',
        borderRadius: 8, padding: 12, fontSize: 12, color: 'var(--text)',
      }}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>Wire it up in Zoho CRM:</div>
        <ol style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
          <li>In Zoho CRM, open <strong>Setup → Automation → Workflow Rules</strong>.</li>
          <li>Create a new rule on the <strong>Leads</strong> module, triggering on <em>Create</em> (and optionally <em>Edit</em>).</li>
          <li>In the rule&rsquo;s actions, choose <strong>Webhook</strong> → New.</li>
          <li>Set Method = <code style={{ background: 'var(--s3)', padding: '1px 4px', borderRadius: 3 }}>POST</code>, paste the <em>Webhook URL</em> below as the URL to Notify.</li>
          <li>Pick the parameters to send — at minimum <code>First_Name</code>, <code>Last_Name</code>, <code>Email</code>, <code>Phone</code>, <code>Company</code>, <code>City</code>. We map Zoho&rsquo;s standard field names automatically.</li>
          <li>Save → trigger a test by creating a Lead in Zoho.</li>
        </ol>
      </div>
    ) : provider === 'salesforce' ? (
      <div style={{
        background: 'rgba(59, 130, 246, 0.06)', border: '1px solid rgba(59, 130, 246, 0.25)',
        borderRadius: 8, padding: 12, fontSize: 12, color: 'var(--text)',
      }}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>Wire it up in Salesforce:</div>
        <ol style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
          <li>Open <strong>Setup → Process Automation → Flows</strong>, create a Record-Triggered Flow on the <strong>Lead</strong> object (Triggered when: A record is created).</li>
          <li>Add an <strong>HTTP Callout</strong> action (or use the legacy <em>Outbound Message</em> if your edition lacks Callouts).</li>
          <li>Method = <code style={{ background: 'var(--s3)', padding: '1px 4px', borderRadius: 3 }}>POST</code>, Endpoint = the <em>Webhook URL</em> below, Body = JSON.</li>
          <li>Include the standard fields: <code>FirstName</code>, <code>LastName</code>, <code>Email</code>, <code>Phone</code>, <code>Company</code>, <code>City</code>, <code>State</code>, <code>LeadSource</code>. Salesforce&rsquo;s native column names map automatically.</li>
          <li>Save + Activate the flow → trigger by creating a Lead in Salesforce.</li>
        </ol>
      </div>
    ) : provider === 'ivr_missed_call' ? (
      <div style={{
        background: 'rgba(59, 130, 246, 0.06)', border: '1px solid rgba(59, 130, 246, 0.25)',
        borderRadius: 8, padding: 12, fontSize: 12, color: 'var(--text)',
      }}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>Point your telephony provider here:</div>
        <ol style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
          <li>In your telephony console (Exotel, Knowlarity, Twilio, Plivo…), open the <strong>call / missed-call webhook</strong> (a.k.a. passthru or status callback).</li>
          <li>Set the <strong>POST</strong> URL to the <em>Webhook URL</em> below — the key is already in it.</li>
          <li>We read the caller&rsquo;s number from the standard fields (<code style={{ background: 'var(--s3)', padding: '1px 4px', borderRadius: 3 }}>CallFrom</code> / <code style={{ background: 'var(--s3)', padding: '1px 4px', borderRadius: 3 }}>From</code> / <code style={{ background: 'var(--s3)', padding: '1px 4px', borderRadius: 3 }}>caller_id</code>) and create a lead from it. Repeat callers merge onto the same lead via phone dedup.</li>
        </ol>
        <div style={{ marginTop: 8, color: 'var(--text-dim)' }}>
          Both JSON and form-encoded webhooks are accepted. The dialled number, call id, status and time are saved on the lead for reference.
        </div>
      </div>
    ) : provider === 'call_recording' ? (
      <div style={{
        background: 'rgba(59, 130, 246, 0.06)', border: '1px solid rgba(59, 130, 246, 0.25)',
        borderRadius: 8, padding: 12, fontSize: 12, color: 'var(--text)',
      }}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>Send recorded calls here for analysis:</div>
        <ol style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
          <li>In your telephony console (Exotel, Knowlarity, Ozonetel, Twilio, Plivo…), enable <strong>call recording</strong> and point the <strong>recording / call-completed callback</strong> (the one that carries the recording URL) to the <em>Webhook URL</em> below.</li>
          <li>We match the call to a lead by the caller&rsquo;s number (<code style={{ background: 'var(--s3)', padding: '1px 4px', borderRadius: 3 }}>CallFrom</code> / <code style={{ background: 'var(--s3)', padding: '1px 4px', borderRadius: 3 }}>From</code>), download the recording (<code style={{ background: 'var(--s3)', padding: '1px 4px', borderRadius: 3 }}>RecordingUrl</code> / <code style={{ background: 'var(--s3)', padding: '1px 4px', borderRadius: 3 }}>recording_url</code>), and run KINI transcription + analysis on the lead&rsquo;s <strong>Call Insights</strong>.</li>
          <li>The analysed call is attributed to the lead&rsquo;s owner. If a lead has no owner, set a fallback <code>default_user_id</code> in the integration config.</li>
        </ol>
        <div style={{ marginTop: 8, color: 'var(--text-dim)' }}>
          Play a &ldquo;this call is being recorded&rdquo; announcement so consent is captured. Providers that need auth to fetch the file (e.g. Twilio) can supply <code>recording_auth_user</code> / <code>recording_auth_pass</code> in the config. Missed / unanswered calls are ignored here — use the IVR / Missed Call integration for those.
        </div>
      </div>
    ) : provider === 'indiamart' ? (
      <div style={{
        background: 'rgba(59, 130, 246, 0.06)', border: '1px solid rgba(59, 130, 246, 0.25)',
        borderRadius: 8, padding: 12, fontSize: 12, color: 'var(--text)',
      }}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>1 · Real-time push (do this first):</div>
        <ol style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
          <li>Sign in at <strong>seller.indiamart.com</strong> → <strong>Lead Manager</strong> → the three-dots menu (⋮) → <strong>Import/Export Leads → Push API</strong>.</li>
          <li>For <em>CRM Platform</em> choose <strong>Other</strong> and name it <strong>Kinematic</strong>.</li>
          <li>Paste the <em>Push Listener URL</em> below into IndiaMART&rsquo;s <strong>Webhook Listener URL</strong> field.</li>
          <li>Confirm the OTP sent to your IndiaMART primary mobile number, then <strong>Activate API</strong>.</li>
          <li>Use IndiaMART&rsquo;s own <strong>test</strong> pop-up to send a dummy lead — it should appear under Leads within seconds.</li>
        </ol>
        <div style={{ fontWeight: 700, margin: '10px 0 8px' }}>2 · Pull key (backfill + safety net):</div>
        <ol style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
          <li>Same menu → <strong>Pull API</strong> (or go straight to <strong>seller.indiamart.com/leadmanager/crmapi</strong>) → <strong>Generate Key</strong>.</li>
          <li>Paste it into <em>Pull API Key</em> on this screen and save, then hit <strong>Sync now</strong>.</li>
        </ol>
        <div style={{ marginTop: 8, color: 'var(--text-dim)' }}>
          Why both: Push only carries enquiries created <em>after</em> you activate it, and IndiaMART
          switches a push endpoint off if it fails to answer for 48 hours. The pull runs every 5
          minutes underneath, so nothing is lost either way. Duplicates are merged on IndiaMART&rsquo;s
          own enquiry id, so a lead that arrives twice stays one lead.
          <br /><br />
          Both need a <strong>paid</strong> IndiaMART seller account. A generated pull key expires after
          7 days of no use — ours hits it every 5 minutes, so it stays alive on its own. Generating a
          new key in IndiaMART invalidates the old one: paste the new one here when you do.
        </div>
      </div>
    ) : provider === 'email_inbound' ? (
      <div style={{
        background: 'rgba(59, 130, 246, 0.06)', border: '1px solid rgba(59, 130, 246, 0.25)',
        borderRadius: 8, padding: 12, fontSize: 12, color: 'var(--text)',
      }}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>
          {integration.inbound_email_alias
            ? 'Prefer to route through your own mail provider instead? Use a webhook:'
            : 'Route your enquiry emails here:'}
        </div>
        <ol style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
          <li>In your mail provider, set up an <strong>inbound parse / route</strong> that POSTs each message as <code style={{ background: 'var(--s3)', padding: '1px 4px', borderRadius: 3 }}>application/json</code> to the <em>Webhook URL</em> below.
            <span style={{ color: 'var(--text-dim)' }}> Mailgun Routes, AWS SES→SNS, or a Zapier/Make “new email → POST” step all work.</span>
          </li>
          <li>KINI reads each email — sender, subject, body, signature — and creates a lead, pulling out the phone / company / name it can find.</li>
          <li>Simplest test: use a Zapier/Make hook on your enquiries inbox and map the email fields (<code>from</code>, <code>subject</code>, <code>text</code>) into the JSON body.</li>
        </ol>
        <div style={{ marginTop: 8, color: 'var(--text-dim)' }}>
          The key is already in the URL. SendGrid’s classic Inbound Parse sends multipart form-data, so it needs a small relay to convert to JSON first.
        </div>
      </div>
    ) : null;

  return (
    <Modal
      onClose={onClose}
      title={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><InlineIcon icon={CheckCircle2} size={18} style={{ color: 'var(--ok)' }} />Connected</span>}
      subtitle="Copy your webhook URL now — the secret is only shown once. We auto-created a matching lead source you'll see in reports."
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {provider === 'email_inbound' && integration.inbound_email_alias && (
          <div style={{
            background: 'rgba(59, 130, 246, 0.08)', border: '1px solid rgba(59, 130, 246, 0.35)',
            borderRadius: 10, padding: 14,
          }}>
            <label style={{ ...fieldLabel, color: 'rgb(59, 130, 246)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <InlineIcon icon={Mail} size={14} />Easiest — just forward enquiry emails here
            </label>
            <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 10, lineHeight: 1.5 }}>
              Forward or CC any enquiry email to this address — no mail-provider setup needed. KINI reads it and creates the lead automatically.
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input value={integration.inbound_email_alias} readOnly style={{ ...input, fontFamily: 'monospace', fontSize: 11 }} />
              <button onClick={() => copy(integration.inbound_email_alias!, 'Inbound email address')} title="Copy Inbound email address" aria-label="Copy Inbound email address" style={{ ...ghostBtn, padding: '9px 11px' }}><InlineIcon icon={Copy} /></button>
            </div>
          </div>
        )}

        {hostedFormUrl && (
          <div style={{
            background: 'rgba(59, 130, 246, 0.08)', border: '1px solid rgba(59, 130, 246, 0.35)',
            borderRadius: 10, padding: 14,
          }}>
            <label style={{ ...fieldLabel, color: 'rgb(59, 130, 246)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <InlineIcon icon={Link2} size={14} />Easiest — share a link, no website needed
            </label>
            <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 10, lineHeight: 1.5 }}>
              Kinematic hosts the form for you. Share the link in WhatsApp, email, or your bio. Or print the QR for a poster / business card.
              Every submission lands in your CRM with the right tenant scope.
            </div>
            <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                <div style={{ fontSize: 11, color: 'var(--text-dim)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: 0.5, marginBottom: 4 }}>Share link</div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input value={hostedFormUrl} readOnly style={{ ...input, fontFamily: 'monospace', fontSize: 11 }} />
                  <button onClick={() => copy(hostedFormUrl, 'Form link')} title="Copy Form link" aria-label="Copy Form link" style={{ ...ghostBtn, padding: '9px 11px' }}><InlineIcon icon={Copy} /></button>
                </div>
                <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                  <a
                    href={hostedFormUrl}
                    target="_blank"
                    rel="noreferrer"
                    style={{ ...ghostBtn, textDecoration: 'none', textAlign: 'center', flex: 1 }}
                  >
                    <InlineIcon icon={ExternalLink} />Open form
                  </a>
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(hostedFormUrl)}`}
                    target="_blank"
                    rel="noreferrer"
                    style={{ ...ghostBtn, textDecoration: 'none', textAlign: 'center', flex: 1 }}
                  >
                    <InlineIcon icon={MessageCircle} />Share on WhatsApp
                  </a>
                </div>
              </div>
              {hostedFormUrl && (
                <div style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: 11, color: 'var(--text-dim)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: 0.5, marginBottom: 4 }}>QR code</div>
                  <div ref={qrCanvasRef} role="img" aria-label="Form QR code"
                       style={{ display: 'inline-block', borderRadius: 8, background: '#fff', padding: 6, border: '1px solid var(--border)', lineHeight: 0 }}>
                    <QRCodeCanvas value={hostedFormUrl} size={140} level="M" includeMargin={false} />
                  </div>
                  <div style={{ marginTop: 4 }}>
                    <button type="button" onClick={downloadQr}
                            style={{ fontSize: 11, color: 'var(--text-dim)', background: 'none', border: 'none', padding: 0, cursor: 'pointer', textDecoration: 'underline' }}>Download PNG</button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {setupSteps}

        <div>
          <label style={fieldLabel}>Webhook URL</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <input value={url} readOnly style={{ ...input, fontFamily: 'monospace', fontSize: 11 }} />
            <button onClick={() => copy(url, 'Webhook URL')} title="Copy Webhook URL" aria-label="Copy Webhook URL" style={{ ...ghostBtn, padding: '9px 11px' }}><InlineIcon icon={Copy} /></button>
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>
            Paste this URL into the provider&rsquo;s webhook field, or POST JSON to it from your site.
          </div>
        </div>

        {/* Meta-specific verify token display */}
        {provider === 'meta_lead_ads' && verifyToken && (
          <div>
            <label style={fieldLabel}>Verify Token</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input value={verifyToken} readOnly style={{ ...input, fontFamily: 'monospace', fontSize: 11 }} />
              <button onClick={() => copy(verifyToken, 'Verify Token')} title="Copy Verify Token" aria-label="Copy Verify Token" style={{ ...ghostBtn, padding: '9px 11px' }}><InlineIcon icon={Copy} /></button>
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>
              Meta echoes this back during the subscription handshake — we verify the match
              before accepting any incoming leadgen events.
            </div>
          </div>
        )}

        {/* Google-specific webhook key — Google sends this back in each lead's
            body as `google_key`; the backend rejects any lead where it doesn't
            match, so the admin MUST paste it into Google's Key field. */}
        {provider === 'google_ads' && webhookKey && (
          <div>
            <label style={fieldLabel}>Webhook Key</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input value={webhookKey} readOnly style={{ ...input, fontFamily: 'monospace', fontSize: 11 }} />
              <button onClick={() => copy(webhookKey, 'Webhook Key')} title="Copy Webhook Key" aria-label="Copy Webhook Key" style={{ ...ghostBtn, padding: '9px 11px' }}><InlineIcon icon={Copy} /></button>
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>
              Paste this into the <strong>Key</strong> field of Google Ads&rsquo; webhook integration.
              Google returns it with every lead and we verify the match — without it, leads are rejected.
            </div>
          </div>
        )}

        {provider === 'indiamart' && indiamartPushUrl && (
          <div>
            <label style={fieldLabel}>Push Listener URL (paste this into IndiaMART)</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input value={indiamartPushUrl} readOnly style={{ ...input, fontFamily: 'monospace', fontSize: 11 }} />
              <button onClick={() => copy(indiamartPushUrl, 'Push Listener URL')} title="Copy Push Listener URL" aria-label="Copy Push Listener URL" style={{ ...ghostBtn, padding: '9px 11px' }}><InlineIcon icon={Copy} /></button>
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>
              Prefer this one for IndiaMART&rsquo;s <strong>Webhook Listener URL</strong> field — it carries the
              secret in the path, which survives forms that strip query strings. The <em>Webhook URL</em>
              above works too. Keep both private: the URL is the only thing authenticating the sender.
            </div>
            <div style={{ marginTop: 12 }}>
              <label style={fieldLabel}>Pull API Key</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  type="password"
                  value={pullKey}
                  onChange={(e) => setPullKey(e.target.value)}
                  placeholder="Paste the key from Lead Manager → Pull API"
                  style={{ ...input, fontFamily: 'monospace' }}
                />
                <button onClick={savePullKey} style={ghostBtn} disabled={savingKey}>
                  {savingKey ? 'Saving…' : 'Save key'}
                </button>
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>
                Stored encrypted and never shown again. Paste a new one here whenever you
                regenerate it in IndiaMART — generating a key there stops the previous one working.
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
              <button onClick={syncNow} style={ghostBtn} disabled={syncing}>
                {!syncing && <InlineIcon icon={RefreshCw} />}{syncing ? 'Syncing…' : 'Sync now'}
              </button>
              <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                Pulls the Pull API immediately. Needs a Pull API Key saved; otherwise it reports nothing to do.
              </span>
            </div>
          </div>
        )}

        {provider === 'web_form' && (
          <div style={{ background: 'var(--s3)', border: '1px solid var(--border)', borderRadius: 10, padding: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <label style={{ ...fieldLabel, marginBottom: 0, display: 'flex', alignItems: 'center', gap: 6 }}><InlineIcon icon={Palette} size={14} />Form designer</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {formDirty && <span style={{ fontSize: 10, color: 'var(--text-dim)' }}>Unsaved</span>}
                <button
                  onClick={saveForm}
                  disabled={savingForm}
                  style={{ ...primaryBtn, padding: '6px 12px', fontSize: 12, opacity: savingForm ? 0.55 : 1, cursor: savingForm ? 'wait' : 'pointer' }}
                >
                  {!savingForm && <InlineIcon icon={Check} size={14} />}{savingForm ? 'Saving…' : 'Save design'}
                </button>
              </div>
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 12, lineHeight: 1.5 }}>
              Pick the fields and branding. Saving applies instantly to the hosted link &amp; QR below; the one-line embed snippet updates live as you edit.
            </div>

            {/* Fields */}
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: 'var(--text-dim)', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}><InlineIcon icon={ListChecks} size={14} />Fields</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
              {FORM_FIELD_CATALOG.map((c) => {
                const idx = dFields.findIndex((f) => f.key === c.key);
                const on = idx >= 0;
                const required = on ? dFields[idx].required : false;
                return (
                  <div key={c.key} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, cursor: 'pointer' }}>
                      <input type="checkbox" checked={on} onChange={() => toggleField(c.key)} />
                      <span style={{ fontSize: 13, color: 'var(--text)' }}>{c.label}</span>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, opacity: on ? 1 : 0.4, cursor: on ? 'pointer' : 'default' }}>
                      <input type="checkbox" checked={required} disabled={!on} onChange={() => toggleRequired(c.key)} />
                      <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>Required</span>
                    </label>
                  </div>
                );
              })}
            </div>

            {/* Branding + copy */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <label style={fieldLabel}>Title</label>
                <input value={dTitle} onChange={(e) => { setDTitle(e.target.value); setFormDirty(true); }} placeholder="Get a callback" style={input} />
              </div>
              <div>
                <label style={fieldLabel}>Primary colour</label>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input type="color" value={/^#[0-9a-fA-F]{6}$/.test(dColor) ? dColor : '#E01E2C'} onChange={(e) => { setDColor(e.target.value); setFormDirty(true); }} style={{ width: 42, height: 34, padding: 2, border: '1px solid var(--border)', borderRadius: 6, background: 'transparent', cursor: 'pointer' }} />
                  <input value={dColor} onChange={(e) => { setDColor(e.target.value); setFormDirty(true); }} style={{ ...input, fontFamily: 'monospace' }} />
                </div>
              </div>
            </div>
            <div style={{ marginTop: 10 }}>
              <label style={fieldLabel}>Description <span style={{ color: 'var(--text-dim)', fontWeight: 400 }}>(optional)</span></label>
              <input value={dDesc} onChange={(e) => { setDDesc(e.target.value); setFormDirty(true); }} placeholder="Sub-heading shown under the title" style={input} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 10 }}>
              <div>
                <label style={fieldLabel}>Submit button</label>
                <input value={dSubmit} onChange={(e) => { setDSubmit(e.target.value); setFormDirty(true); }} placeholder="Submit" style={input} />
              </div>
              <div>
                <label style={fieldLabel}>Success message</label>
                <input value={dSuccessMsg} onChange={(e) => { setDSuccessMsg(e.target.value); setFormDirty(true); }} placeholder="Thanks! We'll be in touch shortly." style={input} />
              </div>
            </div>
            <div style={{ marginTop: 10 }}>
              <label style={fieldLabel}>Redirect after submit <span style={{ color: 'var(--text-dim)', fontWeight: 400 }}>(optional, https://)</span></label>
              <input value={dRedirect} onChange={(e) => { setDRedirect(e.target.value); setFormDirty(true); }} placeholder="https://yoursite.com/thank-you" style={input} />
            </div>
          </div>
        )}

        {embedSnippet && (
          <div style={{
            background: 'rgba(34, 197, 94, 0.06)', border: '1px solid rgba(34, 197, 94, 0.30)',
            borderRadius: 10, padding: 12,
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <label style={{ ...fieldLabel, marginBottom: 0, color: 'rgb(34, 197, 94)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <InlineIcon icon={Code2} size={14} />Have a website — one-line embed
              </label>
              <button onClick={() => copy(embedSnippet, 'Embed snippet')} title="Copy Embed snippet" aria-label="Copy Embed snippet" style={{ ...ghostBtn, padding: '9px 11px' }}><InlineIcon icon={Copy} /></button>
            </div>
            <textarea
              value={embedSnippet}
              readOnly
              rows={5}
              style={{ ...input, fontFamily: 'monospace', fontSize: 11, resize: 'vertical' }}
            />
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 6, lineHeight: 1.5 }}>
              Drops a branded, validated form on any site. Theme it with{' '}
              <code style={{ background: 'var(--s3)', padding: '1px 4px', borderRadius: 3 }}>data-primary-color</code>,{' '}
              <code style={{ background: 'var(--s3)', padding: '1px 4px', borderRadius: 3 }}>data-radius</code>,{' '}
              <code style={{ background: 'var(--s3)', padding: '1px 4px', borderRadius: 3 }}>data-theme="dark"</code>,{' '}
              <code style={{ background: 'var(--s3)', padding: '1px 4px', borderRadius: 3 }}>data-fields="name,phone,city"</code>.
              Phone is auto-validated (10 digits) and email format-checked. Success replaces the form
              with your custom message; failures show inline.
            </div>
          </div>
        )}

        {jsSnippet && (
          <details>
            <summary style={{ ...fieldLabel, cursor: 'pointer', listStyle: 'revert' }}>
              Advanced — raw HTML snippet
            </summary>
            <div style={{ marginTop: 8 }}>
              <textarea
                value={jsSnippet}
                readOnly
                rows={14}
                style={{ ...input, fontFamily: 'monospace', fontSize: 11, resize: 'vertical' }}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                  Use this if you can&rsquo;t load a remote script (CSP, air-gapped, etc.). You lose the auto-validation, branded styling, and dynamic success state.
                </div>
                <button onClick={() => copy(jsSnippet, 'HTML snippet')} title="Copy HTML snippet" aria-label="Copy HTML snippet" style={{ ...ghostBtn, padding: '9px 11px' }}><InlineIcon icon={Copy} /></button>
              </div>
            </div>
          </details>
        )}

        {provider !== 'meta_lead_ads' && provider !== 'google_ads' && (
          <div style={{ background: 'var(--s3)', border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <label style={{ ...fieldLabel, marginBottom: 0, display: 'flex', alignItems: 'center', gap: 6 }}><InlineIcon icon={Send} size={14} />Send a test lead</label>
              <button
                type="button"
                onClick={sendTestLead}
                disabled={testing || !url}
                style={{ ...primaryBtn, padding: '6px 12px', fontSize: 12, opacity: testing ? 0.6 : 1, cursor: testing ? 'wait' : 'pointer' }}
              >
                {!testing && <InlineIcon icon={Play} size={14} />}{testing ? 'Sending…' : 'Run test'}
              </button>
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', lineHeight: 1.5, marginBottom: testResult ? 10 : 0 }}>
              Posts a sample lead to the URL above so you can verify the round-trip before pasting the snippet on your site.
            </div>
            {testResult && (
              <div style={{
                background: testResult.ok ? 'rgba(34, 197, 94, 0.10)' : 'rgba(239, 68, 68, 0.10)',
                border: `1px solid ${testResult.ok ? 'rgba(34, 197, 94, 0.35)' : 'rgba(239, 68, 68, 0.35)'}`,
                color: testResult.ok ? 'rgb(34, 197, 94)' : 'rgb(239, 68, 68)',
                borderRadius: 6, padding: '8px 10px', fontSize: 12, fontWeight: 600,
                display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap',
              }}>
                <InlineIcon icon={testResult.ok ? CheckCircle2 : XCircle} size={14} />{testResult.msg}
                {testResult.ok && (
                  <Link href="/dashboard/crm/leads" onClick={onClose} style={{ marginLeft: 8, color: 'inherit', textDecoration: 'underline' }}>
                    Open Leads →
                  </Link>
                )}
              </div>
            )}
          </div>
        )}

        {jsSnippet && (
          <div>
            <label style={{ ...fieldLabel, display: 'flex', alignItems: 'center', gap: 6 }}><InlineIcon icon={Eye} size={14} />Live preview</label>
            <div style={{
              background: '#ffffff', color: '#111827', border: '1px solid var(--border)',
              borderRadius: 8, padding: 14, marginBottom: 8,
            }}>
              {/* Render the same snippet inline so admins see exactly what
                  embedding will look like on their site. The form's submit
                  posts to the same webhook URL as the production embed —
                  identical behaviour, no extra wiring. */}
              <div dangerouslySetInnerHTML={{ __html: jsSnippet }} />
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
              This is the same form your visitors will see. Filling it submits to your CRM exactly like the live embed.
            </div>
          </div>
        )}

        {provider !== 'meta_lead_ads' && provider !== 'google_ads' && (
          <div>
            <label style={{ ...fieldLabel, display: 'flex', alignItems: 'center', gap: 6 }}><InlineIcon icon={Terminal} size={14} />Quick test (curl)</label>
            <textarea
              value={curlSnippet}
              readOnly
              rows={4}
              style={{ ...input, fontFamily: 'monospace', fontSize: 11 }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
              <button onClick={() => copy(curlSnippet, 'curl command')} title="Copy curl command" aria-label="Copy curl command" style={{ ...ghostBtn, padding: '9px 11px' }}><InlineIcon icon={Copy} /></button>
            </div>
          </div>
        )}

        <div style={{
          background: 'rgba(251, 146, 60, 0.08)', border: '1px solid rgba(251, 146, 60, 0.25)',
          borderRadius: 8, padding: 10, fontSize: 11, color: 'var(--text)',
          display: 'flex', alignItems: 'flex-start', gap: 8,
        }}>
          <InlineIcon icon={AlertTriangle} size={14} style={{ color: 'var(--warn)', marginTop: 1 }} />
          <span>The webhook URL contains a secret. Anyone with the URL can post leads to your CRM
          (rate-limited to 200/min). Don&rsquo;t commit it to a public repo — use a server-side
          form proxy or environment variable when embedding.</span>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button onClick={onClose} style={primaryBtn}>I&rsquo;ve copied it</button>
        </div>
      </div>
    </Modal>
  );
}

// ── Modal primitive ─────────────────────────────────────────────────────────────────
function Modal({
  children, onClose, title, subtitle,
}: {
  children: React.ReactNode;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: string;
}) {
  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, background: 'var(--scrim)', zIndex: 999,
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: 'var(--s1)', border: '1px solid var(--border)', borderRadius: 14,
          maxWidth: 640, width: '100%', maxHeight: '90vh', overflow: 'auto',
          padding: 24, boxShadow: '0 20px 60px rgba(0,0,0,0.5)',
        }}
      >
        <div style={{ marginBottom: 18 }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: 'var(--text)' }}>{title}</h2>
          {subtitle && (
            <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--text-dim)' }}>{subtitle}</p>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}

// ── Inline style tokens (matches the rest of the settings pages) ────────────────────────
const fieldLabel: React.CSSProperties = {
  display: 'block', fontSize: 11, fontWeight: 700, color: 'var(--text-dim)',
  textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 6,
};
const input: React.CSSProperties = {
  width: '100%', background: 'var(--s3)', border: '1px solid var(--border)',
  color: 'var(--text)', padding: '9px 12px', borderRadius: 8, fontSize: 13, outline: 'none',
  fontFamily: 'inherit',
};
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
