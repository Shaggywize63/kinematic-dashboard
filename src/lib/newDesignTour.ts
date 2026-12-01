/**
 * The guided tour of the new design: what the steps ARE, separately from how they are drawn.
 *
 * No React, no DOM and no imports, so the step list and the rules that pick it are unit-testable in
 * Node (e2e/new-design-tour.spec.ts) rather than only through the browser.
 *
 * Two rules decide which steps a person gets:
 *
 *  1. `only` — the switch step is worded for where you already are. Someone on Classic is told how to
 *     turn the new design ON (and offered a button that does it); someone already on New is shown the
 *     same control and told Classic is still there. Only one of the two is ever in the list.
 *  2. `desktopOnly` — the design switch and the Customize-layout control live in the desktop header
 *     (TopBar renders both behind `!isMobile`). On a phone those steps would point at nothing, so they
 *     are dropped and one honest note takes their place: the new look still applies, the controls are
 *     on a computer.
 *
 * An `anchor` is a wish, not a requirement. `placeStep` spotlights the element when the page has it
 * and falls back to a centred card when it does not — so a step still reads correctly on a page
 * without that control (the Customize button only exists where a page has movable tiles) instead of
 * vanishing or pointing at empty space.
 */

export type TourPlacement = 'center' | 'bottom' | 'top' | 'left' | 'right';

export interface TourStep {
  id: string;
  /** Small mono label above the title. */
  eyebrow: string;
  title: string;
  body: string;
  /** CSS selector of the element to spotlight. Omitted — or absent from the page — means a centred card. */
  anchor?: string;
  /** Where the card sits relative to the anchor. Ignored when the step renders centred. */
  placement: TourPlacement;
  /** In the list only when the new design is off (`'classic'`) or on (`'new'`). */
  only?: 'classic' | 'new';
  /** Dropped on a phone, where the control it points at is not rendered. */
  desktopOnly?: boolean;
  /** Offers "Turn on the new design" beside Next. */
  action?: 'enable-new';
}

/** Opens the tour on any dashboard page: /dashboard?tour=new-design. This is what the announcement email links to. */
export const TOUR_QUERY_KEY = 'tour';
export const TOUR_QUERY_VALUE = 'new-design';

const STEPS: readonly TourStep[] = [
  {
    id: 'welcome',
    eyebrow: 'New in Kinematic',
    title: 'The new dashboard is here',
    body: 'A lighter look, icons drawn for Kinematic, and KPI tiles you can arrange yourself. Classic stays one click away, so nothing is taken away from you.',
    placement: 'center',
  },
  {
    id: 'switch-on',
    eyebrow: 'The switch',
    title: 'Turn it on here',
    body: 'Classic or New, whenever you like. Your choice is remembered on this browser and nobody else is affected by it — and your data is exactly the same either way.',
    anchor: '[data-testid="design-toggle"]',
    placement: 'bottom',
    only: 'classic',
    desktopOnly: true,
    action: 'enable-new',
  },
  {
    id: 'switch-back',
    eyebrow: 'The switch',
    title: 'You are on the new design',
    body: 'This is the control you came in by. Classic is still here and stays here — your choice is remembered on this browser, and your data is the same either way.',
    anchor: '[data-testid="design-toggle"]',
    placement: 'bottom',
    only: 'new',
    desktopOnly: true,
  },
  {
    id: 'phone-note',
    eyebrow: 'On a phone',
    title: 'The new look follows you here',
    body: 'The design switch and the layout controls live in the header on a computer, where there is room for them. The look itself applies everywhere you sign in.',
    placement: 'center',
    desktopOnly: false,
  },
  {
    id: 'look',
    eyebrow: "What's new",
    title: 'A calmer surface',
    body: 'Softer panels, clearer type and more room between things — and every chart, pie and gauge restyled to match, in light mode and dark.',
    placement: 'center',
  },
  {
    id: 'icons',
    eyebrow: "What's new",
    title: 'Icons drawn for Kinematic',
    body: 'Every section of the menu has its own glyph, so you can find a page by its shape as much as by reading the label.',
    anchor: '[aria-label="Main navigation"]',
    placement: 'right',
  },
  {
    id: 'tiles',
    eyebrow: "What's new",
    title: 'Your figures, in your order',
    body: 'Customize layout lets you drag a tile somewhere else, make the one you care about bigger, and leave it that way — it is saved for you. Reset puts the page back.',
    anchor: '[data-testid="tiles-customize"]',
    placement: 'bottom',
    desktopOnly: true,
  },
  {
    id: 'updates',
    eyebrow: "What's new",
    title: 'Recent updates, rebuilt',
    body: "On a lead's Timeline: fuller note cards with the time in IST, the newest one marked for a moment, and one tap to log a note as a call, a visit or a follow-up.",
    placement: 'center',
  },
  {
    id: 'done',
    eyebrow: 'That is the tour',
    title: 'Switch whenever you like',
    body: 'The Classic ⇄ New control stays in the header. You can run this tour again any time from My account.',
    placement: 'center',
  },
];

/** Every step defined, in order — the source the tour and its tests both read. */
export const allTourSteps = (): TourStep[] => STEPS.map((s) => ({ ...s }));

/**
 * The steps this person gets. `isNew` picks the wording of the switch step; `compact` drops the steps
 * whose control is desktop-only and keeps the phone note in their place.
 */
export function tourSteps({ isNew, compact }: { isNew: boolean; compact: boolean }): TourStep[] {
  return STEPS.filter((s) => {
    if (s.only && s.only !== (isNew ? 'new' : 'classic')) return false;
    if (s.id === 'phone-note') return compact;
    if (compact && s.desktopOnly) return false;
    return true;
  }).map((s) => ({ ...s }));
}

/**
 * Where a step should be drawn, given whether its anchor is on the page. A step whose anchor is
 * missing is NOT dropped — it is drawn centred, so its copy is still read.
 */
export function placeStep(step: TourStep, anchorFound: boolean): { spotlight: boolean; placement: TourPlacement } {
  const spotlight = !!step.anchor && anchorFound;
  return { spotlight, placement: spotlight ? step.placement : 'center' };
}

/**
 * The step to land on after the list changes under us — which happens when the Classic step's own
 * button turns the new design on, swapping `switch-on` out for `switch-back`. Keeping the person's
 * place by id first, then by position, means the flip never throws them back to the start or past
 * the step they were reading.
 */
export function keepPlace(next: TourStep[], currentId: string, currentIndex: number): number {
  const byId = next.findIndex((s) => s.id === currentId);
  if (byId >= 0) return byId;
  if (next.length === 0) return 0;
  return Math.min(Math.max(currentIndex, 0), next.length - 1);
}
