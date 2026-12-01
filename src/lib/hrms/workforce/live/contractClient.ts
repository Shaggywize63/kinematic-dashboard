// HRMS contract-labour API client (phase 16: the Contract labour slice on the server). Thin, like the other live
// clients: it builds the request, unwraps `{ success, data }` and turns every failure into one HrmsApiError with a
// plain message. Shapes are mapped in contractWire.ts, not here.
//
// Both GETs bypass the shared GET cache (noCache). That cache mirrors small responses to localStorage, and these are
// compliance records naming real people and real wages: in live mode they belong in memory only. The assessment GET
// also has to be the server's current answer, because it is the figure a decision will be measured against.

import api from '../../../api';
import { HrmsApiError } from '../../live/client';
import {
  assessmentFromWire, contractBootstrapFromWire, contractorFromWire, decisionFromWire, invoiceFromWire,
  proofFromWire, workerFromWire,
  type ContractBootstrap, type Row, type ServerAssessment,
} from './contractWire';
import type { Month } from '../../types';
import type { Contractor, ContractInvoice, ContractWorker, CoreAssignment, InvoiceDecision, Proof } from '../types';
import { assignmentFromWire } from './contractWire';

const BASE = '/api/v1/hrms/contract';
export const CONTRACT_NOT_READY_MESSAGE = 'HRMS storage is not set up yet on the server';

function toError(e: unknown): HrmsApiError {
  if (e instanceof HrmsApiError) return e;
  const err = e as { status?: unknown; message?: unknown } | null;
  const status = typeof err?.status === 'number' ? err.status : 0;
  const raw = typeof err?.message === 'string' && err.message ? err.message : '';
  if (status === 503 && /not set up/i.test(raw)) return new HrmsApiError(CONTRACT_NOT_READY_MESSAGE, 503, true);
  if (status === 0) {
    if (/unauthorized/i.test(raw)) return new HrmsApiError('Your session has expired. Sign in again.', 401);
    if (/timed out/i.test(raw)) return new HrmsApiError('The server took too long to answer.', 0);
    return new HrmsApiError('Could not reach the server.', 0);
  }
  return new HrmsApiError(raw || `The server answered ${status}.`, status);
}

/** On the bootstrap only, a 404 (a server that predates the contract routes) reads as "not set up yet". */
function bootstrapError(e: unknown): HrmsApiError {
  const err = toError(e);
  if (err.notReady || err.status === 404) return new HrmsApiError(CONTRACT_NOT_READY_MESSAGE, err.status || 503, true);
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

export interface DeleteResult { id: string; deleted: boolean }

export const contractApi = {
  async bootstrap(): Promise<ContractBootstrap> {
    try {
      const data = await call<Row>(() => api.get(`${BASE}/bootstrap`, NO_CACHE));
      return contractBootstrapFromWire(data ?? {});
    } catch (e) { throw bootstrapError(e); }
  },

  /** What the server's own checks advise for one contractor-month — the figure a decision is measured against. */
  async assessment(contractorId: string, month: Month): Promise<ServerAssessment> {
    const data = await call<Row>(() => api.get(`${BASE}/assessment?contractor_id=${enc(contractorId)}&month=${enc(month)}`, NO_CACHE));
    return assessmentFromWire(data ?? {});
  },

  // ── contractors ──
  async saveContractor(body: Row): Promise<Contractor> { return contractorFromWire((await call<Row>(() => api.post(`${BASE}/contractors`, body))) ?? {}); },
  async deleteContractor(id: string): Promise<DeleteResult> {
    const d = (await call<Row>(() => api.post(`${BASE}/contractors/${enc(id)}/delete`, {}))) ?? {};
    return { id: String(d.id ?? id), deleted: !!d.deleted };
  },

  // ── workers ──
  async saveWorker(body: Row): Promise<ContractWorker> { return workerFromWire((await call<Row>(() => api.post(`${BASE}/workers`, body))) ?? {}); },
  async deleteWorker(id: string): Promise<DeleteResult> {
    const d = (await call<Row>(() => api.post(`${BASE}/workers/${enc(id)}/delete`, {}))) ?? {};
    return { id: String(d.id ?? id), deleted: !!d.deleted };
  },
  async setWorkerMonth(id: string, body: Row): Promise<ContractWorker> { return workerFromWire((await call<Row>(() => api.post(`${BASE}/workers/${enc(id)}/months`, body))) ?? {}); },

  // ── core assignments ──
  async saveAssignment(body: Row): Promise<CoreAssignment> { return assignmentFromWire((await call<Row>(() => api.post(`${BASE}/assignments`, body))) ?? {}); },
  async deleteAssignment(id: string): Promise<DeleteResult> {
    const d = (await call<Row>(() => api.post(`${BASE}/assignments/${enc(id)}/delete`, {}))) ?? {};
    return { id: String(d.id ?? id), deleted: !!d.deleted };
  },

  // ── invoices ──
  async saveInvoice(body: Row): Promise<ContractInvoice> { return invoiceFromWire((await call<Row>(() => api.post(`${BASE}/invoices`, body))) ?? {}); },
  async setHeadcount(id: string, body: Row): Promise<ContractInvoice> { return invoiceFromWire((await call<Row>(() => api.post(`${BASE}/invoices/${enc(id)}/headcount`, body))) ?? {}); },

  // ── proofs ──
  async submitProof(body: Row): Promise<Proof> { return proofFromWire((await call<Row>(() => api.post(`${BASE}/proofs`, body))) ?? {}); },
  async verifyProof(id: string): Promise<Proof> { return proofFromWire((await call<Row>(() => api.post(`${BASE}/proofs/${enc(id)}/verify`, {}))) ?? {}); },
  async rejectProof(id: string, body: Row): Promise<Proof> { return proofFromWire((await call<Row>(() => api.post(`${BASE}/proofs/${enc(id)}/reject`, body))) ?? {}); },
  async removeProof(id: string): Promise<Proof> { return proofFromWire((await call<Row>(() => api.post(`${BASE}/proofs/${enc(id)}/remove`, {}))) ?? {}); },

  // ── decisions ──
  async decide(body: Row): Promise<InvoiceDecision> { return decisionFromWire((await call<Row>(() => api.post(`${BASE}/decisions`, body))) ?? {}); },
  async reopen(body: Row): Promise<{ contractorId: string; month: string; reopened: boolean }> {
    const d = (await call<Row>(() => api.post(`${BASE}/decisions/reopen`, body))) ?? {};
    return { contractorId: String(d.contractor_id ?? ''), month: String(d.month ?? ''), reopened: !!d.reopened };
  },
};
