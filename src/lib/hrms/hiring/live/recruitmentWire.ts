// The one place where the dashboard's Recruitment shapes (camelCase) meet the HRMS recruitment API's (snake_case top-level
// keys). Mirrors the other live wires: nothing else in the app knows the wire names; dates are YYYY-MM-DD.
//
// Phase 13: the RECRUITMENT slice of the Talent area moves to the server — the job openings with their approval trail,
// the candidates on each with their stage history, the interview scorecards and the offer. Workforce planning and
// Performance (the same area store's other two slices) stay browser-local, so nothing here touches them.
//
// Unlike the Talent wire there is no bootstrap seed to read: this slice starts blank in live mode on purpose.

import { arr, isObj, str, type Row } from '../../live/wire';
import type { ISODate } from '../../types';
import type {
  ApprovalEntry, Candidate, CompetencyRating, Offer, OfferStatus, Opening, OpeningStatus, RejectCode, Scorecard, Source,
  Stage, StageMove,
} from '../types';
import { REJECT_REASONS, SOURCES, STAGES } from '../types';

export type { Row };

const STAGE_SET = new Set<string>(STAGES);
const SOURCE_SET = new Set<string>(SOURCES);
const REJECT_SET = new Set<string>(REJECT_REASONS.map((r) => r.code));
const OPENING_STATUSES = new Set<string>(['draft', 'pending_approval', 'open', 'on_hold', 'filled']);
const OFFER_STATUSES = new Set<string>(['draft', 'extended', 'accepted', 'declined']);
const APPROVAL_DECISIONS = new Set<string>(['submitted', 'approved', 'rejected', 'held', 'resumed', 'filled']);

const numOr = (v: unknown, d: number): number => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const date = (v: unknown): ISODate => (str(v) ?? '') as ISODate;

const stage = (v: unknown): Stage => (STAGE_SET.has(String(v)) ? (String(v) as Stage) : 'applied');
const source = (v: unknown): Source => (SOURCE_SET.has(String(v)) ? (String(v) as Source) : 'job_board');
const rejectCode = (v: unknown): RejectCode | undefined => (REJECT_SET.has(String(v)) ? (String(v) as RejectCode) : undefined);
const openingStatus = (v: unknown): OpeningStatus => (OPENING_STATUSES.has(String(v)) ? (String(v) as OpeningStatus) : 'draft');
const offerStatus = (v: unknown): OfferStatus => (OFFER_STATUSES.has(String(v)) ? (String(v) as OfferStatus) : 'draft');

// ───────────────────────────── reads (wire -> dashboard) ─────────────────────────────
export function approvalFromWire(r: Row): ApprovalEntry {
  const e: ApprovalEntry = {
    id: String(r.id ?? ''),
    decision: (APPROVAL_DECISIONS.has(String(r.decision)) ? String(r.decision) : 'submitted') as ApprovalEntry['decision'],
    by: text(r.by),
    on: date(r.on),
  };
  const note = str(r.note); if (note) e.note = note;
  return e;
}

export function openingFromWire(r: Row): Opening {
  const o: Opening = {
    id: String(r.id ?? ''),
    title: text(r.title),
    departmentId: String(r.department_id ?? ''),
    locationId: String(r.location_id ?? ''),
    designationId: String(r.designation_id ?? ''),
    headcount: numOr(r.headcount, 1),
    filled: numOr(r.filled, 0),
    bandMin: numOr(r.band_min, 0),
    bandMax: numOr(r.band_max, 0),
    hiringManagerId: String(r.hiring_manager_id ?? ''),
    status: openingStatus(r.status),
    createdOn: date(r.created_on),
    approvals: arr(r.approvals).map(approvalFromWire),
  };
  const opened = str(r.opened_on); if (opened) o.openedOn = opened as ISODate;
  const closed = str(r.closed_on); if (closed) o.closedOn = closed as ISODate;
  const hold = str(r.hold_reason); if (hold) o.holdReason = hold;
  return o;
}

