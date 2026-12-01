// The one place where the dashboard's Performance shapes (camelCase) meet the HRMS performance API's (snake_case
// top-level keys). Mirrors the other live wires: nothing else in the app knows the wire names; dates are YYYY-MM-DD.
//
// Phase 14: the PERFORMANCE slice of the Talent area moves to the server — the review cycle with its stages and
// reminders, goals with key results and progress updates, reviews (two forms, 360 feedback, calibration) and 1:1
// threads. Workforce planning stays browser-local.
//
// TWO THINGS THIS FILE HAS TO BE CAREFUL ABOUT, both because the server deliberately sends LESS than the browser store
// holds:
//
//  1. A FORM THE ASKING ROLE MAY NOT READ ARRIVES EMPTY, with `visible: false`. That is the point — the words are not
//     in the response at all — so the mapper fills the dashboard's ReviewForm with the empty values and keeps
//     `submittedOn`, which the server does send. The screen's own canSeeSelf / canSeeManagerReview read `submittedOn`
//     and reach the same answer, so the UI needs no live-mode branch: it simply has nothing to leak.
//
//  2. THE 360 ROWS CARRY NO RATINGS OR COMMENT, ever — only who was asked and whether they answered. So the aggregate
//     cannot be recomputed in the browser, and the server's own `feedback_summary` is carried on the Review as
//     `serverFeedback`. perfEngines.summaryFor() prefers it and falls back to the local computation in sample mode.
//     Synthesising per-row answers from the aggregate would be inventing data, so it is not done.

import { arr, isObj, str, type Row } from '../../live/wire';
import type { ISODate, Month } from '../../types';
import type {
  ActionItem, CalibrationMove, Cycle, CycleStage, CycleStageKey, FeedbackRequest, Goal, KeyResult, KrUnit, OneNote,
  OneThread, ProgressUpdate, Review, ReviewForm,
} from '../types';
import type { FeedbackSummary } from '../perfEngines';

export type { Row };

const KR_UNITS = new Set<string>(['count', '₹', '%', 'days']);
const STAGE_KEYS = new Set<string>(['goals', 'self', 'manager', 'calibration', 'results']);
const CADENCES = new Set<string>(['weekly', 'fortnightly', 'monthly']);
const AUTHOR_ROLES = new Set<string>(['manager', 'report']);
const ACTION_STATUSES = new Set<string>(['open', 'in_progress', 'done']);

const numOr = (v: unknown, d: number): number => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const date = (v: unknown): ISODate => (str(v) ?? '') as ISODate;
const optNum = (v: unknown): number | undefined => { const n = Number(v); return v === null || v === undefined || !Number.isFinite(n) ? undefined : n; };

const unit = (v: unknown): KrUnit => (KR_UNITS.has(String(v)) ? (String(v) as KrUnit) : 'count');
const stageKey = (v: unknown): CycleStageKey => (STAGE_KEYS.has(String(v)) ? (String(v) as CycleStageKey) : 'goals');

/** Only the whole 1..5 ratings survive, keyed by competency name. */
export function ratingsFromWire(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isObj(v)) return out;
  for (const [k, raw] of Object.entries(v)) {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1 && n <= 5) out[k] = Math.round(n);
  }
  return out;
}

// ───────────────────────────── cycle ─────────────────────────────
export const stageFromWire = (r: Row): CycleStage => ({
  key: stageKey(r.key), label: text(r.label), start: date(r.start), end: date(r.end), blurb: text(r.blurb),
});

export function cycleFromWire(v: unknown): Cycle | null {
  if (!isObj(v) || !v.id) return null;
  return {
    id: String(v.id),
    name: text(v.name),
    periodFrom: date(v.period_from),
    periodTo: date(v.period_to),
    stages: arr(v.stages).map(stageFromWire),
    reminders: arr(v.reminders).map((r) => {
      const entry: Cycle['reminders'][number] = { on: date(r.on), by: text(r.by) };
      const dep = str(r.department_id); if (dep) entry.departmentId = dep;
      return entry;
    }),
  };
}

// ───────────────────────────── goals ─────────────────────────────
export const keyResultFromWire = (r: Row): KeyResult => ({
  id: String(r.id ?? ''), title: text(r.title), unit: unit(r.unit),
  start: numOr(r.start, 0), target: numOr(r.target, 0), current: numOr(r.current, 0), weight: numOr(r.weight, 1),
});

export const progressFromWire = (r: Row): ProgressUpdate => ({
  id: String(r.id ?? ''), krId: String(r.kr_id ?? ''), on: date(r.on), value: numOr(r.value, 0),
  comment: text(r.comment), by: text(r.by),
});

