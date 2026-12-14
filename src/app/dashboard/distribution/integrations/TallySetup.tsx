'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { toast } from 'sonner';
import api, { API_BASE_URL } from '../../../../lib/api';
import { Modal, input, primaryBtn, ghostBtn, miniBtn, codeStyle, th, td } from './ui';
import {
  AlertTriangle, ArrowDownToLine, Building2, Check, CheckCircle2, Copy, EyeOff, Inbox, KeyRound, ListChecks, Package, Plug, Plus, RefreshCw,
  FileText, Send, Settings2, ShoppingCart, Upload, XCircle, Download,
} from 'lucide-react';
import { IconTile, InlineIcon } from '../../../../components/ui/PageIcon';
import { useConfirm } from '../../../../components/ConfirmProvider';

const BASE = '/api/v1/distribution/integrations';

export interface TallyIntegrationLite { id: string; label: string; config: Record<string, unknown> }

interface HealthCheck { key: string; label: string; status: 'ok' | 'warn' | 'fail'; detail?: string; fix?: 'create_ledgers' }
interface Health {
  ready: boolean;
  checks: HealthCheck[];
  agent_version: string | null;
  latest_agent_version?: string;
  agent_update_available?: boolean;
  last_seen_at: string | null;
  profile: { companies: string[]; current_company: string | null; party_count: number | null } | null;
  master_counts: Record<string, Record<string, number>>;
  last_master_sync_at: string | null;
  master_sync_pending: boolean;
  pending_commands: number;
  last_command_result: { ok: boolean; error?: string | null; label?: string | null; type?: string | null } | null;
  // What the connector itself last reported it couldn't do (e.g. bad/expired code, Tally
  // unreachable), so the client's exact error shows here without touching their PC.
  agent_last_error: string | null;
  agent_last_error_at: string | null;
  /** What the last "pull the invoices raised in Tally" run brought back (item 8). */
  last_invoice_pull: InvoicePull | null;
  /** False when the connector on the Tally PC is older than the version that can do it. */
  invoice_pull_supported?: boolean;
}
interface InvoicePull {
  received: number; stored: number; matched: number; unmatched: number; created: number;
  unmatched_parties?: string[];
  from?: string | null; to?: string | null; company?: string | null; at?: string;
}
interface PulledInvoice {
  id: string; distributor_id: string | null; salesman_id: string | null;
  voucher_no: string | null; party_name: string; voucher_date: string | null;
  amount: number; is_cancelled: boolean;
}
// Which Tally ledger / voucher type each kind of entry posts to. Blank GST ledgers = not used (exempt goods).
const MAPPING_FIELDS: Array<{ key: string; label: string; placeholder: string; group: 'ledger' | 'voucher' }> = [
  { key: 'sales_ledger_name',        label: 'Sales',          placeholder: 'Sales Account', group: 'ledger' },
  { key: 'credit_note_ledger_name',  label: 'Sales returns',  placeholder: 'Sales Returns', group: 'ledger' },
  { key: 'cash_ledger_name',         label: 'Cash',           placeholder: 'Cash',          group: 'ledger' },
  { key: 'bank_ledger_name',         label: 'Bank',           placeholder: 'Bank',          group: 'ledger' },
  { key: 'round_off_ledger_name',    label: 'Round off',      placeholder: 'Round Off',     group: 'ledger' },
  { key: 'cgst_ledger_name',         label: 'CGST',           placeholder: 'blank = not used', group: 'ledger' },
  { key: 'sgst_ledger_name',         label: 'SGST',           placeholder: 'blank = not used', group: 'ledger' },
  { key: 'igst_ledger_name',         label: 'IGST',           placeholder: 'blank = not used', group: 'ledger' },
  { key: 'cess_ledger_name',         label: 'Cess',           placeholder: 'blank = not used', group: 'ledger' },
  { key: 'sales_voucher_type',       label: 'Invoice',        placeholder: 'Sales',         group: 'voucher' },
  { key: 'sales_order_voucher_type', label: 'Order',          placeholder: 'Sales Order',   group: 'voucher' },
  { key: 'receipt_voucher_type',     label: 'Payment',        placeholder: 'Receipt',       group: 'voucher' },
  { key: 'credit_note_voucher_type', label: 'Return',         placeholder: 'Credit Note',   group: 'voucher' },
];

interface PushCounts { queued: number; retried: number; already: number }
interface PushResult { dealers: PushCounts; products: PushCounts }
interface Master {
  id: string; kind: 'stock_item' | 'party'; tally_guid: string; name: string; data: Record<string, unknown>;
  status: 'new' | 'matched' | 'imported' | 'ignored'; match_method: string | null;
}

type AutoKey = 'sync_orders' | 'auto_create_ledgers' | 'auto_create_stock_items' | 'sync_crm_deals';
const AUTO_OPTIONS: Array<{ key: AutoKey; label: string; help: string }> = [
  { key: 'sync_orders', label: 'Send orders to Tally', help: 'Orders appear as Sales Orders with discounts, free goods and GST. Edits to an open order update it in Tally; a cancelled order is cancelled there. Its products must be in Tally (send them above, or Pull from Tally).' },
  { key: 'auto_create_ledgers', label: 'Keep dealers in sync', help: 'A new dealer becomes a Sundry Debtor ledger (GSTIN, PAN, address, credit limit and period, code as alias); an edited dealer is updated in Tally.' },
  { key: 'auto_create_stock_items', label: 'Keep products in sync', help: 'A new product becomes a stock item (code, stock group, unit, HSN, GST rate, selling rate); an edited product is updated in Tally.' },
  { key: 'sync_crm_deals', label: 'Send won CRM deals to Tally', help: 'A won CRM deal posts as a Sales Voucher against the account’s ledger (CGST+SGST or IGST from its GSTIN); a deal that is reopened or lost is cancelled in Tally. Ledger-only — no stock items.' },
];

