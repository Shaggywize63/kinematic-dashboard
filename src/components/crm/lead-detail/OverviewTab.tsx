'use client';
import { useMemo, useState } from 'react';
import { CalendarClock, MessageSquareText, Store } from 'lucide-react';
import type { LeadUpdate } from '../../../lib/crmApi';
import type { FieldHelpers } from '../../../lib/crmFieldOverrides';
import LeadDetailsPanel from '../LeadDetailsPanel';
import OwnerAvatar from '../shared/OwnerAvatar';
import SignedImage, { openSignedUrl } from '../../shared/SignedImage';
import { renderMentions } from '../../messaging/MentionInput';
import { Button, T } from '../../ui';
import ContactCard from './ContactCard';
import LeadContactsCard from './LeadContactsCard';
import LeadDuplicateCard from './LeadDuplicateCard';
import LeadEnrichmentCard from './LeadEnrichmentCard';
import LeadPrequalCard from './LeadPrequalCard';
import OutreachSequenceCard from './OutreachSequenceCard';
import LeadRequirementCard from './LeadRequirementCard';
import LeadSentimentCard from './LeadSentimentCard';
import { ActivityRow } from './FeedItems';
import EditActivityModal from '../EditActivityModal';
import SectionCard from './SectionCard';
import type { Contact } from '../../../types/crm';
import { useActivityActions } from './useActivityActions';
import { CompleteActivityDialog } from '../spark/SparkActivityFields';
import { fmtIST, isActionable, relTime, type DetailActivity } from './format';
import type { LeadTab, LifecycleLead } from './types';

const UP_NEXT_MAX = 3;

