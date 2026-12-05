// Per-client SECTION overrides — which cards a page shows, and what they are called.
//
// `crmFieldOverrides.ts` decides which built-in FIELDS a form shows. This is the same idea one level up: a
// whole card on a detail page — Next best action, Product of interest, Score, Related deals — switched off or
// renamed for one client. Stored beside the field overrides in `crm_settings.config.section_overrides`, keyed
// `<surface>.<section>` -> { hidden?, label?, order? }.
//
// WHO EDITS IT: the operator, in Client Management, per client. Not the client themselves — so it is written
// through `/api/v1/crm/section-overrides/:clientId`, which resolves the CLIENT's own organisation on the
// server. Writing it through the ordinary settings endpoint would save to the operator's own row and never
// reach a single device; see Kinematic/src/services/crm/sectionOverrides.service.ts for why.
//
// THE KEY IS THE CONTRACT. The same string appears in four places: here, the backend allowlist
// (LEAD_DETAIL_SECTIONS), the iOS resolver (LeadSectionOverridesModel) and the Android one
// (LeadSectionOverrides). A key that exists in only some of them is a switch that does nothing on the others,
// which is why the backend refuses to store an unknown one rather than accepting it quietly.

export type SectionOverride = {
  hidden?: boolean;
  label?: string;
  /** Reserved for reordering cards; no render site reads it yet. */
  order?: number;
};
export type SectionOverrides = Record<string, SectionOverride>;

/** Where a section appears, used only to group the switches in the admin UI. */
export type SectionGroup = 'Identity' | 'Actions' | 'Intelligence' | 'Profile' | 'Commerce' | 'Activity';

export type SectionDef = {
  key: string;
  /** The built-in name, shown when no label override is set. */
  label: string;
  /** One line in the admin UI saying what the card actually is. */
  blurb: string;
  group: SectionGroup;
  /** Where it renders. Tells the admin a switch will not reach a platform that has no such card. */
  on: Array<'web' | 'ios' | 'android'>;
  /** May be renamed but never hidden — the page would lose the point of itself. */
  locked?: boolean;
};

/**
 * Every configurable section of the lead detail page.
 *
 * Taken from the real render sites, not invented: iOS `LeadDetailView.swift`, Android `LeadDetailScreen.kt`
 * and the web lead page. `on` records honestly where each one exists — the B2C profile card and sample
 * invoices, for instance, are not on every platform, and the admin should see that rather than wonder why a
 * switch appeared to do nothing.
 */
export const LEAD_DETAIL_SECTIONS: SectionDef[] = [
  { key: 'lead_detail.header', label: 'Lead header', blurb: 'Name, status and the badges at the top of the page.', group: 'Identity', on: ['web', 'ios', 'android'], locked: true },
  { key: 'lead_detail.lifecycle', label: 'Lifecycle', blurb: 'Disqualify and reopen controls, and the disqualified / converted banners.', group: 'Actions', on: ['web', 'ios', 'android'] },
  { key: 'lead_detail.actions', label: 'Action bar', blurb: 'Convert, Assign, Deactivate and Delete.', group: 'Actions', on: ['web', 'ios', 'android'] },
  { key: 'lead_detail.share', label: 'Share', blurb: 'Share this lead as text.', group: 'Actions', on: ['ios', 'android'] },
  { key: 'lead_detail.converted_to', label: 'Converted to', blurb: 'Links to the contact, account and deal this lead became.', group: 'Identity', on: ['web', 'ios', 'android'] },

  { key: 'lead_detail.next_best_action', label: 'Next best action', blurb: 'KINI’s suggestion for what to do next, with a one-tap way to do it.', group: 'Intelligence', on: ['web', 'ios', 'android'] },
  { key: 'lead_detail.score', label: 'Lead score', blurb: 'The fit / intent score and what moved it.', group: 'Intelligence', on: ['web', 'ios', 'android'] },
  { key: 'lead_detail.suggest', label: 'Suggest (KINI)', blurb: 'The ✨ Suggest panel that reads a draft update and offers follow-ups.', group: 'Intelligence', on: ['web', 'ios', 'android'] },

  { key: 'lead_detail.products', label: 'Product of interest', blurb: 'The products or SKUs this lead is interested in.', group: 'Commerce', on: ['web', 'ios', 'android'] },
  { key: 'lead_detail.related_deals', label: 'Related deals', blurb: 'Deals opened from this lead.', group: 'Commerce', on: ['web', 'ios', 'android'] },
  { key: 'lead_detail.spark_deals', label: 'Deals (Spark layout)', blurb: 'The alternative deal list used by the Spark & Ray build.', group: 'Commerce', on: ['ios', 'android'] },
  { key: 'lead_detail.deals_rollup', label: 'Deal totals', blurb: 'The one-line roll-up of open and won value.', group: 'Commerce', on: ['web', 'ios', 'android'] },
  { key: 'lead_detail.sample_invoices', label: 'Sample invoices', blurb: 'Upload and list sample invoices (Spark & Ray).', group: 'Commerce', on: ['ios', 'android'] },

  { key: 'lead_detail.b2c_profile', label: 'Personal profile', blurb: 'Date of birth, gender and the other B2C personal fields.', group: 'Profile', on: ['web', 'ios', 'android'] },
  { key: 'lead_detail.contacts', label: 'Contacts captured', blurb: 'People captured against this lead on a visit.', group: 'Profile', on: ['web', 'ios', 'android'] },
  { key: 'lead_detail.people', label: 'People', blurb: 'The linked people directory entries.', group: 'Profile', on: ['web', 'ios', 'android'] },
  { key: 'lead_detail.alternate_numbers', label: 'Alternate numbers', blurb: 'Additional phone numbers held for this lead.', group: 'Profile', on: ['web', 'ios', 'android'] },
  { key: 'lead_detail.address', label: 'Address', blurb: 'Street, city, state, postal code and country.', group: 'Profile', on: ['web', 'ios', 'android'] },
  { key: 'lead_detail.location', label: 'Location', blurb: 'Map coordinates and the pin captured on site.', group: 'Profile', on: ['web', 'ios', 'android'] },
  { key: 'lead_detail.record', label: 'Record details', blurb: 'Reference, owner, created and updated timestamps.', group: 'Profile', on: ['web', 'ios', 'android'] },

  { key: 'lead_detail.recent_updates', label: 'Recent updates', blurb: 'The append-only notes timeline reps write against the lead.', group: 'Activity', on: ['web', 'ios', 'android'] },
  { key: 'lead_detail.activities', label: 'Activities', blurb: 'Calls, visits and tasks logged against this lead.', group: 'Activity', on: ['web', 'ios', 'android'] },
  { key: 'lead_detail.conversations', label: 'Recorded calls', blurb: 'Call recordings and their transcripts and insights.', group: 'Activity', on: ['web', 'ios', 'android'] },
];

