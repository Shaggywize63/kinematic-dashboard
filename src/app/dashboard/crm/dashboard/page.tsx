'use client';
import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { toast } from 'sonner';
import { BarChart3, CalendarClock, Filter, Gauge, LayoutGrid, LineChart, Map as MapIcon, Timer, TrendingUp, Trophy, Users, X, type LucideIcon } from 'lucide-react';
import { IconTile, InlineIcon } from '../../../../components/ui/PageIcon';
import { metricIconFor } from '../../../../lib/labelIcons';
import { crmAnalytics, crmSettings, crmLeads } from '../../../../lib/crmApi';
import { fmtValue, fmtValueCompact, type DashboardUnit } from '../../../../lib/formatCurrency';
import { useCrmDateRange } from '../../../../stores/crmDateRangeStore';
import { useCityScope } from '../../../../context/CityScopeContext';
import { isB2bClientActive } from '../../../../lib/b2bClient';
import { industryLegend, useIndustries } from '../../../../lib/industries';
import { useClient } from '../../../../context/ClientContext';
import PinnedOverviewSection from '../../../../components/crm/analytics/PinnedOverviewSection';
import TelecallerOverviewStrip from '../../../../components/crm/analytics/TelecallerOverviewStrip';
import PipelineAnomalyBanner from '../../../../components/crm/analytics/PipelineAnomalyBanner';
import VoiceOfCustomerBanner from '../../../../components/crm/analytics/VoiceOfCustomerBanner';
import WhatsNewPanel from '../../../../components/crm/analytics/WhatsNewPanel';
import { getStoredUser, canAccess } from '../../../../lib/auth';
import { DEFAULT_LEAD_FORM, extractLeadForm, segmentPlural, type LeadFormConfig } from '../../../../lib/crmLeadForm';
import { isItemVisible } from '../../../../lib/appCustomization';
import { useAppUiConfig } from '../../../../lib/useAppUiConfig';
import { ChartCard, ChartEmpty } from '../../../../lib/chartTheme';
import { Button, Card, EmptyState, Eyebrow, IconButton, Segmented, Select, T } from '../../../../components/ui';
import TileGrid from '../../../../components/ui/TileGrid';
import { useTileSize } from '../../../../lib/useTileSize';
import { atLeast } from '../../../../lib/tileSize';
import { usePageTitle } from '../../../../lib/pageTitle';
import { CrmToolbarRight } from '../../../../components/crm/layout/CrmPageToolbar';

// Weight/INR toggle is bespoke for Tata Tiscon — they bill in metric
// tonnes of TMT bar so the dashboard re-aggregates monetary numbers as
// weight. No other client sells by mass, so the toggle is hidden for
// everyone else and the unit is force-pinned to INR.
const TATA_TISCON_CLIENT_ID = 'a1f67468-526e-4734-be3a-2cb132cc2804';
// Parent Kinematic tenant — doesn't use the geo leads-on-map surface.
const KINEMATIC_CLIENT_ID = '7ecd47d7-9268-4ea2-a8ce-384978c13667';
// BMW has no close-as-won flow, so the Won / Win-rate scorecards + Win-rate chart are hidden for them.
const BMW_CLIENT_ID = '2ee5e03a-3a56-41c9-aaa0-16468920f871';
// Maa Mansha Pharma — shows the "Lead Visits (this week)" tile.
const MAA_MANSHA_CLIENT_ID = '40034845-5c91-4619-992e-473e07856059';

// Recharts is heavy (~150 KB gzipped). Lazy-load each chart so the dashboard
// initial bundle stays small and charts only download when their card paints.
const ChartLoading = () => <div style={{ height: 280, display: 'flex', alignItems: 'center', justifyContent: 'center', color: T.dim, fontSize: 13 }}>Loading…</div>;
const PipelineFunnelChart = dynamic(() => import('../../../../components/crm/charts/PipelineFunnelChart'), { ssr: false, loading: ChartLoading });
const PipelineValueByStageChart = dynamic(() => import('../../../../components/crm/charts/PipelineValueByStageChart'), { ssr: false, loading: ChartLoading });
const WinRateByRepChart = dynamic(() => import('../../../../components/crm/charts/WinRateByRepChart'), { ssr: false, loading: ChartLoading });
const ForecastChart = dynamic(() => import('../../../../components/crm/charts/ForecastChart'), { ssr: false, loading: ChartLoading });
const LeadScoreDistributionChart = dynamic(() => import('../../../../components/crm/charts/LeadScoreDistributionChart'), { ssr: false, loading: ChartLoading });
const RevenueTrendChart = dynamic(() => import('../../../../components/crm/charts/RevenueTrendChart'), { ssr: false, loading: ChartLoading });
const LeadsGeoMap = dynamic(() => import('../../../../components/crm/charts/LeadsGeoMap'), { ssr: false, loading: ChartLoading });
import type {
  AnalyticsSummary,
  FunnelPoint,
  PipelineValuePoint,
  WinRatePoint,
  ForecastPoint,
  ScoreDistributionPoint,
} from '../../../../types/crm';