const ICON = {
  ok: { icon: CheckCircle2, color: 'var(--ok)' },
  warn: { icon: AlertTriangle, color: 'var(--warn)' },
  fail: { icon: XCircle, color: 'var(--red)' },
} as const;
export const DOWNLOAD_URL = `${API_BASE_URL}/api/v1/integrations/tally/agent/download`;

/** "Download connector" as a button-styled link (a real link, so it also works from the Tally PC's browser). */
export function DownloadConnectorButton({ label = 'Download connector', primary }: { label?: string; primary?: boolean }) {
  return (
    <a href={DOWNLOAD_URL} style={{ ...(primary ? primaryBtn : ghostBtn), ...iconBtn, textDecoration: 'none' }}>
      <InlineIcon icon={Download} size={14} />{label}
    </a>
  );
}

// ── Pairing ─────────────────────────────────────────────────────────────────
export function PairingPanel({ integrationId, autoGenerate }: { integrationId: string; autoGenerate?: boolean }) {
  const [code, setCode] = useState<{ code: string; expires_at: string; server_url: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Each new code replaces the previous one on the server. Opening this panel used to make a fresh
  // code every time, so a code someone was still typing on the Tally PC silently stopped working.
  // The last code is kept for this browser tab until it expires and reused when the panel reopens;
  // "New code" is the only thing that replaces it.
  const storeKey = `kinematic.tallyPairing.${integrationId}`;
  const generate = useCallback(async () => {
    setBusy(true);
    try {
      const r = await api.post<{ data: { code: string; expires_at: string; server_url: string } }>(`${BASE}/${integrationId}/pairing-code`, {});
      setCode(r.data);
      try { sessionStorage.setItem(storeKey, JSON.stringify(r.data)); } catch { /* storage unavailable */ }
    } catch (e: any) { toast.error(e.message || 'Could not create a pairing code'); }
    finally { setBusy(false); }
  }, [integrationId, storeKey]);

  useEffect(() => {
    if (!autoGenerate) return;
    try {
      const kept = JSON.parse(sessionStorage.getItem(storeKey) || 'null') as { code: string; expires_at: string; server_url: string } | null;
      if (kept && new Date(kept.expires_at).getTime() > Date.now() + 60_000) { setCode(kept); return; }
    } catch { /* storage unavailable or corrupt: make a new code */ }
    generate();
  }, [autoGenerate, generate, storeKey]);

  const cmd = code ? `kinematic-tally-agent.exe pair ${code.code}` : '';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <ol style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8, fontSize: 12, color: 'var(--text)' }}>
        <li>On the PC where Tally runs, <a href={DOWNLOAD_URL} style={{ color: 'var(--primary)', fontWeight: 700 }}>download the Kinematic connector</a>.</li>
        <li>Open Command Prompt <strong>as Administrator</strong> in the download folder and run the command below.</li>
        <li>In Tally: <strong>F1 → Settings → Connectivity → Client/Server</strong>, set <em>TallyPrime acts as</em> = Both, port 9000. Keep the company open.</li>
      </ol>
      <div style={{ fontSize: 11, color: 'var(--text-dim)', lineHeight: 1.6, background: 'var(--s3)', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 10px' }}>
        <strong style={{ color: 'var(--text)' }}>Windows blocked it?</strong> If you see “Windows protected your PC”, click <strong>More info → Run anyway</strong> (the connector is safe, just not yet code-signed). If the file disappears after download, your antivirus quarantined it — restore/allow <code>kinematic-tally-agent.exe</code>. Double-clicking the file also works — it asks for the code, no Command Prompt needed.
      </div>
      {code ? (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ fontFamily: 'monospace', fontSize: 28, fontWeight: 800, letterSpacing: 4, color: 'var(--text)', background: 'var(--s3)', border: '1px solid var(--border)', borderRadius: 10, padding: '8px 16px' }}>{code.code}</div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
              Single use · expires {new Date(code.expires_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <input readOnly value={cmd} style={{ ...input, fontFamily: 'monospace', fontSize: 12 }} />
            <button style={{ ...ghostBtn, ...iconBtn }} onClick={() => navigator.clipboard.writeText(cmd).then(() => toast.success('Command copied'), () => toast.error('Copy failed'))}><InlineIcon icon={Copy} size={14} />Copy</button>
          </div>
        </>
      ) : (
        <div><button onClick={generate} disabled={busy} style={{ ...primaryBtn, ...iconBtn }}><InlineIcon icon={KeyRound} size={14} />{busy ? 'Generating…' : 'Generate pairing code'}</button></div>
      )}
      {code && <div><button onClick={generate} disabled={busy} style={{ ...miniBtn, ...iconBtn, gap: 4 }}><InlineIcon icon={RefreshCw} size={12} />New code</button></div>}
    </div>
  );
}

