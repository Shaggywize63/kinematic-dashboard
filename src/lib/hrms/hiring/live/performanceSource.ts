'use client';
// Live data source for the PERFORMANCE slice of the Talent area (phase 14). Sample mode never touches this file: the
// hiring store only calls in when the core HRMS source is 'live' (the same `kinematic_hrms_source` switch, read through
// live/store.ts).
//
// In live mode the cycle, goals, reviews and 1:1 threads are loaded from GET /performance/bootstrap and held in memory
// only, never in browser storage — a review is the most private thing in this product.
//
// THE ROLE IS PART OF THE READ. The server redacts its answer for the role that asked, so changing the role on the
// performance page is not a filter over data already held: it is a RELOAD. setPerfRole() below triggers one, and the
// data in memory always belongs to the role in `role`.
//
// Unlike Talent nothing is seeded, so this slice starts with the cycle skeleton and no goals or reviews, on purpose.

import { useSyncExternalStore } from 'react';
import { getStatus, isLiveReady, subscribeLive, type Source as LiveSource } from '../../live/store';
import { HrmsApiError } from '../../live/client';
import { performanceApi } from './performanceClient';
import {
  actionBody, actionStatusBody, calibrateBody, cycleDatesBody, draftBody, feedbackAnswerBody, feedbackRequestBody,
  goalBody, nextOnBody, noteBody, progressBody, remindBody, submitBody, threadBody,
  type GoalBodyInput, type PerfRole, type PerformanceLogEntry,
} from './performanceWire';
import type { ISODate } from '../../types';
import type { Cycle, Goal, OneThread, Review } from '../types';

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export type PerformancePhase = 'idle' | 'loading' | 'ok' | 'not_ready' | 'error';
export interface PerformanceLiveStatus { source: LiveSource; phase: PerformancePhase; message: string; role: PerfRole }

/** Just the performance slice of the area store — recruitment and planning are handled elsewhere. */
export interface PerformanceState {
  cycle: Cycle | null;
  goals: Goal[];
  reviews: Review[];
  threads: OneThread[];
  log: PerformanceLogEntry[];
}

const EMPTY: PerformanceState = { cycle: null, goals: [], reviews: [], threads: [], log: [] };
const SAMPLE_STATUS: PerformanceLiveStatus = { source: 'sample', phase: 'idle', message: '', role: 'hr' };

let live: PerformanceState | null = null;
let liveToday: ISODate | null = null;
let phase: PerformancePhase = 'idle';
let message = '';
let role: PerfRole = 'hr';
let statusSnap: PerformanceLiveStatus = SAMPLE_STATUS;

