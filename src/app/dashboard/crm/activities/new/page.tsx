'use client';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { CalendarPlus, Check, ClipboardList, Link2, type LucideIcon } from 'lucide-react';
import { InlineIcon, PageIcon } from '../../../../../components/ui/PageIcon';
import { crmActivities, crmAi, crmLeads, crmContacts, crmDeals, crmAccounts, type ExtractedActivity } from '../../../../../lib/crmApi';
import { InlineActivityVoiceCapture } from '../../../../../components/crm/VoiceCaptureOverlay';
import { leadOptionLabel } from '../../../../../lib/leadLabel';
import api from '../../../../../lib/api';
import { getStoredUser } from '../../../../../lib/auth';
import { isFirstVisitTenant } from '../../../../../lib/clientFeatures';
import { useClient } from '../../../../../context/ClientContext';
import type { Lead } from '../../../../../types/crm';
import UserSearchSelect, { type UserOption } from '../../../../../components/crm/shared/UserSearchSelect';
import { useActivityTypes } from '../../../../../lib/activityTypes';
import ActivityTypePicker from '../../../../../components/crm/shared/ActivityTypePicker';
import ActivityPhotoField from '../../../../../components/crm/shared/ActivityPhotoField';
import CustomFieldsSection from '../../../../../components/crm/CustomFieldsSection';
import { isB2bClientActive } from '../../../../../lib/b2bClient';
import { activityOutcomeError, apiErrorText, outcomeForCreate, sparkActivityFields } from '../../../../../lib/sparkAccounts';
import { AssigneeChips, FormSerialInput, OutcomeField, ProductChips, useProductCatalogue } from '../../../../../components/crm/spark/SparkActivityFields';


const ENTITY_TYPES = [
  { value: '', label: '— None —' },
  { value: 'lead', label: 'Lead' },
  { value: 'contact', label: 'Contact' },
  { value: 'deal', label: 'Deal' },
  { value: 'account', label: 'Account' },
];

type EntityOption = { id: string; label: string; raw?: Record<string, unknown> };

/** One link in the "what this activity is for" breadcrumb (Company → Lead → Contact). */
type ContextLink = { role: string; name: string };

/**
 * The customer chain behind a linked entity, so the Log Activity form can show WHICH
 * company / lead / contact the activity is being recorded against — not just a bare name.
 * Empty links are dropped. Mirrors the lead identity chain (account → requirement → contact).
 */
function linkedContext(type: string, r: Record<string, unknown> | null | undefined): ContextLink[] {
  if (!r) return [];
  const s = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const firstLine = (v: unknown): string => s(v).split('\n')[0].replace(/^•\s*/, '').trim();
  const pc = r.primary_contact as { name?: string } | null | undefined;
  const company = s(r.account_name) || s(r.company);
  const links: ContextLink[] = [];
  if (type === 'lead') {
    if (company) links.push({ role: 'Company', name: company });
    const req = firstLine(r.requirement) || s(r.ref_no);
    if (req) links.push({ role: 'Lead', name: req.length > 48 ? `${req.slice(0, 47).trimEnd()}…` : req });
    const person = s(r.contact_name) || s(pc?.name) || [s(r.first_name), s(r.last_name)].filter(Boolean).join(' ').trim();
    if (person) links.push({ role: 'Contact', name: person });
  } else if (type === 'contact') {
    if (company) links.push({ role: 'Company', name: company });
    const person = s(r.full_name) || [s(r.first_name), s(r.last_name)].filter(Boolean).join(' ').trim() || s(r.email);
    if (person) links.push({ role: 'Contact', name: person });
  } else if (type === 'deal') {
    const title = s(r.title) || s(r.name);
    if (title) links.push({ role: 'Deal', name: title });
    if (company) links.push({ role: 'Company', name: company });
  } else if (type === 'account') {
    const name = s(r.name);
    if (name) links.push({ role: 'Account', name });
  }
  return links;
}

// <input type="datetime-local"> reads and writes local time as "YYYY-MM-DDTHH:mm".
const toLocalInput = (d: Date): string => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

// "Paste a note" smart fill — the typed-text sibling of InlineActivityVoiceCapture,
// for a rep who'd rather type than dictate (or whose browser has no Web Speech
// support). Same endpoint (`/crm/ai/extract-activity`), same onExtracted contract.
function ActivityTextSmartFill({ onExtracted }: { onExtracted: (e: ExtractedActivity) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const fill = async () => {
    const t = text.trim();
    if (t.length < 3 || busy) return;
    setBusy(true);
    try {
      const data = await crmAi.extractActivity({ transcript: t, now: new Date().toISOString() });
      onExtracted(data);
      setText('');
      setOpen(false);
    } catch (e) {
      toast.error(apiErrorText(e, "Couldn't read that — try again, or fill the fields in below."));
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} style={{
        background: 'none', border: 'none', padding: 0, marginBottom: 14,
        color: 'var(--red)', fontSize: 12.5, fontWeight: 600, cursor: 'pointer',
      }}>
        Or paste a note to fill this in
      </button>
    );
  }

  return (
    <div style={{ marginBottom: 18 }}>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={2}
        autoFocus
        placeholder={'e.g. "called Ravi, interested, wants a quote by Friday" or "follow up with Acme tomorrow about the TMT order"'}
        style={{
          width: '100%', fontFamily: 'inherit', fontSize: 13, resize: 'vertical',
          padding: '10px 12px', borderRadius: 8, border: '1px solid var(--border)',
          background: 'var(--s3)', color: 'var(--text)',
        }}
      />
      <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
        <button type="button" onClick={fill} disabled={busy || text.trim().length < 3} style={{
          padding: '7px 14px', borderRadius: 7, border: 'none', fontSize: 12.5, fontWeight: 600,
          background: 'var(--red)', color: '#fff', cursor: busy ? 'wait' : 'pointer',
          opacity: text.trim().length < 3 ? 0.5 : 1,
        }}>
          {busy ? 'Reading…' : 'Fill in'}
        </button>
        <button type="button" onClick={() => { setOpen(false); setText(''); }} style={{
          padding: '7px 14px', borderRadius: 7, border: '1px solid var(--border)', fontSize: 12.5,
          background: 'none', color: 'var(--text-dim)', cursor: 'pointer',
        }}>
          Cancel
        </button>
      </div>
    </div>
  );
}

