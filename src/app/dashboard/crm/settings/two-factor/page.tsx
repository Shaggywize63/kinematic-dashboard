'use client';
/**
 * CRM Settings → Two-Factor Authentication (DPDP §8 security safeguards).
 *
 * Per-user 2FA is opt-in from My account. This page is the ORG's requirement
 * laid over that choice: once a scope is set, a covered user who has not
 * enrolled is held at the enrolment step after sign-in (the backend returns
 * `user.mfa_setup_required`), and cannot turn 2FA back off while covered.
 *
 * ## Why "Admins only" is the default recommendation
 *
 * Enrolment (QR, confirm code, recovery codes) exists on the WEB dashboard
 * only — neither mobile app can enrol a user yet. "Everyone" therefore asks
 * field reps who may never open the dashboard to satisfy a step their app has
 * no screen for; they would have to enrol on the web first. The page says so
 * rather than letting an admin discover it on a Monday morning.
 *
 * The impact counts come from the server (how many users each scope covers vs.
 * how many would still need to enrol) so the switch is never thrown blind.
 */
import { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, ShieldOff, Smartphone, Users } from 'lucide-react';
import { api, type ApiError } from '../../../../../lib/api';
import { usePageTitle } from '../../../../../lib/pageTitle';
import { Badge, Button, Card, PageHeader, T, useIsCompact } from '../../../../../components/ui';

type Scope = 'off' | 'admins' | 'all';

interface Impact { covered: number; pending: number }

const OPTIONS: Array<{ value: Scope; label: string; desc: string }> = [
  {
    value: 'off',
    label: 'Not required',
    desc: 'Each person decides for themselves in My account. Nobody is asked to set it up.',
  },
  {
    value: 'admins',
    label: 'Admins only',
    desc: 'Required of admin, super admin and main admin accounts — the ones that can change settings, users and data for everyone. They work in this dashboard, so they can always complete the setup.',
  },
  {
    value: 'all',
    label: 'Everyone',
    desc: 'Required of every active user, field reps included. Reps must set it up on this dashboard first — the mobile apps cannot do the setup yet.',
  },
];

