'use client';
// Live data source for the WAGE ACCESS slice of the workforce area (phase 17). Sample mode never touches this file:
// the workforce store only calls in when the core HRMS source is 'live' (the same `kinematic_hrms_source` switch,
// read through live/store.ts).
//
// In live mode the policy, the requests, every person's STANDING and the summary are loaded from
// GET /wage/bootstrap and held in memory only, never in browser storage — one person's pay and what they have
// borrowed against it do not belong in a browser. Every action is a server call whose answer is applied here.
//
// WHY THE STANDINGS ARE RE-READ AFTER EVERY CHANGE. How much a person may draw moves whenever anything moves: an
// approval lowers what is left, a cancellation gives a request slot back, a new loan eats into it. The server works
// that figure out and an approval is measured against the server's, so after any change the whole bootstrap is read
// again rather than the browser adjusting the numbers itself and being subtly wrong.
//
// The requests start EMPTY in live mode, on purpose — a request is a real person asking for their own money. The
// policy is the server's, created once from the product's own defaults.

import { useSyncExternalStore } from 'react';
import { getStatus, isLiveReady, subscribeLive, type Source as LiveSource } from '../../live/store';
import { HrmsApiError } from '../../live/client';
import { wageApi } from './wageClient';
import {
  approveBody, declineBody, policyBody, requestBody,
  type WageLogEntry,
} from './wageWire';
import type { WagePolicy, WageRequest } from '../types';
import type { WageStanding, WageSummary } from '../wageEngine';
import { DEFAULT_POLICY } from '../wageEngine';

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export type WagePhase = 'idle' | 'loading' | 'ok' | 'not_ready' | 'error';
export interface WageLiveStatus { source: LiveSource; phase: WagePhase; message: string }

/** Just the wage slice, plus the figures the server worked out: a standing per person, and the summary. */
export interface WageState {
  policy: WagePolicy;
  requests: WageRequest[];
  standings: Map<string, WageStanding>;
  summary: WageSummary | null;
  log: WageLogEntry[];
}

const EMPTY_SUMMARY = null;
const EMPTY: WageState = {
  policy: { ...DEFAULT_POLICY, eligibleTypes: [...DEFAULT_POLICY.eligibleTypes] },
  requests: [], standings: new Map(), summary: EMPTY_SUMMARY, log: [],
};
const SAMPLE_STATUS: WageLiveStatus = { source: 'sample', phase: 'idle', message: '' };

let live: WageState | null = null;
let liveToday: string | null = null;
let phase: WagePhase = 'idle';
let message = '';
let statusSnap: WageLiveStatus = SAMPLE_STATUS;

const listeners = new Set<() => void>();
const emit = (): void => { listeners.forEach((l) => l()); };
const subscribe = (l: () => void): (() => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

const asError = (e: unknown): HrmsApiError => (e instanceof HrmsApiError ? e : new HrmsApiError(e instanceof Error && e.message ? e.message : 'Request failed', 0));
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

function refreshStatusSnapshot(): void {
  const source = getStatus().source;
  if (statusSnap.source !== source || statusSnap.phase !== phase || statusSnap.message !== message) statusSnap = { source, phase, message };
}
function setPhase(next: WagePhase, msg = ''): void { phase = next; message = msg; refreshStatusSnapshot(); emit(); }

// ───────────────────────────── reads ─────────────────────────────
export const getLiveWage = (): WageState => live ?? EMPTY;
/** The server's today (India) in live mode; null before the first load. */
export const getLiveWageToday = (): string | null => liveToday;
function getStatusSnapshot(): WageLiveStatus { refreshStatusSnapshot(); return statusSnap; }

export function useLiveWageSnapshot(): WageState {
  return useSyncExternalStore(subscribe, getLiveWage, () => EMPTY);
}
export function useLiveWageStatus(): WageLiveStatus {
  return useSyncExternalStore(subscribe, getStatusSnapshot, () => SAMPLE_STATUS);
}

// ───────────────────────────── loading ─────────────────────────────
let writeSeq = 0;
let loading = false;
let loadedInputsVersion = -1;

async function loadWage(background = false): Promise<void> {
  if (!background) setPhase('loading');
  const seq = writeSeq;
  try {
    const data = await wageApi.bootstrap();
    if (getStatus().source !== 'live') return;
    if (background && seq !== writeSeq) return;   // an answer since this read started is newer: keep it
    liveToday = data.today ?? null;
    live = {
      policy: data.policy,
      requests: data.requests,
      standings: new Map(data.standings.map((s) => [s.employeeId, s])),
      summary: data.summary,
      log: data.log,
    };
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
  void loadWage().finally(() => { loading = false; });
}

/**
 * After a change, read the WHOLE bootstrap again, because every standing and the summary may have moved. Awaited by
 * the actions, so a screen that awaits an action sees the new figures rather than the old ones for a moment.
 */
async function reread(): Promise<void> {
  writeSeq += 1;
  if (getStatus().source !== 'live') return;
  loading = true;
  try { await loadWage(live !== null); } finally { loading = false; }
}

/** Called by the Wage access page on mount (and when the core source / readiness changes). Idempotent. */
export const ensureWageLoaded = (): void => maybeLoad();
/** The page's "Try again" after a not-ready or error. */
export const reloadWage = (): void => maybeLoad(true);

subscribeLive(() => {
  const st = getStatus();
  if (st.source !== 'live') {
    if (live !== null || phase !== 'idle') {
      live = null; liveToday = null; loadedInputsVersion = -1;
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
  if (phase !== 'ok') return message || 'The wage access data has not loaded from the server.';
  return null;
}

export async function liveSavePolicy(p: WagePolicy): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { await wageApi.savePolicy(policyBody(p)); await reread(); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveSubmitRequest(employeeId: string, amount: number, note?: string): Promise<Result<{ id: string }>> {
  const b = blocked(); if (b) return fail(b);
  try {
    const r = await wageApi.submitRequest(requestBody(employeeId, amount, note));
    await reread();
    return { ok: true, id: r.id };
  } catch (e) { return fail(asError(e).message); }
}

export async function liveCancelRequest(id: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { await wageApi.cancelRequest(id); await reread(); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveDeclineRequest(id: string, reason: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { await wageApi.declineRequest(id, declineBody(reason)); await reread(); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

/** Approving creates the core advance. The answer names it, so a screen can say what was created. */
export async function liveApproveRequest(id: string, remark?: string): Promise<Result<{ loanId: string | null }>> {
  const b = blocked(); if (b) return fail(b);
  try {
    const res = await wageApi.approveRequest(id, approveBody(remark));
    await reread();
    return { ok: true, loanId: res.loanId };
  } catch (e) { return fail(asError(e).message); }
}
