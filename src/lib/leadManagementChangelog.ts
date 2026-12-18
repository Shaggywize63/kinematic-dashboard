// Recent changes to the Lead Management module, surfaced by WhatsNewPanel
// (components/crm/analytics/WhatsNewPanel.tsx) at the top of the CRM dashboard.
//
// Deliberately separate from whatsNew.ts (the sidebar "New" badge) and
// intros.ts (one-time popups) — this is a standing, always-visible changelog
// for one module, not a per-section badge or a popup. See WhatsNewPanel.tsx
// for how `id` drives the "seen" / collapse behaviour: the newest entry's id
// is what gets compared against what a browser has acknowledged, so adding a
// new entry at the top (with a new id) is what re-opens the panel for
// everyone, the same convention whatsNew.ts and intros.ts use.
//
// Keep this list focused on Lead Management (not Deals/Accounts/Distribution)
// and newest-first; a handful of recent entries is enough; trim the oldest
// when it stops being news.

export interface LeadManagementChange {
  id: string;
  date: string; // YYYY-MM-DD
  title: string;
  description: string;
  href?: string;
}

export const LEAD_MANAGEMENT_CHANGELOG: LeadManagementChange[] = [
  {
    id: 'whatsapp-quick-update',
    date: '2026-12-17',
    title: 'WhatsApp quick-update bot',
    description: 'Reply to the lead\u2019s WhatsApp thread by text or voice note and the bot logs the activity on the right lead \u2014 no app required.',
    href: '/dashboard/crm/leads',
  },
  {
    id: 'call-recording-auto-activity',
    date: '2026-12-17',
    title: 'Call recordings auto-log as activities',
    description: 'An analyzed call recording is now transcribed and saved as a completed Activity on the lead automatically, instead of waiting on a manual note.',
    href: '/dashboard/crm/leads',
  },
  {
    id: 'quick-log-buttons',
    date: '2026-12-17',
    title: 'Quick-log buttons',
    description: 'One-tap "Called", "WhatsApp\u2019d" and "Met" buttons on a lead log the activity instantly \u2014 no full activity form needed for the common outcomes.',
    href: '/dashboard/crm/leads',
  },
  {
    id: 'followup-tags-ghost-risk',
    date: '2026-12-14',
    title: 'Follow-up dates, tags & ghost-risk badges',
    description: 'Every lead now carries a follow-up date and custom tags, with a ghost-risk badge that flags leads going quiet before they\u2019re lost \u2014 visible on the list, Kanban and dashboard widgets.',
    href: '/dashboard/crm/leads',
  },
  {
    id: 'ai-lead-modules',
    date: '2026-12-08',
    title: 'AI lead tools: routing, pre-qualification, enrichment & duplicates',
    description: 'New leads are auto-routed to the best rep, pre-qualified by a conversational bot, enriched with firmographic data, checked for duplicates, and scored for ghosting risk \u2014 all automatic.',
    href: '/dashboard/crm/leads',
  },
];
