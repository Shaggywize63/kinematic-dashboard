'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import type { LucideIcon } from 'lucide-react';
import {
  Calculator, Calendar, CreditCard, Database, FileSignature, FileText, Globe, HardDrive,
  Headphones, Mail, MessageCircle, MessageSquare, Mic, PhoneCall, Search, Send, Sparkles, Store, Webhook, Workflow,
} from 'lucide-react';
import * as simpleIcons from 'simple-icons';
import { crmIntegrationRequests } from '../../../../../../lib/crmApi';
import { IconTile, InlineIcon } from '../../../../../../components/ui/PageIcon';
import { usePageTitle } from '../../../../../../lib/pageTitle';

type Category = 'lead_sources' | 'productivity' | 'communication' | 'payments' | 'storage' | 'automation';

const CATEGORIES: Array<{ id: Category; label: string }> = [
  { id: 'lead_sources', label: 'Lead Sources' },
  { id: 'productivity', label: 'Productivity & Calendar' },
  { id: 'communication', label: 'Communication' },
  { id: 'payments', label: 'Payments & Accounting' },
  { id: 'storage', label: 'Storage & Docs' },
  { id: 'automation', label: 'Automation' },
];

interface MarketplaceApp {
  key: string;
  label: string;
  desc: string;
  category: Category;
  /** 'connect' = already wired up and working; 'request' = catalogue-only,
   *  "Request this" writes to crm_integration_requests instead of connecting. */
  status: 'connect' | 'request';
  /** Where "Connect" takes the admin for a 'connect' app. */
  href?: string;
  /** Lucide fallback icon — used directly when `brand` is absent (no official mark
   *  exists in simple-icons, e.g. Slack and DocuSign were pulled for trademark
   *  reasons, and Tally was never added), and as the tile shape while loading. */
  Icon: LucideIcon;
  /** simple-icons slug (e.g. 'googledrive') — when present, the official brand SVG
   *  renders instead of Icon, in the brand's own hex unless `color` overrides it. */
  brand?: string;
  color?: string;
}

