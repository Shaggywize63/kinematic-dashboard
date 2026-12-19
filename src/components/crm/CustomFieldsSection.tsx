'use client';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { normalizeIndianMobileInput } from '../../lib/phone';
import SignedImage from '@/components/shared/SignedImage';
import { toast } from 'sonner';
import { Camera, ExternalLink, Image as ImageIcon, Loader2, Paperclip, X } from 'lucide-react';
import { crmCustomFields, crmLookup, crmProducts, crmSettings, type LookupHit } from '../../lib/crmApi';
import GoogleAddressAutocomplete from './GoogleAddressAutocomplete';
import { customOrder, extractFieldOverrides, hasFormOrder } from '../../lib/crmFieldOverrides';
import api from '../../lib/api';
import { getStoredToken } from '../../lib/auth';
import { API_BASE_URL } from '../../lib/api';
import type { CustomField } from '../../types/crm';
import { PRODUCT_LINE_KEYS } from './ProductLinesSection';
import SearchableSelect from './shared/SearchableSelect';
import { isProductSourceOptions, isSearchableOptions, visibleOptions } from '../../lib/customFieldOptions';

/**
 * Renders the active custom fields for a given entity (lead / contact /
 * account / deal) inline — as just a grid of inputs, no enclosing
 * section box or heading, so the fields look like part of the main
 * form rather than a separate appendix. The parent form binds values
 * via a single `values` object (the row's `custom_fields` jsonb).
 *
 * Supported field types (matches the backend zod enum):
 *
 *   text        single-line text
 *   longtext    multi-line textarea
 *   number      numeric
 *   currency    numeric with ₹ prefix
 *   boolean     checkbox
 *   date        native date input
 *   datetime    native datetime-local input
 *   select      single-select dropdown
 *   multiselect chip-toggle multi-select
 *   radio       single-select radio buttons (same data as select)
 *   url         URL input with native validation
 *   email       email input with native validation
 *   phone       10-digit Indian mobile
 *   image       file picker → /api/v1/upload/photo, stores URL
 *   file        file picker → /api/v1/upload/material, stores URL
 *   address     Google Places search → { address_line1, city?, state?, postal_code?, latitude?, longitude? }
 */
interface Props {
  entity: CustomField['entity_type'];
  values: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  // Reports the visible (role-filtered, non-hidden) field defs back to the
  // parent form so it can enforce required custom fields on submit — the
  // parent can't see these defs otherwise (they're loaded in here). Mirrors
  // the server-side `enforceRequired` check so the user gets an inline error
  // instead of a bare 400 from the API.
  onFieldsChange?: (fields: CustomField[]) => void;
  // Lead segment of the form this section is rendered in. On a lead form the
  // parent passes the current branch (true = B2C/farmer, false = B2B/
  // distributor) so a custom field scoped via `applies_to` is shown only on
  // its segment. Undefined (non-lead entities, or a form with no B2C/B2B
  // split) means "no segment filter" — every field shows.
  isB2c?: boolean;
  // Field keys to skip rendering here because the parent form renders them as
  // a dedicated control (e.g. BMW surfaces `next_follow_up_date` as a prominent
  // date input on the create form). Excluded keys are also dropped from the
  // reported field defs so they don't trip required-field validation twice.
  excludeKeys?: string[];
  // Render ONLY these field keys (the parent places them elsewhere in the form — e.g. Spark & Ray's
  // sub-industry right after Industry). Combine with excludeKeys on the generic block so nothing renders twice.
  onlyKeys?: string[];
  // Display-label overrides by field_key (e.g. industry_category → "Sub-industry" for Spark & Ray).
  labelOverrides?: Record<string, string>;
  // Render these field keys as a dropdown of the given choices whatever their stored type (e.g. Spark & Ray's
  // Sub-industry when the chosen industry lists sub-industries). An empty / missing list keeps the field as defined.
  optionsOverrides?: Record<string, string[]>;
}

// Form order: when the admin has ordered this entity's fields (Settings → Custom Fields), each custom field's outer
// element gets CSS `order` = its position in the shared list, so it interleaves with the form's built-in fields.
// null = never reordered: no `order` is set and the layout is unchanged.
const FieldOrderContext = createContext<Record<string, number> | null>(null);
const useFieldOrderStyle = (fieldKey: string): React.CSSProperties | undefined => {
  const m = useContext(FieldOrderContext);
  return m && fieldKey in m ? { order: m[fieldKey] } : undefined;
};

