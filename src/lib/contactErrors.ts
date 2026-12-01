/**
 * Turn a raw backend/Postgres error into something a rep can act on. The unique constraints on
 * crm_contacts (email, primary mobile per org) otherwise surface as "duplicate key value violates
 * unique constraint ux_crm_contacts_org_email", which means nothing to a user.
 */
export function friendlyContactError(message?: string | null): string {
  const m = (message || '').toLowerCase();
  if (m.includes('ux_crm_contacts_org_email') || (m.includes('duplicate') && m.includes('email'))) {
    return 'A contact with this email already exists in your organisation. Search for them instead, or use a different email.';
  }
  if (m.includes('ux_crm_contacts_org_phone') || m.includes('ux_crm_contacts_org_mobile') || (m.includes('duplicate') && (m.includes('phone') || m.includes('mobile')))) {
    return 'A contact with this primary mobile already exists in your organisation. Search for them instead, or use a different number.';
  }
  if (m.includes('duplicate key') || m.includes('unique constraint')) {
    return 'This contact already exists in your organisation.';
  }
  return message || 'Create failed';
}