// ── Setup & sync ────────────────────────────────────────────────────────────
// ── Setup guide ──────────────────────────────────────────────────────────────
const GUIDE: Array<{ title: string; steps: React.ReactNode[] }> = [
  { title: '1. Prepare Tally (on the PC where Tally runs)', steps: [
    <>Open TallyPrime and load the company (for example &quot;SOLAR SEEDS - (2024 To 2027)&quot;). Keep it open while syncing.</>,
    <>Press <strong>F1 → Settings → Connectivity → Client/Server configuration</strong>: set <em>TallyPrime acts as</em> = <strong>Both</strong>, port <strong>9000</strong>, then save.</>,
  ] },
  { title: '2. Install the connector (on the same PC)', steps: [
    <>Sign in to this dashboard on that PC, open <strong>Set up &amp; sync</strong> and click <strong>Download connector</strong>.</>,
    <>Click <strong>Connect / re-connect a Tally PC → Generate pairing code</strong> (6 characters, valid 24 hours, single use).</>,
    <>Double-click the downloaded file. If Windows shows &quot;Windows protected your PC&quot;, choose <strong>More info → Run anyway</strong>, and allow the permission prompt.</>,
    <>Type the pairing code when asked. It pairs, starts itself with Windows from now on, and reports here. Press Enter to close the window.</>,
  ] },
  { title: '3. Check readiness (here, within a minute)', steps: [
    <>The <strong>Readiness</strong> list above turns green: connector running, Tally reachable, company selected, ledgers present.</>,
    <>A short company name is matched to Tally&apos;s full name automatically. Missing ledgers are listed with a fix button.</>,
  ] },
  { title: '4. Configure', steps: [
    <><strong>Tally ledgers &amp; voucher types</strong>: enter your company&apos;s exact names (sales, returns, cash, bank, round off; leave GST blank for exempt goods; voucher types such as Sales-Seeds).</>,
    <><strong>Pull from Tally</strong>: brings in your Tally dealers and stock items and links them to Kinematic by GSTIN or exact name. Use <strong>Review &amp; import</strong> to link the rest.</>,
    <><strong>Send all dealers &amp; products</strong>: only for records Tally does not have yet. Nothing already linked is sent twice.</>,
    <><strong>Automatic sending</strong>: switch on orders (choose <em>approved</em> or <em>placed</em>), and dealer / product sync if Kinematic is your master list.</>,
  ] },
  { title: '5. Every day', steps: [
    <>Keep the Tally PC on with Tally open; the connector works in the background every 30 seconds.</>,
    <>Open <strong>Sync log</strong> to see each document&apos;s Tally voucher and status; fix the cause of a failure, then <strong>Retry failed</strong>.</>,
    <>When this page says an update is available, download the connector again and repeat step 2 with a new pairing code; your settings are kept.</>,
  ] },
];
const TROUBLE: Array<[string, string]> = [
  ['Cannot connect to Tally', 'Tally is closed or its port is off: repeat step 1.'],
  ['Pairing code invalid or expired', 'Generate a new code and enter it again.'],
  ["Ledger '…' does not exist", 'Fix the name under Tally ledgers & voucher types, or create the ledger in Tally.'],
  ['Connector last seen long ago', 'The PC is off or asleep. Turn it on; the connector starts with Windows.'],
];

