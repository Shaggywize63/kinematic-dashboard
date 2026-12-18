import { test, expect, type Page } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';
import { WHATS_NEW, formatEntryDate, whatsNewFeed } from '../src/lib/whatsNew';

/**
 * "What's new" — the header menu, and the registry behind it (src/lib/whatsNew.ts).
 *
 * The panel exists because the per-section "New" badge expires after 15 days. That is right for a nudge
 * and wrong as the whole answer: once the last badge aged out, the product had nothing to say about what
 * had shipped — which is what happened through December, while HRMS, the Calls page and the WhatsApp
 * quick update all went live with no announcement at all.
 *
 * So the rules worth pinning are: the list is ordered newest-first and never expires, every entry points
 * at a real section, opening a row takes you there, and the unread dot clears once the panel is opened.
 */

// ───────────────────────────── the registry (pure) ─────────────────────────────

test.describe('the feed', () => {
  test('is newest first', () => {
    const dates = whatsNewFeed().map((e) => e.since);
    expect([...dates].sort().reverse()).toEqual(dates);
  });

  test('every entry has a real date, a label and a note — nothing half-filled', () => {
    for (const e of whatsNewFeed()) {
      expect(e.since).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isFinite(new Date(`${e.since}T00:00:00Z`).getTime())).toBe(true);
      expect(e.label.length).toBeGreaterThan(2);
      expect(e.note.length).toBeGreaterThan(10);
      expect(e.href.startsWith('/dashboard')).toBe(true);
    }
  });

  test('one row per route, so a section cannot appear twice', () => {
    const hrefs = whatsNewFeed().map((e) => e.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(hrefs.length).toBe(Object.keys(WHATS_NEW).length);
  });

  test('December\'s releases are in it — the ones that shipped unannounced', () => {
    const byHref = Object.fromEntries(whatsNewFeed().map((e) => [e.href, e]));
    for (const href of ['/dashboard/hrms', '/dashboard/crm/calls', '/dashboard/crm/settings/integrations']) {
      expect(byHref[href], `${href} should be announced`).toBeTruthy();
      expect(byHref[href]!.since >= '2026-12-01').toBe(true);
    }
  });

  test('a date reads as a person would write it', () => {
    expect(formatEntryDate('2026-12-14')).toBe('14 Dec 2026');
    // A date the registry could never hold still does not throw.
    expect(formatEntryDate('not-a-date')).toBe('not-a-date');
  });
});

// ───────────────────────────── the panel in the app ─────────────────────────────

async function open(page: Page) {
  await seedSession(page, SEED_USER);
  await mockApi(page, { me: { success: true, data: SEED_USER } });
  await page.goto('/dashboard');
  await expect(page.getByTestId('whats-new-trigger')).toBeVisible({ timeout: 30_000 });
}

test.describe('the menu', () => {
  test('keeps clear of the CRM dashboard\'s own Lead Management changelog', async ({ page }) => {
    // Two different surfaces, both called "What's new": this one in the header, and
    // components/crm/analytics/WhatsNewPanel.tsx at the top of the CRM dashboard. They must not share
    // a test id, or either spec starts matching two elements.
    await open(page);
    await expect(page.getByTestId('whats-new-trigger')).toHaveCount(1);
    await page.getByTestId('whats-new-trigger').click();
    await expect(page.getByTestId('whats-new-menu')).toHaveCount(1);
    await expect(page.getByTestId('whats-new-panel')).toHaveCount(0);
  });

  test('opens from the header and lists what changed, newest first', async ({ page }) => {
    await open(page);
    await page.getByTestId('whats-new-trigger').click();

    const panel = page.getByTestId('whats-new-menu');
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId('whats-new-entry').first()).toContainText(whatsNewFeed()[0]!.label);
    await expect(panel.getByTestId('whats-new-entry')).toHaveCount(whatsNewFeed().length);
  });

  test('the dot shows what landed since the last look, and clears on opening', async ({ page }) => {
    await open(page);
    // Nothing stored: the dot stands for the last 30 days, which December's entries fall inside.
    await expect(page.getByTestId('whats-new-unread')).toBeVisible();

    await page.getByTestId('whats-new-trigger').click();
    await expect(page.getByTestId('whats-new-unread')).toHaveCount(0);

    // ...and it stays cleared on the next load, because opening it is remembered.
    await page.reload();
    await expect(page.getByTestId('whats-new-trigger')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('whats-new-unread')).toHaveCount(0);
  });

  test('a row takes you to the section it is about', async ({ page }) => {
    await open(page);
    await page.getByTestId('whats-new-trigger').click();
    await page.getByTestId('whats-new-entry').filter({ hasText: 'HRMS' }).first().click();
    await page.waitForURL(/\/dashboard\/hrms/, { timeout: 30_000 });
    await expect(page.getByTestId('whats-new-menu')).toHaveCount(0);
  });

  test('Escape closes it', async ({ page }) => {
    await open(page);
    await page.getByTestId('whats-new-trigger').click();
    await expect(page.getByTestId('whats-new-menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('whats-new-menu')).toHaveCount(0);
  });
});
