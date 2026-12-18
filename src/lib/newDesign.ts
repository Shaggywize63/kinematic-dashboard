/**
 * The dashboard's NEW DESIGN — the Aurora theme, the redesigned Recent updates, the custom icon
 * family, and the movable / resizable tiles — is now the ONLY design. It used to be staged behind
 * a rollout gate (`NEW_DESIGN_FOR_ALL` / `NEW_DESIGN_EMAILS`) with a per-user Classic ⇄ New toggle
 * that remembered a stored preference in localStorage (see designStore.ts). Both are gone: the
 * migration to the new design is complete and permanent for every signed-in account, there is no
 * Classic fallback left to switch to, and the header/Appearance toggle has been removed.
 *
 * `NEW_DESIGN_FOR_ALL` is kept as the one constant designStore.ts still reads, so the history of
 * "this used to be a staged rollout" stays legible without resurrecting the allow-list machinery.
 */
export const NEW_DESIGN_FOR_ALL = true;
