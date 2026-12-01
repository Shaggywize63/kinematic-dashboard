// The one place where the dashboard's Contract labour shapes (camelCase) meet the HRMS contract API's (snake_case
// top-level keys). Mirrors the other live wires: nothing else in the app knows the wire names; dates are YYYY-MM-DD.
//
// Phase 16: the CONTRACT LABOUR slice of the workforce area moves to the server — the contractors with their CLRA
// licence, the workers they deployed with the days and wages each month's proof shows, the core employees assigned to
// them, the monthly invoices, the six compliance proofs and the invoice clear/hold decisions.
//
// TWO THINGS THIS WIRE DELIBERATELY DOES NOT CARRY.
//   1. `advisory` on the way OUT of the browser. A decision records what the checks advised at the time, and the rule
//      "say why you are clearing it" fires only when that advisory was not `clear`. The server computes it and stores
//      its own figure, so a request that declared one could make a clearance against advice look routine. It comes
//      back on the decision it reads, because it is part of the record.
//   2. File bytes. A proof carries a file NAME; where the document itself lives is a separate decision.

import { arr, isObj, str, type Row } from '../../live/wire';
import type { ISODate, Month } from '../../types';
import type {
  Contractor, ContractInvoice, ContractWorker, CoreAssignment, InvoiceDecision, Proof, ProofKind, ProofStatus, Skill,
} from '../types';

export type { Row };

const SKILL_SET = new Set<string>(['unskilled', 'semi_skilled', 'skilled']);
const PROOF_KIND_SET = new Set<string>(['wage_payment', 'pf_challan', 'esi_challan', 'wage_register', 'attendance_register', 'licence_copy']);
const PROOF_STATUS_SET = new Set<string>(['received', 'missing', 'rejected']);
const ADVISORY_SET = new Set<string>(['hold', 'review', 'clear']);

const numOr = (v: unknown, d: number): number => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const intOr = (v: unknown, d: number): number => { const n = Number(v); return Number.isFinite(n) ? Math.round(n) : d; };
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const date = (v: unknown): ISODate => (str(v) ?? '') as ISODate;
const isMonth = (v: unknown): boolean => /^\d{4}-\d{2}$/.test(String(v));

const skill = (v: unknown): Skill => (SKILL_SET.has(String(v)) ? (String(v) as Skill) : 'unskilled');
const proofKind = (v: unknown): ProofKind => (PROOF_KIND_SET.has(String(v)) ? (String(v) as ProofKind) : 'wage_payment');
const proofStatus = (v: unknown): ProofStatus => (PROOF_STATUS_SET.has(String(v)) ? (String(v) as ProofStatus) : 'missing');
const advisory = (v: unknown): InvoiceDecision['advisory'] => (ADVISORY_SET.has(String(v)) ? (String(v) as InvoiceDecision['advisory']) : 'hold');

// ───────────────────────────── reads (wire -> dashboard) ─────────────────────────────
export function contractorFromWire(r: Row): Contractor {
  return {
    id: String(r.id ?? ''),
    name: text(r.name),
    licenceNo: text(r.licence_no),
    licenceFrom: date(r.licence_from),
    licenceTo: date(r.licence_to),
    site: text(r.site),
    locationId: String(r.location_id ?? ''),
    state: text(r.state),
    pfCode: text(r.pf_code),
    esiCode: text(r.esi_code),
    monthlyInvoice: intOr(r.monthly_invoice, 0),
    contact: text(r.contact),
  };
}

/** A worker's days and wages come back as maps keyed by month, which is how every check on the screen reads them. */
export function workerFromWire(r: Row): ContractWorker {
  const monthMap = (v: unknown): Record<Month, number> => {
    const out: Record<Month, number> = {};
    if (isObj(v)) for (const [m, n] of Object.entries(v)) if (isMonth(m)) out[m as Month] = intOr(n, 0);
    return out;
  };
  return {
    id: String(r.id ?? ''),
    contractorId: String(r.contractor_id ?? ''),
    name: text(r.name),
    skill: skill(r.skill),
    days: monthMap(r.days),
    wagePaid: monthMap(r.wage_paid),
  };
}

