'use client';

/**
 * A report, rendered in the chat as a table.
 *
 * Form: in a panel this narrow a separate chart is the wrong shape, so the
 * magnitude encoding lives IN the table — a proportional bar behind the one
 * column the report nominates (`bar_key`), measured against the largest value
 * in that column. One series, one hue, no axis and no legend, so there is no
 * categorical palette to get wrong and the row label carries identity rather
 * than colour.
 *
 * The bar is `var(--primary)` in both themes. The lighter red used for icons
 * in dark mode fails the mark-lightness band against the dark panel surface
 * (L 0.76 against a 0.48–0.70 band); the brand red passes against both the
 * light and the dark surface, so one validated hue serves both.
 *
 * Every piece of text wears a text token, never the series colour.
 */

export interface ReportColumn {
  key: string;
  label: string;
  format?: 'inr' | 'number' | 'percent' | 'text';
  align?: 'left' | 'right';
}

export interface ReportTableData {
  title?: string;
  subtitle?: string;
  columns?: ReportColumn[];
  rows?: Array<Record<string, unknown>>;
  bar_key?: string;
  total?: Record<string, unknown>;
  empty_note?: string;
}

const toNum = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : 0;
};

/** Indian-format currency, compact above a lakh so a column of rupees still
 *  fits a 380px panel without wrapping. */
function inr(v: unknown): string {
  const n = toNum(v);
  const sign = n < 0 ? '-' : '';
  const a = Math.abs(n);
  if (a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(a >= 1e8 ? 0 : 2)} Cr`;
  if (a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(a >= 1e6 ? 0 : 2)} L`;
  return `${sign}₹${Math.round(a).toLocaleString('en-IN')}`;
}

function cell(v: unknown, fmt?: ReportColumn['format']): string {
  if (v === null || v === undefined || v === '') return '—';
  switch (fmt) {
    case 'inr': return inr(v);
    case 'number': return toNum(v).toLocaleString('en-IN');
    case 'percent': return `${toNum(v).toFixed(toNum(v) >= 10 ? 0 : 1)}%`;
    default: return String(v);
  }
}

export default function ReportTableCard({ data }: { data: ReportTableData }) {
  const columns = Array.isArray(data?.columns) ? data.columns : [];
  const rows = Array.isArray(data?.rows) ? data.rows : [];
  if (!columns.length) return null;

  // Bars are scaled to the largest value in the column, not to the total —
  // a share-of-total bar on a long tail is all but invisible.
  const barKey = data.bar_key;
  const peak = barKey ? Math.max(...rows.map((r) => Math.abs(toNum(r[barKey]))), 0) : 0;

  const headCell = (c: ReportColumn): React.CSSProperties => ({
    textAlign: c.align === 'right' ? 'right' : 'left',
    padding: '0 6px 5px 0',
    fontSize: 10,
    letterSpacing: '.06em',
    textTransform: 'uppercase',
    fontWeight: 700,
    color: 'var(--text-dim)',
    whiteSpace: 'nowrap',
  });

  return (
    <div
      style={{
        background: 'var(--s3)',
        border: '1px solid var(--border)',
        borderRadius: 12,
        padding: 12,
        marginTop: 8,
        overflowX: 'auto',
      }}
    >
      {data.title && (
        <div style={{ fontSize: 12.5, fontWeight: 800, color: 'var(--text)' }}>{data.title}</div>
      )}
      {data.subtitle && (
        <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>{data.subtitle}</div>
      )}

      {!rows.length ? (
        <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 8 }}>
          {data.empty_note || 'Nothing to report for this period.'}
        </div>
      ) : (
        <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 10, fontSize: 12 }}>
          <thead>
            <tr>{columns.map((c) => <th key={c.key} style={headCell(c)}>{c.label}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const pct = barKey && peak > 0 ? (Math.abs(toNum(r[barKey])) / peak) * 100 : 0;
              return (
                <tr key={i} style={{ borderTop: '1px solid var(--border)' }}>
                  {columns.map((c) => {
                    const isBar = barKey === c.key;
                    return (
                      <td
                        key={c.key}
                        style={{
                          textAlign: c.align === 'right' ? 'right' : 'left',
                          padding: '6px 6px 6px 0',
                          color: 'var(--text)',
                          whiteSpace: 'nowrap',
                          position: isBar ? 'relative' : undefined,
                          fontVariantNumeric: c.format === 'text' ? undefined : 'tabular-nums',
                        }}
                      >
                        {/* The magnitude encoding: a recessive bar behind the
                            number it measures, so the column reads as a chart
                            without costing a chart's worth of space. */}
                        {isBar && pct > 0 && (
                          <span
                            aria-hidden
                            style={{
                              position: 'absolute',
                              right: 6,
                              top: 4,
                              bottom: 4,
                              width: `${Math.max(pct, 2)}%`,
                              background: 'var(--primary)',
                              opacity: 0.18,
                              borderRadius: 3,
                              pointerEvents: 'none',
                            }}
                          />
                        )}
                        <span style={{ position: 'relative' }}>{cell(r[c.key], c.format)}</span>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
          {data.total && (
            <tfoot>
              <tr style={{ borderTop: '2px solid var(--border)' }}>
                {columns.map((c) => (
                  <td
                    key={c.key}
                    style={{
                      textAlign: c.align === 'right' ? 'right' : 'left',
                      padding: '6px 6px 0 0',
                      color: 'var(--text)',
                      fontWeight: 700,
                      whiteSpace: 'nowrap',
                      fontVariantNumeric: c.format === 'text' ? undefined : 'tabular-nums',
                    }}
                  >
                    {cell(data.total?.[c.key], c.format)}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      )}
    </div>
  );
}
