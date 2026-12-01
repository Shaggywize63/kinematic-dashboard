'use client';
// Live data source for the RECRUITMENT slice of the Talent area (phase 13). Sample mode never touches this file: the
// hiring store only calls in when the core HRMS source is 'live' (the same `kinematic_hrms_source` switch, read through
// live/store.ts).
//
// In live mode the openings and candidates are loaded from GET /recruitment/bootstrap and held in memory only, never in
// browser storage — a candidate's name, email and expected pay do not belong in a browser. Every action is a server
// call whose answer (an opening, a candidate) is applied here. The server also writes the activity log, so after a
// change the data is re-read in the background. The first load shows the page's loading state; a reload while data is on
// screen runs in the background and never overwrites a newer answer.
//
// Unlike Talent there is nothing seeded to read: this slice starts EMPTY in live mode, on purpose, and the page says so.

import { useSyncExternalStore } from 'react';
import { getStatus, isLiveReady, subscribeLive, type Source as LiveSource } from '../../live/store';
import { HrmsApiError } from '../../live/client';
import { recruitmentApi } from './recruitmentClient';
import {
  candidateBody, convertBody, decideOfferBody, decideOpeningBody, holdBody, moveBody, notesBody, offerBody,
  openingBody, resumeBody, scorecardBody, submitBody,
  type CandidateBodyInput, type OpeningBodyInput, type PlanRoom, type RecruitmentLogEntry,
} from './recruitmentWire';
import type { ISODate } from '../../types';
import type { Candidate, CompetencyRating, Opening, RejectCode, Stage } from '../types';

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export type RecruitmentPhase = 'idle' | 'loading' | 'ok' | 'not_ready' | 'error';
export interface RecruitmentLiveStatus { source: LiveSource; phase: RecruitmentPhase; message: string }

/** Just the recruitment slice of the area store — planning and performance are not the server's in this phase. */
export interface RecruitmentState { openings: Opening[]; candidates: Candidate[]; log: RecruitmentLogEntry[] }

const EMPTY: RecruitmentState = { openings: [], candidates: [], log: [] };
const SAMPLE_STATUS: RecruitmentLiveStatus = { source: 'sample', phase: 'idle', message: '' };

let live: RecruitmentState | null = null;
let liveToday: ISODate | null = null;
let phase: RecruitmentPhase = 'idle';
let message = '';
let statusSnap: RecruitmentLiveStatus = SAMPLE_STATUS;

const listeners = new Set<() => void>();
const emit = (): void => { listeners.forEach((l) => l()); };
const subscribe = (l: () => void): (() => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

const asError = (e: unknown): HrmsApiError => (e instanceof HrmsApiError ? e : new HrmsApiError(e instanceof Error && e.message ? e.message : 'Request failed', 0));
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

function refreshStatusSnapshot(): void {
  const source = getStatus().source;
  if (statusSnap.source !== source || statusSnap.phase !== phase || statusSnap.message !== message) statusSnap = { source, phase, message };
}
function setPhase(next: RecruitmentPhase, msg = ''): void { phase = next; message = msg; refreshStatusSnapshot(); emit(); }

// ───────────────────────────── reads ─────────────────────────────
export const getLiveRecruitment = (): RecruitmentState => live ?? EMPTY;
/** The server's today (India) in live mode; null before the first load. */
export const getLiveRecruitmentToday = (): ISODate | null => liveToday;
function getStatusSnapshot(): RecruitmentLiveStatus { refreshStatusSnapshot(); return statusSnap; }

export function useLiveRecruitmentSnapshot(): RecruitmentState {
  return useSyncExternalStore(subscribe, getLiveRecruitment, () => EMPTY);
}
export function useLiveRecruitmentStatus(): RecruitmentLiveStatus {
  return useSyncExternalStore(subscribe, getStatusSnapshot, () => SAMPLE_STATUS);
}

// ───────────────────────────── applying answers ─────────────────────────────
let writeSeq = 0;
const current = (): RecruitmentState => (live
  ? { openings: live.openings.slice(), candidates: live.candidates.slice(), log: live.log }
  : { openings: [], candidates: [], log: [] });
function commit(next: RecruitmentState): void { live = next; writeSeq += 1; setPhase('ok'); scheduleRefresh(); }

function putOpening(n: RecruitmentState, opening: Opening): void {
  const i = n.openings.findIndex((o) => o.id === opening.id);
  if (i === -1) n.openings.push(opening); else n.openings[i] = opening;
}
function putCandidate(n: RecruitmentState, candidate: Candidate): void {
  const i = n.candidates.findIndex((c) => c.id === candidate.id);
  if (i === -1) n.candidates.push(candidate); else n.candidates[i] = candidate;
}

function applyOpening(opening: Opening): void { const n = current(); putOpening(n, opening); commit(n); }
function applyCandidate(candidate: Candidate): void { const n = current(); putCandidate(n, candidate); commit(n); }
function applyDeletedOpening(id: string): void {
  const n = current();
  n.openings = n.openings.filter((o) => o.id !== id);
  commit(n);
}

// ───────────────────────────── loading ─────────────────────────────
let loading = false;
let loadedInputsVersion = -1;

async function loadRecruitment(): Promise<void> {
  const background = phase === 'ok' && live !== null;
  if (!background) setPhase('loading');
  const seq = writeSeq;
  try {
    const data = await recruitmentApi.bootstrap();
    if (getStatus().source !== 'live') return;
    if (background && seq !== writeSeq) return;   // an answer since this read started is newer: keep it
    liveToday = data.today ?? null;
    live = { openings: data.openings, candidates: data.candidates, log: data.log };
    setPhase('ok');
  } catch (e) {
    if (background) return;
    const err = asError(e);
    live = null;
    setPhase(err.notReady ? 'not_ready' : 'error', err.message);
  }
}

function maybeLoad(force = false): void {
  const st = getStatus();
  if (st.source !== 'live' || st.phase !== 'ready') return;
  if (!force && (loading || loadedInputsVersion === st.inputsVersion)) return;
  loadedInputsVersion = st.inputsVersion;
  loading = true;
  void loadRecruitment().finally(() => { loading = false; });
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
    void loadRecruitment().finally(() => { loading = false; });
  }, REFRESH_DELAY_MS);
}

