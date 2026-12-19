'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { normalizeIndianMobileInput } from '../../lib/phone';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { crmLeads, crmSettings, crmLeadSources, crmAccounts, crmContacts, crmMakes, crmProducts, crmSites, type AccountSite } from '../../lib/crmApi';
import api from '../../lib/api';
import { isB2bClientActive } from '../../lib/b2bClient';
import { orderLeadSources } from '../../lib/leadSourceOrder';
import type { BusinessType, CustomField, Lead, LeadStatus, LeadSource, Make, Product } from '../../types/crm';
import Modal from './shared/Modal';
import LocationPicker from './LocationPicker';
import GoogleAddressAutocomplete, { type PlaceResult } from './GoogleAddressAutocomplete';
import IndustrySelect from './spark/IndustrySelect';
import CustomFieldsSection from './CustomFieldsSection';
import AlternateMobiles from './AlternateMobiles';
import UserSearchSelect, { type UserOption } from './shared/UserSearchSelect';
import { UNORDERED_LAST, buildFieldHelpers, extractFieldOverrides, type FieldOverrides } from '../../lib/crmFieldOverrides';
import { extractLeadStatuses, type LeadStatusOption } from '../../lib/crmLeadStatuses';
import { DEFAULT_LEAD_FORM, extractLeadForm, segmentName, segmentToggleLabel, showsAddress, type LeadFormConfig } from '../../lib/crmLeadForm';
import { clearSubIndustryOnChange, industryOptions, subIndustryOptions, useIndustries } from '../../lib/industries';
import { isKinematicTenant, STEEL_DEALER_CLIENT_IDS } from '../../lib/clientFeatures';
import { useAuth } from '../../hooks/useAuth';
import { useLeadOwnerAccess } from '../../lib/leadOwnerAccess';
import { LEAD_TYPE_DEFAULT_LABEL, LEAD_TYPE_OPTIONS, leadTypeForApi } from '../../lib/leadType';
import { Building2, CalendarClock, CheckCircle2, CheckSquare, Contact as ContactIcon, LocateFixed, MapPin, Package, Pencil, Plus, ShieldCheck, SlidersHorizontal, StickyNote, UserPlus, UserRound, type LucideIcon, X } from 'lucide-react';
import { InlineIcon } from '../ui/PageIcon';
import { Button, Field, Input, Segmented, Select, Textarea, eyebrowStyle, labelStyle, requiredMark, IconButton } from '../ui';

interface Props { lead: Lead; open: boolean; onClose: () => void; onSaved: (updated: Lead) => void; }

// Steel-dealer tenants (Tata Tiscon / SRS, BMW, PASA) share the consumer-only
// flow and the "Also log as Site Visit" affordance. Sourced from the single
// canonical STEEL_DEALER_CLIENT_IDS in clientFeatures.ts so a newly onboarded
// steel-dealer tenant (e.g. PASA) is never missed on this form.
const KINEMATIC_CLIENT_ID = '7ecd47d7-9268-4ea2-a8ce-384978c13667';
// Spark & Ray: the lead custom field shown as "Sub-industry" right after Industry.
const SUB_INDUSTRY_KEY = 'industry_category';

// True when ANY custom field on the lead matches the "first site visit"
// shape and carries a truthy value. Admins name the field differently
// per tenant (first_visit_date, first_site_visit, is_first_visit …), so
// we match the SHAPE of the key. Mirrors the backend rule in
// buildSiteVisitSubject so the activity-create subject prefilled by the
// modal matches what the backend would have written on auto-spawn.
function isFirstSiteVisit(cf: Record<string, unknown> | null | undefined): boolean {
  if (!cf) return false;
  return Object.entries(cf).some(([key, val]) => {
    const k = String(key).toLowerCase();
    if (!/first/.test(k) || !/(visit|site)/.test(k)) return false;
    if (val === true) return true;
    if (typeof val === 'string' && val.trim() !== '') return true;
    if (typeof val === 'number' && val !== 0) return true;
    return false;
  });
}

