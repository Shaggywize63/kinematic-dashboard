'use client';
import { useState, FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { AlertCircle, KeyRound, Loader2, ShieldCheck } from 'lucide-react';
import { API_BASE_URL } from '../../../lib/api';
import { saveSession, landingRouteFor, detectIdentitySwitch, recordLoginIdentity } from '../../../lib/auth';
import { getStoredProjectKey } from '../../../lib/projects';
import BrandLogo from '../../../components/shared/BrandLogo';
import { Button, Field, Input, T } from '../../../components/ui';

/**
 * DPDP MFA second-factor step. Lands here from /login with a `pending` id in
 * the URL — the backend already checked the password but is holding the real
 * session until this page presents a valid TOTP (or one-time recovery) code.
 *
 * Deliberately a raw fetch, not api.post(): there's no session yet, and
 * ApiClient.request()'s 401 handling tries a token refresh / dead-session
 * redirect, which would fight an "incorrect code" response here. Mirrors
 * /login/sso-callback for the same reason.
 */
export default function MfaChallengePage() {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const pendingId = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('pending') : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pendingId || !code.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/auth/mfa/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mfa_pending_id: pendingId, code: code.trim() }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setError(json?.error || 'Incorrect code. Try again.');
        if (json?.code === 'MFA_SESSION_EXPIRED' || json?.code === 'MFA_TOO_MANY_ATTEMPTS') {
          // Dead end — send them back to re-enter their password rather than
          // let them keep guessing against an id that's already gone.
          setTimeout(() => router.push('/login'), 2500);
        }
        return;
      }

      const project = getStoredProjectKey() || 'kinematic';
      const user = json.data.user as Parameters<typeof saveSession>[0]['user'];
      saveSession({
        user,
        access_token: json.data.access_token,
        refresh_token: json.data.refresh_token,
        expires_at: json.data.expires_at ?? Math.floor(Date.now() / 1000) + 86400,
      });
      const switchWarning = detectIdentitySwitch(user, project);
      if (switchWarning) toast.warning(switchWarning, { duration: 15000 });
      recordLoginIdentity(user, project);
      router.push(landingRouteFor(user));
    } catch {
      setError('Could not reach the server. Check your internet connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  if (!pendingId) {
    return (
      <main style={{ minHeight: '100vh', width: '100%', background: T.canvas, color: T.text, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 }}>
        <BrandLogo size={32} />
        <div style={{ fontSize: 13.5, color: T.dim }}>That sign-in link is missing its code. Please sign in again.</div>
        <a href="/login" style={{ color: T.text, fontWeight: 600, fontSize: 13.5, textDecoration: 'none', borderBottom: `1px solid ${T.borderStrong}` }}>Back to sign in</a>
      </main>
    );
  }

  return (
    <main style={{ minHeight: '100vh', width: '100%', background: T.canvas, color: T.text, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <style>{'@keyframes spin { to { transform: rotate(360deg); } }'}</style>
      <div style={{ width: '100%', maxWidth: 380, display: 'flex', flexDirection: 'column', gap: 20 }}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, textAlign: 'center' }}>
          <BrandLogo size={30} />
          <div style={{ width: 44, height: 44, borderRadius: 12, background: T.raised, display: 'flex', alignItems: 'center', justifyContent: 'center', color: T.dim, marginTop: 6 }}>
            <ShieldCheck size={20} strokeWidth={1.7} />
          </div>
          <h1 style={{ margin: 0, fontFamily: T.heading, fontSize: 21, fontWeight: 700 }}>Two-factor verification</h1>
          <p style={{ margin: 0, fontSize: 13, color: T.dim, lineHeight: 1.5 }}>
            Enter the 6-digit code from your authenticator app, or one of your recovery codes.
          </p>
        </div>

        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Field label="Code" htmlFor="mfa-code">
            <div style={{ position: 'relative' }}>
              <KeyRound size={15} strokeWidth={1.8} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: T.mute, pointerEvents: 'none' }} />
              <Input
                id="mfa-code"
                value={code}
                onChange={(e) => { setCode(e.target.value); setError(''); }}
                placeholder="123456"
                inputMode="numeric"
                autoFocus
                autoComplete="one-time-code"
                style={{ height: 40, paddingLeft: 36, letterSpacing: '0.08em', textAlign: 'center', fontSize: 16 }}
              />
            </div>
          </Field>

          {error && (
            <div role="alert" style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '10px 12px', borderRadius: T.radius.md, background: T.redWash, color: T.red, fontSize: 13, lineHeight: 1.45 }}>
              <AlertCircle size={15} strokeWidth={2} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{error}</span>
            </div>
          )}

          <Button
            type="submit"
            variant="primary"
            disabled={busy || !code.trim()}
            style={{ height: 40, width: '100%', fontSize: 14 }}
            icon={busy ? <Loader2 size={16} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} /> : undefined}
          >
            {busy ? 'Verifying…' : 'Verify'}
          </Button>
        </form>

        <a href="/login" style={{ textAlign: 'center', color: T.dim, fontWeight: 600, fontSize: 12.5, textDecoration: 'none' }}>Back to sign in</a>
      </div>
    </main>
  );
}