function SetupGuide() {
  const [open, setOpen] = useState(false);
  return (
    <section style={{ background: 'var(--s3)', border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
      <button onClick={() => setOpen(o => !o)} aria-expanded={open}
        style={{ ...miniBtn, ...iconBtn, gap: 4, background: 'transparent', border: 'none', padding: 0, fontSize: 12 }}>
        <InlineIcon icon={ListChecks} size={14} />{open ? 'Hide the setup steps' : 'How to install and configure the Tally connector'}
      </button>
      {open && (
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {GUIDE.map(g => (
            <div key={g.title}>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text)', marginBottom: 4 }}>{g.title}</div>
              <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--text)', lineHeight: 1.5 }}>
                {g.steps.map((st, i) => <li key={i}>{st}</li>)}
              </ul>
            </div>
          ))}
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text)', marginBottom: 4 }}>If something goes wrong</div>
            <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
              <tbody>
                {TROUBLE.map(([p, f]) => (
                  <tr key={p} style={{ borderTop: '1px solid var(--border)' }}>
                    <td style={{ ...td, fontWeight: 600, width: '40%' }}>{p}</td><td style={td}>{f}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div><DownloadConnectorButton /></div>
        </div>
      )}
    </section>
  );
}

export function SetupModal({ integration, onClose, onChanged }: { integration: TallyIntegrationLite; onClose: () => void; onChanged: () => void }) {
  const [health, setHealth] = useState<Health | null>(null);
  const [showPair, setShowPair] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [company, setCompany] = useState('');
  const [flags, setFlags] = useState<Record<AutoKey, boolean>>({
    sync_orders: integration.config?.sync_orders === true,
    auto_create_ledgers: integration.config?.auto_create_ledgers === true,
    auto_create_stock_items: integration.config?.auto_create_stock_items === true,
    sync_crm_deals: integration.config?.sync_crm_deals === true,
  });
  const [orderTrigger, setOrderTrigger] = useState<'approved' | 'placed'>(integration.config?.order_sync_trigger === 'placed' ? 'placed' : 'approved');
  const [pushed, setPushed] = useState<PushResult | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>(() =>
    Object.fromEntries(MAPPING_FIELDS.map(f => [f.key, typeof integration.config?.[f.key] === 'string' ? String(integration.config[f.key]) : ''])));
  const [showMapping, setShowMapping] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const refresh = useCallback(async () => {
    try {
      // noCache: the client caches GETs for 60s, which would answer this 5s poll from
      // cache and show a finished pull up to a minute after it landed.
      const r = await api.get<{ data: Health }>(`${BASE}/${integration.id}/health`, { noCache: true } as RequestInit);
      setHealth(r.data);
    } catch { /* keep the last good state; the next tick retries */ }
  }, [integration.id]);

  useEffect(() => {
    refresh();
    timer.current = setInterval(refresh, 5000);
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [refresh]);

  const act = async (key: string, fn: () => Promise<unknown>, okMsg: string) => {
    setBusy(key);
    try { await fn(); toast.success(okMsg); await refresh(); }
    catch (e: any) { toast.error(e.message || 'Failed'); }
    finally { setBusy(null); }
  };

  const saveCompany = () => act('company', async () => {
    await api.patch(`${BASE}/${integration.id}`, { config: { ...integration.config, company_name: company } });
    integration.config = { ...integration.config, company_name: company };
    onChanged();
  }, 'Company saved');

  const toggleFlag = (key: AutoKey, value: boolean) => act(`flag-${key}`, async () => {
    // PATCH replaces the whole config object, so send it merged with the existing settings.
    const next = { ...integration.config, [key]: value };
    await api.patch(`${BASE}/${integration.id}`, { config: next });
    integration.config = next;
    setFlags(f => ({ ...f, [key]: value }));
    onChanged();
  }, value ? 'Switched on' : 'Switched off');

  const saveOrderTrigger = (value: 'approved' | 'placed') => act('trigger', async () => {
    const next = { ...integration.config, order_sync_trigger: value };
    await api.patch(`${BASE}/${integration.id}`, { config: next });
    integration.config = next;
    setOrderTrigger(value);
    onChanged();
  }, value === 'placed' ? 'Orders now go to Tally as soon as they are placed' : 'Orders now go to Tally once approved');

  const saveMapping = () => act('mapping', async () => {
    // Blank ledger / voucher type fields fall back to Tally's standard names, except GST and cess
    // ledgers, where blank means "not used" (a company that only sells exempt goods has none).
    const next: Record<string, unknown> = { ...integration.config };
    for (const f of MAPPING_FIELDS) {
      const v = (mapping[f.key] ?? '').trim();
      const optionalTax = /^(cgst|sgst|igst|cess)_ledger_name$/.test(f.key);
      if (v) next[f.key] = v;
      else if (optionalTax) next[f.key] = '';
      else delete next[f.key];
    }
    await api.patch(`${BASE}/${integration.id}`, { config: next });
    integration.config = next;
    onChanged();
  }, 'Saved. The checklist re-checks these names in Tally.');

  const pushAll = () => act('push-all', async () => {
    const r = await api.post<{ data: PushResult }>(`${BASE}/${integration.id}/push-masters`, { dealers: true, products: true });
    setPushed(r.data);
  }, 'Queued. The connector sends about 50 records a minute.');

  const agentFailing = health ? health.checks.find(c => c.key === 'agent')?.status === 'fail' : false;
  const companyCheck = health?.checks.find(c => c.key === 'company');
  const counts = health?.master_counts ?? {};
  const n = (k: string, s: string) => counts[k]?.[s] ?? 0;
  const total = (k: string) => Object.values(counts[k] ?? {}).reduce((a, b) => a + b, 0);
  const syncing = !!health?.master_sync_pending;

  return (
    <Modal onClose={onClose} title={`Set up & sync — ${integration.label}`} icon={Settings2}
      subtitle={<>This page updates by itself. Fix anything marked <InlineIcon icon={XCircle} size={12} style={{ color: 'var(--red)', verticalAlign: '-2px' }} />, then pull your products and dealers from Tally.</>}>
      {!health ? (
        <div style={{ padding: 30, textAlign: 'center', color: 'var(--text-dim)' }}>Checking…</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <SetupGuide />
          <section>
            <div style={sectionTitle}><InlineIcon icon={ListChecks} size={13} />Readiness {health.ready ? '— all set' : ''}{health.ready && <InlineIcon icon={CheckCircle2} size={13} style={{ color: 'var(--ok)' }} />}</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {health.checks.map(c => (
                <div key={c.key} style={{ display: 'flex', gap: 8, fontSize: 12, color: 'var(--text)' }}>
                  <InlineIcon icon={ICON[c.status].icon} size={15} style={{ color: ICON[c.status].color, marginTop: 1 }} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600 }}>{c.label}</div>
                    {c.detail && <div style={{ color: 'var(--text-dim)', marginTop: 2 }}>{c.detail}</div>}
                    {c.fix === 'create_ledgers' && (
                      <button style={{ ...miniBtn, ...iconBtn, gap: 4, marginTop: 6 }} disabled={busy === 'ledgers'}
                        onClick={() => act('ledgers', () => api.post(`${BASE}/${integration.id}/create-ledgers`, {}), 'Ledgers queued — they appear in Tally within ~30 seconds')}>
                        <InlineIcon icon={Plus} size={12} />{busy === 'ledgers' ? 'Queuing…' : 'Create missing ledgers in Tally'}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            {health.last_command_result && health.last_command_result.ok === false && (
              <div style={errBox}>Last Tally action failed: {health.last_command_result.error}</div>
            )}
            {agentFailing && health.agent_last_error && (
              <div style={errBox}>
                Connector reported: {health.agent_last_error}
                {health.agent_last_error_at && ` (${new Date(health.agent_last_error_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })})`}
              </div>
            )}
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 10 }}>
              <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                {health.agent_version ? <>Connector on the Tally PC: <strong style={{ color: 'var(--text)' }}>v{health.agent_version}</strong></> : 'No connector has reported yet'}
                {health.latest_agent_version && <> · latest v{health.latest_agent_version}</>}
              </span>
              <DownloadConnectorButton label={health.agent_update_available ? `Download v${health.latest_agent_version} (update)` : 'Download connector'} primary={!!health.agent_update_available} />
            </div>
            {health.agent_update_available && (
              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 6 }}>
                Update needed for newer features such as Pull order status. On the Tally PC: download, double-click, and enter the pairing code from Connect / re-connect a Tally PC below. Settings are kept.
              </div>
            )}
          </section>

          {companyCheck && companyCheck.status === 'fail' && (health.profile?.companies?.length ?? 0) > 0 && (
            <section>
              <div style={sectionTitle}><InlineIcon icon={Building2} size={13} />Which Tally company?</div>
              <div style={{ display: 'flex', gap: 6 }}>
                <select value={company} onChange={e => setCompany(e.target.value)} style={input}>
                  <option value="">Choose the company open in Tally…</option>
                  {health.profile!.companies.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
                <button style={{ ...primaryBtn, ...iconBtn }} disabled={!company || busy === 'company'} onClick={saveCompany}><InlineIcon icon={Check} size={14} />Save</button>
              </div>
            </section>
          )}

          <section>
            <div style={sectionTitle}><InlineIcon icon={Package} size={13} />Products & dealers from Tally</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              {([['stock_item', 'Products'], ['party', 'Dealers / parties']] as const).map(([k, label]) => (
                <div key={k} style={{ background: 'var(--s3)', border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
                  <div style={{ fontSize: 11, color: 'var(--text-dim)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}><InlineIcon icon={k === 'party' ? Building2 : Package} size={13} />{label}</div>
                  <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--text)' }}>{total(k)}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                    {n(k, 'matched')} matched · {n(k, 'imported')} imported · <strong style={{ color: n(k, 'new') ? 'rgb(251, 146, 60)' : 'inherit' }}>{n(k, 'new')} to review</strong>
                  </div>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <button style={{ ...primaryBtn, ...iconBtn }} disabled={!health.ready || syncing || busy === 'pull'}
                onClick={() => act('pull', () => api.post(`${BASE}/${integration.id}/pull-masters`, {}), 'Pull requested — usually done within a minute')}>
                <InlineIcon icon={RefreshCw} size={14} />{syncing ? 'Pulling from Tally…' : 'Pull from Tally'}
              </button>
              <button style={{ ...ghostBtn, ...iconBtn }} disabled={total('stock_item') + total('party') === 0} onClick={() => setReviewing(true)}><InlineIcon icon={ListChecks} size={14} />Review & import</button>
              <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                {health.last_master_sync_at ? `Last pulled ${new Date(health.last_master_sync_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}` : 'Not pulled yet'}
                {!health.ready && ' · fix the checklist first'}
              </span>
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 8 }}>
              Dealers already in Kinematic are matched by GSTIN (or an exact name) automatically; nothing is created until you click Import.
            </div>
          </section>

          <section>
            <div style={sectionTitle}><InlineIcon icon={Settings2} size={13} />Tally ledgers &amp; voucher types</div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 8 }}>
              Use the exact names from your Tally company (spaces and case matter). Leave a GST ledger blank if you only sell exempt goods.
            </div>
            <button style={{ ...miniBtn, ...iconBtn, gap: 4 }} onClick={() => setShowMapping(v => !v)}>
              <InlineIcon icon={Settings2} size={12} />{showMapping ? 'Hide' : 'Edit ledger and voucher type names'}
            </button>
            {showMapping && (
              <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 12 }}>
                {(['ledger', 'voucher'] as const).map(group => (
                  <div key={group}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-dim)', marginBottom: 6 }}>{group === 'ledger' ? 'Ledgers' : 'Voucher types'}</div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 8 }}>
                      {MAPPING_FIELDS.filter(f => f.group === group).map(f => (
                        <label key={f.key} htmlFor={`tally-map-${f.key}`} style={{ fontSize: 11, color: 'var(--text-dim)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                          {f.label}
                          <input id={`tally-map-${f.key}`} value={mapping[f.key] ?? ''} placeholder={f.placeholder}
                            onChange={e => setMapping(m => ({ ...m, [f.key]: e.target.value }))} style={{ ...input, padding: '6px 10px', fontSize: 12 }} />
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
                <div><button style={{ ...primaryBtn, ...iconBtn }} disabled={busy === 'mapping'} onClick={saveMapping}><InlineIcon icon={Check} size={14} />{busy === 'mapping' ? 'Saving…' : 'Save names'}</button></div>
              </div>
            )}
          </section>

          <section>
            <div style={sectionTitle}><InlineIcon icon={Upload} size={13} />Send Kinematic dealers &amp; products to Tally</div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 8 }}>
              Creates every active dealer as a Sundry Debtor ledger and every product as a stock item, so orders and invoices find them.
              Anything already in Tally (sent before, or linked by Pull from Tally) is skipped, and nothing is duplicated.
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <button style={{ ...primaryBtn, ...iconBtn }} disabled={!health.ready || !health.last_master_sync_at || busy === 'push-all'} onClick={pushAll}>
                <InlineIcon icon={Upload} size={14} />{busy === 'push-all' ? 'Queuing…' : 'Send all dealers & products'}
              </button>
              {!health.ready
                ? <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>Fix the checklist first</span>
                : !health.last_master_sync_at && <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>Pull from Tally first, so dealers and products Tally already has are matched instead of duplicated</span>}
            </div>
            {pushed && (
              <div style={{ fontSize: 12, color: 'var(--text)', marginTop: 8 }}>
                Dealers: <strong>{pushed.dealers.queued}</strong> queued{pushed.dealers.retried ? `, ${pushed.dealers.retried} retried` : ''}, {pushed.dealers.already} already in Tally ·
                Products: <strong>{pushed.products.queued}</strong> queued{pushed.products.retried ? `, ${pushed.products.retried} retried` : ''}, {pushed.products.already} already in Tally.
                Follow progress in the Sync log.
              </div>
            )}
          </section>

          <section>
            <div style={sectionTitle}><InlineIcon icon={ShoppingCart} size={13} />Order status from Tally</div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 8 }}>
              Fetch the Tally state of the orders &amp; invoices you&apos;ve sent (present or cancelled in Tally) and show it on each order — the fetch-back half of two-way order sync.
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <button style={{ ...primaryBtn, ...iconBtn }} disabled={!health.last_seen_at || busy === 'vouchers'}
                onClick={() => act('vouchers', () => api.post(`${BASE}/${integration.id}/pull-vouchers`, {}), 'Status pull requested — orders update within a minute')}>
                <InlineIcon icon={RefreshCw} size={14} />{busy === 'vouchers' ? 'Pulling status…' : 'Pull order status from Tally'}
              </button>
              {!health.last_seen_at && <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>Connect a Tally PC first</span>}
            </div>
          </section>

          <section>
            <div style={sectionTitle}><InlineIcon icon={FileText} size={13} />Invoices raised in Tally</div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 8 }}>
              Bring back the sales bills raised in Tally itself — the ones Kinematic never sent. Each dealer&apos;s
              rep is told about their bill, and it shows on that dealer&apos;s account statement and outstanding.
            </div>
            <InvoicePullPanel integrationId={integration.id} health={health} onPulled={refresh} />
          </section>

          <section>
            <div style={sectionTitle}><InlineIcon icon={Send} size={13} />Automatic sending (all off by default)</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {AUTO_OPTIONS.map(o => (
                <label key={o.key} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 12, color: 'var(--text)', cursor: health.ready ? 'pointer' : 'not-allowed', opacity: health.ready ? 1 : 0.6 }}>
                  <input type="checkbox" checked={flags[o.key]} disabled={!health.ready || busy === `flag-${o.key}`}
                    onChange={e => toggleFlag(o.key, e.target.checked)} style={{ marginTop: 2 }} />
                  <span><strong>{o.label}</strong><br /><span style={{ color: 'var(--text-dim)' }}>{o.help}</span></span>
                </label>
              ))}
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 8 }}>
              {health.ready ? 'Records created after you switch one on are sent automatically; use Send all dealers & products for the ones that already exist. Invoices, payments and returns always send, and their cancellations cancel the Tally voucher.' : 'Available once the checklist above is green.'}
            </div>
            {flags.sync_orders && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10, flexWrap: 'wrap' }}>
                <label htmlFor="tally-order-trigger" style={{ fontSize: 12, color: 'var(--text)', fontWeight: 600 }}>Send an order when it is</label>
                <select id="tally-order-trigger" value={orderTrigger} disabled={busy === 'trigger'}
                  onChange={e => saveOrderTrigger(e.target.value as 'approved' | 'placed')} style={{ ...input, width: 'auto' }}>
                  <option value="approved">approved</option>
                  <option value="placed">placed (no approval step)</option>
                </select>
              </div>
            )}
          </section>

          <section>
            <button style={{ ...miniBtn, ...iconBtn, gap: 4 }} onClick={() => setShowPair(s => !s)}>{!(showPair || agentFailing) && <InlineIcon icon={Plug} size={12} />}{showPair || agentFailing ? 'Hide' : 'Connect / re-connect a Tally PC'}</button>
            {(showPair || agentFailing) && <div style={{ marginTop: 12 }}><PairingPanel integrationId={integration.id} autoGenerate={agentFailing && !health.last_seen_at} /></div>}
          </section>
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}><button onClick={onClose} style={ghostBtn}>Close</button></div>
      {reviewing && <MastersModal integrationId={integration.id} onClose={() => { setReviewing(false); refresh(); }} />}
    </Modal>
  );
}