export const assignmentFromWire = (r: Row): CoreAssignment => ({
  employeeId: String(r.employee_id ?? ''),
  contractorId: String(r.contractor_id ?? ''),
  skill: skill(r.skill),
});

export const invoiceFromWire = (r: Row): ContractInvoice => ({
  id: String(r.id ?? ''),
  contractorId: String(r.contractor_id ?? ''),
  month: text(r.month) as Month,
  amount: intOr(r.amount, 0),
  headcount: intOr(r.headcount, 0),
  reference: text(r.reference),
});

export function proofFromWire(r: Row): Proof {
  const p: Proof = {
    id: String(r.id ?? ''),
    contractorId: String(r.contractor_id ?? ''),
    month: text(r.month) as Month,
    kind: proofKind(r.kind),
    status: proofStatus(r.status),
  };
  const file = str(r.file_name); if (file) p.fileName = file;
  const up = str(r.uploaded_on); if (up) p.uploadedOn = up as ISODate;
  const by = str(r.verified_by); if (by) p.verifiedBy = by;
  const on = str(r.verified_on); if (on) p.verifiedOn = on as ISODate;
  const reason = str(r.reject_reason); if (reason) p.rejectReason = reason;
  return p;
}

/**
 * The decision, with the `advisory` the SERVER computed when it was taken. The screen shows "cleared against advice"
 * from this field, so it is part of the record and not a display detail.
 */
export function decisionFromWire(r: Row): InvoiceDecision {
  const contractorId = String(r.contractor_id ?? '');
  const month = text(r.month) as Month;
  const d: InvoiceDecision = {
    // The dashboard keys a decision `${contractorId}:${month}`; the server sends its row id, and both sides look it up
    // by the pair, so the pair is kept as the id to leave the local lookups untouched.
    id: `${contractorId}:${month}`,
    contractorId,
    month,
    decision: String(r.decision) === 'hold' ? 'hold' : 'cleared',
    reason: text(r.reason),
    by: text(r.by),
    on: date(r.on),
    advisory: advisory(r.advisory),
  };
  const reply = str(r.contractor_reply); if (reply) d.contractorReply = reply;
  return d;
}

export interface ContractLogEntry { id: string; at: string; by: string; action: string; detail?: string }
export function logFromWire(r: Row): ContractLogEntry {
  const e: ContractLogEntry = { id: String(r.id ?? ''), at: str(r.at) ?? '', by: text(r.by), action: text(r.action) };
  const d = str(r.detail); if (d) e.detail = d;
  return e;
}

export interface ContractBootstrap {
  contractors: Contractor[];
  workers: ContractWorker[];
  coreAssignments: CoreAssignment[];
  invoices: ContractInvoice[];
  proofs: Proof[];
  decisions: InvoiceDecision[];
  log: ContractLogEntry[];
  today?: ISODate;
}
export function contractBootstrapFromWire(data: Row): ContractBootstrap {
  return {
    contractors: arr(data.contractors).map(contractorFromWire),
    workers: arr(data.workers).map(workerFromWire),
    coreAssignments: arr(data.assignments).map(assignmentFromWire),
    invoices: arr(data.invoices).map(invoiceFromWire),
    proofs: arr(data.proofs).map(proofFromWire),
    decisions: arr(data.decisions).map(decisionFromWire),
    log: arr(data.log).map(logFromWire),
    today: str(data.today) as ISODate | undefined,
  };
}

/**
 * What the SERVER's checks say for one contractor-month. The browser can compute the same thing from the same data,
 * but this is the figure a decision will actually be measured against, so the live screen shows this one.
 */