export default function CustomFieldsSection({ entity, values, onChange, onFieldsChange, isB2c, excludeKeys, onlyKeys, labelOverrides, optionsOverrides }: Props) {
  const [fields, setFields] = useState<CustomField[]>([]);
  const [loading, setLoading] = useState(true);
  // key -> order, only when the admin has ordered this entity (see FieldOrderContext).
  const [orderMap, setOrderMap] = useState<Record<string, number> | null>(null);
  // Keep the latest callback in a ref so the load effect can stay keyed on
  // [entity] only — an inline arrow passed by the parent won't retrigger the
  // fetch.
  const onFieldsChangeRef = useRef(onFieldsChange);
  onFieldsChangeRef.current = onFieldsChange;
  // Keep the exclude set in a ref so the load effect can stay keyed on
  // [entity, isB2c] — passing a fresh array inline must not retrigger the fetch.
  const excludeRef = useRef<Set<string>>(new Set(excludeKeys));
  excludeRef.current = new Set(excludeKeys);
  const onlyRef = useRef<Set<string> | null>(null);
  onlyRef.current = onlyKeys ? new Set(onlyKeys) : null;

  useEffect(() => {
    let cancel = false;
    (async () => {
      try {
        // Resolve the current user's org role so we can show only the custom
        // fields targeted at their role (plus universal/untagged fields).
        const [r, meRes, settingsRes] = await Promise.allSettled([
          crmCustomFields.list(),
          api.get<{ data?: { org_role_id?: string | null } }>('/api/v1/auth/me'),
          crmSettings.get(),
        ]);
        if (cancel) return;
        const myRoleId = meRes.status === 'fulfilled'
          ? (((meRes.value as { data?: { org_role_id?: string | null } })?.data?.org_role_id) ?? null)
          : null;
        const all = (r.status === 'fulfilled' ? (r.value.data || []) : []) as CustomField[];
        const visible = all
          .filter((f) => f.entity_type === entity)
          // Admin can hide an individual custom field without deleting it.
          // Drop hidden ones from the form; values already stored on records
          // are preserved server-side so flipping back to visible restores
          // them on the next render.
          .filter((f) => !f.hidden)
          // The four product-line keys (product_interested / quantity /
          // measuring_unit / estimated_amount) are rendered by the
          // dedicated ProductLinesSection on the lead form so the rep
          // gets a multi-row UI with the auto-calculated amount. Skip
          // them here so they don't double-render.
          .filter((f) => entity !== 'lead' || !PRODUCT_LINE_KEYS.includes(f.field_key as typeof PRODUCT_LINE_KEYS[number]))
          // Keys the parent renders as a dedicated control (e.g. BMW's
          // next_follow_up_date) are skipped here to avoid a double render.
          .filter((f) => !excludeRef.current.has(f.field_key))
          .filter((f) => !onlyRef.current || onlyRef.current.has(f.field_key))
          // A field with no org_role_ids is universal; otherwise it must list
          // the user's role. Admins/users with no resolved role see universal
          // fields only (role-scoped fields stay with their roles).
          .filter((f) => {
            const roles = f.org_role_ids;
            if (!roles || roles.length === 0) return true;
            return !!myRoleId && roles.includes(myRoleId);
          })
          // Segment scope (lead forms only). A field scoped to one branch
          // (applies_to 'b2c' or 'b2b') shows only on that branch. 'both' /
          // null / undefined always show. When the caller passes no segment
          // (isB2c undefined — non-lead entities) the filter is a no-op.
          .filter((f) => {
            if (entity !== 'lead' || isB2c === undefined) return true;
            const scope = f.applies_to;
            if (!scope || scope === 'both') return true;
            return scope === (isB2c ? 'b2c' : 'b2b');
          })
          .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
        setFields(visible);
        // Interleave with the built-in fields only when the admin has ordered this entity.
        const overrides = settingsRes.status === 'fulfilled' ? extractFieldOverrides(settingsRes.value.data) : undefined;
        setOrderMap(hasFormOrder(overrides, entity)
          ? Object.fromEntries(visible.map((f) => [f.field_key, customOrder(f.position)]))
          : null);
        onFieldsChangeRef.current?.(visible);
      } catch {
        setFields([]);
        onFieldsChangeRef.current?.([]);
      } finally {
        if (!cancel) setLoading(false);
      }
    })();
    return () => { cancel = true; };
  }, [entity, isB2c]);

  if (loading || fields.length === 0) return null;

  const set = (key: string, value: unknown) => {
    // Strip undefined / empty so the row's custom_fields jsonb stays
    // compact (no { brand: undefined } artefacts on the server).
    const next = { ...values };
    if (value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) {
      delete next[key];
    } else {
      next[key] = value;
    }
    onChange(next);
  };

  return (
    <FieldOrderContext.Provider value={orderMap}>
      {fields.map((f) => {
        // Formula fields are read-only and computed live from the
        // current values map. The computed result isn't persisted from
        // here — server-side eval (planned) is the source of truth on
        // GET; this is just an in-form preview so reps see the value
        // update as they type into the inputs it depends on.
        if (f.field_type === 'formula') {
          const computed = evaluateClientFormula(f.formula || '', values);
          return <FormulaPreview key={f.id} field={f} computed={computed} />;
        }
        const choices = optionsOverrides?.[f.field_key];
        let shown: CustomField = labelOverrides?.[f.field_key] ? { ...f, label: labelOverrides[f.field_key] } : f;
        if (choices && choices.length > 0) shown = { ...shown, field_type: 'select', options: choices };
        return (
          <FieldInput
            key={f.id}
            field={shown}
            value={values[f.field_key]}
            onChange={(v) => set(f.field_key, v)}
          />
        );
      })}
    </FieldOrderContext.Provider>
  );
}

