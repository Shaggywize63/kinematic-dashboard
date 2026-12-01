// HRMS workforce-planning API client (phase 15: the Planning slice on the server). Thin, like the recruitment and
// performance clients: it builds the request, unwraps `{ success, data }` and turns every failure into one
// HrmsApiError with a plain message. Shapes are mapped in planningWire.ts, not here.
//
// The bootstrap GET bypasses the shared GET cache (noCache). That cache mirrors small responses to localStorage, and a
// headcount plan is a commitment a company has made: in live mode the plan on screen must be the server's current one,
// not a copy this browser kept.

import api from '../../../api';
import { HrmsApiError } from '../../live/client';
import {
  planFromWire, planningBootstrapFromWire, scenarioFromWire,
  type PlanningBootstrap, type Row,
} from './planningWire';
import type { HiringPlan, Month, Scenario } from '../types';

const BASE = '/api/v1/hrms/planning';
export const PLANNING_NOT_READY_MESSAGE = 'HRMS storage is not set up yet on the server';

function toError(e: unknown): HrmsApiError {
  if (e instanceof HrmsApiError) return e;
  const err = e as { status?: unknown; message?: unknown } | null;
  const status = typeof err?.status === 'number' ? err.status : 0;
  const raw = typeof err?.message === 'string' && err.message ? err.message : '';
  if (status === 503 && /not set up/i.test(raw)) return new HrmsApiError(PLANNING_NOT_READY_MESSAGE, 503, true);
  if (status === 0) {
    if (/unauthorized/i.test(raw)) return new HrmsApiError('Your session has expired. Sign in again.', 401);
    if (/timed out/i.test(raw)) return new HrmsApiError('The server took too long to answer.', 0);
    return new HrmsApiError('Could not reach the server.', 0);
  }
  return new HrmsApiError(raw || `The server answered ${status}.`, status);
}

/** On the bootstrap only, a 404 (a server that predates the planning routes) reads as "not set up yet". */
function bootstrapError(e: unknown): HrmsApiError {
  const err = toError(e);
  if (err.notReady || err.status === 404) return new HrmsApiError(PLANNING_NOT_READY_MESSAGE, err.status || 503, true);
  return err;
}

async function call<T>(run: () => Promise<unknown>): Promise<T> {
  try {
    const res = await run();
    const body = res as { data?: unknown } | undefined | null;
    return (body && typeof body === 'object' && 'data' in body ? body.data : body) as T;
  } catch (e) {
    throw toError(e);
  }
}

const enc = encodeURIComponent;

export interface DeleteResult { id: string; deleted: boolean }

export const planningApi = {
  async bootstrap(): Promise<PlanningBootstrap> {
    try {
      const data = await call<Row>(() => api.get(`${BASE}/bootstrap`, { noCache: true } as RequestInit));
      return planningBootstrapFromWire(data ?? {});
    } catch (e) { throw bootstrapError(e); }
  },

  // ── the plan: every one of these answers with the whole plan, so the grid never has to stitch it together ──
  async savePlanCells(body: Row): Promise<HiringPlan> { return planFromWire((await call<Row>(() => api.post(`${BASE}/plan/cells`, body))) ?? {}); },
  async addPlanLine(body: Row): Promise<HiringPlan> { return planFromWire((await call<Row>(() => api.post(`${BASE}/plan/lines`, body))) ?? {}); },
  async setAvgCtc(body: Row): Promise<HiringPlan> { return planFromWire((await call<Row>(() => api.post(`${BASE}/plan/avg-ctc`, body))) ?? {}); },

  async setOpenStartMonth(body: Row): Promise<Month | null> {
    const d = (await call<Row>(() => api.post(`${BASE}/plan/open-start`, body))) ?? {};
    const m = typeof d.open_start_month === 'string' ? d.open_start_month : '';
    return /^\d{4}-\d{2}$/.test(m) ? (m as Month) : null;
  },

  // ── scenarios ──
  async saveScenario(body: Row): Promise<Scenario> { return scenarioFromWire((await call<Row>(() => api.post(`${BASE}/scenarios`, body))) ?? {}); },
  async deleteScenario(id: string): Promise<DeleteResult> {
    const d = (await call<Row>(() => api.post(`${BASE}/scenarios/${enc(id)}/delete`, {}))) ?? {};
    return { id: String(d.id ?? id), deleted: !!d.deleted };
  },
};