export interface ServerAssessment {
  contractorId: string;
  month: Month;
  advice: 'hold' | 'review' | 'clear';
  headline: string;
  detail: string;
  riskLevel: 'low' | 'medium' | 'high';
  proofsHeld: number;
  attendance: number;
}
export function assessmentFromWire(data: Row): ServerAssessment {
  const advice = isObj(data.advice) ? data.advice : {};
  const risk = isObj(data.risk) ? data.risk : {};
  const level = String(risk.level);
  return {
    contractorId: String(data.contractor_id ?? ''),
    month: text(data.month) as Month,
    advice: ADVISORY_SET.has(String(advice.advice)) ? (String(advice.advice) as ServerAssessment['advice']) : 'hold',
    headline: text(advice.headline),
    detail: text(advice.detail),
    riskLevel: level === 'low' || level === 'medium' || level === 'high' ? level : 'high',
    proofsHeld: intOr(data.proofs_held, 0),
    attendance: intOr(data.attendance, 0),
  };
}

// ───────────────────────────── request bodies ─────────────────────────────
export interface ContractorBodyInput {
  id?: string;
  name: string;
  licenceNo: string;
  licenceFrom: string;
  licenceTo: string;
  site: string;
  locationId: string;
  state: string;
  pfCode: string;
  esiCode: string;
  monthlyInvoice: number;
  contact: string;
}
export const contractorBody = (i: ContractorBodyInput): Row => ({
  ...(i.id ? { id: i.id } : {}),
  name: i.name.trim(),
  licence_no: i.licenceNo.trim(),
  licence_from: i.licenceFrom || null,
  licence_to: i.licenceTo || null,
  site: i.site.trim(),
  location_id: i.locationId || null,
  state: i.state.trim(),
  pf_code: i.pfCode.trim(),
  esi_code: i.esiCode.trim(),
  monthly_invoice: Math.round(i.monthlyInvoice),
  contact: i.contact.trim(),
});

export const workerBody = (i: { id?: string; contractorId: string; name: string; skill: Skill }): Row => ({
  ...(i.id ? { id: i.id } : {}),
  contractor_id: i.contractorId,
  name: i.name.trim(),
  skill: i.skill,
});

export const workerMonthBody = (month: Month, days: number, wagePaid: number): Row =>
  ({ month, days: Math.round(days), wage_paid: Math.round(wagePaid) });

export const assignmentBody = (employeeId: string, contractorId: string, s: Skill): Row =>
  ({ employee_id: employeeId, contractor_id: contractorId, skill: s });

export const invoiceBody = (i: { id?: string; contractorId: string; month: Month; amount: number; headcount: number; reference?: string }): Row => ({
  ...(i.id ? { id: i.id } : {}),
  contractor_id: i.contractorId,
  month: i.month,
  amount: Math.round(i.amount),
  headcount: Math.round(i.headcount),
  ...(i.reference?.trim() ? { reference: i.reference.trim() } : {}),
});

export const headcountBody = (headcount: number): Row => ({ headcount: Math.round(headcount) });

export const proofBody = (contractorId: string, month: Month, kind: ProofKind, fileName: string): Row =>
  ({ contractor_id: contractorId, month, kind, file_name: fileName.trim() });

export const rejectBody = (reason: string): Row => ({ reason: reason.trim() });

/** NO `advisory`: the server computes and stores its own. See the header. */
export const decisionBody = (i: { contractorId: string; month: Month; decision: 'cleared' | 'hold'; reason?: string; contractorReply?: string }): Row => ({
  contractor_id: i.contractorId,
  month: i.month,
  decision: i.decision,
  ...(i.reason?.trim() ? { reason: i.reason.trim() } : {}),
  ...(i.contractorReply?.trim() ? { contractor_reply: i.contractorReply.trim() } : {}),
});

export const reopenBody = (contractorId: string, month: Month): Row => ({ contractor_id: contractorId, month });