export const SECTION_GROUP_ORDER: SectionGroup[] = ['Identity', 'Actions', 'Intelligence', 'Commerce', 'Profile', 'Activity'];

/** Everything configurable today. Lead detail for now; other surfaces append here and nothing else changes. */
export const SECTION_REGISTRY: SectionDef[] = [...LEAD_DETAIL_SECTIONS];

const BY_KEY = new Map(SECTION_REGISTRY.map((s) => [s.key, s]));
export const sectionDef = (key: string): SectionDef | undefined => BY_KEY.get(key);

/** The surface a key belongs to (`lead_detail.score` -> `lead_detail`). */
export const sectionSurface = (key: string): string => key.split('.')[0] ?? '';

/**
 * Pull `section_overrides` out of whatever shape the settings read came back as. Defensive about a missing
 * config (a fresh tenant) and about the key not existing yet, both of which must read as "nothing overridden"
 * rather than throwing on a detail page.
 */
export function extractSectionOverrides(settingsData: unknown): SectionOverrides {
  const cfg = (settingsData as { config?: Record<string, unknown> } | null | undefined)?.config;
  if (!cfg) return {};
  const so = (cfg as { section_overrides?: unknown }).section_overrides;
  return so && typeof so === 'object' && !Array.isArray(so) ? (so as SectionOverrides) : {};
}

export type SectionHelpers = {
  /** Hidden by the admin? A locked section is never hidden, whatever is stored. */
  isHidden: (key: string) => boolean;
  /**
   * What to call this card: the admin's override if they set one, otherwise the `fallback` THE CALL SITE
   * passes — its own built-in text.
   *
   * The registry's `label` is NOT the fallback, and that order matters. The registry names the SWITCH in
   * Client Management, where "Recent updates" and "Related deals" read well in a list of cards. The product
   * calls those same places "Timeline" and "Deals". Preferring the registry renamed three tabs the moment
   * this shipped — which the e2e suite caught by looking for a tab named Timeline and not finding one.
   */
  labelFor: (key: string, fallback?: string) => string;
  /**
   * Only the admin's override, or undefined.
   *
   * For a card that already derives its own title (the requirement card titles itself from the `requirement`
   * FIELD's label, which an admin can also relabel). Passing `labelFor`'s result there would override that
   * existing behaviour even when nobody asked for a section label; this lets the card keep its own logic
   * until an admin genuinely sets one.
   */
  labelOverride: (key: string) => string | undefined;
  /** Sort key for a card; unplaced sections keep their built-in order. */
  orderOf: (key: string) => number;
};

export const UNORDERED_LAST = 100000;

/**
 * Helpers bound to one override map. Mirrors `buildFieldHelpers` so the two feel the same at a render site.
 *
 * `isHidden` answers false for a key the registry does not know: an unrecognised key must never blank out a
 * card, since that would turn a stale or mistyped setting into a missing page.
 */
export function buildSectionHelpers(overrides: SectionOverrides | undefined): SectionHelpers {
  const map = overrides || {};
  return {
    isHidden: (key) => {
      const def = BY_KEY.get(key);
      if (!def || def.locked) return false;
      return map[key]?.hidden === true;
    },
    labelFor: (key, fallback) => {
      const o = map[key]?.label;
      if (o && o.trim()) return o.trim();
      // The call site's own text wins over the registry's — see the type above for why.
      return fallback ?? BY_KEY.get(key)?.label ?? key;
    },
    labelOverride: (key) => {
      const o = map[key]?.label;
      return o && o.trim() ? o.trim() : undefined;
    },
    orderOf: (key) => {
      const o = map[key]?.order;
      if (typeof o === 'number') return o;
      const i = SECTION_REGISTRY.findIndex((s) => s.key === key);
      return i >= 0 ? i : UNORDERED_LAST;
    },
  };
}

/** How many of a surface's sections are on, for the counts on the admin card. */
export function sectionCounts(overrides: SectionOverrides | undefined, surface?: string): { on: number; total: number } {
  const defs = surface ? SECTION_REGISTRY.filter((s) => sectionSurface(s.key) === surface) : SECTION_REGISTRY;
  const helpers = buildSectionHelpers(overrides);
  let on = 0;
  for (const d of defs) if (!helpers.isHidden(d.key)) on += 1;
  return { on, total: defs.length };
}
