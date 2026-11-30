'use client';
import { useCallback, useEffect, useState } from 'react';
import api, { type ClientAdmin, type WelcomeRecipient } from '../../lib/api';
import { financeApi, type DocRow } from '../../lib/financeApi';

/**
 * Client Management → Account & Billing.
 *
 * Shows this client's seat usage (allocated vs active) and its next payment —
 * the due date / amount of the next unpaid invoice, pulled from the finance
 * customer the client is linked to (GET /clients/:id/account). The link is
 * edited here (PATCH /clients/:id with finance_customer_id) and saves on pick,
 * independent of the client form's own Save. Two transactional emailers —
 * welcome and payment reminder — post to /clients/:id/send-welcome and
 * /send-payment-reminder.
 */

interface NextPayment {
  invoice_id: string | null; number: string | null; due_date: string | null; total: number | null; balance: number | null;
  status: string; share_token: string | null; scheduled: boolean;
}
interface RenewalInfo {
  cycle_start: string; cycle_end: string; cycle_days: number; days_left: number; percent_consumed: number;
}
interface OverdueInfo {
  invoice_id: string; number: string | null; due_date: string; balance: number | null; days_overdue: number;
}
interface Account {
  name: string; contact_person: string | null; contact_email: string | null; allocated: number | null; active: number;
  finance_customer_id: string | null; next_payment: NextPayment | null; price_per_user: number | null;
  detected_price_per_user: number | null; renewal: RenewalInfo | null; overdue: OverdueInfo | null;
}
interface Customer { id: string; display_name: string; email?: string | null; company_name?: string | null; gstin?: string | null }
interface SeatCharge {
  id: string; user_label: string; added_on: string; cycle_days: number | null; days_charged: number | null; prorated_amount: number;
}

