'use client';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { toast } from 'sonner';
import api from '../../../../../lib/api';
import { Card, PageHeader, Pill, Th, Td, Btn, fmtDate, inr } from '../../../../../components/distribution/Atoms';
import { CheckCircle2, Copy, Download, Package, Trash2, Upload } from 'lucide-react';
import { InlineIcon } from '../../../../../components/ui/PageIcon';
import { IconButton } from '../../../../../components/ui';
import { useConfirm } from '../../../../../components/ConfirmProvider';

interface ItemRow {
  id: string;
  sku_id: string;
  sku_name?: string | null;
  sku_code?: string | null;
  base_price: number;
  min_qty?: number;
  max_qty?: number | null;
}
interface SheetRow { sku_code?: string; sku_id?: string; base_price: number; min_qty?: number; max_qty?: number }
interface Rejected { row: number; sku_code?: string; sku_id?: string; reason: string }

const SHEET_HEADERS = ['sku_code', 'base_price', 'min_qty', 'max_qty'];

// Minimal RFC-4180 CSV parser: quoted fields, embedded commas/newlines, "" escapes.
function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim() !== ''));
}
const csvCell = (v: string) => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;

export default function PriceListDetail() {
  const confirm = useConfirm();
  const params = useParams();
  const id = params?.id as string;
  const [pl, setPl] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  // One row being edited at a time: the price box next to the product.
  const [editing, setEditing] = useState<{ itemId: string; price: string } | null>(null);
  // Sheet upload
  const [sheet, setSheet] = useState<SheetRow[]>([]);
  const [sheetFile, setSheetFile] = useState('');
  const [sheetErr, setSheetErr] = useState<string | null>(null);
  const [rejected, setRejected] = useState<Rejected[] | null>(null);

  const load = useCallback(async () => {
    try { const r: any = await api.getPriceList(id); setPl(r?.data || r); } catch (e: any) { toast.error(e?.message || 'Could not load'); }
    setLoading(false);
  }, [id]);
  useEffect(() => { if (id) load(); }, [id, load]);

  const items: ItemRow[] = pl?.items || [];
  const active = !!pl?.is_active;
  const term = q.trim().toLowerCase();
  const shown = term
    ? items.filter(i => (i.sku_name || '').toLowerCase().includes(term) || (i.sku_code || '').toLowerCase().includes(term))
    : items;

  /** An active list prices orders placed from now on; placed orders keep the price they stored. */
  const confirmActive = async (what: string) => {
    if (!active) return true;
    return confirm({
      title: 'Change the live price list?',
      message: `This list is active, so ${what} changes the price of orders placed from now on. Orders already placed keep the price they were given. To prepare a revision instead, use “New version”.`,
      confirmLabel: 'Change it',
      confirmingLabel: 'Saving…',
      tone: 'default',
      irreversible: false,
    });
  };

  const savePrice = async (row: ItemRow, raw: string) => {
    const price = Number(raw);
    if (!Number.isFinite(price) || price < 0) { toast.error('Enter a price of 0 or more'); return; }
    if (price === Number(row.base_price)) { setEditing(null); return; }
    if (!(await confirmActive('this price'))) return;
    setBusy(true);
    try {
      await api.updatePriceItem(id, row.id, { base_price: price }, active);
      toast.success(`${row.sku_name || row.sku_code || 'Price'} is now ${inr(price)}`);
      setEditing(null);
      await load();
    } catch (e: any) { toast.error(e?.message || 'Could not save'); }
    setBusy(false);
  };

  const removeRow = async (row: ItemRow) => {
    const ok = await confirm({
      title: `Take ${row.sku_name || row.sku_code || 'this product'} off the list?`,
      message: active
        ? 'The list is active, so reps will no longer be able to order this product until it is priced again.'
        : 'It can be added back by uploading a sheet.',
      confirmLabel: 'Remove',
      confirmingLabel: 'Removing…',
      tone: 'danger',
      irreversible: true,
    });
    if (!ok) return;
    setBusy(true);
    try { await api.removePriceItem(id, row.id, active); toast.success('Removed'); await load(); }
    catch (e: any) { toast.error(e?.message || 'Could not remove'); }
    setBusy(false);
  };

  const newVersion = async () => {
    const ok = await confirm({
      title: 'Create the next version of this price list?',
      message: 'Copies this list and all its prices as a draft. Edit the draft, then activate it — this list keeps pricing orders until you do.',
      confirmLabel: 'Create',
      confirmingLabel: 'Copying…',
      tone: 'default',
      irreversible: false,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r: any = await api.clonePriceList(id);
      const copy = r?.data || r;
      toast.success(`Version ${copy.version} created with ${copy.copied_items} price${copy.copied_items === 1 ? '' : 's'}`);
      window.location.href = `/dashboard/distribution/price-lists/${copy.id}`;
    } catch (e: any) { toast.error(e?.message || 'Could not copy'); setBusy(false); }
  };

  const activate = async () => {
    const ok = await confirm({
      title: 'Activate this version?',
      message: 'Any current active list for the same class and region is deactivated at the same moment.',
      confirmLabel: 'Activate',
      confirmingLabel: 'Activating…',
      tone: 'default',
      irreversible: false,
    });
    if (!ok) return;
    try { await api.activatePriceList(id); toast.success('Activated'); await load(); }
    catch (e: any) { toast.error(e?.message || 'Could not activate'); }
  };

  // ── Sheet download / upload, by product code ───────────────────────────────
  const exportCsv = () => {
    const lines = [SHEET_HEADERS.join(',')];
    for (const i of items) {
      lines.push([
        i.sku_code || '', String(i.base_price), String(i.min_qty ?? 1), i.max_qty == null ? '' : String(i.max_qty),
      ].map(csvCell).join(','));
    }
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url; a.download = `${(pl?.name || 'price-list').replace(/[^\w.-]+/g, '-')}-v${pl?.version ?? 1}.csv`;
    a.click(); URL.revokeObjectURL(url);
  };

  const onPickFile = (file: File | undefined) => {
    setSheetErr(null); setRejected(null); setSheet([]); setSheetFile('');
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const grid = parseCsv(String(reader.result || ''));
        if (grid.length < 2) { setSheetErr('File has no data rows.'); return; }
        const header = grid[0].map(h => h.trim().toLowerCase());
        const ci = (name: string) => header.indexOf(name);
        if (ci('base_price') === -1) { setSheetErr('CSV must have a “base_price” column. Download the current list for the right shape.'); return; }
        if (ci('sku_code') === -1 && ci('sku_id') === -1) { setSheetErr('CSV must have a “sku_code” column so each row names a product.'); return; }
        const rows: SheetRow[] = [];
        for (const cells of grid.slice(1)) {
          const at = (n: string) => { const k = ci(n); return k === -1 ? '' : (cells[k] ?? '').trim(); };
          const price = Number(at('base_price'));
          const code = at('sku_code'), skuId = at('sku_id');
          if ((!code && !skuId) || at('base_price') === '' || !Number.isFinite(price) || price < 0) continue;
          rows.push({
            ...(code ? { sku_code: code } : { sku_id: skuId }),
            base_price: price,
            ...(at('min_qty') ? { min_qty: parseInt(at('min_qty'), 10) } : {}),
            ...(at('max_qty') ? { max_qty: parseInt(at('max_qty'), 10) } : {}),
          });
        }
        if (!rows.length) { setSheetErr('No row had both a product and a valid price.'); return; }
        setSheet(rows); setSheetFile(file.name);
      } catch { setSheetErr('Could not read that file — make sure it is a CSV.'); }
    };
    reader.readAsText(file);
  };

  const upload = async () => {
    if (!(await confirmActive(`${sheet.length} price${sheet.length === 1 ? '' : 's'}`))) return;
    setBusy(true); setRejected(null);
    try {
      const r: any = await api.bulkAddPriceItems(id, sheet, active);
      const d = r?.data || r;
      toast.success(`${d.accepted} price${d.accepted === 1 ? '' : 's'} saved`);
      setRejected(d.rejected?.length ? d.rejected : null);
      setSheet([]); setSheetFile('');
      await load();
    } catch (e: any) { toast.error(e?.message || 'Upload failed'); }
    setBusy(false);
  };

  if (loading) return <div style={{ color: 'var(--text-dim)' }}>Loading…</div>;
  if (!pl) return <div style={{ color: 'var(--primary)' }}>Price list not found</div>;

  return (
    <div>
      <PageHeader
        title={pl.name}
        subtitle={`${pl.customer_class} · ${pl.region} · v${pl.version} · valid from ${fmtDate(pl.valid_from)}`}
        right={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <a href="/dashboard/distribution/price-lists" style={{ color: 'var(--text-dim)', fontSize: 13 }}>← All price lists</a>
            <Pill color={active ? 'green' : 'gray'}>{active ? 'active' : 'draft'}</Pill>
            <Btn variant="ghost" disabled={busy} onClick={newVersion} icon={<InlineIcon icon={Copy} />}>New version</Btn>
            {!active && <Btn onClick={activate} icon={<InlineIcon icon={CheckCircle2} />}>Activate</Btn>}
          </div>
        }
      />

      {active && (
        <div style={{ marginBottom: 18, fontSize: 12, color: 'var(--text-dim)', background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 8, padding: '10px 12px' }}>
          This list is <strong>pricing orders right now</strong>. Editing a price here changes what reps are quoted from this moment on; orders already placed keep the price they were given. To stage a revision instead, use <strong>New version</strong>.
        </div>
      )}

      <Card style={{ marginBottom: 22 }}>
        <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 8 }}><InlineIcon icon={Upload} size={16} style={{ color: 'var(--dim)' }} />Update prices from a sheet</div>
        <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 10 }}>
          <a onClick={exportCsv} style={{ color: 'var(--primary)', fontWeight: 700, cursor: 'pointer' }}>Download the current list</a>, change the prices, and upload it back.
          Columns: <code style={{ background: 'var(--s2)', padding: '1px 5px', borderRadius: 3 }}>sku_code, base_price, min_qty?, max_qty?</code>.
          A product already on the list is re-priced; one that is not is added. A code this organisation does not have is reported, not applied.
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <input type="file" accept=".csv,text/csv" onChange={(e) => onPickFile(e.target.files?.[0])} style={{ fontSize: 12, color: 'var(--text)' }} />
          {sheetFile && <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{sheetFile} · {sheet.length} row{sheet.length === 1 ? '' : 's'}</span>}
          {sheet.length > 0 && <Btn disabled={busy} onClick={upload}>{busy ? 'Saving…' : `Apply ${sheet.length} price${sheet.length === 1 ? '' : 's'}`}</Btn>}
          {!items.length && <Btn variant="ghost" onClick={exportCsv} icon={<InlineIcon icon={Download} />}>Empty template</Btn>}
        </div>
        {sheetErr && <div style={{ marginTop: 10, color: 'var(--primary)', fontSize: 12 }}>{sheetErr}</div>}
        {rejected && (
          <div style={{ marginTop: 12, maxHeight: 160, overflow: 'auto', background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 8, padding: 10 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--primary)', marginBottom: 4 }}>{rejected.length} row{rejected.length === 1 ? '' : 's'} not applied</div>
            {rejected.slice(0, 50).map((r, i) => (
              <div key={i} style={{ fontSize: 12, color: 'var(--text-dim)' }}>Row {r.row}{r.sku_code ? ` (${r.sku_code})` : ''}: {r.reason}</div>
            ))}
          </div>
        )}
      </Card>

      <Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12, gap: 12, flexWrap: 'wrap' }}>
          <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 8 }}><InlineIcon icon={Package} size={16} style={{ color: 'var(--dim)' }} />{items.length} priced product{items.length === 1 ? '' : 's'}</div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            {items.length > 10 && (
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search product or code…"
                style={{ background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 8, padding: '6px 10px', color: 'var(--text)', fontSize: 12, outline: 'none', minWidth: 200 }} />
            )}
            <a href="/dashboard/other-management/skus" style={{ color: 'var(--primary)', fontSize: 12, fontWeight: 700 }}>Manage products →</a>
          </div>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 620 }}>
            <thead><tr>
              <Th>Product</Th><Th>Code</Th>
              <Th style={{ textAlign: 'right' }}>Price</Th>
              <Th style={{ textAlign: 'right' }}>Min qty</Th>
              <Th style={{ textAlign: 'right' }}>Max qty</Th>
              <Th style={{ width: 48 }} />
            </tr></thead>
            <tbody>
              {shown.length ? shown.map((i) => (
                <tr key={i.id}>
                  <Td style={{ fontWeight: 700 }}>{i.sku_name || <span style={{ color: 'var(--text-dim)', fontWeight: 400 }}>Product no longer in the catalogue</span>}</Td>
                  <Td style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: 12, color: 'var(--text-dim)' }}>{i.sku_code || '—'}</Td>
                  <Td style={{ textAlign: 'right', fontWeight: 700 }}>
                    {editing?.itemId === i.id ? (
                      <input
                        autoFocus value={editing.price}
                        onChange={(e) => setEditing({ itemId: i.id, price: e.target.value })}
                        onBlur={() => savePrice(i, editing.price)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') savePrice(i, editing.price);
                          if (e.key === 'Escape') setEditing(null);
                        }}
                        style={{ width: 110, textAlign: 'right', background: 'var(--s2)', border: '1px solid var(--primary)', borderRadius: 6, padding: '4px 8px', color: 'var(--text)', fontSize: 13, outline: 'none' }}
                      />
                    ) : (
                      <span role="button" tabIndex={0} title="Click to change this price"
                        onClick={() => setEditing({ itemId: i.id, price: String(i.base_price) })}
                        onKeyDown={(e) => { if (e.key === 'Enter') setEditing({ itemId: i.id, price: String(i.base_price) }); }}
                        style={{ cursor: 'pointer', borderBottom: '1px dashed var(--border)' }}>{inr(i.base_price)}</span>
                    )}
                  </Td>
                  <Td style={{ textAlign: 'right', fontSize: 12 }}>{i.min_qty || 1}</Td>
                  <Td style={{ textAlign: 'right', fontSize: 12 }}>{i.max_qty ?? '∞'}</Td>
                  <Td style={{ textAlign: 'right', width: 48 }}>
                    <IconButton label={`Remove ${i.sku_name || i.sku_code || 'product'}`} onClick={() => removeRow(i)} style={{ color: 'var(--red)' }}>
                      <Trash2 size={16} strokeWidth={1.8} aria-hidden />
                    </IconButton>
                  </Td>
                </tr>
              )) : (
                <tr><Td colSpan={6 as any} style={{ color: 'var(--text-dim)', textAlign: 'center' }}>
                  {items.length ? 'No product matches that search.' : 'No prices yet — upload a sheet above.'}
                </Td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