// Active product names for a "Options from Products" select. One fetch per page
// view, shared by every such field on the form; a failed fetch is not cached so
// the next render retries.
let productNamesPromise: Promise<string[]> | null = null;
function loadProductNames(): Promise<string[]> {
  if (!productNamesPromise) {
    productNamesPromise = crmProducts.list()
      .then((r) => Array.from(new Set((r.data || [])
        .filter((p: { is_active?: boolean }) => p.is_active !== false)
        .map((p: { name?: string }) => (p.name || '').trim())
        .filter(Boolean))).sort((a, b) => a.localeCompare(b)))
      .catch(() => { productNamesPromise = null; return [] as string[]; });
  }
  return productNamesPromise;
}

function FieldInput({ field, value, onChange }: { field: CustomField; value: unknown; onChange: (v: unknown) => void }) {
  const t = field.field_type;
  // Reserved behaviour tokens (searchable / products source) are never choices.
  const options = visibleOptions(field.options);
  const fromProducts = isProductSourceOptions(field.options);
  const searchable = isSearchableOptions(field.options);
  const [productNames, setProductNames] = useState<string[] | null>(null);
  useEffect(() => {
    if (!(t === 'select' && fromProducts)) return;
    let cancel = false;
    loadProductNames().then((n) => { if (!cancel) setProductNames(n); });
    return () => { cancel = true; };
  }, [t, fromProducts]);

  // ── Boolean ─────────────────────────────────────────────────────
  if (t === 'boolean') {
    return (
      <Wrap field={field}>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', padding: '8px 12px', background: 'var(--s3)', border: '1px solid var(--border)', borderRadius: 8 }}>
          <input
            type="checkbox"
            checked={value === true}
            onChange={(e) => onChange(e.target.checked)}
          />
          <span style={{ fontSize: 13, color: 'var(--text)' }}>{value === true ? 'Yes' : 'No'}</span>
        </label>
      </Wrap>
    );
  }

  // ── Select ──────────────────────────────────────────────────────
  // Type-ahead variant (long lists like crops) and the product-name variant
  // (names only — never prices). Not wrapped in a <label>, see SearchableSelect.
  if (t === 'select' && searchable) {
    const list = fromProducts ? (productNames ?? []) : options;
    return (
      <Wrap field={field} as="div">
        <SearchableSelect
          id={`lead-cf-input-${field.field_key}`}
          options={list}
          value={typeof value === 'string' ? value : ''}
          onChange={(v) => onChange(v || undefined)}
          placeholder={fromProducts ? 'Search products…' : 'Search…'}
          emptyHint={fromProducts ? 'No products added yet.' : 'No options configured.'}
          loading={fromProducts && productNames === null}
        />
      </Wrap>
    );
  }
  if (t === 'select') {
    return (
      <Wrap field={field}>
        <select
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value || undefined)}
          style={inputStyle}
        >
          <option value="">— Select —</option>
          {options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      </Wrap>
    );
  }

  // ── Radio (same data as select, different control) ──────────────
  if (t === 'radio') {
    return (
      <Wrap field={field}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
          {options.length === 0 ? (
            <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>No options configured.</span>
          ) : options.map((o) => (
            <label key={o} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="radio"
                name={`cf_${field.id}`}
                value={o}
                checked={value === o}
                onChange={() => onChange(o)}
              />
              <span style={{ fontSize: 13, color: 'var(--text)' }}>{o}</span>
            </label>
          ))}
        </div>
      </Wrap>
    );
  }

  // ── Multiselect chips ────────────────────────────────────────────
  if (t === 'multiselect') {
    const arr = Array.isArray(value) ? (value as string[]) : [];
    return (
      <Wrap field={field}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {options.length === 0 ? (
            <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>No options configured.</span>
          ) : options.map((o) => {
            const checked = arr.includes(o);
            return (
              <button
                type="button"
                key={o}
                onClick={() => onChange(checked ? arr.filter((x) => x !== o) : [...arr, o])}
                style={{
                  padding: '6px 10px', borderRadius: 6, fontSize: 12, fontWeight: 600,
                  border: `1px solid ${checked ? 'var(--primary)' : 'var(--border)'}`,
                  background: checked ? 'var(--primary)' : 'var(--s3)',
                  color: checked ? '#fff' : 'var(--text)',
                  cursor: 'pointer',
                }}
              >
                {o}
              </button>
            );
          })}
        </div>
      </Wrap>
    );
  }

  // ── Long-form text → textarea ────────────────────────────────────
  if (t === 'longtext') {
    return (
      <Wrap field={field} fullWidth>
        <textarea
          value={value == null ? '' : String(value)}
          onChange={(e) => onChange(e.target.value || undefined)}
          rows={3}
          style={{ ...inputStyle, fontFamily: 'inherit', resize: 'vertical', minHeight: 64 }}
        />
      </Wrap>
    );
  }

  // ── Currency (numeric with ₹ prefix) ─────────────────────────────
  if (t === 'currency') {
    return (
      <Wrap field={field}>
        <div style={{ position: 'relative' }}>
          <span style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-dim)', fontSize: 13, pointerEvents: 'none' }}>₹</span>
          <input
            type="number"
            inputMode="decimal"
            value={value == null ? '' : String(value)}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw === '') return onChange(undefined);
              const n = Number(raw);
              onChange(Number.isFinite(n) ? n : undefined);
            }}
            style={{ ...inputStyle, paddingLeft: 24 }}
          />
        </div>
      </Wrap>
    );
  }

  // ── Phone (10-digit Indian mobile) ───────────────────────────────
  if (t === 'phone') {
    return (
      <Wrap field={field}>
        <input
          type="tel"
          inputMode="numeric"
          maxLength={10}
          pattern="\d{10}"
          value={value == null ? '' : String(value)}
          onChange={(e) => {
            const digits = normalizeIndianMobileInput(e.target.value);
            onChange(digits || undefined);
          }}
          placeholder="10-digit mobile"
          style={inputStyle}
        />
      </Wrap>
    );
  }

  // ── Image / file uploaders ───────────────────────────────────────
  if (t === 'image' || t === 'file') {
    return <FileUploader field={field} value={value} onChange={onChange} />;
  }

  // ── Address (Google Places) ──────────────────────────────────────
  if (t === 'address') {
    return (
      <Wrap field={field} fullWidth as="div">
        <AddressField fieldKey={field.field_key} value={value} onChange={onChange} />
      </Wrap>
    );
  }

  // ── Lookup (linked record) ───────────────────────────────────────
  // Stores the picked row's UUID in custom_fields[field_key]. The
  // picker UI calls /api/v1/crm/lookup/search with the field's
  // configured target_table + lookup_filter so only matching rows
  // appear. We persist (id, label) together as JSON so the lead detail
  // page can render the label without an extra round-trip — the
  // backend doesn't care, it stores the whole blob in the custom_fields
  // JSONB column.
  if (t === 'lookup') {
    return (
      <Wrap field={field} fullWidth>
        <LookupField field={field} value={value} onChange={onChange} />
      </Wrap>
    );
  }

  // ── date / datetime — separate path so we can open the native picker
  //     programmatically. Without this, the bare <input type="date"> only
  //     opens the calendar when the user taps the tiny calendar icon on
  //     the right edge — Android Chrome and iOS Safari users tapping the
  //     middle of the field see "nothing happen" and assume it's a text
  //     input. Calling showPicker() on every focus/click makes the
  //     calendar appear from any tap. The optional-chain (?.) handles
  //     older browsers (Safari <16, Firefox <101) where showPicker isn't
  //     implemented — the field still works as a normal date input there.
  if (t === 'date' || t === 'datetime') {
    return <DateField field={field} value={value} onChange={onChange} kind={t === 'date' ? 'date' : 'datetime-local'} />;
  }

  // ── number / url / email / text fallthrough ───────────────────────
  const htmlType = (() => {
    switch (t) {
      case 'number':   return 'number';
      case 'url':      return 'url';
      case 'email':    return 'email';
      default:         return 'text';
    }
  })();
  return (
    <Wrap field={field}>
      <input
        type={htmlType}
        value={value == null ? '' : String(value)}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === '') return onChange(undefined);
          if (t === 'number') {
            const n = Number(raw);
            onChange(Number.isFinite(n) ? n : undefined);
            return;
          }
          onChange(raw);
        }}
        style={inputStyle}
      />
    </Wrap>
  );
}

