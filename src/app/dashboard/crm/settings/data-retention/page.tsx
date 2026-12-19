'use client';
/**
 * CRM Settings → Data Retention (DPDP §2A/§8(7)).
 *
 * One current retention window per category per client — not versioned like
 * the incentive plans (the purge cron only ever reads today's value, so
 * there is no "days already shown to someone" problem to protect). The thing
 * this page exists to make safe is the opposite direction: SHORTENING a
 * window can make rows that already exist immediately eligible for purge on
 * the next run. The backend can only know exactly how many by querying the
 * tables, so the flow is: save → if the server answers 409 with per-category
 * counts, show them plainly and require an explicit "Yes, I understand" →
 * resend with confirm:true. Legal hold, when on, skips the purge engine for
 * this client entirely regardless of the windows below.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, type ApiError, type RetentionCategory, type RetentionCategoryConfig, type RetentionConfig, type RetentionPreset } from '../../../../../lib/api';
import { useClient } from '../../../../../context/ClientContext';
import { usePageTitle } from '../../../../../lib/pageTitle';
import {
  Badge, Button, Card, EmptyState, Field, Input, PageHeader, Select, T, useIsCompact,
} from '../../../../../components/ui';

const CATEGORY_ORDER: RetentionCategory[] = ['leads', 'gps', 'selfie', 'voice'];
const CATEGORY_LABEL: Record<RetentionCategory, string> = {
  leads: 'Leads, contacts, deals & accounts',
  gps: 'Location trail & visit/security logs',
  selfie: 'Attendance & form-submission photos',
  voice: 'Call-recording audio',
};
const CATEGORY_HINT: Record<RetentionCategory, string> = {
  leads: 'Soft-deleted CRM rows — leads, contacts, deals and accounts.',
  gps: 'The GPS trail, visit logs, and security/SOS alerts.',
  selfie: 'Attendance check-in/out selfies and photos attached to filled forms.',
  voice: 'Recorded audio from calls.',
};
const PRESET_OPTIONS: Array<{ value: RetentionPreset; label: string }> = [
  { value: '90d', label: '90 days' },
  { value: '1yr', label: '1 year' },
  { value: '3yr', label: '3 years' },
  { value: 'contract_end', label: 'Until contract ends' },
  { value: 'custom', label: 'Custom…' },
];

function sameConfig(a: RetentionConfig | null, b: RetentionConfig | null): boolean {
  if (!a || !b) return a === b;
  return JSON.stringify(a) === JSON.stringify(b);
}

export default function DataRetentionPage() {
  usePageTitle('Data Retention');
  const compact = useIsCompact();
  const { selectedClientId } = useClient();

  const [loading, setLoading] = useState(true);
  const [noClient, setNoClient] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [isDefault, setIsDefault] = useState(false);

  const [saved, setSaved] = useState<RetentionConfig | null>(null);
  const [draft, setDraft] = useState<RetentionConfig | null>(null);
  const [confirmState, setConfirmState] = useState<{ message: string; newlyEligible: Partial<Record<RetentionCategory, number>> } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setNoClient(false);
    setConfirmState(null);
    try {
      const r = await api.getRetentionConfig();
      const d = (r as any)?.data ?? r;
      setSaved(d.config);
      setDraft(d.config);
      setIsDefault(!!d.isDefault);
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 400) setNoClient(true);
      else setError(err.message || 'Could not load the retention settings');
    } finally {
      setLoading(false);
    }
  }, [selectedClientId]);

  useEffect(() => { void load(); }, [load]);

  const dirty = !sameConfig(saved, draft);

  const setCategory = (cat: RetentionCategory, patch: Partial<RetentionCategoryConfig>) => {
    if (!draft) return;
    setDraft({ ...draft, [cat]: { ...draft[cat], ...patch } });
  };

  const problem = useMemo(() => {
    if (!draft) return null;
    for (const cat of CATEGORY_ORDER) {
      const c = draft[cat];
      if (c.preset === 'custom') {
        const n = Number(c.custom_days);
        if (!Number.isFinite(n) || n < 1 || n > 3650) return `${CATEGORY_LABEL[cat]}: a custom window must be 1–3650 days.`;
      }
    }
    return null;
  }, [draft]);

  async function save(confirm = false) {
    if (!draft || problem) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const body: Record<string, unknown> = {
        legal_hold: draft.legal_hold,
        leads: draft.leads,
        gps: draft.gps,
        selfie: draft.selfie,
        voice: draft.voice,
      };
      if (confirm) body.confirm = true;
      const r = await api.updateRetentionConfig(body);
      const d = (r as any)?.data ?? r;
      setSaved(d.config);
      setDraft(d.config);
      setIsDefault(false);
      setConfirmState(null);
      setNotice('Retention settings saved.');
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 409 && err.body && typeof err.body === 'object') {
        const body = err.body as { error?: string; newlyEligible?: Partial<Record<RetentionCategory, number>> };
        setConfirmState({
          message: body.error || 'This change would make existing data immediately eligible for purge.',
          newlyEligible: body.newlyEligible || {},
        });
      } else {
        setError(err.message || 'Could not save the retention settings');
      }
    } finally {
      setSaving(false);
    }
  }

  const reset = () => { setDraft(saved); setConfirmState(null); setError(null); };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, minWidth: 0 }}>
      <PageHeader
        icon="shield"
        eyebrow="CRM Settings"
        title="Data Retention"
        description="How long each category of data is kept before it's purged. Applies to the active client."
        compact={compact}
      />

      {error && (
        <Card padding={14} style={{ borderColor: T.red, background: T.redWash }}>
          <div style={{ fontSize: 13 }}>{error}</div>
        </Card>
      )}
      {notice && (
        <Card padding={14} style={{ borderColor: T.ok, background: T.okWash }}>
          <div style={{ fontSize: 13 }}>{notice}</div>
        </Card>
      )}

      {loading ? (
        <Card padding={30}><div style={{ textAlign: 'center', color: T.mute, fontSize: 13 }}>Loading…</div></Card>
      ) : noClient ? (
        <Card padding={0} style={{ overflow: 'hidden' }}>
          <div style={{ padding: 20 }}>
            <EmptyState
              title="Pick a client"
              description="Retention is configured per client. Choose one from the client picker above to view or edit its settings."
            />
          </div>
        </Card>
      ) : draft ? (
        <>
          <Card padding={compact ? 14 : 18} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 650, fontSize: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
                  Legal hold
                  {draft.legal_hold && <Badge tone="warn">Purge paused</Badge>}
                  {isDefault && <Badge tone="neutral">Org default — not yet saved for this client</Badge>}
                </div>
                <div style={{ fontSize: 12, color: T.mute, marginTop: 2, maxWidth: 560 }}>
                  When on, the purge engine skips every category below entirely for this client — use it while
                  a legal or regulatory hold is in force.
                </div>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, flexShrink: 0 }}>
                <input
                  type="checkbox"
                  checked={draft.legal_hold}
                  onChange={(e) => setDraft({ ...draft, legal_hold: e.target.checked })}
                />
                Hold all purging
              </label>
            </div>
          </Card>

          <Card padding={0} style={{ overflow: 'hidden' }}>
            <div style={{ padding: '14px 16px', borderBottom: `1px solid ${T.rule}` }}>
              <div style={{ fontWeight: 650, fontSize: 14 }}>Retention windows</div>
              <div style={{ fontSize: 12, color: T.mute, marginTop: 2 }}>
                Each category purges on its own schedule once data is older than its window.
              </div>
            </div>
            <div>
              {CATEGORY_ORDER.map((cat) => {
                const c = draft[cat];
                return (
                  <div key={cat} style={{ padding: '14px 16px', borderBottom: `1px solid ${T.rule}`, display: 'grid', gap: 12, gridTemplateColumns: compact ? '1fr' : 'minmax(0,1.4fr) 180px 140px', alignItems: 'start' }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 13.5 }}>{CATEGORY_LABEL[cat]}</div>
                      <div style={{ fontSize: 12, color: T.mute, marginTop: 2 }}>{CATEGORY_HINT[cat]}</div>
                    </div>
                    <Field label={compact ? 'Window' : undefined}>
                      <Select value={c.preset} onChange={(e) => setCategory(cat, { preset: e.target.value as RetentionPreset })}>
                        {PRESET_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </Select>
                    </Field>
                    {c.preset === 'custom' ? (
                      <Field label={compact ? 'Days' : undefined} hint="1–3650">
                        <Input
                          type="number" min={1} max={3650}
                          value={c.custom_days ?? ''}
                          onChange={(e) => setCategory(cat, { custom_days: e.target.value === '' ? null : Math.max(1, Math.min(3650, Math.floor(Number(e.target.value) || 0))) })}
                        />
                      </Field>
                    ) : <div />}
                  </div>
                );
              })}
            </div>
          </Card>

          {confirmState && (
            <Card padding={compact ? 14 : 18} style={{ borderColor: T.warn, background: T.warnWash }}>
              <div style={{ fontWeight: 650, fontSize: 13.5, marginBottom: 6 }}>This shortens a retention window</div>
              <div style={{ fontSize: 12.5, lineHeight: 1.5, marginBottom: 10 }}>{confirmState.message}</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 14 }}>
                {CATEGORY_ORDER.filter((cat) => (confirmState.newlyEligible[cat] ?? 0) > 0).map((cat) => (
                  <div key={cat} style={{ fontSize: 12.5, display: 'flex', justifyContent: 'space-between', gap: 12, maxWidth: 420 }}>
                    <span>{CATEGORY_LABEL[cat]}</span>
                    <span style={{ fontFamily: T.mono, fontWeight: 700 }}>{confirmState.newlyEligible[cat]} row{confirmState.newlyEligible[cat] === 1 ? '' : 's'}</span>
                  </div>
                ))}
              </div>
              <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12.5, marginBottom: 14 }}>
                <span>
                  These rows become eligible for permanent deletion on the next purge run. This is a one-time
                  effect of the change below — once purged, the data cannot be recovered.
                </span>
              </label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Button variant="danger" onClick={() => void save(true)} disabled={saving}>
                  {saving ? 'Saving…' : 'Yes, I understand — one-time effect, deletion is permanent'}
                </Button>
                <Button variant="secondary" onClick={() => setConfirmState(null)} disabled={saving}>Cancel</Button>
              </div>
            </Card>
          )}

          {problem && (
            <div style={{ padding: 10, borderRadius: 8, background: T.redWash, border: `1px solid ${T.red}`, fontSize: 12.5 }}>
              {problem}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <Button variant="primary" onClick={() => void save(false)} disabled={saving || !!problem || !dirty || !!confirmState}>
              {saving ? 'Saving…' : 'Save changes'}
            </Button>
            <Button variant="secondary" onClick={reset} disabled={saving || !dirty}>Discard changes</Button>
            {saved?.updated_at && (
              <span style={{ fontSize: 11.5, color: T.mute }}>
                Last saved {new Date(saved.updated_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
          </div>
        </>
      ) : null}

      <div style={{ fontSize: 11.5, color: T.mute, lineHeight: 1.6 }}>
        The purge engine reads these windows on each run; shortening one here only affects what happens
        going forward, except for rows that are already older than the new window — those are flagged above
        before the change is saved.
      </div>
    </div>
  );
}
