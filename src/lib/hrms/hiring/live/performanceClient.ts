// HRMS performance API client (phase 14: the Performance slice on the server). Thin, like the recruitment client: it
// builds the request, unwraps `{ success, data }` and turns every failure into one HrmsApiError with a plain message.
// Shapes are mapped in performanceWire.ts, not here.
//
// THE ROLE TRAVELS WITH EVERY CALL. The server redacts its answer for the role that asked, so a read made as the wrong
// role would come back with the wrong things hidden. The bootstrap sends it as a query parameter and the write calls
// that depend on it send it in the body.
//
// The bootstrap GET bypasses the shared GET cache (noCache), because that cache also mirrors small responses to
// localStorage — and a review is the most private thing in this product. It must live in memory only.

import api from '../../../api';
import { HrmsApiError } from '../../live/client';
import {
  cycleFromWire, goalFromWire, performanceBootstrapFromWire, reviewFromWire, threadFromWire,
  type PerfRole, type PerformanceBootstrap, type Row,
} from './performanceWire';
import type { Cycle, Goal, OneThread, Review } from '../types';

const BASE = '/api/v1/hrms/performance';
export const PERFORMANCE_NOT_READY_MESSAGE = 'HRMS storage is not set up yet on the server';

function toError(e: unknown): HrmsApiError {
  if (e instanceof HrmsApiError) return e;
  const err = e as { status?: unknown; message?: unknown } | null;
  const status = typeof err?.status === 'number' ? err.status : 0;
  const raw = typeof err?.message === 'string' && err.message ? err.message : '';
  if (status === 503 && /not set up/i.test(raw)) return new HrmsApiError(PERFORMANCE_NOT_READY_MESSAGE, 503, true);
  if (status === 0) {
    if (/unauthorized/i.test(raw)) return new HrmsApiError('Your session has expired. Sign in again.', 401);
    if (/timed out/i.test(raw)) return new HrmsApiError('The server took too long to answer.', 0);
    return new HrmsApiError('Could not reach the server.', 0);
  }
  return new HrmsApiError(raw || `The server answered ${status}.`, status);
}

/** On the bootstrap only, a 404 (a server that predates the performance routes) reads as "not set up yet". */
function bootstrapError(e: unknown): HrmsApiError {
  const err = toError(e);
  if (err.notReady || err.status === 404) return new HrmsApiError(PERFORMANCE_NOT_READY_MESSAGE, err.status || 503, true);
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

export const performanceApi = {
  async bootstrap(role: PerfRole): Promise<PerformanceBootstrap> {
    try {
      const data = await call<Row>(() => api.get(`${BASE}/bootstrap?role=${enc(role)}`, { noCache: true } as RequestInit));
      return performanceBootstrapFromWire(data ?? {});
    } catch (e) { throw bootstrapError(e); }
  },

  // ── cycle ──
  async saveCycleDates(body: Row): Promise<Cycle | null> { return cycleFromWire((await call<Row>(() => api.post(`${BASE}/cycle/dates`, body))) ?? {}); },
  async remind(body: Row): Promise<Cycle | null> { return cycleFromWire((await call<Row>(() => api.post(`${BASE}/cycle/remind`, body))) ?? {}); },

  // ── goals ──
  async saveGoal(body: Row): Promise<Goal> { return goalFromWire((await call<Row>(() => api.post(`${BASE}/goals`, body))) ?? {}); },
  async deleteGoal(id: string): Promise<DeleteResult> {
    const d = (await call<Row>(() => api.post(`${BASE}/goals/${enc(id)}/delete`, {}))) ?? {};
    return { id: String(d.id ?? id), deleted: !!d.deleted };
  },
  async addProgress(goalId: string, body: Row): Promise<Goal> { return goalFromWire((await call<Row>(() => api.post(`${BASE}/goals/${enc(goalId)}/progress`, body))) ?? {}); },

  // ── reviews ──
  async saveDraft(reviewId: string, body: Row): Promise<Review> { return reviewFromWire((await call<Row>(() => api.post(`${BASE}/reviews/${enc(reviewId)}/draft`, body))) ?? {}); },
  async submitReview(reviewId: string, body: Row): Promise<Review> { return reviewFromWire((await call<Row>(() => api.post(`${BASE}/reviews/${enc(reviewId)}/submit`, body))) ?? {}); },
  async requestFeedback(reviewId: string, body: Row, role: PerfRole): Promise<Review> {
    return reviewFromWire((await call<Row>(() => api.post(`${BASE}/reviews/${enc(reviewId)}/feedback?role=${enc(role)}`, body))) ?? {});
  },
  async respondFeedback(reviewId: string, requestId: string, body: Row, role: PerfRole): Promise<Review> {
    return reviewFromWire((await call<Row>(() => api.post(`${BASE}/reviews/${enc(reviewId)}/feedback/${enc(requestId)}?role=${enc(role)}`, body))) ?? {});
  },
  async calibrate(reviewId: string, body: Row, role: PerfRole): Promise<Review> {
    return reviewFromWire((await call<Row>(() => api.post(`${BASE}/reviews/${enc(reviewId)}/calibrate?role=${enc(role)}`, body))) ?? {});
  },

  // ── 1:1s ──
  async startThread(body: Row, role: PerfRole): Promise<OneThread> {
    return threadFromWire((await call<Row>(() => api.post(`${BASE}/threads?role=${enc(role)}`, body))) ?? {});
  },
  async addNote(threadId: string, body: Row, role: PerfRole): Promise<OneThread> {
    return threadFromWire((await call<Row>(() => api.post(`${BASE}/threads/${enc(threadId)}/notes?role=${enc(role)}`, body))) ?? {});
  },
  async addAction(threadId: string, body: Row, role: PerfRole): Promise<OneThread> {
    return threadFromWire((await call<Row>(() => api.post(`${BASE}/threads/${enc(threadId)}/actions?role=${enc(role)}`, body))) ?? {});
  },
  async setActionStatus(threadId: string, actionId: string, body: Row, role: PerfRole): Promise<OneThread> {
    return threadFromWire((await call<Row>(() => api.post(`${BASE}/threads/${enc(threadId)}/actions/${enc(actionId)}/status?role=${enc(role)}`, body))) ?? {});
  },
  async setNextOn(threadId: string, body: Row, role: PerfRole): Promise<OneThread> {
    return threadFromWire((await call<Row>(() => api.post(`${BASE}/threads/${enc(threadId)}/next?role=${enc(role)}`, body))) ?? {});
  },
};
