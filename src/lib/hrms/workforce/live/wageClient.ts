// HRMS wage-access API client (phase 17: the Wage access slice on the server). Thin, like the other live clients: it
// builds the request, unwraps `{ success, data }` and turns every failure into one HrmsApiError with a plain message.
// Shapes are mapped in wageWire.ts, not here.
//
// Both GETs bypass the shared GET cache (noCache). That cache mirrors small responses to localStorage, and these are
// one person's pay and what they have borrowed against it: in live mode they belong in memory only. The standing GET
// also has to be the server's current answer, because it is the figure an approval is measured against.

import api from '../../../api';
import { HrmsApiError } from '../../live/client';
import {
  approvedFromWire, policyFromWire, requestFromWire, standingFromWire, wageBootstrapFromWire,
  type Approved, type Row, type WageBootstrap,
} from './wageWire';
import type { WagePolicy, WageRequest } from '../types';
import type { WageStanding } from '../wageEngine';

const BASE = '/api/v1/hrms/wage';
export const WAGE_NOT_READY_MESSAGE = 'HRMS storage is not set up yet on the server';

function toError(e: unknown): HrmsApiError {
  if (e instanceof HrmsApiError) return e;
  const err = e as { status?: unknown; message?: unknown } | null;
  const status = typeof err?.status === 'number' ? err.status : 0;
  const raw = typeof err?.message === 'string' && err.message ? err.message : '';
  if (status === 503 && /not set up/i.test(raw)) return new HrmsApiError(WAGE_NOT_READY_MESSAGE, 503, true);
  if (status === 0) {
    if (/unauthorized/i.test(raw)) return new HrmsApiError('Your session has expired. Sign in again.', 401);
    if (/timed out/i.test(raw)) return new HrmsApiError('The server took too long to answer.', 0);
    return new HrmsApiError('Could not reach the server.', 0);
  }
  return new HrmsApiError(raw || `The server answered ${status}.`, status);
}

/** On the bootstrap only, a 404 (a server that predates the wage routes) reads as "not set up yet". */
function bootstrapError(e: unknown): HrmsApiError {
  const err = toError(e);
  if (err.notReady || err.status === 404) return new HrmsApiError(WAGE_NOT_READY_MESSAGE, err.status || 503, true);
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
const NO_CACHE = { noCache: true } as RequestInit;

export const wageApi = {
  async bootstrap(): Promise<WageBootstrap> {
    try {
      const data = await call<Row>(() => api.get(`${BASE}/bootstrap`, NO_CACHE));
      return wageBootstrapFromWire(data ?? {});
    } catch (e) { throw bootstrapError(e); }
  },

  /** One person's arithmetic, fresh. */
  async standing(employeeId: string): Promise<WageStanding> {
    return standingFromWire((await call<Row>(() => api.get(`${BASE}/standing/${enc(employeeId)}`, NO_CACHE))) ?? {});
  },

  async savePolicy(body: Row): Promise<WagePolicy> { return policyFromWire((await call<Row>(() => api.post(`${BASE}/policy`, body))) ?? {}); },

  async submitRequest(body: Row): Promise<WageRequest> { return requestFromWire((await call<Row>(() => api.post(`${BASE}/requests`, body))) ?? {}); },
  async cancelRequest(id: string): Promise<WageRequest> { return requestFromWire((await call<Row>(() => api.post(`${BASE}/requests/${enc(id)}/cancel`, {}))) ?? {}); },
  async declineRequest(id: string, body: Row): Promise<WageRequest> { return requestFromWire((await call<Row>(() => api.post(`${BASE}/requests/${enc(id)}/decline`, body))) ?? {}); },
  async approveRequest(id: string, body: Row): Promise<Approved> { return approvedFromWire((await call<Row>(() => api.post(`${BASE}/requests/${enc(id)}/approve`, body))) ?? {}); },
};