type WidgetId =
  | 'stat_open_pipeline' | 'stat_won' | 'stat_win_rate' | 'stat_avg_deal'
  | 'stat_sales_cycle' | 'stat_new_leads' | 'stat_activities' | 'stat_conversion'
  | 'chart_funnel' | 'chart_pipeline_value' | 'chart_win_rate'
  | 'chart_forecast' | 'chart_score_dist' | 'chart_revenue' | 'chart_geo_map';

const STAT_WIDGETS: Array<{ id: WidgetId; label: string }> = [
  { id: 'stat_open_pipeline', label: 'Open Pipeline' },
  { id: 'stat_won', label: 'Won (window)' },
  { id: 'stat_win_rate', label: 'Win Rate' },
  { id: 'stat_avg_deal', label: 'Avg Deal Size' },
  { id: 'stat_sales_cycle', label: 'Sales Cycle' },
  { id: 'stat_new_leads', label: 'New Leads' },
  { id: 'stat_activities', label: 'Activities (7d)' },
  { id: 'stat_conversion', label: 'Conversion' },
];

const CHART_WIDGETS: Array<{ id: WidgetId; label: string }> = [
  { id: 'chart_geo_map', label: 'Leads on Map' },
  { id: 'chart_funnel', label: 'Pipeline Funnel' },
  { id: 'chart_pipeline_value', label: 'Pipeline Value by Stage' },
  { id: 'chart_win_rate', label: 'Win Rate by Rep' },
  { id: 'chart_forecast', label: 'Forecast' },
  { id: 'chart_score_dist', label: 'Lead Score Distribution' },
  { id: 'chart_revenue', label: 'Revenue Trend' },
];

const ALL_WIDGETS: WidgetId[] = [...STAT_WIDGETS, ...CHART_WIDGETS].map((w) => w.id);

/**
 * Dashboard KPI tile — Card + mono eyebrow + Manrope value + dim hint.
 * The value uses clamp() so a long Indian-grouped amount still fits the
 * tile on narrow viewports instead of overflowing.
 */
