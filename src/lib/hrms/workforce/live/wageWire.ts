// The one place where the dashboard's Wage access shapes (camelCase) meet the HRMS wage API's (snake_case top-level
// keys). Mirrors the other live wires: nothing else in the app knows the wire names; dates are YYYY-MM-DD.
//
// Phase 17: the WAGE ACCESS slice of the workforce area moves to the server — the policy, the requests, and the
// advance an approval creates in the core loans.
//
// THE STANDINGS COME BACK FROM THE SERVER, and that is the point. How much a person may draw is worked out from their
// payslip, the days they have actually been paid for, the recoveries already due and the policy share. The browser
// can do that arithmetic (and does, in sample mode), but in live mode the figure that matters is the one the server
// will measure an approval against — so the server sends it and the screen shows that.
//
// What a request body carries: an employee, an amount, and a note. NOT the month, and NOT how much is available.

import { arr, isObj, str, type Row } from '../../live/wire';
import type { ISODate, Month } from '../../types';
import type { WagePolicy, WageRequest, WageRequestStatus } from '../types';
import type { WageStanding, WageSummary } from '../wageEngine';

export type { Row };

const STATUS_SET = new Set<string>(['pending', 'approved', 'declined', 'cancelled', 'settled']);
const TYPE_SET = new Set<string>(['permanent', 'fixed_term', 'contract', 'intern', 'daily_wage']);

const intOr = (v: unknown, d: number): number => { const n = Number(v); return Number.isFinite(n) ? Math.round(n) : d; };
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const date = (v: unknown): ISODate => (str(v) ?? '') as ISODate;
const status = (v: unknown): WageRequestStatus => (STATUS_SET.has(String(v)) ? (String(v) as WageRequestStatus) : 'pending');

// ───────────────────────────── reads (wire -> dashboard) ─────────────────────────────
export function policyFromWire(v: unknown): WagePolicy {
  const r = isObj(v) ? v : {};
  const types = (Array.isArray(r.eligible_types) ? r.eligible_types : [])
    .map((t) => String(t))
    .filter((t): t is WagePolicy['eligibleTypes'][number] => TYPE_SET.has(t));
  return {
    maxSharePct: intOr(r.max_share_pct, 50),
    monthlyRequestLimit: intOr(r.monthly_request_limit, 2),
    fee: intOr(r.fee, 0),
    minTenureMonths: intOr(r.min_tenure_months, 3),
    eligibleTypes: types.length ? types : ['permanent', 'fixed_term'],
    minAmount: intOr(r.min_amount, 500),
  };
}

export function requestFromWire(r: Row): WageRequest {
  const w: WageRequest = {
    id: String(r.id ?? ''),
    employeeId: String(r.employee_id ?? ''),
    month: text(r.month) as Month,
    amount: intOr(r.amount, 0),
    fee: intOr(r.fee, 0),
    status: status(r.status),
    requestedOn: date(r.requested_on),
  };
  const note = str(r.note); if (note) w.note = note;
  const by = str(r.decided_by); if (by) w.decidedBy = by;
  const on = str(r.decided_on); if (on) w.decidedOn = on as ISODate;
  const reason = str(r.reason); if (reason) w.reason = reason;
  const loan = str(r.loan_id); if (loan) w.loanId = loan;
  const recover = str(r.recover_in); if (recover) w.recoverIn = recover as Month;
  return w;
}

/** One person's whole arithmetic, as the server worked it out. */
export function standingFromWire(r: Row): WageStanding {
  return {
    employeeId: String(r.employee_id ?? ''),
    month: text(r.month) as Month,
    eligible: !!r.eligible,
    reasons: arr(r.reasons).map((x) => String(x)).filter(Boolean),
    net: intOr(r.net, 0),
    daysElapsed: intOr(r.days_elapsed, 0),
    daysInMonth: intOr(r.days_in_month, 30),
    unpaidDays: intOr(r.unpaid_days, 0),
    paidDays: intOr(r.paid_days, 0),
    earned: intOr(r.earned, 0),
    recoveriesDue: intOr(r.recoveries_due, 0),
    afterRecoveries: intOr(r.after_recoveries, 0),
    cap: intOr(r.cap, 0),
    drawn: intOr(r.drawn, 0),
    available: intOr(r.available, 0),
    requestsUsed: intOr(r.requests_used, 0),
    requestLimit: intOr(r.request_limit, 2),
    fee: intOr(r.fee, 0),
  };
}

export function summaryFromWire(v: unknown): WageSummary {
  const r = isObj(v) ? v : {};
  return {
    pending: intOr(r.pending, 0),
    approvedThisMonth: intOr(r.approved_this_month, 0),
    outstanding: intOr(r.outstanding, 0),
    eligible: intOr(r.eligible, 0),
    eligibleTotal: intOr(r.eligible_total, 0),
    availableTotal: intOr(r.available_total, 0),
    requestsThisMonth: intOr(r.requests_this_month, 0),
  };
}

export interface WageLogEntry { id: string; at: string; by: string; action: string; detail?: string }
export function logFromWire(r: Row): WageLogEntry {
  const e: WageLogEntry = { id: String(r.id ?? ''), at: str(r.at) ?? '', by: text(r.by), action: text(r.action) };
  const d = str(r.detail); if (d) e.detail = d;
  return e;
}

export interface WageBootstrap {
  policy: WagePolicy;
  requests: WageRequest[];
  standings: WageStanding[];
  summary: WageSummary;
  log: WageLogEntry[];
  today?: ISODate;
}
export function wageBootstrapFromWire(data: Row): WageBootstrap {
  return {
    policy: policyFromWire(data.policy),
    requests: arr(data.requests).map(requestFromWire),
    standings: arr(data.standings).map(standingFromWire),
    summary: summaryFromWire(data.summary),
    log: arr(data.log).map(logFromWire),
    today: str(data.today) as ISODate | undefined,
  };
}

/** An approval answers with the request and the core advance it created. */
export interface Approved { request: WageRequest; loanId: string | null }
export const approvedFromWire = (r: Row): Approved => ({
  request: isObj(r.request) ? requestFromWire(r.request) : requestFromWire({}),
  loanId: str(r.loan_id) || null,
});

// ───────────────────────────── request bodies ─────────────────────────────
export const policyBody = (p: WagePolicy): Row => ({
  max_share_pct: p.maxSharePct,
  monthly_request_limit: p.monthlyRequestLimit,
  fee: p.fee,
  min_tenure_months: p.minTenureMonths,
  eligible_types: [...p.eligibleTypes],
  min_amount: p.minAmount,
});

/** No month and no available figure: the server works both out at the moment of the call. */
export const requestBody = (employeeId: string, amount: number, note?: string): Row => ({
  employee_id: employeeId,
  amount: Math.round(amount),
  ...(note?.trim() ? { note: note.trim() } : {}),
});

export const declineBody = (reason: string): Row => ({ reason: reason.trim() });
export const approveBody = (remark?: string): Row => (remark?.trim() ? { remark: remark.trim() } : {});
