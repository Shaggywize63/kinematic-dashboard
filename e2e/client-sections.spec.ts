import { test, expect, type Page } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';

/**
 * Client Management → Pages & Sections.
 *
 * Which cards a client's pages show, and what they are called. The thing worth pinning down is not that a
 * checkbox ticks: it is that the save carries the CLIENT's id to the operator endpoint, sends only what
 * changed, and sends an explicit null for a property the operator cleared. Under a per-key merge on the
 * server, a patch that merely omits a cleared label leaves the old one in place — the operator blanks the
 * box, sees "Saved", and every device keeps the previous name.
 */

const CLIENT = { id: 'cl-1', name: 'Acme Field Co', is_active: true, modules: ['crm_leads'], created_at: '2026-01-01T00:00:00Z', email: 'o@acme.co' };

type Saved = { url: string; body: unknown };

async function openSections(page: Page, opts: { stored?: Record<string, unknown>; getFails?: string } = {}) {
  const saves: Saved[] = [];
  await seedSession(page, SEED_USER);
  await mockApi(page, {
    onRequest: async (route, url, method) => {
      const path = new URL(url).pathname;
      if (method === 'GET' && path === '/api/v1/clients') { await route.fulfill({ json: { success: true, data: [CLIENT] } }); return true; }
      if (method === 'GET' && path === '/api/v1/onboarding/clients') { await route.fulfill({ json: { success: true, data: { clients: [] } } }); return true; }
      if (path.startsWith('/api/v1/crm/section-overrides/')) {
        if (method === 'GET') {
          if (opts.getFails) { await route.fulfill({ status: 409, json: { success: false, error: opts.getFails } }); return true; }
          await route.fulfill({ json: { success: true, data: { org_id: 'org-client', section_overrides: opts.stored ?? {}, sections: [] } } });
          return true;
        }
        if (method === 'PUT') {
          saves.push({ url: path, body: route.request().postDataJSON() });
          const sent = (route.request().postDataJSON() as { section_overrides: Record<string, Record<string, unknown> | null> }).section_overrides;
          // Echo back a plausible merge so the panel's post-save state is realistic.
          const merged: Record<string, Record<string, unknown>> = { ...(opts.stored ?? {}) } as Record<string, Record<string, unknown>>;
          for (const [k, v] of Object.entries(sent)) {
            if (v === null) { delete merged[k]; continue; }
            const next: Record<string, unknown> = { ...(merged[k] ?? {}) };
            for (const [prop, val] of Object.entries(v)) {
              if (val === null) delete next[prop]; else next[prop] = val;
            }
            if (Object.keys(next).length === 0) delete merged[k]; else merged[k] = next;
          }
          await route.fulfill({ json: { success: true, data: { org_id: 'org-client', section_overrides: merged } } });
          return true;
        }
      }
      return false;
    },
  });
  await page.goto('/dashboard/clients');
  await expect(page.getByText(CLIENT.name, { exact: true })).toBeVisible({ timeout: 45_000 });
  // Edit is the only way into the dialog from the row; the jump nav inside it reaches Pages & Sections.
  // There used to be a third row button that went straight here, which just duplicated Edit.
  await page.getByTestId(`client-edit-btn-${CLIENT.id}`).click();
  await expect(page.getByText('Edit Client')).toBeVisible();
  await page.getByTestId('client-jump-client-section-pages').click();
  await expect(page.getByTestId('client-sections-panel')).toBeVisible();
  return saves;
}

