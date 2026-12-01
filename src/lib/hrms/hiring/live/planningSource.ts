'use client';
// Live data source for the WORKFORCE PLANNING slice of the Talent area (phase 15). Sample mode never touches this file:
// the hiring store only calls in when the core HRMS source is 'live' (the same `kinematic_hrms_source` switch, read
// through live/store.ts).
//
// In live mode the plan, the planned average CTC, the open-positions start month and the scenarios are loaded from
// GET /planning/bootstrap and held in memory only, never in browser storage: a headcount plan is the company's own
// commitment, and the copy on screen should be the server's current one. Every action is a server call whose answer
// (the whole plan, or one scenario) is applied here. The server also writes the activity log, so after a change the
// data is re-read in the background. The first load shows the page's loading state; a reload while data is on screen
// runs in the background and never overwrites a newer answer.
//
// What IS seeded on the server: the three starting scenarios (Base, Hire freeze, Aggressive growth), the product's own
// reference points. The plan itself starts EMPTY, on purpose, and the page says so.

import { useSyncExternalStore } from 'react';
import { getStatus, isLiveReady, subscribeLive, type Source as LiveSource } from '../../live/store';
import { HrmsApiError } from '../../live/client';
import { planningApi } from './planningClient';
import {
  avgCtcBody, openStartBody, planCellsBody, planLineBody, scenarioBody,
  type PlanningLogEntry, type ScenarioBodyInput,
} from './planningWire';
import type { HiringPlan, Month, Scenario } from '../types';

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export type PlanningPhase = 'idle' | 'loading' | 'ok' | 'not_ready' | 'error';
export interface PlanningLiveStatus { source: LiveSource; phase: PlanningPhase; message: string }

/** Just the planning slice of the area store. */
export interface PlanningState {
  plan: HiringPlan;
  /** null until the server has answered; the store then keeps the local default rather than showing a blank month. */
  openStartMonth: Month | null;
  scenarios: Scenario[];
  log: PlanningLogEntry[];
}

const EMPTY: PlanningState = { plan: { lines: [], avgCtc: {} }, openStartMonth: null, scenarios: [], log: [] };
const SAMPLE_STATUS: PlanningLiveStatus = { source: 'sample', phase: 'idle', message: '' };

let live: PlanningState | null = null;
let phase: PlanningPhase = 'idle';
let message = '';
let statusSnap: PlanningLiveStatus = SAMPLE_STATUS;

