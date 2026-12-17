'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import api from '../../../../lib/api';
import { Card, PageHeader, Pill, Th, Td, Btn, inr } from '../../../../components/distribution/Atoms';
import { INDIA_STATES, parseGstinClient, stateName } from '../../../../lib/india';
import PrefetchLink from '../../../../components/PrefetchLink';
import { useTableSort, SortLabel } from '../../../../lib/tableSort';
import { usePagination } from '../../../../components/shared/Pagination';
import { AlertTriangle, ArrowDownToLine, CheckCircle2, RotateCcw, Trash2, Upload, UserCheck, XCircle } from 'lucide-react';
import { IconButton } from '../../../../components/ui';
import { InlineIcon } from '../../../../components/ui/PageIcon';
import { useConfirm } from '../../../../components/ConfirmProvider';

interface DistForm {
  name: string;
  code: string;
  legal_name: string;
  gstin: string;
  state_code: string;
  pan: string;
  region: string;
  customer_class: string;
  credit_limit: string;
  payment_terms_days: string;
  salesman_id: string;
  opening_balance: string;
}

const INIT: DistForm = { name: '', code: '', legal_name: '', gstin: '', state_code: '', pan: '', region: '', customer_class: 'distributor', credit_limit: '0', payment_terms_days: '0', salesman_id: '', opening_balance: '' };

// ── Dealer bulk-upload (import) ───────────────────────────────────────────────
const IMPORT_HEADERS = ['code', 'name', 'sales_rep_email', 'legal_name', 'gstin', 'pan', 'state_code', 'customer_class', 'credit_limit', 'payment_terms_days', 'region', 'contact_name', 'contact_mobile', 'email', 'address_line1', 'address_line2', 'city', 'pincode'];
const IMPORT_EXAMPLE = ['SS-DLR-01', 'Example Traders', 'rep@example.com', 'Example Traders Pvt Ltd', '27AABCM1234M1ZQ', 'AABCM1234M', '27', 'distributor', '500000', '30', 'Maharashtra', 'Ramesh', '9800000000', 'ramesh@example.com', '12 MG Road', '', 'Pune', '411001'];

// ── Carry-forward balance upload ─────────────────────────────────────────────
// Separate from the dealer import above: these dealers already exist (Solar Seeds has
// 3,000+ that came over from Tally), so the import skips every row. This sheet matches
// on code or name and UPDATES the balance.
const BALANCE_HEADERS = ['code', 'name', 'opening_balance', 'as_on'];
const BALANCE_EXAMPLE = ['SS-DLR-01', 'Example Traders', '125000.50', '2026-03-31'];

// ── Territory sheet (dealer → rep) ───────────────────────────────────────────
// Same reason as the balances above: these dealers already exist, so the import
// skips them and cannot set an owner. A row names the dealer (code or name) and the
// rep (email, or the rep's name as it is spelled in Users).
const REP_HEADERS = ['code', 'name', 'sales_rep_email', 'rep_name'];
const REP_EXAMPLE = ['SS-DLR-01', 'Example Traders', 'rep@example.com', ''];

// Minimal RFC-4180 CSV parser: handles quoted fields, embedded commas/newlines and "" escapes.
function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let field = ''; let inQ = false;
  const s = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQ) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
      else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim() !== ''));
}

const csvCell = (v: string) => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;

interface ImportResult { created: number; skipped: number; total: number; errors: Array<{ row?: number; code?: string; reason: string }> }
interface BalanceResult {
  updated: number; failed: number; total: number; as_on: string;
  unmatched: Array<{ row: number; code?: string; name?: string }>; unmatched_count: number;
  ambiguous: Array<{ row: number; name: string }>; ambiguous_count: number;
  errors: Array<{ row: number; reason: string }>; error_count: number;
}

interface RepAssignResult {
  updated: number; unchanged: number; failed: number; total: number;
  per_rep: Record<string, number>;
  unmatched: Array<{ row: number; code?: string; name?: string }>; unmatched_count: number;
  ambiguous: Array<{ row: number; name: string }>; ambiguous_count: number;
  unknown_reps: Array<{ row: number; rep: string; reason: string }>; unknown_rep_count: number;
  conflicts: Array<{ row: number; code?: string; name?: string }>; conflict_count: number;
  errors: Array<{ row: number; reason: string }>; error_count: number;
}

