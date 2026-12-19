'use client';
/**
 * CRM Settings → Incentive Plans.
 *
 * Where an admin sets the daily unit-slab rates. The thing this page exists to
 * make safe is that **a version already in effect is history**: a day's
 * incentive is derived on read from the version in force on that date, so
 * editing live rates would re-price days reps have already been shown. So the
 * page is built around versions rather than around one editable form —
 *
 *   - a version dated in the future is freely editable, and labelled "Scheduled";
 *   - the one today resolves to is labelled "In effect" and opens read-only,
 *     with "Change rates from a date" as the obvious action;
 *   - editing a live version at all requires ticking a confirmation that says
 *     plainly which day the change reaches back to.
 *
 * The editor shows a live payout preview, because a retrospective slab table is
 * genuinely hard to read: at 5 packages the rate is ₹800 and the day pays
 * ₹4,000, not 4×₹500 + ₹800. Seeing the column of totals is the only way an
 * admin can sanity-check rates before reps are paid on them.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../../../../lib/api';
import { crmProducts } from '../../../../../lib/crmApi';
import { useClient } from '../../../../../context/ClientContext';
import { usePageTitle } from '../../../../../lib/pageTitle';
import { Badge, Button, Card, EmptyState, Field, Input, PageHeader, Select, T, useIsCompact, IconButton } from '../../../../../components/ui';
import { Eye, Pencil, Trash2 } from 'lucide-react';

interface Slab { minQty: number; maxQty: number | null; ratePerUnit: number }
interface Version {
  id: string;
  name: string;
  kind: 'direct' | 'referral';
  product_id: string | null;
  unit_label: string;
  slabs: Slab[];
  eligible_scopes: string[] | null;
  effective_from: string;
  in_effect?: boolean;
  is_current?: boolean;
  client_id: string | null;
}
interface Product { id: string; name: string }

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

function istToday(): string {
  return new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
}
function istPlusDays(n: number): string {
  return new Date(Date.now() + 330 * 60000 + n * 86400000).toISOString().slice(0, 10);
}

/**
 * The rate a quantity earns — a mirror of the server's `rateFor`
 * (`services/incentive/slabEngine.ts`), which stays the authority. Kept local
 * so the preview updates as the admin types rather than per keystroke over the
 * network. Same rule: inclusive bounds, highest matching rate wins.
 */
function rateFor(qty: number, slabs: Slab[]): number {
  if (!Number.isFinite(qty) || qty <= 0) return 0;
  let rate = 0;
  for (const s of slabs) {
    const max = s.maxQty == null ? Infinity : s.maxQty;
    if (qty < s.minQty || qty > max) continue;
    if (s.ratePerUnit > rate) rate = s.ratePerUnit;
  }
  return rate;
}

/** The same checks the server runs, so the admin sees them before saving. */
function slabProblem(slabs: Slab[]): string | null {
  if (!slabs.length) return 'Add at least one slab.';
  const rows = [...slabs].sort((a, b) => a.minQty - b.minQty);
  for (const s of rows) {
    if (!Number.isInteger(s.minQty) || s.minQty < 1) return 'Every slab must start at a whole number of 1 or more.';
    if (s.maxQty != null && !Number.isInteger(s.maxQty)) return 'An upper limit must be a whole number.';
    if (s.maxQty != null && s.maxQty < s.minQty) return `A slab cannot end (${s.maxQty}) before it starts (${s.minQty}).`;
    if (!Number.isFinite(s.ratePerUnit) || s.ratePerUnit < 0) return 'A rate cannot be negative.';
  }
  const open = rows.filter((s) => s.maxQty == null);
  if (open.length > 1) return 'Only one slab can be open-ended ("and above").';
  if (open.length === 1 && open[0] !== rows[rows.length - 1]) return 'The open-ended slab must be the highest one.';
  for (let i = 1; i < rows.length; i++) {
    const prev = rows[i - 1]!, cur = rows[i]!;
    if (prev.maxQty == null) return 'The open-ended slab must be the highest one.';
    if (cur.minQty <= prev.maxQty) return `Slabs ${prev.minQty}–${prev.maxQty} and ${cur.minQty}–${cur.maxQty ?? 'above'} overlap.`;
    if (cur.minQty > prev.maxQty + 1) return `Nothing is paid for ${prev.maxQty + 1}. Close the gap, or start the next slab at ${prev.maxQty + 1}.`;
  }
  return null;
}