const APPS: MarketplaceApp[] = [
  // ── Lead Sources (working today — same catalogue as the "Add integration" picker) ──
  { key: 'web_form', label: 'Web Form', desc: 'Drop a JS snippet on your site. Submissions land as leads instantly.', category: 'lead_sources', status: 'connect', href: '/dashboard/crm/settings/integrations?connect=web_form', Icon: FileText },
  { key: 'generic_webhook', label: 'Generic Webhook', desc: 'Sign + POST any JSON. Works with Zapier, Make, custom backends.', category: 'lead_sources', status: 'connect', href: '/dashboard/crm/settings/integrations?connect=generic_webhook', Icon: Webhook },
  { key: 'meta_lead_ads', label: 'Meta Lead Ads', desc: 'Facebook + Instagram lead forms. Real-time push via Meta App.', category: 'lead_sources', status: 'connect', href: '/dashboard/crm/settings/integrations?connect=meta_lead_ads', Icon: Database, brand: 'meta' },
  { key: 'google_ads', label: 'Google Ads', desc: 'Lead Form Extensions. Webhook-based, no OAuth needed.', category: 'lead_sources', status: 'connect', href: '/dashboard/crm/settings/integrations?connect=google_ads', Icon: Database, brand: 'googleads' },
  { key: 'zoho', label: 'Zoho CRM', desc: 'Push from Zoho via Workflow → Webhook. Mirrors new / updated Leads into Kinematic.', category: 'lead_sources', status: 'connect', href: '/dashboard/crm/settings/integrations?connect=zoho', Icon: Database, brand: 'zoho' },
  { key: 'salesforce', label: 'Salesforce', desc: 'Push from Salesforce via Flow → HTTP Callout (or Outbound Message).', category: 'lead_sources', status: 'connect', href: '/dashboard/crm/settings/integrations?connect=salesforce', Icon: Database },
  { key: 'email_inbound', label: 'Inbound Email', desc: 'Forward enquiry emails to your capture address. KINI reads each one and creates a lead.', category: 'lead_sources', status: 'connect', href: '/dashboard/crm/settings/integrations?connect=email_inbound', Icon: Mail },
  { key: 'ivr_missed_call', label: 'IVR / Missed Call', desc: 'Point your telephony provider at the webhook — every inbound / missed call becomes a lead.', category: 'lead_sources', status: 'connect', href: '/dashboard/crm/settings/integrations?connect=ivr_missed_call', Icon: PhoneCall },
  { key: 'indiamart', label: 'IndiaMART', desc: 'Buyer enquiries, Buy-Leads, PNS calls and WhatsApp enquiries — pushed in real time.', category: 'lead_sources', status: 'connect', href: '/dashboard/crm/settings/integrations?connect=indiamart', Icon: Store },
  { key: 'call_recording', label: 'Call Recording → Analysis', desc: 'Each recorded call is transcribed and analysed by KINI on the matching lead.', category: 'lead_sources', status: 'connect', href: '/dashboard/crm/settings/integrations?connect=call_recording', Icon: Mic },

  // ── Productivity & Calendar (working today) ──
  { key: 'google_calendar', label: 'Google Calendar', desc: 'Two-way sync: activities mirror onto Google Calendar, and events booked there appear as CRM activities.', category: 'productivity', status: 'connect', href: '/dashboard/crm/settings/integrations#productivity', Icon: Calendar, brand: 'googlecalendar' },
  { key: 'outlook_calendar', label: 'Outlook Calendar', desc: 'Same two-way sync for Microsoft 365 / Outlook.com calendars.', category: 'productivity', status: 'connect', href: '/dashboard/crm/settings/integrations#productivity', Icon: Calendar, color: '#0078D4' },
  { key: 'gmail', label: 'Gmail', desc: 'Recent email threads with a known lead or contact are logged as activities.', category: 'productivity', status: 'connect', href: '/dashboard/crm/settings/integrations#productivity', Icon: Mail, brand: 'gmail' },

  // ── Communication (coming soon) ──
  { key: 'slack', label: 'Slack', desc: 'Post new leads, deal wins and @mentions straight into a Slack channel.', category: 'communication', status: 'request', Icon: MessageSquare, color: '#4A154B' },
  { key: 'whatsapp_business', label: 'WhatsApp Business', desc: 'Send templated updates to leads and customers, and log their replies as activities.', category: 'communication', status: 'connect', href: '/dashboard/settings/whatsapp', Icon: MessageCircle, brand: 'whatsapp' },
  { key: 'zoom', label: 'Zoom', desc: 'Auto-create a Zoom meeting link when a rep books a video call activity.', category: 'communication', status: 'request', Icon: PhoneCall, brand: 'zoom' },

  // ── Payments & Accounting (coming soon) ──
  { key: 'razorpay', label: 'Razorpay', desc: 'Payment links on quotes and invoices, with status synced back onto the deal.', category: 'payments', status: 'request', Icon: CreditCard, brand: 'razorpay' },
  { key: 'tally', label: 'Tally', desc: 'Sync won deals into Tally as Sales Vouchers, GST split automatically, so sales and accounting stay in step.', category: 'payments', status: 'connect', href: '/dashboard/distribution/integrations', Icon: Calculator, color: '#3D4FBB' },
  { key: 'quickbooks', label: 'QuickBooks', desc: 'Push invoices and payments for won deals straight into QuickBooks.', category: 'payments', status: 'request', Icon: Calculator, brand: 'quickbooks' },

  // ── Storage & Docs (coming soon) ──
  { key: 'google_drive', label: 'Google Drive', desc: 'Attach and browse Drive files on a lead, deal or account without leaving Kinematic.', category: 'storage', status: 'connect', href: '/dashboard/crm/settings/integrations#productivity', Icon: HardDrive, brand: 'googledrive' },
  { key: 'dropbox', label: 'Dropbox', desc: 'Same file-attachment flow as Google Drive, for teams standardised on Dropbox.', category: 'storage', status: 'request', Icon: HardDrive, brand: 'dropbox' },
  { key: 'docusign', label: 'DocuSign', desc: 'Send a quote or contract for e-signature and track its status on the deal.', category: 'storage', status: 'request', Icon: FileSignature, color: '#FFB000' },

  // ── Automation (coming soon) ──
  { key: 'zapier', label: 'Zapier', desc: 'A scoped API key plus outbound webhooks for new lead / won deal — paste them into a Zap, no native app needed.', category: 'automation', status: 'connect', href: '/dashboard/crm/settings/integrations#developer', Icon: Workflow, brand: 'zapier' },
  { key: 'make', label: 'Make (Integromat)', desc: 'Same API key and webhooks, for teams building automations in Make.', category: 'automation', status: 'connect', href: '/dashboard/crm/settings/integrations#developer', Icon: Workflow, color: '#6D00CC' },
];

const CATEGORY_ICON: Record<Category, LucideIcon> = {
  lead_sources: Globe,
  productivity: Calendar,
  communication: Headphones,
  payments: CreditCard,
  storage: HardDrive,
  automation: Workflow,
};

function brandIconFor(slug?: string): { path: string; hex: string } | null {
  if (!slug) return null;
  const key = `si${slug[0].toUpperCase()}${slug.slice(1)}`;
  const icon = (simpleIcons as Record<string, { path: string; hex: string }>)[key];
  return icon ?? null;
}

function AppTile({ app, size = 36, iconSize = 18 }: { app: MarketplaceApp; size?: number; iconSize?: number }) {
  const brand = brandIconFor(app.brand);
  if (!brand && !app.color) return <IconTile icon={app.Icon} tone="brand" size={size} iconSize={iconSize} />;
  const color = app.color || `#${brand!.hex}`;
  return (
    <span aria-hidden style={{
      width: size, height: size, borderRadius: 8, flexShrink: 0, display: 'inline-flex',
      alignItems: 'center', justifyContent: 'center', background: 'var(--s3)',
    }}>
      {brand ? (
        <svg viewBox="0 0 24 24" width={iconSize} height={iconSize} fill={color} role="img" aria-hidden>
          <path d={brand.path} />
        </svg>
      ) : (
        <app.Icon size={iconSize} color={color} />
      )}
    </span>
  );
}

