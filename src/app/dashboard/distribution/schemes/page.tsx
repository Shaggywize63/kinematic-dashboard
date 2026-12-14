'use client';
/**
 * Schemes — a maintenance screen, not just a list.
 *
 * Client feedback item 4: "active promotional schemes and trade offers must be
 * regularly updated." The page used to show `is_active` as the status, which
 * only records that a version has not been superseded — every scheme in the
 * database reads `active` while having expired in August. So the page said
 * "4 active schemes" on a day when nothing was running at all.
 *
 * The status shown now is the one the server derives from the validity window
 * (live / scheduled / expired / retired), the counts sit at the top so a stale
 * book is visible on opening the page, a live scheme ending within the week is
 * called out, and an expiring one can have its end date pushed out from here
 * without re-keying the rule.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import api from '../../../../lib/api';
import { Card, PageHeader, Pill, Th, Td, Btn, fmtDate } from '../../../../components/distribution/Atoms';
import { useTableSort, SortLabel } from '../../../../lib/tableSort';
import { usePagination } from '../../../../components/shared/Pagination';
import SchemeBuilder, { SCHEME_TYPE_LABEL, SchemeType } from '../../../../components/distribution/SchemeBuilder';
import { AlertTriangle, CalendarPlus } from 'lucide-react';
import { InlineIcon } from '../../../../components/ui/PageIcon';

type Status = 'live' | 'scheduled' | 'expired' | 'retired';

const STATUS_COLOR: Record<Status, 'green' | 'blue' | 'amber' | 'gray'> = {
  live: 'green', scheduled: 'blue', expired: 'amber', retired: 'gray',
};
const STATUS_LABEL: Record<Status, string> = {
  live: 'Live', scheduled: 'Scheduled', expired: 'Expired', retired: 'Retired',
};
const FILTERS: Array<{ key: '' | Status; label: string }> = [
  { key: '', label: 'All' },
  { key: 'live', label: 'Live' },
  { key: 'scheduled', label: 'Scheduled' },
  { key: 'expired', label: 'Expired' },
  { key: 'retired', label: 'Retired' },
];

// Type-aware column sorting for the schemes table (raw values per key).
const schemeVal = (s: any, key: string): unknown => {
  switch (key) {
    case 'code': return s.code;
    case 'name': return s.name;
    case 'type': return s.type;
    case 'priority': return s.priority;
    case 'validity': return s.valid_from;
    case 'version': return s.version;
    // Sort by how much life is left, so what needs attention rises together.
    case 'status': return s.days_left ?? 99999;
    default: return s[key];
  }
};

/** "ends today" / "3 days left" / "ended 18 Aug" — what a trade-marketing user needs. */
function whenText(s: any): string {
  if (s.status === 'retired') return 'superseded or retired by hand';
  if (s.status === 'scheduled') {
    const d = s.days_until_start;
    return d === 0 ? 'starts today' : `starts in ${d} day${d === 1 ? '' : 's'}`;
  }
  if (s.status === 'expired') return `ended ${fmtDate(s.valid_to)}`;
  if (s.days_left == null) return 'no end date';
  if (s.days_left === 0) return 'ends today';
  return `${s.days_left} day${s.days_left === 1 ? '' : 's'} left`;
}

