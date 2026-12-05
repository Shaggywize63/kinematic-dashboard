'use client';
// Live data source for the VERIFIED ONBOARDING slice of the workforce area (phase 18). Sample mode never touches
// this file: the workforce store only calls in when the core HRMS source is 'live' (the same
// `kinematic_hrms_source` switch, read through live/store.ts).
//
// HELD IN MEMORY ONLY, NEVER IN BROWSER STORAGE. These are a joiner's identity documents — PAN, Aadhaar, bank
// account — before they have even started. The server masks every one of them, and what it does send is still not
// something to leave in localStorage on a shared laptop.
//
// CLEARING A PERSON IS THE SERVER'S WRITE, not the browser's. In sample mode `clearToJoin` calls `updateEmployee`
// locally with the real PAN and account number. In live mode the browser does not have them — it was sent
// `pan_masked` and `bank_account_masked` — so it asks the server to clear, and the server writes the verified
// details onto the employee record from the sealed values it holds. Anything else would write a mask onto a payroll
// record.
//
// AFTER EVERY CHANGE THE WHOLE BOOTSTRAP IS READ AGAIN. A check can change the case's readiness, its Aadhaar last
// four, the bank name it resolved and the log; clearing writes to the employee record too. The server works all of
// that out, so the browser re-reads rather than patching its copy and being subtly wrong.

import { useSyncExternalStore } from 'react';
import { getStatus, isLiveReady, subscribeLive, type Source as LiveSource } from '../../live/store';
import { HrmsApiError } from '../../live/client';
import { verifyApi } from './verifyClient';
import { acceptBody, correctionBody, runBody, type LiveVerifyCase, type VerifyBootstrap, type VerifyProvider } from './verifyWire';
import type { StepKey, VerifyInputs } from '../types';

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export type VerifyPhase = 'idle' | 'loading' | 'ok' | 'not_ready' | 'error';
export interface VerifyLiveStatus { source: LiveSource; phase: VerifyPhase; message: string }

export interface VerifyState {
  cases: LiveVerifyCase[];
  log: VerifyBootstrap['log'];
  provider: VerifyProvider;
  /** The server's own sentence about what is and is not real, or null once a live vendor is wired in. */
  simulationNotice: string | null;
}

const EMPTY: VerifyState = {
  cases: [],
  log: [],
  provider: { id: 'simulation', label: 'Simulation', live: false },
  simulationNotice: null,
};
const SAMPLE_STATUS: VerifyLiveStatus = { source: 'sample', phase: 'idle', message: '' };

let live: VerifyState | null = null;
let liveToday: string | null = null;
let phase: VerifyPhase = 'idle';
let message = '';
let statusSnap: VerifyLiveStatus = SAMPLE_STATUS;

const listeners = new Set<() => void>();
const emit = (): void => { listeners.forEach((l) => l()); };
const subscribe = (l: () => void): (() => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

const asError = (e: unknown): HrmsApiError => (e instanceof HrmsApiError ? e : new HrmsApiError(e instanceof Error && e.message ? e.message : 'Request failed', 0));
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

function refreshStatusSnapshot(): void {
  const source = getStatus().source;
  if (statusSnap.source !== source || statusSnap.phase !== phase || statusSnap.message !== message) statusSnap = { source, phase, message };
}
function setPhase(next: VerifyPhase, msg = ''): void { phase = next; message = msg; refreshStatusSnapshot(); emit(); }

// ───────────────────────────── reads ─────────────────────────────
export const getLiveVerify = (): VerifyState => live ?? EMPTY;
/** The server's today (India) in live mode; null before the first load. */
export const getLiveVerifyToday = (): string | null => liveToday;
function getStatusSnapshot(): VerifyLiveStatus { refreshStatusSnapshot(); return statusSnap; }

export function useLiveVerifySnapshot(): VerifyState {
  return useSyncExternalStore(subscribe, getLiveVerify, () => EMPTY);
}
export function useLiveVerifyStatus(): VerifyLiveStatus {
  return useSyncExternalStore(subscribe, getStatusSnapshot, () => SAMPLE_STATUS);
}

// ───────────────────────────── loading ─────────────────────────────
let writeSeq = 0;
let loading = false;
let loadedInputsVersion = -1;

async function loadVerify(background = false): Promise<void> {
  if (!background) setPhase('loading');
  const seq = writeSeq;
  try {
    const data = await verifyApi.bootstrap();
    if (getStatus().source !== 'live') return;
    if (background && seq !== writeSeq) return;   // an answer since this read started is newer: keep it
    liveToday = data.today || null;
    live = { cases: data.cases, log: data.log, provider: data.provider, simulationNotice: data.simulationNotice };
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
  void loadVerify().finally(() => { loading = false; });
}

async function reread(): Promise<void> {
  writeSeq += 1;
  if (getStatus().source !== 'live') return;
  loading = true;
  try { await loadVerify(live !== null); } finally { loading = false; }
}

/** Called by the Verified onboarding page on mount (and when the core source / readiness changes). Idempotent. */
export const ensureVerifyLoaded = (): void => maybeLoad();
/** The page's "Try again" after a not-ready or error. */
export const reloadVerify = (): void => maybeLoad(true);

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
  if (phase !== 'ok') return message || 'The onboarding data has not loaded from the server.';
  return null;
}

export async function liveRunStep(
  caseId: string,
  key: StepKey,
  consent: boolean,
  inputs?: Partial<VerifyInputs> & { aadhaar?: string },
): Promise<Result<{ status: string; evidence: string }>> {
  const b = blocked(); if (b) return fail(b);
  try {
    const c = await verifyApi.runStep(caseId, runBody(key, consent, inputs));
    await reread();
    const s = c.steps[key];
    return { ok: true, status: s?.status ?? 'not_started', evidence: s?.evidence ?? '' };
  } catch (e) { return fail(asError(e).message); }
}

export async function liveAcceptMismatch(caseId: string, key: StepKey, reason: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { await verifyApi.acceptStep(caseId, acceptBody(key, reason)); await reread(); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveRequestCorrection(caseId: string, key: StepKey, note: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { await verifyApi.requestCorrection(caseId, correctionBody(key, note)); await reread(); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

/** The server writes the verified details onto the employee record and tells us whether it did. */
export async function liveClearToJoin(caseId: string): Promise<Result<{ wroteToEmployee: boolean }>> {
  const b = blocked(); if (b) return fail(b);
  try {
    const c = await verifyApi.clear(caseId);
    await reread();
    return { ok: true, wroteToEmployee: c.cleared?.wroteToEmployee === true };
  } catch (e) { return fail(asError(e).message); }
}
