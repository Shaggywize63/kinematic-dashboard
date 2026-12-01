'use client';
import Link from 'next/link';
import {
  Activity, BarChart3, BellRing, CalendarDays, CalendarRange, ChevronRight, ClipboardList, Clock, Filter, FlaskConical, Footprints, Gauge, Hammer,
  Hourglass, LayoutDashboard, Layers, LineChart, Mail, MapPin, Phone, PieChart, Route, Scale, Share2, Thermometer, Timer, TrendingUp, Trophy, UserCheck, Users, Zap,
} from 'lucide-react';
import { useAuth } from '../../../../hooks/useAuth';
import { isConsumerChampion, canDownloadSrsReport, canViewFieldVisits, canViewTelecallerReport, leadReportLabel, isManagerOrAdmin } from '../../../../lib/clientFeatures';
import { isB2bClientActive } from '../../../../lib/b2bClient';
import { Badge, Eyebrow, T } from '../../../../components/ui';
import { usePageTitle } from '../../../../lib/pageTitle';
import { tintFor } from '../../../../components/crm/reports/reportTints';

type ReportEntry = {
  href: string;
  title: string;
  desc: string;
  icon: React.ReactNode;
  highlight?: boolean;
  /** When true, this report is hidden for Consumer Champion users. */
  championHidden?: boolean;
  /** When true, this report only shows for SRS/Tata Area Sales Officer +
   *  CRM Admin roles (see canDownloadSrsReport). Everyone else never sees it. */
  srsOnly?: boolean;
  /** When true, this report only shows for tenants running the ad-hoc
   *  Marketing Visit flow (see canViewFieldVisits — currently Rajkamal). */
  fieldVisitsOnly?: boolean;
  /** When true, this report only shows for tenants running telecallers
   *  (see canViewTelecallerReport — currently Rajkamal). */
  telecallerOnly?: boolean;
  /** When true, this report only shows for the connected-B2B workspace
   *  (Spark & Ray) AND to admin / manager ranks — see scorecardVisible. */
  b2bScorecardOnly?: boolean;
};

const I = { size: 18, strokeWidth: 1.6 } as const;

