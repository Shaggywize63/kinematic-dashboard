'use client';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { crmTelephony, type CallRow, type CallSummary, type CallDirection, type CallStatus } from '../../../../lib/crmApi';
import { useCrmDateRange } from '../../../../stores/crmDateRangeStore';

const PAGE_SIZE = 50;
const IST = 'Asia/Kolkata';

function fmtDur(sec: number | null | undefined): string {
  if (sec == null) return '—';
  const m = Math.floor(sec / 60), s = sec % 60;
  return m ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
}
function fmtTime(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', { timeZone: IST, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true });
}
const STATUS_STYLE: Record<CallStatus, { bg: string; fg: string; label: string }> = {
  answered: { bg: 'rgba(22,163,74,.14)', fg: '#16a34a', label: 'Answered' },
  missed: { bg: 'rgba(220,38,38,.14)', fg: '#dc2626', label: 'Missed' },
  failed: { bg: 'rgba(217,119,6,.16)', fg: '#d97706', label: 'Failed' },
  unknown: { bg: 'var(--s2)', fg: 'var(--text-dim)', label: 'Unknown' },
};
const card: React.CSSProperties = { background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 12, padding: '14px 16px' };
const th: React.CSSProperties = { textAlign: 'left', padding: '10px 12px', fontSize: 11, fontWeight: 700, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: 0.4, whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '10px 12px', fontSize: 13, borderTop: '1px solid var(--border)', whiteSpace: 'nowrap' };
const input: React.CSSProperties = { padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--s2)', color: 'var(--text)', fontSize: 13 };

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div style={card}>
      <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: 0.4 }}>{label}</div>
      <div style={{ fontSize: 26, fontWeight: 800, marginTop: 4, color: tone || 'var(--text)' }}>{value}</div>
      {sub && <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 2 }}>{sub}</div>}
    </div>
  );
}

