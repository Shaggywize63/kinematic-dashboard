'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, AlertCircle } from 'lucide-react';
import { API_BASE_URL } from '../../../lib/api';
import { saveSession, landingRouteFor, detectIdentitySwitch, recordLoginIdentity } from '../../../lib/auth';
import { setStoredProjectKey } from '../../../lib/projects';
import BrandLogo from '../../../components/shared/BrandLogo';
import { T } from '../../../components/ui';
import { toast } from 'sonner';

/**
 * Lands here straight from GoTrue's own /authorize redirect (Phase 4 — SSO).
 * GoTrue's implicit flow puts the session in the URL FRAGMENT
 * (#access_token=...&refresh_token=...), which never reaches a server — so
 * this page's only job is to read it client-side and hand the access_token
 * to the backend's POST /auth/sso/:provider/complete, which matches it
 * against an existing user row and returns the normal login payload.
 */
export default function SsoCallbackPage() {
  const router = useRouter();
  const [error, setError] = useState('');

  useEffect(() => {
    void (async () => {
      const qs = new URLSearchParams(window.location.search);
      const project = qs.get('project') || 'kinematic';
      const provider = qs.get('provider') || '';

      const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      const hashError = hash.get('error_description') || hash.get('error');
      const accessToken = hash.get('access_token');
      const refreshToken = hash.get('refresh_token') || undefined;
      const expiresIn = hash.get('expires_in');

      if (hashError) {
        setError(decodeURIComponent(hashError.replace(/\+/g, ' ')));
        return;
      }
      if (!accessToken || !provider) {
        setError('Missing SSO session. Please try signing in again.');
        return;
      }

      try {
        const res = await fetch(
          `${API_BASE_URL}/api/v1/auth/sso/${encodeURIComponent(provider)}/complete?project=${encodeURIComponent(project)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              access_token: accessToken,
              refresh_token: refreshToken,
              expires_at: expiresIn ? Math.floor(Date.now() / 1000) + Number(expiresIn) : undefined,
            }),
          },
        );
        const json = await res.json();
        if (!res.ok || !json.success) {
          setError(json.error || 'Sign-in failed. Please try again.');
          return;
        }

        const user = json.data.user as Parameters<typeof saveSession>[0]['user'];
        setStoredProjectKey(project);
        saveSession({
          user,
          access_token: json.data.access_token,
          refresh_token: json.data.refresh_token,
          expires_at: json.data.expires_at ?? Math.floor(Date.now() / 1000) + 3600,
        });
        const switchWarning = detectIdentitySwitch(user, project);
        if (switchWarning) toast.warning(switchWarning, { duration: 15000 });
        recordLoginIdentity(user, project);
        router.replace(landingRouteFor(user));
      } catch {
        setError('Could not reach the server. Check your internet connection and try again.');
      }
    })();
  }, [router]);

  return (
    <main style={{
      minHeight: '100vh', width: '100%', background: T.canvas, color: T.text,
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 20, padding: 24,
    }}>
      <BrandLogo size={32} />
      {error ? (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, maxWidth: 380, textAlign: 'center' }}>
          <div role="alert" style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '10px 12px', borderRadius: T.radius.md, background: T.redWash, color: T.red, fontSize: 13, lineHeight: 1.45 }}>
            <AlertCircle size={15} strokeWidth={2} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{error}</span>
          </div>
          <a href="/login" style={{ color: T.text, fontWeight: 600, fontSize: 13.5, textDecoration: 'none', borderBottom: `1px solid ${T.borderStrong}` }}>
            Back to sign in
          </a>
        </div>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: T.dim, fontSize: 13.5 }}>
          <Loader2 size={16} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} />
          Signing you in…
          <style>{'@keyframes spin { to { transform: rotate(360deg); } }'}</style>
        </div>
      )}
    </main>
  );
}