export default function SchemesPage() {
  const [items, setItems] = useState<any[]>([]);
  const [counts, setCounts] = useState<Partial<Record<Status, number>>>({});
  const [endingSoon, setEndingSoon] = useState(0);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [status, setStatus] = useState<'' | Status>('');
  const [msg, setMsg] = useState<string | null>(null);
  const [extending, setExtending] = useState<string | null>(null);
  /** The row whose end date is being edited, and the date typed into it. */
  const [editing, setEditing] = useState<{ id: string; to: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const r: any = await api.getSchemes(status ? { status } : undefined);
      setItems(r?.data || r || []);
      // The roll-up rides alongside `data` and covers EVERY scheme, not just
      // the filtered page, so the chips keep their counts while filtered.
      if (r?.counts) setCounts(r.counts);
      if (typeof r?.ending_soon === 'number') setEndingSoon(r.ending_soon);
    } catch { /* leave the last good list up */ }
    setLoading(false);
  }, [status]);
  useEffect(() => { load(); }, [load]);

  const total = useMemo(
    () => (Object.values(counts) as number[]).reduce((a, b) => a + (b || 0), 0),
    [counts],
  );

  const { sorted, sort, toggle } = useTableSort<any>(items, schemeVal, { key: 'code', dir: 'asc' });
  const { pageItems: pagedSchemes, bar } = usePagination(sorted);

  /** Open the inline date editor, pre-filled a month out — the usual ask. */
  const openEditor = (s: any) => {
    const def = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    const current = String(s.valid_to || '').slice(0, 10);
    setMsg(null);
    // An expired scheme pre-fills a FUTURE date: its own end date is in the
    // past and the server would refuse it, which is right but unhelpful here.
    setEditing({ id: s.id, to: s.status === 'expired' || !current ? def : current });
  };

  /** Push the end date out in place. Blank means no end date at all. */
  const extend = async (s: any, to: string) => {
    setExtending(s.id); setMsg(null);
    try {
      const r: any = await api.extendScheme(s.id, to.trim() || null);
      setMsg(r?.message ? `${s.code}: ${r.message}` : `${s.code} updated.`);
      setEditing(null);
      await load();
    } catch (e: any) {
      setMsg(e?.message || `Could not change the end date on ${s.code}.`);
    }
    setExtending(null);
  };

  return (
    <div>
      <PageHeader
        title="Schemes"
        subtitle="Trade offers — buy-to-get free goods, quantity-slab discounts, buy-X-get-Y, and cart-value discounts. Versioned and applied automatically at order time."
        right={<Btn onClick={() => setShowForm((s) => !s)}>{showForm ? 'Cancel' : 'New Scheme'}</Btn>}
      />

      {/* What is actually running, before anything else on the page. */}
      <Card style={{ marginBottom: 14 }}>
        <div role="group" aria-label="Filter by status" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {FILTERS.map((f) => {
            const n = f.key ? (counts[f.key] ?? 0) : total;
            const on = status === f.key;
            return (
              <button
                key={f.key || 'all'}
                onClick={() => setStatus(f.key)}
                aria-pressed={on}
                style={{
                  background: on ? 'var(--primary)' : 'var(--s2)',
                  color: on ? '#fff' : 'var(--text)',
                  border: '1px solid var(--border)', borderRadius: 999,
                  padding: '6px 14px', fontSize: 13, cursor: 'pointer',
                }}
              >
                {f.label} <span style={{ opacity: 0.75 }}>{n}</span>
              </button>
            );
          })}
        </div>
        {!loading && !counts.live && total > 0 && (
          <div style={{ marginTop: 12, fontSize: 13, color: 'var(--warning, #d97706)', display: 'flex', alignItems: 'center', gap: 6 }}>
            <InlineIcon icon={AlertTriangle} size={14} />
            Nothing is running today. {counts.expired ? `${counts.expired} scheme${counts.expired === 1 ? ' has' : 's have'} expired` : 'Every scheme is retired or scheduled'} — extend one or create a new version.
          </div>
        )}
        {endingSoon > 0 && (
          <div style={{ marginTop: 12, fontSize: 13, color: 'var(--warning, #d97706)', display: 'flex', alignItems: 'center', gap: 6 }}>
            <InlineIcon icon={AlertTriangle} size={14} />
            {endingSoon} live scheme{endingSoon === 1 ? '' : 's'} end{endingSoon === 1 ? 's' : ''} within a week.
          </div>
        )}
        {msg && <div style={{ marginTop: 12, fontSize: 13, color: 'var(--text-dim)' }}>{msg}</div>}
      </Card>

      {showForm && (
        <Card style={{ marginBottom: 22 }}>
          <SchemeBuilder onCancel={() => setShowForm(false)} onSaved={() => { setShowForm(false); load(); }} />
        </Card>
      )}

      <Card>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr>
            <Th><SortLabel label="Code" sortKey="code" sort={sort} onToggle={toggle} /></Th>
            <Th><SortLabel label="Name" sortKey="name" sort={sort} onToggle={toggle} /></Th>
            <Th><SortLabel label="Type" sortKey="type" sort={sort} onToggle={toggle} /></Th>
            <Th>What it gives</Th>
            <Th><SortLabel label="Priority" sortKey="priority" sort={sort} onToggle={toggle} /></Th>
            <Th><SortLabel label="Validity" sortKey="validity" sort={sort} onToggle={toggle} /></Th>
            <Th><SortLabel label="Version" sortKey="version" sort={sort} onToggle={toggle} /></Th>
            <Th><SortLabel label="Status" sortKey="status" sort={sort} onToggle={toggle} /></Th>
            <Th />
          </tr></thead>
          <tbody>
            {loading ? <tr><Td colSpan={9 as any}>Loading…</Td></tr> :
              pagedSchemes.map((s) => {
              // Bound once per row so the handlers below keep the narrowing.
              const ed = editing && editing.id === s.id ? editing : null;
              return (
                <tr key={s.id}>
                  <Td style={{ fontWeight: 700, fontFamily: 'JetBrains Mono, monospace' }}><a href={`/dashboard/distribution/schemes/${s.id}`} style={{ color: 'var(--primary)' }}>{s.code}</a></Td>
                  <Td><a href={`/dashboard/distribution/schemes/${s.id}`} style={{ color: 'var(--text)' }}>{s.name}</a></Td>
                  <Td><Pill color="blue">{SCHEME_TYPE_LABEL[s.type as SchemeType] || s.type}</Pill></Td>
                  <Td style={{ fontSize: 12, color: 'var(--text-dim)', maxWidth: 320 }}>{s.summary || '—'}</Td>
                  <Td>{s.priority}</Td>
                  <Td style={{ fontSize: 12 }}>{fmtDate(s.valid_from)} → {s.valid_to ? fmtDate(s.valid_to) : '∞'}</Td>
                  <Td style={{ fontFamily: 'JetBrains Mono, monospace' }}>v{s.version}</Td>
                  <Td>
                    <Pill color={STATUS_COLOR[s.status as Status] || 'gray'}>{STATUS_LABEL[s.status as Status] || s.status}</Pill>
                    <div style={{ fontSize: 11, color: s.ending_soon ? 'var(--warning, #d97706)' : 'var(--text-dim)', marginTop: 4 }}>{whenText(s)}</div>
                  </Td>
                  <Td>
                    {/* Only a version that has not been superseded can have its window moved. */}
                    {s.status !== 'retired' && s.is_active && (
                      ed ? (
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          <input
                            type="date"
                            aria-label={`New end date for ${s.code}`}
                            value={ed.to}
                            onChange={(e) => setEditing({ id: s.id, to: e.target.value })}
                            style={{ background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 8, padding: '6px 8px', color: 'var(--text)', fontSize: 12 }}
                          />
                          <Btn onClick={() => extend(s, ed.to)} disabled={extending === s.id}>
                            {extending === s.id ? 'Saving…' : 'Save'}
                          </Btn>
                          <Btn variant="ghost" onClick={() => setEditing(null)}>Cancel</Btn>
                        </div>
                      ) : (
                        <Btn variant="ghost" onClick={() => openEditor(s)} icon={<InlineIcon icon={CalendarPlus} />}>
                          {s.status === 'expired' ? 'Reopen' : 'Extend'}
                        </Btn>
                      )
                    )}
                  </Td>
                </tr>
              );
              })}
            {!loading && !items.length && (
              <tr><Td colSpan={9 as any} style={{ textAlign: 'center', color: 'var(--text-dim)' }}>
                {status ? `No ${STATUS_LABEL[status as Status].toLowerCase()} schemes.` : 'No schemes yet.'}
              </Td></tr>
            )}
          </tbody>
        </table>
      </Card>
      {bar}
    </div>
  );
}