const REPORTS: ReportEntry[] = [
  { href: '/dashboard/crm/reports/builder', title: 'Custom Report Builder', desc: 'Pick entity, fields, filters, grouping, and export to CSV.', icon: <Hammer {...I} />, highlight: true, championHidden: true },
  { href: '/dashboard/crm/reports/schedules', title: 'Scheduled Digests', desc: 'Email any report to your team on a recurring daily / weekly / monthly schedule.', icon: <Mail {...I} />, highlight: true, championHidden: true },
  { href: '/dashboard/crm/reports/srs-lead-report', title: 'SRS Lead Report', desc: 'The SRS field format — lead, site and converted-deal detail in one CSV. Download your leads (or the whole tenant, if CRM Admin).', icon: <ClipboardList {...I} />, srsOnly: true },
  { href: '/dashboard/crm/reports/activity-report', title: 'Activity Report', desc: 'Every logged activity with lead, directory (dealer) and notes — one row per activity.', icon: <Activity {...I} />, srsOnly: true },
  { href: '/dashboard/crm/reports/test-report', title: 'Test Report', desc: 'Leads where a Ring or Weighment test was recorded, with attendee count.', icon: <FlaskConical {...I} />, srsOnly: true },
  { href: '/dashboard/crm/reports/daywise-report', title: 'Day-Wise Report', desc: 'Per-rep, per-day rollup: activity split, unique leads, deals and tonnage, with a grand total.', icon: <CalendarRange {...I} />, srsOnly: true },
  { href: '/dashboard/crm/reports/field-visits', title: 'Field Visits', desc: 'Per field-executive rollup of ad-hoc Marketing Visits — total, in-progress, completed, areas covered, last visit.', icon: <Footprints {...I} />, fieldVisitsOnly: true },
  { href: '/dashboard/crm/reports/area-leads', title: 'Area-wise Leads', desc: 'Lead distribution by area (fallback city): total, open and converted leads per area.', icon: <MapPin {...I} />, fieldVisitsOnly: true },
  { href: '/dashboard/crm/reports/customer-visits', title: 'Customer Visit History', desc: 'Field visits grouped by customer — total and completed visits, last visit, and reps. Great for coverage and repeat-visit tracking.', icon: <Footprints {...I} />, fieldVisitsOnly: true },
  { href: '/dashboard/crm/reports/management', title: 'Management Dashboard', desc: 'A directors\' overview tying the scorecard and business report together — KPIs, top engineers, brands and accounts, saved questions and a CSV export.', icon: <LayoutDashboard {...I} />, b2bScorecardOnly: true },
  { href: '/dashboard/crm/reports/engineer-scorecard', title: 'Engineer Scorecard', desc: 'Per-engineer leads, orders, quoted and order value over a date range, with a day / week / month toggle.', icon: <Gauge {...I} />, b2bScorecardOnly: true },
  { href: '/dashboard/crm/reports/business', title: 'Business Report', desc: 'Deal value, orders and cost grouped by engineer, industry, brand, product or account — with scope and filters.', icon: <LineChart {...I} />, b2bScorecardOnly: true },
  { href: '/dashboard/crm/reports/lead-structure', title: 'Lead Structure', desc: 'Lead counts by group, company, plant, make and product — "how many from Tata Steel?", "how many for MAC?" — with click-to-drill-in filters.', icon: <Layers {...I} />, b2bScorecardOnly: true },
  { href: '/dashboard/crm/reports/team-performance', title: 'Team Performance', desc: 'Won volume, conversion rate, lead ageing and new leads per rep across your hierarchy subtree.', icon: <Users {...I} /> },
  { href: '/dashboard/crm/reports/monthly-performance', title: 'Sales Monthly Performance', desc: 'One dashboard for a chosen month: field visits, customers approached, leads, hot/warm/cold, quotations, sales converted, revenue, pending follow-ups and conversion %.', icon: <LayoutDashboard {...I} />, championHidden: true },
  { href: '/dashboard/crm/reports/hot-warm-cold', title: 'Hot / Warm / Cold Leads', desc: 'Lead temperature by AI score grade (Hot=A, Warm=B, Cold=C/D) with each bucket\'s share and conversion rate.', icon: <Thermometer {...I} />, championHidden: true },
  { href: '/dashboard/crm/reports/telecaller-performance', title: 'Telecaller Performance', desc: 'Per-telecaller calls, connected, interested, follow-ups and scheme ₹ — with a daily trend. Replaces the Excel Call Tracker.', icon: <Phone {...I} />, telecallerOnly: true },
  { href: '/dashboard/crm/reports/campaign-insights', title: 'Campaign Insights', desc: 'Per-campaign roll-up: DigiGold / gold-scheme enrolment, app ratings, after-sales satisfaction, complaints, next-purchase & referral.', icon: <TrendingUp {...I} />, telecallerOnly: true },
  { href: '/dashboard/crm/reports/lead-tracker', title: 'Lead Tracker', desc: 'Monthly new-lead bar chart plus today / week / month summaries for your team.', icon: <BarChart3 {...I} />, championHidden: true },
  { href: '/dashboard/crm/reports/team-daily', title: 'Team Daily Activity', desc: 'Per-rep attendance, visits achieved vs scheduled, and leads added — for any chosen day.', icon: <CalendarDays {...I} />, championHidden: true },
  { href: '/dashboard/crm/reports/salesperson', title: 'Salesperson Sales', desc: 'Pick a salesperson: target vs achieved, contributing customers, daily/weekly progress, 6-month history and their leads. Works even before the leaderboard has data.', icon: <UserCheck {...I} />, championHidden: true },
  { href: '/dashboard/crm/reports/rep-leaderboard', title: 'Rep Leaderboard', desc: 'Revenue, deals won, win rate and average cycle by sales rep.', icon: <Trophy {...I} />, championHidden: true },
  { href: '/dashboard/crm/reports/forecast', title: 'Forecast', desc: 'Pipeline vs committed vs closed by period.', icon: <TrendingUp {...I} />, championHidden: true },
  { href: '/dashboard/crm/reports/stage-funnel', title: 'Stage Funnel', desc: 'Deal count and drop-off rate at each pipeline stage.', icon: <Filter {...I} />, championHidden: true },
  { href: '/dashboard/crm/reports/win-loss', title: 'Win/Loss', desc: 'Win rate by rep, source, and stage.', icon: <Scale {...I} /> },
  { href: '/dashboard/crm/reports/stuck-deals', title: 'Stuck Deals', desc: 'Open deals that have not moved stage in 14+ days.', icon: <Hourglass {...I} />, championHidden: true },
  { href: '/dashboard/crm/reports/lead-aging', title: 'Lead Aging', desc: 'Open leads sorted by how long they have been stuck.', icon: <Clock {...I} />, championHidden: true },
  { href: '/dashboard/crm/reports/activity-heatmap', title: 'Activity Heatmap', desc: 'When are reps most active?', icon: <LineChart {...I} />, championHidden: true },
  { href: '/dashboard/crm/reports/lead-source-roi', title: 'Lead Source ROI', desc: 'Revenue and ROI by acquisition source.', icon: <Route {...I} />, championHidden: true },
  { href: '/dashboard/crm/reports/sales-cycle', title: 'Sales Cycle', desc: 'Average days from deal creation to close, by month the deal closed.', icon: <Timer {...I} />, championHidden: true },
  { href: '/dashboard/crm/reports/source-performance', title: 'Lead Source Performance', desc: 'Leads by source and how far they got: qualified, converted, days to convert, won value and cost.', icon: <Share2 {...I} />, championHidden: true },
  { href: '/dashboard/crm/reports/followup-compliance', title: 'Follow-up Compliance', desc: 'Scheduled follow-ups done on time, late, overdue or not yet due, per person and by week.', icon: <BellRing {...I} />, championHidden: true },
  { href: '/dashboard/crm/reports/owner-workload', title: 'Owner Workload', desc: 'Open and idle leads, overdue follow-ups and first-touch speed per owner.', icon: <Gauge {...I} />, championHidden: true },
  { href: '/dashboard/crm/reports/stage-velocity', title: 'Stage Velocity', desc: 'Average days deals spend in each pipeline stage, and how long open deals have been sitting.', icon: <Layers {...I} />, championHidden: true },
  { href: '/dashboard/crm/reports/activity-mix', title: 'Activity Mix', desc: 'Calls, emails, meetings and more logged per person, with completion and call connect rate.', icon: <PieChart {...I} />, championHidden: true },
  { href: '/dashboard/crm/reports/conversion-time', title: 'Lead Conversion Time', desc: 'Days from lead created to converted: distribution, and by month, owner and source.', icon: <Zap {...I} />, championHidden: true },
];

