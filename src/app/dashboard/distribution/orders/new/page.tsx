'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import api, { OrderCatalogue, OrderCatalogueItem, OrderPreview, OrderCredit, OrderCustomLineInput } from '../../../../../lib/api';
import { Card, PageHeader, Pill, Btn, Th, Td, inr } from '../../../../../components/distribution/Atoms';
import StoreSelect from '../../../../../components/StoreSelect';
import { useDistributionNames } from '../../../../../lib/useDistributionNames';
import { AlertTriangle, Calculator, CheckCircle2, Package, Plus, ShoppingCart, Store, Trash2, Truck } from 'lucide-react';
import { IconTile, InlineIcon } from '../../../../../components/ui/PageIcon';
import { getStoredUser } from '../../../../../lib/auth';
import { isVanrakshakActive } from '../../../../../lib/clientFeatures';

// Order-booking cart (dashboard order entry). Picks an outlet, loads its priced
// catalogue, builds a cart with MOQ-enforced steppers, previews server-side
// pricing (discounts / schemes / tax), surfaces the outlet credit banner, and
// places the order (sending client_total for the anti-tamper check). Lives
// inside the existing distribution module — no new module id.

type CartMap = Record<string, number>; // sku_id -> qty

const fieldStyle: React.CSSProperties = {
  width: '100%', background: 'var(--s2)', border: '1px solid var(--border)',
  borderRadius: 8, padding: '8px 12px', color: 'var(--text)', fontSize: 13, outline: 'none',
};

// Snap a requested qty into the SKU's [min_qty, max_qty] window. Backend hard-
// blocks BELOW_MIN_QTY / ABOVE_MAX_QTY (409), so the cart is kept valid up front.
function clampQty(item: OrderCatalogueItem, requested: number): number {
  let v = Math.floor(Number(requested) || 0);
  if (v <= 0) return 0;
  if (item.min_qty != null && v < item.min_qty) v = item.min_qty;
  if (item.max_qty != null && v > item.max_qty) v = item.max_qty;
  return v;
}

type OrderMode = 'outlet' | 'dealer';
type Dealer = { id: string; name: string; code?: string | null };

// An ad-hoc custom line the operator types in (Vanrakshak). `id` is a local key.
type CustomLine = { id: string; product_name: string; qty: string; unit_price: string; gst_rate: string };
const newCustomLine = (): CustomLine =>
  ({ id: Math.random().toString(36).slice(2), product_name: '', qty: '1', unit_price: '', gst_rate: '0' });
// A custom line's GST-inclusive total (price × qty × (1 + gst/100)), matching the
// server's per-line GST on the manual price.
function customLineTotal(l: CustomLine): number {
  const qty = Math.max(0, Math.floor(Number(l.qty) || 0));
  const price = Math.max(0, Number(l.unit_price) || 0);
  const gst = Math.max(0, Number(l.gst_rate) || 0);
  return Math.round(price * qty * (1 + gst / 100) * 100) / 100;
}
const isCustomLineValid = (l: CustomLine): boolean =>
  l.product_name.trim().length > 0 && (Math.floor(Number(l.qty) || 0) > 0) && (Number(l.unit_price) || 0) >= 0 && l.unit_price.trim() !== '';

