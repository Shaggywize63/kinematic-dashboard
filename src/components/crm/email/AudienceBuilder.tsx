'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { crmLeadSources, crmSettings, crmCitiesApi, type EmailAudience } from '../../../lib/crmApi';
import { extractLeadStatuses, type LeadStatusOption } from '../../../lib/crmLeadStatuses';

/**
 * Who a campaign goes to, built by CLICKING rather than by typing.
 *
 * The screen this replaces asked for the audience as three comma-separated
 * free-text boxes — Status "new, contacted", City "Mumbai, Delhi", Tags
 * "webinar, vip". Nothing validated them and nothing offered the real values,
 * so a typo or a status this client had renamed silently produced the wrong
 * audience (or none), and the only way to find out was to remember to press
 * "Preview audience". For a control whose output is "these people get an email
 * that cannot be unsent", recall-and-retype is the wrong interaction.
 *
 * Every value here already exists somewhere the dashboard reads:
 *   - Status  — the client's OWN configured statuses, labels and colours, from
 *               crm/settings via extractLeadStatuses (the Leads page's source).
 *   - Source  — crm/lead-sources. The campaign service has always segmented on
 *               source, but the UI never offered it.
 *   - City    — the CRM city master, as type-ahead suggestions.
 * Tags have no catalogue endpoint, so they stay free entry — but as discrete
 * chips you can see and remove, not a string to be re-split on commas.
 *
 * `value` is the EmailAudience itself, so the parent hands it straight to
 * preview/create with no re-parsing in between.
 */

const T = {
  border: 'var(--border)', text: 'var(--text)', sec: 'var(--textSec)', tert: 'var(--textTert)',
  field: 'var(--s4)', red: '#E01E2C', green: '#00D97E',
};
const label: React.CSSProperties = {
  display: 'block', fontSize: 11, fontWeight: 700, color: T.sec,
  textTransform: 'uppercase', letterSpacing: '0.8px', marginBottom: 6,
};
const field: React.CSSProperties = {
  width: '100%', background: T.field, border: `1px solid ${T.border}`, padding: '10px 12px',
  borderRadius: 9, color: T.text, outline: 'none', fontSize: 13, boxSizing: 'border-box',
};

/** The built-ins, used only until / unless the client has its own set. */
const FALLBACK_STATUSES: LeadStatusOption[] = [
  { value: 'new', label: 'New' }, { value: 'contacted', label: 'Contacted' },
  { value: 'qualified', label: 'Qualified' }, { value: 'unqualified', label: 'Unqualified' },
  { value: 'converted', label: 'Converted' }, { value: 'lost', label: 'Lost' },
];

/** One toggleable option. Same affordance as the app-customization chips. */
function Toggle({ on, label: text, color, onClick }: { on: boolean; label: string; color?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 7, padding: '6px 12px', borderRadius: 999,
        border: `1px solid ${on ? (color || T.red) : T.border}`,
        background: on ? `color-mix(in srgb, ${color || T.red} 16%, transparent)` : 'transparent',
        color: on ? T.text : T.tert, fontSize: 12.5, fontWeight: 600, cursor: 'pointer',
        fontFamily: 'inherit',
      }}
    >
      {color && <span aria-hidden style={{ width: 8, height: 8, borderRadius: '50%', background: color, flexShrink: 0 }} />}
      {text}
    </button>
  );
}

/**
 * Free-entry values as removable chips. Enter or comma commits the token, so a
 * pasted "Mumbai, Delhi" still works — it just becomes two chips you can see.
 * Backspace on an empty box removes the last one.
 */
function TokenField({
  values, onChange, placeholder, suggestions, testId, ariaLabel,
}: {
  values: string[];
  onChange: (next: string[]) => void;
  placeholder: string;
  suggestions?: string[];
  testId: string;
  /** The box has no visible <label>, and an input carrying `list` reports as a
   *  combobox rather than a textbox, so name it explicitly for both screen
   *  readers and tests. */
  ariaLabel: string;
}) {
  const [draft, setDraft] = useState('');
  const listId = `${testId}-suggestions`;

  const commit = (raw: string) => {
    const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return;
    const next = [...values];
    for (const p of parts) if (!next.some((v) => v.toLowerCase() === p.toLowerCase())) next.push(p);
    onChange(next);
    setDraft('');
  };

  return (
    <div data-testid={testId}>
      <div style={{
        display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center',
        background: T.field, border: `1px solid ${T.border}`, borderRadius: 9, padding: '6px 8px', minHeight: 40,
      }}>
        {values.map((v) => (
          <span key={v} style={{
            display: 'inline-flex', alignItems: 'center', gap: 6, background: 'color-mix(in srgb, var(--primary) 14%, transparent)',
            border: `1px solid ${T.border}`, borderRadius: 999, padding: '3px 6px 3px 10px', fontSize: 12.5, color: T.text,
          }}>
            {v}
            <button
              type="button"
              onClick={() => onChange(values.filter((x) => x !== v))}
              aria-label={`Remove ${v}`}
              style={{ background: 'transparent', border: 'none', color: T.tert, cursor: 'pointer', fontSize: 14, lineHeight: 1, padding: '0 2px' }}
            >×</button>
          </span>
        ))}
        <input
          value={draft}
          aria-label={ariaLabel}
          list={suggestions && suggestions.length ? listId : undefined}
          onChange={(e) => {
            // Picking from the datalist fires change with the whole value.
            const v = e.target.value;
            if (suggestions?.some((s) => s === v)) commit(v); else setDraft(v);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); commit(draft); }
            else if (e.key === 'Backspace' && !draft && values.length) onChange(values.slice(0, -1));
          }}
          onBlur={() => commit(draft)}
          placeholder={values.length ? '' : placeholder}
          style={{ flex: 1, minWidth: 110, background: 'transparent', border: 'none', outline: 'none', color: T.text, fontSize: 13, fontFamily: 'inherit' }}
        />
      </div>
      {suggestions && suggestions.length > 0 && (
        <datalist id={listId}>{suggestions.map((s) => <option key={s} value={s} />)}</datalist>
      )}
    </div>
  );
}