function AppCard({ app }: { app: MarketplaceApp }) {
  const [requesting, setRequesting] = useState(false);
  const [requested, setRequested] = useState(false);

  const requestThis = async () => {
    setRequesting(true);
    try {
      await crmIntegrationRequests.create({ provider_key: app.key, provider_label: app.label });
      setRequested(true);
      toast.success(`Thanks — we’ll let you know when ${app.label} is ready.`);
    } catch (e: any) {
      toast.error(e?.message || 'Could not send that request — try again in a moment.');
    } finally {
      setRequesting(false);
    }
  };

  return (
    <div style={{
      background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 14,
      padding: 16, display: 'flex', flexDirection: 'column', gap: 12,
    }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
        <AppTile app={app} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)' }}>{app.label}</div>
          <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>
            {CATEGORIES.find((c) => c.id === app.category)?.label}
          </div>
        </div>
        {app.status === 'request' && (
          <span style={{
            fontSize: 10, fontWeight: 700, padding: '4px 8px', borderRadius: 20,
            background: 'var(--s3)', color: 'var(--text-dim)',
          }}>Coming soon</span>
        )}
      </div>

      <div style={{ fontSize: 11, color: 'var(--text-dim)', lineHeight: 1.4, flex: 1 }}>{app.desc}</div>

      {app.status === 'connect' ? (
        <Link href={app.href!} style={{ ...primaryBtn, textDecoration: 'none', marginTop: 'auto' }}>
          <InlineIcon icon={Send} />Connect
        </Link>
      ) : (
        <button onClick={requestThis} disabled={requesting || requested} style={{ ...ghostBtn, marginTop: 'auto' }}>
          <InlineIcon icon={requested ? Sparkles : MessageCircle} />
          {requested ? 'Requested — thanks!' : requesting ? 'Sending…' : 'Request this'}
        </button>
      )}
    </div>
  );
}

export default function IntegrationsMarketplacePage() {
  usePageTitle('Marketplace', 'Browse every app Kinematic can connect to — lead sources, calendars, and more. Connect what’s ready, or tell us what you need next.');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<Category | 'all'>('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return APPS.filter((a) => {
      if (category !== 'all' && a.category !== category) return false;
      if (!q) return true;
      return a.label.toLowerCase().includes(q) || a.desc.toLowerCase().includes(q);
    });
  }, [query, category]);

  const grouped = useMemo(() => {
    const byCategory = new Map<Category, MarketplaceApp[]>();
    for (const app of filtered) {
      const list = byCategory.get(app.category) ?? [];
      list.push(app);
      byCategory.set(app.category, list);
    }
    return CATEGORIES.filter((c) => byCategory.has(c.id)).map((c) => ({ ...c, apps: byCategory.get(c.id)! }));
  }, [filtered]);

  return (
    <div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 16 }}>
        <div style={{ position: 'relative', flex: '1 1 260px', minWidth: 220, maxWidth: 360 }}>
          <Search aria-hidden size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-dim)' }} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search apps…"
            style={{ ...searchInput, paddingLeft: 30 }}
          />
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <CategoryChip active={category === 'all'} onClick={() => setCategory('all')}>All</CategoryChip>
          {CATEGORIES.map((c) => (
            <CategoryChip key={c.id} active={category === c.id} onClick={() => setCategory(c.id)}>
              <InlineIcon icon={CATEGORY_ICON[c.id]} />{c.label}
            </CategoryChip>
          ))}
        </div>
      </div>

      {grouped.length === 0 ? (
        <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-dim)', fontSize: 13 }}>
          No apps match &ldquo;{query}&rdquo;.
        </div>
      ) : (
        grouped.map((g) => (
          <div key={g.id} style={{ marginBottom: 24 }}>
            <div style={{
              fontSize: 13, fontWeight: 700, color: 'var(--text)', marginBottom: 10,
              display: 'flex', alignItems: 'center', gap: 6,
            }}>
              <InlineIcon icon={CATEGORY_ICON[g.id]} />{g.label}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
              {g.apps.map((app) => <AppCard key={app.key} app={app} />)}
            </div>
          </div>
        ))
      )}
    </div>
  );
}

function CategoryChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 5,
        fontSize: 11, fontWeight: 700, padding: '7px 12px', borderRadius: 20, cursor: 'pointer',
        border: `1px solid ${active ? 'var(--primary)' : 'var(--border)'}`,
        background: active ? 'var(--primary)' : 'var(--s2)',
        color: active ? '#fff' : 'var(--text-dim)',
      }}
    >{children}</button>
  );
}

// ── Inline style tokens — mirrors the Integrations page ──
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
const searchInput: React.CSSProperties = {
  width: '100%', padding: '9px 12px', borderRadius: 8, border: '1px solid var(--border)',
  background: 'var(--s2)', color: 'var(--text)', fontSize: 13,
};
