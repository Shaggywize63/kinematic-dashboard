'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { getStoredToken, getStoredUser, landingRouteFor } from '../../lib/auth';
import BrandLogo from '../../components/shared/BrandLogo';
import MfaCard from '../../components/account/MfaCard';
import { Button, Card, T } from '../../components/ui';

/**
 * Forced two-factor enrolment screen. The dashboard layout routes here when
 * the signed-in user's `mfa_setup_required` flag is true — i.e. their org's
 * policy (CRM Settings → Two-Factor Authentication) covers them and they have
 * not enrolled. Like /set-password, there is no nav out except signing out.
 *
 * The session is real: enrolment needs an authenticated call, so the tokens
 * could not have been withheld. This page is what stops a covered user from
 * simply ignoring the requirement and carrying on.
 *
 * It renders the SAME MfaCard as My account rather than a second copy of the
 * QR / confirm / recovery-codes flow — one enrolment implementation, so the
 * two can never drift. The card calls back once enrolment lands, which is
 * what reveals the "Continue" button.
 */
export default function Setup2faPage() {
  const router = useRouter();
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!getStoredToken()) router.replace('/login');
  }, [router]);

  const continueIn = () => {
    // Clear the flag on the cached user so the layout stops redirecting here;
    // the next /auth/me will confirm it server-side.
    try {
      const raw = localStorage.getItem('kinematic_user');
      if (raw) {
        const u = JSON.parse(raw);
        u.mfa_setup_required = false;
        localStorage.setItem('kinematic_user', JSON.stringify(u));
      }
    } catch { /* ignore cache write failure */ }
    router.replace(landingRouteFor(getStoredUser()));
  };

  return (
    <div style={{ minHeight: '100dvh', background: T.canvas, display: 'flex', justifyContent: 'center', padding: '48px 16px' }}>
      <div style={{ width: '100%', maxWidth: 560 }}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, marginBottom: 24 }}>
          <BrandLogo size={44} />
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontSize: 20, fontWeight: 750, color: T.text, display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'center' }}>
              <ShieldCheck size={19} strokeWidth={1.8} /> Set up two-factor authentication
            </div>
            <div style={{ fontSize: 13.5, color: T.dim, lineHeight: 1.6, marginTop: 8 }}>
              Your organisation requires a second step at sign-in. Set it up now to carry on —
              it takes about a minute and you only do it once.
            </div>
          </div>
        </div>

        <MfaCard onEnabled={() => setDone(true)} />

        {done && (
          <Card padding={18} style={{ marginTop: 16 }}>
            <div style={{ fontSize: 13.5, color: T.text, lineHeight: 1.6, marginBottom: 12 }}>
              Two-factor authentication is on. Save your recovery codes somewhere safe before you continue —
              they are the only way back in if you lose your phone.
            </div>
            <Button variant="primary" onClick={continueIn}>Continue to Kinematic</Button>
          </Card>
        )}
      </div>
    </div>
  );
}