export function goalFromWire(r: Row): Goal {
  const g: Goal = {
    id: String(r.id ?? ''),
    employeeId: String(r.employee_id ?? ''),
    title: text(r.title),
    weight: numOr(r.weight, 1),
    startDate: date(r.start_date),
    dueDate: date(r.due_date),
    keyResults: arr(r.key_results).map(keyResultFromWire),
    updates: arr(r.updates).map(progressFromWire),
  };
  const note = str(r.note); if (note) g.note = note;
  return g;
}

// ───────────────────────────── reviews ─────────────────────────────
/**
 * One form. A form the asking role may not read arrives empty with `visible: false`; this keeps the empty values and
 * the `submittedOn` the server does send, which is all the screen needs to say "waiting on your manager".
 */
export function formFromWire(v: unknown): ReviewForm {
  const r = isObj(v) ? v : {};
  const f: ReviewForm = {
    ratings: ratingsFromWire(r.ratings),
    strengths: text(r.strengths),
    development: text(r.development),
  };
  const overall = optNum(r.overall); if (overall !== undefined) f.overall = overall;
  const sub = str(r.submitted_on); if (sub) f.submittedOn = sub as ISODate;
  return f;
}

/** Who was asked and whether they answered. The server never sends what any one of them said. */
export function feedbackFromWire(r: Row): FeedbackRequest {
  const f: FeedbackRequest = {
    id: String(r.id ?? ''),
    reviewerId: String(r.reviewer_id ?? ''),
    requestedOn: date(r.requested_on),
    status: String(r.status) === 'submitted' ? 'submitted' : 'requested',
  };
  const sub = str(r.submitted_on); if (sub) f.submittedOn = sub as ISODate;
  return f;
}

export const moveFromWire = (r: Row): CalibrationMove => ({
  id: String(r.id ?? ''), from: numOr(r.from, 0), to: numOr(r.to, 0), reason: text(r.reason), by: text(r.by), on: date(r.on),
});

/** The server's anonymous aggregate, which the browser cannot recompute because it never sees the answers. */
export function summaryFromWire(v: unknown): FeedbackSummary | undefined {
  if (!isObj(v)) return undefined;
  return {
    requested: numOr(v.requested, 0),
    responded: numOr(v.responded, 0),
    visible: !!v.visible,
    remaining: numOr(v.remaining, 0),
    averages: arr(v.averages).map((a) => ({ competency: text(a.competency), average: numOr(a.average, 0) })),
    comments: Array.isArray(v.comments) ? v.comments.filter((c): c is string => typeof c === 'string') : [],
  };
}

export function reviewFromWire(r: Row): Review {
  const review: Review = {
    id: String(r.id ?? ''),
    employeeId: String(r.employee_id ?? ''),
    managerId: String(r.manager_id ?? ''),
    self: formFromWire(r.self),
    manager: formFromWire(r.manager),
    feedback: arr(r.feedback).map(feedbackFromWire),
    moves: arr(r.moves).map(moveFromWire),
  };
  const summary = summaryFromWire(r.feedback_summary);
  if (summary) review.serverFeedback = summary;
  return review;
}

// ───────────────────────────── 1:1s ─────────────────────────────
export const noteFromWire = (r: Row): OneNote => ({
  id: String(r.id ?? ''), on: date(r.on), text: text(r.text),
  authorRole: (AUTHOR_ROLES.has(String(r.author_role)) ? String(r.author_role) : 'manager') as OneNote['authorRole'],
  private: !!r.private,
});

export function actionFromWire(r: Row): ActionItem {
  const a: ActionItem = {
    id: String(r.id ?? ''),
    text: text(r.text),
    owner: (AUTHOR_ROLES.has(String(r.owner)) ? String(r.owner) : 'report') as ActionItem['owner'],
    status: (ACTION_STATUSES.has(String(r.status)) ? String(r.status) : 'open') as ActionItem['status'],
    createdOn: date(r.created_on),
  };
  const due = str(r.due); if (due) a.due = due as ISODate;
  return a;
}

export function threadFromWire(r: Row): OneThread {
  const t: OneThread = {
    id: String(r.id ?? ''),
    managerId: String(r.manager_id ?? ''),
    reportId: String(r.report_id ?? ''),
    cadence: (CADENCES.has(String(r.cadence)) ? String(r.cadence) : 'fortnightly') as OneThread['cadence'],
    notes: arr(r.notes).map(noteFromWire),
    actions: arr(r.actions).map(actionFromWire),
  };
  const next = str(r.next_on); if (next) t.nextOn = next as ISODate;
  // How many notes this role may not read. The screen shows the count without the content.
  const hidden = numOr(r.hidden_notes, 0); if (hidden) t.hiddenNotes = hidden;
  return t;
}

