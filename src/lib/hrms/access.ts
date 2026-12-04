// Who may use HRMS. The master admin, as themselves — and now a client who was granted one of the HRMS
// modules in Client Management. This is the one place that decides; the sidebar and the module's own layout
// both call it (the nav hides the entries, the layout enforces it for deep links and stale caches).
//
// The master admin is recognised by the REAL signed-in email (isMasterAdmin also looks through an
// impersonation). While the master admin is viewing AS a client or user, HRMS is hidden: that view should
// look like the client's own.
//
// A grant is read STRICTLY: the module must be present in the list. `hasModule()` in the dashboard layout
// treats an empty entitlement list as "allow everything" for un-provisioned legacy clients, and that fallback
// must never unlock personal data (PAN, bank accounts, dates of birth). Finance is handled the same way.
//
// This only decides what the browser shows. The server decides what the browser GETS: /api/v1/hrms refuses a
// client who lacks the module for that area, and refuses them outright when their organisation holds more
// than one client, because HRMS rows are per-organisation and would otherwise be shared. See
// Kinematic/src/middleware/hrmsAccess.ts.

import { isMasterAdmin } from '../clientFeatures';

/** Every HRMS module id is `hrms_`-prefixed; one grant is enough to show the section. */
export const HRMS_MODULE_PREFIX = 'hrms_';

export function grantsHrms(user: unknown): boolean {
  const list = (user as { enabled_modules?: unknown } | null)?.enabled_modules;
  return Array.isArray(list) && list.some((m) => typeof m === 'string' && m.startsWith(HRMS_MODULE_PREFIX));
}

export function canUseHrms(user: unknown): boolean {
  if (!user) return false;
  const impersonating = !!(user as { impersonated_by?: unknown }).impersonated_by;
  if (impersonating) return false;
  if (isMasterAdmin(user as Parameters<typeof isMasterAdmin>[0])) return true;
  return grantsHrms(user);
}