// ── Review & import ─────────────────────────────────────────────────────────
function MastersModal({ integrationId, onClose }: { integrationId: string; onClose: () => void }) {
  const confirm = useConfirm();
  const [kind, setKind] = useState<'stock_item' | 'party'>('stock_item');
  const [status, setStatus] = useState<'new' | 'matched' | 'imported' | 'ignored'>('new');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<Master[]>([]);
  const [total, setTotal] = useState(0);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ kind, status, limit: '200' });
      if (q.trim()) qs.set('q', q.trim());
      const r = await api.get<{ data: { items: Master[]; total: number } }>(`${BASE}/${integrationId}/masters?${qs}`);
      setItems(r.data.items); setTotal(r.data.total); setSel(new Set());
    } catch (e: any) { toast.error(e.message || 'Failed to load'); }
    finally { setLoading(false); }
  }, [integrationId, kind, status, q]);
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);

  const run = async (action: 'import' | 'ignore', body: Record<string, unknown>) => {
    setWorking(true);
    try {
      const r = await api.post<{ data: { created?: number; updated?: number; failed?: Array<{ name: string; error: string }> } }>(
        `${BASE}/${integrationId}/masters/act`, { kind, action, ...body });
      const d = r.data;
      if (d.failed?.length) toast.error(`${d.failed.length} failed: ${d.failed[0].name} — ${d.failed[0].error}`);
      toast.success(action === 'import' ? `${d.created ?? 0} created` : `${d.updated ?? 0} ignored`);
      await load();
    } catch (e: any) { toast.error(e.message || 'Failed'); }
    finally { setWorking(false); }
  };

  const toggle = (id: string) => setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const canAct = status === 'new' || status === 'ignored';

  // Carry the balances the connector pulled onto the dealers that are already linked.
  // Separate from import because these dealers exist already — importing skips them.
  const applyBalances = async () => {
    const ok = await confirm({
      title: 'Carry Tally balances over to dealers?',
      message: 'Sets each linked dealer\u2019s opening balance to what Tally shows, dated today. A figure an admin typed by hand is left alone. Needs connector 0.5.3 or newer on the Tally PC.',
      confirmLabel: 'Carry over',
      confirmingLabel: 'Carrying over\u2026',
      tone: 'default',
      irreversible: false,
    });
    if (!ok) return;
    setWorking(true);
    try {
      const r = await api.post<{ data: { applied: number; skipped_no_balance: number; failed: number } }>(
        `${BASE}/${integrationId}/apply-balances`, {});
      const d = r.data;
      if (d.applied) toast.success(`${d.applied} dealer balances carried over from Tally`);
      else toast.error('No balances to carry over yet \u2014 update the connector to 0.5.3 and pull dealers again');
      if (d.failed) toast.error(`${d.failed} could not be updated`);
      await load();
    } catch (e: any) { toast.error(e.message || 'Failed'); }
    finally { setWorking(false); }
  };

  return (
    <Modal onClose={onClose} title="Review Tally data" subtitle="Import creates the product / dealer in Kinematic and links it to its Tally record, so vouchers use the exact Tally name." icon={ListChecks}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        {([['stock_item', 'Products'], ['party', 'Dealers']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setKind(k)} style={{ ...(k === kind ? primaryBtn : ghostBtn), ...iconBtn }}><InlineIcon icon={k === 'party' ? Building2 : Package} size={14} />{l}</button>
        ))}
        <select value={status} onChange={e => setStatus(e.target.value as typeof status)} style={{ ...input, width: 'auto' }}>
          <option value="new">To review</option><option value="matched">Matched</option>
          <option value="imported">Imported</option><option value="ignored">Ignored</option>
        </select>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search name…" style={{ ...input, flex: 1, minWidth: 140 }} />
      </div>
      {loading ? <div style={{ padding: 30, textAlign: 'center', color: 'var(--text-dim)' }}>Loading…</div>
        : items.length === 0 ? <div style={{ padding: 30, textAlign: 'center', color: 'var(--text-dim)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}><IconTile icon={Inbox} size={40} iconSize={20} />Nothing here.</div>
        : (
          <div style={{ maxHeight: '50vh', overflow: 'auto' }}>
            <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
              <thead><tr style={{ background: 'var(--s3)' }}>
                <th style={th}>{canAct && <input type="checkbox" checked={sel.size === items.length} onChange={e => setSel(e.target.checked ? new Set(items.map(i => i.id)) : new Set())} />}</th>
                <th style={th}>Name</th>
                <th style={th}>{kind === 'party' ? 'GSTIN' : 'HSN / GST'}</th>
                <th style={th}>{kind === 'party' ? 'Balance in Tally' : 'Unit'}</th>
                <th style={th}>{status === 'matched' ? 'Matched by' : ''}</th>
              </tr></thead>
              <tbody>
                {items.map(i => (
                  <tr key={i.id} style={{ borderTop: '1px solid var(--border)' }}>
                    <td style={td}>{canAct && <input type="checkbox" checked={sel.has(i.id)} onChange={() => toggle(i.id)} />}</td>
                    <td style={td}>{i.name}</td>
                    <td style={td}>{kind === 'party' ? String(i.data.gstin || '—') : `${i.data.hsn_code || '—'} / ${i.data.gst_rate ?? 0}%`}</td>
                    <td style={td}>{kind === 'party' ? tallyBalance(i.data) : String(i.data.unit || '—')}</td>
                    <td style={td}><code style={codeStyle}>{i.match_method ?? ''}</code></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {total > items.length && <div style={{ fontSize: 11, color: 'var(--text-dim)', padding: 8 }}>Showing {items.length} of {total}. Use search to narrow.</div>}
          </div>
        )}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14, flexWrap: 'wrap' }}>
        {canAct && <>
          <button style={{ ...ghostBtn, ...iconBtn }} disabled={working || sel.size === 0} onClick={() => run('ignore', { ids: [...sel] })}><InlineIcon icon={EyeOff} size={14} />Ignore selected</button>
          <button style={{ ...primaryBtn, ...iconBtn }} disabled={working || sel.size === 0} onClick={() => run('import', { ids: [...sel] })}><InlineIcon icon={Upload} size={14} />Import selected ({sel.size})</button>
          {status === 'new' && <button style={{ ...primaryBtn, ...iconBtn }} disabled={working || total === 0}
            onClick={async () => {
              const ok = await confirm({
                title: `Create all ${total} unmatched ${kind === 'party' ? 'dealers' : 'products'}?`,
                message: `This creates all ${total} of them in Kinematic`,
                confirmLabel: 'Import all',
                confirmingLabel: 'Importing…',
                tone: 'default',
                irreversible: false,
              });
              if (ok) run('import', { all_new: true });
            }}><InlineIcon icon={Upload} size={14} />Import all new ({total})</button>}
        </>}
        {kind === 'party' && <button style={{ ...ghostBtn, ...iconBtn }} disabled={working} onClick={applyBalances}><InlineIcon icon={ArrowDownToLine} size={14} />Carry balances over</button>}
        <button style={ghostBtn} onClick={onClose}>Done</button>
      </div>
    </Modal>
  );
}

/** What Tally says the dealer owes: its closing balance, else its opening one. Cr reads negative. */
function tallyBalance(data: Record<string, unknown>): string {
  for (const k of ['closing_balance', 'opening_balance'] as const) {
    const v = data[k];
    if (typeof v === 'number' && Number.isFinite(v)) {
      return `${v < 0 ? '-' : ''}\u20b9${Math.abs(v).toLocaleString('en-IN')}${v < 0 ? ' Cr' : ''}`;
    }
  }
  return '—';
}

/**
 * "Pull the invoices raised in Tally" (client feedback item 8).
 *
 * The window travels with the command, so an admin can re-pull a month without the Tally PC
 * being touched. The summary that comes back is kept on the connection, which is what is
 * shown here — a re-pull of the same window replaces it rather than adding to it.
 */
function InvoicePullPanel({ integrationId, health, onPulled }: { integrationId: string; health: Health; onPulled: () => void }) {
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const [to, setTo] = useState(() => day(new Date()));
  const [from, setFrom] = useState(() => day(new Date(Date.now() - 30 * 86_400_000)));
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<PulledInvoice[] | null>(null);
  const [onlyUnmatched, setOnlyUnmatched] = useState(false);
  const pull = health.last_invoice_pull;
  const supported = health.invoice_pull_supported !== false;

  const load = useCallback(async (unmatched: boolean) => {
    try {
      const q = unmatched ? '?unmatched=1&limit=100' : '?limit=100';
      const r = await api.get<{ data: PulledInvoice[] }>(`${BASE}/${integrationId}/invoices${q}`, { noCache: true } as RequestInit);
      setRows(r.data ?? []);
    } catch (e: any) { toast.error(e.message || 'Could not load the pulled invoices'); }
  }, [integrationId]);

  const run = async () => {
    if (from > to) { toast.error('The start date is after the end date'); return; }
    setBusy(true);
    try {
      await api.post(`${BASE}/${integrationId}/pull-invoices`, { from, to });
      toast.success('Invoice pull requested — bills arrive within a minute');
      onPulled();
    } catch (e: any) { toast.error(e.message || 'Failed'); }
    finally { setBusy(false); }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <label style={{ fontSize: 11, color: 'var(--text-dim)' }}>From
          <input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} aria-label="Pull invoices from date" style={{ ...input, marginLeft: 6, width: 150 }} />
        </label>
        <label style={{ fontSize: 11, color: 'var(--text-dim)' }}>To
          <input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} aria-label="Pull invoices to date" style={{ ...input, marginLeft: 6, width: 150 }} />
        </label>
        <button style={{ ...primaryBtn, ...iconBtn }} disabled={!health.last_seen_at || !supported || busy} onClick={run}>
          <InlineIcon icon={ArrowDownToLine} size={14} />{busy ? 'Requesting…' : 'Pull invoices from Tally'}
        </button>
      </div>
      {!health.last_seen_at && <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>Connect a Tally PC first</span>}
      {health.last_seen_at && !supported && (
        <div style={errBox}>
          The connector on the Tally PC is v{health.agent_version ?? 'unknown'}. Pulling invoices needs v
          {health.latest_agent_version ?? '0.5.4'} or later — download it below and run it on that PC.
        </div>
      )}

      {pull && (
        <div style={{ fontSize: 12, color: 'var(--text)' }}>
          <strong>{pull.stored}</strong> bill{pull.stored === 1 ? '' : 's'} pulled
          {pull.from && pull.to ? ` for ${pull.from} to ${pull.to}` : ''} · <strong>{pull.matched}</strong> matched to a dealer
          {pull.unmatched > 0 && <> · <strong>{pull.unmatched}</strong> matched none</>}
          {pull.at && <span style={{ color: 'var(--text-dim)' }}> · {new Date(pull.at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}</span>}
          {(pull.unmatched_parties?.length ?? 0) > 0 && (
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>
              No dealer for: {pull.unmatched_parties!.slice(0, 8).join(', ')}
              {pull.unmatched_parties!.length > 8 && ` and ${pull.unmatched_parties!.length - 8} more`}.
              Link the party in Review &amp; import and the next pull reaches its rep.
            </div>
          )}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button style={{ ...miniBtn, ...iconBtn, gap: 4 }} onClick={() => { setOnlyUnmatched(false); load(false); }}>
          <InlineIcon icon={Inbox} size={12} />Show pulled invoices
        </button>
        <button style={{ ...miniBtn, ...iconBtn, gap: 4 }} onClick={() => { setOnlyUnmatched(true); load(true); }}>
          <InlineIcon icon={AlertTriangle} size={12} />Only the unmatched
        </button>
      </div>

      {rows && (rows.length === 0
        ? <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>{onlyUnmatched ? 'Every pulled bill is matched to a dealer.' : 'No invoices pulled yet.'}</div>
        : (
          <div style={{ maxHeight: 240, overflow: 'auto', border: '1px solid var(--border)', borderRadius: 6 }}>
            <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
              <thead><tr><th style={th}>Date</th><th style={th}>Invoice</th><th style={th}>Party</th><th style={{ ...th, textAlign: 'right' }}>Amount</th><th style={th}>Dealer</th></tr></thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.id} style={{ borderTop: '1px solid var(--border)', opacity: r.is_cancelled ? 0.55 : 1 }}>
                    <td style={td}>{r.voucher_date ? new Date(`${r.voucher_date}T00:00:00`).toLocaleDateString('en-IN') : '—'}</td>
                    <td style={td}>{r.voucher_no ?? '—'}{r.is_cancelled && <span style={{ color: 'var(--text-dim)' }}> · cancelled</span>}</td>
                    <td style={td}>{r.party_name}</td>
                    <td style={{ ...td, textAlign: 'right' }}>{Number(r.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td style={td}>{r.distributor_id ? (r.salesman_id ? 'Matched · rep notified' : 'Matched · no rep set') : 'No dealer'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </div>
  );
}

const sectionTitle: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 };
/** Hand-styled buttons that lead with an icon. */
const iconBtn: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6 };
const errBox: React.CSSProperties = { marginTop: 8, fontSize: 11, color: 'rgb(239, 68, 68)', background: 'rgba(239, 68, 68, 0.08)', border: '1px solid rgba(239, 68, 68, 0.2)', borderRadius: 6, padding: '6px 8px' };