function DateField({
  field, value, onChange, kind,
}: {
  field: CustomField;
  value: unknown;
  onChange: (v: unknown) => void;
  kind: 'date' | 'datetime-local';
}) {
  const ref = useRef<HTMLInputElement>(null);
  // showPicker() is a recent addition (~2022). Wrapped in try/catch
  // because some browsers throw if you call it when the input is
  // already focused or hidden — we never want a thrown error here to
  // block the click.
  const open = () => { try { ref.current?.showPicker?.(); } catch { /* noop */ } };
  return (
    <Wrap field={field}>
      <input
        ref={ref}
        type={kind}
        value={value == null ? '' : String(value)}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === '') return onChange(undefined);
          onChange(raw);
        }}
        onClick={open}
        onFocus={open}
        style={{ ...inputStyle, cursor: 'pointer' }}
      />
    </Wrap>
  );
}

function FileUploader({ field, value, onChange }: { field: CustomField; value: unknown; onChange: (v: unknown) => void }) {
  const [uploading, setUploading] = useState(false);
  const isImage = field.field_type === 'image';
  const url = typeof value === 'string' ? value : '';

  const upload = async (f: File) => {
    if (isImage && !/^image\//.test(f.type)) { toast.error('Pick an image file'); return; }
    if (f.size > 8 * 1024 * 1024) { toast.error('File must be under 8 MB'); return; }
    setUploading(true);
    try {
      const fd = new FormData();
      // Reuse the existing /upload/photo endpoint for images and
      // /upload/material for everything else. Multer expects the field
      // name `photo` on /upload/photo and `file` on /upload/material.
      const endpoint = isImage ? '/api/v1/upload/photo' : '/api/v1/upload/material';
      fd.append(isImage ? 'photo' : 'file', f);
      const token = getStoredToken();
      const r = await fetch(`${API_BASE_URL}${endpoint}`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      const json = await r.json();
      const uploadedUrl = json?.data?.url || json?.url;
      if (!uploadedUrl) throw new Error(json?.error || json?.message || 'Upload failed');
      onChange(uploadedUrl);
      toast.success(isImage ? 'Image uploaded' : 'File uploaded');
    } catch (e: any) {
      toast.error(e?.message || 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  // Camera config tokens the admin saved on an image field (Settings →
  // Custom Fields). Stored in the def's `options` string array so no schema
  // change was needed and old mobile builds (which never read options for
  // image fields) are unaffected:
  //   'camera_only' → hide the gallery picker, capture must come from camera
  //   'front'       → prefer the front camera (default: back)
  // The `capture` attribute drives this on mobile web ('user' = front,
  // 'environment' = back); desktop browsers ignore it and show a file dialog.
  const defOpts = field.options ?? [];
  const cameraOnly = isImage && defOpts.includes('camera_only');
  const captureFacing = defOpts.includes('front') ? 'user' : 'environment';

  const pickerLabelStyle = (disabled: boolean): React.CSSProperties => ({
    display: 'inline-flex', alignItems: 'center', gap: 6,
    background: 'var(--s3)', border: '1px dashed var(--border)',
    borderRadius: 8, padding: '8px 14px', fontSize: 13, fontWeight: 600,
    cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.6 : 1,
    color: 'var(--text)',
  });

  return (
    <Wrap field={field} fullWidth>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        {isImage && (
          <label style={pickerLabelStyle(uploading)}>
            {uploading ? <Loader2 aria-hidden size={15} strokeWidth={2} className="km-spin" /> : <Camera aria-hidden size={15} strokeWidth={2} />}
            {uploading ? 'Uploading…' : 'Take Photo'}
            <input
              type="file"
              accept="image/*"
              capture={captureFacing}
              disabled={uploading}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); }}
              style={{ display: 'none' }}
            />
          </label>
        )}
        {!(isImage && cameraOnly) && (
        <label style={pickerLabelStyle(uploading)}>
          {uploading ? <Loader2 aria-hidden size={15} strokeWidth={2} className="km-spin" /> : isImage ? <ImageIcon aria-hidden size={15} strokeWidth={2} /> : <Paperclip aria-hidden size={15} strokeWidth={2} />}
          {uploading ? 'Uploading…' : (isImage ? 'Choose from Gallery' : 'Upload File')}
          <input
            type="file"
            accept={isImage ? 'image/*' : undefined}
            disabled={uploading}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); }}
            style={{ display: 'none' }}
          />
        </label>
        )}
        {url && (
          <>
            {isImage ? (
              // eslint-disable-next-line @next/next/no-img-element
              <SignedImage src={url} alt={field.label} style={{ maxWidth: 120, maxHeight: 80, borderRadius: 6, border: '1px solid var(--border)' }} />
            ) : (
              <a href={url} target="_blank" rel="noreferrer" style={{ color: 'var(--primary)', fontSize: 12, textDecoration: 'underline', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Paperclip aria-hidden size={12} strokeWidth={2} />View attached file ↗
              </a>
            )}
            <button
              type="button"
              onClick={() => onChange(undefined)}
              title="Clear"
              aria-label="Clear"
              style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-dim)', padding: '4px 6px', borderRadius: 6, fontSize: 11, cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
            >
              <X aria-hidden size={14} strokeWidth={1.8} />
            </button>
          </>
        )}
      </div>
    </Wrap>
  );
}