// Champion-visible hrefs — only these three surfaces are relevant for the
// Consumer Champion FE role: total leads captured (lead-tracker), total
// deals (team-performance counts), and win/loss rate.
const CHAMPION_HREFS = new Set([
  '/dashboard/crm/reports/team-performance',
  '/dashboard/crm/reports/win-loss',
  // Lead Tracker shows "Total leads captured" — the bar-chart + period cards
  // are the primary tool a Champion Manager uses to track new leads.
  '/dashboard/crm/reports/lead-tracker',
]);

export default function ReportsIndex() {
  usePageTitle('Reports', 'Ready-made reports for the team, plus a builder and scheduled digests for anything custom.');
  const { user } = useAuth();
  const champion = isConsumerChampion(user as any);
  const srs = canDownloadSrsReport(user as any);
  const fieldVisits = canViewFieldVisits(user as any);
  const telecaller = canViewTelecallerReport(user as any);
  // Engineer Scorecard: connected-B2B workspace (Spark & Ray) + admin/manager only.
  const scorecard = isB2bClientActive() && isManagerOrAdmin(user as any);
  // The field lead-report tile is named for the tenant (BMW sees "BMW Lead
  // Report"); the CSV format is identical. Keep in sync with the report page.
  const SRS_REPORT_HREF = '/dashboard/crm/reports/srs-lead-report';
  const reportTitleFor = (r: ReportEntry) =>
    r.href === SRS_REPORT_HREF ? leadReportLabel(user as any) : r.title;

  // `championHidden: true` means "hide this for Champion users" — so
  // non-Champion users see EVERY report (including the ones flagged
  // championHidden). The earlier filter inverted that and was hiding
  // the Custom Report Builder + most reports from non-Champions,
  // which is the opposite of what the flag is for.
  //
  // `srsOnly: true` is the inverse gate — the SRS Lead Report only
  // appears for SRS/Tata Area Sales Officer + CRM Admin roles, and is
  // hidden from everyone else (including non-Champions).
  const visible = (champion
    ? REPORTS.filter((r) => CHAMPION_HREFS.has(r.href))
    : REPORTS
  ).filter((r) => !r.srsOnly || srs)
   .filter((r) => !r.fieldVisitsOnly || fieldVisits)
   .filter((r) => !r.telecallerOnly || telecaller)
   .filter((r) => !r.b2bScorecardOnly || scorecard);

  const tools = visible.filter((r) => r.highlight);
  const reports = visible.filter((r) => !r.highlight);

  const grid: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {tools.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Eyebrow>Tools</Eyebrow>
          <div style={grid}>
            {tools.map((r) => <ReportCard key={r.href} entry={r} title={reportTitleFor(r)} />)}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <Eyebrow>Reports</Eyebrow>
        <div style={grid}>
          {reports.map((r) => <ReportCard key={r.href} entry={r} title={reportTitleFor(r)} />)}
        </div>
      </div>
    </div>
  );
}