const listeners = new Set<() => void>();
const emit = (): void => { listeners.forEach((l) => l()); };
const subscribe = (l: () => void): (() => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

const asError = (e: unknown): HrmsApiError => (e instanceof HrmsApiError ? e : new HrmsApiError(e instanceof Error && e.message ? e.message : 'Request failed', 0));
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

function refreshStatusSnapshot(): void {
  const source = getStatus().source;
  if (statusSnap.source !== source || statusSnap.phase !== phase || statusSnap.message !== message || statusSnap.role !== role) {
    statusSnap = { source, phase, message, role };
  }
}
function setPhase(next: PerformancePhase, msg = ''): void { phase = next; message = msg; refreshStatusSnapshot(); emit(); }

// ───────────────────────────── reads ─────────────────────────────
export const getLivePerformance = (): PerformanceState => live ?? EMPTY;
/** The server's today (India) in live mode; null before the first load. */
export const getLivePerformanceToday = (): ISODate | null => liveToday;
export const getPerfRole = (): PerfRole => role;
function getStatusSnapshot(): PerformanceLiveStatus { refreshStatusSnapshot(); return statusSnap; }

export function useLivePerformanceSnapshot(): PerformanceState {
  return useSyncExternalStore(subscribe, getLivePerformance, () => EMPTY);
}
export function useLivePerformanceStatus(): PerformanceLiveStatus {
  return useSyncExternalStore(subscribe, getStatusSnapshot, () => SAMPLE_STATUS);
}

// ───────────────────────────── applying answers ─────────────────────────────
let writeSeq = 0;
const current = (): PerformanceState => (live
  ? { cycle: live.cycle, goals: live.goals.slice(), reviews: live.reviews.slice(), threads: live.threads.slice(), log: live.log }
  : { cycle: null, goals: [], reviews: [], threads: [], log: [] });
function commit(next: PerformanceState): void { live = next; writeSeq += 1; setPhase('ok'); scheduleRefresh(); }

function applyCycle(cycle: Cycle | null): void { const n = current(); n.cycle = cycle ?? n.cycle; commit(n); }
function applyGoal(goal: Goal): void {
  const n = current();
  const i = n.goals.findIndex((g) => g.id === goal.id);
  if (i === -1) n.goals.push(goal); else n.goals[i] = goal;
  commit(n);
}
function applyDeletedGoal(id: string): void { const n = current(); n.goals = n.goals.filter((g) => g.id !== id); commit(n); }
function applyReview(review: Review): void {
  const n = current();
  const i = n.reviews.findIndex((r) => r.id === review.id);
  if (i === -1) n.reviews.push(review); else n.reviews[i] = review;
  commit(n);
}
function applyThread(thread: OneThread): void {
  const n = current();
  const i = n.threads.findIndex((t) => t.id === thread.id);
  if (i === -1) n.threads.push(thread); else n.threads[i] = thread;
  commit(n);
}

// ───────────────────────────── loading ─────────────────────────────
let loading = false;
let loadedInputsVersion = -1;
let loadedRole: PerfRole | null = null;

async function loadPerformance(): Promise<void> {
  const background = phase === 'ok' && live !== null && loadedRole === role;
  if (!background) setPhase('loading');
  const seq = writeSeq;
  const asked = role;
  try {
    const data = await performanceApi.bootstrap(asked);
    if (getStatus().source !== 'live') return;
    if (asked !== role) return;                   // the role changed while this read was in flight
    if (background && seq !== writeSeq) return;   // an answer since this read started is newer: keep it
    liveToday = data.today ?? null;
    live = { cycle: data.cycle, goals: data.goals, reviews: data.reviews, threads: data.threads, log: data.log };
    loadedRole = asked;
    setPhase('ok');
  } catch (e) {
    if (background) return;
    const err = asError(e);
    live = null;
    loadedRole = null;
    setPhase(err.notReady ? 'not_ready' : 'error', err.message);
  }
}

function maybeLoad(force = false): void {
  const st = getStatus();
  if (st.source !== 'live' || st.phase !== 'ready') return;
  if (!force && (loading || (loadedInputsVersion === st.inputsVersion && loadedRole === role))) return;
  loadedInputsVersion = st.inputsVersion;
  loading = true;
  void loadPerformance().finally(() => { loading = false; });
}

/**
 * Look as HR, as the manager or as the employee. This is a RELOAD, not a filter: what each role may read is decided on
 * the server, and the data in memory belongs to one role at a time.
 */
export function setPerfRole(next: PerfRole): void {
  if (role === next) return;
  role = next;
  refreshStatusSnapshot();
  emit();
  maybeLoad(true);
}

/** After a change, re-read in the background (once things settle) to pick up the server's activity log. */
const REFRESH_DELAY_MS = 800;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleRefresh(): void {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    if (getStatus().source !== 'live' || phase !== 'ok' || loading) return;
    loading = true;
    void loadPerformance().finally(() => { loading = false; });
  }, REFRESH_DELAY_MS);
}

/** Called by the Performance page on mount (and when the core source / readiness changes). Idempotent. */
export const ensurePerformanceLoaded = (): void => maybeLoad();
/** The page's "Try again" after a not-ready or error. */
export const reloadPerformance = (): void => maybeLoad(true);

