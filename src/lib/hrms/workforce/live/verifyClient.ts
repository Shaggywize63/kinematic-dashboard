// HRMS verified-onboarding API client (phase 18: the Verified onboarding slice on the server). Thin, like the other
// live clients: builds the request, unwraps `{ success, data }`, and turns every failure into one HrmsApiError with a
// plain message. Shapes are mapped in verifyWire.ts, not here.
//
// EVERY GET BYPASSES THE SHARED GET CACHE (noCache). That cache mirrors small responses to localStorage, and these
// responses are somebody's PAN, Aadhaar and bank account — masked by the server, but still a person's identity
// documents before they have even joined. In live mode they belong in memory only.

import api from '../../../api';
import { HrmsApiError } from '../../live/client';
import { verifyBootstrapFromWire, caseFromWire, type Row, type VerifyBootstrap, type LiveVerifyCase } from './verifyWire';

const BASE = '/api/v1/hrms/verify';
export const VERIFY_NOT_READY_MESSAGE = 'HRMS storage is not set up yet on the server';

function toError(e: unknown): HrmsApiError {
  if (e instanceof HrmsApiError) return e;
  const err = e as { status?: unknown; message?: unknown } | null;
  const status = typeof err?.status === 'number' ? err.status : 0;
  const raw = typeof err?.message === 'string' && err.message ? err.message : '';
  if (status === 503 && /not set up/i.test(raw)) return new HrmsApiError(VERIFY_NOT_READY_MESSAGE, 503, true);
  if (status === 0) {
    if (/unauthorized/i.test(raw)) return new HrmsApiError('Your session has expired. Sign in again.', 401);
    if (/timed out/i.test(raw)) return new HrmsApiError('The server took too long to answer.', 0);
    return new HrmsApiError('Could not reach the server.', 0);
  }
  return new HrmsApiError(raw || `The server answered ${status}.`, status);
}

/** On the bootstrap only, a 404 (a server that predates the verify routes) reads as "not set up yet". */
function bootstrapError(e: unknown): HrmsApiError {
  const err = toError(e);
  if (err.notReady || err.status === 404) return new HrmsApiError(VERIFY_NOT_READY_MESSAGE, err.status || 503, true);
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

export const verifyApi = {
  async bootstrap(): Promise<VerifyBootstrap> {
    try {
      const data = await call<Row>(() => api.get(`${BASE}/bootstrap`, NO_CACHE));
      return verifyBootstrapFromWire(data ?? {});
    } catch (e) { throw bootstrapError(e); }
  },

  async getCase(id: string): Promise<LiveVerifyCase> {
    return caseFromWire((await call<Row>(() => api.get(`${BASE}/cases/${enc(id)}`, NO_CACHE))) ?? {});
  },

  async runStep(id: string, body: Row): Promise<LiveVerifyCase> {
    return caseFromWire((await call<Row>(() => api.post(`${BASE}/cases/${enc(id)}/run`, body))) ?? {});
  },

  async acceptStep(id: string, body: Row): Promise<LiveVerifyCase> {
    return caseFromWire((await call<Row>(() => api.post(`${BASE}/cases/${enc(id)}/accept`, body))) ?? {});
  },

  async requestCorrection(id: string, body: Row): Promise<LiveVerifyCase> {
    return caseFromWire((await call<Row>(() => api.post(`${BASE}/cases/${enc(id)}/correction`, body))) ?? {});
  },

  /**
   * Clear to join. The SERVER writes the verified details onto the employee record — the browser cannot, because it
   * was never sent the full PAN, Aadhaar or account number to write.
   */
  async clear(id: string): Promise<LiveVerifyCase> {
    return caseFromWire((await call<Row>(() => api.post(`${BASE}/cases/${enc(id)}/clear`, { write_to_employee: true }))) ?? {});
  },
};
