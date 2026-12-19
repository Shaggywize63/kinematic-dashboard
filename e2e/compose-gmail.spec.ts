import { test, expect, type Page } from '@playwright/test';
import { seedSession, mockApi } from './utils';

/** Compose Email → send from the user's own connected Gmail account. */
async function open(page: Page, canSend: boolean, query = '', posts: { path: string; body: unknown }[] = [], reply: Record<string, unknown> = { status: 'sent' }) {
  await seedSession(page);
  await mockApi(page, {
    onRequest: async (route, url, method) => {
      const path = url.split('?')[0];
      if (path.endsWith('/integrations/gmail/status')) {
        await route.fulfill({ json: { connected: true, configured: true, email: 'rep@example.com', can_send: canSend } });
        return true;
      }
      if (method === 'POST' && path.includes('/crm/emails')) {
        posts.push({ path, body: route.request().postDataJSON() });
        await route.fulfill({ status: 201, json: { success: true, data: { id: 'log-1', ...reply } } });
        return true;
      }
      if (path.endsWith('/crm/verified-senders')) { await route.fulfill({ json: { success: true, data: [] } }); return true; }
      return false;
    },
  });
  await page.goto(`/dashboard/crm/emails/compose${query}`);
  await expect(page.getByRole('heading', { name: 'Compose Email' })).toBeVisible();
}
const connect = (page: Page) => page.getByRole('button', { name: /Connect Gmail to send/ });
async function fill(page: Page) {
  await page.getByLabel('To *').fill('lead@example.com');
  await page.getByLabel('Subject *').fill('Quote');
  await page.getByLabel('Body (HTML)').fill('<p>Hello</p>');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

test('sends from the connected Gmail account', async ({ page }) => {
  const posts: { path: string; body: unknown }[] = [];
  await open(page, true, '', posts);
  await expect(page.getByLabel('From (verified sender)')).toHaveValue('gmail');
  await fill(page);
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0].path).toMatch(/\/crm\/emails\/send$/);
  expect(posts[0].body).toMatchObject({ to: 'lead@example.com', subject: 'Quote', body_html: '<p>Hello</p>', via_gmail: true });
  await expect(page).toHaveURL(/\/dashboard\/crm\/emails$/);
});

test('shows why a Gmail send failed and stays on the page', async ({ page }) => {
  await open(page, true, '', [], { status: 'failed', error: 'Gmail send failed: 403' });
  await fill(page);
  await expect(page.getByText('Gmail send failed: 403')).toBeVisible();
  await expect(page).toHaveURL(/compose/);
});

test('offers the Gmail connect only with ?gmail=1', async ({ page }) => {
  await open(page, false);
  await expect(page.getByText('No verified sender')).toBeAttached();
  await expect(connect(page)).toHaveCount(0);
  await open(page, false, '?gmail=1');
  await expect(connect(page)).toBeVisible();
});
