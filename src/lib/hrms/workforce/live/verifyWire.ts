// Wire shapes for verified onboarding (phase 18) ⇄ the local VerifyCase shape the screens already render.
//
// THE ONE THING TO UNDERSTAND HERE: the server NEVER SENDS BACK A FULL PAN, AADHAAR OR BANK ACCOUNT NUMBER. It
// returns `pan_masked`, `aadhaar_last4` and `bank_account_masked`, and keeps the real values sealed. So a live case
// cannot fill `VerifyInputs` with the values the sample store holds — it fills them with the MASKED strings, for
// display, and carries `masked: true` so a screen never treats them as something to send back.
//
// That is why clearing a person is a server call rather than a local `updateEmployee`: writing the verified PAN and
// account number onto the employee record needs the real values, and only the server has them. The browser asks;
// the server writes.
//
// `simulated` per step is carried through verbatim. The external checks are simulated today (see the backend's
// verify/provider.ts for the vendor seam) and the server says so on every row — so the UI shows what the server
// claims rather than a banner hard-coded in the client, which would keep saying "simulated" after a real vendor was
// wired in.

import type { ISODate } from '../../types';
import type { StepKey, StepRecord, VerifyCase, VerifyInputs } from '../types';
import { emptySteps } from '../verifyEngine';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Row = Record<string, any>;

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
const nOr0 = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
const dateOr = (v: unknown): ISODate | '' => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? (v.slice(0, 10) as ISODate) : '');

export interface LiveStepRecord extends StepRecord {
  /** The server's word on where the result came from. */
  provider: string;
  providerLabel: string;
  simulated: boolean;
  providerRef: string | null;
}

export interface LiveVerifyCase extends VerifyCase {
  /** True when `inputs` holds masked display values rather than the real ones — always true for a live case. */
  masked: true;
  steps: Record<StepKey, LiveStepRecord>;
  panOnFile: boolean;
  bankOnFile: boolean;
  uanOnFile: boolean;
  aadhaarShown: string;
}

const emptyLiveStep = (): LiveStepRecord =>
  ({ status: 'not_started', runs: 0, provider: 'simulation', providerLabel: 'Simulation', simulated: true, providerRef: null });

function stepFromWire(w: Row): LiveStepRecord {
  return {
    status: (str(w.status) || 'not_started') as StepRecord['status'],
    evidence: w.evidence == null ? undefined : str(w.evidence),
    ranAt: w.ran_at == null ? undefined : (dateOr(w.ran_at) || undefined),
    ranBy: w.ran_by == null ? undefined : str(w.ran_by),
    runs: nOr0(w.runs),
    consentAt: w.consent_at == null ? undefined : (dateOr(w.consent_at) || undefined),
    compare: w.compare ? { label: str(w.compare.label), ours: str(w.compare.ours), theirs: str(w.compare.theirs) } : undefined,
    accepted: w.accepted ? { reason: str(w.accepted.reason), by: str(w.accepted.by), on: dateOr(w.accepted.on) as ISODate } : undefined,
    correction: w.correction ? { note: str(w.correction.note), by: str(w.correction.by), on: dateOr(w.correction.on) as ISODate } : undefined,
    provider: str(w.provider) || 'simulation',
    providerLabel: str(w.provider_label) || 'Simulation',
    simulated: w.simulated !== false,
    providerRef: w.provider_ref == null ? null : str(w.provider_ref),
  };
}

/** Masked values only — see the file header. Nothing here can be sent back to the server as an input. */
function inputsFromWire(w: Row): VerifyInputs {
  return {
    pan: str(w.pan_masked),
    bankAccount: str(w.bank_account_masked),
    ifsc: str(w.bank_ifsc),
    accountHolder: str(w.bank_holder),
    uan: str(w.uan_masked),
    degree: str(w.degree),
    institution: str(w.institution),
    gradYear: str(w.grad_year),
    employerName: str(w.employer_name),
    employerFrom: dateOr(w.employer_from),
    employerTo: dateOr(w.employer_to),
    employerEmail: str(w.employer_email),
  };
}

