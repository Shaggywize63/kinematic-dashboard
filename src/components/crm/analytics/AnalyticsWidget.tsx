'use client';
/**
 * Polymorphic renderer for every Lead Analytics widget. One component
 * handles every widget type — switches on `widget.widget_type` to
 * pick the right fetcher, then on `widget.chart_type` to pick the
 * Recharts visual. The Lead Management "plus" widgets describe what to draw
 * as a pure view model (plusWidgetViews.ts) which PlusBody maps onto the same
 * chart primitives below.
 *
 * Special-case: widget_type === 'custom' reads its data source + X/Y
 * fields from widget.config (built via CustomChartBuilder). The
 * supported chart types are unrestricted for custom widgets.
 */
import { Component, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ResponsiveContainer, BarChart, Bar, LineChart, Line, AreaChart, Area,
  PieChart, Pie, Cell, XAxis, YAxis, Tooltip, Legend, CartesianGrid,
} from 'recharts';
import dynamic from 'next/dynamic';
import { X, Pin, MoreVertical, AlertTriangle, Inbox, Edit3, CheckCircle2 } from 'lucide-react';
import { crmAnalyticsExt, type WidgetInstance } from '../../../lib/crmAnalyticsExtApi';
import { crmLeads } from '../../../lib/crmApi';
import { widgetByType, datasetById, type ChartType, type WidgetMeta } from '../../../lib/crm/widgetCatalog';
import TargetsLeaderboard from './TargetsLeaderboard';
import { CHART_PALETTE } from '../../../lib/chartTheme';
import { AuroraDonut, NewDesignSwap } from '../../charts/AuroraDonut';
import { useNewDesign } from '../../../lib/useNewDesign';
import { AuroraBarSeries, AuroraHBarSeries, AuroraLineSeries, AuroraAreaSeries, AuroraNumberTile, AuroraWidgetHead, widgetIcon } from '../../charts/AuroraAnalytics';
import { useLeadFieldGate } from '../../../lib/crm/useLeadFieldGate';
import { GATED_FIELDS_BY_SURFACE, surfaceOf } from '../../../lib/crm/leadFieldGate';
import { fmtInr } from '../../../lib/crm/plusFormat';
import { isPlusWidget, plusWidgetView, type PlusView, type ValueFormat } from './plusWidgetViews';
import { fetchPlusDataset, fetchPlusWidgetData } from './plusWidgetData';

// leaflet.heat reaches for window.L on import, so the heatmap can only
// load client-side. Dynamic-import with ssr:false keeps the analytics
// page rendering on the server when the widget isn't in the layout.
const LeadsGeoHeatmap = dynamic(() => import('../charts/LeadsGeoHeatmap'), {
  ssr: false,
  loading: () => <div style={{ padding: 16, color: 'var(--text-secondary)' }}>Loading map…</div>,
});

// Share the kit palette so Lead Analytics matches every other chart surface.
const COLORS = CHART_PALETTE;

const ACCENT_BY_CATEGORY: Record<string, string> = {
  Velocity:   '#3B82F6',
  Quality:    '#8B5CF6',
  Pipeline:   '#F59E0B',
  Engagement: '#14B8A6',
  Risk:       '#E0282C',
  Custom:     '#06B6D4',
};

interface CustomConfig {
  data_source?: string;
  x_field?: string;
  y_field?: string;
  label?: string;
}

interface Props {
  widget: WidgetInstance;
  onRemove?: (id: string) => void;
  onPinToOverview?: (w: WidgetInstance) => void;
  onPinToHome?: (w: WidgetInstance) => void;
  onChangeChartType?: (id: string, chartType: ChartType) => void;
  onEdit?: (w: WidgetInstance) => void;
  isEditing?: boolean;
  pinned?: boolean;
}

// Synthetic meta for the 'custom' widget type. The fixed widgets all live
// in WIDGET_CATALOG; custom widgets carry their data source in
// widget.config instead and can pick any chart type.
function customMeta(widget: WidgetInstance): WidgetMeta {
  const cfg = (widget.config as CustomConfig | undefined) ?? {};
  const ds  = cfg.data_source ? datasetById(cfg.data_source) : undefined;
  return {
    type: 'custom',
    title: cfg.label?.trim() || ds?.label || 'Custom Chart',
    description: ds?.description ?? 'Configure this widget via Edit chart.',
    category: 'Custom',
    endpoint: '',
    supportedCharts: ['bar', 'line', 'area', 'pie', 'donut', 'horizontal-bar', 'table'],
    defaultChart: 'bar',
    defaultSize: { w: 6, h: 4 },
  };
}

