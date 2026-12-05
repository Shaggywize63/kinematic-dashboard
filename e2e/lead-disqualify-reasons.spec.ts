import { test, expect, type Page } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';
import { UNQUALIFIED_REASONS, LOST_LEAD_REASONS } from '../src/components/crm/LeadDisqualifyModal';

/**
 * The lead close-out reason lists.
 *
 * `lost_reason` is stored as FREE TEXT and the win/loss and disqualification reports group on the
 * string, which makes these lists a cross-platform contract rather than a local UI detail: the same
 * reason must read identically here, on iOS (`LeadDisqualifyView.swift`) and on Android
 * (`LeadDetailScreen.kt`), or one spelling becomes a second bucket on the report. iOS had already
 * drifted — it was missing "Out of region" — which is what the matching tests on each platform now
 * guard against.
 *
 * For the same reason an entry is never renamed or removed: rows already carry these strings, and
 * editing one orphans that history into a bucket nothing offers any more.
 */

const LEAD = {
  id: 'ld-1', first_name: 'Asha', last_name: 'Rao', status: 'working',
  phone: '9876543210', email: 'asha@example.com', lead_type: 'b2b',
  company: 'Rao Constructions', created_at: '2026-12-01T10:00:00Z',
};

/** The values shipped before the lists were widened; dropping one orphans existing rows. */
const LEGACY_UNQUALIFIED = ['Not ready to buy', 'No budget', 'Wrong contact', 'Needs revisit later', 'Out of region', 'Other'];
const LEGACY_LOST = ['Lost to competitor', 'No response', 'Junk / spam', 'Wrong fit', 'Duplicate', 'Other'];

async function openDisqualify(page: Page, which: 'unqualified' | 'lost', opts: { settings?: unknown } = {}) {
  const saved: Array<Record<string, unknown>> = [];
  await seedSession(page, SEED_USER);
  await mockApi(page, {
    settings: opts.settings,
    onRequest: async (route, url, method) => {
      const p = new URL(url).pathname;
      if (method === 'GET' && /\/crm\/leads\/[^/]+$/.test(p)) {
        await route.fulfill({ json: { success: true, data: LEAD } });
        return true;
      }
      if (method === 'PATCH' && /\/crm\/leads\/[^/]+$/.test(p)) {
        saved.push(route.request().postDataJSON() as Record<string, unknown>);
        await route.fulfill({ json: { success: true, data: { ...LEAD, status: 'unqualified' } } });
        return true;
      }
      return false;
    },
  });
  await page.goto('/dashboard/crm/leads/ld-1');
  await expect(page.getByText('Rao Constructions').first()).toBeVisible({ timeout: 45_000 });

  await page.getByRole('button', { name: /more actions/i }).click();
  await page.getByRole('menuitem', { name: which === 'lost' ? /mark lost/i : /mark unqualified/i }).click();
  await expect(page.getByText(which === 'lost' ? 'Mark Lead as Lost' : 'Disqualify Lead')).toBeVisible();
  return saved;
}

/** The reason <select>'s options, minus the placeholder. */
const options = (page: Page) => page.locator('select').last()
  .locator('option')
  .allTextContents()
  .then((all) => all.filter((o) => !o.startsWith('—')));

test.describe('Lead disqualification reasons', () => {
  test('Unqualified offers the full agreed list, in order', async ({ page }) => {
    await openDisqualify(page, 'unqualified');
    expect(await options(page)).toEqual([...UNQUALIFIED_REASONS]);
  });

  test('Lost offers the full agreed list, in order', async ({ page }) => {
    await openDisqualify(page, 'lost');
    expect(await options(page)).toEqual([...LOST_LEAD_REASONS]);
  });

  test('every reason shipped before is still offered', async ({ page }) => {
    // Widening the lists must never drop a value rows already carry.
    for (const r of LEGACY_UNQUALIFIED) expect(UNQUALIFIED_REASONS).toContain(r);
    for (const r of LEGACY_LOST) expect(LOST_LEAD_REASONS).toContain(r);
    await openDisqualify(page, 'unqualified');
    const shown = await options(page);
    for (const r of LEGACY_UNQUALIFIED) expect(shown).toContain(r);
  });

  test('no duplicates, no stray whitespace, Other last', async () => {
    for (const list of [UNQUALIFIED_REASONS, LOST_LEAD_REASONS]) {
      // A duplicate renders twice in the dropdown and splits one report bucket in two; a trailing
      // space makes an invisible near-duplicate, because the string IS the bucket.
      expect(new Set(list).size).toBe(list.length);
      for (const r of list) expect(r).toBe(r.trim());
      expect(list[list.length - 1]).toBe('Other');
    }
    // The two lists are different jobs: "not a fit right now" vs "closed out".
    expect([...UNQUALIFIED_REASONS]).not.toEqual([...LOST_LEAD_REASONS]);
  });

  test('a picked reason is what gets saved', async ({ page }) => {
    const saved = await openDisqualify(page, 'lost');
    await page.locator('select').last().selectOption('Credit / payment terms not agreed');
    await page.getByRole('button', { name: /mark lost/i }).click();
    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0]).toMatchObject({ status: 'lost', lost_reason: 'Credit / payment terms not agreed' });
  });

  test('a client with its own Lost reasons still overrides the built-in list', async ({ page }) => {
    // config.lost_reasons is an existing per-client override; widening the defaults must not
    // start ignoring it.
    await openDisqualify(page, 'lost', {
      settings: { success: true, data: { business_type: 'both', config: { lost_reasons: [
        { value: 'bulk_rate', label: 'Bulk rate not matched' },
        { value: 'site_closed', label: 'Site closed' },
      ] } } },
    });
    expect(await options(page)).toEqual(['Bulk rate not matched', 'Site closed']);
  });
});