/**
 * Address custom field — a Google Places search box that resolves to a
 * structured object `{ address_line1, city?, state?, postal_code?,
 * latitude?, longitude? }` (same shape GoogleAddressAutocomplete already
 * returns for the built-in lead address). Shows the resolved address as a
 * summary chip with a clear button once picked; search box otherwise.
 */
function AddressField({ fieldKey, value, onChange }: { fieldKey: string; value: unknown; onChange: (v: unknown) => void }) {
  const stored = (value && typeof value === 'object' && !Array.isArray(value))
    ? value as { address_line1?: string; city?: string; state?: string; postal_code?: string }
    : null;
  if (stored?.address_line1) {
    const summary = [stored.address_line1, stored.city, stored.state, stored.postal_code].filter(Boolean).join(', ');
    return (
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '8px 12px', background: 'var(--s3)', border: '1px solid var(--border)', borderRadius: 8 }}>
        <span style={{ flex: 1, fontSize: 13, color: 'var(--text)', lineHeight: 1.4 }}>{summary}</span>
        <button
          type="button"
          onClick={() => onChange(undefined)}
          title="Clear"
          style={{ background: 'transparent', border: 'none', color: 'var(--text-dim)', cursor: 'pointer', padding: 0, fontSize: 16, lineHeight: 1, flexShrink: 0 }}
        >×</button>
      </div>
    );
  }
  return (
    <GoogleAddressAutocomplete
      id={`cf-address-${fieldKey}`}
      deviceFill={false}
      backend
      onSelect={(p) => onChange({
        address_line1: p.address_line1,
        ...(p.city && { city: p.city }),
        ...(p.state && { state: p.state }),
        ...(p.postal_code && { postal_code: p.postal_code }),
        ...(p.latitude && { latitude: p.latitude }),
        ...(p.longitude && { longitude: p.longitude }),
      })}
    />
  );
}