function unwrap<T>(r: unknown): T { const o = r as { data?: T }; return (o?.data ?? o) as T; }
const inr = (n?: number | null) => (n == null ? '—' : `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
function fmtDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
const box: React.CSSProperties = { background: 'var(--s3)', borderRadius: 16, padding: 16, border: '1px solid var(--border)' };
const ACCENT = '#3E9EFF';

/**
 * Shown as a hint before sending. The server owns the real value (its
 * WELCOME_CC_EMAIL), and the confirmation after a send reports whatever it
 * actually CC'd — so an overridden address shows up there rather than here.
 */
const WELCOME_CC_HINT = 's@kaiyotechnologylabs.com';
const emailKey = (e: string) => e.trim().toLowerCase();
const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/;

export default function ClientAccountPanel({ clientId }: { clientId: string }) {
  const [acct, setAcct] = useState<Account | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');

  const [q, setQ] = useState('');
  const [results, setResults] = useState<Customer[]>([]);
  const [open, setOpen] = useState(false);
  const [financeAvailable, setFinanceAvailable] = useState(true);

  // Pro-rated mid-cycle seat charges.
  const [priceDraft, setPriceDraft] = useState('');
  const [charges, setCharges] = useState<SeatCharge[]>([]);
  const [chargesTotal, setChargesTotal] = useState(0);
  const [invoiceOptions, setInvoiceOptions] = useState<DocRow[]>([]);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState('');

  // Welcome-email recipient picker: the client's admins, plus any address typed
  // in. Chosen per send (nothing is stored), so a different person can be picked
  // next time. `chosen` holds lowercased emails; `extras` holds typed addresses.
  const [pickerOpen, setPickerOpen] = useState(false);
  const [admins, setAdmins] = useState<ClientAdmin[] | null>(null);
  const [adminsErr, setAdminsErr] = useState('');
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [extras, setExtras] = useState<WelcomeRecipient[]>([]);
  const [extraDraft, setExtraDraft] = useState('');

  /**
   * Everyone this welcome could go to: the client's contact, its admins, and
   * anything typed in — de-duplicated by address, so an admin who is also the
   * contact is offered once rather than mailed twice. Cheap to rebuild (a
   * handful of rows), so no memo.
   */
  type Candidate = WelcomeRecipient & { label: string; inactive?: boolean };
  const candidates: Candidate[] = [];
  {
    const seen = new Set<string>();
    const add = (email: string | null | undefined, name: string | null | undefined, label: string, inactive?: boolean) => {
      const e = (email || '').trim();
      if (!e || seen.has(emailKey(e))) return;
      seen.add(emailKey(e));
      candidates.push({ email: e, name: (name || '').trim() || null, label, inactive });
    };
    add(acct?.contact_email, acct?.contact_person, 'Client contact');
    for (const a of admins || []) add(a.email, a.name, a.is_primary ? 'Primary admin' : 'Admin', !a.is_active);
    for (const x of extras) add(x.email, x.name, 'Added by you');
  }

  const loadCharges = useCallback(() => {
    api.get(`/api/v1/clients/${clientId}/seat-charges`, { noCache: true } as RequestInit)
      .then((r) => {
        const d = unwrap<{ price_per_user: number | null; charges: SeatCharge[]; total: number }>(r);
        setCharges(d.charges || []);
        setChargesTotal(d.total || 0);
      })
      .catch(() => { setCharges([]); setChargesTotal(0); });
  }, [clientId]);

  const load = useCallback(() => {
    setLoading(true); setErr('');
    api.get(`/api/v1/clients/${clientId}/account`, { noCache: true } as RequestInit)
      .then((r) => { const a = unwrap<Account>(r); setAcct(a); setPriceDraft(a.price_per_user != null ? String(a.price_per_user) : ''); })
      .catch((e: any) => setErr(e?.response?.data?.error || e?.message || 'Could not load account info'))
      .finally(() => setLoading(false));
    loadCharges();
  }, [clientId, loadCharges]);
  useEffect(() => { load(); }, [load]);

  // Draft invoices for the linked finance customer, to pick which one gets the pending charges.
  useEffect(() => {
    if (!acct?.finance_customer_id || charges.length === 0) { setInvoiceOptions([]); setSelectedInvoiceId(''); return; }
    let alive = true;
    financeApi.invoices.list({ customer_id: acct.finance_customer_id, status: 'draft', limit: 50 })
      .then((r) => { if (alive) setInvoiceOptions(r.data || []); })
      .catch(() => { if (alive) setInvoiceOptions([]); });
    return () => { alive = false; };
  }, [acct?.finance_customer_id, charges.length]);

  // Debounced finance-customer search (only while the picker is open).
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const t = setTimeout(() => {
      api.get(`/api/v1/finance/customers?q=${encodeURIComponent(q)}&limit=20`, { noCache: true } as RequestInit)
        .then((r) => { if (alive) { setResults(unwrap<Customer[]>(r) || []); setFinanceAvailable(true); } })
        .catch(() => { if (alive) { setResults([]); setFinanceAvailable(false); } });
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [q, open]);

  const saveLink = async (customerId: string | null) => {
    setBusy('link'); setErr(''); setNote('');
    try {
      await api.patch(`/api/v1/clients/${clientId}`, { finance_customer_id: customerId });
      setOpen(false); setQ('');
      load();
      setNote(customerId ? 'Linked — next payment now follows this customer’s invoices.' : 'Billing link cleared.');
    } catch (e: any) { setErr(e?.response?.data?.error || e?.message || 'Could not update the billing link'); }
    finally { setBusy(''); }
  };

  const savePriceValue = async (raw: string) => {
    setBusy('price'); setErr(''); setNote('');
    try {
      const trimmed = raw.trim();
      const price = trimmed === '' ? null : Number(trimmed);
      if (price != null && (!Number.isFinite(price) || price <= 0)) { setErr('Enter a positive price, or clear it to turn pro-rated billing off.'); return; }
      await api.put(`/api/v1/clients/${clientId}/seat-price`, { price_per_user: price });
      setPriceDraft(price != null ? String(price) : '');
      load();
      setNote(price == null ? 'Pro-rated seat billing turned off.' : `Price per seat set to ${inr(price)} — new or reactivated seats will now be pro-rated.`);
    } catch (e: any) { setErr(e?.response?.data?.error || e?.message || 'Could not save the price'); }
    finally { setBusy(''); }
  };

  const applyCharges = async () => {
    if (!selectedInvoiceId) return;
    setBusy('apply'); setErr(''); setNote('');
    try {
      const r = await api.post(`/api/v1/clients/${clientId}/seat-charges/apply`, { document_id: selectedInvoiceId });
      const d = unwrap<{ applied: number; total: number }>(r);
      setNote(`Added ${d.applied} seat charge${d.applied === 1 ? '' : 's'} (${inr(d.total)}) to the invoice.`);
      setSelectedInvoiceId('');
      loadCharges();
    } catch (e: any) { setErr(e?.response?.data?.error || e?.message || 'Could not apply the pending charges to that invoice'); }
    finally { setBusy(''); }
  };

  const billCurrent = async () => {
    setBusy('bill'); setErr(''); setNote('');
    try {
      const r = await api.post(`/api/v1/clients/${clientId}/seat-charges/bill-current`, {});
      const d = unwrap<{ queued: number; active_seats: number; baseline_seats: number; already_pending: number; total: number; days_charged: number; cycle_days: number }>(r);
      if (d.queued > 0) {
        setNote(`Queued ${d.queued} seat${d.queued === 1 ? '' : 's'} (${inr(d.total)}), pro-rated for ${d.days_charged} of ${d.cycle_days} days left in the cycle. Apply them to an invoice below.`);
      } else {
        setNote(`Nothing to bill — all ${d.active_seats} active seat${d.active_seats === 1 ? '' : 's'} are already covered (${d.baseline_seats} on the recurring invoice, ${d.already_pending} already pending).`);
      }
      loadCharges();
    } catch (e: any) { setErr(e?.response?.data?.error || e?.message || 'Could not bill the current seats'); }
    finally { setBusy(''); }
  };

  /** Open the picker and pull this client's admins (once per open). */
  const openPicker = async () => {
    setErr(''); setNote(''); setAdminsErr('');
    setPickerOpen(true);
    // Start from today's behaviour: the contact email is pre-ticked, so a send
    // with no other choice goes exactly where it used to.
    const contact = acct?.contact_email?.trim();
    setChosen(new Set(contact ? [emailKey(contact)] : []));
    setExtras([]); setExtraDraft('');
    if (admins) return;
    try {
      const r = await api.listClientAdmins(clientId);
      setAdmins(r.admins);
    } catch (e: any) {
      setAdmins([]);
      setAdminsErr(e?.response?.data?.error || e?.message || 'Could not load this client’s admins — you can still type an address.');
    }
  };

  const toggle = (email: string) => {
    const key = emailKey(email);
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  const addExtra = () => {
    const email = extraDraft.trim();
    if (!email) return;
    if (!EMAIL_RE.test(email)) { setErr(`“${email}” is not a valid email address.`); return; }
    setErr('');
    // Already on the list (an admin or a previous extra)? Just tick it.
    const key = emailKey(email);
    const known = candidates.some((c) => emailKey(c.email) === key);
    if (!known) setExtras((prev) => [...prev, { email, name: null }]);
    setChosen((prev) => new Set(prev).add(key));
    setExtraDraft('');
  };

  const sendWelcome = async () => {
    const picked = candidates.filter((c) => chosen.has(emailKey(c.email)));
    if (!picked.length) { setErr('Pick at least one recipient.'); return; }
    setBusy('welcome'); setErr(''); setNote('');
    try {
      const d = await api.sendClientWelcome(clientId, picked.map(({ email, name }) => ({ email, name })));
      const n = d.recipients?.length ?? picked.length;
      const ccNote = d.cc?.length ? ` Copy sent to ${d.cc.join(', ')}.` : '';
      if (d.failed?.length) {
        setErr(`Welcome email could not be delivered to ${d.failed.join(', ')}.`);
      } else {
        setNote(`Welcome email ${d.live ? 'sent to' : 'queued (email provider is in test mode) for'} ${n} recipient${n === 1 ? '' : 's'}: ${d.to}.${ccNote}`);
      }
      setPickerOpen(false);
    } catch (e: any) { setErr(e?.response?.data?.error || e?.message || 'Could not send the welcome email'); }
    finally { setBusy(''); }
  };

  const sendEmail = async (kind: 'welcome' | 'payment-reminder') => {
    setBusy(kind); setErr(''); setNote('');
    try {
      const r = await api.post(`/api/v1/clients/${clientId}/send-${kind}`, {});
      const d = unwrap<{ sent?: boolean; live?: boolean; to?: string }>(r);
      const label = kind === 'welcome' ? 'Welcome email' : 'Payment reminder';
      const where = d.to || acct?.contact_email || 'the client';
      setNote(d.sent === false
        ? `${label} could not be delivered.`
        : `${label} ${d.live ? 'sent to' : 'queued (email provider is in test mode) for'} ${where}.`);
    } catch (e: any) { setErr(e?.response?.data?.error || e?.message || 'Could not send the email'); }
    finally { setBusy(''); }
  };

  if (loading) return <div style={{ ...box, fontSize: 12, color: 'var(--textTert)' }}>Loading account…</div>;
  if (!acct) return <div style={{ ...box, fontSize: 12, color: '#E01E2C' }} role="alert">{err || 'Account info is unavailable.'}</div>;

  const np = acct.next_payment;
  // Server-derived overdue day-count (only present for a real unpaid invoice past due).
  const daysOverdue = acct.overdue?.days_overdue ?? null;
  const overdue = daysOverdue != null && daysOverdue > 0;
  const graceGone = overdue && daysOverdue > 30;
  const renewal = acct.renewal;
  const renewalHot = !!renewal && (renewal.percent_consumed >= 90 || renewal.days_left <= 0);
  const noEmail = !acct.contact_email;

  const tile = (label: string, value: React.ReactNode, hint?: React.ReactNode, valueColor?: string) => (
    <div style={{ background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 12, padding: '12px 14px', minWidth: 0 }}>
      <div style={{ fontSize: 10.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: 0.5, color: 'var(--textTert)' }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 800, marginTop: 4, color: valueColor || 'var(--text)', fontVariantNumeric: 'tabular-nums' }}>{value}</div>
      {hint != null && <div style={{ fontSize: 11, color: 'var(--textTert)', marginTop: 2 }}>{hint}</div>}
    </div>
  );

  const btn = (label: string, onClick: () => void, opts?: { disabled?: boolean; primary?: boolean; title?: string }) => (
    <button
      type="button" onClick={onClick} disabled={opts?.disabled || !!busy} title={opts?.title}
      style={{
        padding: '9px 16px', borderRadius: 10, fontSize: 12.5, fontWeight: 700,
        border: opts?.primary ? 'none' : '1px solid var(--border)',
        background: opts?.primary ? (opts?.disabled ? 'var(--s4)' : ACCENT) : 'transparent',
        color: opts?.primary ? (opts?.disabled ? 'var(--textTert)' : '#fff') : 'var(--textSec)',
        cursor: opts?.disabled || busy ? 'default' : 'pointer', opacity: busy ? 0.7 : 1,
      }}
    >{label}</button>
  );

  return (
    <div style={{ ...box, display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Seat usage + next payment */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
        {tile('Users allocated', acct.allocated == null ? 'No limit' : acct.allocated, acct.allocated == null ? 'No seat cap set' : 'Seat cap')}
        {tile('Users active', acct.active,
          acct.allocated == null ? 'Currently active' : `${Math.max(0, acct.allocated - acct.active)} seat${acct.allocated - acct.active === 1 ? '' : 's'} left`,
          acct.allocated != null && acct.active >= acct.allocated ? '#E01E2C' : undefined)}
        {tile(np?.scheduled ? 'Next payment (scheduled)' : 'Next payment',
          np ? fmtDate(np.due_date) : '—',
          np
            ? (np.scheduled ? 'Not yet invoiced — recurring invoice due around this date' : <>Invoice {np.number} · {inr(np.balance)} due{overdue ? ` · overdue ${daysOverdue}d` : ''}</>)
            : (acct.finance_customer_id ? 'No unpaid or recurring invoice' : 'Link a customer'),
          np ? (!np.scheduled && overdue ? '#E01E2C' : undefined) : undefined)}
        {tile('Renewal',
          renewal ? fmtDate(renewal.cycle_end) : '—',
          renewal
            ? (renewal.days_left <= 0
                ? (renewal.days_left === 0 ? 'Renews today' : `Cycle ended ${Math.abs(renewal.days_left)}d ago`)
                : `${renewal.days_left}d left · ${renewal.percent_consumed}% of cycle used`)
            : (acct.finance_customer_id ? 'No recurring invoice' : 'Link a customer'),
          renewalHot ? '#E01E2C' : undefined)}
      </div>

      {/* Overdue → deactivation notice. Display only: this is a warning, not an automatic action —
          an admin still deactivates manually from the client's Active toggle. */}
      {overdue && (
        <div role="alert" style={{
          background: graceGone ? 'rgba(224,30,44,0.12)' : 'rgba(232,161,59,0.12)',
          border: `1px solid ${graceGone ? 'rgba(224,30,44,0.4)' : 'rgba(232,161,59,0.4)'}`,
          borderRadius: 12, padding: '11px 14px', fontSize: 12.5, lineHeight: 1.45,
          color: graceGone ? '#E01E2C' : '#B45309', fontWeight: 600,
        }}>
          <strong>Payment overdue by {daysOverdue} day{daysOverdue === 1 ? '' : 's'}.</strong>{' '}
          {graceGone
            ? 'This is more than 30 days past due — the account is subject to deactivation. Review and deactivate it manually if appropriate.'
            : `This account will be deactivated if payment goes beyond 30 days overdue — ${30 - daysOverdue!} day${30 - daysOverdue! === 1 ? '' : 's'} remain before it crosses the grace period.`}
        </div>
      )}

      {/* Billing link */}
      <div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 12, color: 'var(--textSec)' }}>
            Billed as:{' '}
            <strong style={{ color: 'var(--text)' }}>{acct.finance_customer_id ? 'linked finance customer' : 'not linked'}</strong>
            <span style={{ color: 'var(--textTert)' }}> — the next payment date is read from this customer’s next unpaid invoice.</span>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {acct.finance_customer_id && !open && btn('Clear link', () => saveLink(null))}
            {!open && btn(acct.finance_customer_id ? 'Change' : 'Link customer', () => { setOpen(true); setQ(''); }, { primary: !acct.finance_customer_id })}
          </div>
        </div>
        {open && (
          <div style={{ marginTop: 10, position: 'relative' }}>
            <input
              autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search finance customers by name…"
              style={{ width: '100%', padding: '9px 11px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--s2)', color: 'var(--text)', fontSize: 13 }}
            />
            {!financeAvailable && (
              <div style={{ fontSize: 11.5, color: '#B45309', marginTop: 6 }}>
                Couldn’t load finance customers — the Finance module may not be enabled for your org. Enable it (and add the client as a customer) to link invoices.
              </div>
            )}
            <div style={{ marginTop: 6, maxHeight: 220, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 10, background: 'var(--s2)' }}>
              {results.length === 0
                ? <div style={{ padding: 12, fontSize: 12, color: 'var(--textTert)' }}>{financeAvailable ? 'No customers found.' : '—'}</div>
                : results.map((c) => (
                  <button key={c.id} type="button" onClick={() => saveLink(c.id)}
                    style={{ display: 'block', width: '100%', textAlign: 'left', padding: '9px 12px', border: 'none', borderBottom: '1px solid var(--border)', background: c.id === acct.finance_customer_id ? 'rgba(62,158,255,0.1)' : 'transparent', cursor: 'pointer', color: 'var(--text)' }}>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>{c.display_name}{c.id === acct.finance_customer_id ? ' · linked' : ''}</div>
                    <div style={{ fontSize: 11, color: 'var(--textTert)' }}>{[c.company_name, c.email, c.gstin].filter(Boolean).join(' · ') || '—'}</div>
                  </button>
                ))}
            </div>
            <button type="button" onClick={() => { setOpen(false); setQ(''); }} style={{ marginTop: 8, fontSize: 11.5, fontWeight: 600, color: ACCENT, background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}>Cancel</button>
          </div>
        )}
      </div>

      {/* Pro-rated mid-cycle seat charges */}
      <div style={{ borderTop: '1px solid var(--border)', paddingTop: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 12, color: 'var(--textSec)' }}>
            Price per seat:{' '}
            <strong style={{ color: 'var(--text)' }}>{acct.price_per_user != null ? inr(acct.price_per_user) : 'not set'}</strong>
            <span style={{ color: 'var(--textTert)' }}> — when set, a seat added or reactivated mid-cycle is queued below, pro-rated for the days left in the billing cycle.</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input
              value={priceDraft} onChange={(e) => setPriceDraft(e.target.value)} placeholder="e.g. 500" inputMode="decimal"
              style={{ width: 110, padding: '8px 10px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--s2)', color: 'var(--text)', fontSize: 13 }}
            />
            {btn('Save', () => savePriceValue(priceDraft), { primary: true })}
          </div>
        </div>
        {acct.price_per_user != null && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10, flexWrap: 'wrap' }}>
            {btn(busy === 'bill' ? 'Billing…' : 'Bill current seats', billCurrent, { disabled: busy === 'bill' })}
            <span style={{ fontSize: 11.5, color: 'var(--textTert)' }}>
              Catches up seats active now but not yet charged — those beyond what the recurring invoice already bills — pro-rated for the days left in the cycle. Needs a recurring invoice for this customer.
            </span>
          </div>
        )}
        {acct.detected_price_per_user != null && acct.detected_price_per_user !== acct.price_per_user && (
          <div style={{ fontSize: 11.5, color: 'var(--textTert)', marginTop: 6 }}>
            Detected {inr(acct.detected_price_per_user)}/seat from this client's own invoice.{' '}
            <button
              type="button" onClick={() => savePriceValue(String(acct.detected_price_per_user))}
              style={{ fontSize: 11.5, fontWeight: 700, color: ACCENT, background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
            >Use this</button>
          </div>
        )}

        {charges.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--textTert)', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 6 }}>
              Pending — {charges.length} seat{charges.length === 1 ? '' : 's'} · {inr(chargesTotal)}
            </div>
            <div style={{ border: '1px solid var(--border)', borderRadius: 10, overflow: 'hidden' }}>
              {charges.map((c) => (
                <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '8px 12px', borderBottom: '1px solid var(--border)', fontSize: 12.5 }}>
                  <div>
                    <div style={{ fontWeight: 600, color: 'var(--text)' }}>{c.user_label}</div>
                    <div style={{ fontSize: 11, color: 'var(--textTert)' }}>
                      Added {fmtDate(c.added_on)}{c.cycle_days ? ` · ${c.days_charged} of ${c.cycle_days} days` : ' · full price (no billing cycle found)'}
                    </div>
                  </div>
                  <div style={{ fontWeight: 700, color: 'var(--text)', whiteSpace: 'nowrap' }}>{inr(c.prorated_amount)}</div>
                </div>
              ))}
            </div>

            {!acct.finance_customer_id ? (
              <div style={{ fontSize: 11.5, color: 'var(--textTert)', marginTop: 8 }}>Link a finance customer above to apply these to an invoice.</div>
            ) : invoiceOptions.length === 0 ? (
              <div style={{ fontSize: 11.5, color: 'var(--textTert)', marginTop: 8 }}>No draft invoice found for this customer — create one in Finance, then come back here.</div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                <select
                  value={selectedInvoiceId} onChange={(e) => setSelectedInvoiceId(e.target.value)}
                  style={{ flex: '1 1 220px', padding: '8px 10px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--s2)', color: 'var(--text)', fontSize: 12.5 }}
                >
                  <option value="">Apply to draft invoice…</option>
                  {invoiceOptions.map((inv) => <option key={inv.id} value={inv.id}>{inv.number} · {inr(inv.total)}</option>)}
                </select>
                {btn(`Apply ${charges.length} charge${charges.length === 1 ? '' : 's'}`, applyCharges, { primary: true, disabled: !selectedInvoiceId })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Emailers */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', borderTop: '1px solid var(--border)', paddingTop: 14 }}>
        {btn(pickerOpen ? 'Choose recipients…' : 'Send welcome email', openPicker, { disabled: pickerOpen })}
        {btn('Send payment reminder', () => sendEmail('payment-reminder'), { disabled: noEmail || !np, title: noEmail ? 'Add a contact email first' : (!np ? 'No unpaid invoice to remind about' : undefined) })}
        <span style={{ fontSize: 11, color: 'var(--textTert)' }}>
          {acct.contact_email ? <>Payment reminder goes to {acct.contact_email}</> : 'No contact email on this client'}
        </span>
      </div>

      {/* Welcome-email recipients — picked per send, nothing is stored. */}
      {pickerOpen && (
        <div style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 14, background: 'var(--s2)', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--textTert)', textTransform: 'uppercase', letterSpacing: 0.4 }}>
            Who gets the welcome email
          </div>

          {admins === null ? (
            <div style={{ fontSize: 12, color: 'var(--textTert)' }}>Loading this client’s admins…</div>
          ) : (
            <>
              {candidates.length === 0 && (
                <div style={{ fontSize: 12, color: 'var(--textTert)' }}>
                  No contact email and no admins on this client yet — type an address below.
                </div>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                {candidates.map((c) => {
                  const key = emailKey(c.email);
                  return (
                    <label
                      key={key}
                      style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 8px', borderRadius: 8, cursor: 'pointer', fontSize: 12.5 }}
                    >
                      <input type="checkbox" checked={chosen.has(key)} onChange={() => toggle(c.email)} style={{ accentColor: ACCENT, width: 15, height: 15 }} />
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ fontWeight: 600, color: 'var(--text)' }}>{c.name || c.email}</span>
                        {c.name && <span style={{ color: 'var(--textTert)' }}> · {c.email}</span>}
                      </span>
                      <span style={{ fontSize: 10.5, color: 'var(--textTert)', whiteSpace: 'nowrap' }}>
                        {c.label}{c.inactive ? ' · inactive' : ''}
                      </span>
                    </label>
                  );
                })}
              </div>
            </>
          )}

          {adminsErr && <div style={{ fontSize: 11.5, color: '#E8A33D' }}>{adminsErr}</div>}

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              type="email" value={extraDraft} placeholder="Add another email…"
              onChange={(e) => setExtraDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addExtra(); } }}
              style={{ flex: '1 1 220px', padding: '8px 10px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--s3)', color: 'var(--text)', fontSize: 12.5 }}
            />
            {btn('Add', addExtra, { disabled: !extraDraft.trim() })}
          </div>

          <div style={{ fontSize: 11, color: 'var(--textTert)' }}>
            Always copied to {WELCOME_CC_HINT}. Each person gets their own copy, greeted by name.
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {btn(`Send to ${chosen.size || 'no one'}`, sendWelcome, { primary: true, disabled: chosen.size === 0 })}
            {btn('Cancel', () => { setPickerOpen(false); setErr(''); })}
          </div>
        </div>
      )}

      {(note || err) && (
        <div role={err ? 'alert' : 'status'} style={{ fontSize: 11.5, fontWeight: 600, color: err ? '#E01E2C' : '#00A862' }}>{err || note}</div>
      )}
    </div>
  );
}
