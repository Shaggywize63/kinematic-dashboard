'use client';
import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { toast } from 'sonner';
import { Check, Copy, KeyRound, Loader2, ShieldCheck, ShieldOff } from 'lucide-react';
import api, { type ApiError } from '../../lib/api';
import { Button, Card, Field, Input, T } from '../ui';

/**
 * "Two-factor authentication" card on My account — DPDP MFA. Three states:
 * off (Enable button), mid-enrollment (QR + manual secret + confirm code,
 * then a one-time recovery-codes screen), and on (status + Disable, which
 * re-asks for the current password, same bar as changing it).
 *
 * The QR is rendered client-side from the otpauth:// URI the backend
 * returns — the secret never touches a third-party image service.
 */
export default function MfaCard({ onEnabled }: { onEnabled?: () => void } = {}) {
  const [loading, setLoading] = useState(true);
  const [enabled, setEnabled] = useState(false);
  const [enabledAt, setEnabledAt] = useState<string | null>(null);
  // The ORG requires 2FA of this user. Their own switch stays visible but
  // "Turn off" does not — the backend refuses it with 403
  // MFA_REQUIRED_BY_POLICY, so offering the button would only produce an
  // error the user cannot act on.
  const [required, setRequired] = useState(false);

  // Enrollment flow
  const [enrolling, setEnrolling] = useState(false);
  const [secret, setSecret] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [confirmCode, setConfirmCode] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [copied, setCopied] = useState(false);

  // Disable flow
  const [disabling, setDisabling] = useState(false);
  const [disablePassword, setDisablePassword] = useState('');
  const [disableBusy, setDisableBusy] = useState(false);

  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.getMfaStatus();
      const d = (r as any)?.data ?? r;
      setEnabled(!!d.enabled);
      setEnabledAt(d.enabled_at ?? null);
      setRequired(!!d.required);
    } catch { /* leave at default (off) — the card still renders */ }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const startEnroll = async () => {
    setError('');
    setEnrolling(true);
    try {
      const r = await api.enrollMfa();
      const d = (r as any)?.data ?? r;
      setSecret(d.secret);
      setQrDataUrl(await QRCode.toDataURL(d.otpauth_url, { width: 220, margin: 1 }));
    } catch (e) {
      setError((e as ApiError)?.message || 'Could not start enrollment');
      setEnrolling(false);
    }
  };

  const confirmEnroll = async () => {
    if (!confirmCode.trim() || confirming) return;
    setConfirming(true);
    setError('');
    try {
      const r = await api.confirmMfaEnroll(confirmCode.trim());
      const d = (r as any)?.data ?? r;
      setRecoveryCodes(d.recovery_codes || []);
      setEnabled(true);
      setEnabledAt(new Date().toISOString());
      onEnabled?.();
    } catch (e) {
      setError((e as ApiError)?.message || 'That code doesn’t match. Check the time on your phone and try again.');
    } finally {
      setConfirming(false);
    }
  };

  const finishEnroll = () => {
    setEnrolling(false);
    setSecret('');
    setQrDataUrl('');
    setConfirmCode('');
    setRecoveryCodes(null);
    setCopied(false);
  };

  const copyRecoveryCodes = async () => {
    if (!recoveryCodes) return;
    try {
      await navigator.clipboard.writeText(recoveryCodes.join('\n'));
      setCopied(true);
      toast.success('Recovery codes copied');
    } catch { /* clipboard may be unavailable — the codes are still on screen */ }
  };

  const submitDisable = async () => {
    if (!disablePassword || disableBusy) return;
    setDisableBusy(true);
    setError('');
    try {
      await api.disableMfa(disablePassword);
      setEnabled(false);
      setEnabledAt(null);
      setDisabling(false);
      setDisablePassword('');
      toast.success('Two-factor authentication is now off.');
    } catch (e) {
      setError((e as ApiError)?.message || 'Could not disable two-factor authentication');
    } finally {
      setDisableBusy(false);
    }
  };

  return (
    <Card padding={22} style={{ marginTop: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <div style={{ width: 36, height: 36, borderRadius: 10, background: T.raised, display: 'flex', alignItems: 'center', justifyContent: 'center', color: T.dim, flexShrink: 0 }}>
          {enabled ? <ShieldCheck size={17} strokeWidth={1.7} /> : <ShieldOff size={17} strokeWidth={1.7} />}
        </div>
        <div>
          <div style={{ fontSize: 16, fontWeight: 700, color: T.text }}>Two-factor authentication</div>
          <div style={{ fontSize: 12.5, color: T.dim }}>
            {loading ? 'Checking…'
              : enabled ? 'On — an authenticator app code is required at every sign-in.'
              : required ? 'Required by your organisation — set it up to keep using Kinematic.'
              : 'Off — add a second step to sign-in with an authenticator app.'}
          </div>
        </div>
      </div>

      {error && <div role="alert" style={{ fontSize: 13, color: T.red, lineHeight: 1.4, marginBottom: 14 }}>{error}</div>}

      {loading ? null : recoveryCodes ? (
        // ── Recovery codes — shown exactly once, right after confirming ──
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: T.text }}>Save your recovery codes</div>
          <div style={{ fontSize: 12.5, color: T.dim, lineHeight: 1.5 }}>
            Each works once if you lose access to your authenticator app. This is the only time they’re shown — store them somewhere safe.
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, padding: 14, borderRadius: 10, background: 'var(--s3)', fontFamily: T.mono, fontSize: 13 }}>
            {recoveryCodes.map((c) => <div key={c}>{c}</div>)}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button variant="secondary" onClick={() => void copyRecoveryCodes()} icon={copied ? <Check size={15} strokeWidth={2} /> : <Copy size={15} strokeWidth={1.8} />}>
              {copied ? 'Copied' : 'Copy codes'}
            </Button>
            <Button variant="primary" onClick={finishEnroll}>Done</Button>
          </div>
        </div>
      ) : enrolling ? (
        // ── Enrollment: scan + confirm ──
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ fontSize: 13, color: T.dim, lineHeight: 1.5 }}>
            Scan this with your authenticator app (Google Authenticator, Authy, 1Password…), then enter the 6-digit code it shows.
          </div>
          {qrDataUrl && (
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qrDataUrl} alt="Scan with your authenticator app" width={180} height={180} style={{ borderRadius: 10, border: `1px solid ${T.border}` }} />
            </div>
          )}
          <div style={{ fontSize: 12, color: T.mute, textAlign: 'center' }}>
            Can’t scan? Enter this key manually: <span style={{ fontFamily: T.mono, fontWeight: 600, color: T.text }}>{secret}</span>
          </div>
          <Field label="Code from your app">
            <Input
              value={confirmCode}
              onChange={(e) => { setConfirmCode(e.target.value); setError(''); }}
              placeholder="123456"
              inputMode="numeric"
              style={{ height: 40, letterSpacing: '0.08em', textAlign: 'center', fontSize: 16 }}
            />
          </Field>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button
              variant="primary"
              onClick={() => void confirmEnroll()}
              disabled={confirming || !confirmCode.trim()}
              icon={confirming ? <Loader2 size={16} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} /> : undefined}
            >
              {confirming ? 'Confirming…' : 'Confirm & turn on'}
            </Button>
            <Button variant="secondary" onClick={finishEnroll} disabled={confirming}>Cancel</Button>
          </div>
        </div>
      ) : disabling ? (
        // ── Disable: re-ask for the current password ──
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ fontSize: 12.5, color: T.dim, lineHeight: 1.5 }}>
            Enter your current password to turn two-factor authentication off.
          </div>
          <Field label="Current password">
            <Input
              type="password"
              value={disablePassword}
              onChange={(e) => { setDisablePassword(e.target.value); setError(''); }}
              autoComplete="current-password"
              style={{ height: 40 }}
            />
          </Field>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button
              variant="danger"
              onClick={() => void submitDisable()}
              disabled={disableBusy || !disablePassword}
              icon={disableBusy ? <Loader2 size={16} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} /> : undefined}
            >
              {disableBusy ? 'Turning off…' : 'Turn off'}
            </Button>
            <Button variant="secondary" onClick={() => { setDisabling(false); setDisablePassword(''); setError(''); }} disabled={disableBusy}>Cancel</Button>
          </div>
        </div>
      ) : (
        // ── At rest: on or off ──
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {enabled ? (
            <>
              {required ? (
                <span style={{ fontSize: 12.5, color: T.dim }}>
                  Your organisation requires two-factor authentication, so it cannot be turned off.
                </span>
              ) : (
                <Button variant="secondary" onClick={() => setDisabling(true)} icon={<ShieldOff size={15} strokeWidth={1.8} />}>Turn off</Button>
              )}
              {enabledAt && (
                <span style={{ fontSize: 11.5, color: T.mute }}>
                  Turned on {new Date(enabledAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                </span>
              )}
            </>
          ) : (
            <Button variant="primary" onClick={() => void startEnroll()} icon={<KeyRound size={15} strokeWidth={1.8} />}>Enable two-factor authentication</Button>
          )}
        </div>
      )}
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </Card>
  );
}