test.describe('Client Management: pages & sections', () => {
  test('Edit plus the jump nav reaches the editor, and there is no duplicate row button', async ({ page }) => {
    await openSections(page);
    await expect(page.getByTestId('client-sections-panel')).toBeVisible();
    // Everything on by default for a client nobody has configured.
    await expect(page.getByTestId('sections-count')).toHaveText('23/23');
    // One way in from the row, not two: the old Sections button is gone.
    await expect(page.getByTestId(`client-sections-btn-${CLIENT.id}`)).toHaveCount(0);
  });

  test('turning Next best action off sends that client\'s id and only that change', async ({ page }) => {
    const saves = await openSections(page);
    await page.getByTestId('section-toggle-lead_detail.next_best_action').click();
    await expect(page.getByTestId('sections-count')).toHaveText('22/23');

    await page.getByTestId('sections-save').click();
    await expect(page.getByTestId('sections-notice')).toBeVisible();

    expect(saves).toHaveLength(1);
    // The client id travels in the PATH. Sent as X-Client-Id it would write the operator's own settings row
    // and never reach a device.
    expect(saves[0].url).toBe(`/api/v1/crm/section-overrides/${CLIENT.id}`);
    expect(saves[0].body).toEqual({
      section_overrides: { 'lead_detail.next_best_action': { hidden: true, label: null } },
    });
  });

  test('renaming Product of interest saves the new label', async ({ page }) => {
    const saves = await openSections(page);
    await page.getByTestId('section-rename-lead_detail.products').click();
    await page.getByTestId('section-label-input-lead_detail.products').fill('What they buy');
    await page.keyboard.press('Enter');
    await expect(page.getByText('What they buy')).toBeVisible();

    await page.getByTestId('sections-save').click();
    await expect(page.getByTestId('sections-notice')).toBeVisible();
    expect(saves[0].body).toEqual({
      section_overrides: { 'lead_detail.products': { hidden: null, label: 'What they buy' } },
    });
  });

  test('CLEARING a label sends an explicit null, not an omitted field', async ({ page }) => {
    // The bug this guards. The server merges per key, so omitting the label would keep the stored one: the
    // operator empties the box, is told it saved, and every device still shows the old name.
    const saves = await openSections(page, { stored: { 'lead_detail.products': { label: 'Interests' } } });
    await expect(page.getByText('Interests')).toBeVisible();

    await page.getByTestId('section-rename-lead_detail.products').click();
    await page.getByTestId('section-label-input-lead_detail.products').fill('');
    await page.keyboard.press('Enter');

    await page.getByTestId('sections-save').click();
    await expect(page.getByTestId('sections-notice')).toBeVisible();
    expect(saves[0].body).toEqual({
      section_overrides: { 'lead_detail.products': null },
    });
  });

  test('the lead header cannot be switched off, only renamed', async ({ page }) => {
    await openSections(page);
    const locked = page.getByTestId('section-toggle-lead_detail.header');
    await expect(locked).toBeDisabled();
    await expect(page.getByTestId('section-rename-lead_detail.header')).toBeVisible();
  });

  test('groups start open, so an unconfigured client still shows its controls', async ({ page }) => {
    // Folding by default would leave an operator looking at six headings and nothing to click, on every
    // client nobody has configured yet.
    await openSections(page);
    await expect(page.getByTestId('section-group-Intelligence')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('section-toggle-lead_detail.next_best_action')).toBeVisible();
    // Folding still works when they want it.
    await page.getByTestId('section-group-Intelligence').click();
    await expect(page.getByTestId('section-group-Intelligence')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('section-toggle-lead_detail.next_best_action')).toBeHidden();
  });

  test('a stored hide comes back ticked off', async ({ page }) => {
    await openSections(page, { stored: { 'lead_detail.score': { hidden: true } } });
    await expect(page.getByTestId('sections-count')).toHaveText('22/23');
    await expect(page.getByTestId('section-toggle-lead_detail.score')).toHaveAttribute('aria-pressed', 'false');
  });

  test('Save stays disabled until something changes, and Discard puts it back', async ({ page }) => {
    const saves = await openSections(page);
    await expect(page.getByTestId('sections-save')).toBeDisabled();

    await page.getByTestId('section-toggle-lead_detail.score').click();
    await expect(page.getByTestId('sections-save')).toBeEnabled();

    await page.getByTestId('sections-discard').click();
    await expect(page.getByTestId('sections-count')).toHaveText('23/23');
    await expect(page.getByTestId('sections-save')).toBeDisabled();
    expect(saves).toHaveLength(0);
  });

  test('search narrows to one card and opens its group', async ({ page }) => {
    await openSections(page);
    await page.getByTestId('sections-search').fill('next best');
    await expect(page.getByTestId('section-toggle-lead_detail.next_best_action')).toBeVisible();
    await expect(page.getByTestId('section-toggle-lead_detail.score')).toHaveCount(0);
  });

  test('the jump nav reaches Pages & Sections without scrolling past everything', async ({ page }) => {
    // The dialog is a dozen stacked sections tall and scrolls inside itself. Every chip must point at an id
    // that is actually rendered — one that is not scrolls nowhere and looks broken.
    await openSections(page);
    const nav = page.getByTestId('client-modal-jump');
    await expect(nav).toBeVisible();
    for (const id of [
      'client-section-account', 'client-section-onboarding', 'client-section-admins',
      'client-section-documents', 'client-section-ivr', 'client-section-notifications',
      'client-section-whatsapp', 'client-section-modules', 'client-section-pages',
      'client-section-app-layout', 'client-section-customization',
    ]) {
      await expect(page.getByTestId(`client-jump-${id}`)).toBeVisible();
      await expect(page.locator(`#${id}`)).toHaveCount(1);
    }
    // Jump somewhere far away, then back, so the assertion proves the jump MOVED the dialog rather
    // than the panel happening to be on screen already.
    await page.getByTestId('client-jump-client-section-account').click();
    await page.getByTestId('client-jump-client-section-pages').click();

    // The panel's top must land inside the dialog's own scroll box. `toBeInViewport` is the wrong
    // measure here: the dialog scrolls internally, and a smooth scroll makes it race.
    await expect.poll(async () => {
      const panel = await page.getByTestId('client-sections-panel').boundingBox();
      const dialog = await page.getByTestId('client-modal-jump').boundingBox();
      if (!panel || !dialog) return false;
      // Below the sticky nav, and starting within a screenful of it.
      return panel.y >= dialog.y && panel.y < dialog.y + 700;
    }, { timeout: 10_000 }).toBe(true);
  });

  test('a client with no organisation of its own says so instead of offering a Save that cannot work', async ({ page }) => {
    await openSections(page, { getFails: 'This client has no organisation yet: it has no users and no login organisation.' });
    await expect(page.getByTestId('sections-error')).toContainText('no organisation yet');
    await expect(page.getByTestId('sections-save')).toHaveCount(0);
  });
});
