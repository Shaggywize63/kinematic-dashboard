import { test, expect } from '@playwright/test';
import { friendlyContactError } from '../src/lib/contactErrors';

/**
 * Creating a contact whose email (or primary mobile) already exists must surface a message a rep can
 * act on — not the raw "duplicate key value violates unique constraint ux_crm_contacts_org_email".
 */
test.describe('friendlyContactError', () => {
  test('maps the unique-email constraint to an actionable message', () => {
    const msg = friendlyContactError('duplicate key value violates unique constraint "ux_crm_contacts_org_email"');
    expect(msg).toMatch(/A contact with this email already exists/i);
    expect(msg).not.toMatch(/ux_crm_contacts_org_email|duplicate key/i);
  });

  test('maps the unique primary-mobile constraint', () => {
    expect(friendlyContactError('duplicate key value violates unique constraint "ux_crm_contacts_org_phone"'))
      .toMatch(/A contact with this primary mobile already exists/i);
  });

  test('a generic duplicate is still softened', () => {
    expect(friendlyContactError('duplicate key value violates unique constraint "whatever"'))
      .toMatch(/already exists/i);
  });

  test('a non-duplicate error is passed through unchanged', () => {
    expect(friendlyContactError('Network error')).toBe('Network error');
    expect(friendlyContactError('')).toBe('Create failed');
    expect(friendlyContactError(null)).toBe('Create failed');
  });
});