const KIND_LABEL: Record<string, string> = {
  direct: 'Own sales',
  referral: 'Team referral',
};
const SCOPE_LABEL: Record<string, string> = { own: 'Reps', team: 'Managers', all: 'Heads' };

type Draft = {
  id: string | null;
  name: string;
  kind: 'direct' | 'referral';
  product_id: string;
  unit_label: string;
  slabs: Slab[];
  scopes: string[];
  effective_from: string;
  allowRetroactive: boolean;
  /** The day a save would reach back to, when editing something already live. */
  liveFrom: string | null;
};

export default function IncentivePlansPage() {
  usePageTitle('Incentive Plans');
  const compact = useIsCompact();
  const { selectedClientId } = useClient();

  const [versions, setVersions] = useState<Version[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [vRes, pRes] = await Promise.allSettled([
        api.listIncentivePlanVersions(),
        crmProducts.list({ limit: '200' }),
      ]);
      if (vRes.status === 'fulfilled') {
        const d = (vRes.value?.data ?? vRes.value) as { versions: Version[] };
        setVersions(d?.versions ?? []);
      } else {
        setError((vRes.reason as Error)?.message || 'Could not load the plans');
      }
      if (pRes.status === 'fulfilled') {
        const raw = (pRes.value as any)?.data ?? pRes.value;
        setProducts(Array.isArray(raw) ? raw : raw?.data ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [selectedClientId]);

  useEffect(() => { void load(); }, [load]);

  const byKind = useMemo(() => ({
    direct: versions.filter((v) => v.kind === 'direct'),
    referral: versions.filter((v) => v.kind === 'referral'),
  }), [versions]);

  function startNew(kind: 'direct' | 'referral') {
    // Seed from the version in force, so "change the rates" starts from the
    // current ones rather than a blank table.
    const current = versions.find((v) => v.kind === kind && v.is_current);
    setNotice(null);
    setDraft({
      id: null,
      name: current?.name ?? (kind === 'direct' ? 'Direct sales' : 'Team referral'),
      kind,
      product_id: current?.product_id ?? '',
      unit_label: current?.unit_label ?? 'package',
      slabs: current?.slabs?.length
        ? current.slabs.map((s) => ({ ...s }))
        : [{ minQty: 2, maxQty: null, ratePerUnit: 0 }],
      scopes: current?.eligible_scopes ?? [],
      // Tomorrow by default: a change dated today would alter a day reps have
      // already been looking at.
      effective_from: istPlusDays(1),
      allowRetroactive: false,
      liveFrom: null,
    });
  }

  function startEdit(v: Version) {
    setNotice(null);
    setDraft({
      id: v.id,
      name: v.name,
      kind: v.kind,
      product_id: v.product_id ?? '',
      unit_label: v.unit_label,
      slabs: v.slabs.map((s) => ({ ...s })),
      scopes: v.eligible_scopes ?? [],
      effective_from: v.effective_from,
      allowRetroactive: false,
      liveFrom: v.in_effect ? v.effective_from : null,
    });
  }

  const problem = draft ? slabProblem(draft.slabs) : null;
  const needsConfirm = !!draft && (!!draft.liveFrom || draft.effective_from <= istToday());

  async function save() {
    if (!draft || problem) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    const body: Record<string, unknown> = {
      name: draft.name.trim(),
      kind: draft.kind,
      product_id: draft.product_id || null,
      unit_label: draft.unit_label.trim() || 'package',
      slabs: draft.slabs,
      eligible_scopes: draft.scopes.length ? draft.scopes : null,
      effective_from: draft.effective_from,
    };
    if (draft.allowRetroactive) body.allow_retroactive = true;

    try {
      const res = draft.id
        ? await api.updateIncentivePlanVersion(draft.id, body)
        : await api.createIncentivePlanVersion(body);
      const payload = (res as any)?.data ?? res;
      setDraft(null);
      setNotice(
        payload?.retroactive_from
          ? `Saved. These rates now apply from ${payload.retroactive_from} — figures for those days have changed.`
          : `Saved. These rates apply from ${body.effective_from}.`,
      );
      await load();
    } catch (e) {
      setError((e as Error)?.message || 'Could not save the plan');
    } finally {
      setSaving(false);
    }
  }

  async function remove(v: Version) {
    setError(null);
    setNotice(null);
    try {
      await api.deleteIncentivePlanVersion(v.id, false);
      setNotice('Scheduled version removed.');
      await load();
    } catch (e) {
      // The server refuses to remove one already in effect, and the message
      // says what to do instead; show it rather than a generic failure.
      setError((e as Error)?.message || 'Could not remove that version');
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, minWidth: 0 }}>
      <PageHeader
        icon="settings"
        eyebrow="CRM Settings"
        title="Incentive Plans"
        description="Daily per-unit rates. Reaching a slab re-prices every unit sold that day."
        compact={compact}
      />

      {error && (
        <Card padding={14} style={{ borderColor: T.red, background: T.redWash }}>
          <div style={{ fontSize: 13 }}>{error}</div>
        </Card>
      )}
      {notice && (
        <Card padding={14} style={{ borderColor: T.ok, background: T.okWash }}>
          <div style={{ fontSize: 13 }}>{notice}</div>
        </Card>
      )}

      {draft && (
        <Editor
          draft={draft}
          setDraft={setDraft}
          products={products}
          problem={problem}
          needsConfirm={needsConfirm}
          saving={saving}
          compact={compact}
          onSave={save}
          onCancel={() => setDraft(null)}
        />
      )}

      {loading ? (
        <Card padding={30}><div style={{ textAlign: 'center', color: T.mute, fontSize: 13 }}>Loading…</div></Card>
      ) : (
        (['direct', 'referral'] as const).map((kind) => (
          <Card key={kind} padding={0} style={{ overflow: 'hidden' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '14px 16px', borderBottom: `1px solid ${T.rule}`, flexWrap: 'wrap' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 650, fontSize: 14 }}>{KIND_LABEL[kind]}</div>
                <div style={{ fontSize: 12, color: T.mute, marginTop: 2 }}>
                  {kind === 'direct'
                    ? 'What a person earns on units they sold themselves.'
                    : 'What a manager earns on each report’s own daily count — never on the team total.'}
                </div>
              </div>
              <Button variant="primary" size="sm" onClick={() => startNew(kind)} disabled={!!draft}>
                {byKind[kind].length ? 'Change rates from a date' : 'Set rates'}
              </Button>
            </div>

            {byKind[kind].length === 0 ? (
              <div style={{ padding: 20 }}>
                <EmptyState
                  title="No plan yet"
                  description={kind === 'direct'
                    ? 'Until a plan exists, nobody earns an incentive and the app hides the screen.'
                    : 'Without this, managers earn only on their own sales.'}
                />
              </div>
            ) : (
              <div>
                {byKind[kind].map((v) => (
                  <VersionRow
                    key={v.id}
                    v={v}
                    compact={compact}
                    onEdit={() => startEdit(v)}
                    onRemove={() => void remove(v)}
                    disabled={!!draft}
                  />
                ))}
              </div>
            )}
          </Card>
        ))
      )}

      <div style={{ fontSize: 11.5, color: T.mute, lineHeight: 1.6 }}>
        Rates that have already applied are kept rather than overwritten, so a day always shows what
        it was paid at. To change what people earn, add a version dated from when the new rates start.
      </div>
    </div>
  );
}

function VersionRow({ v, compact, onEdit, onRemove, disabled }: {
  v: Version; compact: boolean; onEdit: () => void; onRemove: () => void; disabled: boolean;
}) {
  const sorted = [...v.slabs].sort((a, b) => a.minQty - b.minQty);
  return (
    <div style={{ padding: '12px 16px', borderBottom: `1px solid ${T.rule}`, display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: compact ? 'wrap' : 'nowrap' }}>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 600, fontSize: 13.5 }}>{v.name}</span>
          {v.is_current && <Badge tone="ok">In effect</Badge>}
          {!v.in_effect && <Badge tone="info">Scheduled</Badge>}
          {v.in_effect && !v.is_current && <Badge tone="neutral">Superseded</Badge>}
          {!v.client_id && <Badge tone="neutral">Org default</Badge>}
        </div>
        <div style={{ fontSize: 12, color: T.mute, marginTop: 3 }}>
          From {v.effective_from} · per {v.unit_label}
          {v.eligible_scopes?.length
            ? ` · paid to ${v.eligible_scopes.map((s) => SCOPE_LABEL[s] ?? s).join(', ')}`
            : ' · paid to everyone'}
        </div>
        <div style={{ marginTop: 6, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {sorted.map((s) => (
            <span key={`${s.minQty}-${s.maxQty ?? 'up'}`} style={{ fontSize: 12, fontFamily: T.mono, color: T.dim }}>
              {s.maxQty == null ? `${s.minQty}+` : s.minQty === s.maxQty ? `${s.minQty}` : `${s.minQty}–${s.maxQty}`}
              {' → '}{inr(s.ratePerUnit)}
            </span>
          ))}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
        <IconButton label={v.in_effect ? 'View' : 'Edit'} onClick={onEdit} disabled={disabled}>
          {v.in_effect ? <Eye size={15} strokeWidth={1.8} /> : <Pencil size={15} strokeWidth={1.8} />}
        </IconButton>
        {/* Only a scheduled version can be removed; the server refuses the rest. */}
        {!v.in_effect && (
          <IconButton danger label="Remove version" onClick={onRemove} disabled={disabled}><Trash2 size={15} strokeWidth={1.8} /></IconButton>
        )}
      </div>
    </div>
  );
}

function Editor({ draft, setDraft, products, problem, needsConfirm, saving, compact, onSave, onCancel }: {
  draft: Draft;
  setDraft: (d: Draft) => void;
  products: Product[];
  problem: string | null;
  needsConfirm: boolean;
  saving: boolean;
  compact: boolean;
  onSave: () => void;
  onCancel: () => void;
}) {
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const setSlab = (i: number, patch: Partial<Slab>) =>
    set({ slabs: draft.slabs.map((s, j) => (j === i ? { ...s, ...patch } : s)) });

  const sorted = [...draft.slabs].sort((a, b) => a.minQty - b.minQty);
  const top = sorted[sorted.length - 1];
  // Preview up to a little past the top slab's start, so the open-ended rate is visible.
  const previewMax = Math.max(10, (top?.minQty ?? 2) + 2);
  const preview = Array.from({ length: previewMax }, (_, i) => i + 1);

  return (
    <Card padding={compact ? 14 : 18} style={{ borderColor: T.info }}>
      <div style={{ fontWeight: 650, fontSize: 14, marginBottom: 12 }}>
        {draft.id ? 'Edit version' : `New ${KIND_LABEL[draft.kind].toLowerCase()} rates`}
      </div>

      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: compact ? '1fr' : 'repeat(2, minmax(0,1fr))' }}>
        <Field label="Name" hint="Shown to admins only.">
          <Input value={draft.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label="Starts on" hint="The first day these rates apply. Figures before it are untouched.">
          <Input type="date" value={draft.effective_from} onChange={(e) => set({ effective_from: e.target.value })} />
        </Field>
        <Field label="Product" hint="Which product's units count. Leave blank to count every product on the deal.">
          <Select value={draft.product_id} onChange={(e) => set({ product_id: e.target.value })}>
            <option value="">Every product</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </Field>
        <Field label="Unit name" hint='Used in the apps: "3 packages".'>
          <Input value={draft.unit_label} onChange={(e) => set({ unit_label: e.target.value })} />
        </Field>
      </div>

      {draft.kind === 'referral' && (
        <Field label="Who earns this" hint="Referral is normally a manager-tier benefit. Leave all unticked to pay everyone.">
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', paddingTop: 4 }}>
            {(['own', 'team', 'all'] as const).map((scope) => (
              <label key={scope} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={draft.scopes.includes(scope)}
                  onChange={(e) => set({
                    scopes: e.target.checked
                      ? [...draft.scopes, scope]
                      : draft.scopes.filter((s) => s !== scope),
                  })}
                />
                {SCOPE_LABEL[scope]} <span style={{ color: T.mute, fontSize: 11.5 }}>({scope})</span>
              </label>
            ))}
          </div>
        </Field>
      )}

      {/* ── slabs ── */}
      <div style={{ marginTop: 14, fontSize: 12.5, fontWeight: 600 }}>Rates</div>
      <div style={{ fontSize: 11.5, color: T.mute, marginBottom: 8 }}>
        Each row is a quantity band and the rate every unit earns once that band is reached.
        Leave the upper limit blank for “and above”.
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {draft.slabs.map((s, i) => (
          <div key={i} style={{ display: 'grid', gap: 8, gridTemplateColumns: compact ? '1fr 1fr' : '1fr 1fr 1.2fr auto', alignItems: 'end' }}>
            <Field label={i === 0 ? 'From' : ''}>
              <Input
                type="number" min={1} value={s.minQty}
                onChange={(e) => setSlab(i, { minQty: Math.max(1, Math.floor(Number(e.target.value) || 0)) })}
              />
            </Field>
            <Field label={i === 0 ? 'To (blank = and above)' : ''}>
              <Input
                type="number" min={1} value={s.maxQty ?? ''}
                placeholder="and above"
                onChange={(e) => {
                  const raw = e.target.value.trim();
                  setSlab(i, { maxQty: raw === '' ? null : Math.max(1, Math.floor(Number(raw) || 0)) });
                }}
              />
            </Field>
            <Field label={i === 0 ? 'Rate per unit (₹)' : ''}>
              <Input
                type="number" min={0} value={s.ratePerUnit}
                onChange={(e) => setSlab(i, { ratePerUnit: Math.max(0, Number(e.target.value) || 0) })}
              />
            </Field>
            <IconButton
              danger
              label="Remove slab"
              onClick={() => set({ slabs: draft.slabs.filter((_, j) => j !== i) })}
              disabled={draft.slabs.length <= 1}
            >
              <Trash2 size={15} strokeWidth={1.8} />
            </IconButton>
          </div>
        ))}
      </div>

      <div style={{ marginTop: 8 }}>
        <Button
          variant="secondary" size="sm"
          onClick={() => {
            const last = [...draft.slabs].sort((a, b) => a.minQty - b.minQty).slice(-1)[0];
            const nextMin = last ? (last.maxQty != null ? last.maxQty + 1 : last.minQty + 1) : 2;
            set({ slabs: [...draft.slabs, { minQty: nextMin, maxQty: null, ratePerUnit: 0 }] });
          }}
        >
          Add a slab
        </Button>
      </div>

      {problem && (
        <div style={{ marginTop: 12, padding: 10, borderRadius: 8, background: T.redWash, border: `1px solid ${T.red}`, fontSize: 12.5 }}>
          {problem}
        </div>
      )}

      {/* ── preview: the only way to read a retrospective table honestly ── */}
      <div style={{ marginTop: 16, fontSize: 12.5, fontWeight: 600 }}>What a person would earn</div>
      <div style={{ fontSize: 11.5, color: T.mute, marginBottom: 8 }}>
        The slab reached re-prices the whole day, so the total jumps at each band.
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ borderCollapse: 'collapse', fontSize: 12.5, minWidth: 320 }}>
          <thead>
            <tr style={{ color: T.mute, fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              <th style={{ textAlign: 'left', padding: '6px 14px 6px 0', fontWeight: 600 }}>{draft.unit_label}s</th>
              <th style={{ textAlign: 'right', padding: '6px 14px', fontWeight: 600 }}>Rate each</th>
              <th style={{ textAlign: 'right', padding: '6px 0 6px 14px', fontWeight: 600 }}>Day total</th>
            </tr>
          </thead>
          <tbody>
            {preview.map((qty) => {
              const rate = rateFor(qty, draft.slabs);
              const prevRate = rateFor(qty - 1, draft.slabs);
              const jumped = qty > 1 && rate !== prevRate;
              return (
                <tr key={qty} style={{ borderTop: `1px solid ${T.rule}`, background: jumped ? T.raised : undefined }}>
                  <td style={{ padding: '6px 14px 6px 0', fontFamily: T.mono }}>{qty}</td>
                  <td style={{ padding: '6px 14px', textAlign: 'right', fontFamily: T.mono, color: rate ? T.text : T.mute }}>
                    {rate ? inr(rate) : '—'}
                  </td>
                  <td style={{ padding: '6px 0 6px 14px', textAlign: 'right', fontFamily: T.mono, fontWeight: jumped ? 700 : 400 }}>
                    {inr(rate * qty)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {needsConfirm && (
        <div style={{ marginTop: 14, padding: 12, borderRadius: 8, background: T.warnWash, border: `1px solid ${T.warn}` }}>
          <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12.5 }}>
            <input
              type="checkbox"
              checked={draft.allowRetroactive}
              onChange={(e) => set({ allowRetroactive: e.target.checked })}
              style={{ marginTop: 2 }}
            />
            <span>
              These rates start on or before today ({draft.liveFrom ?? draft.effective_from}), so saving will
              change incentive figures for days people have already been shown — including days that may
              already have been paid. Tick to confirm you mean to do that.
            </span>
          </label>
        </div>
      )}

      <div style={{ marginTop: 16, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Button
          variant="primary"
          onClick={onSave}
          disabled={saving || !!problem || (needsConfirm && !draft.allowRetroactive)}
        >
          {saving ? 'Saving…' : draft.id ? 'Save version' : 'Create version'}
        </Button>
        <Button variant="secondary" onClick={onCancel} disabled={saving}>Cancel</Button>
      </div>
    </Card>
  );
}
