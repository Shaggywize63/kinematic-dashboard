'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { crmSettings } from '../../lib/crmApi';
import {
  SECTION_REGISTRY, SECTION_GROUP_ORDER, type SectionDef, type SectionGroup,
  type SectionOverrides, buildSectionHelpers,
} from '../../lib/crmSections';

/**
 * Client Management → Pages & sections.
 *
 * Which cards a client's pages show, and what they are called. Lead detail today; the editor is driven
 * entirely by SECTION_REGISTRY, so another surface becomes a data change in `lib/crmSections.ts` rather than
 * new UI here.
 *
 * It saves through `/api/v1/crm/section-overrides/:clientId`, which resolves the CLIENT's own organisation on
 * the server. That matters: in Client Management the operator is not acting as the client, so anything written
 * through the ordinary settings endpoint would land on the operator's own row and never reach a device.
 *
 * Independent of the client form's Save, like the notifications and WhatsApp panels: a section change must not
 * ride along with — or be blocked by — a module or profile edit. The panel is only rendered for an existing
 * client, because there is no settings row to write until the client exists.
 */

type Props = { clientId: string; clientName?: string };

const C = {
  s3: '#14161C', s4: '#1B1E26', border: 'rgba(255,255,255,0.08)',
  white: '#F5F7FA', gray: '#9BA3AF', grayd: '#6B7280',
  blue: '#3E9EFF', green: '#34D399', red: '#F87171', amber: '#FBBF24',
};

const PLATFORM_LABEL: Record<string, string> = { web: 'Web', ios: 'iOS', android: 'Android' };

