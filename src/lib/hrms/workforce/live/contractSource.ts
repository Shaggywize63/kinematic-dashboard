'use client';
// Live data source for the CONTRACT LABOUR slice of the workforce area (phase 16). Sample mode never touches this
// file: the workforce store only calls in when the core HRMS source is 'live' (the same `kinematic_hrms_source`
// switch, read through live/store.ts).
//
// In live mode the contractors, workers, assignments, invoices, proofs and decisions are loaded from
// GET /contract/bootstrap and held in memory only, never in browser storage — these are compliance records naming
// real people and the wages they were paid. Every action is a server call whose answer is applied here. The server
// also writes the activity log, so after a change the data is re-read in the background. The first load shows the
// page's loading state; a reload while data is on screen runs in the background and never overwrites a newer answer.
//
// THE ADVISORY COMES FROM THE SERVER TOO. A decision records what the checks advised, and the server computes that
// figure (it is what the "say why you are clearing it" rule is measured against). So the live screen asks for it with
// GET /contract/assessment rather than showing its own, and the banner then says what the record will say.
//
// Nothing is seeded: this slice starts EMPTY in live mode, on purpose, and the page says so.

import { useSyncExternalStore } from 'react';
import { getStatus, isLiveReady, subscribeLive, type Source as LiveSource } from '../../live/store';
import { HrmsApiError } from '../../live/client';
import { contractApi } from './contractClient';
import {
  assignmentBody, contractorBody, decisionBody, headcountBody, invoiceBody, proofBody, rejectBody, reopenBody,
  workerBody, workerMonthBody,
  type ContractLogEntry, type ContractorBodyInput, type ServerAssessment,
} from './contractWire';
export type { ServerAssessment } from './contractWire';
import type { Month } from '../../types';
import type { ContractData, Proof, ProofKind, Skill } from '../types';

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export type ContractPhase = 'idle' | 'loading' | 'ok' | 'not_ready' | 'error';
export interface ContractLiveStatus { source: LiveSource; phase: ContractPhase; message: string }

/** Just the contract slice of the workforce store, plus the server's activity log. */
export interface ContractState { contract: ContractData; log: ContractLogEntry[] }

const EMPTY_DATA: ContractData = { contractors: [], workers: [], coreAssignments: [], invoices: [], proofs: [], decisions: [] };
const EMPTY: ContractState = { contract: EMPTY_DATA, log: [] };
const SAMPLE_STATUS: ContractLiveStatus = { source: 'sample', phase: 'idle', message: '' };

let live: ContractState | null = null;
let liveToday: string | null = null;
let phase: ContractPhase = 'idle';
let message = '';
let statusSnap: ContractLiveStatus = SAMPLE_STATUS;