// Next.js 14 bails out of static rendering for any page that calls
// useSearchParams() unless the call site is wrapped in <Suspense>.
export default function NewActivityPage() {
  return (
    <Suspense fallback={<div style={{ padding: 24, color: 'var(--text-dim)', fontSize: 13 }}>Loading…</div>}>
      <NewActivityPageInner />
    </Suspense>
  );
}

function NewActivityPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // URL prefill — set by tap-to-call buttons (and could be set by any future
  // entry point that wants to pre-bind the new activity to a parent record).
  // Meeting first by default — matches the activity-subject catalogue
  // seeding (Meeting at position=0) and the user requirement that
  // "Meeting should be the first option". Old default was 'call'.
  const prefillType = searchParams.get('type') || 'meeting';
  const prefillSubject = searchParams.get('subject') || '';
  const prefillBody = searchParams.get('body') || '';
  const prefillDueAt = searchParams.get('due_at') || '';
  const prefillLeadId = searchParams.get('lead_id') || '';
  const prefillContactId = searchParams.get('contact_id') || '';
  const prefillDealId = searchParams.get('deal_id') || '';
  const prefillAccountId = searchParams.get('account_id') || '';
  // Passed by the account page's "Assign task / activity" so the picker shows the name straight away.
  const prefillAccountName = searchParams.get('account_name') || '';
  const initialEntityType =
    prefillLeadId ? 'lead' :
    prefillContactId ? 'contact' :
    prefillDealId ? 'deal' :
    prefillAccountId ? 'account' : '';
  const initialEntityId =
    prefillLeadId || prefillContactId || prefillDealId || prefillAccountId || '';

  const [type, setType] = useState<string>(prefillType);
  // Built-ins + the admin's custom types (Settings -> Activity Types) from GET /crm/activity-types.
  const typeCatalogue = useActivityTypes();
  const activityTypes: Array<{ value: string; label: string; icon?: string | null }> = typeCatalogue.active.map((t) => ({ value: t.slug, label: t.name, icon: t.icon }));
  // A deep link (?type=) naming an inactive / unknown type stays selectable instead of silently flipping to another one.
  if (type && !activityTypes.some((t) => t.value === type)) activityTypes.push({ value: type, label: typeCatalogue.labelFor(type), icon: typeCatalogue.meta(type)?.icon });
  // Subject is no longer a form field — Type and Subject were near-duplicates,
  // so the rep now picks only the activity Type and the subject is derived
  // from it on save. We still honour a subject passed in via the URL (the
  // tap-to-call / next-best-action / lead→visit redirects set a descriptive
  // one like "Meeting — Acme"); manual entries fall back to the type's name.
  const [body, setBody] = useState(prefillBody);
  const [dueAt, setDueAt] = useState(prefillDueAt);
  // "Activity Date" is when a PAST activity actually happened. It is not the schedule (`dueAt`, for something still to
  // do): it is saved as completed_at with status completed, so a call made last Tuesday lands on last Tuesday in every
  // timeline and report instead of "now". Blank means right now, the old behaviour.
  const [doneAt, setDoneAt] = useState('');
  const [showDoneAt, setShowDoneAt] = useState(false);
  // Visit composer state. The rep can do BOTH on one screen / one
  // save:
  //   - `markFirstVisit` → log a completed "First Site Visit"
  //                         activity for today. Auto-checked when the
  //                         rep arrives here straight from a lead
  //                         create (prefillLeadId is set in the URL).
  //                         For manual entry it starts unchecked so
  //                         the rep deliberately opts in.
  //   - `dueAt`          → if filled, also create a scheduled "Site
  //                         visit" activity for that future date.
  //                         Independent of the checkbox above — the
  //                         rep can mark today AND schedule next, or
  //                         do just one.
  // Saves create one or two activities depending on which boxes were
  // ticked; at least one must be active or we surface a friendly
  // toast. Falls back to the legacy single-activity behaviour for
  // call/email/note/task — only meeting wires the visit composer.
  // The first-visit card + its save path are a Tata flow. Arriving with a lead_id is not enough: any other client
  // lands on the plain Log Activity form (still linked to that lead, with Activity Date / Scheduled At).
  // selectedClientId is the live client picker, which also reflects a super-admin's "Login as client".
  const { selectedClientId } = useClient();
  const firstVisitFlow = !!prefillLeadId
    && isFirstVisitTenant(getStoredUser() as Parameters<typeof isFirstVisitTenant>[0], selectedClientId);
  // When the rep arrives from a lead-save the markFirstVisit flag is
  // already true and the screen acts like a one-tap confirmation.
  // The schedule-next section starts collapsed behind a "+ Also
  // schedule next visit" link — most reps just want to confirm the
  // visit and return to the leads list; revealing the picker is a
  // deliberate opt-in.
  const [markFirstVisit, setMarkFirstVisit] = useState<boolean>(firstVisitFlow);
  const [showScheduleNext, setShowScheduleNext] = useState<boolean>(false);
  // Default the assignee to the signed-in user so the most common case
  // ("log something I just did") needs zero extra clicks.
  const [assignedTo, setAssignedTo] = useState<string>(() => {
    const u = getStoredUser() as { id?: string } | null;
    return u?.id || '';
  });
  // Spark & Ray (connected-B2B) only: several assignees (the first is the Primary), the products the customer
  // is interested in and the filled-form serial. Every other tenant keeps the single "Assign To" picker.
  const spark = isB2bClientActive();
  const [assigneeIds, setAssigneeIds] = useState<string[]>(() => {
    const u = getStoredUser() as { id?: string } | null;
    return u?.id ? [u.id] : [];
  });
  const [productIds, setProductIds] = useState<string[]>([]);
  const [formSerial, setFormSerial] = useState('');
  const [serialError, setSerialError] = useState<string | null>(null);
  const catalogue = useProductCatalogue(spark);
  // Spark: the Outcome of what was done. Required when the activity is logged as completed, optional while it is
  // only scheduled.
  const [outcome, setOutcome] = useState('');
  const [outcomeError, setOutcomeError] = useState<string | null>(null);
  // Admin-defined custom fields scoped to entity_type='activity'.
  // CustomFieldsSection reads /api/v1/crm/custom-fields?entity=activity
  // on mount; we just hold the form's values blob and post it as
  // custom_fields on save (same shape as lead / deal forms).
  const [customFields, setCustomFields] = useState<Record<string, unknown>>({});
  const [entityType, setEntityType] = useState(initialEntityType);
  const [entityId, setEntityId] = useState(initialEntityId);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [busy, setBusy] = useState(false);
  const [imageUrl, setImageUrl] = useState<string>('');

  // Entity search state
  const [entityOptions, setEntityOptions] = useState<EntityOption[]>([]);
  // The full record behind the current selection, for the "what this activity is for" summary.
  const [selectedRecord, setSelectedRecord] = useState<Record<string, unknown> | null>(null);
  const [entitySearch, setEntitySearch] = useState('');
  const [entityLabel, setEntityLabel] = useState('');
  const [showEntityDropdown, setShowEntityDropdown] = useState(false);
  const [loadingEntities, setLoadingEntities] = useState(false);
  const entityInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const self = getStoredUser() as { id?: string; name?: string; email?: string } | null;
    (api.getUsers({ limit: '500', scope: 'assignable' }) as Promise<any>)
      .then((u) => {
        const list: UserOption[] = (u.data || u || []).map((x: any) => ({
          id: x.id, name: x.name || x.full_name || x.email || 'User',
        }));
        // Make sure the signed-in user shows up in the picker (otherwise
        // the default-to-self value points to a non-option and the field
        // looks blank). Client-level users won't appear in /users for org
        // admins, so we always inject them.
        if (self?.id && !list.some((p) => p.id === self.id)) {
          list.unshift({ id: self.id, name: `${self.name || self.email || 'You'} (you)` });
        }
        setUsers(list);
      })
      .catch(() => {
        // Even if the /users call fails (client-level users without users
        // module access), let them still pick themselves.
        if (self?.id) setUsers([{ id: self.id, name: `${self.name || self.email || 'You'} (you)` }]);
      });
  }, []);

  // Skip the entity-reset effect on the very first render if we arrived
  // with a prefilled parent (tap-to-call). The reset is meant for *user*
  // entity-type changes after mount; running it on mount would wipe the
  // initialEntityId that we carefully derived from the URL.
  const isFirstEntityRender = useRef(true);
  useEffect(() => {
    if (isFirstEntityRender.current) {
      isFirstEntityRender.current = false;
      if (entityType) {
        // Still fetch options so the picker is populated; just don't wipe selection.
        fetchEntityOptions('');
        // Stamp a placeholder label so the user can see the binding before
        // the fetch resolves. Will be overwritten by hydrateEntityLabel below.
        if (entityId && !entityLabel) setEntitySearch(prefillAccountName && entityType === 'account' ? prefillAccountName : '(loading…)');
      }
      return;
    }
    // React strict mode (dev) re-runs this effect once on mount: don't wipe a prefill that is still intact.
    if (initialEntityId && entityType === initialEntityType && entityId === initialEntityId) { fetchEntityOptions(''); return; }
    setEntityId('');
    setEntityLabel('');
    setEntitySearch('');
    setEntityOptions([]);
    setSelectedRecord(null);
    if (!entityType) return;
    fetchEntityOptions('');
  }, [entityType]); // eslint-disable-line react-hooks/exhaustive-deps

  // When prefilled with a specific entityId, fetch that one record so the
  // entity search input shows a real name instead of "(loading…)".
  useEffect(() => {
    if (!initialEntityId || !initialEntityType) return;
    let cancelled = false;
    (async () => {
      try {
        let label = '';
        let rec: Record<string, unknown> | null = null;
        if (initialEntityType === 'lead') {
          const r = await crmLeads.get(initialEntityId);
          const x = r.data as any;
          if (x) { label = leadOptionLabel(x); rec = x; }
        } else if (initialEntityType === 'contact') {
          const r = await crmContacts.get(initialEntityId);
          const x = r.data as any;
          if (x) { label = x.full_name || [x.first_name, x.last_name].filter(Boolean).join(' ') || x.email || 'Contact'; rec = x; }
        } else if (initialEntityType === 'deal') {
          const r = await crmDeals.get(initialEntityId);
          const x = r.data as any;
          if (x) { label = x.title || x.name || 'Deal'; rec = x; }
        } else if (initialEntityType === 'account') {
          const r = await crmAccounts.get(initialEntityId);
          const x = r.data as any;
          if (x) { label = x.name || 'Account'; rec = x; }
        }
        if (!cancelled && label) {
          setEntityLabel(label);
          setEntitySearch(label);
          setSelectedRecord(rec);
        }
      } catch {
        // Silent — the picker will fall back to the placeholder.
      }
    })();
    return () => { cancelled = true; };
  }, [initialEntityId, initialEntityType]);

  const fetchEntityOptions = async (q: string) => {
    if (!entityType) return;
    setLoadingEntities(true);
    try {
      let data: EntityOption[] = [];
      if (entityType === 'lead') {
        const r = await crmLeads.list(q ? { q } : undefined);
        // Show the name with the requirement (Spark & Ray) — one person can have
        // several leads/requirements — else the contact number, so the rep can
        // pick the right lead while logging an activity.
        data = (r.data || []).map((x: Lead) => ({ id: x.id, label: leadOptionLabel(x), raw: x as unknown as Record<string, unknown> }));
      } else if (entityType === 'contact') {
        const r = await crmContacts.list(q ? { q } : undefined);
        data = (r.data || []).map((x: any) => ({
          id: x.id,
          label: x.full_name || [x.first_name, x.last_name].filter(Boolean).join(' ') || x.email || 'Contact',
          raw: x,
        }));
      } else if (entityType === 'deal') {
        const r = await crmDeals.list(q ? { q } : undefined);
        data = (r.data || []).map((x: any) => ({ id: x.id, label: x.title || x.name || 'Deal', raw: x }));
      } else if (entityType === 'account') {
        const r = await crmAccounts.list(q ? { q } : undefined);
        data = (r.data || []).map((x: any) => ({ id: x.id, label: x.name || 'Account', raw: x }));
      }
      setEntityOptions(data);
    } catch {
      setEntityOptions([]);
    } finally {
      setLoadingEntities(false);
    }
  };

  const handleEntitySearchChange = (v: string) => {
    setEntitySearch(v);
    setEntityLabel('');
    setEntityId('');
    setSelectedRecord(null);
    setShowEntityDropdown(true);
    fetchEntityOptions(v);
  };

  const selectEntity = (opt: EntityOption) => {
    setEntityId(opt.id);
    setEntityLabel(opt.label);
    setEntitySearch(opt.label);
    setSelectedRecord(opt.raw ?? null);
    setShowEntityDropdown(false);
  };

  const filteredEntities = entitySearch
    ? entityOptions.filter((o) => o.label.toLowerCase().includes(entitySearch.toLowerCase()))
    : entityOptions;

  // Does this save log a COMPLETED activity? (from a lead: the "first visit done" box; otherwise: no schedule and not a task)
  // An Activity Date also means it is already done, even for a task.
  const completingNow = firstVisitFlow && type === 'meeting' ? markFirstVisit : (!!doneAt || (!dueAt && type !== 'task'));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();

    // From-lead meeting path: the visit composer can create up to
    // TWO activities in one save — a completed "first visit today"
    // + a scheduled "next visit". At least one must be active or
    // the save is a no-op; surface a friendly toast instead of
    // POSTing nothing. The legacy path (any other entry) skips this
    // guard — its existing "blank date = log now" behaviour is
    // already a valid save.
    if (firstVisitFlow && type === 'meeting' && !markFirstVisit && !dueAt) {
      return toast.error('Mark first visit or schedule the next one.');
    }

    // Activity Date: must be a real moment that has already passed. A future one is what "Scheduled At" is for. Only
    // checked when this save actually uses it (the from-lead card only uses it while "first visit done" is ticked).
    let doneAtIso: string | undefined;
    if (doneAt && (!(firstVisitFlow && type === 'meeting') || markFirstVisit)) {
      const t = new Date(doneAt);
      if (Number.isNaN(t.getTime())) return toast.error('Enter a valid activity date.');
      if (t.getTime() > Date.now() + 60_000) {
        return toast.error('Activity date can’t be in the future. Use “Scheduled At” to plan a future activity.');
      }
      doneAtIso = t.toISOString();
    }

    if (spark) {
      const oe = activityOutcomeError(outcome, completingNow);
      if (oe) { setOutcomeError(oe); return; }
    }

    setBusy(true);
    setSerialError(null);
    const nowIso = new Date().toISOString();
    // Spark-only body fields; {} for every other tenant so their payload is byte-for-byte unchanged.
    const sparkFields = spark ? sparkActivityFields({ assigneeIds, productIds, formSerial }) : {};
    const primaryAssignee = spark ? (assigneeIds[0] || '') : assignedTo;
    // Subject is derived: a URL-provided subject wins (descriptive prefills
    // like "Meeting — Acme"); otherwise use the selected type's display name
    // (e.g. "Call", "Site Visit") so the timeline/reports still read cleanly
    // now that the rep no longer types a subject.
    const typeLabel = activityTypes.find((t) => t.value === type)?.label || type;
    const baseSubject = prefillSubject.trim() || typeLabel;
    // Subject decoration. When the rep marks the first visit AND
    // schedules a next visit on the same save, we adjust the two
    // subjects so the timeline reads cleanly:
    //   first  → "First Site Visit — <name>" (already set by the
    //             redirect URL when arriving from a lead, but
    //             defaulted to the typed subject otherwise)
    //   next   → "Next Site Visit — <name>" (replaces the leading
    //             "First " / "First Site Visit" so the scheduled
    //             entry doesn't read like a duplicate)
    const nextSubject = baseSubject
      .replace(/^First Site Visit/i, 'Site visit')
      .replace(/^First /, '');

    const linkedFields: Record<string, unknown> = {};
    if (entityType && entityId) linkedFields[`${entityType}_id`] = entityId;

    const sharedCustomFields = { ...customFields };

    const buildPayload = (params: {
      subject: string;
      status: 'completed' | 'planned';
      dueAt?: string;
      completedAt?: string;
      visitKind: 'completed' | 'scheduled';
      isFirstVisit: boolean;
      withOutcome?: boolean;
    }): Record<string, unknown> => ({
      type,
      subject: params.subject,
      body: body.trim() || undefined,
      due_at: params.dueAt,
      completed_at: params.completedAt,
      status: params.status,
      assigned_to: primaryAssignee || undefined,
      ...sparkFields,
      ...(spark && params.withOutcome ? outcomeForCreate(outcome) : {}),
      image_url: imageUrl || undefined,
      custom_fields: {
        ...sharedCustomFields,
        // visit_kind drives the new "Visit kind" CSV column + the
        // report-builder filter; is_first_visit lets reports
        // segment first vs. follow-up visits across the book.
        visit_kind: params.visitKind,
        ...(params.isFirstVisit ? { is_first_visit: true } : {}),
      },
      ...linkedFields,
    });

    try {
      const requests: Array<Promise<unknown>> = [];

      if (firstVisitFlow && type === 'meeting') {
        // From-lead branch — composer drives the activity shape.
        if (markFirstVisit) {
          requests.push(crmActivities.create(buildPayload({
            subject: baseSubject,
            status: 'completed',
            completedAt: doneAtIso ?? nowIso,
            visitKind: 'completed',
            isFirstVisit: true,
            withOutcome: true,
          }) as any));
        }
        if (dueAt) {
          requests.push(crmActivities.create(buildPayload({
            subject: nextSubject,
            status: 'planned',
            dueAt: new Date(dueAt).toISOString(),
            visitKind: 'scheduled',
            isFirstVisit: false,
            // The outcome belongs to the completed visit; it goes on the scheduled one only when that is all we save.
            withOutcome: !markFirstVisit,
          }) as any));
        }
      } else {
        // Legacy single-activity path for call/email/note/task.
        const noSchedule = !dueAt;
        // A date the rep gave for something that already happened wins: logged as completed at that moment, with no
        // schedule. Otherwise the old rules: no schedule and not a task = done right now, else planned.
        const loggedPast = !!doneAtIso;
        const doneNow = noSchedule && type !== 'task';
        const cf: Record<string, unknown> = { ...customFields };
        if (loggedPast && dueAt) {
          // Both dates given: it happened on the Activity Date AND something is scheduled. Same shape as the
          // from-lead visit: the completed activity (carries the outcome) plus a planned follow-up on the scheduled date.
          requests.push(crmActivities.create(buildPayload({
            subject: baseSubject, status: 'completed', completedAt: doneAtIso,
            visitKind: 'completed', isFirstVisit: false, withOutcome: true,
          }) as any));
          requests.push(crmActivities.create(buildPayload({
            subject: baseSubject, status: 'planned', dueAt: new Date(dueAt).toISOString(),
            visitKind: 'scheduled', isFirstVisit: false, withOutcome: false,
          }) as any));
        } else
        requests.push(crmActivities.create({
          type,
          subject: baseSubject,
          body: body.trim() || undefined,
          due_at: !loggedPast && dueAt ? new Date(dueAt).toISOString() : undefined,
          completed_at: loggedPast ? doneAtIso : (doneNow ? nowIso : undefined),
          status: loggedPast || doneNow ? 'completed' : 'planned',
          assigned_to: primaryAssignee || undefined,
          ...sparkFields,
          ...(spark ? outcomeForCreate(outcome) : {}),
          image_url: imageUrl || undefined,
          custom_fields: Object.keys(cf).length > 0 ? cf : undefined,
          ...linkedFields,
        } as any));
      }

      const results = await Promise.all(requests);
      // Spark: the server resolves the typed serial to the filled form's reference — say which one it linked.
      const linkedRef = spark
        ? (results as Array<{ data?: { form_ref_no?: string | null } } | undefined>).map((r) => r?.data?.form_ref_no).find(Boolean)
        : null;
      toast.success(
        requests.length === 2
          ? (firstVisitFlow && type === 'meeting' ? 'First visit logged + next visit scheduled' : 'Activity logged + follow-up scheduled')
          : linkedRef ? `Activity logged · linked to form ${linkedRef}` : 'Activity logged successfully',
      );
      router.push('/dashboard/crm/activities');
    } catch (err: any) {
      const msg = apiErrorText(err, 'Failed to save activity');
      // An unknown / invalid serial comes back as a 400 — show it next to the field instead of only a toast.
      if (spark && formSerial.trim() && /serial|form|ref/i.test(msg)) setSerialError(msg);
      else toast.error(msg);
      setBusy(false);
    }
  };

  // Smart Fill — merges a structured draft (from voice or a pasted note, both via
  // POST /crm/ai/extract-activity) onto the form. The rep still reviews and saves;
  // nothing here submits on its own. A 'completed' draft clears any Scheduled At so
  // the form's own default ("log what I just did" — completingNow with no dueAt)
  // takes over, rather than driving the Tata-only first-visit `showDoneAt` toggle,
  // which this form's `doneAt` field doesn't key off of. `outcome` only applies
  // when Spark's Outcome field is actually on screen, so it's never set somewhere
  // invisible.
  const applyExtracted = (e: ExtractedActivity) => {
    setType(e.type);
    if (e.body) setBody(e.body);
    if (e.status === 'completed') {
      setDueAt('');
      if (spark && e.outcome) { setOutcome(e.outcome); setOutcomeError(null); }
    } else if (e.due_at) {
      setDueAt(toLocalInput(new Date(e.due_at)));
    }
    toast.success(e.source === 'ai'
      ? 'Filled in — review and save.'
      : "Filled in from keywords (KINI's AI didn't respond) — double-check before saving.");
  };

  return (
    <form onSubmit={submit} style={{ background: 'var(--s2)', border: '1px solid var(--border)', borderRadius: 14, padding: 24, maxWidth: 680 }}>
      <h2 style={{ marginTop: 0, fontSize: 18, color: 'var(--text)', display: 'flex', alignItems: 'center', gap: 12 }}><PageIcon />Log Activity</h2>
      <p style={{ margin: '-4px 0 18px', fontSize: 13, color: 'var(--text-dim)' }}>
        Record a call, meeting, task, note, or message. Fields marked <span style={{ color: '#ef4444' }}>*</span> are required.
      </p>

      <Section title="Activity Details" icon={ClipboardList}>
        <InlineActivityVoiceCapture onExtracted={applyExtracted} />
        <ActivityTextSmartFill onExtracted={applyExtracted} />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
          <Field label="Type *">
            {/* Single activity field. Type and Subject used to be separate
                near-duplicate pickers; the rep now chooses only the Type and
                the subject is derived from it on save.
                Custom dropdown — needed because the WhatsApp row uses an
                SVG brand mark, which can't live inside a native <option>.
                Other rows render their backend emoji as before. */}
            <ActivityTypePicker
              value={type}
              options={activityTypes}
              onChange={setType}
            />
          </Field>
        </div>
        <Field label="Notes / Description" style={{ marginTop: 12 }}>
          <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={4} placeholder="What was discussed, outcome, follow-up points…" style={{ ...input, fontFamily: 'inherit', resize: 'vertical' }} />
        </Field>
        {spark && (
          <div style={{ marginTop: 12 }}>
            <OutcomeField
              value={outcome}
              onChange={(v) => { setOutcome(v); setOutcomeError(null); }}
              required={completingNow}
              error={outcomeError}
            />
          </div>
        )}
        {/* Admin-defined custom fields for activities. Renders nothing
            when the tenant hasn't configured any defs for
            entity_type='activity', so the form stays unchanged for
            tenants that don't use this. */}
        <div style={{ marginTop: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
          <CustomFieldsSection
            entity="activity"
            values={customFields}
            onChange={(cf) => setCustomFields(cf)}
          />
        </div>
        <div style={{ marginTop: 12 }}><ActivityPhotoField value={imageUrl} onChange={setImageUrl} /></div>
        {/* Visit composer is conditional:
            - From a lead-save + meeting type → single-tap confirmation
              card. Default state IS the action ("First visit today,
              ready to log"). Scheduling a follow-up is a one-click
              opt-in via the "+ Also schedule next visit" link.
            - Any other entry path → no visit composer at all. The
              legacy single date picker below (or its "log now"
              fallback) handles call / email / note / task / manual
              meeting entry. Removing the composer's two-section box
              from the manual flow is what the user asked for: less
              cognitive load when it doesn't apply. */}
        {firstVisitFlow && type === 'meeting' && (
          <div style={{ marginTop: 12, padding: '14px 16px', background: 'rgba(208,30,44,0.06)', border: '1px solid rgba(208,30,44,0.25)', borderRadius: 10 }}>
            {/* Primary card: the rep just visited the lead, this is
                today's first visit. Pre-checked, prominent, single
                line. Unchecking it is the rare path (rep arrived
                here purely to schedule a future visit). */}
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={markFirstVisit}
                onChange={(e) => setMarkFirstVisit(e.target.checked)}
                style={{ width: 18, height: 18 }}
              />
              <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)' }}>
                Mark first visit done · {doneAt ? 'on the date below' : 'today'}
              </span>
            </label>

            {/* The visit may not have been today. Collapsed by default so the one-tap save stays quiet. */}
            {markFirstVisit && (!showDoneAt ? (
              <button
                type="button"
                onClick={() => setShowDoneAt(true)}
                style={{
                  marginTop: 12, background: 'transparent', border: 'none',
                  color: 'var(--primary)', fontSize: 13, fontWeight: 600,
                  cursor: 'pointer', padding: 0, textDecoration: 'underline',
                }}
              >
                Visited earlier? Set the date
              </button>
            ) : (
              <div style={{ marginTop: 12 }}>
                <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 6 }}>Visit happened on…</div>
                <div style={dateTimeRow}>
                  <input
                    type="datetime-local"
                    data-testid="first-visit-date"
                    aria-label="Date and time the visit happened"
                    value={doneAt}
                    max={toLocalInput(new Date())}
                    onChange={(e) => setDoneAt(e.target.value)}
                    style={dateTimeInput}
                  />
                  <button
                    type="button"
                    onClick={() => { setDoneAt(''); setShowDoneAt(false); }}
                    style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-dim)', padding: '6px 10px', borderRadius: 8, fontSize: 11, cursor: 'pointer' }}
                  >Today</button>
                </div>
              </div>
            ))}

            {/* Secondary action: schedule next. Collapsed behind a
                link by default — keeps the screen quiet for the
                common one-tap save. Clicking the link reveals the
                date picker inline. */}
            {!showScheduleNext ? (
              <button
                type="button"
                onClick={() => setShowScheduleNext(true)}
                style={{
                  marginTop: 12, background: 'transparent', border: 'none',
                  color: 'var(--primary)', fontSize: 13, fontWeight: 600,
                  cursor: 'pointer', padding: 0, textDecoration: 'underline',
                  display: 'inline-flex', alignItems: 'center', gap: 6,
                }}
              >
                <InlineIcon icon={CalendarPlus} size={14} />Also schedule next visit
              </button>
            ) : (
              <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid rgba(208,30,44,0.18)' }}>
                <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 6 }}>Next visit on…</div>
                <div style={dateTimeRow}>
                  <input type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} style={dateTimeInput} />
                  <button
                    type="button"
                    onClick={() => { setDueAt(''); setShowScheduleNext(false); }}
                    style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-dim)', padding: '6px 10px', borderRadius: 8, fontSize: 11, cursor: 'pointer' }}
                  >Skip</button>
                </div>
              </div>
            )}
          </div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginTop: 12 }}>
          {/* Legacy single date picker. Shows for everything EXCEPT
              the from-lead meeting flow (which has its own composer
              above). One source of truth for the schedule input,
              zero overlap. */}
          {!(firstVisitFlow && type === 'meeting') && (
            <Field label="Activity Date & Time (optional)">
              <div style={dateTimeRow}>
                <input
                  type="datetime-local"
                  data-testid="activity-date"
                  value={doneAt}
                  max={toLocalInput(new Date())}
                  // Both can be set: it happened on this date, and a follow-up is scheduled on the other one.
                  onChange={(e) => setDoneAt(e.target.value)}
                  style={dateTimeInput}
                />
                {doneAt && (
                  <button type="button" onClick={() => setDoneAt('')} title="Clear the date — log it for right now" style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-dim)', padding: '6px 10px', borderRadius: 8, fontSize: 11, cursor: 'pointer' }}>Now</button>
                )}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>Already happened? Pick when, to log a past activity. Leave blank for right now.</div>
            </Field>
          )}
          {!(firstVisitFlow && type === 'meeting') && (
            <Field label={`${type === 'task' ? 'Due Date & Time' : 'Scheduled At'} (optional)`}>
              <div style={dateTimeRow}>
                <input
                  type="datetime-local"
                  data-testid="activity-scheduled"
                  value={dueAt}
                  onChange={(e) => setDueAt(e.target.value)}
                  style={dateTimeInput}
                />
                {dueAt && (
                  <button type="button" onClick={() => setDueAt('')} title="Clear schedule — log it for right now" style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-dim)', padding: '6px 10px', borderRadius: 8, fontSize: 11, cursor: 'pointer' }}>Now</button>
                )}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>For something still to do. If you also set an Activity Date, the activity is logged as done on that date and this becomes a scheduled follow-up.</div>
            </Field>
          )}
          {!spark && (
            <Field label="Assign To">
              <UserSearchSelect
                options={users}
                value={assignedTo}
                onChange={setAssignedTo}
                placeholder="Search team member…"
                emptyLabel="Unassigned"
              />
            </Field>
          )}
        </div>
        {spark && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}>
            <Block label="Assign to (multiple)">
              <AssigneeChips users={users} value={assigneeIds} onChange={setAssigneeIds} />
              <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>The first person is the primary assignee. Everyone listed can see and complete this activity and is notified.</div>
            </Block>
            <Block label="Product interested">
              <ProductChips products={catalogue} value={productIds} onChange={setProductIds} />
            </Block>
            <Block label="Form serial (optional)">
              <FormSerialInput value={formSerial} onChange={(v) => { setFormSerial(v); setSerialError(null); }} error={serialError} />
              <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Link a filled form, e.g. SRPR2627-12.</div>
            </Block>
          </div>
        )}
      </Section>

      <Section title="Link to Entity (optional)" icon={Link2}>
        <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 10 }}>
          Optionally attach this activity to a lead, deal, contact, or account.
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 10 }}>
          <Field label="Entity Type">
            <select value={entityType} onChange={(e) => setEntityType(e.target.value)} style={input}>
              {ENTITY_TYPES.map((e) => <option key={e.value} value={e.value}>{e.label}</option>)}
            </select>
          </Field>
          {entityType && (
            <Field label={`Search ${entityType[0].toUpperCase() + entityType.slice(1)}`}>
              <div style={{ position: 'relative' }}>
                <input
                  ref={entityInputRef}
                  value={entitySearch}
                  onChange={(e) => handleEntitySearchChange(e.target.value)}
                  onFocus={() => { setShowEntityDropdown(true); if (!entityOptions.length) fetchEntityOptions(''); }}
                  onBlur={() => setTimeout(() => setShowEntityDropdown(false), 150)}
                  placeholder={`Type to search ${entityType}s…`}
                  style={{ ...input, width: '100%', boxSizing: 'border-box' }}
                  autoComplete="off"
                />
                {entityId && (
                  <div style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', fontSize: 11, color: 'var(--primary)', fontWeight: 700, display: 'flex' }}><InlineIcon icon={Check} size={14} /></div>
                )}
                {showEntityDropdown && (
                  <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'var(--s3)', border: '1px solid var(--border)', borderRadius: 8, maxHeight: 200, overflowY: 'auto', zIndex: 50, marginTop: 2 }}>
                    {loadingEntities ? (
                      <div style={{ padding: '10px 12px', fontSize: 12, color: 'var(--text-dim)' }}>Searching…</div>
                    ) : filteredEntities.length === 0 ? (
                      <div style={{ padding: '10px 12px', fontSize: 12, color: 'var(--text-dim)' }}>No results</div>
                    ) : filteredEntities.slice(0, 20).map((opt) => (
                      <div
                        key={opt.id}
                        onMouseDown={() => selectEntity(opt)}
                        style={{ padding: '8px 12px', fontSize: 13, color: 'var(--text)', cursor: 'pointer', background: opt.id === entityId ? 'var(--s2)' : 'transparent' }}
                        onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--s2)')}
                        onMouseLeave={(e) => (e.currentTarget.style.background = opt.id === entityId ? 'var(--s2)' : 'transparent')}
                      >
                        {opt.label}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </Field>
          )}
        </div>
        {entityId && selectedRecord && (() => {
          const chain = linkedContext(entityType, selectedRecord);
          if (chain.length === 0) return null;
          return (
            <div
              data-testid="activity-linked-context"
              style={{ marginTop: 12, padding: '10px 12px', borderRadius: 8, background: 'var(--s3)', border: '1px solid var(--border)' }}
            >
              <div style={{ fontSize: 10, fontWeight: 800, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 6 }}>
                This activity is for
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                {chain.map((c, i) => (
                  <span key={c.role} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {i > 0 && <span aria-hidden style={{ color: 'var(--text-dim)', fontSize: 12 }}>→</span>}
                    <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 5, padding: '3px 8px', borderRadius: 6, background: 'var(--s2)', border: '1px solid var(--border)' }}>
                      <span style={{ fontSize: 9, fontWeight: 700, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: 0.4 }}>{c.role}</span>
                      <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text)' }}>{c.name}</span>
                    </span>
                  </span>
                ))}
              </div>
            </div>
          );
        })()}
      </Section>

      <div style={{ display: 'flex', gap: 8, marginTop: 20, justifyContent: 'flex-end' }}>
        <button type="button" onClick={() => router.back()} style={btnGhost}>Cancel</button>
        <button type="submit" disabled={busy} style={{ ...btnPrimary, display: 'inline-flex', alignItems: 'center', gap: 6 }}><InlineIcon icon={Check} />{busy ? 'Saving…' : 'Log Activity'}</button>
      </div>
    </form>
  );
}