export default function NewOrderPage() {
  const router = useRouter();

  // Vanrakshak-only: custom/ad-hoc lines + typed dealers. Resolved after mount
  // (getStoredUser reads localStorage) to avoid an SSR hydration mismatch.
  const [isVan, setIsVan] = useState(false);
  useEffect(() => { setIsVan(isVanrakshakActive(getStoredUser())); }, []);

  // Typed dealer (custom): the operator types a dealer name instead of picking a
  // distributor. Sent as `dealer_name`; the backend reuses/creates the dealer.
  const [useTypedDealer, setUseTypedDealer] = useState(false);
  const [dealerName, setDealerName] = useState('');

  // Ad-hoc custom lines (typed product + manual price + qty + GST%).
  const [customLines, setCustomLines] = useState<CustomLine[]>([]);

  // Order target: an outlet (beat/retail model) or a dealer/distributor
  // (dealer-direct model, e.g. Solar Seeds — the dealer IS the customer).
  //
  // The screen OPENS on whichever target the tenant actually sells through: a tenant
  // that has dealers but no outlets is dealer-direct, and opening on Outlet there just
  // shows an empty picker and a dead end. That is derived below from the tenant's own
  // data, not from a hard-coded client id, so every outlet-using tenant is untouched.
  const [mode, setMode] = useState<OrderMode>('outlet');
  // Set as soon as the operator picks a mode, so the derived default never overrides them.
  const modePicked = useRef(false);

  const [outletId, setOutletId] = useState('');
  const [outletLabel, setOutletLabel] = useState('');

  // Dealer-direct: the chosen distributor and the list to pick from.
  const [distributorId, setDistributorId] = useState('');
  const [dealers, setDealers] = useState<Dealer[]>([]);
  const [dealersLoading, setDealersLoading] = useState(false);

  // The active target id, whichever mode is on.
  const targetId = mode === 'outlet' ? outletId : distributorId;

  // Assign the order to a field user (the rep who will fulfil/collect). Optional;
  // when left blank the order books under the creating admin. The field user
  // gets an "order assigned" push and sees it in their app's My Orders.
  const [salesmanId, setSalesmanId] = useState('');
  const { salesmen } = useDistributionNames({ salesmen: true });

  const [catalogue, setCatalogue] = useState<OrderCatalogue | null>(null);
  const [catLoading, setCatLoading] = useState(false);
  const [catErr, setCatErr] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartMap>({});
  const [warns, setWarns] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState('');

  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewErr, setPreviewErr] = useState<string | null>(null);

  const [placing, setPlacing] = useState(false);
  const [placeErr, setPlaceErr] = useState<string | null>(null);

  // sku_id -> catalogue item, so cart lines render even when the search hides the row.
  const itemMap = useMemo(() => {
    const m = new Map<string, OrderCatalogueItem>();
    (catalogue?.items || []).forEach((it) => m.set(it.sku_id, it));
    return m;
  }, [catalogue]);

  const loadCatalogue = useCallback(async (m: OrderMode, id: string) => {
    setCatLoading(true); setCatErr(null); setCatalogue(null);
    setCart({}); setWarns({}); setPreview(null); setPreviewErr(null); setPlaceErr(null);
    try {
      const r = m === 'dealer'
        ? await api.getOrderCatalogueByDistributor(id)
        : await api.getOrderCatalogue(id);
      setCatalogue(r?.data ?? (r as unknown as OrderCatalogue));
    } catch (e: any) {
      setCatErr(e?.message || 'Failed to load catalogue');
    }
    setCatLoading(false);
  }, []);

  // Refetch the catalogue whenever the picked target (outlet or dealer) changes.
  useEffect(() => { if (targetId) loadCatalogue(mode, targetId); }, [mode, targetId, loadCatalogue]);

  // Load the dealer list on mount (not lazily on first switch), because the opening mode
  // is derived from it. Both probes are allSettled: a tenant without the distribution
  // package can 403 on one of them, and that must not blank the other or the page.
  useEffect(() => {
    let cancelled = false;
    setDealersLoading(true);
    const asList = (v: any): any[] => (
      Array.isArray(v?.data) ? v.data
        : Array.isArray(v?.data?.data) ? v.data.data
        : Array.isArray(v) ? v : []
    );
    Promise.allSettled([
      api.getDistributors({ limit: '500', is_active: 'true' }),
      api.getStores(),
    ])
      .then(([dealerRes, outletRes]) => {
        if (cancelled) return;
        const dealerRows = dealerRes.status === 'fulfilled' ? asList(dealerRes.value) : [];
        const outletRows = outletRes.status === 'fulfilled' ? asList(outletRes.value) : [];
        setDealers(dealerRows.map((d) => ({ id: d.id, name: d.name, code: d.code })));
        // Dealer-direct tenant: it has dealers and no outlets at all. Only then do we move
        // off the Outlet default — and never over a mode the operator already chose.
        if (!modePicked.current && dealerRows.length > 0 && outletRows.length === 0) {
          setMode('dealer');
        }
      })
      .finally(() => { if (!cancelled) setDealersLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const onOutletChange = (id: string, label: string) => {
    setOutletId(id);
    setOutletLabel(label);
  };

  const switchMode = (m: OrderMode) => {
    modePicked.current = true;
    if (m === mode) return;
    setMode(m);
    // Clear the other target + cart so we never place against a stale id.
    setOutletId(''); setOutletLabel(''); setDistributorId('');
    setUseTypedDealer(false); setDealerName('');
    setCatalogue(null); setCart({}); setWarns({});
    setPreview(null); setPreviewErr(null); setPlaceErr(null); setCatErr(null);
  };

  // Any cart mutation invalidates the last server preview so the totals / credit
  // shown are never stale, and Place (which sends the previewed grand_total as
  // client_total) can't fire against a changed cart.
  const setQty = (item: OrderCatalogueItem, requested: number) => {
    const clamped = clampQty(item, requested);
    setCart((c) => {
      const next = { ...c };
      if (clamped <= 0) delete next[item.sku_id];
      else next[item.sku_id] = clamped;
      return next;
    });
    setWarns((w) => {
      const next = { ...w };
      if (clamped > 0 && item.max_qty != null && clamped === item.max_qty && requested > item.max_qty) {
        next[item.sku_id] = `Max ${item.max_qty} ${item.uom}`;
      } else if (clamped > 0 && item.min_qty != null && clamped === item.min_qty && requested < item.min_qty) {
        next[item.sku_id] = `Min ${item.min_qty} ${item.uom}`;
      } else {
        delete next[item.sku_id];
      }
      return next;
    });
    setPreview(null); setPreviewErr(null); setPlaceErr(null);
  };

  const addToCart = (item: OrderCatalogueItem) => setQty(item, item.min_qty ?? 1);
  const inc = (item: OrderCatalogueItem) => setQty(item, (cart[item.sku_id] || 0) + 1);
  const dec = (item: OrderCatalogueItem) => {
    const cur = cart[item.sku_id] || 0;
    const floor = item.min_qty ?? 1;
    // Stepping below the MOQ removes the line rather than snapping back up to min.
    setQty(item, cur - 1 < floor ? 0 : cur - 1);
  };

  const cartCount = Object.keys(cart).length;
  const cartQtyTotal = Object.values(cart).reduce((s, q) => s + q, 0);
  // Pre-preview estimate from base_price (authoritative pricing comes from Preview).
  const estSubtotal = Object.entries(cart).reduce((s, [sku, q]) => {
    const it = itemMap.get(sku);
    return s + (it ? it.base_price * q : 0);
  }, 0);

  // Custom lines: the valid ones + their GST-inclusive total.
  const validCustom = useMemo(() => customLines.filter(isCustomLineValid), [customLines]);
  const customTotal = useMemo(() => validCustom.reduce((s, l) => s + customLineTotal(l), 0), [validCustom]);
  const customPayload: OrderCustomLineInput[] = validCustom.map((l) => ({
    product_name: l.product_name.trim(),
    qty: Math.floor(Number(l.qty) || 0),
    unit_price: Number(l.unit_price) || 0,
    gst_rate: Number(l.gst_rate) || 0,
  }));

  // A dealer was typed (custom): no distributor id, send dealer_name instead.
  const typedDealerActive = isVan && mode === 'dealer' && useTypedDealer && dealerName.trim().length > 0;
  // Is a dealer/outlet chosen at all (picked id OR a typed dealer name)?
  const hasTarget = Boolean(targetId) || typedDealerActive;

  const cartBody = () => ({
    ...(typedDealerActive
      ? { dealer_name: dealerName.trim() }
      : mode === 'dealer' ? { distributor_id: distributorId } : { outlet_id: outletId }),
    salesman_id: salesmanId || undefined,
    items: Object.entries(cart).map(([sku_id, qty]) => {
      const it = itemMap.get(sku_id);
      return { sku_id, qty, uom: it?.uom };
    }),
    ...(customPayload.length ? { custom_items: customPayload } : {}),
    notes: notes.trim() || undefined,
  });

  const doPreview = async () => {
    // Preview prices CATALOGUE items only; custom lines are priced client-side.
    if (!targetId || !cartCount) return;
    setPreviewing(true); setPreviewErr(null); setPlaceErr(null);
    try {
      // Send only the catalogue cart to preview (no custom_items / dealer_name).
      const r = await api.previewDistOrder({
        ...(mode === 'dealer' ? { distributor_id: distributorId } : { outlet_id: outletId }),
        salesman_id: salesmanId || undefined,
        items: Object.entries(cart).map(([sku_id, qty]) => ({ sku_id, qty, uom: itemMap.get(sku_id)?.uom })),
      });
      setPreview(r?.data ?? (r as unknown as OrderPreview));
    } catch (e: any) {
      setPreviewErr(e?.message || 'Preview failed');
    }
    setPreviewing(false);
  };

  const doPlace = async () => {
    // Need a dealer/outlet and at least one line. If there are catalogue items,
    // a server preview must have run (its grand_total is the anti-tamper figure).
    if (!hasTarget) return;
    if (!cartCount && !customPayload.length) return;
    if (cartCount && !preview) return;
    setPlacing(true); setPlaceErr(null);
    try {
      const catalogueTotal = cartCount ? (preview?.totals.grand_total ?? 0) : 0;
      const client_total = Math.round((catalogueTotal + customTotal) * 100) / 100;
      const r = await api.createDistOrder({ ...cartBody(), client_total });
      const order = (r?.data ?? r) as any;
      if (order?.id) router.push(`/dashboard/distribution/orders/${order.id}`);
      else router.push('/dashboard/distribution/orders');
    } catch (e: any) {
      setPlaceErr(e?.message || 'Could not place order');
      setPlacing(false);
    }
  };

  const updateCustom = (id: string, patch: Partial<CustomLine>) => {
    setCustomLines((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l)));
    setPlaceErr(null);
  };
  const addCustom = () => setCustomLines((ls) => [...ls, newCustomLine()]);
  const removeCustom = (id: string) => setCustomLines((ls) => ls.filter((l) => l.id !== id));

  // Group the (searched) catalogue by category for the browse list.
  const grouped = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = (catalogue?.items || []).filter((it) =>
      !q || [it.sku_name, it.sku_code, it.category].some((f) => (f || '').toLowerCase().includes(q)));
    const map = new Map<string, OrderCatalogueItem[]>();
    rows.forEach((it) => {
      const k = it.category || 'Uncategorised';
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(it);
    });
    return Array.from(map.entries());
  }, [catalogue, search]);

  // Credit: prefer the preview (real order value) over the catalogue (value 0).
  const credit: OrderCredit | null = preview?.credit || catalogue?.credit || null;

  return (
    <div>
      <PageHeader
        title="New order"
        subtitle="Pick an outlet or a dealer, build the cart, preview pricing, and place"
        right={<a href="/dashboard/distribution/orders" style={{ color: 'var(--text-dim)', fontSize: 13 }}>← All orders</a>}
      />

      <Card style={{ marginBottom: 22 }}>
        {/* Order target mode: an outlet (beat/retail) or a dealer (dealer-direct). */}
        <div style={{ display: 'inline-flex', gap: 4, background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 10, padding: 4, marginBottom: 14 }}>
          {(['outlet', 'dealer'] as OrderMode[]).map((m) => (
            <button
              key={m}
              onClick={() => switchMode(m)}
              style={{
                border: 'none', cursor: 'pointer', borderRadius: 7, padding: '6px 16px', fontSize: 13, fontWeight: 700,
                background: mode === m ? 'var(--primary)' : 'transparent',
                color: mode === m ? '#fff' : 'var(--text-dim)',
                display: 'inline-flex', alignItems: 'center', gap: 6,
              }}
            >
              <InlineIcon icon={m === 'outlet' ? Store : Truck} size={14} />
              {m === 'outlet' ? 'Outlet' : 'Dealer'}
            </button>
          ))}
        </div>

        {mode === 'outlet' ? (
          <>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.5 }}>Outlet</div>
            <StoreSelect value={outletId} onChange={onOutletChange} placeholder="Select an outlet to load its catalogue…" />
          </>
        ) : (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <div style={{ fontSize: 11, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: 0.5 }}>Dealer</div>
              {isVan && (
                <button
                  onClick={() => { setUseTypedDealer((v) => !v); setDistributorId(''); setCart({}); setWarns({}); setCatalogue(null); setPreview(null); setPreviewErr(null); setCatErr(null); setPlaceErr(null); }}
                  style={{ border: 'none', background: 'transparent', color: 'var(--primary)', cursor: 'pointer', fontSize: 12, fontWeight: 700 }}
                >
                  {useTypedDealer ? 'Pick existing dealer' : '+ Type a new dealer'}
                </button>
              )}
            </div>
            {isVan && useTypedDealer ? (
              <>
                <input
                  value={dealerName}
                  onChange={(e) => { setDealerName(e.target.value); setPlaceErr(null); }}
                  placeholder="Type the dealer's name…"
                  style={fieldStyle}
                />
                <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>
                  A new dealer of this name is created (or an existing one reused). Add custom items below — the catalogue needs a saved dealer.
                </div>
              </>
            ) : (
              <>
                <select
                  value={distributorId}
                  onChange={(e) => setDistributorId(e.target.value)}
                  style={fieldStyle}
                  disabled={dealersLoading}
                >
                  <option value="">{dealersLoading ? 'Loading dealers…' : 'Select a dealer to load its catalogue…'}</option>
                  {dealers.map((d) => (
                    <option key={d.id} value={d.id}>{d.name}{d.code ? ` · ${d.code}` : ''}</option>
                  ))}
                </select>
                {!dealersLoading && !dealers.length && (
                  <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>No active dealers found.</div>
                )}
              </>
            )}
          </>
        )}

        <div style={{ fontSize: 11, color: 'var(--text-dim)', margin: '14px 0 6px', textTransform: 'uppercase', letterSpacing: 0.5 }}>Assign to field user</div>
        <select value={salesmanId} onChange={(e) => setSalesmanId(e.target.value)} style={fieldStyle}>
          <option value="">— Unassigned (books under me) —</option>
          {salesmen.map((s) => (
            <option key={s.id} value={s.id}>{s.name}{s.active === false ? ' (inactive)' : ''}</option>
          ))}
        </select>
        <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>
          The assigned field user gets a notification and sees the order in their app.
        </div>

        {catalogue && (
          <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', fontSize: 12, color: 'var(--text-dim)' }}>
            {catalogue.customer_class && <Pill color="blue">{catalogue.customer_class}</Pill>}
            {catalogue.price_list_version != null && <span>Price list v{catalogue.price_list_version}</span>}
            <span>· {catalogue.items.length} SKU{catalogue.items.length === 1 ? '' : 's'}</span>
          </div>
        )}
      </Card>

      {credit && <CreditBanner credit={credit} />}

      {!hasTarget ? (
        <Card><div style={{ color: 'var(--text-dim)', textAlign: 'center', padding: 20, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}><IconTile icon={mode === 'dealer' ? Truck : Store} size={40} iconSize={20} />{mode === 'dealer' ? 'Select or type a dealer to begin.' : 'Select an outlet to begin.'}</div></Card>
      ) : (
        <div style={{ display: 'flex', gap: 22, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          {/* Catalogue (only for a saved dealer/outlet; a typed dealer has none) */}
          {targetId && (
          <div style={{ flex: '2 1 460px', minWidth: 0 }}>
            <Card>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
                <div style={{ fontWeight: 700, fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}><InlineIcon icon={Package} size={16} style={{ color: 'var(--dim)' }} />Catalogue</div>
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search SKU / code / category" style={{ ...fieldStyle, flex: 1, minWidth: 180, width: 'auto' }} />
              </div>

              {catLoading ? (
                <div style={{ color: 'var(--text-dim)', padding: 16 }}>Loading catalogue…</div>
              ) : catErr ? (
                <div style={{ color: 'var(--primary)', padding: 16 }}>{catErr}</div>
              ) : !catalogue?.items.length ? (
                <div style={{ color: 'var(--text-dim)', padding: 16 }}>No orderable SKUs on this {mode === 'dealer' ? 'dealer' : 'outlet'}&apos;s active price list.</div>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead><tr>
                      <Th>SKU</Th>
                      <Th style={{ textAlign: 'right' }}>MRP</Th>
                      <Th style={{ textAlign: 'right' }}>Price</Th>
                      <Th>MOQ</Th>
                      <Th style={{ textAlign: 'right' }}>Qty</Th>
                    </tr></thead>
                    <tbody>
                      {grouped.map(([cat, rows]) => (
                        <FragmentGroup key={cat} cat={cat} count={rows.length}>
                          {rows.map((it) => {
                            const qty = cart[it.sku_id] || 0;
                            return (
                              <tr key={it.sku_id}>
                                <Td>
                                  <div style={{ fontWeight: 700 }}>{it.sku_name || it.sku_id.slice(0, 8) + '…'}</div>
                                  <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>{it.sku_code || '—'} · {it.uom} · GST {it.gst_rate}%</div>
                                </Td>
                                <Td style={{ textAlign: 'right', color: 'var(--text-dim)' }}>{inr(it.mrp)}</Td>
                                <Td style={{ textAlign: 'right', fontWeight: 700 }}>{inr(it.base_price)}</Td>
                                <Td style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                                  {it.min_qty != null || it.max_qty != null
                                    ? `${it.min_qty != null ? `min ${it.min_qty}` : ''}${it.min_qty != null && it.max_qty != null ? ' · ' : ''}${it.max_qty != null ? `max ${it.max_qty}` : ''}`
                                    : '—'}
                                </Td>
                                <Td style={{ textAlign: 'right' }}>
                                  {qty > 0 ? (
                                    <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
                                      <Stepper item={it} qty={qty} onInc={() => inc(it)} onDec={() => dec(it)} onSet={(v) => setQty(it, v)} />
                                      {warns[it.sku_id] && <span style={{ fontSize: 10, color: '#F59E0B' }}>{warns[it.sku_id]}</span>}
                                    </div>
                                  ) : (
                                    <Btn variant="ghost" onClick={() => addToCart(it)}>Add</Btn>
                                  )}
                                </Td>
                              </tr>
                            );
                          })}
                        </FragmentGroup>
                      ))}
                      {!grouped.length && <tr><Td colSpan={5 as any} style={{ textAlign: 'center', color: 'var(--text-dim)' }}>No SKUs match.</Td></tr>}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
          )}

          {/* Cart + custom items + preview */}
          <div style={{ flex: '1 1 340px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
            {targetId && (
            <Card>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <div style={{ fontWeight: 700, fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}><InlineIcon icon={ShoppingCart} size={16} style={{ color: 'var(--dim)' }} />Cart</div>
                <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{cartCount} line{cartCount === 1 ? '' : 's'} · {cartQtyTotal} units</span>
              </div>

              {!cartCount ? (
                <div style={{ color: 'var(--text-dim)', fontSize: 13, padding: '6px 0' }}>Add SKUs from the catalogue.</div>
              ) : (
                <>
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <tbody>
                      {Object.entries(cart).map(([sku, qty]) => {
                        const it = itemMap.get(sku);
                        if (!it) return null;
                        return (
                          <tr key={sku}>
                            <Td style={{ borderBottom: 'none', padding: '6px 0' }}>
                              <div style={{ fontWeight: 600, fontSize: 13 }}>{it.sku_name || sku.slice(0, 8) + '…'}</div>
                              <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>{qty} {it.uom} × {inr(it.base_price)}</div>
                            </Td>
                            <Td style={{ borderBottom: 'none', padding: '6px 0', textAlign: 'right', whiteSpace: 'nowrap' }}>
                              <Stepper item={it} qty={qty} onInc={() => inc(it)} onDec={() => dec(it)} onSet={(v) => setQty(it, v)} />
                            </Td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <div style={{ borderTop: '1px solid var(--border)', marginTop: 10, paddingTop: 10, display: 'flex', justifyContent: 'space-between', fontSize: 13, color: 'var(--text-dim)' }}>
                    <span>Estimated subtotal</span>
                    <span style={{ color: 'var(--text)', fontFamily: 'JetBrains Mono, monospace' }}>{inr(estSubtotal)}</span>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>Preview for discounts, schemes &amp; tax.</div>

                  <div style={{ marginTop: 14 }}>
                    <Btn variant="ghost" onClick={doPreview} disabled={previewing || !cartCount}>{previewing ? 'Pricing…' : (preview ? 'Re-price' : 'Preview pricing')}</Btn>
                  </div>
                  {previewErr && <div style={{ color: 'var(--primary)', fontSize: 12, marginTop: 8 }}>{previewErr}</div>}
                </>
              )}
            </Card>
            )}

            {/* Custom / ad-hoc lines — typed product + manual price + GST (Vanrakshak). */}
            {isVan && (
              <Card>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <div style={{ fontWeight: 700, fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}><InlineIcon icon={Package} size={16} style={{ color: 'var(--dim)' }} />Custom items</div>
                  <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{validCustom.length} line{validCustom.length === 1 ? '' : 's'}</span>
                </div>
                {customLines.length === 0 ? (
                  <div style={{ color: 'var(--text-dim)', fontSize: 13, padding: '2px 0 10px' }}>Add a product that isn&apos;t in the catalogue — type its name, quantity, price &amp; GST%.</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {customLines.map((l) => (
                      <div key={l.id} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 10 }}>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                          <input value={l.product_name} onChange={(e) => updateCustom(l.id, { product_name: e.target.value })} placeholder="Product name" style={{ ...fieldStyle, flex: 1 }} />
                          <button onClick={() => removeCustom(l.id)} aria-label="remove" style={{ border: '1px solid var(--border)', background: 'var(--s2)', color: 'var(--primary)', borderRadius: 8, width: 32, height: 32, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><InlineIcon icon={Trash2} size={14} /></button>
                        </div>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <label style={{ flex: 1, fontSize: 10, color: 'var(--text-dim)' }}>Qty
                            <input value={l.qty} onChange={(e) => updateCustom(l.id, { qty: e.target.value.replace(/[^0-9]/g, '') })} inputMode="numeric" style={{ ...fieldStyle, marginTop: 2 }} />
                          </label>
                          <label style={{ flex: 1, fontSize: 10, color: 'var(--text-dim)' }}>Unit price ₹
                            <input value={l.unit_price} onChange={(e) => updateCustom(l.id, { unit_price: e.target.value.replace(/[^0-9.]/g, '') })} inputMode="decimal" style={{ ...fieldStyle, marginTop: 2 }} />
                          </label>
                          <label style={{ flex: 1, fontSize: 10, color: 'var(--text-dim)' }}>GST %
                            <input value={l.gst_rate} onChange={(e) => updateCustom(l.id, { gst_rate: e.target.value.replace(/[^0-9.]/g, '') })} inputMode="decimal" style={{ ...fieldStyle, marginTop: 2 }} />
                          </label>
                        </div>
                        <div style={{ textAlign: 'right', marginTop: 6, fontSize: 12, color: 'var(--text-dim)' }}>
                          Line total <b style={{ color: 'var(--text)', fontFamily: 'JetBrains Mono, monospace' }}>{inr(customLineTotal(l))}</b>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <div style={{ marginTop: 10 }}>
                  <Btn variant="ghost" onClick={addCustom} icon={<InlineIcon icon={Plus} />}>Add custom item</Btn>
                </div>
                {!!validCustom.length && (
                  <div style={{ borderTop: '1px solid var(--border)', marginTop: 10, paddingTop: 10, display: 'flex', justifyContent: 'space-between', fontSize: 13, color: 'var(--text-dim)' }}>
                    <span>Custom items total (incl. GST)</span>
                    <span style={{ color: 'var(--text)', fontFamily: 'JetBrains Mono, monospace' }}>{inr(customTotal)}</span>
                  </div>
                )}
              </Card>
            )}

            {/* Order summary + Place — handles catalogue, custom, or both. */}
            <Card>
              <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8 }}><InlineIcon icon={ShoppingCart} size={16} style={{ color: 'var(--dim)' }} />Place order</div>
              <div style={{ marginBottom: 10 }}>
                <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: 0.5 }}>Notes</div>
                <input value={notes} onChange={(e) => { setNotes(e.target.value); }} placeholder="Optional order notes" style={fieldStyle} />
              </div>
              {cartCount > 0 && <TotalRow k="Catalogue (previewed)" v={preview ? inr(preview.totals.grand_total) : '— preview —'} />}
              {validCustom.length > 0 && <TotalRow k="Custom items (incl. GST)" v={inr(customTotal)} />}
              <div style={{ borderTop: '1px solid var(--border)', marginTop: 8, paddingTop: 8, display: 'flex', justifyContent: 'space-between', fontWeight: 800, fontSize: 16 }}>
                <span>Grand total</span><span>{inr((cartCount ? (preview?.totals.grand_total ?? 0) : 0) + customTotal)}</span>
              </div>
              <div style={{ marginTop: 14 }}>
                <Btn
                  onClick={doPlace}
                  disabled={placing || !hasTarget || (!cartCount && !validCustom.length) || (cartCount > 0 && !preview)}
                  icon={<InlineIcon icon={ShoppingCart} />}
                >{placing ? 'Placing…' : 'Place order'}</Btn>
              </div>
              {cartCount > 0 && !preview && <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 6 }}>Preview the catalogue cart to enable placing.</div>}
              {placeErr && <div style={{ color: 'var(--primary)', fontSize: 12, marginTop: 8 }}>{placeErr}</div>}
            </Card>

            {preview && (
              <Card>
                <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8 }}><InlineIcon icon={Calculator} size={16} style={{ color: 'var(--dim)' }} />Priced preview</div>
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead><tr>
                      <Th>SKU</Th>
                      <Th style={{ textAlign: 'right' }}>Qty</Th>
                      <Th style={{ textAlign: 'right' }}>Unit</Th>
                      <Th style={{ textAlign: 'right' }}>Disc</Th>
                      <Th style={{ textAlign: 'right' }}>Total</Th>
                    </tr></thead>
                    <tbody>
                      {preview.lines.map((l, i) => (
                        <tr key={`${l.sku_id}-${l.line_no ?? i}`}>
                          <Td>
                            <div style={{ fontWeight: 600, fontSize: 12 }}>{l.sku_name || l.sku_id.slice(0, 8) + '…'}</div>
                            {l.is_free_good && <Pill color="amber">FREE</Pill>}
                          </Td>
                          <Td style={{ textAlign: 'right' }}>{l.qty} {l.uom}</Td>
                          <Td style={{ textAlign: 'right' }}>{inr(l.unit_price)}</Td>
                          <Td style={{ textAlign: 'right', color: l.discount_amt ? 'var(--green)' : 'var(--text-dim)' }}>
                            {l.discount_amt ? `- ${inr(l.discount_amt)}` : '—'}
                            {l.discount_pct ? <div style={{ fontSize: 10, color: 'var(--text-dim)' }}>{l.discount_pct}%</div> : null}
                          </Td>
                          <Td style={{ textAlign: 'right', fontWeight: 700 }}>{inr(l.total)}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div style={{ marginTop: 12 }}>
                  <TotalRow k="Subtotal" v={inr(preview.totals.subtotal)} />
                  <TotalRow k="Discount" v={`- ${inr(preview.totals.discount_total)}`} />
                  {!!preview.scheme_total && <TotalRow k="Scheme" v={`- ${inr(preview.scheme_total)}`} />}
                  <TotalRow k="Taxable" v={inr(preview.totals.taxable_value)} />
                  {preview.intra_state ? (
                    <>
                      <TotalRow k="CGST" v={inr(preview.totals.cgst)} />
                      <TotalRow k="SGST" v={inr(preview.totals.sgst)} />
                    </>
                  ) : (
                    <TotalRow k="IGST" v={inr(preview.totals.igst)} />
                  )}
                  {!!preview.totals.cess && <TotalRow k="Cess" v={inr(preview.totals.cess)} />}
                  {!!preview.totals.round_off && <TotalRow k="Round off" v={inr(preview.totals.round_off)} />}
                  <div style={{ borderTop: '1px solid var(--border)', marginTop: 8, paddingTop: 8, display: 'flex', justifyContent: 'space-between', fontWeight: 800, fontSize: 16 }}>
                    <span>Grand total</span><span>{inr(preview.totals.grand_total)}</span>
                  </div>
                </div>
                {preview.applied_schemes?.length ? (
                  <div style={{ marginTop: 10, fontSize: 11, color: 'var(--text-dim)' }}>{preview.applied_schemes.length} scheme(s) applied</div>
                ) : null}
              </Card>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// Category header + its rows (a table body fragment).
function FragmentGroup({ cat, count, children }: { cat: string; count: number; children: React.ReactNode }) {
  return (
    <>
      <tr>
        <Td colSpan={5 as any} style={{ background: 'var(--s2)', fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, color: 'var(--text-dim)', fontWeight: 700 }}>
          {cat} · {count}
        </Td>
      </tr>
      {children}
    </>
  );
}

function Stepper({ item, qty, onInc, onDec, onSet }: { item: OrderCatalogueItem; qty: number; onInc: () => void; onDec: () => void; onSet: (v: number) => void }) {
  const atMax = item.max_qty != null && qty >= item.max_qty;
  const btn: React.CSSProperties = {
    width: 26, height: 26, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--s2)',
    color: 'var(--text)', fontSize: 15, fontWeight: 700, cursor: 'pointer', lineHeight: 1,
  };
  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <button style={btn} onClick={onDec} aria-label="decrease">−</button>
      <input
        value={qty}
        onChange={(e) => onSet(parseInt(e.target.value.replace(/[^0-9]/g, ''), 10) || 0)}
        inputMode="numeric"
        style={{ width: 46, textAlign: 'center', background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 8, padding: '4px 6px', color: 'var(--text)', fontSize: 13 }}
      />
      <button style={{ ...btn, opacity: atMax ? 0.4 : 1, cursor: atMax ? 'not-allowed' : 'pointer' }} onClick={atMax ? undefined : onInc} aria-label="increase">+</button>
    </div>
  );
}

function TotalRow({ k, v }: { k: string; v: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '4px 0', color: 'var(--text-dim)' }}>
      <span>{k}</span>
      <span style={{ color: 'var(--text)', fontFamily: 'JetBrains Mono, monospace' }}>{v}</span>
    </div>
  );
}

// Credit banner driven by credit.status: ok = subtle green, warning = amber,
// exceeded = red, na = hidden. Never hard-blocks placement (backend allows it).
function CreditBanner({ credit }: { credit: OrderCredit }) {
  if (credit.status === 'na') return null;
  const theme = {
    ok:       { bg: 'rgba(34,197,94,0.10)',  br: 'rgba(34,197,94,0.35)',  fg: 'var(--green)' },
    warning:  { bg: 'rgba(245,158,11,0.10)', br: 'rgba(245,158,11,0.40)', fg: '#F59E0B' },
    exceeded: { bg: 'rgba(224,30,44,0.10)',  br: 'rgba(224,30,44,0.40)',  fg: 'var(--primary)' },
  }[credit.status];
  const headline =
    credit.status === 'exceeded'
      ? `Over credit limit by ${inr(Math.max(0, credit.projected_balance - (credit.credit_limit ?? 0)))}`
      : credit.status === 'warning'
        ? `Nearing credit limit — ${inr(credit.available ?? 0)} left`
        : 'Within credit limit';
  return (
    <div style={{ background: theme.bg, border: `1px solid ${theme.br}`, borderRadius: 12, padding: '12px 16px', marginBottom: 22 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ fontWeight: 700, color: theme.fg, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <InlineIcon icon={credit.status === 'ok' ? CheckCircle2 : AlertTriangle} size={16} />
          {headline}
          {credit.utilization_pct != null && <span style={{ fontWeight: 500, color: 'var(--text-dim)', marginLeft: 8, fontSize: 12 }}>{credit.utilization_pct}% utilised</span>}
        </div>
        <div style={{ display: 'flex', gap: 16, fontSize: 12, color: 'var(--text-dim)', flexWrap: 'wrap' }}>
          <span>Limit <b style={{ color: 'var(--text)' }}>{inr(credit.credit_limit ?? 0)}</b></span>
          <span>Current <b style={{ color: 'var(--text)' }}>{inr(credit.current_balance)}</b></span>
          <span>Projected <b style={{ color: 'var(--text)' }}>{inr(credit.projected_balance)}</b></span>
        </div>
      </div>
    </div>
  );
}