export default function LeadEditModal({ lead, open, onClose, onSaved }: Props) {
  const { user } = useAuth();
  const router = useRouter();
  // Reps with data_scope='own' (e.g. Consumer Champion) only see their own
  // leads — reassigning would hide the record from them. Hide the picker.
  const canReassign = user?.org_role_data_scope !== 'own';
  // Clients that set lead_form.owner_assignment='admin_only' let only an admin change the owner: for anyone else
  // the picker is gone and the save sends the owner the lead already has, so the server sees no change.
  const ownerAccess = useLeadOwnerAccess();
  const ownerLocked = ownerAccess.adminOnly && !ownerAccess.canAssign;
  // Tata Tiscon affordance — mirror the create form. Lets the rep log a
  // follow-up site visit while editing without bouncing to Activities.
  const isTata =
    STEEL_DEALER_CLIENT_IDS.includes((lead as Lead & { client_id?: string | null }).client_id ?? '')
    || STEEL_DEALER_CLIENT_IDS.includes(user?.client_id ?? '');
  // The master admin (s@) runs the parent Kinematic CRM at org level with
  // client_id = null, so a bare client check misses them. Mirror the exact
  // email check the create form uses so location capture is disabled for
  // s@kinematicapp.com on edit too.
  const isMasterAdmin = useMemo<boolean>(() => {
    try {
      const raw = typeof window !== 'undefined' ? localStorage.getItem('kinematic_user') : null;
      return raw ? (JSON.parse(raw)?.email || '').toLowerCase() === 's@kinematicapp.com' : false;
    } catch { return false; }
  }, []);
  // Kinematic's own inside-sales CRM doesn't geo-tag leads — hide the
  // coordinate capture entirely (matches the lead-create form). Gate on the
  // lead's tenant, the active Kinematic tenant/org (catches the org-level
  // super-admin whose client_id is null), and the master-admin email.
  const isKinematic =
    (lead as Lead & { client_id?: string | null }).client_id === KINEMATIC_CLIENT_ID
    || isKinematicTenant(user)
    || isMasterAdmin;
  const [logAsSiteVisit, setLogAsSiteVisit] = useState(false);
  const [form, setForm] = useState(() => seed(lead));
  const [busy, setBusy] = useState(false);
  const [geoBusy, setGeoBusy] = useState(false);

  // Spark & Ray: a picked address REPLACES the address parts and moves the pin to its coordinates (city / state /
  // postal code are replaced, not merged, so nothing stale from the old address lingers). The device GPS never
  // touches a Spark lead that has an address — see the Pin location section below.
  const onPickSparkAddress = (p: PlaceResult) => {
    const hasPin = !!(p.latitude && p.longitude);
    setForm((f) => ({
      ...f,
      address_line1: p.address_line1 || f.address_line1,
      city: p.city || '',
      state: p.state || '',
      postal_code: p.postal_code || '',
      latitude: hasPin ? (p.latitude as string) : f.latitude,
      longitude: hasPin ? (p.longitude as string) : f.longitude,
    }));
  };
  const sparkAddressSearch = <GoogleAddressAutocomplete deviceFill={false} backend onSelect={onPickSparkAddress} />;

  const captureLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      toast.error('Location is not available on this device/browser.');
      return;
    }
    setGeoBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setForm((f) => ({ ...f, latitude: pos.coords.latitude.toFixed(6), longitude: pos.coords.longitude.toFixed(6) }));
        setGeoBusy(false);
        toast.success('Location captured');
      },
      () => { setGeoBusy(false); toast.error('Could not get your location — enter coordinates manually.'); },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  };
  const [businessType, setBusinessType] = useState<BusinessType>('both');
  const [sources, setSources] = useState<LeadSource[]>([]);
  // Assignable owners drive the "Assign To" picker — drop-in parity with
  // the new-lead form. Endpoint is admin-gated; non-admin role gets a
  // 403 and an empty list (which simply hides the picker dropdown).
  const [users, setUsers] = useState<UserOption[]>([]);
  // Field-level admin overrides (hide / relabel / toggle-required) for
  // built-in lead fields. Loaded from crm_settings alongside business_type
  // so a single round-trip drives both. Empty until first fetch.
  const [fieldOverrides, setFieldOverrides] = useState<FieldOverrides>({});
  // True once the settings round-trip has finished (success or failure). Admin-gated rows that are shown by default
  // (Lead type) wait for it, so a field the admin hid never flashes up and then disappears.
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  // Per-client custom lead-status set (crm_settings.config.lead_statuses).
  // Null = use the built-in list (no change for existing tenants). Loaded
  // from the same settings round-trip as fieldOverrides.
  const [leadStatuses, setLeadStatuses] = useState<LeadStatusOption[] | null>(null);
  // Per-client lead-type names + B2B address block (crm_settings.config.lead_form).
  const [leadFormRaw, setLeadForm] = useState<LeadFormConfig>(DEFAULT_LEAD_FORM);
  // Spark & Ray edit the address (Google picker) on B2B leads too, whatever lead_form.address_on_b2b says.
  const sparkLead = isB2bClientActive();
  const leadForm = useMemo<LeadFormConfig>(
    () => (sparkLead ? { ...leadFormRaw, addressOnB2b: true } : leadFormRaw),
    [leadFormRaw, sparkLead],
  );
  // Pass the active business-type scope so a B2B-only / B2C-only
  // override on the same key wins over the universal entry.
  const fields = useMemo(
    () => buildFieldHelpers(fieldOverrides, 'lead', form.is_b2c ? 'b2c' : 'b2b'),
    [fieldOverrides, form.is_b2c],
  );
  // Whether the Spark & Ray Sub-industry custom field exists for this lead (reported by its CustomFieldsSection) — in
  // ordered mode its grid item is hidden while there is none, so it never leaves an empty cell.
  const [hasSubIndustry, setHasSubIndustry] = useState(false);
  const reportSubIndustry = useCallback((defs: CustomField[]) => setHasSubIndustry(defs.length > 0), []);
  // Business fields (company/title/industry) live on the B2B branch by
  // default. An admin can opt them onto B2C forms by explicitly un-hiding
  // the field in Settings → Custom Fields (which persists `hidden: false`).
  // Default-visible (no override at all) does NOT pull them onto B2C, so
  // tenants that never touched these keep the B2B-only behaviour untouched.
  const explicitlyShownOnB2C = useCallback((k: string): boolean => {
    const uni = fieldOverrides[`lead.${k}`];
    const b2c = fieldOverrides[`lead.${k}@b2c`];
    const merged = { ...(uni ?? {}), ...(b2c ?? {}) };
    return merged.hidden === false;
  }, [fieldOverrides]);

  // Company → CRM account typeahead for connected-B2B (Spark & Ray). Lets the
  // rep link this B2B lead's company to an existing CRM account (pins
  // account_id, persisted on save). Gated to the connected-B2B client so every
  // other tenant's edit modal is unchanged. Results render inline (not an
  // overlay) so the modal's own scroll never clips the dropdown.
  const b2bAccounts = isB2bClientActive();
  // Spark & Ray: the admin-configured industries (Settings -> Industries) drive the Industry dropdown + colours and
  // the dependent Sub-industry dropdown; the built-in seven until/unless one is saved.
  const { industries } = useIndustries(b2bAccounts);
  // Connected-B2B (Spark & Ray) B2B lead = company-centric: the person Contact
  // fields are dropped (people live in Contacts & requirements) and the lead's
  // name comes from the Company. Mirrors the new-lead form.
  // Option A (structured B2B): a Spark & Ray lead is named after its PERSON; the
  // company, group, location, plant, department, requirement and product lines are
  // captured as their own fields and the backend composes the display name.
  const sparkStructured = b2bAccounts && !form.is_b2c;
  // Lead type (connected-B2B only for now): a built-in field, so hide / relabel / required all come from the overrides.
  const showLeadType = sparkLead && settingsLoaded && !fields.isHidden('lead_type');
  const [accountResults, setAccountResults] = useState<Array<{ id: string; name: string; industry?: string | null }>>([]);
  // Additive "Contacts & requirements" capture on edit — new people met on this
  // revisit. Starts empty (existing contacts show on the lead detail page); each
  // non-blank row is sent as the lead PATCH `contacts[]` and resolved server-side
  // to crm_contacts under the lead's account. Reset whenever the modal reopens.
  // Spark & Ray structured capture (Option A): product lines under the requirement,
  // the Makes list for the picker, and the account's sites (locations/plants).
  const [productLines, setProductLines] = useState<ProductLineRow[]>([newProductLine()]);
  const [makes, setMakes] = useState<Make[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [accountSites, setAccountSites] = useState<AccountSite[]>([]);
  // Spark: link the lead's person to an EXISTING contact via typeahead (no duplicate).
  const [personContactId, setPersonContactId] = useState('');
  const [personQuery, setPersonQuery] = useState('');
  const [personResults, setPersonResults] = useState<Array<{ id: string; first_name?: string | null; last_name?: string | null; title?: string | null; phone?: string | null; email?: string | null; department?: string | null; account_id?: string | null; account_name?: string | null }>>([]);
  // Linking an existing contact also brings in their company and that company's industry, so the rep doesn't
  // re-enter what the CRM already knows. A company the rep has already linked is kept (never silently swapped).
  const adoptContactCompany = (c: { account_id?: string | null; account_name?: string | null }) => {
    const accId = (c.account_id || '').trim();
    if (!accId || !b2bAccounts) return;
    setForm((f) => (f.account_id ? f : { ...f, account_id: accId, company: c.account_name || f.company }));
    crmAccounts.get(accId)
      .then((r) => {
        const a = r.data;
        if (!a) return;
        setForm((f) => (f.account_id !== accId ? f : { ...f, company: f.company || a.name || '', industry: (a.industry || '').trim() || f.industry }));
      })
      .catch(() => { /* the company link stands; industry stays as it was */ });
  };
  useEffect(() => { if (open) { setPersonContactId(''); setPersonQuery(''); setPersonResults([]); } }, [open, lead]);
  useEffect(() => {
    if (!open || !sparkStructured || personContactId) { setPersonResults([]); return; }
    const term = personQuery.trim();
    if (term.length < 2) { setPersonResults([]); return; }
    let off = false;
    const t = setTimeout(() => {
      crmContacts.list({ q: term, limit: 8 })
        .then((r) => { if (!off) setPersonResults(((r.data as unknown as Array<Record<string, unknown>>) || []).filter((c) => c && c.id) as typeof personResults); })
        .catch(() => { if (!off) setPersonResults([]); });
    }, 250);
    return () => { off = true; clearTimeout(t); };
  }, [open, sparkStructured, personContactId, personQuery]);
  useEffect(() => {
    if (!open || !b2bAccounts || form.is_b2c || form.account_id) { setAccountResults([]); return; }
    const term = form.company.trim();
    if (term.length < 2) { setAccountResults([]); return; }
    let off = false;
    const t = setTimeout(() => {
      crmAccounts.list({ q: term, limit: 8 })
        .then((r) => { if (!off) setAccountResults(((r.data as any[]) || []).map((a) => ({ id: a.id, name: a.name, industry: a.industry })).filter((a) => a.id && a.name)); })
        .catch(() => { if (!off) setAccountResults([]); });
    }, 250);
    return () => { off = true; clearTimeout(t); };
  }, [open, b2bAccounts, form.is_b2c, form.account_id, form.company]);

  useEffect(() => { if (open) setForm(seed(lead)); }, [open, lead]);
  // Spark & Ray structured capture: on open, load the pickers (makes / products),
  // the lead's product lines, and resolve the plant name (from the account's sites)
  // and the group name (from the account's parent account). Everything degrades
  // gracefully — a blank row / empty field — if a fetch fails.
  useEffect(() => {
    if (!open || !sparkStructured) return;
    let off = false;
    (async () => {
      const [mk, pr] = await Promise.allSettled([crmMakes.list(), crmProducts.list()]);
      if (off) return;
      if (mk.status === 'fulfilled') setMakes(((mk.value.data as Make[]) || []).filter((m) => (m as { is_active?: boolean }).is_active !== false));
      if (pr.status === 'fulfilled') setProducts(((pr.value.data as Product[]) || []).filter((p) => p.is_active !== false));
      try {
        const r = await crmLeads.productLines(lead.id);
        if (!off) {
          const rows = ((r.data as Array<Record<string, unknown>>) || []).map((l) => ({
            key: Math.random().toString(36).slice(2),
            makeId: (l.make_id as string) || '', makeName: (l.make_name as string) || '',
            productId: (l.product_id as string) || '', productName: (l.product_name as string) || '',
            qty: l.qty != null ? String(l.qty) : '', unit: (l.unit as string) || '',
            lineValue: l.line_value != null ? String(l.line_value) : '',
          }));
          setProductLines(rows.length ? rows : [newProductLine()]);
        }
      } catch { /* keep a blank row */ }
      const accId = (lead as Lead & { account_id?: string | null }).account_id;
      if (!accId) return;
      try {
        const r = await crmSites.forAccount(accId);
        if (!off) {
          const siteList = (r.data as AccountSite[]) || [];
          setAccountSites(siteList);
          const site = siteList.find((s) => s.id === lead.site_id);
          if (site) {
            setForm((f) => ({ ...f, plant: f.plant || site.name || '' }));
            const parentId = (site as AccountSite & { parent_site_id?: string | null }).parent_site_id;
            const loc = parentId ? siteList.find((s) => s.id === parentId) : null;
            if (loc) setForm((f) => ({ ...f, city: f.city || loc.city || '', state: f.state || loc.state || '' }));
          }
        }
      } catch { /* no sites */ }
      // Parent Company / Group is prefilled from the lead's `parent_company` (stamped by the API from the
      // linked account's parent group) in the initial form above, so it round-trips on reopen.
    })();
    return () => { off = true; };
  }, [open, lead, sparkStructured]);
  // Fetch org's B2B/B2C mode AND the active lead sources on first open. The
  // sources list drives the Source <select>; we filter out is_active=false
  // ones so reps can't pick a retired source on a record edit.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      try {
        const [s, src, u] = await Promise.allSettled([
          crmSettings.get(),
          crmLeadSources.list(),
          api.getUsers({ limit: '500', scope: 'assignable' }) as Promise<{ data?: Array<{ id: string; name?: string; full_name?: string; email?: string }> }>,
        ]);
        if (cancelled) return;
        setSettingsLoaded(true);
        if (s.status === 'fulfilled') {
          const t: BusinessType = s.value.data?.business_type ?? 'both';
          setBusinessType(t);
          if (t === 'b2b') setForm((f) => ({ ...f, is_b2c: false }));
          if (t === 'b2c') setForm((f) => ({ ...f, is_b2c: true }));
          // Tata Tiscon is consumer-only regardless of the tenant's
          // business_type setting — force B2C so an existing record
          // mis-flagged as B2B (e.g. an old import) opens in the right
          // mode and the rest of the form behaves consistently.
          if (isTata) setForm((f) => (f.is_b2c ? f : { ...f, is_b2c: true }));
          setFieldOverrides(extractFieldOverrides(s.value.data));
          setLeadStatuses(extractLeadStatuses(s.value.data));
          setLeadForm(extractLeadForm(s.value.data));
        }
        if (src.status === 'fulfilled') {
          setSources((src.value.data || []).filter((x: LeadSource) => x.is_active !== false));
        }
        if (u.status === 'fulfilled') {
          const list = ((u.value as { data?: any[] })?.data || []).map((x: any) => ({
            id: x.id, name: x.name || x.full_name || x.email || 'User',
          }));
          setUsers(list);
        }
      } catch { /* default to 'both' + empty sources / users */ }
    })();
    return () => { cancelled = true; };
  }, [open]);

  // A lost / unqualified status (built-in, or a custom stage flagged is_lost such as Spark's "Trash") asks for a reason.
  const closesLost = form.status === 'lost' || form.status === 'unqualified'
    || !!leadStatuses?.find((o) => o.value === form.status)?.is_lost;
  const submit = async (overrideSiteVisit?: boolean) => {
    // Required-field guards. Walked top-to-bottom matching the form layout
    // so the toast points at the first thing the rep needs to fix.
    // Each guard reads the admin's per-tenant override via
    // `fields.requiredFor` — so when Tata Tiscon makes Primary Mobile
    // mandatory under the B2C scope, this modal blocks save just like
    // the new-lead form does (previously it only checked phone FORMAT,
    // never whether a required phone was missing — which is how reps
    // could save mobile-less leads despite the override being set).
    const reqGuards: Array<{ key: string; value: string; default: boolean; message: string }> = [
      // Person fields are dropped on a company-centric Spark lead, so they are
      // never required there (the lead's name comes from the Company).
      ...(sparkStructured ? [] : [
        { key: 'first_name', value: form.first_name, default: true,  message: 'First name is required.' },
        { key: 'last_name',  value: form.last_name,  default: false, message: 'Last name is required.' },
        // Email guard is suppressed for Tata Tiscon (field is hidden);
        // an empty value should never block save there.
        ...(isTata ? [] : [{ key: 'email', value: form.email, default: false, message: 'Email is required.' }]),
        { key: 'phone',      value: form.phone,      default: true,  message: 'Primary mobile is required.' },
      ]),
      ...(!form.is_b2c
        ? [{ key: 'company', value: form.company, default: true, message: `${fields.labelFor('company', 'Company')} is required for ${segmentName(leadForm, 'b2b')} leads.` }]
        : []),
      // Where the address block shows (B2C always, B2B when the client enabled it)
      // an admin-required address line is enforced like every other required row.
      ...(showsAddress(leadForm, form.is_b2c ? 'b2c' : 'b2b')
        ? [{ key: 'address_line1', value: form.address_line1, default: false, message: `${fields.labelFor('address_line1', 'Address line 1')} is required.` }]
        : []),
      { key: 'city',       value: form.city,       default: true,  message: 'City is required — pick from the dropdown.' },
    ];
    for (const g of reqGuards) {
      if (fields.isHidden(g.key)) continue;
      if (fields.requiredFor(g.key, g.default) && !(g.value && g.value.trim())) {
        return toast.error(g.message);
      }
    }
    if (showLeadType && fields.requiredFor('lead_type', false) && !form.lead_type) {
      return toast.error(`${fields.labelFor('lead_type', LEAD_TYPE_DEFAULT_LABEL)} is required.`);
    }
    // Phone, when present, must be a clean 10-digit number — the F(phone)
    // input has already stripped junk, but reject explicitly so we don't
    // POST a 7-digit half-typed value.
    if (form.phone && form.phone.length !== 10) {
      return toast.error('Phone must be a 10-digit mobile number');
    }
    // Coordinates: blank clears them; otherwise must be valid + in range.
    const latStr = form.latitude.trim();
    const lngStr = form.longitude.trim();
    const latNum = latStr === '' ? null : Number(latStr);
    const lngNum = lngStr === '' ? null : Number(lngStr);
    if ((latNum !== null && (!Number.isFinite(latNum) || Math.abs(latNum) > 90))
      || (lngNum !== null && (!Number.isFinite(lngNum) || Math.abs(lngNum) > 180))) {
      return toast.error('Latitude must be −90..90 and longitude −180..180');
    }
    setBusy(true);
    try {
      const body: Record<string, unknown> = {
        first_name: form.first_name || null,
        last_name: form.last_name || null,
        email: form.email || null,
        phone: form.phone || null,
        status: form.status,
        // Send the lost-reason only when the lead is in a terminal
        // status that justifies it. Sending it for working/qualified
        // leads would pollute the column.
        lost_reason: closesLost
          ? (form.lost_reason.trim() || null)
          : null,
        // null clears the type; hidden / unavailable => key omitted so nothing is touched.
        ...(showLeadType ? { lead_type: leadTypeForApi(form.lead_type) } : {}),
        // Send null when the rep clears the picker, so the column actually
        // clears (sending undefined would leave the existing value untouched).
        source_id: form.source_id || null,
        owner_id: ownerLocked ? (lead.owner_id ?? null) : (form.owner_id || null),
        // alternate_mobiles is a varchar[]; empty array means "the rep
        // cleared every chip", which the backend honours as a delete.
        alternate_mobiles: form.alternate_mobiles,
        // Admin-defined custom fields (e.g. `first_visit_date`). Sent as
        // a map so the backend persists into the row's custom_fields jsonb.
        custom_fields: form.custom_fields,
        is_b2c: form.is_b2c,
        // Address line 2 lives on every lead (B2B + B2C). Was previously
        // not editable from the modal even though new-lead supports it.
        address_line2: form.address_line2 || null,
        // Geo coordinates — null clears, a valid number sets/updates.
        latitude: latNum,
        longitude: lngNum,
        // Notes — free text, was previously only editable from the lead
        // detail page so the modal effectively dropped any change here.
        notes: form.notes.trim() || null,
        // Tags — CSV → string[]. Empty array deletes all existing tags.
        tags: form.tags_input.split(',').map((t) => t.trim()).filter(Boolean),
        // Next follow-up — native column, every tenant. Empty clears it (and
        // cancels the linked reminder activity server-side).
        next_follow_up_at: form.next_follow_up_at || null,
      };
      // Business fields persist on B2B always, and on B2C when an admin has
      // explicitly un-hidden them (so the value the rep typed actually saves).
      const bizOnB2C = form.is_b2c && (explicitlyShownOnB2C('company') || explicitlyShownOnB2C('title') || explicitlyShownOnB2C('industry'));
      if (!form.is_b2c || bizOnB2C) { Object.assign(body, { company: form.company || null, title: form.title || null, industry: form.industry || null }); }
      // Connected-B2B (Spark & Ray): persist the linked CRM account on a B2B
      // lead. Only sent when set, so an untouched save never clears an account
      // that was auto-linked on create (linkLeadToCompany). B2B leads only.
      if (b2bAccounts && !form.is_b2c && form.account_id) { body.account_id = form.account_id; }
      // Company-centric Spark lead: keep any existing person data (re-sent above),
      // but guarantee the lead still has a name — fall back to the Company when
      // both name parts are empty (e.g. a web-created company lead).
      if (sparkStructured && !form.first_name.trim() && !form.last_name.trim() && form.company.trim()) {
        body.last_name = form.company.trim();
      }
      // Spark & Ray structured capture (Option A): send group / plant / location /
      // department / requirement and the make·product·qty lines; the lead stays
      // person-named (fallback to company above). group / plant resolve by name
      // server-side. The person is also re-sent as a single linked contact.
      if (sparkStructured) {
        const S = (val: string) => (val.trim() ? val.trim() : null);
        Object.assign(body, {
          group: S(form.group),
          plant: S(form.plant),
          location_city: S(form.city),
          location_state: S(form.state),
          department: S(form.department),
          requirement: S(form.requirement),
        });
        body.product_lines = productLines
          .map((r, i) => {
            const any = r.makeId || r.makeName.trim() || r.productId || r.productName.trim() || r.qty.trim();
            if (!any) return null;
            const line: Record<string, unknown> = { position: i };
            if (r.makeId) line.make_id = r.makeId;
            if (r.makeName.trim()) line.make_name = r.makeName.trim();
            if (r.productId) line.product_id = r.productId;
            if (r.productName.trim()) line.product_name = r.productName.trim();
            if (r.qty.trim() && !Number.isNaN(Number(r.qty))) line.qty = Number(r.qty);
            if (r.unit.trim()) line.unit = r.unit.trim();
            if (r.lineValue.trim() && !Number.isNaN(Number(r.lineValue))) line.line_value = Number(r.lineValue);
            return line;
          })
          .filter((l): l is Record<string, unknown> => l !== null);
        const person: Record<string, unknown> = {};
        if (form.first_name.trim()) person.first_name = form.first_name.trim();
        if (form.last_name.trim()) person.last_name = form.last_name.trim();
        if (form.title.trim()) person.title = form.title.trim();
        if (form.phone.trim()) person.phone = form.phone.trim();
        if (form.email.trim()) person.email = form.email.trim();
        if (form.requirement.trim()) person.requirement = form.requirement.trim();
        // Linked to an existing contact — send its id so the backend attaches that
        // exact record instead of creating a duplicate. (lead_contacts links are left
        // untouched on edit — managed on the create form / detail.)
        if (personContactId) person.id = personContactId;
        if (Object.keys(person).length) body.contacts = [person];
      }
      if (form.is_b2c) { Object.assign(body, { date_of_birth: form.date_of_birth || null, gender: form.gender || null, address_line1: form.address_line1 || null, city: form.city || null, state: form.state || null, postal_code: form.postal_code || null, country: form.country || null, preferred_contact_method: form.preferred_contact_method || null, marketing_consent: form.marketing_consent, whatsapp_consent: form.whatsapp_consent }); }
      // City / state / country are editable on B2B leads too (the Location
      // section above) — persist them when city isn't admin-hidden, so an
      // inbound Google-Ads / web-form lead can get a real city on triage.
      if (!form.is_b2c && !fields.isHidden('city')) { Object.assign(body, { city: form.city || null, state: form.state || null, country: form.country || null }); }
      // B2B address block (lead_form.address_on_b2b): the same built-in columns the
      // B2C Address section edits. Hidden built-ins are left untouched.
      if (!form.is_b2c && leadForm.addressOnB2b) {
        if (!fields.isHidden('address_line1')) Object.assign(body, { address_line1: form.address_line1 || null });
        if (!fields.isHidden('postal_code')) Object.assign(body, { postal_code: form.postal_code || null });
      }
      // Tata: backend reads this flag and spawns a fresh site_visit
      // activity tied to the lead. Reset the toggle each save so the
      // rep doesn't accidentally create duplicate visits on next edit.
      // `overrideSiteVisit` lets the toggle onChange handler trigger a
      // save BEFORE its setState has flushed — without it the closure
      // would still see logAsSiteVisit=false and skip the redirect.
      const siteVisitOn = overrideSiteVisit ?? logAsSiteVisit;
      if (isTata && siteVisitOn) {
        (body as Record<string, unknown>)._auto_log_site_visit = true;
      }
      const r = await crmLeads.update(lead.id, body);
      const wasLogging = siteVisitOn;
      if (logAsSiteVisit) setLogAsSiteVisit(false);
      toast.success('Lead updated'); onSaved(r.data); onClose();
      // Mirror the new-lead flow: when the rep ticked the Site Visit toggle,
      // jump them to the Activity create page pre-bound to this lead with
      // Meeting as the default type, subject prefilled. Prefix flips to
      // "First visit" when the lead carries a first_visit_date custom
      // field — same rule the backend applies to the auto-spawn.
      if (wasLogging) {
        const name = [form.first_name, form.last_name].filter(Boolean).join(' ').trim()
          || form.email || form.phone || 'Lead';
        const isFirst = isFirstSiteVisit(form.custom_fields as Record<string, unknown> | undefined);
        const subject = isFirst ? `First Site Visit — ${name}` : `Site visit — ${name}`;
        const qs = new URLSearchParams({ lead_id: lead.id, type: 'meeting', subject }).toString();
        router.push(`/dashboard/crm/activities/new?${qs}`);
      }
    } catch (e: any) { toast.error(e.message || 'Update failed'); } finally { setBusy(false); }
  };

  // Hide the B2B/B2C toggle for Tata Tiscon — they're a consumer-only
  // tenant, so the toggle would let a rep accidentally flip a lead into
  // a state the rest of their form (FE intake, custom fields, reports)
  // doesn't support.
  const showToggle = businessType === 'both' && !isTata;

  return (
    <Modal open={open} onClose={onClose} title="Edit lead" icon={Pencil} width={760}
      footer={<><Button type="button" onClick={onClose}>Cancel</Button><Button type="button" variant="primary" disabled={busy} onClick={() => submit()}>{busy ? 'Saving…' : 'Save changes'}</Button></>}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 4 }}>
        <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-dim)' }}>Fields marked {requiredMark} are required.</p>
        {showToggle && (
          <Segmented
            value={form.is_b2c ? 'b2c' : 'b2b'}
            onChange={(v) => setForm({ ...form, is_b2c: v === 'b2c' })}
            options={[{ value: 'b2b', label: segmentToggleLabel(leadForm, 'b2b') }, { value: 'b2c', label: segmentToggleLabel(leadForm, 'b2c') }]}
          />
        )}
      </div>
      {/* show() returns the inner node when the field isn't hidden by
          the admin overrides, otherwise null. labelFor / requiredFor
          let the override map relabel + flip-required on the fly. */}
      {(() => { const show = (k: string, node: React.ReactNode) => fields.isHidden(k) ? null : node;
                const lbl  = (k: string, d: string) => fields.labelFor(k, d);
                const req  = (k: string, d: boolean) => fields.requiredFor(k, d);
                // Form order (Settings → Custom Fields): once the admin has ordered the lead's fields, every field row —
                // built-in and custom — becomes an item of ONE grid (FlatRegion) and takes its CSS `order`. Until then
                // `flat` is false, `os()` is undefined and the section-by-section layout below is unchanged.
                const flat = fields.orderStyle('first_name') !== undefined;
                const os = (k: string) => fields.orderStyle(k);
                const hasOwnOrder = (k: string) => typeof fieldOverrides[`lead.${k}`]?.order === 'number';
                // Rows with no settings entry of their own (alternate mobiles, the address search) take their own order if
                // the admin placed them, else their neighbour's: equal orders keep DOM order, so they stay glued to it.
                const orderOf = (k: string, glueTo?: string) => fields.orderStyle(glueTo && !hasOwnOrder(k) ? glueTo : k);
                const fullRow = (k: string, node: React.ReactNode, glueTo?: string) => (!node ? null : flat ? <div style={{ gridColumn: '1 / -1', ...orderOf(k, glueTo) }}>{node}</div> : node);
                const earliestOrder = (keys: string[]): { order: number } | undefined => {
                  if (!flat) return undefined;
                  const orders = keys.filter((k) => !fields.isHidden(k)).map((k) => fields.orderStyle(k)?.order ?? UNORDERED_LAST);
                  return { order: orders.length ? Math.min(...orders) : UNORDERED_LAST };
                };
                // Industry for Spark & Ray: a fixed dropdown (a legacy / free-text value stays selectable). Every
                // other tenant keeps the free-text <F> at each site below. Callers wrap it in show('industry', …).
                const sparkIndustry = <Field label={lbl('industry', 'Industry')} required={req('industry', false)} htmlFor="lead-edit-industry" style={os('industry')}><IndustrySelect id="lead-edit-industry" value={form.industry} options={industryOptions(industries, form.industry)} industries={industries} required={req('industry', false)} onChange={(v) => setForm((f) => {
                  // Changing the industry clears a Sub-industry that no longer belongs to it.
                  if (!clearSubIndustryOnChange(industries, f.industry, v, f.custom_fields?.[SUB_INDUSTRY_KEY])) return { ...f, industry: v };
                  const { [SUB_INDUSTRY_KEY]: _drop, ...rest } = f.custom_fields ?? {};
                  return { ...f, industry: v, custom_fields: rest };
                })} /></Field>;
                // Spark & Ray: the "Industry Category" custom field is the Sub-industry, shown right after Industry
                // (same grid) and skipped by the generic Additional-details block below.
                // Ordered mode: wrapped in a grid item carrying INDUSTRY's order (it follows Industry in DOM order, so the
                // pair stays adjacent wherever the admin put Industry); not ordered: rendered bare, as before.
                const subIndustryNode = <CustomFieldsSection entity="lead" values={form.custom_fields} onChange={(cf) => setForm((f) => ({ ...f, custom_fields: cf }))} onFieldsChange={reportSubIndustry} isB2c={form.is_b2c} onlyKeys={[SUB_INDUSTRY_KEY]} labelOverrides={{ [SUB_INDUSTRY_KEY]: 'Sub-industry' }} optionsOverrides={{ [SUB_INDUSTRY_KEY]: subIndustryOptions(industries, form.industry, typeof form.custom_fields?.[SUB_INDUSTRY_KEY] === 'string' ? (form.custom_fields[SUB_INDUSTRY_KEY] as string) : '') }} />;
                const sparkSubIndustry = !b2bAccounts ? null : flat
                  ? <div data-order-glue="industry" style={{ ...os('industry'), display: hasSubIndustry ? undefined : 'none', minWidth: 0 }}>{subIndustryNode}</div>
                  : subIndustryNode;
                // State + City travel together; ordered mode makes them one two-column row at City's place in the list.
                const cityPicker = flat ? (
                  <div data-field="city" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '14px 20px', gridColumn: '1 / -1', ...os('city') }}>
                    <LocationPicker stateValue={form.state} cityValue={form.city} onChange={({ state, city }) => setForm({ ...form, state, city })} />
                  </div>
                ) : <LocationPicker stateValue={form.state} cityValue={form.city} onChange={({ state, city }) => setForm({ ...form, state, city })} />;
                const inlineSubIndustry = !form.is_b2c || explicitlyShownOnB2C('industry');
                const anyBizOnB2C = explicitlyShownOnB2C('company') || explicitlyShownOnB2C('title') || explicitlyShownOnB2C('industry');
      return (
        <>
        <FlatRegion flat={flat}>
        {/* Option A: the Person section is shown for Spark too (the lead is named
            after its person). Designation = the built-in title; Department is new. */}
        <SL first>{sparkStructured ? 'Person' : 'Contact'}</SL><Grid>
          {/* Spark: link to an existing contact (no duplicate). Picking fills the name /
              designation below (kept so order + overrides hold) and pins the contact id. */}
          {sparkStructured && (
            <div style={{ gridColumn: '1 / -1' }}>
              {personContactId ? (
                <Field label="Contact" hint="Linked to an existing contact — their details come from the Contacts record.">
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 8, background: 'var(--s2)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5 }}>
                      <CheckCircle2 size={15} strokeWidth={2} style={{ color: 'var(--ok, #16a34a)', flexShrink: 0 }} />
                      <InlineIcon icon={UserRound} size={14} style={{ color: 'var(--text-dim)' }} />
                      <span style={{ fontWeight: 600 }}>{[form.first_name, form.last_name].filter(Boolean).join(' ') || 'Linked contact'}</span>
                      {form.title && <span style={{ color: 'var(--text-dim)' }}>· {form.title}</span>}
                      <button type="button" onClick={() => { setPersonContactId(''); setPersonQuery(''); }} style={{ marginLeft: 'auto', background: 'transparent', border: 'none', color: 'var(--text-dim)', cursor: 'pointer', fontSize: 12.5, textDecoration: 'underline', padding: 0 }}>Change</button>
                    </div>
                    {(form.phone || form.email) && (
                      <div style={{ fontSize: 12, color: 'var(--text-dim)', paddingLeft: 23 }}>{[form.phone, form.email].filter(Boolean).join('  ·  ')}</div>
                    )}
                  </div>
                </Field>
              ) : (
                <Field label="Link an existing contact">
                  <div style={{ position: 'relative' }}>
                    <Input autoComplete="off" placeholder="Start typing a contact name…" value={personQuery} onChange={(e) => setPersonQuery(e.target.value)} />
                    {personResults.length > 0 && (
                      <div role="listbox" style={{ position: 'absolute', zIndex: 20, top: 'calc(100% + 4px)', left: 0, right: 0, background: 'var(--panel, var(--card))', border: '1px solid var(--border)', borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,0.12)', overflow: 'hidden', maxHeight: 220, overflowY: 'auto' }}>
                        {personResults.map((c) => (
                          <button key={c.id} type="button" role="option"
                            onClick={() => { setForm((f) => ({ ...f, first_name: c.first_name || '', last_name: c.last_name || '', title: c.title || f.title, phone: c.phone || f.phone, email: c.email || f.email, department: (c.department as string) || f.department })); setPersonContactId(c.id); adoptContactCompany(c); setPersonResults([]); setPersonQuery([c.first_name, c.last_name].filter(Boolean).join(' ')); }}
                            style={{ display: 'flex', alignItems: 'flex-start', gap: 8, width: '100%', textAlign: 'left', padding: '9px 12px', background: 'transparent', border: 'none', cursor: 'pointer', fontSize: 13.5 }}>
                            <InlineIcon icon={UserRound} size={14} style={{ color: 'var(--text-dim)', marginTop: 2, flexShrink: 0 }} />
                            <span style={{ minWidth: 0, flex: 1 }}>
                              <span style={{ display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
                                <span style={{ fontWeight: 600 }}>{[c.first_name, c.last_name].filter(Boolean).join(' ').trim() || 'Unnamed contact'}</span>
                                {c.phone && <span style={{ fontSize: 11.5, color: 'var(--text-dim)' }}>{c.phone}</span>}
                              </span>
                              {/* Company + designation so the rep can tell apart people with the same name at different
                                  companies (one person recurs across accounts). */}
                              {(c.account_name || c.title) && (
                                <span style={{ display: 'block', fontSize: 11.5, color: 'var(--text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {[c.account_name, c.title].map((s) => (s || '').trim()).filter(Boolean).join(' · ')}
                                </span>
                              )}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </Field>
              )}
            </div>
          )}
          {/* When a Spark lead is (re)linked to an existing contact, name /
              designation / mobile / email come from that Contacts record — we
              don't re-ask for them (the "Contact" chip above shows them read-only).
              Not-yet-linked or non-Spark leads still edit the person inline. */}
          {!(sparkStructured && personContactId) && show('first_name', <F label={lbl('first_name', 'First Name')} required={req('first_name', true)} style={os('first_name')} value={form.first_name} onChange={(v) => setForm({ ...form, first_name: v })} />)}
          {!(sparkStructured && personContactId) && show('last_name',  <F label={lbl('last_name',  'Last Name')}  required={req('last_name',  false)} style={os('last_name')} value={form.last_name}  onChange={(v) => setForm({ ...form, last_name:  v })} />)}
          {/* Designation = the built-in `title` field, rendered through the override
              helpers (label / order / hidden) so the contract holds — shown in the
              Person section for Spark instead of the Company section. */}
          {sparkStructured && !personContactId && show('title', <F label={lbl('title', 'Designation')} style={os('title')} value={form.title} onChange={(v) => setForm({ ...form, title: v })} />)}
          {sparkStructured && (
            <Field label="Department" style={os('department')}>
              <Input value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} placeholder="e.g. Instrumentation (optional)" />
            </Field>
          )}
          {/* Phone / email default to optional — the form honours the
              admin's Settings → Custom Fields override (lead.email /
              lead.phone) instead of guessing based on is_b2c, so the
              asterisk matches what the settings page actually shows. */}
          {/* Email entirely hidden for Tata Tiscon — their FE intake
              doesn't capture email and we don't want the field showing
              up in the edit form for legacy leads either. */}
          {!isTata && !(sparkStructured && personContactId) && show('email', <F label={lbl('email', 'Email')} type="email" required={req('email', false)} style={os('email')} value={form.email} onChange={(v) => setForm({ ...form, email: v })} />)}
          {!(sparkStructured && personContactId) && show('phone',      <F label={lbl('phone',      'Phone')}      phone required={req('phone', true)} style={os('phone')} value={form.phone} onChange={(v) => setForm({ ...form, phone: v })} />)}
        </Grid>

        {/* Alternate mobile numbers — chip list, same component the
            new-lead form uses. Gate on its OWN key ("alternate_mobiles"),
            not "phone", so hiding alternates behaves the same here as on the
            new-lead form and the mobile apps (previously this rode the phone
            gate, so hiding alternate_mobiles did nothing and hiding phone
            unexpectedly also removed this editor). */}
        {!fields.isHidden('alternate_mobiles') && fullRow('alternate_mobiles', (
          <AlternateMobiles
            values={form.alternate_mobiles}
            primary={form.phone}
            onChange={(next) => setForm({ ...form, alternate_mobiles: next })}
          />
        ), 'phone')}

        {(!fields.isHidden('status') || !fields.isHidden('source_id') || (!fields.isHidden('owner_id') && !ownerLocked) || showLeadType) && (
          <><SL>Assignment</SL><Grid>
            {show('status', <div data-field="status" style={{ display: 'contents' }}><SF label={lbl('status', 'Status')} style={os('status')} value={form.status} options={leadStatuses ? leadStatuses.map((s) => ({ value: s.value, label: s.label })) : [{ value: 'new', label: 'New' }, { value: 'working', label: 'Working' }, { value: 'qualified', label: 'Qualified' }, { value: 'unqualified', label: 'Unqualified' }, { value: 'converted', label: 'Converted' }, { value: 'lost', label: 'Lost' }]} onChange={(v) => setForm({ ...form, status: v as LeadStatus })} /></div>)}
            {/* Lost-reason capture — appears only when the rep is
                moving the lead into a terminal status that needs an
                explanation. Free-text for now; analytics rolls up by
                normalising lowercase + trimming common variants. */}
            {closesLost && (
              <SF
                label="Reason"
                value={form.lost_reason}
                options={[
                  { value: '', label: '— pick a reason —' },
                  { value: 'price', label: 'Price' },
                  { value: 'budget', label: 'Budget not enough' },
                  { value: 'timing', label: 'Timing / not ready' },
                  { value: 'competitor', label: 'Chose competitor' },
                  { value: 'no_response', label: 'No response' },
                  { value: 'wrong_fit', label: 'Wrong product fit' },
                  { value: 'duplicate', label: 'Duplicate lead' },
                  { value: 'spam', label: 'Spam / invalid' },
                  { value: 'other', label: 'Other' },
                ]}
                onChange={(v) => setForm({ ...form, lost_reason: v })}
              />
            )}
            {/* Source — list comes from the active lead-sources catalogue. Empty
                value clears the FK back to NULL; reps can manage the list under
                CRM Settings → Lead Sources. */}
            {show('source_id', <div data-field="source_id" style={{ display: 'contents' }}><SF label={lbl('source_id', 'Source')} style={os('source_id')} value={form.source_id} options={[{ value: '', label: '— Unspecified —' }, ...orderLeadSources(sources).map((s) => ({ value: s.id, label: s.name }))]} onChange={(v) => setForm({ ...form, source_id: v })} /></div>)}
            {/* Owner reassignment — was previously absent from the modal
                entirely. Hidden when the /users endpoint comes back empty
                (e.g. client-role users without manpower read access). */}
            {showLeadType && (
              <div data-field="lead_type" style={{ display: 'contents' }}>
                <SF
                  label={fields.labelFor('lead_type', LEAD_TYPE_DEFAULT_LABEL)}
                  style={os('lead_type')}
                  required={fields.requiredFor('lead_type', false)}
                  value={form.lead_type}
                  options={[{ value: '', label: '— None —' }, ...LEAD_TYPE_OPTIONS]}
                  onChange={(v) => setForm({ ...form, lead_type: v as '' | 'requirement' | 'discussion' })}
                />
              </div>
            )}
            {!fields.isHidden('owner_id') && users.length > 0 && canReassign && ownerAccess.canAssign && (
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0, ...os('owner_id') }}>
                <span style={labelStyle}>
                  {fields.labelFor('owner_id', 'Owner')}
                </span>
                <UserSearchSelect
                  options={users}
                  value={form.owner_id}
                  onChange={(id) => setForm({ ...form, owner_id: id })}
                  placeholder="Search team member…"
                  emptyLabel="Unassigned"
                />
              </label>
            )}
          </Grid></>
        )}

        {!form.is_b2c ? (
          <>
          {(!fields.isHidden('company') || !fields.isHidden('title') || !fields.isHidden('industry')) && (
            <><SL>{sparkStructured ? 'Company & plant' : 'Company'}</SL><Grid>
              {sparkStructured && (
                <Field label="Parent Company / Group" hint="The parent company or group this company belongs to (optional).">
                  <Input value={form.group} onChange={(e) => setForm({ ...form, group: e.target.value })} placeholder="e.g. Tata Steel Limited" />
                </Field>
              )}
              {b2bAccounts
                ? (!fields.isHidden('company') && (
                    <Field label={lbl('company', 'Company')} required={req('company', true)} style={os('company')}>
                      <Input
                        type="text"
                        autoComplete="off"
                        placeholder="Start typing to link a company…"
                        value={form.company}
                        required={req('company', true)}
                        onChange={(e) => { const v = e.target.value; setForm((f) => ({ ...f, company: v, account_id: f.account_id ? '' : f.account_id })); }}
                      />
                      {!form.account_id && form.company.trim().length >= 2 && accountResults.length > 0 && (
                        <div style={{ marginTop: 6, border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden' }}>
                          {accountResults.map((a) => (
                            <button
                              key={a.id}
                              type="button"
                              onClick={() => { setForm((f) => ({ ...f, company: a.name, account_id: a.id, industry: (a.industry || '').trim() || f.industry })); setAccountResults([]); }}
                              style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', padding: '8px 10px', background: 'transparent', border: 'none', borderBottom: '1px solid var(--border)', cursor: 'pointer', fontSize: 13, color: 'var(--text)' }}
                            >
                              <InlineIcon icon={Building2} size={14} style={{ color: 'var(--text-dim)' }} />
                              <span style={{ fontWeight: 600 }}>{a.name}</span>
                              <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--text-dim)' }}>Existing account</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {form.account_id && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, fontSize: 12.5, color: 'var(--ok)' }}>
                          <CheckCircle2 aria-hidden size={14} strokeWidth={2} style={{ flexShrink: 0 }} />
                          <span>Linked to existing account</span>
                          <button type="button" onClick={() => setForm((f) => ({ ...f, account_id: '' }))} style={{ marginLeft: 4, background: 'transparent', border: 'none', color: 'var(--text-dim)', cursor: 'pointer', fontSize: 12.5, textDecoration: 'underline', padding: 0 }}>Change</button>
                        </div>
                      )}
                    </Field>
                  ))
                : show('company',  <F label={lbl('company',  'Company')}   required={req('company', true)} style={os('company')} value={form.company}  onChange={(v) => setForm({ ...form, company:  v })} />)}
              {sparkStructured && (
                <Field label="Plant / Unit" hint="The specific plant or unit at this location.">
                  <Input list="spark-edit-site-list" value={form.plant} onChange={(e) => setForm({ ...form, plant: e.target.value })} placeholder="e.g. Pellet Plant" />
                </Field>
              )}
              {/* Job title moves to the Person section (as Designation) for Spark. */}
              {!sparkStructured && show('title',    <F label={lbl('title',    'Job Title')} style={os('title')} value={form.title}    onChange={(v) => setForm({ ...form, title:    v })} />)}
              {/* Industry: dropdown for Spark & Ray, free text for every other tenant. */}
              {show('industry', b2bAccounts ? sparkIndustry : <F label={lbl('industry', 'Industry')} style={os('industry')} value={form.industry} onChange={(v) => setForm({ ...form, industry: v })} />)}
              {sparkSubIndustry}
            </Grid>
            {sparkStructured && accountSites.length > 0 && (
              <datalist id="spark-edit-site-list">{accountSites.map((s) => <option key={s.id} value={s.name} />)}</datalist>
            )}
            </>
          )}
          {/* Location on a B2B lead too. Inbound leads (Google Ads / web form)
              land as B2B and often arrive with no city — without this the city
              could never be set. Gated on the same city override as B2C. */}
          {(leadForm.addressOnB2b || !fields.isHidden('city')) && (
            <><SL>Location</SL><Grid>
              {b2bAccounts && !fields.isHidden('address_line1') && fullRow('address_search', sparkAddressSearch, 'address_line1')}
              {leadForm.addressOnB2b && show('address_line1', <F label={lbl('address_line1', 'Address Line 1')} required={req('address_line1', false)} style={os('address_line1')} value={form.address_line1} onChange={(v) => setForm({ ...form, address_line1: v })} />)}
              {leadForm.addressOnB2b && show('address_line2', <F label={lbl('address_line2', 'Address Line 2')} style={os('address_line2')} value={form.address_line2} onChange={(v) => setForm({ ...form, address_line2: v })} />)}
              {!fields.isHidden('city') && cityPicker}
              {leadForm.addressOnB2b && show('postal_code', <F label={lbl('postal_code', 'Postal Code')} style={os('postal_code')} value={form.postal_code} onChange={(v) => setForm({ ...form, postal_code: v })} />)}
              {show('country', <F label={lbl('country', 'Country')} style={os('country')} value={form.country} onChange={(v) => setForm({ ...form, country: v })} />)}
            </Grid></>
          )}
          {/* Spark & Ray structured capture (Option A): the lead's requirement and
              the make/product/qty lines it covers. Shown for every Spark lead
              type — a "Discussion" lead can capture a requirement too, matching
              the create form. */}
          {sparkStructured && (
            <FlatBlock flat={flat} style={{ order: UNORDERED_LAST + 1 }}><SL>Requirement &amp; products</SL>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Field label="Requirement">
                <Textarea rows={2} value={form.requirement} onChange={(e) => setForm({ ...form, requirement: e.target.value })} placeholder="e.g. Requirement to Replace ASCO Pulse Valve with MAC Pulse Valves" />
              </Field>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {productLines.map((row) => (
                  <div key={row.key} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.1fr) minmax(0,1.4fr) 90px 120px 32px', gap: 8, alignItems: 'end' }}>
                    <Field label="Make">
                      <Select value={row.makeId} onChange={(e) => { const id = e.target.value; const m = makes.find((x) => x.id === id); setProductLines((rows) => rows.map((r) => (r.key === row.key ? { ...r, makeId: id, makeName: m?.name ?? '' } : r))); }}>
                        <option value="">— Make —</option>
                        {makes.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                      </Select>
                    </Field>
                    <Field label="Product">
                      <Select value={row.productId} onChange={(e) => { const id = e.target.value; const p = products.find((x) => x.id === id); setProductLines((rows) => rows.map((r) => (r.key === row.key ? { ...r, productId: id, productName: p?.name ?? '', unit: r.unit || (p?.unit ?? '') } : r))); }}>
                        <option value="">— Product —</option>
                        {products.map((p) => <option key={p.id} value={p.id}>{p.name}{p.code ? ` (${p.code})` : ''}</option>)}
                      </Select>
                    </Field>
                    <Field label="Qty"><Input inputMode="decimal" value={row.qty} onChange={(e) => setProductLines((rows) => rows.map((r) => (r.key === row.key ? { ...r, qty: e.target.value.replace(/[^0-9.]/g, '') } : r)))} placeholder="12" /></Field>
                    <Field label="Line value"><Input inputMode="decimal" value={row.lineValue} onChange={(e) => setProductLines((rows) => rows.map((r) => (r.key === row.key ? { ...r, lineValue: e.target.value.replace(/[^0-9.]/g, '') } : r)))} placeholder="₹" /></Field>
                    <Button type="button" onClick={() => setProductLines((rows) => (rows.length > 1 ? rows.filter((r) => r.key !== row.key) : [newProductLine()]))} aria-label="Remove product line">×</Button>
                  </div>
                ))}
                <div><Button type="button" onClick={() => setProductLines((rows) => [...rows, newProductLine()])} icon={<Plus size={15} strokeWidth={2} />}>Add product line</Button></div>
              </div>
            </div></FlatBlock>
          )}
          </>
        ) : (
          <>
          {/* Business Details on a B2C lead — only when an admin explicitly
              un-hid company/title/industry (Settings → Custom Fields writes
              hidden:false). Keeps the B2B-only default for untouched tenants. */}
          {anyBizOnB2C && (
            <><SL>Company</SL><Grid>
              {explicitlyShownOnB2C('company')  && show('company',  <F label={lbl('company',  'Company')}   required={req('company', false)} style={os('company')} value={form.company}  onChange={(v) => setForm({ ...form, company:  v })} />)}
              {explicitlyShownOnB2C('title')    && show('title',    <F label={lbl('title',    'Job Title')} required={req('title', false)} style={os('title')} value={form.title}    onChange={(v) => setForm({ ...form, title:    v })} />)}
              {explicitlyShownOnB2C('industry') && show('industry', b2bAccounts ? sparkIndustry : <F label={lbl('industry', 'Industry')} required={req('industry', false)} style={os('industry')} value={form.industry} onChange={(v) => setForm({ ...form, industry: v })} />)}
              {explicitlyShownOnB2C('industry') && sparkSubIndustry}
            </Grid></>
          )}
          <SL>Customer</SL><Grid>
            {show('date_of_birth', <F label={lbl('date_of_birth', 'Date of Birth')} type="date" style={os('date_of_birth')} value={form.date_of_birth} onChange={(v) => setForm({ ...form, date_of_birth: v })} />)}
            {show('gender', <SF label={lbl('gender', 'Gender')} style={os('gender')} value={form.gender} options={[{ value: '', label: '—' }, { value: 'male', label: 'Male' }, { value: 'female', label: 'Female' }, { value: 'other', label: 'Other' }, { value: 'prefer_not_to_say', label: 'Prefer not to say' }]} onChange={(v) => setForm({ ...form, gender: v })} />)}
            {show('preferred_contact_method', <SF label={lbl('preferred_contact_method', 'Preferred Channel')} style={os('preferred_contact_method')} value={form.preferred_contact_method} options={[{ value: '', label: '—' }, { value: 'email', label: 'Email' }, { value: 'phone', label: 'Phone' }, { value: 'whatsapp', label: 'WhatsApp' }, { value: 'sms', label: 'SMS' }]} onChange={(v) => setForm({ ...form, preferred_contact_method: v })} />)}
          </Grid>
          <SL>Address</SL><Grid>
            {b2bAccounts && !fields.isHidden('address_line1') && fullRow('address_search', sparkAddressSearch, 'address_line1')}
            {show('address_line1', <F label={lbl('address_line1', 'Address Line 1')} required={req('address_line1', false)} style={os('address_line1')} value={form.address_line1} onChange={(v) => setForm({ ...form, address_line1: v })} />)}
            {show('address_line2', <F label={lbl('address_line2', 'Address Line 2')} style={os('address_line2')} value={form.address_line2} onChange={(v) => setForm({ ...form, address_line2: v })} />)}
            {/* LocationPicker bundles state + city — gated on city since
                state alone has no meaningful UI without a city picker. */}
            {!fields.isHidden('city') && cityPicker}
            {show('postal_code', <F label={lbl('postal_code', 'Postal Code')} style={os('postal_code')} value={form.postal_code} onChange={(v) => setForm({ ...form, postal_code: v })} />)}
            {show('country', <F label={lbl('country', 'Country')} style={os('country')} value={form.country} onChange={(v) => setForm({ ...form, country: v })} />)}
          </Grid>
          {(!fields.isHidden('marketing_consent') || !fields.isHidden('whatsapp_consent')) && (
            <FlatBlock flat={flat} style={earliestOrder(['marketing_consent', 'whatsapp_consent'])}><SL>Consent</SL>
              {!fields.isHidden('marketing_consent') && (
                <CB checked={form.marketing_consent} onChange={(v) => setForm({ ...form, marketing_consent: v })}>{lbl('marketing_consent', 'Customer agreed to marketing communications')}</CB>
              )}
              {!fields.isHidden('whatsapp_consent') && (
                <CB checked={form.whatsapp_consent} onChange={(v) => setForm({ ...form, whatsapp_consent: v })}>{lbl('whatsapp_consent', 'Customer agreed to WhatsApp contact')}</CB>
              )}
            </FlatBlock>
          )}
          </>
        )}

        {/* Admin-defined custom fields (e.g. "First visit date") render
            type-aware: date opens a calendar, select shows a dropdown,
            etc. Was previously absent from the edit modal entirely so
            reps couldn't change custom-field values after creation. */}
        <SL>Additional details</SL>
        <Grid>
          <CustomFieldsSection
            entity="lead"
            values={form.custom_fields}
            onChange={(cf) => setForm({ ...form, custom_fields: cf })}
            isB2c={form.is_b2c}
            // Spark & Ray render the sub-industry next to Industry (above); skip it here so it shows once.
            excludeKeys={b2bAccounts && inlineSubIndustry ? [SUB_INDUSTRY_KEY] : undefined}
          />
        </Grid>
        </FlatRegion>
        {/* Products of Interest moved to the Convert dialog for Kaiyo/Tata. */}

        {/* Notes + Tags — previously only renderable on the detail page;
            reps had to copy/paste back into a separate edit flow to change
            them. Now editable inline alongside the rest of the fields. */}
        {/* Tata Tiscon: tick to spawn a fresh `site_visit` activity at
            save time. Default off so saving the form doesn't churn the
            timeline; reps tick it when they actually performed a visit. */}
        {isTata && (
          <>
            <SL>Activity</SL>
            <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 12px', background: 'var(--s3)', border: '1px solid var(--border)', borderRadius: 8, cursor: 'pointer', marginBottom: 14 }}>
              <input
                type="checkbox"
                checked={logAsSiteVisit}
                onChange={(e) => {
                  const on = e.target.checked;
                  setLogAsSiteVisit(on);
                  // Ticking the toggle is the "open the activity composer"
                  // shortcut — don't make the rep also click Save. We save
                  // the lead in-place using the in-flight value (state hasn't
                  // flushed yet), then the existing save handler redirects
                  // to /dashboard/crm/activities/new prefilled for this lead.
                  if (on && !busy) void submit(true);
                }}
                style={{ marginTop: 3, width: 16, height: 16 }}
              />
              <span>
                <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text)' }}>Also log a Site Visit activity</span>
                <div style={{ fontSize: 12.5, color: 'var(--text-dim)', marginTop: 2, lineHeight: 1.45 }}>
                  Saves this lead and opens the Site Visit activity composer pre-filled.
                  When the First Visit Date custom field is filled in, the activity is recorded as a First Site Visit instead.
                </div>
              </span>
            </label>
          </>
        )}

        <SL>Notes &amp; tags</SL>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginBottom: 14 }}>
          <Field label="Notes">
            <Textarea
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              rows={3}
              placeholder="Internal notes — visible to other reps."
            />
          </Field>
          {show('tags', (
            <Field label={lbl('tags', 'Tags')} hint="Comma-separated. Used by the lead list filter chips.">
              <Input
                value={form.tags_input}
                onChange={(e) => setForm({ ...form, tags_input: e.target.value })}
                placeholder="comma, separated, tags"
              />
            </Field>
          ))}
          {show('next_follow_up_at', (
            <F
              label={lbl('next_follow_up_at', 'Next follow-up')}
              type="date"
              style={os('next_follow_up_at')}
              value={form.next_follow_up_at}
              onChange={(v) => setForm({ ...form, next_follow_up_at: v })}
            />
          ))}
        </div>

        {!isKinematic && <>
        <SL>Pin location</SL>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
          {/* Spark & Ray: the pin follows the address (pick one above); the device GPS is only offered for a lead that has no address yet. */}
          {!(b2bAccounts && form.address_line1.trim()) && (
            <Button type="button" size="sm" onClick={captureLocation} disabled={geoBusy} icon={<LocateFixed size={14} strokeWidth={2} />}>{geoBusy ? 'Locating…' : 'Use current location'}</Button>
          )}
          {(form.latitude || form.longitude) && (
            <IconButton label="Clear location" onClick={() => setForm({ ...form, latitude: '', longitude: '' })}><X size={15} strokeWidth={1.8} /></IconButton>
          )}
        </div>
        <Grid>
          <F label="Latitude" value={form.latitude} onChange={(v) => setForm({ ...form, latitude: v })} />
          <F label="Longitude" value={form.longitude} onChange={(v) => setForm({ ...form, longitude: v })} />
        </Grid>
        </>}
        </>
      ); })()}
    </Modal>
  );
}

function seed(l: Lead) {
  const anyL = l as Lead & {
    owner_id?: string | null;
    alternate_mobiles?: string[] | null;
    address_line2?: string | null;
    custom_fields?: Record<string, unknown> | null;
    account_id?: string | null;
  };
  return {
    first_name: l.first_name || '', last_name: l.last_name || '',
    email: l.email || '', phone: l.phone || '',
    status: l.status,
    source_id: (l as any).source_id || '',
    // Connected-B2B built-in field; '' = not set.
    lead_type: (l.lead_type === 'requirement' || l.lead_type === 'discussion' ? l.lead_type : '') as '' | 'requirement' | 'discussion',
    owner_id: anyL.owner_id || '',
    alternate_mobiles: Array.isArray(anyL.alternate_mobiles) ? anyL.alternate_mobiles : [],
    custom_fields: (anyL.custom_fields && typeof anyL.custom_fields === 'object') ? { ...(anyL.custom_fields as Record<string, unknown>) } : {} as Record<string, unknown>,
    company: l.company || '', title: l.title || '', industry: l.industry || '',
    // Connected-B2B (Spark & Ray): the CRM account this B2B lead's company is
    // linked to. Pre-filled so an existing link shows as "Linked" on open and
    // is harmlessly re-sent on save; the typeahead lets the rep relink.
    account_id: anyL.account_id || '',
    is_b2c: !!l.is_b2c,
    date_of_birth: l.date_of_birth || '', gender: l.gender || '',
    address_line1: l.address_line1 || '',
    address_line2: anyL.address_line2 || '',
    city: l.city || '', state: l.state || '',
    postal_code: l.postal_code || '', country: l.country || 'India',
    preferred_contact_method: l.preferred_contact_method || '',
    marketing_consent: !!l.marketing_consent, whatsapp_consent: !!l.whatsapp_consent,
    latitude:  l.latitude  != null ? String(l.latitude)  : '',
    longitude: l.longitude != null ? String(l.longitude) : '',
    notes: l.notes || '',
    // Captured when the rep moves status to lost / unqualified. Stored
    // so the LostReasons report can roll up "why are we losing leads".
    lost_reason: (l as Lead & { lost_reason?: string | null }).lost_reason || '',
    // Tags persist as a string[] but render as a single comma-separated
    // input — same shape the lead-create form uses.
    tags_input: Array.isArray((l as Lead & { tags?: string[] | null }).tags)
      ? ((l as Lead & { tags?: string[] | null }).tags as string[]).join(', ')
      : '',
    // When the rep should next touch this lead — native column, every tenant
    // (not the BMW-only next_follow_up_date custom field). ISO datetime from
    // the API, truncated to the date the <input type="date"> wants.
    next_follow_up_at: (anyL.next_follow_up_at ? String(anyL.next_follow_up_at).slice(0, 10) : ''),
    // Spark & Ray structured capture (Option A). department / requirement / site_id
    // seed from the row; group and plant NAMES are resolved after open (from the
    // account's parent group and its sites).
    department: l.department || '', requirement: l.requirement || '', site_id: l.site_id || '',
    // Parent Company / Group round-trips: the API stamps `parent_company` (the linked
    // account's parent group), so reopening the lead shows what was saved.
    group: (l as { parent_company?: string | null }).parent_company || '', plant: '',
  };
}
// One make/product/qty line under the lead's requirement (Spark & Ray), mirroring
// the new-lead form. Values are strings for controlled inputs, parsed on submit.
type ProductLineRow = {
  key: string;
  makeId: string; makeName: string; productId: string; productName: string;
  qty: string; unit: string; lineValue: string;
};
const newProductLine = (): ProductLineRow => ({
  key: Math.random().toString(36).slice(2),
  makeId: '', makeName: '', productId: '', productName: '', qty: '', unit: '', lineValue: '',
});

// One-line hint shown under each section title, keyed by the section name —
// mirrors the lead-CREATE form's `<Section title hint>` so the edit form reads
// as clearly grouped sections rather than a flat list of fields.
const SECTION_HINTS: Record<string, string> = {
  'Contact': "Who you're talking to.",
  'Person': 'The person this requirement is for.',
  'Company & plant': 'The organisation, group and plant.',
  'Requirement & products': 'What they need, and the make / product / qty.',
  'Assignment': 'Stage, source and owner.',
  'Company': 'Where they work.',
  'Location': 'Used for city scoping and routing.',
  'Customer': 'Personal details.',
  'Address': 'Where to reach them.',
  'Consent': 'Communication permissions.',
  'Additional details': 'Custom fields for your team.',
  'Activity': 'Log a visit while editing.',
  'Notes & tags': 'Internal notes and list filter chips.',
  'Pin location': 'GPS coordinates for this lead.',
};
// Section header — a prominent full-contrast title + hairline divider (above
// every section but the first) + the keyed hint, so the edit modal groups
// fields into clear sections the same way the create form does.
// One icon per section heading (by name) — the same ones the create form uses.
const SECTION_ICON: Record<string, LucideIcon> = {
  Contact: ContactIcon, Person: UserRound, 'Company & plant': Building2, 'Requirement & products': Package, Assignment: UserPlus,
  Company: Building2, Location: MapPin, Customer: UserRound, Address: MapPin, Consent: ShieldCheck, 'Additional details': SlidersHorizontal,
  Activity: CheckSquare, 'Notes & tags': StickyNote, 'Pin location': LocateFixed, 'Schedule visit': CalendarClock,
};
function SL({ children, first }: { children: React.ReactNode; first?: boolean }) {
  // Ordered mode: the field sections are flattened into one grid, so their headings dissolve (see FlatRegion).
  if (useContext(FlatCtx)) return null;
  const hint = typeof children === 'string' ? SECTION_HINTS[children] : undefined;
  return (
    <div style={{ margin: first ? '2px 0 12px' : '22px 0 12px', paddingTop: first ? 0 : 18, borderTop: first ? 0 : '1px solid var(--border)' }}>
      <div style={{ ...eyebrowStyle, fontSize: 12, fontWeight: 700, color: 'var(--text)', display: 'flex', alignItems: 'center', gap: 6 }}>
        {typeof children === 'string' && SECTION_ICON[children] && <InlineIcon icon={SECTION_ICON[children]} size={14} style={{ color: 'var(--text-dim)' }} />}
        {children}
      </div>
      {hint && <div style={{ fontSize: 12.5, color: 'var(--text-dim)', marginTop: 4 }}>{hint}</div>}
    </div>
  );
}
function Grid({ children }: { children: React.ReactNode }) {
  if (useContext(FlatCtx)) return <div style={{ display: 'contents' }}>{children}</div>;
  return <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '14px 20px' }}>{children}</div>;
}
// Form order. When the admin has ordered the lead's fields, the field sections of the modal are flattened into ONE
// grid (FlatRegion) so built-in rows and custom fields can interleave through CSS `order`: section headings and
// grids dissolve (`display: contents`) and every row becomes an item of that grid. Not ordered: FlatRegion and
// FlatBlock render their children as they are and the layout is unchanged.
const FlatCtx = createContext(false);
function FlatRegion({ flat, children }: { flat: boolean; children: React.ReactNode }) {
  if (!flat) return <>{children}</>;
  return (
    <FlatCtx.Provider value>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '14px 20px' }}>{children}</div>
    </FlatCtx.Provider>
  );
}
// A block that keeps its own heading (consent, contacts & requirements): one full-width item of the flat grid.
function FlatBlock({ flat, style, children }: { flat: boolean; style?: React.CSSProperties; children: React.ReactNode }) {
  if (!flat) return <>{children}</>;
  return <FlatCtx.Provider value={false}><div style={{ gridColumn: '1 / -1', ...style }}>{children}</div></FlatCtx.Provider>;
}
function F(p: { label: string; value: string; onChange: (v: string) => void; type?: string; required?: boolean; phone?: boolean; style?: React.CSSProperties }) {
  // Phone fields strip non-digit characters on input and cap at 10 so the
  // value held in form state is always a clean 10-digit mobile (or empty).
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = p.phone ? normalizeIndianMobileInput(e.target.value) : e.target.value;
    p.onChange(v);
  };
  return (
    <Field label={p.label} required={p.required} style={p.style}>
      <Input
        type={p.phone ? 'tel' : (p.type || 'text')}
        inputMode={p.phone ? 'numeric' : undefined}
        pattern={p.phone ? '[0-9]{10}' : undefined}
        maxLength={p.phone ? 10 : undefined}
        autoComplete={p.phone ? 'tel-national' : undefined}
        value={p.value}
        onChange={handleChange}
        required={p.required}
        placeholder={p.phone ? '10-digit mobile' : undefined}
      />
    </Field>
  );
}
function SF(p: { label: string; value: string; options: Array<{ value: string; label: string }>; onChange: (v: string) => void; required?: boolean; style?: React.CSSProperties }) {
  return (
    <Field label={p.label} required={p.required} style={p.style}>
      <Select value={p.value} required={p.required} onChange={(e) => p.onChange(e.target.value)}>{p.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>
    </Field>
  );
}
function CB({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) { return <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 13.5, color: 'var(--text)', marginBottom: 8, cursor: 'pointer' }}><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ width: 16, height: 16 }} />{children}</label>; }