subscribeLive(() => {
  const st = getStatus();
  if (st.source !== 'live') {
    if (live !== null || phase !== 'idle') {
      live = null; liveToday = null; loadedInputsVersion = -1; loadedRole = null;
      if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null; }
      setPhase('idle');
    } else { refreshStatusSnapshot(); emit(); }
    return;
  }
  refreshStatusSnapshot();
  maybeLoad();
});

// ───────────────────────────── commands ─────────────────────────────
function blocked(): string | null {
  if (!isLiveReady()) return 'The HRMS data has not loaded from the server.';
  if (phase !== 'ok') return message || 'The performance data has not loaded from the server.';
  return null;
}

// ── cycle ──
export async function liveSaveCycleDates(stages: { key: string; start: ISODate; end: ISODate }[]): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyCycle(await performanceApi.saveCycleDates(cycleDatesBody(stages))); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveLogReminder(departmentId?: string): Promise<void> {
  if (blocked()) return;
  try { applyCycle(await performanceApi.remind(remindBody(departmentId))); }
  catch { /* a reminder is a note that one was meant to go out; never block the reader on it */ }
}

// ── goals ──
export async function liveSaveGoal(input: GoalBodyInput): Promise<Result<{ id: string }>> {
  const b = blocked(); if (b) return fail(b);
  try { const g = await performanceApi.saveGoal(goalBody(input)); applyGoal(g); return { ok: true, id: g.id }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveDeleteGoal(id: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { const r = await performanceApi.deleteGoal(id); if (r.deleted) applyDeletedGoal(id); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveAddProgress(goalId: string, krId: string, value: number, comment: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyGoal(await performanceApi.addProgress(goalId, progressBody(krId, value, comment))); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

// ── reviews ──
export async function liveSaveReviewDraft(
  reviewId: string, which: 'self' | 'manager', asRole: PerfRole,
  patch: { ratings?: Record<string, number>; strengths?: string; development?: string; overall?: number },
): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyReview(await performanceApi.saveDraft(reviewId, draftBody(which, asRole, patch))); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveSubmitReview(reviewId: string, which: 'self' | 'manager', asRole: PerfRole): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyReview(await performanceApi.submitReview(reviewId, submitBody(which, asRole))); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveRequestFeedback(reviewId: string, reviewerIds: string[]): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyReview(await performanceApi.requestFeedback(reviewId, feedbackRequestBody(reviewerIds), role)); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveRespondFeedback(reviewId: string, requestId: string, ratings: Record<string, number>, comment: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyReview(await performanceApi.respondFeedback(reviewId, requestId, feedbackAnswerBody(ratings, comment), role)); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveMoveRating(reviewId: string, to: number, reason: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyReview(await performanceApi.calibrate(reviewId, calibrateBody(to, reason), role)); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

// ── 1:1s ──
export async function liveStartThread(managerId: string, reportId: string, cadence: string): Promise<Result<{ id: string }>> {
  const b = blocked(); if (b) return fail(b);
  try { const t = await performanceApi.startThread(threadBody(managerId, reportId, cadence), role); applyThread(t); return { ok: true, id: t.id }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveAddNote(threadId: string, authorRole: string, text: string, isPrivate: boolean): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyThread(await performanceApi.addNote(threadId, noteBody(authorRole, text, isPrivate), role)); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveAddAction(threadId: string, input: { text: string; owner: string; due?: ISODate }): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyThread(await performanceApi.addAction(threadId, actionBody(input), role)); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveSetActionStatus(threadId: string, actionId: string, status: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyThread(await performanceApi.setActionStatus(threadId, actionId, actionStatusBody(status), role)); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveSetNextOn(threadId: string, date: ISODate): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyThread(await performanceApi.setNextOn(threadId, nextOnBody(date), role)); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}