export function moveFromWire(r: Row): StageMove {
  const m: StageMove = {
    from: r.from === null || r.from === undefined ? null : stage(r.from),
    to: stage(r.to),
    on: date(r.on),
    by: text(r.by),
  };
  const reason = rejectCode(r.reason); if (reason) m.reason = reason;
  const note = str(r.note); if (note) m.note = note;
  return m;
}

const ratingFromWire = (r: Row): CompetencyRating => {
  const c: CompetencyRating = { competency: text(r.competency), rating: numOr(r.rating, 0) };
  const comment = str(r.comment); if (comment) c.comment = comment;
  return c;
};

export function scorecardFromWire(r: Row): Scorecard {
  const sc: Scorecard = {
    id: String(r.id ?? ''),
    round: text(r.round),
    interviewerId: String(r.interviewer_id ?? ''),
    on: date(r.on),
    ratings: arr(r.ratings).map(ratingFromWire),
  };
  const summary = str(r.summary); if (summary) sc.summary = summary;
  return sc;
}

export function offerFromWire(v: unknown): Offer | undefined {
  if (!isObj(v)) return undefined;
  const o: Offer = {
    ctc: numOr(v.ctc, 0),
    joiningDate: date(v.joining_date),
    structureId: String(v.structure_id ?? ''),
    status: offerStatus(v.status),
  };
  const ext = str(v.extended_on); if (ext) o.extendedOn = ext as ISODate;
  const dec = str(v.decided_on); if (dec) o.decidedOn = dec as ISODate;
  return o;
}

export function candidateFromWire(r: Row): Candidate {
  const c: Candidate = {
    id: String(r.id ?? ''),
    openingId: String(r.opening_id ?? ''),
    name: text(r.name),
    email: text(r.email),
    mobile: text(r.mobile),
    source: source(r.source),
    appliedOn: date(r.applied_on),
    experienceYears: numOr(r.experience_years, 0),
    expectedCtc: numOr(r.expected_ctc, 0),
    noticeDays: numOr(r.notice_days, 0),
    stage: stage(r.stage),
    notes: text(r.notes),
    history: arr(r.history).map(moveFromWire),
    scorecards: arr(r.scorecards).map(scorecardFromWire),
  };
  const offer = offerFromWire(r.offer); if (offer) c.offer = offer;
  const reject = rejectCode(r.reject_reason); if (reject) c.rejectReason = reject;
  const converted = str(r.converted_employee_id); if (converted) c.convertedEmployeeId = converted;
  return c;
}

/** The area's activity log, same shape as the other live slices'. */
export interface RecruitmentLogEntry { id: string; at: string; by: string; action: string; detail?: string }
export function logFromWire(r: Row): RecruitmentLogEntry {
  const e: RecruitmentLogEntry = { id: String(r.id ?? ''), at: str(r.at) ?? '', by: text(r.by), action: text(r.action) };
  const d = str(r.detail); if (d) e.detail = d;
  return e;
}

export interface RecruitmentBootstrap {
  openings: Opening[];
  candidates: Candidate[];
  log: RecruitmentLogEntry[];
  today?: ISODate;
}
export function recruitmentBootstrapFromWire(data: Row): RecruitmentBootstrap {
  return {
    openings: arr(data.openings).map(openingFromWire),
    candidates: arr(data.candidates).map(candidateFromWire),
    log: arr(data.log).map(logFromWire),
    today: str(data.today) as ISODate | undefined,
  };
}

/** A saved offer answers with the candidate plus any band warnings, which the screen shows without being blocked. */
export interface OfferSaved { candidate: Candidate; warnings: string[] }
export const offerSavedFromWire = (r: Row): OfferSaved => ({
  candidate: candidateFromWire(r),
  warnings: Array.isArray(r.warnings) ? r.warnings.filter((w): w is string => typeof w === 'string' && w !== '') : [],
});