const listeners = new Set<() => void>();
const emit = (): void => { listeners.forEach((l) => l()); };
const subscribe = (l: () => void): (() => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

const asError = (e: unknown): HrmsApiError => (e instanceof HrmsApiError ? e : new HrmsApiError(e instanceof Error && e.message ? e.message : 'Request failed', 0));
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

function refreshStatusSnapshot(): void {
  const source = getStatus().source;
  if (statusSnap.source !== source || statusSnap.phase !== phase || statusSnap.message !== message) statusSnap = { source, phase, message };
}
function setPhase(next: PlanningPhase, msg = ''): void { phase = next; message = msg; refreshStatusSnapshot(); emit(); }

// ───────────────────────────── reads ─────────────────────────────
export const getLivePlanning = (): PlanningState => live ?? EMPTY;
function getStatusSnapshot(): PlanningLiveStatus { refreshStatusSnapshot(); return statusSnap; }

export function useLivePlanningSnapshot(): PlanningState {
  return useSyncExternalStore(subscribe, getLivePlanning, () => EMPTY);
}
export function useLivePlanningStatus(): PlanningLiveStatus {
  return useSyncExternalStore(subscribe, getStatusSnapshot, () => SAMPLE_STATUS);
}

// ───────────────────────────── applying answers ─────────────────────────────
let writeSeq = 0;
const current = (): PlanningState => (live
  ? { plan: live.plan, openStartMonth: live.openStartMonth, scenarios: live.scenarios.slice(), log: live.log }
  : { plan: { lines: [], avgCtc: {} }, openStartMonth: null, scenarios: [], log: [] });
function commit(next: PlanningState): void { live = next; writeSeq += 1; setPhase('ok'); scheduleRefresh(); }

function applyPlan(plan: HiringPlan): void { const n = current(); n.plan = plan; commit(n); }
function applyOpenStart(month: Month | null): void { const n = current(); n.openStartMonth = month ?? n.openStartMonth; commit(n); }
function applyScenario(scenario: Scenario): void {
  const n = current();
  const i = n.scenarios.findIndex((s) => s.id === scenario.id);
  if (i === -1) n.scenarios.push(scenario); else n.scenarios[i] = scenario;
  commit(n);
}
function applyDeletedScenario(id: string): void {
  const n = current();
  n.scenarios = n.scenarios.filter((s) => s.id !== id);
  commit(n);
}

// ───────────────────────────── loading ─────────────────────────────
let loading = false;
let loadedInputsVersion = -1;

async function loadPlanning(): Promise<void> {
  const background = phase === 'ok' && live !== null;
  if (!background) setPhase('loading');
  const seq = writeSeq;
  try {
    const data = await planningApi.bootstrap();
    if (getStatus().source !== 'live') return;
    if (background && seq !== writeSeq) return;   // an answer since this read started is newer: keep it
    live = { plan: data.plan, openStartMonth: data.openStartMonth, scenarios: data.scenarios, log: data.log };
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
  void loadPlanning().finally(() => { loading = false; });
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
    void loadPlanning().finally(() => { loading = false; });
  }, REFRESH_DELAY_MS);
}

/** Called by the Workforce planning page on mount (and when the core source / readiness changes). Idempotent. */
export const ensurePlanningLoaded = (): void => maybeLoad();
/** The page's "Try again" after a not-ready or error. */
export const reloadPlanning = (): void => maybeLoad(true);

subscribeLive(() => {
  const st = getStatus();
  if (st.source !== 'live') {
    if (live !== null || phase !== 'idle') {
      live = null; loadedInputsVersion = -1;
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
  if (phase !== 'ok') return message || 'The workforce plan has not loaded from the server.';
  return null;
}

export async function liveSavePlanCells(changes: { lineId: string; month: Month; value: number }[]): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyPlan(await planningApi.savePlanCells(planCellsBody(changes))); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

/**
 * Adds a line and answers with the whole plan, so the new line's starting figures — the people who are already there
 * or joining, month by month, which the SERVER works out — appear without a second read.
 */
export async function liveAddPlanLine(departmentId: string, locationId: string): Promise<Result<{ id: string }>> {
  const b = blocked(); if (b) return fail(b);
  try {
    const plan = await planningApi.addPlanLine(planLineBody(departmentId, locationId));
    applyPlan(plan);
    const line = plan.lines.find((l) => l.departmentId === departmentId && l.locationId === locationId);
    return { ok: true, id: line?.id ?? '' };
  } catch (e) { return fail(asError(e).message); }
}

export async function liveSetAvgCtc(departmentId: string, value: number): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyPlan(await planningApi.setAvgCtc(avgCtcBody(departmentId, value))); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveSetOpenStartMonth(month: Month): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { applyOpenStart(await planningApi.setOpenStartMonth(openStartBody(month))); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}

export async function liveSaveScenario(input: ScenarioBodyInput): Promise<Result<{ id: string }>> {
  const b = blocked(); if (b) return fail(b);
  try {
    const scenario = await planningApi.saveScenario(scenarioBody(input));
    applyScenario(scenario);
    return { ok: true, id: scenario.id };
  } catch (e) { return fail(asError(e).message); }
}

export async function liveDeleteScenario(id: string): Promise<Result> {
  const b = blocked(); if (b) return fail(b);
  try { const r = await planningApi.deleteScenario(id); if (r.deleted) applyDeletedScenario(id); return { ok: true }; }
  catch (e) { return fail(asError(e).message); }
}
