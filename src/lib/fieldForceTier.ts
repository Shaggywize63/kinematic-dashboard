/**
 * Which tier a seat sits in — field rep, supervisor, or head office.
 *
 * Mirrors `src/lib/fieldForce.ts` in the backend (repo `Kinematic`); keep the
 * two in step. The rule has to cope with two tenant shapes:
 *
 *  - **Preset-role tenants** mark reps `executive` / `field_executive` and
 *    supervisors `supervisor` / `city_manager`.
 *  - **Hierarchy-RBAC tenants** (KOF, ByteBack) put EVERY seat on the generic
 *    `sub_admin` preset and separate them only by their designation's
 *    `data_scope`: `own` = field rep, `team` = supervisor, `all` = office.
 *
 * Filtering the directory on the preset alone therefore listed NOBODY for a
 * hierarchy tenant — KOF has 19 working seats and not one row with
 * `role = 'executive'`, so the Field Force page showed 0 of 21 while the whole
 * team was out working. `/api/v1/users` already returns the designation
 * relation for exactly this reason.
 */

const ADMIN_TIER_PRESETS = new Set(['sub_admin', 'admin', 'main_admin', 'super_admin', 'client']);
const FIELD_PRESETS = new Set(['executive', 'field_executive']);
const SUPERVISOR_PRESETS = new Set(['supervisor', 'city_manager']);

export type FieldForceTier = 'field' | 'supervisor' | 'office';

export interface TierableUser {
  role?: string | null;
  /** PostgREST returns the embed as an object, or as an array on some shapes. */
  org_role?: { name?: string | null; data_scope?: string | null }
           | { name?: string | null; data_scope?: string | null }[]
           | null;
}

export function dataScopeOf(u: TierableUser): string | null {
  const rel = Array.isArray(u?.org_role) ? u.org_role[0] : u?.org_role;
  return rel?.data_scope ?? null;
}

/** The designation to show in the list, e.g. "Marketing Officer". */
export function designationOf(u: TierableUser): string | null {
  const rel = Array.isArray(u?.org_role) ? u.org_role[0] : u?.org_role;
  return rel?.name ?? null;
}

export function fieldForceTier(u: TierableUser): FieldForceTier {
  const role = String(u?.role || '').trim().toLowerCase();
  if (FIELD_PRESETS.has(role)) return 'field';
  if (SUPERVISOR_PRESETS.has(role)) return 'supervisor';

  const scope = dataScopeOf(u);
  if (scope === 'own') return 'field';
  if (scope === 'team') return 'supervisor';
  if (scope === 'all') return 'office';

  return ADMIN_TIER_PRESETS.has(role) ? 'office' : 'field';
}

/**
 * Who belongs in the Field Force directory: the people who work the patch —
 * field reps and the supervisors over them. Head office (scope `all`, and the
 * client/admin logins) is managed in Settings, not here.
 */
export function isInFieldForceDirectory(u: TierableUser): boolean {
  return fieldForceTier(u) !== 'office';
}

export const TIER_LABEL: Record<FieldForceTier, string> = {
  field: 'Field Executive',
  supervisor: 'Supervisor',
  office: 'Head Office',
};