const listeners = new Set<() => void>();
const emit = (): void => { listeners.forEach((l) => l()); };
const subscribe = (l: () => void): (() => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

const asError = (e: unknown): HrmsApiError => (e instanceof HrmsApiError ? e : new HrmsApiError(e instanceof Error && e.message ? e.message : 'Request failed', 0));
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

function refreshStatusSnapshot(): void {
  const source = getStatus().source;
  if (statusSnap.source !== source || statusSnap.phase !== phase || statusSnap.message !== message) statusSnap = { source, phase, message };
}
function setPhase(next: ContractPhase, msg = ''): void { phase = next; message = msg; refreshStatusSnapshot(); emit(); }

// ───────────────────────────── reads ─────────────────────────────
export const getLiveContract = (): ContractState => live ?? EMPTY;
/** The server's today (India) in live mode; null before the first load. */
export const getLiveContractToday = (): string | null => liveToday;
function getStatusSnapshot(): ContractLiveStatus { refreshStatusSnapshot(); return statusSnap; }

export function useLiveContractSnapshot(): ContractState {
  return useSyncExternalStore(subscribe, getLiveContract, () => EMPTY);
}
export function useLiveContractStatus(): ContractLiveStatus {
  return useSyncExternalStore(subscribe, getStatusSnapshot, () => SAMPLE_STATUS);
}

// ───────────────────────────── applying answers ─────────────────────────────
let writeSeq = 0;
const current = (): ContractState => (live
  ? {
    contract: {
      contractors: live.contract.contractors.slice(),
      workers: live.contract.workers.slice(),
      coreAssignments: live.contract.coreAssignments.slice(),
      invoices: live.contract.invoices.slice(),
      proofs: live.contract.proofs.slice(),
      decisions: live.contract.decisions.slice(),
    },
    log: live.log,
  }
  : { contract: { ...EMPTY_DATA }, log: [] });
function commit(next: ContractState): void { live = next; writeSeq += 1; setPhase('ok'); scheduleRefresh(); }

/** Put one row in a list by id, replacing it when it is already there. */
function put<T extends { id: string }>(list: T[], row: T): T[] {
  const i = list.findIndex((x) => x.id === row.id);
  if (i === -1) return [...list, row];
  const next = list.slice();
  next[i] = row;
  return next;
}

// ───────────────────────────── loading ─────────────────────────────
let loading = false;
let loadedInputsVersion = -1;

async function loadContract(): Promise<void> {
  const background = phase === 'ok' && live !== null;
  if (!background) setPhase('loading');
  const seq = writeSeq;
  try {
    const data = await contractApi.bootstrap();
    if (getStatus().source !== 'live') return;
    if (background && seq !== writeSeq) return;   // an answer since this read started is newer: keep it
    liveToday = data.today ?? null;
    live = {
      contract: {
        contractors: data.contractors,
        workers: data.workers,
        coreAssignments: data.coreAssignments,
        invoices: data.invoices,
        proofs: data.proofs,
        decisions: data.decisions,
      },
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
  void loadContract().finally(() => { loading = false; });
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
    void loadContract().finally(() => { loading = false; });
  }, REFRESH_DELAY_MS);
}

/** Called by the Contract labour page on mount (and when the core source / readiness changes). Idempotent. */
export const ensureContractLoaded = (): void => maybeLoad();
/** The page's "Try again" after a not-ready or error. */
export const reloadContract = (): void => maybeLoad(true);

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
  if (phase !== 'ok') return message || 'The contract labour data has not loaded from the server.';
  return null;
}

// ── the server's assessment ──
/**
 * What the server's checks advise for one contractor-month. Not cached here: it is read when a screen needs the
 * figure a decision will be measured against, and a stale copy would be worse than a short wait.
 */
export async function liveAssessment(contractorId: string, month: Month): Promise<Result<{ assessment: ServerAssessment }>> {
  const b = blocked(); if (b) return fail(b);
  try { return { ok: true, assessment: await contractApi.assessment(contractorId, month) }; }
  catch (e) { return fail(asError(e).message); }
}

// ── contractors ──
export async function liveSaveContractor(input: ContractorBodyInput): Promise<Result<{ id: string }>> {
  const b = blocked(); if (b) return fail(b);
  try {
    const c = await contractApi.saveContractor(contractorBody(input));
    const n = current();
    n.contract.contractors = put(n.contract.contractors, c);
    commit(n);
    return { ok: true, id: c.id };
  } catch (e) { return fail(asError(e).message); }
}

export async function liveDeleteContractor(id: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try {
    const r = await contractApi.deleteContractor(id);
    if (r.deleted) {
      const n = current();
      n.contract.contractors = n.contract.contractors.filter((c) => c.id !== id);
      n.contract.workers = n.contract.workers.filter((w) => w.contractorId !== id);
      n.contract.coreAssignments = n.contract.coreAssignments.filter((a) => a.contractorId !== id);
      n.contract.invoices = n.contract.invoices.filter((x) => x.contractorId !== id);
      n.contract.proofs = n.contract.proofs.filter((p) => p.contractorId !== id);
      n.contract.decisions = n.contract.decisions.filter((d) => d.contractorId !== id);
      commit(n);
    }
    return { ok: true };
  } catch (e) { return fail(asError(e).message); }
}