export default function CallsPage() {
  const dateRange = useCrmDateRange((s) => ({ from: s.from, to: s.to }));
  const [direction, setDirection] = useState<CallDirection | ''>('');
  const [status, setStatus] = useState<CallStatus | ''>('');
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<CallRow[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<CallSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { const t = setTimeout(() => setDebouncedQ(q.trim()), 350); return () => clearTimeout(t); }, [q]);
  // Any filter change goes back to the first page.
  useEffect(() => { setPage(1); }, [direction, status, debouncedQ, dateRange.from, dateRange.to]);

  const filters = useMemo(() => ({
    from: dateRange.from, to: dateRange.to, direction, status, q: debouncedQ || undefined,
  }), [dateRange.from, dateRange.to, direction, status, debouncedQ]);

  // The summary follows the date range + search but not the status chips, so the cards keep showing the whole picture.
  const summaryFilters = useMemo(() => ({
    from: dateRange.from, to: dateRange.to, q: debouncedQ || undefined,
  }), [dateRange.from, dateRange.to, debouncedQ]);

  useEffect(() => {
    let live = true;
    crmTelephony.callsSummary(summaryFilters)
      .then((r) => { if (live) setSummary(r.data); })
      .catch(() => { if (live) setSummary(null); });
    return () => { live = false; };
  }, [summaryFilters]);

  useEffect(() => {
    let live = true;
    setLoading(true); setError(null);
    crmTelephony.calls({ ...filters, page, limit: PAGE_SIZE })
      .then((r) => { if (!live) return; setRows(r.data || []); setTotal(r.pagination?.total ?? (r.data || []).length); })
      .catch((e: any) => {
        if (!live) return;
        const msg = e?.response?.status === 403 ? 'IVR calling is not enabled for this account.' : 'Could not load calls.';
        setError(msg); toast.error(msg);
      })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [filters, page]);

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const inc = summary?.incoming;

  return (
    <div>
      <h1 style={{ fontSize: 22, fontWeight: 800, marginBottom: 14 }}>Calls</h1>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12, marginBottom: 16 }}>
        <Stat label="Total calls" value={summary ? String(summary.total) : '—'}
          sub={summary ? `${summary.by_direction.incoming} incoming · ${summary.by_direction.outgoing} outgoing` : undefined} />
        <Stat label="Missed (incoming)" value={inc ? String(inc.missed) : '—'}
          sub={inc ? `${inc.missed_pct}% of ${inc.total} incoming` : undefined} tone={inc && inc.missed ? '#dc2626' : undefined} />
        <Stat label="Avg. answer time" value={summary?.avg_answer_sec != null ? fmtDur(summary.avg_answer_sec) : '—'}
          sub="Incoming answered calls" />
        <Stat label="Talk time" value={summary ? fmtDur(summary.total_talk_sec) : '—'} sub="All answered calls" />
      </div>

      {summary && summary.agents.length > 0 && (
        <div style={{ ...card, marginBottom: 16, padding: 0, overflowX: 'auto' }}>
          <div style={{ padding: '12px 16px', fontWeight: 700, fontSize: 14 }}>Answer time by staff</div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>Agent number</th><th style={th}>Calls answered</th><th style={th}>Avg. answer time</th><th style={th}>Slowest</th></tr></thead>
            <tbody>
              {summary.agents.map((a) => (
                <tr key={a.agent_number}>
                  <td style={td}>{a.agent_number === 'unknown' ? 'Unknown' : a.agent_number}</td>
                  <td style={td}>{a.answered}</td>
                  <td style={td}>{fmtDur(a.avg_answer_sec)}</td>
                  <td style={td}>{fmtDur(a.max_answer_sec)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <input style={{ ...input, minWidth: 220 }} placeholder="Search guest number" value={q} onChange={(e) => setQ(e.target.value)} />
        <select style={input} value={direction} onChange={(e) => setDirection(e.target.value as CallDirection | '')}>
          <option value="">All directions</option><option value="incoming">Incoming</option><option value="outgoing">Outgoing</option>
        </select>
        <select style={input} value={status} onChange={(e) => setStatus(e.target.value as CallStatus | '')}>
          <option value="">All outcomes</option><option value="answered">Answered</option><option value="missed">Missed</option><option value="failed">Failed</option>
        </select>
      </div>

      <div style={{ ...card, padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th style={th}>Time (IST)</th><th style={th}>Direction</th><th style={th}>Guest</th><th style={th}>Answered by</th>
              <th style={th}>Outcome</th><th style={th}>Answer time</th><th style={th}>Talk time</th><th style={th}>Missed-call message</th>
            </tr>
          </thead>
          <tbody>
            {loading && <tr><td style={td} colSpan={8}>Loading calls…</td></tr>}
            {!loading && error && <tr><td style={{ ...td, color: '#dc2626' }} colSpan={8}>{error}</td></tr>}
            {!loading && !error && rows.length === 0 && (
              <tr><td style={td} colSpan={8}>No calls in this range yet. Calls appear here as soon as the IVR reports them.</td></tr>
            )}
            {!loading && !error && rows.map((c) => {
              const st = STATUS_STYLE[c.call_status] ?? STATUS_STYLE.unknown;
              return (
                <tr key={c.id}>
                  <td style={td}>{fmtTime(c.started_at)}</td>
                  <td style={td}>{c.call_direction === 'incoming' ? '↙ Incoming' : c.call_direction === 'outgoing' ? '↗ Outgoing' : '—'}</td>
                  <td style={td}>{c.lead_name ? `${c.lead_name} · ` : ''}{c.customer_number || '—'}</td>
                  <td style={td}>{c.agent_number || '—'}</td>
                  <td style={td}><span style={{ background: st.bg, color: st.fg, borderRadius: 999, padding: '3px 10px', fontSize: 12, fontWeight: 700 }}>{st.label}</span></td>
                  <td style={td}>{c.call_direction === 'incoming' && c.call_status === 'answered' ? fmtDur(c.answer_delay_sec) : '—'}</td>
                  <td style={td}>{fmtDur(c.talk_sec)}</td>
                  <td style={td}>{c.call_status === 'missed' && c.call_direction === 'incoming' ? (c.missed_message_sent ? 'Sent' : 'Not sent') : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {total > PAGE_SIZE && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, justifyContent: 'flex-end', marginTop: 12, fontSize: 13 }}>
          <span style={{ color: 'var(--text-dim)' }}>Page {page} of {pages} · {total} calls</span>
          <button style={input} disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
          <button style={input} disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next</button>
        </div>
      )}
    </div>
  );
}