/** A conversion answers with both sides: the candidate now linked to an employee, and the opening with its seat taken. */
export interface Converted { candidate: Candidate; opening: Opening }
export const convertedFromWire = (r: Row): Converted => ({
  candidate: isObj(r.candidate) ? candidateFromWire(r.candidate) : candidateFromWire({}),
  opening: isObj(r.opening) ? openingFromWire(r.opening) : openingFromWire({}),
});

// ───────────────────────────── request bodies ─────────────────────────────
/**
 * The workforce-plan figure that travels with any call which can take an opening live.
 *
 * Planning is still a browser-local slice, so the server cannot look the plan up: it counts the people already there
 * and the seats other live openings hold, and takes these two numbers from us. Sending them is not optional in spirit —
 * when they are missing the server treats the plan as having no line and refuses, which is the safe answer.
 */
export interface PlanRoom {
  hasLine: boolean;
  approved: number;
  departmentName: string;
  locationName: string;
  fyEndLabel: string;
}
export const planBody = (p: PlanRoom): Row => ({
  has_line: p.hasLine,
  approved: Math.max(0, Math.round(p.approved)),
  department_name: p.departmentName,
  location_name: p.locationName,
  fy_end_label: p.fyEndLabel,
});

export interface OpeningBodyInput {
  id?: string;
  title: string;
  departmentId: string;
  locationId: string;
  designationId: string;
  headcount: number;
  bandMin: number;
  bandMax: number;
  hiringManagerId: string;
}
export const openingBody = (i: OpeningBodyInput, plan?: PlanRoom): Row => ({
  ...(i.id ? { id: i.id } : {}),
  title: i.title.trim(),
  department_id: i.departmentId || null,
  location_id: i.locationId || null,
  designation_id: i.designationId || null,
  hiring_manager_id: i.hiringManagerId || null,
  headcount: i.headcount,
  band_min: i.bandMin,
  band_max: i.bandMax,
  ...(plan ? { plan: planBody(plan) } : {}),
});

export const submitBody = (note?: string): Row => (note ? { note } : {});
export const decideOpeningBody = (decision: 'approve' | 'reject', note: string, plan?: PlanRoom): Row =>
  ({ decision, note, ...(plan ? { plan: planBody(plan) } : {}) });
export const holdBody = (reason: string): Row => ({ reason });
export const resumeBody = (plan?: PlanRoom): Row => (plan ? { plan: planBody(plan) } : {});

export interface CandidateBodyInput {
  openingId: string;
  name: string;
  email: string;
  mobile: string;
  source: Source;
  experienceYears: number;
  expectedCtc: number;
  noticeDays: number;
}
export const candidateBody = (i: CandidateBodyInput): Row => ({
  opening_id: i.openingId,
  name: i.name,
  email: i.email,
  mobile: i.mobile,
  source: i.source,
  experience_years: i.experienceYears,
  expected_ctc: i.expectedCtc,
  notice_days: i.noticeDays,
});

export const moveBody = (to: Stage, reason?: RejectCode, note?: string): Row =>
  ({ to, ...(reason ? { reason } : {}), ...(note ? { note } : {}) });
export const notesBody = (notes: string): Row => ({ notes });

export const scorecardBody = (i: { round: string; interviewerId: string; ratings: CompetencyRating[]; summary?: string }): Row => ({
  round: i.round,
  interviewer_id: i.interviewerId || null,
  ratings: i.ratings.map((r) => ({ competency: r.competency, rating: r.rating, ...(r.comment?.trim() ? { comment: r.comment.trim() } : {}) })),
  ...(i.summary?.trim() ? { summary: i.summary.trim() } : {}),
});

export const offerBody = (i: { ctc: number; joiningDate: ISODate; structureId: string }): Row =>
  ({ ctc: i.ctc, joining_date: i.joiningDate, structure_id: i.structureId || null });
export const decideOfferBody = (decision: 'accepted' | 'declined'): Row => ({ decision });

/** The employee the lifecycle path created, plus the two fields the server validates but does not store. */
export const convertBody = (employeeId: string, dob: ISODate, gender: string): Row =>
  ({ employee_id: employeeId, dob, gender });