export function caseFromWire(w: Row): LiveVerifyCase {
  const steps = { ...(emptySteps() as unknown as Record<StepKey, LiveStepRecord>) };
  for (const k of Object.keys(steps) as StepKey[]) steps[k] = emptyLiveStep();
  for (const s of Array.isArray(w.steps) ? w.steps : []) {
    const k = str(s.step) as StepKey;
    if (k in steps) steps[k] = stepFromWire(s);
  }
  return {
    id: str(w.id),
    employeeId: w.employee_id == null ? undefined : str(w.employee_id),
    name: str(w.name),
    role: str(w.role),
    joinDate: (dateOr(w.join_date) || '') as ISODate,
    aadhaarLast4: w.aadhaar_last4 == null ? undefined : str(w.aadhaar_last4),
    inputs: inputsFromWire(w),
    steps,
    results: {
      bankName: w.results?.bankName == null ? undefined : str(w.results.bankName),
      uan: w.results?.uan == null ? undefined : str(w.results.uan),
      uanStatus: w.results?.uanStatus == null ? undefined : (str(w.results.uanStatus) as 'generated' | 'activated' | 'aadhaar_seeded'),
    },
    cleared: w.cleared
      ? { by: str(w.cleared.by), on: dateOr(w.cleared.on) as ISODate, wroteToEmployee: w.cleared.wroteToEmployee !== false }
      : undefined,
    masked: true,
    panOnFile: !!w.pan_on_file,
    bankOnFile: !!w.bank_on_file,
    uanOnFile: !!w.uan_on_file,
    aadhaarShown: str(w.aadhaar_shown) || 'Not collected',
  };
}

export interface VerifyProvider { id: string; label: string; live: boolean }

export interface VerifyBootstrap {
  cases: LiveVerifyCase[];
  log: { id: string; caseId: string | null; at: string | null; by: string; action: string; detail: string | null }[];
  provider: VerifyProvider;
  /**
   * The server's own sentence about what is and is not real, or null once a live vendor is wired in. Shown verbatim,
   * so the page stops claiming "simulated" the moment the server stops saying it.
   */
  simulationNotice: string | null;
  today: string;
}

export function verifyBootstrapFromWire(w: Row): VerifyBootstrap {
  return {
    cases: (Array.isArray(w.cases) ? w.cases : []).map(caseFromWire),
    log: (Array.isArray(w.log) ? w.log : []).map((l: Row) => ({
      id: str(l.id),
      caseId: l.case_id == null ? null : str(l.case_id),
      at: l.at == null ? null : str(l.at),
      by: str(l.by),
      action: str(l.action),
      detail: l.detail == null ? null : str(l.detail),
    })),
    provider: {
      id: str(w.provider?.id) || 'simulation',
      label: str(w.provider?.label) || 'Simulation',
      live: w.provider?.live === true,
    },
    simulationNotice: w.simulation_notice == null ? null : str(w.simulation_notice),
    today: str(w.today),
  };
}

// ── request bodies ────────────────────────────────────────────────────────────
/**
 * Running a check. `consent` is required by the server too: the refusal sentence lives there, so the browser and the
 * server say the same thing.
 */
export const runBody = (key: StepKey, consent: boolean, inputs?: Partial<VerifyInputs> & { aadhaar?: string }): Row => {
  const b: Row = { step: key, consent };
  if (!inputs) return b;
  const map: Record<string, unknown> = {
    pan: inputs.pan, aadhaar: inputs.aadhaar, bank_account: inputs.bankAccount, ifsc: inputs.ifsc,
    bank_holder: inputs.accountHolder, uan: inputs.uan, degree: inputs.degree, institution: inputs.institution,
    grad_year: inputs.gradYear, employer_name: inputs.employerName, employer_from: inputs.employerFrom,
    employer_to: inputs.employerTo, employer_email: inputs.employerEmail,
  };
  for (const [k, v] of Object.entries(map)) if (v !== undefined && v !== '') b[k] = v;
  return b;
};

export const acceptBody = (key: StepKey, reason: string): Row => ({ step: key, reason });
export const correctionBody = (key: StepKey, note: string): Row => ({ step: key, note });