/** At-a-glance tab: what's due, the latest word on the lead, how to reach them, and every captured field. */
export default function OverviewTab({
  lead, fields, contactFields, sections, contacts, canEditContacts = false, hideEmail, activities, latestUpdate, campaigns, leadCampaign, waPrefill, displayName, onPatch, onActivitiesChanged, onOpenTab,
}: {
  lead: LifecycleLead;
  fields: FieldHelpers;
  /**
   * Per-client section switches (Client Management → Pages & Sections). Already settled by the page: it only
   * answers true once the settings are back, so a card the admin switched off never flashes up first.
   */
  sections: {
    show: (key: string) => boolean;
    labelFor: (key: string, fallback?: string) => string;
    /** Only an admin's explicit override — for cards that already derive their own title. */
    labelOverride: (key: string) => string | undefined;
  };
  // Field-override helper scoped to the `contact` entity (contacts are a
  // separate built-in-field namespace from the lead), for the captured
  // contact-persons card.
  contactFields: FieldHelpers;
  // Contact-persons captured on this lead (B2B); empty for non-B2B / older leads.
  contacts: Contact[];
  // Whether the viewer may edit a captured contact's requirement inline (admin / lead creator).
  canEditContacts?: boolean;
  hideEmail: boolean;
  activities: DetailActivity[];
  latestUpdate: LeadUpdate | null;
  campaigns: string[];
  leadCampaign: string | null;
  waPrefill: string;
  displayName: string;
  onPatch: (patch: Record<string, unknown>, toastText: string) => Promise<void>;
  onActivitiesChanged: () => void;
  onOpenTab: (t: LeadTab) => void;
}) {
  const { busyId, setStatus, remove, completing, closeCompleting, completedWithOutcome } = useActivityActions(onActivitiesChanged);
  // The activity being edited in the full form (reschedule a due date, change subject/notes/assignees…).
  const [editing, setEditing] = useState<DetailActivity | null>(null);
  const upcoming = useMemo(() => {
    const t = (a: DetailActivity) => (a.due_at ? new Date(a.due_at).getTime() : Number.POSITIVE_INFINITY);
    return activities.filter(isActionable).sort((a, b) => t(a) - t(b));
  }, [activities]);
  const shown = upcoming.slice(0, UP_NEXT_MAX);
  const overdue = upcoming.some((a) => a.due_at && new Date(a.due_at).getTime() < Date.now());
  // The denormalised column covers a lead whose update list hasn't loaded (or was truncated).
  const noteText = latestUpdate?.body ?? lead.latest_update ?? null;
  const noteAt = latestUpdate?.created_at ?? lead.latest_update_at ?? null;

  // Walk-in "Not Purchased" highlight — surfaces the capture reason + key
  // details at the top of the overview when this is a walk-in lead, mirroring
  // the Android My Calls WalkInDetailsCard. Reads the shared custom_fields
  // contract written by the walk-in capture form (web + Android).
  const walkIn = useMemo(() => {
    const cf = (lead.custom_fields as Record<string, unknown> | null) ?? {};
    const str = (k: string): string | null => {
      const v = cf[k];
      return typeof v === 'string' && v.trim() ? v.trim() : null;
    };
    const isWalkIn = str('campaign') === 'Walk-in' || cf.purchase_status === 'not_purchased' || !!str('not_purchase_reason');
    if (!isWalkIn) return null;
    const reason = str('not_purchase_reason');
    const details: Array<[string, string]> = [];
    const add = (label: string, k: string, prefix = '') => { const v = str(k); if (v) details.push([label, `${prefix}${v}`]); };
    add('Visit date', 'visit_date');
    add('Store branch', 'store_branch');
    add('Marketing employee', 'marketing_employee');
    add('Gold rate', 'gold_rate', '₹');
    add('Total weight', 'total_weight_gm', '');
    add('Estimate', 'estimate_amount', '₹');
    add('Discount', 'discount_value');
    add('Final price', 'estimated_final_price', '₹');
    add('Follow-up', 'next_follow_up_date');
    add('Items shown', 'items_viewed');
    add('Remarks', 'estimate_remarks');
    const other = str('not_purchase_reason_other');
    const photos = Array.isArray(cf.items_viewed_photos)
      ? (cf.items_viewed_photos as unknown[]).filter((u): u is string => typeof u === 'string' && !!u.trim())
      : [];
    return { reason: reason === 'Other' && other ? `Other — ${other}` : reason, details, photos };
  }, [lead.custom_fields]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {completing && <CompleteActivityDialog activity={completing} onClose={closeCompleting} onDone={completedWithOutcome} />}
      {editing && (
        <EditActivityModal
          activity={editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); onActivitiesChanged(); }}
        />
      )}
      {walkIn && (
        <SectionCard title="Walk-in · Not purchased" icon={Store} accent={T.red}>
          {walkIn.reason && (
            <div style={{ display: 'inline-block', padding: '5px 12px', borderRadius: 999, background: T.redWash, color: T.red, fontSize: 13, fontWeight: 700, marginBottom: walkIn.details.length ? 12 : 0 }}>
              Reason: {walkIn.reason}
            </div>
          )}
          {walkIn.details.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px 16px' }}>
              {walkIn.details.map(([label, value]) => (
                <div key={label}>
                  <div style={{ fontSize: 11, color: T.mute, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.4 }}>{label}</div>
                  <div style={{ fontSize: 13.5, color: T.text, marginTop: 2, overflowWrap: 'anywhere' }}>{value}</div>
                </div>
              ))}
            </div>
          )}
          {walkIn.photos.length > 0 && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: walkIn.details.length ? 12 : 0 }}>
              {walkIn.photos.map((url) => (
                <a key={url} href={url} onClick={(e) => openSignedUrl(e, url)} target="_blank" rel="noopener noreferrer">
                  <SignedImage src={url} alt="Item shown" style={{ width: 84, height: 84, objectFit: 'cover', borderRadius: 10, border: `1px solid ${T.border}` }} />
                </a>
              ))}
            </div>
          )}
        </SectionCard>
      )}

      {shown.length > 0 && sections.show('lead_detail.activities') && (
        <SectionCard
          title={sections.labelFor('lead_detail.activities', 'Up next')}
          icon={CalendarClock}
          count={upcoming.length}
          accent={overdue ? T.red : T.info}
          aside={upcoming.length > UP_NEXT_MAX ? <Button size="sm" variant="ghost" onClick={() => onOpenTab('timeline')}>See all {upcoming.length}</Button> : undefined}
        >
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {shown.map((a, i) => (
              <ActivityRow
                key={a.id}
                a={a}
                upcoming
                last={i === shown.length - 1}
                leadCampaign={leadCampaign}
                busy={busyId === a.id}
                onStatus={(s) => setStatus(a, s)}
                onEdit={() => setEditing(a)}
                onDelete={() => remove(a)}
              />
            ))}
          </ul>
        </SectionCard>
      )}

      {noteText && sections.show('lead_detail.recent_updates') && (
        <SectionCard
          title={sections.labelFor('lead_detail.recent_updates', 'Latest update')}
          icon={MessageSquareText}
          aside={<Button size="sm" variant="ghost" onClick={() => onOpenTab('timeline')}>Open timeline</Button>}
        >
          <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
            {latestUpdate?.author_name && <OwnerAvatar name={latestUpdate.author_name} size={30} />}
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 12.5, color: T.dim }}>
                {latestUpdate?.author_name && <strong style={{ color: T.text, fontWeight: 650 }}>{latestUpdate.author_name}</strong>}
                {noteAt && <span style={{ marginLeft: latestUpdate?.author_name ? 8 : 0, color: T.mute }} title={fmtIST(noteAt)}>{relTime(noteAt)}</span>}
              </div>
              <div style={{ marginTop: 4, fontSize: 13.5, lineHeight: 1.55, color: T.text, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', display: '-webkit-box', WebkitLineClamp: 5, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                {renderMentions(noteText)}
              </div>
            </div>
          </div>
        </SectionCard>
      )}

      {/* Module 2 (conversational pre-qualification bot): WhatsApp pre-qual
          conversation status + a manual "start" action. Self-fetches, so no
          gate here beyond the lead existing — the manual start itself is
          gated server-side by crm_settings.config.ai_prequal_enabled. */}
      <LeadPrequalCard leadId={lead.id} />

      {/* Module 8 (AI-drafted outreach sequences): one LLM call drafts a
          multi-step follow-up plan for a rep to review and activate; from
          there a backend sweep sends each due step with no further LLM
          calls. Self-fetches, like the pre-qual card above. */}
      <OutreachSequenceCard leadId={lead.id} />

      {/* Module 4 (lead enrichment): the lead's own enrichment_* columns —
          no fetch of its own, just a manual "Enrich now" re-run action. */}
      <LeadEnrichmentCard
        leadId={lead.id}
        industry={lead.enrichment_industry}
        companySize={lead.enrichment_company_size}
        valueBand={lead.enrichment_value_band}
        urgency={lead.enrichment_urgency}
        summary={lead.enrichment_summary}
        updatedAt={lead.enrichment_updated_at}
      />

      {/* Module 5 (semantic duplicate detection): the lead's own duplicate_*
          columns — no fetch of its own beyond resolving the matched lead's
          name. Shown unconditionally like the other AI cards above; it
          renders to a quiet "check" prompt when there's no active flag. */}
      <LeadDuplicateCard
        leadId={lead.id}
        duplicateOfLeadId={lead.duplicate_of_lead_id}
        confidence={lead.duplicate_confidence}
        reason={lead.duplicate_reason}
        checkedAt={lead.duplicate_checked_at}
        dismissed={lead.duplicate_dismissed}
      />

      {/* Module 6 (sentiment-triggered escalation): the lead's own
          sentiment_* / escalation columns — no fetch of its own. A reading only
          ever comes from an inbound WhatsApp reply or a rep note, so there's
          no manual re-check button here, just the manager's acknowledge. */}
      <LeadSentimentCard
        leadId={lead.id}
        label={lead.sentiment_label}
        score={lead.sentiment_score}
        reason={lead.sentiment_reason}
        updatedAt={lead.sentiment_updated_at}
        lastEscalatedAt={lead.last_escalated_at}
        acknowledgedAt={lead.escalation_acknowledged_at}
      />

      <ContactCard
        lead={lead}
        fields={fields}
        hideEmail={hideEmail}
        onPatch={onPatch}
        waPrefill={waPrefill}
        displayName={displayName}
        campaigns={campaigns}
      />

      {/* The lead's own requirement + its make/product/qty lines (Spark & Ray) —
          surfaced on the detail page for any lead type, since the header only
          shows the requirement abbreviated. Renders nothing without one. */}
      {sections.show('lead_detail.products') && (
        <LeadRequirementCard leadId={lead.id} requirement={lead.requirement} fields={fields} title={sections.labelOverride('lead_detail.products')} />
      )}

      {/* Contact-persons + requirements captured on this lead — the revisit
          view, so opening an already-visited lead shows who was logged on it. */}
      {sections.show('lead_detail.contacts') && (
        <LeadContactsCard contacts={contacts} fields={contactFields} canEdit={canEditContacts} title={sections.labelOverride('lead_detail.contacts')} />
      )}

      {/* Comprehensive categorised detail panel — every lead field grouped by Contact / Company / Personal /
          Address / Custom / Consent, hiding any group with no populated values. Gated through `fields`. */}
      <LeadDetailsPanel lead={lead} fields={fields} sectionCfg={sections} onPatch={(patch) => onPatch(patch as Record<string, unknown>, 'Updated')} />
    </div>
  );
}