export default function TwoFactorPolicyPage() {
  usePageTitle('Two-Factor Authentication');
  const compact = useIsCompact();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<Scope | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [scope, setScope] = useState<Scope>('off');
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [impact, setImpact] = useState<{ admins: Impact; all: Impact } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await api.getMfaPolicy();
      const d = (r as unknown as { data?: unknown })?.data ?? r;
      const p = d as { require: Scope; updated_at: string | null; impact: { admins: Impact; all: Impact } };
      setScope(p.require);
      setUpdatedAt(p.updated_at);
      setImpact(p.impact);
    } catch (e) {
      setError((e as ApiError)?.message || 'Could not load the two-factor policy.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const choose = async (next: Scope) => {
    if (next === scope || saving) return;
    setSaving(next);
    setError(null);
    setNotice(null);
    try {
      await api.setMfaPolicy(next);
      setScope(next);
      setUpdatedAt(new Date().toISOString());
      setNotice(
        next === 'off'
          ? 'Two-factor authentication is no longer required. Anyone who has it on keeps it.'
          : 'Saved. Covered users who have not set it up will be asked to at their next sign-in.',
      );
      // Impact shifts as people enrol, so re-read rather than guess.
      void load();
    } catch (e) {
      setError((e as ApiError)?.message || 'Could not update the policy.');
    } finally {
      setSaving(null);
    }
  };

  const pending = scope === 'admins' ? impact?.admins.pending : scope === 'all' ? impact?.all.pending : 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        title="Two-Factor Authentication"
        description="Require a second step at sign-in for the people who need it most."
      />

      {error && (
        <Card padding={16}>
          <div role="alert" style={{ fontSize: 13.5, color: T.red, lineHeight: 1.5 }}>{error}</div>
        </Card>
      )}
      {notice && (
        <Card padding={16}>
          <div style={{ fontSize: 13.5, color: T.text, lineHeight: 1.5 }}>{notice}</div>
        </Card>
      )}

      <Card padding={compact ? 16 : 22}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 6 }}>
          <div style={{ width: 36, height: 36, borderRadius: 10, background: T.raised, display: 'flex', alignItems: 'center', justifyContent: 'center', color: T.dim, flexShrink: 0 }}>
            {scope === 'off' ? <ShieldOff size={17} strokeWidth={1.7} /> : <ShieldCheck size={17} strokeWidth={1.7} />}
          </div>
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, color: T.text }}>Who must use two-factor authentication</div>
            <div style={{ fontSize: 12.5, color: T.dim }}>
              {loading ? 'Loading…' : updatedAt
                ? `Last changed ${new Date(updatedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}`
                : 'Never changed — using the default.'}
            </div>
          </div>
        </div>

        {!loading && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 16 }}>
            {OPTIONS.map((o) => {
              const active = scope === o.value;
              const counts = o.value === 'admins' ? impact?.admins : o.value === 'all' ? impact?.all : null;
              return (
                <button
                  key={o.value}
                  type="button"
                  onClick={() => void choose(o.value)}
                  disabled={saving !== null}
                  style={{
                    textAlign: 'left',
                    display: 'flex',
                    gap: 12,
                    alignItems: 'flex-start',
                    padding: 14,
                    borderRadius: 10,
                    cursor: saving ? 'default' : 'pointer',
                    background: active ? T.raised : 'transparent',
                    border: `1px solid ${active ? T.info : T.border}`,
                    fontFamily: 'inherit',
                  }}
                >
                  <div style={{ marginTop: 2, color: active ? T.info : T.dim }}>
                    {o.value === 'off' ? <ShieldOff size={16} strokeWidth={1.7} />
                      : o.value === 'admins' ? <Users size={16} strokeWidth={1.7} />
                      : <Smartphone size={16} strokeWidth={1.7} />}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 14, fontWeight: 650, color: T.text }}>{o.label}</span>
                      {active && <Badge tone="ok">Current</Badge>}
                      {o.value === 'admins' && <Badge tone="info">Recommended</Badge>}
                      {saving === o.value && <span style={{ fontSize: 12, color: T.dim }}>Saving…</span>}
                    </div>
                    <div style={{ fontSize: 12.5, color: T.dim, lineHeight: 1.5, marginTop: 3 }}>{o.desc}</div>
                    {counts && (
                      <div style={{ fontSize: 12, color: T.mute, marginTop: 6 }}>
                        Covers {counts.covered + counts.pending} user{counts.covered + counts.pending === 1 ? '' : 's'}
                        {counts.pending > 0
                          ? ` — ${counts.pending} still ${counts.pending === 1 ? 'needs' : 'need'} to set it up`
                          : ' — all of them already have it on'}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </Card>

      {!loading && scope !== 'off' && (pending ?? 0) > 0 && (
        <Card padding={16}>
          <div style={{ fontSize: 13, color: T.dim, lineHeight: 1.6 }}>
            <strong style={{ color: T.text }}>{pending} user{pending === 1 ? '' : 's'}</strong> will be asked to set up
            two-factor authentication the next time they sign in, and cannot use the app until they do. They set it up at{' '}
            <strong style={{ color: T.text }}>My account → Two-factor authentication</strong> on this dashboard. The mobile
            apps can ask for a code at sign-in, but cannot do the initial setup yet.
          </div>
        </Card>
      )}

      <Card padding={16}>
        <div style={{ fontSize: 12.5, color: T.mute, lineHeight: 1.6 }}>
          You must have two-factor authentication on for your own account before choosing a scope that covers you —
          otherwise you would be held at your own setup step at the next sign-in. Turn it on at{' '}
          <Button href="/dashboard/profile" size="sm" variant="secondary">My account</Button>
        </div>
      </Card>
    </div>
  );
}
