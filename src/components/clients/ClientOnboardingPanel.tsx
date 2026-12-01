'use client';
import { useCallback, useEffect, useState } from 'react';
import { onboardingApi, onboardingError, type OperatorRow } from '../../lib/onboarding';

/**
 * Client Management → Onboarding. Where this client stands in the KINI-led setup, and the one control an
 * operator needs: open it (or open it again).
 *
 * Opening is what makes the client's admin see the setup on their next sign-in. A client that has never
 * been opened sees nothing at all, which is why every existing client is unaffected. Re-opening keeps
 * their answers and the record of what was already configured — asking again never configures twice.
 *
 * The questions the client is asked follow the modules ticked on this same page, so the order of work is:
 * tick the modules, save, then open the setup.
 */
const STATUS: Record<string, { label: string; tone: string; note: string }> = {
  none: { label: 'Not opened', tone: 'var(--mute)', note: 'This client has not been asked to set up. They see nothing until you open it.' },
  pending: { label: 'Waiting for the client', tone: 'var(--warn)', note: 'Their admin will be taken to the setup the next time they sign in.' },
  in_progress: { label: 'In progress', tone: 'var(--info)', note: 'Their admin has started and can resume from any device.' },
  completed: { label: 'Completed', tone: 'var(--ok)', note: 'The setup finished. Open it again to let them revise their answers.' },
  skipped: { label: 'Skipped by the client', tone: 'var(--mute)', note: 'They chose "Not now". Open it again to offer it once more.' },
};

const when = (iso: string | null): string => {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }) + ' IST';
  } catch { return ''; }
};

export default function ClientOnboardingPanel({ clientId }: { clientId: string }) {
  const [row, setRow] = useState<OperatorRow | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    onboardingApi.operatorList()
      .then((rows) => { setRow(rows.find((r) => r.client_id === clientId) ?? null); setError(''); })
      .catch((e) => setError(onboardingError(e, 'The onboarding status could not be loaded.')))
      .finally(() => setLoaded(true));
  }, [clientId]);
  useEffect(() => { load(); }, [load]);

  const open = async () => {
    setBusy(true); setError('');
    try { await onboardingApi.operatorStart(clientId); load(); }
    catch (e) { setError(onboardingError(e, 'Onboarding could not be opened for this client.')); }
    finally { setBusy(false); }
  };

  const s = STATUS[row?.status ?? 'none'] ?? STATUS.none;
  const canOpen = !row || row.status === 'completed' || row.status === 'skipped';
  return (
    <div style={{ background: 'var(--s3)', borderRadius: 16, padding: 16, border: '1px solid var(--border)' }}>
      {!loaded ? <span style={{ fontSize: 12, color: 'var(--dim)' }}>Loading…</span> : (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span data-testid="onboarding-status" style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: s.tone, border: `1px solid ${s.tone}`, borderRadius: 6, padding: '2px 8px' }}>{s.label}</span>
            {row && (row.jobs_done > 0 || row.jobs_failed > 0) && (
              <span style={{ fontSize: 12, color: 'var(--dim)' }}>{row.jobs_done} configured{row.jobs_failed ? ` · ${row.jobs_failed} need a look` : ''}</span>
            )}
            {row?.updated_at && <span style={{ fontSize: 12, color: 'var(--mute)' }}>Last activity {when(row.completed_at ?? row.updated_at)}</span>}
            {canOpen && (
              <button type="button" onClick={open} disabled={busy} style={{ marginLeft: 'auto', background: 'var(--red)', border: '1px solid var(--red)', color: '#fff', height: 30, padding: '0 14px', borderRadius: 7, fontSize: 12.5, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', opacity: busy ? 0.6 : 1 }}>
                {busy ? 'Opening…' : row ? 'Open the setup again' : 'Start onboarding'}
              </button>
            )}
          </div>
          <p style={{ fontSize: 12, color: 'var(--dim)', margin: '10px 0 0', lineHeight: 1.5 }}>
            {s.note} KINI asks only about the modules ticked above, so set those first.
          </p>
          {error && <p role="alert" style={{ fontSize: 12, color: 'var(--red)', margin: '8px 0 0' }}>{error}</p>}
        </>
      )}
    </div>
  );
}