export default function AnalyticsWidget({ widget, onRemove, onPinToOverview, onPinToHome, onChangeChartType, onEdit, pinned = false }: Props) {
  const meta = useMemo<WidgetMeta | undefined>(
    () => widget.widget_type === 'custom' ? customMeta(widget) : widgetByType(widget.widget_type),
    [widget],
  );

  const [data, setData] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const { enabled } = useNewDesign();
  // Some widgets group by a built-in lead field an admin can hide (state / city, source, owner).
  // Wait for the admin's settings before drawing them (otherwise they flash hidden data), then
  // withhold a surface whose field is hidden. See lib/crm/leadFieldGate.ts.
  const gate = useLeadFieldGate();
  const surface = surfaceOf(widget.widget_type, (widget.config as CustomConfig | undefined)?.data_source);
  const gatedSurface = surface in GATED_FIELDS_BY_SURFACE;
  const blocked = gatedSurface && gate.didLoad ? gate.blockedBy(surface) : [];
  const surfaceBlocked = blocked.length > 0;
  const waitingForGate = gatedSurface && !gate.didLoad;

  // Re-fetch on widget type OR data-source change (custom widgets).
  const cfgKey = widget.widget_type === 'custom'
    ? JSON.stringify((widget.config as CustomConfig | undefined)?.data_source ?? '')
    : '';

  useEffect(() => {
    if (!meta) { setError('Unknown widget'); setLoading(false); return; }
    setLoading(true);
    fetchWidgetData(widget)
      .then(d => { setData(d); setError(null); })
      .catch((e: Error) => setError(e.message || 'Load failed'))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [widget.widget_type, cfgKey, meta]);

  if (!meta) {
    return <div style={cardStyle(false)}><div style={header}><div style={title}>Unknown widget</div></div><div style={body}><div style={empty}>Widget type not recognised</div></div></div>;
  }

  const accent = ACCENT_BY_CATEGORY[meta.category] ?? 'var(--primary)';
  const isCustom = widget.widget_type === 'custom';

  return (
    <div
      data-testid="analytics-widget"
      data-widget-type={widget.widget_type}
      style={cardStyle(hovered)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {/* New design: no flat colour bar — the accent is the header chip's tint and the dot beside the category. */}
      {!enabled && <div style={{ height: 3, background: accent, flexShrink: 0 }} />}
      <div style={enabled ? headerAurora : header}>
        {enabled ? (
          <AuroraWidgetHead icon={widgetIcon(widget.widget_type, meta.category)} accent={accent} title={meta.title} caption={meta.category} />
        ) : (
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={title}>{meta.title}</div>
          <div style={{ ...subtitle, color: accent }}>{meta.category}</div>
        </div>
        )}
        <div style={{ position: 'relative' }}>
          <button onClick={() => setMenuOpen(o => !o)} style={iconBtn} aria-label="Widget options">
            <MoreVertical size={16} />
          </button>
          {menuOpen && (
            <div style={menu} onMouseLeave={() => setMenuOpen(false)}>
              {meta.supportedCharts.length > 1 && (
                <>
                  <div style={menuLabel}>Chart type</div>
                  {meta.supportedCharts.map(c => (
                    <button key={c} onClick={() => { onChangeChartType?.(widget.id, c); setMenuOpen(false); }}
                      style={{ ...menuItem, background: widget.chart_type === c ? 'var(--primary)' : 'transparent', color: widget.chart_type === c ? '#fff' : 'var(--text)' }}>
                      {chartLabel(c)}
                    </button>
                  ))}
                  <div style={menuDivider} />
                </>
              )}
              {isCustom && onEdit && (
                <button onClick={() => { onEdit(widget); setMenuOpen(false); }} style={menuItem}>
                  <Edit3 size={13} style={{ marginRight: 6, verticalAlign: 'middle' }} />
                  Edit chart…
                </button>
              )}
              {!pinned && onPinToOverview && (
                <button onClick={() => { onPinToOverview(widget); setMenuOpen(false); }} style={menuItem}>
                  <Pin size={13} style={{ marginRight: 6, verticalAlign: 'middle' }} />
                  Pin to CRM Overview
                </button>
              )}
              {!pinned && onPinToHome && (
                <button onClick={() => { onPinToHome(widget); setMenuOpen(false); }} style={menuItem}>
                  <Pin size={13} style={{ marginRight: 6, verticalAlign: 'middle' }} />
                  Pin to CRM Home
                </button>
              )}
              {onRemove && (
                <button onClick={() => { onRemove(widget.id); setMenuOpen(false); }} style={{ ...menuItem, color: '#ef4444' }}>
                  <X size={13} style={{ marginRight: 6, verticalAlign: 'middle' }} />
                  {pinned ? 'Unpin from Overview' : 'Remove widget'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <div style={enabled ? bodyAurora : body}>
        {(loading || waitingForGate) && <div style={empty}>
          <div style={skeleton} />
        </div>}
        {!loading && !waitingForGate && error && <div style={{ ...empty, color: '#ef4444' }}>
          <AlertTriangle size={14} style={{ verticalAlign: 'middle', marginRight: 4 }} />
          {error}
        </div>}
        {!loading && !waitingForGate && !error && surfaceBlocked && (
          <EmptyState label={`Hidden: an admin turned off the ${blocked.map((k) => gate.labelFor(k, FIELD_NAMES[k] ?? k)).join(' / ')} field in Settings`} />
        )}
        {!loading && !waitingForGate && !error && !surfaceBlocked && (
          // Keyed on the widget + its chart so a boundary that tripped on one
          // payload resets when the user switches chart type or the data
          // reloads, instead of staying stuck on the error card.
          <WidgetErrorBoundary key={`${widget.id}:${widget.chart_type}`}>
            <WidgetBody widget={widget} data={data} accent={accent} />
          </WidgetErrorBoundary>
        )}
      </div>
    </div>
  );
}

async function fetchWidgetData(widget: WidgetInstance): Promise<unknown> {
  if (widget.widget_type === 'custom') {
    const dsId = (widget.config as CustomConfig | undefined)?.data_source;
    if (!dsId) return [];
    return fetchCustomDataset(dsId);
  }
  if (isPlusWidget(widget.widget_type)) return fetchPlusWidgetData(widget.widget_type);
  switch (widget.widget_type) {
    case 'lead_velocity':            return (await crmAnalyticsExt.leadVelocity()).data;
    case 'time_to_first_touch':      return (await crmAnalyticsExt.timeToFirstTouch()).data;
    case 'stuck_leads':              return (await crmAnalyticsExt.stuckLeads()).data;
    case 'lost_reasons':             return (await crmAnalyticsExt.lostReasons()).data;
    case 'won_reasons':              return (await crmAnalyticsExt.wonReasons()).data;
    case 'disqualification_reasons': return (await crmAnalyticsExt.disqualificationReasons()).data;
    case 'stage_conversion':         return (await crmAnalyticsExt.stageConversion()).data;
    case 'lead_aging':               return (await crmAnalyticsExt.leadAging()).data;
    case 'cohort_conversion':        return (await crmAnalyticsExt.cohortConversion()).data;
    case 'engagement_comparison':    return (await crmAnalyticsExt.engagementComparison()).data;
    case 'days_since_touch':         return (await crmAnalyticsExt.daysSinceTouch()).data;
    case 'score_band_conversion':    return (await crmAnalyticsExt.scoreBandConversion()).data;
    case 'territory_conversion':     return (await crmAnalyticsExt.territoryConversion()).data;
    case 'touchpoints_to_response':  return (await crmAnalyticsExt.touchpointsToResponse()).data;
    case 'leads_at_risk':            return (await crmAnalyticsExt.leadsAtRisk()).data;
    // Heatmap shares the existing /leads/geo payload (also used by the
    // LeadsGeoMap markers view), so the same tenant + city scope applies
    // automatically. We strip down to the {latitude, longitude} the
    // heat layer needs — the widget doesn't read status / score.
    case 'leads_geo_heatmap':        return (await crmLeads.geo()).data ?? [];
    // The leaderboard widget renders its own self-contained component
    // (it fetches its own data), so there's nothing to fetch here.
    case 'targets_leaderboard':      return null;
    default: throw new Error(`Unknown widget: ${widget.widget_type}`);
  }
}

// Map a CUSTOM_DATASETS id → array of rows. Some datasets unwrap a nested
// array from the wider response (e.g. time_to_first_touch.distribution).
async function fetchCustomDataset(id: string): Promise<unknown> {
  switch (id) {
    case 'lead_velocity':                    return (await crmAnalyticsExt.leadVelocity()).data;
    case 'time_to_first_touch_distribution': return (await crmAnalyticsExt.timeToFirstTouch()).data.distribution;
    case 'lost_reasons':                     return (await crmAnalyticsExt.lostReasons()).data;
    case 'won_reasons':                      return (await crmAnalyticsExt.wonReasons()).data;
    case 'disqualification_reasons':         return (await crmAnalyticsExt.disqualificationReasons()).data;
    case 'stage_conversion':                 return (await crmAnalyticsExt.stageConversion()).data;
    case 'lead_aging':                       return (await crmAnalyticsExt.leadAging()).data;
    case 'days_since_touch':                 return (await crmAnalyticsExt.daysSinceTouch()).data;
    case 'score_band_conversion':            return (await crmAnalyticsExt.scoreBandConversion()).data;
    case 'territory_conversion':             return (await crmAnalyticsExt.territoryConversion()).data;
    case 'touchpoints_to_response':          return (await crmAnalyticsExt.touchpointsToResponse()).data;
    case 'leads_at_risk':                    return (await crmAnalyticsExt.leadsAtRisk()).data;
    case 'stuck_leads_top_owners':           return (await crmAnalyticsExt.stuckLeads()).data.top_owners;
    default: {
      // Lead Management "plus" datasets (source performance, follow-ups, workload, ...).
      const rows = await fetchPlusDataset(id);
      if (rows) return rows;
      throw new Error(`Unknown dataset: ${id}`);
    }
  }
}

/**
 * One widget's blast radius.
 *
 * Every case in WidgetBody casts the endpoint payload to the shape it expects
 * and reads straight through it. When a payload came back a shape short — an
 * object where a list was expected, a null for a tenant with nothing, a row
 * missing a nested array — the throw escaped to the route and Next replaced
 * the WHOLE page with "Application error: a client-side exception has
 * occurred". Eighteen working widgets went dark because one had nothing to
 * draw, and the saved layout meant it happened again on every reload.
 *
 * The guards below handle the shapes we know about. This handles the ones we
 * don't: a widget that throws now fails inside its own card.
 */
class WidgetErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error) {
    // Keep the detail in the console — the card stays calm for the user.
    console.error('[AnalyticsWidget] widget failed to render:', error);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div style={{ ...empty, color: 'var(--text-dim)', flexDirection: 'column', gap: 6 }}>
        <AlertTriangle aria-hidden size={15} strokeWidth={2} style={{ color: '#f59e0b' }} />
        <span>This widget could not be drawn from the data it got back.</span>
      </div>
    );
  }
}

function WidgetBody({ widget, data, accent }: { widget: WidgetInstance; data: unknown; accent: string }) {
  const chart = widget.chart_type as ChartType;

  // The Targets leaderboard is a self-contained widget (own period + role
  // pickers and data fetch); render it flat inside the tile.
  if (widget.widget_type === 'targets_leaderboard') {
    return <TargetsLeaderboard embedded />;
  }

  if (widget.widget_type === 'custom') {
    const cfg = (widget.config as CustomConfig | undefined) ?? {};
    if (!cfg.data_source || !cfg.x_field || !cfg.y_field) {
      return <EmptyState label="Click ⋮ → Edit chart to configure" />;
    }
    const rows = (data as Array<Record<string, unknown>> | null) ?? [];
    if (!rows.length) return <EmptyState label="No data for this selection" />;
    const x = cfg.x_field, y = cfg.y_field;

    if (chart === 'table') {
      const yLabel = ds(cfg.data_source)?.fields.find(f => f.key === y)?.label ?? y;
      const xLabel = ds(cfg.data_source)?.fields.find(f => f.key === x)?.label ?? x;
      return <TableView rows={rows.map(r => ({ [xLabel]: r[x] as string | number, [yLabel]: r[y] as string | number }))} />;
    }
    if (chart === 'pie' || chart === 'donut') {
      const series = rows.map(r => ({ name: String(r[x] ?? ''), value: Number(r[y] ?? 0) }));
      return <PieSeries data={series} donut={chart === 'donut'} />;
    }
    if (chart === 'horizontal-bar') {
      const series = rows.map(r => ({ name: String(r[x] ?? ''), value: Number(r[y] ?? 0) }));
      return <HBarSeries data={series} accent={accent} />;
    }
    const series = rows.map(r => ({ name: String(r[x] ?? ''), [y]: Number(r[y] ?? 0) }));
    if (chart === 'line') return <LineSeries data={series} keys={[y]} accent={accent} />;
    if (chart === 'area') return <AreaSeries data={series} keys={[y]} accent={accent} />;
    return <BarSeries data={series} keys={[y]} accent={accent} />;
  }

  if (isPlusWidget(widget.widget_type)) {
    return <PlusBody view={plusWidgetView(widget.widget_type, chart, data)} accent={accent} />;
  }

  switch (widget.widget_type) {
    case 'lead_velocity': {
      const rows = (data as any[]) ?? [];
      if (!rows.length) return <EmptyState label="No leads in window" />;
      const series = rows.map(r => ({ name: r.month, qualified: r.qualified, growth: r.mom_growth_pct ?? 0 }));
      return chart === 'bar' ? <BarSeries data={series} keys={['qualified']} accent={accent} />
        : chart === 'area' ? <AreaSeries data={series} keys={['qualified']} accent={accent} />
        : <LineSeries data={series} keys={['qualified', 'growth']} accent={accent} />;
    }
    case 'time_to_first_touch': {
      const d = data as { avg_minutes: number; sla_breach_pct: number; total: number; distribution?: Array<{ bucket: string; count: number }> } | null;
      if (!d) return <EmptyState label="No first-touch data" />;
      if (chart === 'number') return <NumberTile main={formatMinutesAsHM(d.avg_minutes)} sub={`SLA breach ${d.sla_breach_pct}% (${d.total} leads)`} accent={accent} />;
      const dist = Array.isArray(d.distribution) ? d.distribution : [];
      if (!dist.length) return <EmptyState label="No first-touch data" />;
      return chart === 'horizontal-bar'
        ? <HBarSeries data={dist.map(b => ({ name: b.bucket, value: b.count }))} accent={accent} />
        : <BarSeries data={dist.map(b => ({ name: b.bucket, count: b.count }))} keys={['count']} accent={accent} />;
    }
    case 'stuck_leads': {
      const d = data as { count_7d: number; count_14d: number; count_30d: number } | null;
      if (!d) return <EmptyState label="No stuck leads" />;
      if (chart === 'bar') return <BarSeries data={[{ name: '7d', count: d.count_7d }, { name: '14d', count: d.count_14d }, { name: '30d', count: d.count_30d }]} keys={['count']} accent={accent} />;
      return <NumberTile main={String(d.count_14d)} sub={`stuck 14d+ (${d.count_30d} stuck 30d+)`} accent={accent} />;
    }
    case 'lost_reasons':
    case 'won_reasons':
    case 'disqualification_reasons': {
      const rows = (data as Array<{ reason: string; count: number }>) ?? [];
      if (!rows.length) return <EmptyState label="No data yet" />;
      if (chart === 'pie' || chart === 'donut') return <PieSeries data={rows.map(r => ({ name: r.reason, value: r.count }))} donut={chart === 'donut'} />;
      if (chart === 'horizontal-bar') return <HBarSeries data={rows.map(r => ({ name: r.reason, value: r.count }))} accent={accent} />;
      if (chart === 'table') return <TableView rows={rows.map(r => ({ Reason: r.reason, Count: r.count }))} />;
      return <BarSeries data={rows.map(r => ({ name: r.reason, count: r.count }))} keys={['count']} accent={accent} />;
    }
    case 'stage_conversion': {
      const rows = (data as Array<{ from_stage: string; to_stage: string; entered: number; advanced: number; rate: number }>) ?? [];
      if (!rows.length) return <EmptyState label="No deals in scope" />;
      if (chart === 'table') return <TableView rows={rows.map(r => ({ From: r.from_stage, To: r.to_stage, Entered: r.entered, Advanced: r.advanced, 'Rate %': r.rate }))} />;
      const series = rows.map(r => ({ name: `${r.from_stage} → ${r.to_stage}`, rate: r.rate }));
      return chart === 'horizontal-bar' ? <HBarSeries data={series.map(s => ({ name: s.name, value: s.rate }))} valueLabel="%" accent={accent} /> : <BarSeries data={series} keys={['rate']} suffix="%" accent={accent} />;
    }
    case 'lead_aging':
    case 'days_since_touch':
    case 'touchpoints_to_response': {
      const rows = (data as Array<{ bucket: string; count: number }>) ?? [];
      if (!rows.length) return <EmptyState label="No data" />;
      if (chart === 'pie' || chart === 'donut') return <PieSeries data={rows.map(r => ({ name: r.bucket, value: r.count }))} donut={chart === 'donut'} />;
      if (chart === 'horizontal-bar') return <HBarSeries data={rows.map(r => ({ name: r.bucket, value: r.count }))} accent={accent} />;
      return <BarSeries data={rows.map(r => ({ name: r.bucket, count: r.count }))} keys={['count']} accent={accent} />;
    }
    case 'cohort_conversion': {
      const rows = (data as Array<{ cohort_month: string; total: number; cells: Array<{ age_months: number; rate: number }> }>) ?? [];
      if (!rows.length) return <EmptyState label="No cohort data" />;
      // A row without its `cells` array is enough to blank the page, so the
      // grid is read defensively and a row with nothing just renders short.
      const cellsOf = (r: { cells?: Array<{ age_months: number; rate: number }> }) => (Array.isArray(r.cells) ? r.cells : []);
      const maxAge = Math.max(0, ...rows.map(r => cellsOf(r).length));
      if (!maxAge) return <EmptyState label="No cohort data" />;
      return (
        <div style={{ overflowX: 'auto', flex: 1 }}>
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>Cohort</th>
                <th style={thStyle}>Size</th>
                {Array.from({ length: maxAge }).map((_, i) => <th key={i} style={thStyle}>M+{i}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.cohort_month}>
                  <td style={tdStyle}>{r.cohort_month}</td>
                  <td style={tdStyle}>{r.total}</td>
                  {cellsOf(r).map(c => (
                    <td key={c.age_months} style={{ ...tdStyle, background: heatColor(c.rate), color: c.rate > 30 ? '#fff' : 'var(--text)', textAlign: 'center', fontWeight: c.rate > 0 ? 600 : 400 }}>{c.rate}%</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case 'engagement_comparison': {
      const d = data as { won?: { avg: number; count: number }; lost?: { avg: number; count: number } } | null;
      if (!d?.won || !d?.lost) return <EmptyState label="No won or lost leads to compare" />;
      if (chart === 'number') return <NumberTile main={`${d.won.avg} vs ${d.lost.avg}`} sub={`Avg touches: won vs lost (${d.won.count} won, ${d.lost.count} lost)`} accent={accent} />;
      return <BarSeries data={[{ name: 'Won', avg_touches: d.won.avg }, { name: 'Lost', avg_touches: d.lost.avg }]} keys={['avg_touches']} accent={accent} />;
    }
    case 'score_band_conversion': {
      const rows = (data as Array<{ band: string; total: number; converted: number; rate: number }>) ?? [];
      if (!rows.length) return <EmptyState label="No scored leads" />;
      if (chart === 'table') return <TableView rows={rows.map(r => ({ Band: r.band, Total: r.total, Converted: r.converted, 'Rate %': r.rate }))} />;
      return chart === 'line' ? <LineSeries data={rows.map(r => ({ name: r.band, rate: r.rate }))} keys={['rate']} accent={accent} /> : <BarSeries data={rows.map(r => ({ name: r.band, rate: r.rate }))} keys={['rate']} suffix="%" accent={accent} />;
    }
    case 'territory_conversion': {
      const rows = (data as Array<{ territory: string; total: number; converted: number; rate: number }>) ?? [];
      if (!rows.length) return <EmptyState label="No territory data" />;
      if (chart === 'horizontal-bar') return <HBarSeries data={rows.map(r => ({ name: r.territory, value: r.rate }))} valueLabel="%" accent={accent} />;
      return <TableView rows={rows.map(r => ({ Territory: r.territory, Total: r.total, Converted: r.converted, 'Rate %': r.rate }))} />;
    }
    case 'leads_at_risk': {
      const rows = (data as Array<{ name: string; score: number; days_idle: number }>) ?? [];
      if (!rows.length) return <div style={{ ...empty, color: '#10B981', gap: 6 }}><CheckCircle2 aria-hidden size={15} strokeWidth={2} />No leads at risk</div>;
      return <TableView rows={rows.map(r => ({ Name: r.name, Score: r.score, 'Days idle': r.days_idle }))} />;
    }
    case 'leads_geo_heatmap': {
      // The geo endpoint already filters out null lat/lng rows server-side,
      // but the dynamic-import wrapper re-checks before mounting so an
      // empty payload renders a placeholder instead of a blank map.
      const rows = (data as Array<{ latitude: number | null; longitude: number | null }>) ?? [];
      return <LeadsGeoHeatmap points={rows} />;
    }
  }
  return <div style={empty}>Unsupported chart type</div>;
}

function ds(id: string) { return datasetById(id); }

const FIELD_NAMES: Record<string, string> = { state: 'State', city: 'City', source_id: 'Lead source', owner_id: 'Owner' };

// Value formatting for the plus widgets' axes and tooltips (units on every number).
const VALUE_FORMATS: Record<ValueFormat, (v: number) => string> = {
  inr: (v) => fmtInr(v),
  pct: (v) => `${v}%`,
  days: (v) => `${v} d`,
};

/** Draws a plus-widget view model with the shared chart primitives. */
function PlusBody({ view, accent }: { view: PlusView; accent: string }) {
  switch (view.kind) {
    case 'empty':  return <EmptyState label={view.label} />;
    case 'number': return <NumberTile main={view.main} sub={view.sub} accent={accent} />;
    case 'table':  return <TableView rows={view.rows} />;
    case 'pie':    return <PieSeries data={view.data} donut={view.donut} />;
    case 'hbar':   return <HBarSeries data={view.data} fmt={view.format ? VALUE_FORMATS[view.format] : undefined} accent={accent} />;
    case 'bar':    return <BarSeries data={view.data} keys={view.keys} fmt={view.format ? VALUE_FORMATS[view.format] : undefined} accent={accent} />;
    case 'line':   return <LineSeries data={view.data} keys={view.keys} fmt={view.format ? VALUE_FORMATS[view.format] : undefined} accent={accent} />;
    case 'area':   return <AreaSeries data={view.data} keys={view.keys} fmt={view.format ? VALUE_FORMATS[view.format] : undefined} accent={accent} />;
  }
}

// Format a minute count into a compact "Xh Ym" or "Y min" string.
// Used by the Time-to-First-Touch tile so big values aren't shown as
// raw three-digit minutes (e.g. 155 → "2h 35m" instead of "155m").
// Sub-minute values render as "<1m" so we never show "0m" for a
// genuine touch that was faster than 60 seconds.
function formatMinutesAsHM(mins: number | null | undefined): string {
  if (mins == null || Number.isNaN(mins)) return '—';
  if (mins < 1) return '<1m';
  if (mins < 60) return `${Math.round(mins)}m`;
  const h = Math.floor(mins / 60);
  const m = Math.round(mins - h * 60);
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

const tooltipStyle: React.CSSProperties = {
  background: 'color-mix(in srgb, var(--s2) 86%, transparent)',
  backdropFilter: 'blur(8px)',
  WebkitBackdropFilter: 'blur(8px)',
  border: '1px solid var(--border)',
  borderRadius: 10,
  padding: '9px 11px',
  fontSize: 12,
  boxShadow: '0 10px 28px rgba(0,0,0,0.38)',
};

function BarSeries({ data, keys, suffix, accent, fmt }: { data: any[]; keys: string[]; suffix?: string; accent?: string; fmt?: (v: number) => string }) {
  const { enabled } = useNewDesign();
  if (enabled) return <AuroraBarSeries data={data} keys={keys} suffix={suffix} accent={accent} fmt={fmt} />;
  const show = (v: any) => (fmt && typeof v === 'number' ? fmt(v) : `${v}${suffix ?? ''}`);
  const gid = `barGrad-${Math.random().toString(36).slice(2, 8)}`;
  const base = accent ?? COLORS[0];
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
        <defs>
          {keys.map((k, i) => {
            const c = i === 0 ? base : COLORS[i % COLORS.length];
            return (
              <linearGradient id={`${gid}-${i}`} key={k} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={c} stopOpacity={0.95} />
                <stop offset="100%" stopColor={c} stopOpacity={0.55} />
              </linearGradient>
            );
          })}
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
        <XAxis dataKey="name" tick={{ fontSize: 10, fill: 'var(--text-dim)' }} axisLine={false} tickLine={false} />
        <YAxis tick={{ fontSize: 10, fill: 'var(--text-dim)' }} axisLine={false} tickLine={false} tickFormatter={show} />
        <Tooltip cursor={{ fill: 'rgba(255,255,255,0.04)' }} formatter={show} contentStyle={tooltipStyle} />
        {keys.length > 1 && <Legend wrapperStyle={{ fontSize: 11, paddingTop: 4 }} iconType="circle" />}
        {keys.map((k, i) => <Bar key={k} dataKey={k} fill={`url(#${gid}-${i})`} radius={[6, 6, 0, 0]} maxBarSize={48} />)}
      </BarChart>
    </ResponsiveContainer>
  );
}
function HBarSeries({ data, valueLabel, accent, fmt }: { data: Array<{ name: string; value: number }>; valueLabel?: string; accent?: string; fmt?: (v: number) => string }) {
  const { enabled } = useNewDesign();
  if (enabled) return <AuroraHBarSeries data={data} valueLabel={valueLabel} accent={accent} fmt={fmt} />;
  const show = (v: any) => (fmt && typeof v === 'number' ? fmt(v) : `${v}${valueLabel ?? ''}`);
  const gid = `hbarGrad-${Math.random().toString(36).slice(2, 8)}`;
  const base = accent ?? COLORS[0];
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} layout="vertical" margin={{ top: 8, right: 12, left: 50, bottom: 0 }}>
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={base} stopOpacity={0.55} />
            <stop offset="100%" stopColor={base} stopOpacity={0.95} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" horizontal={false} />
        <XAxis type="number" tick={{ fontSize: 10, fill: 'var(--text-dim)' }} axisLine={false} tickLine={false} tickFormatter={show} />
        <YAxis type="category" dataKey="name" tick={{ fontSize: 10, fill: 'var(--text-dim)' }} axisLine={false} tickLine={false} width={110} />
        <Tooltip cursor={{ fill: 'rgba(255,255,255,0.04)' }} formatter={show} contentStyle={tooltipStyle} />
        <Bar dataKey="value" fill={`url(#${gid})`} radius={[0, 6, 6, 0]} maxBarSize={26} />
      </BarChart>
    </ResponsiveContainer>
  );
}
function LineSeries({ data, keys, accent, fmt }: { data: any[]; keys: string[]; accent?: string; fmt?: (v: number) => string }) {
  const { enabled } = useNewDesign();
  if (enabled) return <AuroraLineSeries data={data} keys={keys} accent={accent} fmt={fmt} />;
  const base = accent ?? COLORS[0];
  const show = (v: any) => (fmt && typeof v === 'number' ? fmt(v) : v);
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
        <XAxis dataKey="name" tick={{ fontSize: 10, fill: 'var(--text-dim)' }} axisLine={false} tickLine={false} />
        <YAxis tick={{ fontSize: 10, fill: 'var(--text-dim)' }} axisLine={false} tickLine={false} tickFormatter={show} />
        <Tooltip contentStyle={tooltipStyle} formatter={show} />
        <Legend wrapperStyle={{ fontSize: 11, paddingTop: 8 }} iconType="circle" />
        {keys.map((k, i) => {
          const c = i === 0 ? base : COLORS[i % COLORS.length];
          return <Line key={k} type="monotone" dataKey={k} stroke={c} strokeWidth={2.5} dot={{ r: 3, fill: c, strokeWidth: 0 }} activeDot={{ r: 5 }} />;
        })}
      </LineChart>
    </ResponsiveContainer>
  );
}
function AreaSeries({ data, keys, accent, fmt }: { data: any[]; keys: string[]; accent?: string; fmt?: (v: number) => string }) {
  const { enabled } = useNewDesign();
  if (enabled) return <AuroraAreaSeries data={data} keys={keys} accent={accent} fmt={fmt} />;
  const gid = `areaGrad-${Math.random().toString(36).slice(2, 8)}`;
  const base = accent ?? COLORS[0];
  const show = (v: any) => (fmt && typeof v === 'number' ? fmt(v) : v);
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
        <defs>
          {keys.map((k, i) => {
            const c = i === 0 ? base : COLORS[i % COLORS.length];
            return (
              <linearGradient id={`${gid}-${i}`} key={k} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={c} stopOpacity={0.5} />
                <stop offset="100%" stopColor={c} stopOpacity={0.05} />
              </linearGradient>
            );
          })}
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
        <XAxis dataKey="name" tick={{ fontSize: 10, fill: 'var(--text-dim)' }} axisLine={false} tickLine={false} />
        <YAxis tick={{ fontSize: 10, fill: 'var(--text-dim)' }} axisLine={false} tickLine={false} tickFormatter={show} />
        <Tooltip contentStyle={tooltipStyle} formatter={show} />
        {keys.map((k, i) => {
          const c = i === 0 ? base : COLORS[i % COLORS.length];
          return <Area key={k} type="monotone" dataKey={k} stroke={c} strokeWidth={2} fill={`url(#${gid}-${i})`} />;
        })}
      </AreaChart>
    </ResponsiveContainer>
  );
}
function PieSeries({ data, donut }: { data: Array<{ name: string; value: number }>; donut: boolean }) {
  const filtered = data.filter(d => d.value > 0);
  const total = filtered.reduce((s, d) => s + d.value, 0);
  if (!filtered.length || total === 0) return <EmptyState label="No data" />;

  return (
    <NewDesignSwap classic={
    <ResponsiveContainer width="100%" height="100%">
      <PieChart>
        <Pie
          data={filtered}
          dataKey="value"
          nameKey="name"
          innerRadius={donut ? '55%' : 0}
          outerRadius="72%"
          paddingAngle={2}
          label={({ name, value }) => {
            const pct = (value / total) * 100;
            return pct >= 6 ? `${name} ${pct.toFixed(0)}%` : '';
          }}
          labelLine={false}
        >
          {filtered.map((_, i) => (
            <Cell key={i} fill={COLORS[i % COLORS.length]} stroke="var(--s2)" strokeWidth={2} />
          ))}
        </Pie>
        <Tooltip
          formatter={(v: number, n: string) => [`${v} (${((v / total) * 100).toFixed(1)}%)`, n]}
          contentStyle={tooltipStyle}
        />
        <Legend
          wrapperStyle={{ fontSize: 11, paddingTop: 8 }}
          iconType="circle"
          formatter={(value: string) => <span style={{ color: 'var(--text)' }}>{value}</span>}
        />
      </PieChart>
    </ResponsiveContainer>
    }>
      <AuroraDonut fill size={220} variant={donut ? 'donut' : 'pie'} data={filtered.map((d, i) => ({ label: d.name, value: d.value, color: COLORS[i % COLORS.length] }))} />
    </NewDesignSwap>
  );
}
function NumberTile({ main, sub, accent }: { main: string; sub: string; accent?: string }) {
  const { enabled } = useNewDesign();
  if (enabled) return <AuroraNumberTile main={main} sub={sub} accent={accent} />;
  const c = accent ?? 'var(--primary)';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flex: 1, padding: 12 }}>
      <div style={{
        fontSize: 42,
        fontWeight: 800,
        background: `linear-gradient(135deg, ${c}, ${c}cc)`,
        WebkitBackgroundClip: 'text',
        WebkitTextFillColor: 'transparent',
        backgroundClip: 'text',
        lineHeight: 1,
        letterSpacing: -0.5,
      }}>{main}</div>
      <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 8, textAlign: 'center', maxWidth: 240 }}>{sub}</div>
    </div>
  );
}
function TableView({ rows }: { rows: Array<Record<string, string | number>> }) {
  if (!rows.length) return <EmptyState label="No rows" />;
  const cols = Object.keys(rows[0]);
  return (
    <div style={{ overflow: 'auto', flex: 1 }}>
      <table style={tableStyle}>
        <thead><tr>{cols.map(c => <th key={c} style={thStyle}>{c}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} style={{ background: i % 2 ? 'rgba(255,255,255,0.02)' : 'transparent' }}>{cols.map(c => <td key={c} style={tdStyle}>{r[c]}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

function EmptyState({ label }: { label: string }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flex: 1, gap: 8, color: 'var(--text-dim)' }}>
      <Inbox size={24} style={{ opacity: 0.4 }} />
      <div style={{ fontSize: 12 }}>{label}</div>
    </div>
  );
}

function chartLabel(c: ChartType): string {
  return ({ number: 'Number', bar: 'Bar', line: 'Line', area: 'Area', pie: 'Pie', donut: 'Donut', 'horizontal-bar': 'H-Bar', table: 'Table', heatmap: 'Heatmap' } as Record<ChartType, string>)[c];
}
function heatColor(rate: number): string {
  if (rate >= 50) return 'rgba(16,185,129,0.85)';
  if (rate >= 30) return 'rgba(16,185,129,0.55)';
  if (rate >= 15) return 'rgba(245,158,11,0.55)';
  if (rate >  0) return 'rgba(245,158,11,0.25)';
  return 'transparent';
}

function cardStyle(hovered: boolean): React.CSSProperties {
  return {
    background: 'var(--s2)',
    border: '1px solid var(--border)',
    borderRadius: 14,
    width: '100%',
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    // `overflow: visible` so the per-widget options menu (rendered absolute
    // inside the header) doesn't get clipped by the card. Chart clipping
    // happens in `body` below, which still hides overflow.
    overflow: 'visible',
    transition: 'transform .15s ease, box-shadow .15s ease, border-color .15s ease',
    transform: hovered ? 'translateY(-2px)' : 'translateY(0)',
    boxShadow: hovered ? '0 6px 20px rgba(0,0,0,0.25)' : '0 1px 3px rgba(0,0,0,0.08)',
  };
}

const header: React.CSSProperties = { display: 'flex', alignItems: 'flex-start', padding: '12px 14px', gap: 8 };
// New design: the chip makes the header taller, so centre it and give the glass card a little more air.
const headerAurora: React.CSSProperties = { display: 'flex', alignItems: 'center', padding: '14px 16px 8px', gap: 8 };
const title: React.CSSProperties = { fontSize: 13, fontWeight: 700, color: 'var(--text)' };
const subtitle: React.CSSProperties = { fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.6, marginTop: 2, fontWeight: 700 };
// Body owns the overflow clip now — charts stay inside their tile.
const body: React.CSSProperties = { flex: 1, padding: '4px 10px 10px', display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden', borderBottomLeftRadius: 14, borderBottomRightRadius: 14 };
const bodyAurora: React.CSSProperties = { ...body, padding: '4px 14px 14px', borderBottomLeftRadius: 'var(--a-radius, 20px)', borderBottomRightRadius: 'var(--a-radius, 20px)' };
const empty: React.CSSProperties = { fontSize: 12, color: 'var(--text-dim)', textAlign: 'center', padding: 24, flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' };
const iconBtn: React.CSSProperties = { background: 'transparent', border: 'none', color: 'var(--text-dim)', cursor: 'pointer', padding: 4, display: 'flex', alignItems: 'center', borderRadius: 6 };
const menu: React.CSSProperties = { position: 'absolute', top: 'calc(100% + 4px)', right: 0, background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 10, padding: 4, minWidth: 180, zIndex: 50, boxShadow: '0 10px 28px rgba(0,0,0,0.35)' };
const menuLabel: React.CSSProperties = { fontSize: 9, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: 0.6, padding: '6px 8px', fontWeight: 700 };
const menuItem: React.CSSProperties = { display: 'block', width: '100%', textAlign: 'left', background: 'transparent', border: 'none', color: 'var(--text)', padding: '7px 10px', borderRadius: 6, fontSize: 12, cursor: 'pointer' };
const menuDivider: React.CSSProperties = { height: 1, background: 'var(--border)', margin: '4px 0' };
const tableStyle: React.CSSProperties = { width: '100%', borderCollapse: 'collapse', fontSize: 11 };
const thStyle: React.CSSProperties = { textAlign: 'left', padding: '8px 10px', borderBottom: '1px solid var(--border)', fontSize: 10, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: 0.6, fontWeight: 700, position: 'sticky', top: 0, background: 'var(--s2)' };
const tdStyle: React.CSSProperties = { padding: '7px 10px', borderBottom: '1px solid var(--border-l)', color: 'var(--text)' };
const skeleton: React.CSSProperties = {
  height: '70%',
  width: '90%',
  borderRadius: 8,
  background: 'linear-gradient(90deg, var(--s3) 0%, var(--s2) 50%, var(--s3) 100%)',
  backgroundSize: '200% 100%',
  animation: 'aw-shimmer 1.4s infinite',
};
