'use client';
/**
 * Dealer account statement — on-screen preview plus the Excel / PDF downloads.
 *
 * Client feedback (item 7): "Dealer account statements from Tally must be shareable in
 * Excel / Pdf format." The backend derives the statement from the same documents the files
 * are rendered from (see services/distribution/statement.service.ts), so a rep reading the
 * screen and a dealer opening the PDF always see the same balance.
 */
import { useCallback, useEffect, useState } from 'react';
import api from '../../lib/api';
import { downloadBlob } from '../../lib/financeFormat';
import { Card, Th, Td, Btn, Pill, PillColor } from './Atoms';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';

type LineType = 'opening' | 'invoice' | 'payment' | 'credit_note' | 'debit_note' | 'journal' | 'order';
type Line = {
  date: string; type: LineType;
  ref: string; particulars: string; debit: number; credit: number; balance: number;
  /** The Tally voucher this document is, when it came from Tally. */
  voucher_no?: string | null;
  /** An order's value — shown, but deliberately not part of the running balance. */
  memo_amount?: number;
};
type Statement = {
  distributor: { id: string; name: string; code: string | null; credit_limit: number | null };
  period: { from: string | null; to: string };
  opening_balance: number;
  lines: Line[];
  totals: { debit: number; credit: number; closing_balance: number };
  ageing: Record<'0_30' | '31_60' | '61_90' | '90_plus', number>;
  oldest_due_days: number;
};

const TYPE_LABEL: Record<LineType, string> = {
  opening: 'Opening', invoice: 'Invoice', payment: 'Receipt', credit_note: 'Credit note',
  debit_note: 'Debit note', journal: 'Journal', order: 'Order',
};
const TYPE_COLOR: Record<LineType, PillColor> = {
  opening: 'gray', invoice: 'blue', payment: 'green', credit_note: 'amber',
  // A debit note raises the dues like an invoice does, so it reads red rather than amber
  // — the two notes are opposites and must not look alike at a glance.
  debit_note: 'red', journal: 'gray', order: 'gray',
};
/** A label that falls back to the raw value, so a type the backend adds later still reads. */
const typeLabel = (t: LineType) => TYPE_LABEL[t] ?? String(t).replace(/_/g, ' ');

/** Two decimals, Indian grouping — a statement's figures are not rounded to whole rupees. */
const money = (n: number) =>
  '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (iso?: string | null) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');

const dateBox: React.CSSProperties = {
  background: 'var(--surface-2, var(--card))', color: 'var(--text)',
  border: '1px solid var(--border)', borderRadius: 8, padding: '6px 8px', fontSize: 13,
};