function Wrap({ field, children, fullWidth, as: Tag = 'label' }: { field: CustomField; children: React.ReactNode; fullWidth?: boolean; as?: 'label' | 'div' }) {
  const orderStyle = useFieldOrderStyle(field.field_key);
  return (
    <Tag
      // Stable id so the parent form's required-field validation can
      // scroll-to / highlight a missing custom field (fail('lead-cf-<key>')).
      id={`lead-cf-${field.field_key}`}
      style={{
      display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0,
      // Long-form / file rows span the whole grid row so they aren't
      // squeezed into a 220px column with the other inputs.
      gridColumn: fullWidth ? '1 / -1' : undefined,
      ...orderStyle,
    }}>
      <span style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--text-dim)', display: 'flex', gap: 4, alignItems: 'center' }}>
        {field.label}
        {field.required && <span style={{ color: 'var(--red)' }}>*</span>}
      </span>
      {children}
    </Tag>
  );
}

const inputStyle: React.CSSProperties = {
  minHeight: 36, background: 'var(--field)', border: '1px solid var(--border)', color: 'var(--text)',
  padding: '7px 11px', borderRadius: 6, fontSize: 14, fontFamily: 'inherit', width: '100%', boxSizing: 'border-box', outline: 'none',
};

/**
 * Linked-record picker for the `lookup` custom field type. Behaves like
 * the picker used elsewhere in the CRM (Lead → Owner, Deal → Stage):
 * a single-line trigger that opens a searchable dropdown of matching
 * rows from the target object the admin chose when authoring the field.
 *
 * Storage shape on the parent record: `{ id, label, target_table }`
 * persisted inside the parent's `custom_fields` JSONB. We keep the
 * label alongside the id so the row reads correctly on the detail
 * page without a second round-trip to resolve UUIDs.
 *
 * Filter and target come from the CustomField definition the admin
 * configured — see LookupConfig on the custom-fields settings page.
 */
