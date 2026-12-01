// The one place where the dashboard's Workforce planning shapes (camelCase) meet the HRMS planning API's (snake_case
// top-level keys). Mirrors the other live wires: nothing else in the app knows the wire names.
//
// Phase 15: the PLANNING slice of the Talent area moves to the server — the headcount plan line by line and month by
// month, the planned average CTC per head, the month in which open positions start to cost money, and the what-if
// scenarios. With this, every slice of the area is the server's in live mode.
//
// A plan line keeps its `months` MAP on the wire, because that is what every planning calculation on the screen reads
// (planAt, the grid, the budget series). Reshaping it to a list here would only mean reshaping it back there.
//
// WHY THIS SLICE MATTERS BEYOND ITS OWN SCREEN: the Recruitment page's approved-seats rule reads this plan. Until this
// phase the browser had to SEND the plan figure with any call that could take an opening live, because the server had
// no way to look it up. It looks it up now, so nothing about that rule is declared by the browser any more.

import { arr, isObj, str, type Row } from '../../live/wire';
import type { Id, Month, PlanLine, Scenario } from '../types';
import type { HiringPlan } from '../types';

export type { Row };

const numOr = (v: unknown, d: number): number => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const intOr = (v: unknown, d: number): number => { const n = Number(v); return Number.isFinite(n) ? Math.round(n) : d; };
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const isMonth = (v: unknown): boolean => /^\d{4}-\d{2}$/.test(String(v));

// ───────────────────────────── reads (wire -> dashboard) ─────────────────────────────
/** One plan line. A month the server did not send is a month the plan does not cover, so it stays absent. */
export function planLineFromWire(r: Row): PlanLine {
  const months: Record<Month, number> = {};
  if (isObj(r.months)) {
    for (const [m, v] of Object.entries(r.months)) if (isMonth(m)) months[m as Month] = intOr(v, 0);
  }
  return {
    id: String(r.id ?? ''),
    departmentId: String(r.department_id ?? ''),
    locationId: String(r.location_id ?? ''),
    months,
  };
}

export function planFromWire(v: unknown): HiringPlan {
  const r = isObj(v) ? v : {};
  const avgCtc: Record<Id, number> = {};
  if (isObj(r.avg_ctc)) {
    for (const [dep, value] of Object.entries(r.avg_ctc)) if (dep) avgCtc[dep] = intOr(value, 0);
  }
  return { lines: arr(r.lines).map(planLineFromWire), avgCtc };
}

export function scenarioFromWire(r: Row): Scenario {
  const s: Scenario = {
    id: String(r.id ?? ''),
    name: text(r.name),
    builtIn: !!r.built_in,
    hiresPerMonth: numOr(r.hires_per_month, 0),
    attritionPct: numOr(r.attrition_pct, 0),
    avgCtc: intOr(r.avg_ctc, 0),
  };
  const note = str(r.note); if (note) s.note = note;
  return s;
}

export interface PlanningLogEntry { id: string; at: string; by: string; action: string; detail?: string }
export function logFromWire(r: Row): PlanningLogEntry {
  const e: PlanningLogEntry = { id: String(r.id ?? ''), at: str(r.at) ?? '', by: text(r.by), action: text(r.action) };
  const d = str(r.detail); if (d) e.detail = d;
  return e;
}

export interface PlanningBootstrap {
  plan: HiringPlan;
  openStartMonth: Month | null;
  scenarios: Scenario[];
  log: PlanningLogEntry[];
}
export function planningBootstrapFromWire(data: Row): PlanningBootstrap {
  const start = str(data.open_start_month);
  return {
    plan: planFromWire(data.plan),
    openStartMonth: start && isMonth(start) ? (start as Month) : null,
    scenarios: arr(data.scenarios).map(scenarioFromWire),
    log: arr(data.log).map(logFromWire),
  };
}

// ───────────────────────────── request bodies ─────────────────────────────
/** The grid saves every edited cell in one call, as the sample-mode action does. */
export const planCellsBody = (changes: { lineId: string; month: Month; value: number }[]): Row => ({
  changes: changes.map((c) => ({ line_id: c.lineId, month: c.month, value: c.value })),
});

export const planLineBody = (departmentId: string, locationId: string): Row =>
  ({ department_id: departmentId, location_id: locationId });

export const avgCtcBody = (departmentId: string, value: number): Row =>
  ({ department_id: departmentId, value: Math.round(value) });

export const openStartBody = (month: Month): Row => ({ month });

export interface ScenarioBodyInput {
  id?: string;
  name: string;
  hiresPerMonth: number;
  attritionPct: number;
  avgCtc: number;
  note?: string;
}
export const scenarioBody = (i: ScenarioBodyInput): Row => ({
  ...(i.id ? { id: i.id } : {}),
  name: i.name.trim(),
  hires_per_month: i.hiresPerMonth,
  attrition_pct: i.attritionPct,
  avg_ctc: Math.round(i.avgCtc),
  ...(i.note?.trim() ? { note: i.note.trim() } : {}),
});