function ReportCard({ entry, title }: { entry: ReportEntry; title: string }) {
  // New design: .km-rcard / .km-lz turn the card into glass with a tinted icon chip (aurora-reports.css, aurora.css); Classic is unchanged.
  const tint = entry.highlight ? 'var(--red)' : tintFor(entry.href);
  return (
    <Link
      href={entry.href}
      className="km-clickable km-rcard"
      data-hl={entry.highlight ? '1' : undefined}
      style={{
        background: T.card, border: `1px solid ${T.border}`, borderRadius: 12, padding: 16,
        textDecoration: 'none', display: 'flex', gap: 12, alignItems: 'flex-start', color: 'inherit',
        ['--tint' as string]: tint,
      } as React.CSSProperties}
    >
      <span aria-hidden className="km-lz" style={{
        width: 36, height: 36, borderRadius: 8, flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        background: entry.highlight ? T.redWash : 'var(--s3)', color: entry.highlight ? T.red : T.dim,
      }}>{entry.icon}</span>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 3, flexWrap: 'wrap' }}>
          <span className="km-rcard-t" style={{ fontSize: 14, fontWeight: 600, color: T.text }}>{title}</span>
          {entry.srsOnly && <Badge tone="info">CSV</Badge>}
        </div>
        <div className="km-rcard-d" style={{ fontSize: 12.5, color: T.dim, lineHeight: 1.45 }}>{entry.desc}</div>
      </div>
      <ChevronRight size={16} strokeWidth={1.6} style={{ color: T.mute, flexShrink: 0, marginTop: 2 }} />
    </Link>
  );
}