export default function StatementPanel({ distributorId }: { distributorId: string }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [st, setSt] = useState<Statement | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState<'' | 'xlsx' | 'pdf'>('');
  /**
   * Off by default: the statement is a money document, and an order is not money owed.
   * Turning it on asks the backend for the orders too and makes this the complete
   * account history the client asked for — voucher, order, invoice, receipt, journal,
   * debit and credit note in one run.
   */
  const [showOrders, setShowOrders] = useState(false);

  useEffect(() => {
    if (!distributorId) return;
    let live = true;
    setLoading(true);
    setErr('');
    // `from` / `to` are in the dependency list, so editing a date refetches rather than
    // leaving the preview showing a period the boxes no longer say.
    api.getDistributorStatement(distributorId, {
      from: from || undefined, to: to || undefined, includeOrders: showOrders,
    })
      .then((r: any) => { if (live) setSt((r?.data ?? r) as Statement); })
      .catch((e: any) => { if (live) setErr(e?.message || 'Could not load the statement'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [distributorId, from, to, showOrders]);

  const save = useCallback(async (format: 'xlsx' | 'pdf') => {
    setBusy(format);
    setErr('');
    try {
      const blob = await api.downloadDistributorStatement(distributorId, format, { from: from || undefined, to: to || undefined });
      const who = (st?.distributor.code || st?.distributor.name || 'dealer').replace(/[^\w.-]+/g, '_');
      downloadBlob(blob, `statement-${who}-${st?.period.to || ''}.${format}`);
    } catch (e: any) {
      setErr(e?.message || 'Download failed');
    } finally {
      setBusy('');
    }
  }, [distributorId, from, to, st]);

  const closing = st?.totals.closing_balance ?? 0;

  return (
    <Card style={{ marginBottom: 22 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <div style={{ fontWeight: 700, fontSize: 14, textTransform: 'uppercase', letterSpacing: 0.8, color: 'var(--text-dim)' }}>
          Account statement
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <label style={{ fontSize: 12, color: 'var(--text-dim)' }}>From</label>
          <input type="date" aria-label="Statement from date" value={from} max={to || undefined}
            onChange={(e) => setFrom(e.target.value)} style={dateBox} />
          <label style={{ fontSize: 12, color: 'var(--text-dim)' }}>To</label>
          <input type="date" aria-label="Statement to date" value={to} min={from || undefined}
            onChange={(e) => setTo(e.target.value)} style={dateBox} />
          {(from || to) && (
            <Btn variant="ghost" size="sm" onClick={() => { setFrom(''); setTo(''); }}>Full history</Btn>
          )}
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-dim)' }}>
            <input type="checkbox" checked={showOrders} aria-label="Include orders"
              onChange={(e) => setShowOrders(e.target.checked)} />
            Include orders
          </label>
          <Btn variant="ghost" size="sm" icon={<FileSpreadsheet size={14} />} disabled={!st || busy !== ''}
            onClick={() => save('xlsx')}>{busy === 'xlsx' ? 'Preparing…' : 'Excel'}</Btn>
          <Btn variant="ghost" size="sm" icon={<FileText size={14} />} disabled={!st || busy !== ''}
            onClick={() => save('pdf')}>{busy === 'pdf' ? 'Preparing…' : 'PDF'}</Btn>
        </div>
      </div>

      {err && <div style={{ color: 'var(--primary)', fontSize: 13, marginBottom: 10 }}>{err}</div>}
      {loading && <div style={{ color: 'var(--text-dim)', fontSize: 13 }}>Loading statement…</div>}

      {!loading && st && (
        <>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <Th>Date</Th><Th>Type</Th><Th>Reference</Th><Th>Voucher</Th><Th>Particulars</Th>
                  <Th style={{ textAlign: 'right' }}>Debit</Th>
                  <Th style={{ textAlign: 'right' }}>Credit</Th>
                  <Th style={{ textAlign: 'right' }}>Balance</Th>
                </tr>
              </thead>
              <tbody>
                {st.period.from && (
                  <tr>
                    <Td colSpan={5 as any} style={{ fontStyle: 'italic', color: 'var(--text-dim)' }}>Opening balance</Td>
                    <Td /><Td />
                    <Td style={{ textAlign: 'right', fontWeight: 700 }}>{money(st.opening_balance)}</Td>
                  </tr>
                )}
                {st.lines.length ? st.lines.map((l, i) => (
                  <tr key={`${l.type}-${l.ref}-${l.date}-${i}`}>
                    <Td style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{day(l.date)}</Td>
                    <Td><Pill color={TYPE_COLOR[l.type] ?? 'gray'}>{typeLabel(l.type)}</Pill></Td>
                    <Td style={{ fontWeight: 700 }}>{l.ref}</Td>
                    <Td style={{ fontSize: 12, color: 'var(--text-dim)' }}>{l.voucher_no || '—'}</Td>
                    <Td style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                      {l.particulars}
                      {/* An order's value belongs on the row, but not in Debit or Credit:
                          putting it there would make the statement stop adding up. */}
                      {l.type === 'order' && l.memo_amount != null && (
                        <span style={{ marginLeft: 6, fontStyle: 'italic' }}>order value {money(l.memo_amount)}</span>
                      )}
                    </Td>
                    <Td style={{ textAlign: 'right' }}>{l.debit ? money(l.debit) : ''}</Td>
                    <Td style={{ textAlign: 'right' }}>{l.credit ? money(l.credit) : ''}</Td>
                    <Td style={{ textAlign: 'right', fontWeight: 700 }}>{money(l.balance)}</Td>
                  </tr>
                )) : (
                  <tr><Td colSpan={8 as any} style={{ textAlign: 'center', color: 'var(--text-dim)' }}>
                    No transactions in this period
                  </Td></tr>
                )}
                <tr>
                  <Td colSpan={5 as any} style={{ fontWeight: 700 }}>Total</Td>
                  <Td style={{ textAlign: 'right', fontWeight: 700 }}>{money(st.totals.debit)}</Td>
                  <Td style={{ textAlign: 'right', fontWeight: 700 }}>{money(st.totals.credit)}</Td>
                  <Td style={{ textAlign: 'right', fontWeight: 700 }}>
                    {closing < 0 ? `${money(-closing)} Cr` : `${money(closing)} Dr`}
                  </Td>
                </tr>
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginTop: 14, fontSize: 12, color: 'var(--text-dim)' }}>
            <span><strong style={{ color: 'var(--text)' }}>{closing < 0 ? 'In credit' : 'Balance due'}</strong> {money(Math.abs(closing))}</span>
            <span>0–30d {money(st.ageing['0_30'])}</span>
            <span>31–60d {money(st.ageing['31_60'])}</span>
            <span>61–90d {money(st.ageing['61_90'])}</span>
            <span>90+d {money(st.ageing['90_plus'])}</span>
            <span>Oldest unpaid bill {st.oldest_due_days} days</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Download size={12} />Excel or PDF, ready to send to the dealer
            </span>
          </div>
        </>
      )}
    </Card>
  );
}