// ── workers ──
export async function liveSaveWorker(input: { id?: string; contractorId: string; name: string; skill: Skill }): Promise<Result<{ id: string }>> {
  const b = blocked(); if (b) return fail(b);
  try {
    const w = await contractApi.saveWorker(workerBody(input));
    const n = current();
    n.contract.workers = put(n.contract.workers, w);
    commit(n);
    return { ok: true, id: w.id };
  } catch (e) { return fail(asError(e).message); }
}

export async function liveDeleteWorker(id: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try {
    const r = await contractApi.deleteWorker(id);
    if (r.deleted) {
      const n = current();
      n.contract.workers = n.contract.workers.filter((w) => w.id !== id);
      commit(n);
    }
    return { ok: true };
  } catch (e) { return fail(asError(e).message); }
}

export async function liveSetWorkerMonth(id: string, month: Month, days: number, wagePaid: number): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try {
    const w = await contractApi.setWorkerMonth(id, workerMonthBody(month, days, wagePaid));
    const n = current();
    n.contract.workers = put(n.contract.workers, w);
    commit(n);
    return { ok: true };
  } catch (e) { return fail(asError(e).message); }
}

// ── core assignments ──
export async function liveSaveAssignment(employeeId: string, contractorId: string, skill: Skill): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try {
    const a = await contractApi.saveAssignment(assignmentBody(employeeId, contractorId, skill));
    const n = current();
    n.contract.coreAssignments = [...n.contract.coreAssignments.filter((x) => x.employeeId !== a.employeeId), a];
    commit(n);
    return { ok: true };
  } catch (e) { return fail(asError(e).message); }
}

// ── invoices ──
export async function liveSaveInvoice(input: { id?: string; contractorId: string; month: Month; amount: number; headcount: number; reference?: string }): Promise<Result<{ id: string }>> {
  const b = blocked(); if (b) return fail(b);
  try {
    const inv = await contractApi.saveInvoice(invoiceBody(input));
    const n = current();
    n.contract.invoices = put(n.contract.invoices, inv);
    commit(n);
    return { ok: true, id: inv.id };
  } catch (e) { return fail(asError(e).message); }
}

export async function liveSetInvoiceHeadcount(id: string, headcount: number): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try {
    const inv = await contractApi.setHeadcount(id, headcountBody(headcount));
    const n = current();
    n.contract.invoices = put(n.contract.invoices, inv);
    commit(n);
    return { ok: true };
  } catch (e) { return fail(asError(e).message); }
}

// ── proofs ──
const applyProof = (p: Proof): void => { const n = current(); n.contract.proofs = put(n.contract.proofs, p); commit(n); };

export async function liveSubmitProof(contractorId: string, month: Month, kind: ProofKind, fileName: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyProof(await contractApi.submitProof(proofBody(contractorId, month, kind, fileName))); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}
export async function liveVerifyProof(id: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyProof(await contractApi.verifyProof(id)); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}
export async function liveRejectProof(id: string, reason: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyProof(await contractApi.rejectProof(id, rejectBody(reason))); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}
export async function liveRemoveProof(id: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyProof(await contractApi.removeProof(id)); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

// ── the invoice decision ──
/** The body carries no advisory: the server computes the one it stores, and sends it back on the decision. */
export async function liveDecideInvoice(input: { contractorId: string; month: Month; decision: 'cleared' | 'hold'; reason?: string; contractorReply?: string }): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try {
    const d = await contractApi.decide(decisionBody(input));
    const n = current();
    n.contract.decisions = [...n.contract.decisions.filter((x) => !(x.contractorId === d.contractorId && x.month === d.month)), d];
    commit(n);
    return { ok: true };
  } catch (e) { return fail(asError(e).message); }
}

export async function liveReopenDecision(contractorId: string, month: Month): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try {
    const r = await contractApi.reopen(reopenBody(contractorId, month));
    if (r.reopened) {
      const n = current();
      n.contract.decisions = n.contract.decisions.filter((x) => !(x.contractorId === contractorId && x.month === month));
      commit(n);
    }
    return { ok: true };
  } catch (e) { return fail(asError(e).message); }
}