function LookupField({
  field, value, onChange,
}: {
  field: CustomField;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  const stored = (value && typeof value === 'object'
    ? value as { id?: string; label?: string; target_table?: string }
    : null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<LookupHit[]>([]);
  const [loading, setLoading] = useState(false);
  const target = field.target_table || '';

  useEffect(() => {
    if (!open || !target) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const r = await crmLookup.search({
          target,
          q: q.trim() || undefined,
          filter: Array.isArray(field.lookup_filter) ? field.lookup_filter : undefined,
        });
        if (!cancelled) setHits(r.data || []);
      } catch {
        if (!cancelled) setHits([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 200);
    return () => { cancelled = true; clearTimeout(t); };
  }, [open, q, target, field.lookup_filter]);

  if (!target) {
    return <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>This lookup hasn't been configured yet — set its linked object in CRM Settings → Custom Fields.</div>;
  }

  const pick = (h: LookupHit) => {
    onChange({ id: h.id, label: h.label, target_table: target });
    setOpen(false);
    setQ('');
  };
  const clear = () => onChange(undefined);

  return (
    <div style={{ position: 'relative' }}>
      <div
        onClick={() => setOpen((o) => !o)}
        style={{
          display: 'flex', alignItems: 'center', gap: 8,
          padding: '8px 12px', borderRadius: 8,
          background: 'var(--s3)', border: '1px solid var(--border)',
          cursor: 'pointer', fontSize: 13, color: stored?.label ? 'var(--text)' : 'var(--text-dim)',
        }}
      >
        <span style={{ flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {stored?.label || `Pick a ${LOOKUP_TARGET_LABELS[target] || 'record'}`}
        </span>
        {stored?.id && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); clear(); }}
            title="Clear"
            style={{ background: 'transparent', border: 'none', color: 'var(--text-dim)', cursor: 'pointer', padding: 0, fontSize: 16, lineHeight: 1 }}
          >×</button>
        )}
        <span style={{ color: 'var(--text-dim)', fontSize: 11 }}>▾</span>
      </div>
      {open && (
        <div
          style={{
            position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0,
            background: 'var(--s1)', border: '1px solid var(--border)', borderRadius: 8,
            boxShadow: '0 4px 16px rgba(0,0,0,0.2)', zIndex: 50, padding: 8, maxHeight: 320, overflow: 'hidden',
            display: 'flex', flexDirection: 'column', gap: 6,
          }}
        >
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search…"
            style={{
              padding: '6px 10px', borderRadius: 6, background: 'var(--s2)',
              border: '1px solid var(--border)', color: 'var(--text)', fontSize: 13,
            }}
          />
          <div style={{ overflowY: 'auto', flex: 1 }}>
            {loading && <div style={{ padding: 8, fontSize: 12, color: 'var(--text-dim)' }}>Searching…</div>}
            {!loading && hits.length === 0 && (
              <div style={{ padding: 8, fontSize: 12, color: 'var(--text-dim)' }}>
                {q.trim() ? 'No matching records.' : 'No records — try typing a name.'}
              </div>
            )}
            {hits.map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => pick(h)}
                style={{
                  display: 'block', width: '100%', textAlign: 'left',
                  padding: '6px 10px', borderRadius: 6, background: 'transparent',
                  border: 'none', color: 'var(--text)', cursor: 'pointer', fontSize: 13,
                }}
                onMouseOver={(e) => { (e.currentTarget as HTMLButtonElement).style.background = 'var(--s2)'; }}
                onMouseOut={(e)  => { (e.currentTarget as HTMLButtonElement).style.background = 'transparent'; }}
              >{h.label}</button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// Mirrors the catalog on the custom-fields settings page so the
// picker label reads "Pick a Lead" / "Pick a People Directory entry"
// instead of a raw table name.
const LOOKUP_TARGET_LABELS: Record<string, string> = {
  crm_leads: 'Lead',
  crm_contacts: 'Contact',
  crm_accounts: 'Account',
  crm_deals: 'Deal',
  people_directory: 'People Directory entry',
};

/**
 * Read-only render for a formula custom field. Shows the computed value
 * (or — when blank / unevaluatable) plus the formula expression as a
 * subtitle so the admin remembers what they configured.
 */
function FormulaPreview({ field, computed }: { field: CustomField; computed: string }) {
  const orderStyle = useFieldOrderStyle(field.field_key);
  return (
    <div style={{ marginBottom: 12, ...orderStyle }}>
      <label style={{ display: 'block', fontSize: 11, color: 'var(--text-dim)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: 0.5, marginBottom: 4 }}>
        {field.label} <span style={{ fontSize: 9, padding: '1px 6px', borderRadius: 3, background: 'var(--s3)', color: 'var(--text-dim)', marginLeft: 4 }}>FORMULA</span>
      </label>
      <div style={{ background: 'var(--s3)', border: '1px solid var(--border)', borderRadius: 8, padding: '10px 12px', fontSize: 14, color: 'var(--text)', fontWeight: 600 }}>
        {computed || <span style={{ color: 'var(--text-dim)', fontWeight: 400 }}>—</span>}
      </div>
      {field.formula && (
        <div style={{ fontSize: 10, color: 'var(--text-dim)', marginTop: 4, fontFamily: 'ui-monospace, SFMono-Regular, monospace' }}>
          = {field.formula}
        </div>
      )}
    </div>
  );
}

/**
 * Client-side formula evaluator. Mirrors the backend's narrow language
 * exactly: + - * / parens, comparisons, IF / MIN / MAX / ROUND, and
 * {field_key} references. Tiny recursive-descent so this stays bundled
 * cheap; no `eval` or external dependency. Returns a string (formatted
 * number or stringified value) for direct rendering. Empty string when
 * the expression can't be evaluated — so the UI degrades to a dash.
 */
export function evaluateClientFormula(expr: string, vals: Record<string, unknown>): string {
  if (!expr || !expr.trim()) return '';
  try {
    const tokens = formulaTokenize(expr);
    const parser = new FormulaParser(tokens, vals);
    const v = parser.parseExpression();
    parser.expectEnd();
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) return '';
      // Avoid trailing zeros for integers; otherwise 2 decimal places.
      return Number.isInteger(v) ? String(v) : v.toFixed(2);
    }
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    return String(v);
  } catch {
    return '';
  }
}

type Tok =
  | { kind: 'num'; value: number }
  | { kind: 'str'; value: string }
  | { kind: 'ref'; key: string }
  | { kind: 'ident'; name: string }
  | { kind: 'op'; op: string }
  | { kind: 'lparen' }
  | { kind: 'rparen' }
  | { kind: 'comma' };

function formulaTokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (' \t\n\r'.includes(c)) { i++; continue; }
    if (c === '(') { out.push({ kind: 'lparen' }); i++; continue; }
    if (c === ')') { out.push({ kind: 'rparen' }); i++; continue; }
    if (c === ',') { out.push({ kind: 'comma' }); i++; continue; }
    if ('+-*/'.includes(c)) { out.push({ kind: 'op', op: c }); i++; continue; }
    if (c === '<' || c === '>' || c === '=' || c === '!') {
      if (src[i + 1] === '=') { out.push({ kind: 'op', op: c + '=' }); i += 2; continue; }
      if (c === '<' || c === '>') { out.push({ kind: 'op', op: c }); i++; continue; }
      throw new Error('bad op');
    }
    if (c === '{') {
      const end = src.indexOf('}', i + 1);
      if (end < 0) throw new Error('unterminated ref');
      const k = src.slice(i + 1, end).trim();
      if (!/^[a-z][a-z0-9_]*$/.test(k)) throw new Error('bad key');
      out.push({ kind: 'ref', key: k });
      i = end + 1; continue;
    }
    if (c === '"' || c === "'") {
      const end = src.indexOf(c, i + 1);
      if (end < 0) throw new Error('unterminated string');
      out.push({ kind: 'str', value: src.slice(i + 1, end) });
      i = end + 1; continue;
    }
    if (/[0-9.]/.test(c)) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j++;
      const n = Number(src.slice(i, j));
      if (!Number.isFinite(n)) throw new Error('bad num');
      out.push({ kind: 'num', value: n });
      i = j; continue;
    }
    if (/[a-zA-Z_]/.test(c)) {
      let j = i;
      while (j < src.length && /[a-zA-Z0-9_]/.test(src[j])) j++;
      out.push({ kind: 'ident', name: src.slice(i, j) });
      i = j; continue;
    }
    throw new Error('bad char');
  }
  return out;
}

const FN_NAMES = new Set(['IF', 'MIN', 'MAX', 'ROUND']);

class FormulaParser {
  private pos = 0;
  constructor(private tokens: Tok[], private vals: Record<string, unknown>) {}
  expectEnd() { if (this.pos !== this.tokens.length) throw new Error('trailing'); }

  parseExpression(): number | string | boolean {
    const left = this.parseAdd();
    const t = this.peek();
    if (t && t.kind === 'op' && (t.op === '<' || t.op === '>' || t.op === '<=' || t.op === '>=' || t.op === '==' || t.op === '!=')) {
      this.pos++;
      const right = this.parseAdd();
      const a = numOrPrim(left), b = numOrPrim(right);
      switch (t.op) {
        case '<':  return (a as number) <  (b as number);
        case '>':  return (a as number) >  (b as number);
        case '<=': return (a as number) <= (b as number);
        case '>=': return (a as number) >= (b as number);
        case '==': return a === b;
        case '!=': return a !== b;
      }
    }
    return left;
  }

  private parseAdd(): number | string {
    let left = this.parseMul();
    while (true) {
      const t = this.peek();
      if (!t || t.kind !== 'op' || (t.op !== '+' && t.op !== '-')) break;
      this.pos++;
      const right = this.parseMul();
      left = (t.op === '+' ? num(left) + num(right) : num(left) - num(right));
    }
    return left;
  }

  private parseMul(): number | string {
    let left = this.parseUnary();
    while (true) {
      const t = this.peek();
      if (!t || t.kind !== 'op' || (t.op !== '*' && t.op !== '/')) break;
      this.pos++;
      const right = this.parseUnary();
      if (t.op === '*') left = num(left) * num(right);
      else { const d = num(right); left = d === 0 ? 0 : num(left) / d; }
    }
    return left;
  }

  private parseUnary(): number | string {
    const t = this.peek();
    if (t && t.kind === 'op' && (t.op === '+' || t.op === '-')) {
      this.pos++;
      const v = num(this.parseUnary());
      return t.op === '-' ? -v : v;
    }
    return this.parsePrimary();
  }

  private parsePrimary(): number | string {
    const t = this.advance();
    if (!t) throw new Error('end');
    if (t.kind === 'num') return t.value;
    if (t.kind === 'str') return t.value;
    if (t.kind === 'ref') {
      const v = this.vals[t.key];
      if (v === undefined || v === null || v === '') return 0;
      const n = Number(v as any);
      return Number.isFinite(n) ? n : String(v);
    }
    if (t.kind === 'lparen') {
      const v = this.parseExpression();
      const r = this.advance();
      if (!r || r.kind !== 'rparen') throw new Error('expected )');
      return numOrPrim(v);
    }
    if (t.kind === 'ident') {
      const name = t.name.toUpperCase();
      if (!FN_NAMES.has(name)) throw new Error('unknown fn');
      const lp = this.advance(); if (!lp || lp.kind !== 'lparen') throw new Error('expected (');
      const args: Array<number | string | boolean> = [];
      if (this.peek()?.kind !== 'rparen') {
        args.push(this.parseExpression());
        while (this.peek()?.kind === 'comma') { this.pos++; args.push(this.parseExpression()); }
      }
      const rp = this.advance(); if (!rp || rp.kind !== 'rparen') throw new Error('expected )');
      switch (name) {
        case 'IF':    return numOrPrim((args[0] ? args[1] : args[2])) as number | string;
        case 'MIN':   return Math.min(...args.map(num));
        case 'MAX':   return Math.max(...args.map(num));
        case 'ROUND': {
          const v = num(args[0]);
          const d = args.length > 1 ? Math.max(0, Math.min(10, Math.floor(num(args[1])))) : 0;
          const f = Math.pow(10, d);
          return Math.round(v * f) / f;
        }
      }
      throw new Error('unknown fn');
    }
    throw new Error('bad token');
  }

  private peek(): Tok | undefined { return this.tokens[this.pos]; }
  private advance(): Tok | undefined { return this.tokens[this.pos++]; }
}

function num(v: number | string | boolean): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v == null || v === '') return 0;
  const n = Number(v as any);
  return Number.isFinite(n) ? n : 0;
}

function numOrPrim(v: number | string | boolean): number | string {
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v;
}