export default function ClientSectionsPanel({ clientId, clientName }: Props) {
  const [overrides, setOverrides] = useState<SectionOverrides>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draftLabel, setDraftLabel] = useState('');
  /** What the server last confirmed, so Save can send only what changed and Discard can go back. */
  const savedRef = useRef<SectionOverrides>({});

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const res = await crmSettings.getSections(clientId);
      const next = res.data?.section_overrides ?? {};
      savedRef.current = next;
      setOverrides(next);
    } catch (e) {
      // The server refuses rather than guesses when a client has no organisation of its own (no users yet, or
      // users split across two). Say so instead of showing an editor whose Save cannot work.
      setError(e instanceof Error ? e.message : 'Could not load this client’s sections');
    } finally {
      setLoading(false);
    }
  }, [clientId]);

  useEffect(() => { void load(); }, [load]);

  const helpers = useMemo(() => buildSectionHelpers(overrides), [overrides]);

  const dirty = useMemo(
    () => JSON.stringify(overrides) !== JSON.stringify(savedRef.current),
    [overrides],
  );

  const matches = useCallback((d: SectionDef) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return d.label.toLowerCase().includes(q)
      || d.blurb.toLowerCase().includes(q)
      || d.key.toLowerCase().includes(q)
      || (overrides[d.key]?.label ?? '').toLowerCase().includes(q);
  }, [query, overrides]);

  const groups = useMemo(() => {
    const out: Array<{ group: SectionGroup; defs: SectionDef[] }> = [];
    for (const group of SECTION_GROUP_ORDER) {
      const defs = SECTION_REGISTRY.filter((d) => d.group === group && matches(d));
      if (defs.length) out.push({ group, defs });
    }
    return out;
  }, [matches]);

  const total = SECTION_REGISTRY.length;
  const onCount = SECTION_REGISTRY.filter((d) => !helpers.isHidden(d.key)).length;

  const setHidden = (key: string, hidden: boolean) => {
    setNotice(null);
    setOverrides((p) => {
      const next = { ...p, [key]: { ...(p[key] || {}), hidden } };
      // Showing a section again with no other setting on it leaves no entry at all, which is how it goes back
      // to its built-in default rather than being stored as an explicit "shown" forever.
      if (!hidden && !next[key]?.label && next[key]?.order === undefined) delete next[key];
      return next;
    });
  };

  const commitLabel = (key: string) => {
    const t = draftLabel.trim();
    setOverrides((p) => {
      const cur = { ...(p[key] || {}) };
      if (t) cur.label = t; else delete cur.label;
      const next = { ...p, [key]: cur };
      if (Object.keys(cur).length === 0) delete next[key];
      return next;
    });
    setRenaming(null); setDraftLabel('');
  };

  const save = async () => {
    setSaving(true); setError(null); setNotice(null);
    try {
      // Send only what changed, with an explicit null for anything removed — the endpoint merges per key, so
      // a key left out keeps its stored value rather than being cleared.
      const patch: Record<string, { hidden?: boolean | null; label?: string | null } | null> = {};
      for (const key of new Set([...Object.keys(overrides), ...Object.keys(savedRef.current)])) {
        const now = overrides[key];
        const before = savedRef.current[key];
        if (JSON.stringify(now) === JSON.stringify(before)) continue;
        if (!now) { patch[key] = null; continue; }
        patch[key] = {
          hidden: now.hidden ?? null,
          label: now.label ?? null,
        };
      }
      if (Object.keys(patch).length === 0) { setSaving(false); return; }
      const res = await crmSettings.saveSections(clientId, patch);
      const next = res.data?.section_overrides ?? {};
      savedRef.current = next;
      setOverrides(next);
      setNotice('Saved. Apps pick this up on their next load.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  const discard = () => { setOverrides(savedRef.current); setNotice(null); setError(null); setRenaming(null); };

  const box: React.CSSProperties = {
    background: C.s3, borderRadius: 16, padding: 16, border: `1px solid ${C.border}`,
  };

  if (loading) {
    return <div style={{ ...box, fontSize: 12, color: C.grayd }}>Loading sections…</div>;
  }

  if (error && !Object.keys(overrides).length && !dirty) {
    return (
      // Carries `client-sections-panel` as well, so that id means "the panel rendered" whatever state it
      // is in — a test waiting on the panel should not hang just because this client cannot be configured.
      <div data-testid="client-sections-panel" style={{ ...box, fontSize: 12, color: C.gray, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ color: C.amber, fontWeight: 600 }}>Sections cannot be configured for this client yet</div>
        <div data-testid="sections-error">{error}</div>
        <button type="button" onClick={() => void load()} style={{ alignSelf: 'flex-start', background: C.s4, color: C.white, border: `1px solid ${C.border}`, borderRadius: 10, padding: '6px 12px', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' }}>
          Try again
        </button>
      </div>
    );
  }

  return (
    <div style={box} data-testid="client-sections-panel">
      {/* Summary + search. The count has to be visible without opening a group, so an operator can see at a
          glance that this client has had sections turned off at all. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
        <div style={{ fontSize: 12, color: C.gray, flex: '1 1 240px', minWidth: 0 }}>
          <b style={{ color: C.white }} data-testid="sections-count">{onCount}/{total}</b> sections shown
          {clientName ? <> on <b style={{ color: C.white }}>{clientName}</b></> : null}
          <span style={{ color: C.grayd }}> · lead detail</span>
        </div>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search sections…"
          data-testid="sections-search"
          style={{ background: C.s4, border: `1px solid ${C.border}`, borderRadius: 10, padding: '7px 10px', fontSize: 12, color: C.white, minWidth: 160, flex: '0 1 220px', fontFamily: 'inherit' }}
        />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {groups.map(({ group, defs }) => {
          const ids = defs.map((d) => d.key);
          const hideable = defs.filter((d) => !d.locked);
          const groupOn = ids.filter((k) => !helpers.isHidden(k)).length;
          const allOn = hideable.every((d) => !helpers.isHidden(d.key));
          // Open by default, unlike the module groups next door — and for the opposite reason. Modules are
          // granted a few at a time, so folding hides the noise; sections are all ON unless somebody turns
          // one off, so folding by default would show an operator nothing but six headings on every client
          // nobody has configured yet, which is all of them. 23 rows is small enough to show.
          const expanded = open[group] ?? true;
          const setOpenG = (v: boolean) => setOpen((p) => ({ ...p, [group]: v }));

          return (
            <div key={group}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: expanded ? 8 : 0, gap: 8 }}>
                <button
                  type="button"
                  onClick={() => setOpenG(!expanded)}
                  aria-expanded={expanded}
                  data-testid={`section-group-${group}`}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'transparent', border: 'none', padding: '4px 0', cursor: 'pointer', fontFamily: 'inherit', color: 'inherit', textAlign: 'left', minWidth: 0 }}
                >
                  <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke={C.grayd} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" style={{ transform: expanded ? 'rotate(90deg)' : 'none', transition: 'transform .15s', flexShrink: 0 }}><path d="M9 18l6-6-6-6" /></svg>
                  <span style={{ fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: 0.5, color: C.grayd }}>{group}</span>
                  <span style={{ fontSize: 11, fontWeight: 700, color: groupOn === ids.length ? C.grayd : C.amber }}>{groupOn}/{ids.length}</span>
                </button>
                {hideable.length > 0 && (
                  <span
                    onClick={() => { setOpenG(true); hideable.forEach((d) => setHidden(d.key, allOn)); }}
                    style={{ fontSize: 11, fontWeight: 600, color: C.blue, cursor: 'pointer', whiteSpace: 'nowrap' }}
                  >
                    {allOn ? 'Hide all' : 'Show all'}
                  </span>
                )}
              </div>

              <div hidden={!expanded} style={{ display: expanded ? 'flex' : 'none', flexDirection: 'column', gap: 6 }}>
                {defs.map((d) => {
                  const hidden = helpers.isHidden(d.key);
                  const custom = overrides[d.key]?.label;
                  return (
                    <div
                      key={d.key}
                      style={{
                        display: 'flex', alignItems: 'flex-start', gap: 10, padding: '9px 10px', borderRadius: 10,
                        background: hidden ? 'transparent' : 'rgba(62,158,255,0.07)',
                        border: `1px solid ${hidden ? C.border : 'rgba(62,158,255,0.35)'}`,
                        opacity: hidden ? 0.62 : 1, transition: 'all .15s',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => !d.locked && setHidden(d.key, !hidden)}
                        disabled={d.locked}
                        aria-pressed={!hidden}
                        aria-label={`${custom || d.label}: ${hidden ? 'hidden' : 'shown'}`}
                        data-testid={`section-toggle-${d.key}`}
                        title={d.locked ? 'The page needs this to show whose record it is' : undefined}
                        style={{
                          marginTop: 1, width: 17, height: 17, flexShrink: 0, borderRadius: 5, padding: 0,
                          background: hidden ? C.s4 : C.blue,
                          border: `1.5px solid ${hidden ? C.border : C.blue}`,
                          cursor: d.locked ? 'not-allowed' : 'pointer',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                        }}
                      >
                        {!hidden && <svg width={10} height={10} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={4}><path d="M20 6L9 17l-5-5" /></svg>}
                      </button>

                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                          {renaming === d.key ? (
                            <input
                              autoFocus
                              value={draftLabel}
                              maxLength={60}
                              onChange={(e) => setDraftLabel(e.target.value)}
                              onBlur={() => commitLabel(d.key)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') { e.preventDefault(); commitLabel(d.key); }
                                if (e.key === 'Escape') { setRenaming(null); setDraftLabel(''); }
                              }}
                              data-testid={`section-label-input-${d.key}`}
                              placeholder={d.label}
                              style={{ background: C.s4, border: `1px solid ${C.blue}`, borderRadius: 7, padding: '3px 7px', fontSize: 12.5, color: C.white, fontFamily: 'inherit', minWidth: 140 }}
                            />
                          ) : (
                            <>
                              <span style={{ fontSize: 12.5, fontWeight: 600, color: hidden ? C.gray : C.white }}>
                                {custom || d.label}
                              </span>
                              {custom && (
                                <span style={{ fontSize: 10, color: C.grayd }} title={`Built-in name: ${d.label}`}>
                                  (was {d.label})
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => { setRenaming(d.key); setDraftLabel(custom || ''); }}
                                data-testid={`section-rename-${d.key}`}
                                style={{ background: 'transparent', border: 'none', color: C.blue, fontSize: 10.5, cursor: 'pointer', padding: 0, fontFamily: 'inherit' }}
                              >
                                Rename
                              </button>
                              {d.locked && (
                                <span style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: 0.4, textTransform: 'uppercase', color: C.grayd, border: `1px solid ${C.border}`, borderRadius: 5, padding: '1px 5px' }}>
                                  Always on
                                </span>
                              )}
                            </>
                          )}
                        </div>
                        <div style={{ fontSize: 11, color: C.grayd, marginTop: 2 }}>{d.blurb}</div>
                        {/* Where it exists. A switch that cannot reach a platform should say so here rather
                            than leave the operator wondering why nothing changed on that device. */}
                        <div style={{ fontSize: 10, color: C.grayd, marginTop: 3, display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                          {(['web', 'ios', 'android'] as const).map((p) => (
                            <span
                              key={p}
                              style={{
                                border: `1px solid ${C.border}`, borderRadius: 5, padding: '0 5px',
                                color: d.on.includes(p) ? C.gray : 'rgba(107,114,128,0.45)',
                                textDecoration: d.on.includes(p) ? 'none' : 'line-through',
                              }}
                            >
                              {PLATFORM_LABEL[p]}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
        {groups.length === 0 && (
          <div style={{ fontSize: 12, color: C.grayd }}>Nothing matches “{query}”.</div>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 16, flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={() => void save()}
          disabled={!dirty || saving}
          data-testid="sections-save"
          style={{
            background: dirty ? C.blue : C.s4, color: dirty ? '#06121F' : C.grayd,
            border: `1px solid ${dirty ? C.blue : C.border}`, borderRadius: 10, padding: '7px 14px',
            fontSize: 12, fontWeight: 700, cursor: dirty && !saving ? 'pointer' : 'default', fontFamily: 'inherit',
          }}
        >
          {saving ? 'Saving…' : 'Save sections'}
        </button>
        {dirty && !saving && (
          <button type="button" onClick={discard} data-testid="sections-discard" style={{ background: 'transparent', color: C.gray, border: `1px solid ${C.border}`, borderRadius: 10, padding: '7px 12px', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' }}>
            Discard
          </button>
        )}
        {notice && <span style={{ fontSize: 11.5, color: C.green }} data-testid="sections-notice">{notice}</span>}
        {error && <span style={{ fontSize: 11.5, color: C.red }} data-testid="sections-error">{error}</span>}
        {!dirty && !notice && !error && (
          <span style={{ fontSize: 11, color: C.grayd }}>Saved separately from the client’s other settings.</span>
        )}
      </div>
    </div>
  );
}