export default function AudienceBuilder({
  value, onChange, disabled,
}: {
  value: EmailAudience;
  onChange: (next: EmailAudience) => void;
  disabled?: boolean;
}) {
  const [statuses, setStatuses] = useState<LeadStatusOption[]>(FALLBACK_STATUSES);
  const [sources, setSources] = useState<Array<{ id: string; name: string }>>([]);
  const [cities, setCities] = useState<string[]>([]);
  const loaded = useRef(false);

  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    // Each is optional: a failure just leaves that control on its fallback
    // rather than blocking the whole builder.
    crmSettings.get()
      .then((r) => { const s = extractLeadStatuses(r.data); if (s?.length) setStatuses(s); })
      .catch(() => {});
    crmLeadSources.list({ limit: 200 })
      .then((r) => setSources((r.data ?? []).filter((s) => s.is_active !== false).map((s) => ({ id: s.id, name: s.name }))))
      .catch(() => {});
    crmCitiesApi.list({ limit: 500 })
      .then((r) => setCities(Array.from(new Set((r.data ?? []).map((c) => c.name).filter(Boolean))).sort()))
      .catch(() => {});
  }, []);

  const set = (patch: Partial<EmailAudience>) => {
    const next: EmailAudience = { ...value, ...patch };
    // Keep the payload clean: an empty array means "no constraint", not
    // "match nothing", and the backend reads a missing key that way.
    (['status', 'source_ids', 'city', 'tags'] as const).forEach((k) => {
      if (Array.isArray(next[k]) && next[k]!.length === 0) delete next[k];
    });
    onChange(next);
  };

  const toggleIn = (key: 'status' | 'source_ids', v: string) => {
    const cur = value[key] ?? [];
    set({ [key]: cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v] } as Partial<EmailAudience>);
  };

  const chosen = useMemo(() => ({
    status: value.status ?? [], source_ids: value.source_ids ?? [],
    city: value.city ?? [], tags: value.tags ?? [],
  }), [value]);

  return (
    <div style={{ opacity: disabled ? 0.55 : 1, pointerEvents: disabled ? 'none' : 'auto' }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 13, color: T.text, cursor: 'pointer', marginBottom: 16 }}>
        <input
          type="checkbox"
          checked={value.marketing_consent === true}
          onChange={(e) => set({ marketing_consent: e.target.checked ? true : undefined })}
          style={{ accentColor: T.green }}
        />
        Only leads with marketing consent <span style={{ color: T.tert }}>(recommended)</span>
      </label>

      <div style={{ marginBottom: 16 }}>
        <span style={label}>Status</span>
        <div data-testid="audience-status" style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
          {statuses.map((s) => (
            <Toggle key={s.value} on={chosen.status.includes(s.value)} label={s.label} color={s.color}
              onClick={() => toggleIn('status', s.value)} />
          ))}
        </div>
        <div style={{ fontSize: 11, color: T.tert, marginTop: 6 }}>
          {chosen.status.length ? `${chosen.status.length} selected` : 'Any status'}
        </div>
      </div>

      {sources.length > 0 && (
        <div style={{ marginBottom: 16 }}>
          <span style={label}>Source</span>
          <div data-testid="audience-source" style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
            {sources.map((s) => (
              <Toggle key={s.id} on={chosen.source_ids.includes(s.id)} label={s.name}
                onClick={() => toggleIn('source_ids', s.id)} />
            ))}
          </div>
          <div style={{ fontSize: 11, color: T.tert, marginTop: 6 }}>
            {chosen.source_ids.length ? `${chosen.source_ids.length} selected` : 'Any source'}
          </div>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
        <div>
          <span style={label}>City</span>
          <TokenField testId="audience-city" ariaLabel="Add a city" values={chosen.city} suggestions={cities}
            placeholder="Any city — start typing…" onChange={(city) => set({ city })} />
        </div>
        <div>
          <span style={label}>Tags</span>
          <TokenField testId="audience-tags" ariaLabel="Add a tag" values={chosen.tags}
            placeholder="Any tag — type and press Enter" onChange={(tags) => set({ tags })} />
        </div>
        <div>
          <span style={label}>Type</span>
          <select
            value={value.is_b2c === undefined ? '' : String(value.is_b2c)}
            onChange={(e) => set({ is_b2c: e.target.value === '' ? undefined : e.target.value === 'true' })}
            style={{ ...field, appearance: 'auto' }}
          >
            <option value="">Any</option>
            <option value="true">B2C only</option>
            <option value="false">B2B only</option>
          </select>
        </div>
      </div>
    </div>
  );
}