/** Called by the Recruitment page on mount (and when the core source / readiness changes). Idempotent. */
export const ensureRecruitmentLoaded = (): void => maybeLoad();
/** The page's "Try again" after a not-ready or error. */
export const reloadRecruitment = (): void => maybeLoad(true);

subscribeLive(() => {
  const st = getStatus();
  if (st.source !== 'live') {
    if (live !== null || phase !== 'idle') {
      live = null; liveToday = null; loadedInputsVersion = -1;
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
  if (phase !== 'ok') return message || 'The recruitment data has not loaded from the server.';
  return null;
}

// ── openings ──
export async function liveSaveOpening(input: OpeningBodyInput, plan?: PlanRoom): Promise<Result<{ id: string }>> {
  const b = blocked(); if (b) return fail(b);
  try {
    const opening = await recruitmentApi.saveOpening(openingBody(input, plan));
    applyOpening(opening);
    return { ok: true, id: opening.id };
  } catch (e) { return fail(asError(e).message); }
}

export async function liveDeleteOpening(id: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { const r = await recruitmentApi.deleteOpening(id); if (r.deleted) applyDeletedOpening(id); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveSubmitOpening(id: string, note?: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyOpening(await recruitmentApi.submitOpening(id, submitBody(note))); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveDecideOpening(id: string, decision: 'approve' | 'reject', note: string, plan?: PlanRoom): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyOpening(await recruitmentApi.decideOpening(id, decideOpeningBody(decision, note, plan))); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveHoldOpening(id: string, reason: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyOpening(await recruitmentApi.holdOpening(id, holdBody(reason))); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveResumeOpening(id: string, plan?: PlanRoom): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyOpening(await recruitmentApi.resumeOpening(id, resumeBody(plan))); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

// ── candidates ──
export async function liveAddCandidate(input: CandidateBodyInput): Promise<Result<{ id: string }>> {
  const b = blocked(); if (b) return fail(b);
  try {
    const candidate = await recruitmentApi.addCandidate(candidateBody(input));
    applyCandidate(candidate);
    return { ok: true, id: candidate.id };
  } catch (e) { return fail(asError(e).message); }
}

export async function liveMoveCandidate(id: string, to: Stage, reason?: RejectCode, note?: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyCandidate(await recruitmentApi.moveCandidate(id, moveBody(to, reason, note))); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveSetCandidateNotes(id: string, notes: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyCandidate(await recruitmentApi.setNotes(id, notesBody(notes))); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveAddScorecard(
  candidateId: string,
  input: { round: string; interviewerId: string; ratings: CompetencyRating[]; summary?: string },
): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyCandidate(await recruitmentApi.addScorecard(candidateId, scorecardBody(input))); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveRemoveScorecard(candidateId: string, scorecardId: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyCandidate(await recruitmentApi.removeScorecard(candidateId, scorecardId)); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

// ── offers ──
/** Saving an offer can answer with band warnings; they are shown, never treated as a refusal. */
export async function liveSaveOffer(candidateId: string, input: { ctc: number; joiningDate: ISODate; structureId: string }): Promise<Result<{ warnings: string[] }>> {
  const b = blocked(); if (b) return fail(b);
  try {
    const saved = await recruitmentApi.saveOffer(candidateId, offerBody(input));
    applyCandidate(saved.candidate);
    return { ok: true, warnings: saved.warnings };
  } catch (e) { return fail(asError(e).message); }
}

export async function liveExtendOffer(candidateId: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyCandidate(await recruitmentApi.extendOffer(candidateId)); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveDecideOffer(candidateId: string, decision: 'accepted' | 'declined'): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyCandidate(await recruitmentApi.decideOffer(candidateId, decideOfferBody(decision))); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

// ── conversion ──
/**
 * Records a hire against the candidate and fills the seat. The EMPLOYEE is created by the caller first, through the
 * lifecycle path, which is the one way into the employee tables; this call is given the employee it made.
 */
export async function liveConvertCandidate(candidateId: string, employeeId: string, dob: ISODate, gender: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try {
    const r = await recruitmentApi.convert(candidateId, convertBody(employeeId, dob, gender));
    const n = current();
    putCandidate(n, r.candidate);
    putOpening(n, r.opening);
    commit(n);
    return { ok: true };
  } catch (e) { return fail(asError(e).message); }
}