// ───────────────────────────── bootstrap ─────────────────────────────
export interface PerformanceLogEntry { id: string; at: string; by: string; action: string; detail?: string }
export function logFromWire(r: Row): PerformanceLogEntry {
  const e: PerformanceLogEntry = { id: String(r.id ?? ''), at: str(r.at) ?? '', by: text(r.by), action: text(r.action) };
  const d = str(r.detail); if (d) e.detail = d;
  return e;
}

export type PerfRole = 'hr' | 'manager' | 'employee';

export interface PerformanceBootstrap {
  cycle: Cycle | null;
  goals: Goal[];
  reviews: Review[];
  threads: OneThread[];
  role: PerfRole;
  log: PerformanceLogEntry[];
  today?: ISODate;
}
export function performanceBootstrapFromWire(data: Row): PerformanceBootstrap {
  const role = String(data.role);
  return {
    cycle: cycleFromWire(data.cycle),
    goals: arr(data.goals).map(goalFromWire),
    reviews: arr(data.reviews).map(reviewFromWire),
    threads: arr(data.threads).map(threadFromWire),
    role: (role === 'manager' || role === 'employee' ? role : 'hr') as PerfRole,
    log: arr(data.log).map(logFromWire),
    today: str(data.today) as ISODate | undefined,
  };
}

// ───────────────────────────── request bodies ─────────────────────────────
export const cycleDatesBody = (stages: { key: string; start: ISODate; end: ISODate }[]): Row =>
  ({ stages: stages.map((s) => ({ key: s.key, start: s.start, end: s.end })) });

export const remindBody = (departmentId?: string): Row => (departmentId ? { department_id: departmentId } : {});

export interface GoalBodyInput {
  id?: string;
  employeeId: string;
  title: string;
  weight: number;
  startDate: ISODate;
  dueDate: ISODate;
  note?: string;
  keyResults: KeyResult[];
}
export const goalBody = (g: GoalBodyInput): Row => ({
  ...(g.id ? { id: g.id } : {}),
  employee_id: g.employeeId,
  title: g.title,
  weight: g.weight,
  start_date: g.startDate,
  due_date: g.dueDate,
  ...(g.note?.trim() ? { note: g.note.trim() } : {}),
  key_results: g.keyResults.map((k) => ({
    // A key result the form has just added carries a local id that the server has never seen; sending it would be
    // asking the server to update a row that does not exist. Only an id that came FROM the server is sent back.
    ...(isServerId(k.id) ? { id: k.id } : {}),
    title: k.title, unit: k.unit, start: k.start, target: k.target, current: k.current, weight: k.weight,
  })),
});

/** The dashboard mints local ids like `kr_7`; the server's are uuids. Only the latter mean "update this row". */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isServerId = (id: unknown): boolean => typeof id === 'string' && UUID.test(id);

export const progressBody = (krId: string, value: number, comment: string): Row =>
  ({ kr_id: krId, value, comment });

export const draftBody = (
  which: 'self' | 'manager', role: PerfRole,
  patch: { ratings?: Record<string, number>; strengths?: string; development?: string; overall?: number },
): Row => ({
  which, role,
  ...(patch.ratings ? { ratings: patch.ratings } : {}),
  ...(patch.strengths !== undefined ? { strengths: patch.strengths } : {}),
  ...(patch.development !== undefined ? { development: patch.development } : {}),
  ...(patch.overall !== undefined ? { overall: patch.overall } : {}),
});

export const submitBody = (which: 'self' | 'manager', role: PerfRole): Row => ({ which, role });
export const feedbackRequestBody = (reviewerIds: string[]): Row => ({ reviewer_ids: reviewerIds });
export const feedbackAnswerBody = (ratings: Record<string, number>, comment: string): Row =>
  ({ ratings, ...(comment.trim() ? { comment: comment.trim() } : {}) });
export const calibrateBody = (to: number, reason: string): Row => ({ to, reason });

export const threadBody = (managerId: string, reportId: string, cadence: string): Row =>
  ({ manager_id: managerId, report_id: reportId, cadence });
export const noteBody = (authorRole: string, text: string, isPrivate: boolean): Row =>
  ({ author_role: authorRole, text, ...(isPrivate ? { private: true } : {}) });
export const actionBody = (input: { text: string; owner: string; due?: ISODate }): Row =>
  ({ text: input.text, owner: input.owner, ...(input.due ? { due: input.due } : {}) });
export const actionStatusBody = (status: string): Row => ({ status });
export const nextOnBody = (date: ISODate): Row => ({ date });