function Section({ title, children, icon }: { title: string; children: React.ReactNode; icon?: LucideIcon }) {
  return (
    <div style={{ marginTop: 20 }}>
      <div style={{ fontSize: 11, fontWeight: 800, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>{icon && <InlineIcon icon={icon} size={14} />}{title}</div>
      {children}
    </div>
  );
}

// Like Field but a <div>: a <label> wrapping buttons (chip remove / make primary) would "click" the first
// button when the caption is clicked.
function Block({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: 11, color: 'var(--text-dim)', textTransform: 'uppercase', fontWeight: 700 }}>{label}</span>
      {children}
    </div>
  );
}

function Field({ label, children, style }: { label: string; children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, ...style }}>
      <span style={{ fontSize: 11, color: 'var(--text-dim)', textTransform: 'uppercase', fontWeight: 700 }}>{label}</span>
      {children}
    </label>
  );
}

const input: React.CSSProperties = { background: 'var(--s3)', border: '1px solid var(--border)', color: 'var(--text)', padding: '8px 12px', borderRadius: 8, fontSize: 13 };

/**
 * A date-and-time row: the native control plus its "Now" / clear button.
 *
 * `<input type="datetime-local">` renders its value itself and, when it is a
 * few pixels too narrow, simply CLIPS it — "07/12/2026, 10:1" — with no
 * scrollbar, no ellipsis and no way for anyone to see the time they picked.
 * In a flex row next to a button it was being squeezed exactly that far on a
 * narrow screen. So the control keeps a floor wide enough for the whole
 * "dd/mm/yyyy, hh:mm am" it draws, and the button WRAPS underneath rather than
 * taking those pixels from it. `min(100%, …)` so the floor can never push the
 * input wider than the column it sits in.
 */
const dateTimeRow: React.CSSProperties = { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' };
const dateTimeInput: React.CSSProperties = { ...input, flex: '1 1 230px', minWidth: 'min(100%, 230px)' };
const btnGhost: React.CSSProperties = { background: 'transparent', border: '1px solid var(--border)', color: 'var(--text)', padding: '8px 16px', borderRadius: 8, cursor: 'pointer' };
const btnPrimary: React.CSSProperties = { background: 'var(--primary)', border: 'none', color: '#fff', padding: '8px 18px', borderRadius: 8, fontWeight: 700, cursor: 'pointer' };