function StatTile({ label, value, hint, valueTitle, loading, tone, hintWrap, icon, facts }: {
  label: string; value: string | number; hint?: string; valueTitle?: string; loading?: boolean; tone?: 'ok' | 'warn' | 'red' | 'info';
  /** Let a long hint wrap instead of being cut off with an ellipsis. */
  hintWrap?: boolean;
  /** The tile's icon; left out, the shared one for the label (lib/labelIcons.ts). */
  icon?: LucideIcon;
  /** The figures behind the number — listed once the tile is made taller (New design's movable tiles). */
  facts?: { l: string; v: string }[];
}) {
  const size = useTileSize();
  const roomy = !!size && atLeast(size.tier, 'roomy');
  const spacious = !!size && atLeast(size.tier, 'spacious');
  const toneColor = tone === 'ok' ? T.ok : tone === 'warn' ? T.warn : tone === 'red' ? T.red : tone === 'info' ? T.info : T.text;
  const Icon = icon ?? metricIconFor(label);
  return (
    <Card padding={16} style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
      {/* The label wraps rather than being cut off: seven tiles share a row and the icon takes some of each. */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8, minWidth: 0, minHeight: 33 }}>
        <Eyebrow style={{ minWidth: 0, lineHeight: 1.35, overflowWrap: 'anywhere', paddingTop: 4 }}>{label}</Eyebrow>
        {Icon && <IconTile icon={Icon} tone={tone ?? 'brand'} size={24} iconSize={13} />}
      </div>
      <div title={valueTitle} style={{
        fontFamily: T.heading, fontSize: spacious ? 'clamp(30px, 3.4vw, 44px)' : roomy ? 'clamp(26px, 2.8vw, 34px)' : 'clamp(20px, 2.2vw, 26px)', fontWeight: 700, letterSpacing: '-0.01em', lineHeight: 1.1,
        color: loading ? T.mute : toneColor, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
      }}>
        {loading ? '—' : value}
      </div>
      {hint && <div style={{ fontSize: 12.5, color: T.dim, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: hintWrap ? 'normal' : 'nowrap' }}>{hint}</div>}
      {roomy && !!facts?.length && (
        <div style={{ display: 'grid', gridTemplateColumns: spacious ? '1fr 1fr' : '1fr', gap: '6px 18px', paddingTop: 10, borderTop: `1px solid ${T.border}` }}>
          {facts.map((f) => (
            <div key={f.l} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, fontSize: 12 }}>
              <span style={{ color: T.dim }}>{f.l}</span>
              <b style={{ fontFamily: T.heading, fontVariantNumeric: 'tabular-nums', color: T.text }}>{f.v}</b>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

export default function CrmDashboardPage() {
  usePageTitle('Dashboard', 'Pipeline, revenue and lead health for the selected window.');
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [funnel, setFunnel] = useState<FunnelPoint[]>([]);
  const [pipelineValue, setPipelineValue] = useState<PipelineValuePoint[]>([]);
  const [winRate, setWinRate] = useState<WinRatePoint[]>([]);
  const [forecast, setForecast] = useState<ForecastPoint[]>([]);
  const [scoreDist, setScoreDist] = useState<ScoreDistributionPoint[]>([]);
  const [geoLeads, setGeoLeads] = useState<Array<{ id: string; first_name?: string|null; last_name?: string|null; city?: string|null; state?: string|null; status?: string|null; latitude?: number|null; longitude?: number|null; score?: number|null; score_grade?: 'A'|'B'|'C'|'D'|null; score_breakdown?: Record<string, unknown>|null; industry?: string|null; company?: string|null }>>([]);
  // Spark & Ray: filter the "Leads on Map" by industry ('' = all, '__none__' = leads without one) and colour the pins by it.
  const sparkActive = isB2bClientActive();
  const [industryFilter, setIndustryFilter] = useState('');
  // The admin-configured industries (Settings -> Industries) drive the filter options; defaults until saved.
  const { industries: mapIndustries } = useIndustries(sparkActive);
  const mapIndustryRows = useMemo(() => industryLegend(mapIndustries), [mapIndustries]);
  // BMW-only "Follow-ups due" list (leads whose next_follow_up_date has come
  // due — the backend leads list supports ?followup_due=true).
  const [followupLeads, setFollowupLeads] = useState<Array<{ id: string; name: string }>>([]);
  const [followupCount, setFollowupCount] = useState<number>(0);
  // Universal "Follow-ups due" list — every tenant, driven by the native
  // next_follow_up_at column (?next_follow_up_due=true), not the BMW-only
  // custom field above. BMW keeps its own card instead of this one.
  const [universalFollowupLeads, setUniversalFollowupLeads] = useState<Array<{ id: string; name: string }>>([]);
  const [universalFollowupCount, setUniversalFollowupCount] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const range = useCrmDateRange((s) => ({ from: s.from, to: s.to }));
  const { selectedCity } = useCityScope();

  // Customization state
  const [canCustomize, setCanCustomize] = useState(false);
  const [visibleWidgets, setVisibleWidgets] = useState<Set<WidgetId>>(new Set(ALL_WIDGETS));
  const [showCustomizer, setShowCustomizer] = useState(false);
  const [savingLayout, setSavingLayout] = useState(false);
  const [crmConfig, setCrmConfig] = useState<Record<string, unknown>>({});
  const [unit, setUnit] = useState<DashboardUnit>('inr');
  // The client's own names for the two lead types ("Dealer" / "Farmers"), from crm_settings.config.lead_form.
  const [leadForm, setLeadForm] = useState<LeadFormConfig>(DEFAULT_LEAD_FORM);
  const [leadFormLoaded, setLeadFormLoaded] = useState(false);
  // Per-client app-UI customization (`app_ui_config`): `home.open_volume === false` hides the open volume.
  const appUi = useAppUiConfig();
  const showOpenVolume = isItemVisible(appUi, 'home', 'open_volume');

  // Weight toggle gate: visible iff the active scope is Tata Tiscon.
  //   * Client-level users (their JWT is pinned to one client) — check the
  //     user's client_id on the stored profile.
  //   * Platform admins — check the global client picker selection. Hops
  //     between clients in the same browser session, so we re-evaluate on
  //     selection change.
  const { selectedClientId } = useClient();
  const userClientId = useMemo<string | null>(() => {
    try {
      const raw = typeof window !== 'undefined' ? localStorage.getItem('kinematic_user') : null;
      return raw ? (JSON.parse(raw)?.client_id ?? null) : null;
    } catch { return null; }
  }, []);
  const allowWeightToggle =
    userClientId === TATA_TISCON_CLIENT_ID ||
    selectedClientId === TATA_TISCON_CLIENT_ID;
  // Kinematic tenant hides the "Leads on Map" geo surface entirely.
  const kinematicActive =
    userClientId === KINEMATIC_CLIENT_ID ||
    selectedClientId === KINEMATIC_CLIENT_ID;
  // BMW hides the "deals won" scorecards (Won window + Win Rate) and the Win Rate chart.
  const bmwActive =
    userClientId === BMW_CLIENT_ID ||
    selectedClientId === BMW_CLIENT_ID;
  const maaManshaActive =
    userClientId === MAA_MANSHA_CLIENT_ID ||
    selectedClientId === MAA_MANSHA_CLIENT_ID;

  useEffect(() => {
    if (!allowWeightToggle) return; // Non-Tata clients never resurrect 'weight'.
    try {
      if (typeof window !== 'undefined' && window.localStorage.getItem('crm_dashboard_unit') === 'weight') {
        setUnit('weight');
      }
    } catch { /* ignore */ }
  }, [allowWeightToggle]);

  // BMW deals carry no rupee amount (volume-only), so the ₹ view would read
  // ₹0 everywhere. Pin the unit to Weight for BMW and keep the ₹/Weight toggle
  // hidden (allowWeightToggle stays Tata-only) — effectively "default to Weight,
  // hide the ₹ option". The weight metrics aggregate volume_kg from line items.
  useEffect(() => {
    if (bmwActive && unit !== 'weight') setUnit('weight');
  }, [bmwActive, unit]);

  // When the gate flips off (e.g. platform admin switches off Tata Tiscon
  // via the global picker), force back to INR so the page doesn't keep
  // rendering kilograms with no way to toggle out. BMW is exempt — it is
  // intentionally pinned to Weight above with no toggle.
  useEffect(() => {
    if (!allowWeightToggle && !bmwActive && unit !== 'inr') {
      setUnit('inr');
      try { window.localStorage.removeItem('crm_dashboard_unit'); } catch { /* ignore */ }
    }
  }, [allowWeightToggle, bmwActive, unit]);

  const setUnitPersisted = (next: DashboardUnit) => {
    if (next === 'weight' && !allowWeightToggle) return; // defensive — toggle isn't rendered
    setUnit(next);
    try {
      if (typeof window !== 'undefined') window.localStorage.setItem('crm_dashboard_unit', next);
    } catch { /* ignore */ }
  };

  useEffect(() => {
    const user = getStoredUser();
    if (user && canAccess(user.role, ['sub_admin'])) setCanCustomize(true);

    crmSettings.get().then((r) => {
      const cfg = (r.data?.config as Record<string, unknown>) || {};
      setCrmConfig(cfg);
      setLeadForm(extractLeadForm(r.data));
      const layout = cfg.dashboard_layout as { widgets?: WidgetId[] } | undefined;
      if (layout?.widgets && Array.isArray(layout.widgets) && layout.widgets.length > 0) {
        setVisibleWidgets(new Set(layout.widgets));
      }
    }).catch(() => {}).finally(() => setLeadFormLoaded(true));
  }, []);

  useEffect(() => {
    let cancel = false;
    setLoading(true);
    (async () => {
      try {
        const r = await crmAnalytics.dashboardComplete(range, unit);
        if (cancel) return;
        const d = r.data;
        // Fall back to each state's initial shape rather than trusting the payload to be
        // complete. A response missing `forecast` or `leadScoreDistribution` used to put
        // `undefined` into state, and the very next render hit `forecast.map(...)` — which
        // threw and took the whole dashboard (sidebar included) down to an error boundary.
        setSummary(d.summary ?? null);
        setFunnel(d.funnel ?? []);
        setPipelineValue(d.pipelineValue ?? []);
        setWinRate(d.winRate ?? []);
        setForecast(d.forecast ?? []);
        setScoreDist(d.leadScoreDistribution ?? []);
      } catch (e: any) {
        toast.error(e.message || 'Failed to load CRM analytics');
      } finally {
        if (!cancel) setLoading(false);
      }
    })();
    return () => { cancel = true; };
  }, [range.from, range.to, unit, selectedCity]);

  // "Leads on Map" points. Separate from the analytics load so changing the industry filter refetches only the
  // map (Spark & Ray; other tenants never send `industry`). Pins sit at each lead's latitude / longitude.
  useEffect(() => {
    let cancel = false;
    crmLeads.geo(sparkActive && industryFilter ? { industry: industryFilter } : undefined)
      .then((res) => {
        if (cancel) return;
        setGeoLeads(((res as any)?.data ?? []).map((l: any) => ({
          id: l.id, first_name: l.first_name, last_name: l.last_name,
          city: l.city, state: l.state, status: l.status,
          latitude: l.latitude, longitude: l.longitude,
          score: l.score, score_grade: l.score_grade, score_breakdown: (l as any).score_breakdown ?? null,
          industry: l.industry ?? null, company: l.company ?? null,
        })));
      })
      .catch((e: any) => { if (!cancel) toast.error(e.message || 'Failed to load the leads map'); });
    return () => { cancel = true; };
  }, [selectedCity, sparkActive, industryFilter]);

  // BMW: load the leads whose follow-up date is due for the home card. Scoped
  // + city-aware via the api client; refetches when the city scope changes.
  useEffect(() => {
    if (!bmwActive) { setFollowupLeads([]); setFollowupCount(0); return; }
    let cancel = false;
    crmLeads.list({ followup_due: true, limit: 50 })
      .then((r) => {
        if (cancel) return;
        const rows = (r.data || []).map((l) => ({
          id: l.id,
          name: l.full_name || `${l.first_name || ''} ${l.last_name || ''}`.trim() || l.email || l.phone || 'Lead',
        }));
        setFollowupLeads(rows);
        setFollowupCount(r.pagination?.total ?? rows.length);
      })
      .catch(() => { if (!cancel) { setFollowupLeads([]); setFollowupCount(0); } });
    return () => { cancel = true; };
  }, [bmwActive, selectedCity]);

  // Universal: load leads whose next_follow_up_at is due/overdue for the home
  // card. Every tenant except BMW, which has its own card above.
  useEffect(() => {
    if (bmwActive) { setUniversalFollowupLeads([]); setUniversalFollowupCount(0); return; }
    let cancel = false;
    crmLeads.list({ next_follow_up_due: true, limit: 50 })
      .then((r) => {
        if (cancel) return;
        const rows = (r.data || []).map((l) => ({
          id: l.id,
          name: l.full_name || `${l.first_name || ''} ${l.last_name || ''}`.trim() || l.email || l.phone || 'Lead',
        }));
        setUniversalFollowupLeads(rows);
        setUniversalFollowupCount(r.pagination?.total ?? rows.length);
      })
      .catch(() => { if (!cancel) { setUniversalFollowupLeads([]); setUniversalFollowupCount(0); } });
    return () => { cancel = true; };
  }, [bmwActive, selectedCity]);

  const fmtPct = (n?: number) => `${(Number(n || 0) * 100).toFixed(1)}%`;
  // KPI cards render the compact form (₹2.4L / ₹2.4Cr) so big numbers
  // never overflow the box, with the full Indian-grouped form on the
  // hover tooltip.
  const fmtMoney = (n?: number) => fmtValueCompact(n ?? 0, unit);
  const fmtMoneyFull = (n?: number) => fmtValue(n ?? 0, unit);
  // Deal volume (kg) → readable string. Tonnes once it's big enough.
  const fmtVol = (kg?: number) => {
    const v = kg ?? 0;
    if (v <= 0) return '';
    return v >= 1000
      ? `${(v / 1000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} MT`
      : `${Math.round(v).toLocaleString('en-IN')} kg`;
  };
  const revenueTrend = forecast.map((f) => ({ period: f.period, revenue: f.closed }));

  const isVisible = (id: WidgetId) => visibleWidgets.has(id);

  const toggleWidget = (id: WidgetId) => {
    const next = new Set(visibleWidgets);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setVisibleWidgets(next);
  };

  const saveLayout = async () => {
    setSavingLayout(true);
    try {
      const widgets = Array.from(visibleWidgets);
      await crmSettings.update({ config: { ...crmConfig, dashboard_layout: { widgets } } });
      setCrmConfig({ ...crmConfig, dashboard_layout: { widgets } });
      toast.success('Dashboard layout saved');
      setShowCustomizer(false);
    } catch (e: any) {
      toast.error(e.message || 'Failed to save layout');
    } finally {
      setSavingLayout(false);
    }
  };

  const visibleStatCount = STAT_WIDGETS.filter((w) => isVisible(w.id)).length;
  const visibleChartCount = CHART_WIDGETS.filter((w) => isVisible(w.id)).length;

  const emptyChart = <ChartEmpty message="No data yet. Once you log activity, this chart will populate." />;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <CrmToolbarRight>
        {allowWeightToggle && (
          <div role="tablist" aria-label="Display unit">
            <Segmented
              value={unit}
              onChange={(v) => setUnitPersisted(v)}
              options={[
                { value: 'inr', label: <span title="Show monetary values in rupees">₹ Cost</span> },
                { value: 'weight', label: <span title="Show metrics as weight (kg / tonnes), aggregated from deal line items">Weight</span> },
              ]}
            />
          </div>
        )}
        {canCustomize && (
          <Button onClick={() => setShowCustomizer(true)} toolbar icon={<LayoutGrid size={16} strokeWidth={1.6} />}>Customize</Button>
        )}
      </CrmToolbarRight>

      {/* What's new in Lead Management: a standing changelog, always rendered
          (unlike the banners below, which collapse to nothing when there's
          nothing to show) \u2014 sits above everything else on the page. */}
      <WhatsNewPanel />

      {/* Module 7 (pipeline anomaly detection): org-wide, not tied to one
          lead or client config, so it sits above the per-tenant sections
          below. Renders nothing when there's nothing open. */}
      <PipelineAnomalyBanner />

      {/* Module 9 (voice-of-customer trend mining): also org-wide. Unlike
          the anomaly banner above, this is a read-only insights feed and
          stays visible even with nothing found yet. */}
      <VoiceOfCustomerBanner />

      {/* BMW home — leads whose follow-up date is due. Names link to each lead;
          "View all" opens the leads list pre-filtered to follow-ups due. */}
      {bmwActive && (
        <Card padding={16}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 10 }}>
            <Eyebrow style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><InlineIcon icon={CalendarClock} size={13} />Follow-ups due{followupCount ? ` · ${followupCount}` : ''}</Eyebrow>
            <Link href="/dashboard/crm/leads?followup_due=true" style={{ color: T.red, fontSize: 12.5, fontWeight: 600, textDecoration: 'none' }}>View all</Link>
          </div>
          {followupLeads.length === 0 ? (
            <div style={{ fontSize: 13, color: T.dim }}>No follow-ups due right now.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {followupLeads.slice(0, 8).map((l) => (
                <Link
                  key={l.id}
                  href={`/dashboard/crm/leads/${l.id}`}
                  className="km-navrow"
                  style={{ color: T.text, fontSize: 13.5, textDecoration: 'none', padding: '6px 8px', borderRadius: 6 }}
                >
                  {l.name}
                </Link>
              ))}
              {followupCount > Math.min(followupLeads.length, 8) && (
                <Link href="/dashboard/crm/leads?followup_due=true" style={{ color: T.dim, fontSize: 12.5, textDecoration: 'none', padding: '6px 8px' }}>
                  +{followupCount - Math.min(followupLeads.length, 8)} more
                </Link>
              )}
            </div>
          )}
        </Card>
      )}

      {/* Universal "Follow-ups due" — every tenant but BMW, driven by the
          native next_follow_up_at column set from the lead's own form
          (vs. BMW's custom-field-driven card above). */}
      {!bmwActive && (
        <Card padding={16}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 10 }}>
            <Eyebrow style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><InlineIcon icon={CalendarClock} size={13} />Follow-ups due{universalFollowupCount ? ` · ${universalFollowupCount}` : ''}</Eyebrow>
            <Link href="/dashboard/crm/leads?nextFollowUpDue=true" style={{ color: T.red, fontSize: 12.5, fontWeight: 600, textDecoration: 'none' }}>View all</Link>
          </div>
          {universalFollowupLeads.length === 0 ? (
            <div style={{ fontSize: 13, color: T.dim }}>No follow-ups due right now.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {universalFollowupLeads.slice(0, 8).map((l) => (
                <Link
                  key={l.id}
                  href={`/dashboard/crm/leads/${l.id}`}
                  className="km-navrow"
                  style={{ color: T.text, fontSize: 13.5, textDecoration: 'none', padding: '6px 8px', borderRadius: 6 }}
                >
                  {l.name}
                </Link>
              ))}
              {universalFollowupCount > Math.min(universalFollowupLeads.length, 8) && (
                <Link href="/dashboard/crm/leads?nextFollowUpDue=true" style={{ color: T.dim, fontSize: 12.5, textDecoration: 'none', padding: '6px 8px' }}>
                  +{universalFollowupCount - Math.min(universalFollowupLeads.length, 8)} more
                </Link>
              )}
            </div>
          )}
        </Card>
      )}

      {visibleStatCount > 0 && (
        <TileGrid id="crm-dashboard-stats" perRow={5} h={3} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
          {isVisible('stat_open_pipeline') && !bmwActive && (
            // In weight mode the pipeline aggregates kg from deal line items.
            // When the open deals carry no weighted products the total is a
            // legitimate 0 — surface a hint so it doesn't read as a broken
            // metric, and point the user at the fix (add products to deals).
            unit === 'weight' && !(summary?.open_deal_value)
              ? <StatTile label="Open Pipeline" value="—" hint={`No weight on ${summary?.open_deals || 0} open deals — add products`} loading={loading} />
              : <StatTile
                  label="Open Pipeline"
                  value={fmtMoney(summary?.open_deal_value)}
                  valueTitle={fmtMoneyFull(summary?.open_deal_value)}
                  // Show the total deal volume alongside value (the two are
                  // the same number in weight mode, so only append in INR mode).
                  hint={`${summary?.open_deals || 0} deals${showOpenVolume && unit === 'inr' && fmtVol(summary?.open_deal_volume) ? ` · ${fmtVol(summary?.open_deal_volume)}` : ''}`}
                  loading={loading}
                  facts={[{ l: 'Open deals', v: String(summary?.open_deals || 0) }, { l: 'Avg deal size', v: fmtMoney(summary?.avg_deal_size) }, { l: 'Win rate', v: fmtPct(summary?.win_rate_30d) }]}
                />
          )}
          {isVisible('stat_won') && !bmwActive && <StatTile label="Won (window)" value={fmtMoney(summary?.won_revenue_30d)} valueTitle={fmtMoneyFull(summary?.won_revenue_30d)} hint={`${summary?.won_deals_30d || 0} deals`} tone="ok" loading={loading} facts={[{ l: 'Deals won', v: String(summary?.won_deals_30d || 0) }, { l: 'Win rate', v: fmtPct(summary?.win_rate_30d) }, { l: 'Avg deal size', v: fmtMoney(summary?.avg_deal_size) }]} />}
          {isVisible('stat_win_rate') && !bmwActive && <StatTile label="Win Rate" value={fmtPct(summary?.win_rate_30d)} loading={loading} facts={[{ l: 'Deals won', v: String(summary?.won_deals_30d || 0) }, { l: 'Open deals', v: String(summary?.open_deals || 0) }]} />}
          {isVisible('stat_avg_deal') && !bmwActive && <StatTile label="Avg Deal Size" value={fmtMoney(summary?.avg_deal_size)} valueTitle={fmtMoneyFull(summary?.avg_deal_size)} loading={loading} facts={[{ l: 'Won revenue', v: fmtMoney(summary?.won_revenue_30d) }, { l: 'Deals won', v: String(summary?.won_deals_30d || 0) }]} />}
          {isVisible('stat_sales_cycle') && <StatTile label="Sales Cycle" icon={Timer} value={`${Math.round(summary?.avg_sales_cycle_days || 0)}d`} loading={loading} facts={[{ l: 'Deals won', v: String(summary?.won_deals_30d || 0) }, { l: 'Avg deal size', v: fmtMoney(summary?.avg_deal_size) }]} />}
          {isVisible('stat_new_leads') && <StatTile label="New Leads" value={summary?.new_leads_30d || 0} hint={`${summary?.total_leads || 0} total`} loading={loading} facts={[{ l: 'Total leads', v: String(summary?.total_leads || 0) }, { l: 'Conversion', v: fmtPct(summary?.conversion_rate) }]} />}
          {/* Clients that named their lead types ("Dealers" / "Farmers") also get the total split by type.
              Only when the API sent the split, and once the names are known so it never flashes "B2Bs". */}
          {isVisible('stat_new_leads') && leadFormLoaded && summary?.leads_by_segment && (
            <StatTile label="Total leads" icon={Users} value={(summary.total_leads || 0).toLocaleString('en-IN')} loading={loading} hintWrap
              hint={`${segmentPlural(leadForm, 'b2b')} ${(summary.leads_by_segment.b2b || 0).toLocaleString('en-IN')} · ${segmentPlural(leadForm, 'b2c')} ${(summary.leads_by_segment.b2c || 0).toLocaleString('en-IN')}`} />
          )}
          {isVisible('stat_activities') && <StatTile label="Activities (7d)" value={summary?.activities_7d || 0} loading={loading} facts={[{ l: 'New leads', v: String(summary?.new_leads_30d || 0) }, { l: 'Total leads', v: String(summary?.total_leads || 0) }]} />}
          {maaManshaActive && <StatTile label="Lead Visits (this week)" value={summary?.lead_visits_week || 0} loading={loading} />}
          {isVisible('stat_conversion') && <StatTile label="Conversion" value={fmtPct(summary?.conversion_rate)} loading={loading} facts={[{ l: 'Total leads', v: String(summary?.total_leads || 0) }, { l: 'Deals won', v: String(summary?.won_deals_30d || 0) }]} />}
        </TileGrid>
      )}

      {/* Map gets full width so the bubbles + legend + side panel fit cleanly. */}
      {!kinematicActive && !bmwActive && isVisible('chart_geo_map') && (
        <TileGrid id="crm-dashboard-map" perRow={1} h={13}>
        <ChartCard
          title="Leads on Map"
          subtitle={sparkActive ? 'Pins are coloured by industry · click a pin to open the lead' : 'Hover or click a city to drill in'}
          right={sparkActive ? (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--text-dim)', flexShrink: 0 }}>
              <span>Industry</span>
              <Select aria-label="Filter map by industry" data-testid="map-industry-filter" value={industryFilter} onChange={(e) => setIndustryFilter(e.target.value)} style={{ width: 210, height: 32, fontSize: 13 }}>
                <option value="">All industries</option>
                {mapIndustryRows.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </Select>
            </label>
          ) : <IconTile icon={MapIcon} />}
        >
          {geoLeads.length === 0 ? emptyChart : <LeadsGeoMap leads={geoLeads} colorBy={sparkActive ? 'industry' : 'status'} />}
        </ChartCard>
        </TileGrid>
      )}

      {/* Pinned analytics widgets sit just below the map: KPIs the rep
          picked from Lead Analytics live here, between the broad geo view
          and the per-chart deep-dive grid. Renders nothing when no widgets
          are pinned, so the layout collapses cleanly. */}
      <PinnedOverviewSection />

      {/* Telecaller KPI strip — Rajkamal only; renders nothing for other tenants. */}
      <TelecallerOverviewStrip />

      {visibleChartCount > 0 && (
        <TileGrid id="crm-dashboard-charts" perRow={2} h={9} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(420px, 100%), 1fr))', gap: 12 }}>
          {isVisible('chart_funnel') && !bmwActive && (
            <ChartCard title="Pipeline Funnel" right={<IconTile icon={Filter} />}>
              {funnel.length ? <PipelineFunnelChart data={funnel} /> : emptyChart}
            </ChartCard>
          )}
          {isVisible('chart_pipeline_value') && !bmwActive && (
            <ChartCard title={unit === 'weight' ? 'Pipeline Volume by Stage' : 'Pipeline Value by Stage'} right={<IconTile icon={BarChart3} />}>
              {pipelineValue.length ? <PipelineValueByStageChart data={pipelineValue} unit={unit} /> : emptyChart}
            </ChartCard>
          )}
          {isVisible('chart_win_rate') && !bmwActive && (
            <ChartCard title="Win Rate by Rep" right={<IconTile icon={Trophy} />}>
              {winRate.length ? <WinRateByRepChart data={winRate} /> : emptyChart}
            </ChartCard>
          )}
          {isVisible('chart_forecast') && (
            <ChartCard title="Forecast" right={<IconTile icon={LineChart} />}>
              {forecast.length ? <ForecastChart data={forecast} unit={unit} /> : emptyChart}
            </ChartCard>
          )}
          {isVisible('chart_score_dist') && (
            <ChartCard title="Lead Score Distribution" right={<IconTile icon={Gauge} />}>
              {scoreDist.length ? <LeadScoreDistributionChart data={scoreDist} /> : emptyChart}
            </ChartCard>
          )}
          {isVisible('chart_revenue') && (
            <ChartCard title={unit === 'weight' ? 'Volume Trend' : 'Revenue Trend'} right={<IconTile icon={TrendingUp} />}>
              {revenueTrend.length ? <RevenueTrendChart data={revenueTrend} unit={unit} /> : emptyChart}
            </ChartCard>
          )}
        </TileGrid>
      )}

      {visibleStatCount === 0 && visibleChartCount === 0 && (
        <Card padding={0}>
          <EmptyState
            icon={<LayoutGrid size={20} strokeWidth={1.6} />}
            title="Empty dashboard"
            description="All widgets are hidden. Use Customize to enable some."
            action={canCustomize ? <Button size="sm" onClick={() => setShowCustomizer(true)}>Customize dashboard</Button> : undefined}
          />
        </Card>
      )}

      {showCustomizer && (
        <div onClick={() => !savingLayout && setShowCustomizer(false)} style={{ position: 'fixed', inset: 0, background: 'var(--scrim)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 20 }}>
          <div onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 12, boxShadow: 'var(--shadow-pop)', maxWidth: 560, width: '100%', maxHeight: '85vh', overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, padding: '18px 20px 14px', borderBottom: `1px solid ${T.border}` }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <Eyebrow>Customize dashboard</Eyebrow>
                <div style={{ fontFamily: T.heading, fontSize: 17, fontWeight: 700, letterSpacing: '-0.01em', color: T.text }}>Pick widgets to show</div>
                <div style={{ fontSize: 12.5, color: T.dim }}>Layout is saved per organisation and applies to all CRM users. Hidden widgets won’t appear or load data.</div>
              </div>
              <IconButton label="Close" onClick={() => !savingLayout && setShowCustomizer(false)}><X size={16} strokeWidth={1.6} /></IconButton>
            </div>

            <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 18 }}>
              <WidgetGroup
                label="Stat tiles"
                widgets={STAT_WIDGETS}
                isVisible={isVisible}
                onToggle={toggleWidget}
                onAll={() => setVisibleWidgets(new Set([...Array.from(visibleWidgets), ...STAT_WIDGETS.map((w) => w.id)]))}
                onNone={() => { const next = new Set(visibleWidgets); STAT_WIDGETS.forEach((w) => next.delete(w.id)); setVisibleWidgets(next); }}
              />
              <WidgetGroup
                label="Charts"
                widgets={CHART_WIDGETS}
                isVisible={isVisible}
                onToggle={toggleWidget}
                onAll={() => setVisibleWidgets(new Set([...Array.from(visibleWidgets), ...CHART_WIDGETS.map((w) => w.id)]))}
                onNone={() => { const next = new Set(visibleWidgets); CHART_WIDGETS.forEach((w) => next.delete(w.id)); setVisibleWidgets(next); }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '14px 20px', borderTop: `1px solid ${T.border}`, flexWrap: 'wrap' }}>
              <Button size="sm" variant="ghost" onClick={() => setVisibleWidgets(new Set(ALL_WIDGETS))}>Reset to all</Button>
              <div style={{ display: 'flex', gap: 8 }}>
                <Button onClick={() => setShowCustomizer(false)} disabled={savingLayout}>Cancel</Button>
                <Button variant="primary" onClick={saveLayout} disabled={savingLayout}>{savingLayout ? 'Saving…' : 'Save layout'}</Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function WidgetGroup({ label, widgets, isVisible, onToggle, onAll, onNone }: {
  label: string; widgets: Array<{ id: WidgetId; label: string }>; isVisible: (id: WidgetId) => boolean;
  onToggle: (id: WidgetId) => void; onAll: () => void; onNone: () => void;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <Eyebrow>{label}</Eyebrow>
        <div style={{ display: 'flex', gap: 4 }}>
          <Button size="sm" variant="ghost" onClick={onAll}>All</Button>
          <Button size="sm" variant="ghost" onClick={onNone}>None</Button>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 6 }}>
        {widgets.map((w) => {
          const on = isVisible(w.id);
          return (
            <label key={w.id} style={{
              display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px', borderRadius: 8, cursor: 'pointer',
              background: on ? T.redWash : 'var(--s3)', border: `1px solid ${on ? T.red : T.border}`, color: T.text, fontSize: 13,
            }}>
              <input type="checkbox" checked={on} onChange={() => onToggle(w.id)} style={{ width: 14, height: 14, accentColor: 'var(--red)' }} />
              {w.label}
            </label>
          );
        })}
      </div>
    </div>
  );
}
