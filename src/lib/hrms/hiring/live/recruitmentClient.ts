// HRMS recruitment API client (phase 13: the Recruitment slice on the server). Thin, like the talent client: it builds
// the request, unwraps `{ success, data }` and turns every failure into one HrmsApiError with a plain message. Shapes are
// mapped in recruitmentWire.ts, not here.
//
// The bootstrap GET bypasses the shared GET cache (noCache), because that cache also mirrors small responses to
// localStorage; in live mode the recruitment data must live in memory only, never in browser storage — a candidate's
// name, email and expected pay are not something to leave in a browser.

import api from '../../../api';
import { HrmsApiError } from '../../live/client';
import {
  candidateFromWire, convertedFromWire, offerSavedFromWire, openingFromWire, recruitmentBootstrapFromWire,
  type Converted, type OfferSaved, type RecruitmentBootstrap, type Row,
} from './recruitmentWire';
import type { Candidate, Opening } from '../types';

const BASE = '/api/v1/hrms/recruitment';
export const RECRUITMENT_NOT_READY_MESSAGE = 'HRMS storage is not set up yet on the server';

function toError(e: unknown): HrmsApiError {
  if (e instanceof HrmsApiError) return e;
  const err = e as { status?: unknown; message?: unknown } | null;
  const status = typeof err?.status === 'number' ? err.status : 0;
  const raw = typeof err?.message === 'string' && err.message ? err.message : '';
  if (status === 503 && /not set up/i.test(raw)) return new HrmsApiError(RECRUITMENT_NOT_READY_MESSAGE, 503, true);
  if (status === 0) {
    if (/unauthorized/i.test(raw)) return new HrmsApiError('Your session has expired. Sign in again.', 401);
    if (/timed out/i.test(raw)) return new HrmsApiError('The server took too long to answer.', 0);
    return new HrmsApiError('Could not reach the server.', 0);
  }
  return new HrmsApiError(raw || `The server answered ${status}.`, status);
}

/** On the bootstrap only, a 404 (a server that predates the recruitment routes) reads as "not set up yet". */
function bootstrapError(e: unknown): HrmsApiError {
  const err = toError(e);
  if (err.notReady || err.status === 404) return new HrmsApiError(RECRUITMENT_NOT_READY_MESSAGE, err.status || 503, true);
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

export const recruitmentApi = {
  async bootstrap(): Promise<RecruitmentBootstrap> {
    try {
      const data = await call<Row>(() => api.get(`${BASE}/bootstrap`, { noCache: true } as RequestInit));
      return recruitmentBootstrapFromWire(data ?? {});
    } catch (e) { throw bootstrapError(e); }
  },

  // ── openings ──
  async saveOpening(body: Row): Promise<Opening> { return openingFromWire((await call<Row>(() => api.post(`${BASE}/openings`, body))) ?? {}); },
  async deleteOpening(id: string): Promise<DeleteResult> {
    const d = (await call<Row>(() => api.post(`${BASE}/openings/${enc(id)}/delete`, {}))) ?? {};
    return { id: String(d.id ?? id), deleted: !!d.deleted };
  },
  async submitOpening(id: string, body: Row): Promise<Opening> { return openingFromWire((await call<Row>(() => api.post(`${BASE}/openings/${enc(id)}/submit`, body))) ?? {}); },
  async decideOpening(id: string, body: Row): Promise<Opening> { return openingFromWire((await call<Row>(() => api.post(`${BASE}/openings/${enc(id)}/decide`, body))) ?? {}); },
  async holdOpening(id: string, body: Row): Promise<Opening> { return openingFromWire((await call<Row>(() => api.post(`${BASE}/openings/${enc(id)}/hold`, body))) ?? {}); },
  async resumeOpening(id: string, body: Row): Promise<Opening> { return openingFromWire((await call<Row>(() => api.post(`${BASE}/openings/${enc(id)}/resume`, body))) ?? {}); },

  // ── candidates ──
  async addCandidate(body: Row): Promise<Candidate> { return candidateFromWire((await call<Row>(() => api.post(`${BASE}/candidates`, body))) ?? {}); },
  async moveCandidate(id: string, body: Row): Promise<Candidate> { return candidateFromWire((await call<Row>(() => api.post(`${BASE}/candidates/${enc(id)}/move`, body))) ?? {}); },
  async setNotes(id: string, body: Row): Promise<Candidate> { return candidateFromWire((await call<Row>(() => api.post(`${BASE}/candidates/${enc(id)}/notes`, body))) ?? {}); },
  async addScorecard(id: string, body: Row): Promise<Candidate> { return candidateFromWire((await call<Row>(() => api.post(`${BASE}/candidates/${enc(id)}/scorecards`, body))) ?? {}); },
  async removeScorecard(id: string, cardId: string): Promise<Candidate> {
    return candidateFromWire((await call<Row>(() => api.post(`${BASE}/candidates/${enc(id)}/scorecards/${enc(cardId)}/delete`, {}))) ?? {});
  },

  // ── offers ──
  async saveOffer(id: string, body: Row): Promise<OfferSaved> { return offerSavedFromWire((await call<Row>(() => api.post(`${BASE}/candidates/${enc(id)}/offer`, body))) ?? {}); },
  async extendOffer(id: string): Promise<Candidate> { return candidateFromWire((await call<Row>(() => api.post(`${BASE}/candidates/${enc(id)}/offer/extend`, {}))) ?? {}); },
  async decideOffer(id: string, body: Row): Promise<Candidate> { return candidateFromWire((await call<Row>(() => api.post(`${BASE}/candidates/${enc(id)}/offer/decide`, body))) ?? {}); },

  // ── conversion ──
  async convert(id: string, body: Row): Promise<Converted> { return convertedFromWire((await call<Row>(() => api.post(`${BASE}/candidates/${enc(id)}/convert`, body))) ?? {}); },
};