export default function DistributorsPage() {
  const confirm = useConfirm();
  const [items, setItems] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<DistForm>(INIT);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);
  // Bulk upload
  const [showImport, setShowImport] = useState(false);
  const [importRows, setImportRows] = useState<Record<string, string>[]>([]);
  const [importFile, setImportFile] = useState<string>('');
  const [importBusy, setImportBusy] = useState(false);
  const [importErr, setImportErr] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  // Carry-forward balances (dealers that already exist)
  const [showBalances, setShowBalances] = useState(false);
  const [balRows, setBalRows] = useState<Record<string, string>[]>([]);
  const [balFile, setBalFile] = useState('');
  const [balBusy, setBalBusy] = useState(false);
  const [balErr, setBalErr] = useState<string | null>(null);
  const [balResult, setBalResult] = useState<BalanceResult | null>(null);
  // Territory sheet (dealer → rep) for dealers that already exist
  const [showReps, setShowReps] = useState(false);
  const [repRows, setRepRows] = useState<Record<string, string>[]>([]);
  const [repFile, setRepFile] = useState('');
  const [repBusy, setRepBusy] = useState(false);
  const [repErr, setRepErr] = useState<string | null>(null);
  const [repResult, setRepResult] = useState<RepAssignResult | null>(null);

  const downloadTemplate = () => {
    const csv = [IMPORT_HEADERS.map(csvCell).join(','), IMPORT_EXAMPLE.map(csvCell).join(',')].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a'); a.href = url; a.download = 'dealers-template.csv'; a.click(); URL.revokeObjectURL(url);
  };

  const onPickFile = (file: File | undefined) => {
    setImportErr(null); setImportResult(null); setImportRows([]); setImportFile('');
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const grid = parseCsv(String(reader.result || ''));
        if (grid.length < 2) { setImportErr('File has no data rows.'); return; }
        const header = grid[0].map(h => h.trim().toLowerCase());
        if (!header.includes('code') || !header.includes('name')) { setImportErr('CSV must have at least "code" and "name" columns. Use the template.'); return; }
        const rows = grid.slice(1).map(cells => {
          const o: Record<string, string> = {};
          header.forEach((h, idx) => { o[h] = (cells[idx] ?? '').trim(); });
          return o;
        }).filter(o => o.code || o.name);
        setImportRows(rows); setImportFile(file.name);
      } catch { setImportErr('Could not read that file — make sure it is a CSV.'); }
    };
    reader.readAsText(file);
  };

  const runImport = async () => {
    setImportBusy(true); setImportErr(null); setImportResult(null);
    try {
      const r: any = await api.importDistributors(importRows);
      const res: ImportResult = r?.data || r;
      setImportResult(res);
      if (res.created > 0) await load();
    } catch (e: any) { setImportErr(e?.message || 'Import failed'); }
    setImportBusy(false);
  };

  const downloadBalanceTemplate = () => {
    const csv = [BALANCE_HEADERS.map(csvCell).join(','), BALANCE_EXAMPLE.map(csvCell).join(',')].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a'); a.href = url; a.download = 'dealer-balances-template.csv'; a.click(); URL.revokeObjectURL(url);
  };

  const onPickBalanceFile = (file: File | undefined) => {
    setBalErr(null); setBalResult(null); setBalRows([]); setBalFile('');
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const grid = parseCsv(String(reader.result || ''));
        if (grid.length < 2) { setBalErr('File has no data rows.'); return; }
        const header = grid[0].map(h => h.trim().toLowerCase());
        if (!header.includes('opening_balance')) { setBalErr('CSV must have an \u201copening_balance\u201d column, plus \u201ccode\u201d or \u201cname\u201d. Use the template.'); return; }
        if (!header.includes('code') && !header.includes('name')) { setBalErr('CSV must have a \u201ccode\u201d or \u201cname\u201d column so each row can be matched to a dealer.'); return; }
        const rows = grid.slice(1).map(cells => {
          const o: Record<string, string> = {};
          header.forEach((h, idx) => { o[h] = (cells[idx] ?? '').trim(); });
          return o;
        }).filter(o => (o.code || o.name) && o.opening_balance !== '');
        if (!rows.length) { setBalErr('No row had both a dealer and a balance.'); return; }
        setBalRows(rows); setBalFile(file.name);
      } catch { setBalErr('Could not read that file \u2014 make sure it is a CSV.'); }
    };
    reader.readAsText(file);
  };

  const runBalanceUpload = async () => {
    setBalBusy(true); setBalErr(null); setBalResult(null);
    try {
      const r: any = await api.uploadDistributorOpeningBalances(balRows);
      setBalResult((r?.data || r) as BalanceResult);
      await load();
    } catch (e: any) { setBalErr(e?.message || 'Upload failed'); }
    setBalBusy(false);
  };

  const downloadRepTemplate = () => {
    const csv = [REP_HEADERS.map(csvCell).join(','), REP_EXAMPLE.map(csvCell).join(',')].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a'); a.href = url; a.download = 'dealer-rep-template.csv'; a.click(); URL.revokeObjectURL(url);
  };

  const onPickRepFile = (file: File | undefined) => {
    setRepErr(null); setRepResult(null); setRepRows([]); setRepFile('');
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const grid = parseCsv(String(reader.result || ''));
        if (grid.length < 2) { setRepErr('File has no data rows.'); return; }
        const header = grid[0].map(h => h.trim().toLowerCase());
        if (!header.includes('code') && !header.includes('name')) { setRepErr('CSV must have a \u201ccode\u201d or \u201cname\u201d column so each row can be matched to a dealer.'); return; }
        if (!header.includes('sales_rep_email') && !header.includes('rep_name') && !header.includes('salesman_id')) { setRepErr('CSV must have a \u201csales_rep_email\u201d or \u201crep_name\u201d column. Use the template.'); return; }
        const rows = grid.slice(1).map(cells => {
          const o: Record<string, string> = {};
          header.forEach((h, idx) => { o[h] = (cells[idx] ?? '').trim(); });
          return o;
        }).filter(o => (o.code || o.name) && (o.sales_rep_email || o.rep_name || o.salesman_id));
        if (!rows.length) { setRepErr('No row had both a dealer and a rep.'); return; }
        setRepRows(rows); setRepFile(file.name);
      } catch { setRepErr('Could not read that file \u2014 make sure it is a CSV.'); }
    };
    reader.readAsText(file);
  };

  const runRepUpload = async () => {
    setRepBusy(true); setRepErr(null); setRepResult(null);
    try {
      const r: any = await api.uploadDistributorRepAssignments(repRows);
      setRepResult((r?.data || r) as RepAssignResult);
      await load();
    } catch (e: any) { setRepErr(e?.message || 'Upload failed'); }
    setRepBusy(false);
  };

  const load = async () => {
    try { const r: any = await api.getDistributors(); setItems(r?.data || r || []); } catch {} setLoading(false);
  };
  useEffect(() => { load(); }, []);
  useEffect(() => { (async () => { try { const r: any = await api.getUsers(); setUsers(r?.data || r || []); } catch {} })(); }, []);
  const userName = useCallback((id?: string | null) => { if (!id) return '—'; const u = users.find((x) => x.id === id); return u ? (u.name || u.email || '—') : '—'; }, [users]);

  const onGstinChange = (raw: string) => {
    const g = raw.toUpperCase();
    setForm((f) => ({ ...f, gstin: g }));
    setVerifyMsg(null);
    const parsed = parseGstinClient(g);
    if (parsed.valid && parsed.state_code) {
      setForm((f) => ({ ...f, gstin: g, state_code: parsed.state_code!, pan: g.slice(2, 12) }));
    }
  };

  const verify = async () => {
    if (!form.gstin) return;
    setVerifying(true); setVerifyMsg(null);
    try {
      const r: any = await api.verifyGstin(form.gstin);
      const d = r?.data || r;
      if (!d?.valid) {
        setVerifyMsg({ kind: 'err', text: d?.reason === 'checksum' ? 'GSTIN checksum invalid' : d?.reason === 'unknown_state' ? `Unknown state code: ${d?.state_code}` : 'GSTIN format invalid' });
      } else {
        setForm((f) => ({
          ...f,
          state_code: d.state_code || f.state_code,
          pan: d.pan || f.pan,
          legal_name: f.legal_name || d.legal_name || d.business_name || '',
          name: f.name || d.trade_name || d.business_name || '',
        }));
        const detail = d.source === 'live' ? (d.business_name ? ` · ${d.business_name}` : '') : ' · format & state OK (no live provider configured)';
        setVerifyMsg({ kind: 'ok', text: `Valid${detail}${d.status ? ` · ${d.status}` : ''}` });
      }
    } catch (e: any) { setVerifyMsg({ kind: 'err', text: e?.message || 'Verify failed' }); }
    setVerifying(false);
  };

  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      const body: any = {
        name: form.name, code: form.code,
        customer_class: form.customer_class,
        credit_limit: Number(form.credit_limit) || 0,
        payment_terms_days: parseInt(form.payment_terms_days) || 0,
      };
      if (form.legal_name) body.legal_name = form.legal_name;
      if (form.gstin) body.gstin = form.gstin;
      if (form.pan) body.pan = form.pan;
      if (form.state_code) {
        body.state_code = form.state_code;
        body.place_of_supply = form.state_code; // default place_of_supply = own state
      }
      if (form.region) body.region = form.region;
      if (form.salesman_id) body.salesman_id = form.salesman_id;
      // What this dealer already owed before Kinematic. Blank means nothing carried over.
      if (form.opening_balance.trim() !== '' && Number.isFinite(Number(form.opening_balance))) {
        body.opening_balance = Number(form.opening_balance);
        body.opening_balance_as_on = new Date().toISOString().slice(0, 10);
      }
      await api.createDistributor(body);
      setShowForm(false); setForm(INIT); setVerifyMsg(null);
      await load();
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };

  // Soft-delete via PATCH is_active=false; preserves outlets, orders, ledger entries
  // that already reference this distributor. Hard-delete intentionally not exposed.
  const remove = async (id: string, name: string) => {
    const ok = await confirm({
      title: 'Deactivate this distributor?',
      message: 'Open orders and ledger history are preserved. New orders cannot be placed against this distributor.',
      itemName: name,
      confirmLabel: 'Deactivate',
      confirmingLabel: 'Deactivating…',
      tone: 'danger',
      irreversible: false,
    });
    if (!ok) return;
    try {
      await api.updateDistributor(id, { is_active: false });
      await load();
    } catch (e: any) { alert(`Could not deactivate: ${e.message}`); }
  };

  const reactivate = async (id: string, name: string) => {
    const ok = await confirm({
      title: 'Reactivate this distributor?',
      message: 'New orders can be placed against it again.',
      itemName: name,
      confirmLabel: 'Reactivate',
      confirmingLabel: 'Reactivating…',
      tone: 'default',
    });
    if (!ok) return;
    try {
      await api.updateDistributor(id, { is_active: true });
      await load();
    } catch (e: any) { alert(`Could not reactivate: ${e.message}`); }
  };

  // Type-aware, client-side column sorting for the distributor list.
  const distVal = useCallback((d: any, key: string): unknown => {
    switch (key) {
      case 'name': return d.name;
      case 'code': return d.code;
      case 'gstin': return d.gstin;
      case 'state': return d.state_code;
      case 'class': return d.customer_class;
      case 'credit_limit': return Number(d.credit_limit);
      case 'status': return d.is_active;
      default: return d[key];
    }
  }, []);
  // Search over name, code, legal name, GSTIN, city and region (the whole list is loaded, so this is instant).
  const searched = useMemo(() => {
    const t = search.trim().toLowerCase();
    if (!t) return items;
    return items.filter((d: any) => [d.name, d.code, d.legal_name, d.gstin, d.region, d.address?.city]
      .some((v) => String(v ?? '').toLowerCase().includes(t)));
  }, [items, search]);
  const { sorted, sort, toggle } = useTableSort<any>(searched, distVal, { key: 'name', dir: 'asc' });
  const { pageItems: pagedDistributors, bar } = usePagination(sorted);

  return (
    <div>
      <PageHeader title="Distributors" subtitle="Stockists, distributors, wholesalers" right={
        <div style={{ display: 'flex', gap: 8 }}>
          <Btn variant="ghost" onClick={() => { setShowImport((v) => !v); setShowForm(false); setShowBalances(false); setShowReps(false); }}>{showImport ? 'Close Import' : 'Import dealers'}</Btn>
          <Btn variant="ghost" onClick={() => { setShowBalances((v) => !v); setShowForm(false); setShowImport(false); setShowReps(false); }}>{showBalances ? 'Close Balances' : 'Upload balances'}</Btn>
          <Btn variant="ghost" onClick={() => { setShowReps((v) => !v); setShowForm(false); setShowImport(false); setShowBalances(false); }}>{showReps ? 'Close Reps' : 'Assign reps'}</Btn>
          <Btn onClick={() => { setShowForm((v) => !v); setShowImport(false); setShowBalances(false); setShowReps(false); }}>{showForm ? 'Cancel' : 'Add Distributor'}</Btn>
        </div>
      } />

      {showReps && (
        <Card style={{ marginBottom: 22 }}>
          <div style={{ fontWeight: 700, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 8 }}><InlineIcon icon={UserCheck} size={16} style={{ color: 'var(--dim)' }} />Assign dealers to field executives</div>
          <ol style={{ margin: '0 0 12px', paddingLeft: 18, lineHeight: 1.8, fontSize: 12, color: 'var(--text-dim)' }}>
            <li>For dealers that are <strong>already here</strong> — who owns each one. (Importing dealers skips a code that exists, so it cannot set this.) A dealer with no rep is missing from that rep&rsquo;s app, and its statements and Tally invoices reach nobody.</li>
            <li><a onClick={downloadRepTemplate} style={{ color: 'var(--primary)', fontWeight: 700, cursor: 'pointer' }}>Download the template</a>: <strong>code</strong> or <strong>name</strong> for the dealer, and <strong>sales_rep_email</strong> or <strong>rep_name</strong> for the rep. A dealer name is matched ignoring spacing and punctuation, so a Tally ledger name can be pasted as it is.</li>
            <li>Re-uploading is safe: a dealer already under that rep is left alone. A name shared by two dealers, or a rep name shared by two users, is reported rather than guessed &mdash; give the code or the email for those.</li>
          </ol>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input type="file" accept=".csv,text/csv" onChange={(e) => onPickRepFile(e.target.files?.[0])} style={{ fontSize: 12, color: 'var(--text)' }} />
            {repFile && <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{repFile} &middot; {repRows.length} row{repRows.length === 1 ? '' : 's'}</span>}
          </div>

          {repErr && <div style={{ marginTop: 10, color: 'var(--primary)', fontSize: 12 }}>{repErr}</div>}

          {repRows.length > 0 && !repResult && (
            <div style={{ marginTop: 14 }}>
              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.5 }}>Preview (first 5)</div>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr><Th>Code</Th><Th>Dealer</Th><Th>Rep</Th></tr></thead>
                <tbody>
                  {repRows.slice(0, 5).map((r, i) => (
                    <tr key={i}>
                      <Td style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: 12 }}>{r.code || '\u2014'}</Td>
                      <Td>{r.name || '\u2014'}</Td>
                      <Td>{r.sales_rep_email || r.rep_name || r.salesman_id || '\u2014'}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div style={{ marginTop: 14, display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <Btn variant="ghost" onClick={() => { setRepRows([]); setRepFile(''); }}>Clear</Btn>
                <Btn disabled={repBusy} onClick={runRepUpload}>{repBusy ? 'Assigning\u2026' : `Assign ${repRows.length} dealer${repRows.length === 1 ? '' : 's'}`}</Btn>
              </div>
            </div>
          )}

          {repResult && (
            <div style={{ marginTop: 14, fontSize: 13 }}>
              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                <span style={{ color: 'var(--green)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 }}><InlineIcon icon={CheckCircle2} size={14} />{repResult.updated} assigned</span>
                {!!repResult.unchanged && <span style={{ color: 'var(--text-dim)' }}>{repResult.unchanged} already with that rep</span>}
                {!!repResult.unmatched_count && <span style={{ color: 'var(--primary)' }}>{repResult.unmatched_count} matched no dealer</span>}
                {!!repResult.ambiguous_count && <span style={{ color: 'var(--accent)' }}>{repResult.ambiguous_count} dealer name{repResult.ambiguous_count === 1 ? '' : 's'} shared by more than one dealer</span>}
                {!!repResult.unknown_rep_count && <span style={{ color: 'var(--primary)' }}>{repResult.unknown_rep_count} rep{repResult.unknown_rep_count === 1 ? '' : 's'} not found</span>}
                {!!repResult.conflict_count && <span style={{ color: 'var(--accent)' }}>{repResult.conflict_count} row{repResult.conflict_count === 1 ? '' : 's'} claimed a dealer twice</span>}
                {!!repResult.failed && <span style={{ color: 'var(--primary)' }}>{repResult.failed} failed to write</span>}
                {!!repResult.error_count && <span style={{ color: 'var(--primary)' }}>{repResult.error_count} bad row{repResult.error_count === 1 ? '' : 's'}</span>}
                <span style={{ color: 'var(--text-dim)' }}>of {repResult.total} rows</span>
              </div>
              {repResult.per_rep && Object.keys(repResult.per_rep).length > 0 && (
                <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {Object.entries(repResult.per_rep).map(([rep, n]) => <Pill key={rep}>{rep}: {n}</Pill>)}
                </div>
              )}
              {(repResult.unmatched?.length || repResult.ambiguous?.length || repResult.unknown_reps?.length || repResult.conflicts?.length || repResult.errors?.length) ? (
                <div style={{ marginTop: 8, maxHeight: 180, overflow: 'auto', background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 8, padding: 10 }}>
                  {(repResult.unmatched || []).slice(0, 50).map((u, i) => (
                    <div key={`u${i}`} style={{ fontSize: 12, color: 'var(--text-dim)' }}>Row {u.row}: no dealer matches {u.code ? `code ${u.code}` : `name \u201c${u.name}\u201d`}</div>
                  ))}
                  {(repResult.ambiguous || []).slice(0, 50).map((a, i) => (
                    <div key={`a${i}`} style={{ fontSize: 12, color: 'var(--text-dim)' }}>Row {a.row}: \u201c{a.name}\u201d is the name of more than one dealer &mdash; give the code instead</div>
                  ))}
                  {(repResult.unknown_reps || []).slice(0, 50).map((u, i) => (
                    <div key={`r${i}`} style={{ fontSize: 12, color: 'var(--text-dim)' }}>Row {u.row}: rep \u201c{u.rep}\u201d &mdash; {u.reason}</div>
                  ))}
                  {(repResult.conflicts || []).slice(0, 50).map((c, i) => (
                    <div key={`c${i}`} style={{ fontSize: 12, color: 'var(--text-dim)' }}>Row {c.row}: {c.code || c.name} was already claimed by an earlier row for a different rep &mdash; the first one was kept</div>
                  ))}
                  {(repResult.errors || []).slice(0, 50).map((e, i) => (
                    <div key={`e${i}`} style={{ fontSize: 12, color: 'var(--text-dim)' }}>Row {e.row}: {e.reason}</div>
                  ))}
                </div>
              ) : null}
              <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
                <Btn variant="ghost" onClick={() => { setRepResult(null); setRepRows([]); setRepFile(''); }}>Upload another</Btn>
              </div>
            </div>
          )}
        </Card>
      )}

      {showBalances && (
        <Card style={{ marginBottom: 22 }}>
          <div style={{ fontWeight: 700, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 8 }}><InlineIcon icon={ArrowDownToLine} size={16} style={{ color: 'var(--dim)' }} />Carry-forward balances</div>
          <ol style={{ margin: '0 0 12px', paddingLeft: 18, lineHeight: 1.8, fontSize: 12, color: 'var(--text-dim)' }}>
            <li>For dealers that are <strong>already here</strong> — what each owed before Kinematic went live. (Importing dealers skips a code that exists, so it cannot set this.)</li>
            <li><a onClick={downloadBalanceTemplate} style={{ color: 'var(--primary)', fontWeight: 700, cursor: 'pointer' }}>Download the template</a>: <strong>opening_balance</strong> plus <strong>code</strong> or <strong>name</strong>. A credit balance (an advance the dealer holds) is negative. <strong>as_on</strong> is the date the figure was true, and the balance ages from it.</li>
            <li>Re-uploading overwrites, so a corrected sheet can be sent again. A figure loaded here is kept even if Tally balances are carried over later.</li>
          </ol>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input type="file" accept=".csv,text/csv" onChange={(e) => onPickBalanceFile(e.target.files?.[0])} style={{ fontSize: 12, color: 'var(--text)' }} />
            {balFile && <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{balFile} · {balRows.length} row{balRows.length === 1 ? '' : 's'}</span>}
          </div>

          {balErr && <div style={{ marginTop: 10, color: 'var(--primary)', fontSize: 12 }}>{balErr}</div>}

          {balRows.length > 0 && !balResult && (
            <div style={{ marginTop: 14 }}>
              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.5 }}>Preview (first 5)</div>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr><Th>Code</Th><Th>Name</Th><Th style={{ textAlign: 'right' }}>Balance</Th><Th>As at</Th></tr></thead>
                <tbody>
                  {balRows.slice(0, 5).map((r, i) => (
                    <tr key={i}>
                      <Td style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: 12 }}>{r.code || '—'}</Td>
                      <Td>{r.name || '—'}</Td>
                      <Td style={{ textAlign: 'right' }}>{r.opening_balance}</Td>
                      <Td style={{ fontSize: 12, color: 'var(--text-dim)' }}>{r.as_on || 'today'}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div style={{ marginTop: 14, display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <Btn variant="ghost" onClick={() => { setBalRows([]); setBalFile(''); }}>Clear</Btn>
                <Btn disabled={balBusy} onClick={runBalanceUpload}>{balBusy ? 'Uploading…' : `Set ${balRows.length} balance${balRows.length === 1 ? '' : 's'}`}</Btn>
              </div>
            </div>
          )}

          {balResult && (
            <div style={{ marginTop: 14, fontSize: 13 }}>
              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                <span style={{ color: 'var(--green)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 }}><InlineIcon icon={CheckCircle2} size={14} />{balResult.updated} updated</span>
                {!!balResult.unmatched_count && <span style={{ color: 'var(--primary)' }}>{balResult.unmatched_count} matched no dealer</span>}
                {!!balResult.ambiguous_count && <span style={{ color: 'var(--accent)' }}>{balResult.ambiguous_count} name{balResult.ambiguous_count === 1 ? '' : 's'} shared by more than one dealer</span>}
                {!!balResult.error_count && <span style={{ color: 'var(--primary)' }}>{balResult.error_count} bad row{balResult.error_count === 1 ? '' : 's'}</span>}
                <span style={{ color: 'var(--text-dim)' }}>of {balResult.total} rows · as at {balResult.as_on}</span>
              </div>
              {(balResult.unmatched?.length || balResult.ambiguous?.length || balResult.errors?.length) ? (
                <div style={{ marginTop: 8, maxHeight: 160, overflow: 'auto', background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 8, padding: 10 }}>
                  {(balResult.unmatched || []).slice(0, 50).map((u, i) => (
                    <div key={`u${i}`} style={{ fontSize: 12, color: 'var(--text-dim)' }}>Row {u.row}: no dealer matches {u.code ? `code ${u.code}` : `name “${u.name}”`}</div>
                  ))}
                  {(balResult.ambiguous || []).slice(0, 50).map((a, i) => (
                    <div key={`a${i}`} style={{ fontSize: 12, color: 'var(--text-dim)' }}>Row {a.row}: “{a.name}” is the name of more than one dealer — give the code instead</div>
                  ))}
                  {(balResult.errors || []).slice(0, 50).map((e, i) => (
                    <div key={`e${i}`} style={{ fontSize: 12, color: 'var(--text-dim)' }}>Row {e.row}: {e.reason}</div>
                  ))}
                </div>
              ) : null}
              <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
                <Btn variant="ghost" onClick={() => { setBalResult(null); setBalRows([]); setBalFile(''); }}>Upload another</Btn>
              </div>
            </div>
          )}
        </Card>
      )}

      {showImport && (
        <Card style={{ marginBottom: 22 }}>
          <div style={{ fontWeight: 700, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 8 }}><InlineIcon icon={Upload} size={16} style={{ color: 'var(--dim)' }} />Bulk upload dealers</div>
          <ol style={{ margin: '0 0 12px', paddingLeft: 18, lineHeight: 1.8, fontSize: 12, color: 'var(--text-dim)' }}>
            <li><a onClick={downloadTemplate} style={{ color: 'var(--primary)', fontWeight: 700, cursor: 'pointer' }}>Download the CSV template</a> and fill one dealer per row. <strong>code</strong> and <strong>name</strong> are required; everything else is optional.</li>
            <li>Upload the completed CSV, review the preview, then Import. Existing codes are skipped, so re-uploading is safe.</li>
          </ol>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input type="file" accept=".csv,text/csv" onChange={(e) => onPickFile(e.target.files?.[0])}
              style={{ fontSize: 12, color: 'var(--text)' }} />
            {importFile && <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{importFile} · {importRows.length} row{importRows.length === 1 ? '' : 's'}</span>}
          </div>

          {importErr && <div style={{ marginTop: 10, color: 'var(--primary)', fontSize: 12 }}>{importErr}</div>}

          {importRows.length > 0 && !importResult && (
            <div style={{ marginTop: 14 }}>
              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.5 }}>Preview (first 5)</div>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr><Th>Code</Th><Th>Name</Th><Th>GSTIN</Th><Th>State</Th><Th>Class</Th><Th style={{ textAlign: 'right' }}>Credit</Th></tr></thead>
                <tbody>
                  {importRows.slice(0, 5).map((r, i) => (
                    <tr key={i}>
                      <Td style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: 12 }}>{r.code || '—'}</Td>
                      <Td>{r.name || '—'}</Td>
                      <Td style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: 12 }}>{r.gstin || '—'}</Td>
                      <Td>{r.state_code || '—'}</Td>
                      <Td>{r.customer_class || 'distributor'}</Td>
                      <Td style={{ textAlign: 'right' }}>{r.credit_limit || '0'}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div style={{ marginTop: 14, display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <Btn variant="ghost" onClick={() => { setImportRows([]); setImportFile(''); }}>Clear</Btn>
                <Btn disabled={importBusy} onClick={runImport}>{importBusy ? 'Importing…' : `Import ${importRows.length} dealer${importRows.length === 1 ? '' : 's'}`}</Btn>
              </div>
            </div>
          )}

          {importResult && (
            <div style={{ marginTop: 14, fontSize: 13 }}>
              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                <span style={{ color: 'var(--green)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 }}><InlineIcon icon={CheckCircle2} size={14} />{importResult.created} created</span>
                <span style={{ color: 'var(--text-dim)' }}>{importResult.skipped} skipped (already exist)</span>
                {importResult.errors.length > 0 && <span style={{ color: 'var(--primary)' }}>{importResult.errors.length} error{importResult.errors.length === 1 ? '' : 's'}</span>}
                <span style={{ color: 'var(--text-dim)' }}>of {importResult.total} rows</span>
              </div>
              {importResult.errors.length > 0 && (
                <div style={{ marginTop: 8, maxHeight: 160, overflow: 'auto', background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 8, padding: 10 }}>
                  {importResult.errors.slice(0, 50).map((e, i) => (
                    <div key={i} style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                      {e.row ? `Row ${e.row}` : ''}{e.code ? ` (${e.code})` : ''}: {e.reason}
                    </div>
                  ))}
                  {importResult.errors.length > 50 && <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>… +{importResult.errors.length - 50} more</div>}
                </div>
              )}
              <div style={{ marginTop: 14, display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <Btn variant="ghost" onClick={() => { setImportResult(null); setImportRows([]); setImportFile(''); }}>Upload another</Btn>
                <Btn onClick={() => setShowImport(false)}>Done</Btn>
              </div>
            </div>
          )}
        </Card>
      )}

      {showForm && (
        <Card style={{ marginBottom: 22 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 12 }}>
            <Field label="Name *"          value={form.name}        onChange={(v) => setForm({ ...form, name: v })} />
            <Field label="Code *"          value={form.code}        onChange={(v) => setForm({ ...form, code: v.toUpperCase() })} />
            <div style={{ gridColumn: 'span 2' }}>
              <Field label="Legal Name"    value={form.legal_name}  onChange={(v) => setForm({ ...form, legal_name: v })} />
            </div>

            <div style={{ gridColumn: 'span 2' }}>
              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: 0.5 }}>GSTIN</div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  value={form.gstin}
                  onChange={(e) => onGstinChange(e.target.value)}
                  placeholder="27AABCM1234M1ZQ"
                  style={{ flex: 1, background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 12px', color: 'var(--text)', fontSize: 13, outline: 'none', fontFamily: 'JetBrains Mono, monospace', textTransform: 'uppercase' }}
                />
                <Btn variant="ghost" onClick={verify} disabled={verifying || form.gstin.length < 15}>{verifying ? 'Verifying…' : 'Verify'}</Btn>
              </div>
              {verifyMsg && (
                <div style={{ marginTop: 6, fontSize: 12, color: verifyMsg.kind === 'ok' ? 'var(--green)' : verifyMsg.kind === 'warn' ? '#F59E0B' : 'var(--primary)' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><InlineIcon icon={verifyMsg.kind === 'ok' ? CheckCircle2 : verifyMsg.kind === 'warn' ? AlertTriangle : XCircle} size={14} />{verifyMsg.text}</span>
                </div>
              )}
            </div>

            <div>
              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                State {form.state_code && <span style={{ color: 'var(--green)', textTransform: 'none', letterSpacing: 0 }}>· {stateName(form.state_code)}</span>}
              </div>
              <select value={form.state_code} onChange={(e) => setForm({ ...form, state_code: e.target.value })} style={{ width: '100%', background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 12px', color: 'var(--text)', fontSize: 13 }}>
                <option value="">— Select state —</option>
                {INDIA_STATES.filter((s) => s.is_active).map((s) => (<option key={s.code} value={s.code}>{s.code} · {s.name}</option>))}
              </select>
            </div>

            <div>
              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: 0.5 }}>PAN</div>
              <input value={form.pan} onChange={(e) => setForm({ ...form, pan: e.target.value.toUpperCase() })}
                style={{ width: '100%', background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 12px', color: 'var(--text)', fontSize: 13, fontFamily: 'JetBrains Mono, monospace', textTransform: 'uppercase' }} />
            </div>

            <div>
              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: 0.5 }}>Customer Class</div>
              <select value={form.customer_class} onChange={(e) => setForm({ ...form, customer_class: e.target.value })}
                style={{ width: '100%', background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 12px', color: 'var(--text)', fontSize: 13 }}>
                <option value="super_stockist">super_stockist</option>
                <option value="distributor">distributor</option>
                <option value="wholesaler">wholesaler</option>
              </select>
            </div>

            <Field label="Region"          value={form.region}             onChange={(v) => setForm({ ...form, region: v })} />
            <Field label="Credit Limit (₹)"     value={form.credit_limit}        onChange={(v) => setForm({ ...form, credit_limit: v })} />
            <Field label="Payment Terms (days)" value={form.payment_terms_days}  onChange={(v) => setForm({ ...form, payment_terms_days: v })} />
            <Field label="Opening Balance (₹)"   value={form.opening_balance}     onChange={(v) => setForm({ ...form, opening_balance: v })} placeholder="Owed before Kinematic · negative = advance held" />
            <div style={{ gridColumn: 'span 2' }}>
              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: 0.5 }}>Sales Rep</div>
              <select value={form.salesman_id} onChange={(e) => setForm({ ...form, salesman_id: e.target.value })}
                style={{ width: '100%', background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 12px', color: 'var(--text)', fontSize: 13 }}>
                <option value="">— Unassigned —</option>
                {users.map((u) => (<option key={u.id} value={u.id}>{u.name || u.email}{u.email ? ` · ${u.email}` : ''}</option>))}
              </select>
            </div>
          </div>

          {err && <div style={{ marginTop: 10, color: 'var(--primary)', fontSize: 12 }}>{err}</div>}

          <div style={{ marginTop: 16, display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Btn variant="ghost" onClick={() => { setShowForm(false); setVerifyMsg(null); }}>Cancel</Btn>
            <Btn disabled={busy || !form.name || !form.code} onClick={submit}>{busy ? 'Saving…' : 'Create Distributor'}</Btn>
          </div>
        </Card>
      )}

      <Card>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
          <input aria-label="Search distributors" value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, code, GSTIN or city"
            style={{ flex: '1 1 260px', minWidth: 0, background: 'var(--s3)', border: '1px solid var(--border)', color: 'var(--text)', padding: '9px 12px', borderRadius: 8, fontSize: 13, outline: 'none' }} />
          <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>
            {loading ? 'Loading…' : search.trim() ? `${searched.length} of ${items.length} distributors` : `${items.length} distributors`}
          </span>
        </div>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr>
            <Th><SortLabel label="Distributor" sortKey="name" sort={sort} onToggle={toggle} /></Th>
            <Th><SortLabel label="Code" sortKey="code" sort={sort} onToggle={toggle} /></Th>
            <Th><SortLabel label="GSTIN" sortKey="gstin" sort={sort} onToggle={toggle} /></Th>
            <Th><SortLabel label="State" sortKey="state" sort={sort} onToggle={toggle} /></Th>
            <Th><SortLabel label="Class" sortKey="class" sort={sort} onToggle={toggle} /></Th>
            <Th>Sales Rep</Th>
            <Th style={{ textAlign: 'right' }}><SortLabel label="Credit Limit" sortKey="credit_limit" sort={sort} onToggle={toggle} align="right" /></Th>
            <Th><SortLabel label="Status" sortKey="status" sort={sort} onToggle={toggle} /></Th>
            <Th style={{ width: 48 }} />
          </tr></thead>
          <tbody>
            {loading ? <tr><Td>Loading…</Td><Td><span /></Td><Td><span /></Td><Td><span /></Td><Td><span /></Td><Td><span /></Td><Td><span /></Td><Td><span /></Td><Td><span /></Td></tr> :
              pagedDistributors.map((d) => (
                <tr key={d.id}>
                  <Td style={{ fontWeight: 700 }}><PrefetchLink
                        href={`/dashboard/distribution/distributors/${d.id}`}
                        prefetch={() => api.getDistributor(d.id)}
                        style={{ color: 'var(--text)' }}>{d.name}</PrefetchLink></Td>
                  <Td style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: 12 }}>{d.code}</Td>
                  <Td style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: 12 }}>{d.gstin || '—'}</Td>
                  <Td>{d.state_code ? `${d.state_code} · ${stateName(d.state_code) || ''}` : '—'}</Td>
                  <Td>{d.customer_class || '—'}</Td>
                  <Td>{userName(d.salesman_id)}</Td>
                  <Td style={{ textAlign: 'right' }}>{inr(d.credit_limit)}</Td>
                  <Td><Pill color={d.is_active ? 'green' : 'gray'}>{d.is_active ? 'active' : 'inactive'}</Pill></Td>
                  <Td style={{ textAlign: 'right', width: 48, whiteSpace: 'nowrap' }}>
                    {d.is_active
                      ? <IconButton label={`Delete ${d.name}`} onClick={() => remove(d.id, d.name)} style={{ color: 'var(--red)' }}><Trash2 size={16} strokeWidth={1.8} aria-hidden /></IconButton>
                      : <IconButton label={`Reactivate ${d.name}`} onClick={() => reactivate(d.id, d.name)}><RotateCcw size={16} strokeWidth={1.8} aria-hidden /></IconButton>}
                  </Td>
                </tr>
              ))}
          </tbody>
        </table>
      </Card>
      {bar}
    </div>
  );
}

function Field({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div>
      <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: 0.5 }}>{label}</div>
      <input
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        style={{ width: '100%', background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 12px', color: 'var(--text)', fontSize: 13, outline: 'none' }}
      />
    </div>
  );
}
