import { test, expect, type Page } from '@playwright/test';
import { mockApi, seedSession, SEED_USER } from './utils';

/**
 * Scheme detail → Offer photo (client feedback: "Offer Column: add an option to upload a
 * photo file", and "the schemes should be visible to users with the images").
 *
 * The arithmetic of a scheme is tested in the backend. What matters here is the upload
 * chain, which has three links and fails silently if any one is wrong: ask the backend to
 * sign, PUT the bytes to the URL it gave, then persist the PUBLIC url it gave — not the
 * signed one, which expires in five minutes and would leave every rep looking at a dead
 * image a week later.
 */

const ID = 'aaaaaaaa-0000-4000-a000-000000000001';
// Same-origin on purpose. The app's CSP limits `connect-src` to 'self' plus the real
// data-API hosts, so a made-up storage host is blocked by the browser before Playwright
// ever sees the request — which is the CSP doing its job, not a bug in the upload.
const SIGNED = '/__test-storage/upload/signed-token';
const PUBLIC = 'https://dataapi.kinematicapp.com/storage/v1/object/public/distribution/org/o1/distribution/scheme/x.jpg';
// What GET /api/v1/media/sign hands back for that stored url. Same-origin again, so the
// browser will actually load it under the app's CSP.
const RENDER = '/__test-storage/signed/x.jpg';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

interface Calls { signed: number; put: number; saved: Array<string | null>; rendered: string[] }

const scheme = (over: Record<string, unknown> = {}) => ({
  id: ID, code: 'SS345-WM', name: 'SS-345 Watermelon', type: 'QPS', version: 1, priority: 100,
  stackable: false, is_active: true, valid_from: '2026-11-23', valid_to: null,
  targeting: {}, rules: {}, created_at: '2026-11-23T00:00:00Z', image_url: null, ...over,
});

async function setup(page: Page, initial: Record<string, unknown> = {}) {
  const calls: Calls = { signed: 0, put: 0, saved: [], rendered: [] };
  let current = scheme(initial);
  await seedSession(page, SEED_USER);
  await mockApi(page, {
    me: { success: true, data: SEED_USER },
    onRequest: async (route, url, method) => {
      const u = new URL(url);
      if (u.pathname === `/api/v1/distribution/schemes/${ID}` && method === 'GET') {
        await route.fulfill({ json: { success: true, data: current } });
        return true;
      }
      if (u.pathname === '/api/v1/distribution/uploads/sign') {
        calls.signed++;
        await route.fulfill({ json: { success: true, data: {
          upload_url: SIGNED, token: 't', bucket: 'distribution',
          path: 'org/o1/distribution/scheme/x.jpg', public_url: PUBLIC, expires_in: 300,
        } } });
        return true;
      }
      // The distribution bucket is PRIVATE — an offer card sits in the same bucket as
      // cheque and KYC photos — so a render site has to exchange the stored url for a
      // short-lived signed one. Without this the <img> points at
      // /object/public/distribution/..., which answers 400 NoSuchBucket.
      if (u.pathname === '/api/v1/media/sign') {
        calls.rendered.push(String(u.searchParams.get('url') || ''));
        await route.fulfill({ json: { success: true, data: { url: RENDER, expiresIn: 300 } } });
        return true;
      }
      if (u.pathname === `/api/v1/distribution/schemes/${ID}/image`) {
        const body = route.request().postDataJSON() as { image_url: string | null };
        calls.saved.push(body.image_url);
        current = scheme({ ...initial, image_url: body.image_url });
        await route.fulfill({ json: { success: true, data: current } });
        return true;
      }
      return false;
    },
  });
  // Added last on purpose: Playwright tries the most recently registered handler first,
  // so this has to come after mockApi's catch-all to see the upload PUT at all.
  await page.route('**/__test-storage/upload/**', async (route) => {
    calls.put++;
    await route.fulfill({ status: 200, body: '' });
  });
  // The signed render url has to answer with real image bytes, or the <img> fires onError
  // and SignedImage swaps in its "photo unavailable" placeholder instead.
  await page.route('**/__test-storage/signed/**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'image/png', body: PNG });
  });
  return calls;
}

test.describe('Scheme offer photo', () => {
  test('signs, uploads the bytes, and saves the public url', async ({ page }) => {
    const calls = await setup(page);
    await page.goto(`/dashboard/distribution/schemes/${ID}`);
    await expect(page.getByText('No photo yet')).toBeVisible();

    await page.getByLabel('Offer photo').setInputFiles({ name: 'offer.png', mimeType: 'image/png', buffer: PNG });

    await expect.poll(() => calls.saved.length).toBe(1);
    expect(calls.signed).toBe(1);
    expect(calls.put).toBe(1);
    // The PUBLIC url, not the signed one — the signed url expires.
    expect(calls.saved[0]).toBe(PUBLIC);
  });

  test('shows the artwork once it is attached, and can remove it', async ({ page }) => {
    const calls = await setup(page, { image_url: PUBLIC });
    await page.goto(`/dashboard/distribution/schemes/${ID}`);

    const img = page.getByAltText('Offer artwork for SS-345 Watermelon');
    await expect(img).toBeVisible();
    // Signed, not raw: the stored url is handed to /media/sign and the <img> renders
    // whatever comes back. Asserting PUBLIC here would pass even if signing were broken,
    // because SignedImage falls back to the stored url — and that url shows nothing.
    await expect(img).toHaveAttribute('src', RENDER);
    expect(calls.rendered).toEqual([PUBLIC]);
    await expect(page.getByText('No photo yet')).toHaveCount(0);

    await page.getByRole('button', { name: 'Remove', exact: true }).first().click();
    await expect.poll(() => calls.saved.length).toBe(1);
    expect(calls.saved[0]).toBeNull();
    await expect(page.getByText('No photo yet')).toBeVisible();
  });

  test('refuses a file that is not an image, without calling the backend', async ({ page }) => {
    const calls = await setup(page);
    await page.goto(`/dashboard/distribution/schemes/${ID}`);
    await expect(page.getByText('No photo yet')).toBeVisible();

    await page.getByLabel('Offer photo').setInputFiles({
      name: 'rates.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4'),
    });

    await expect(page.getByText('Pick an image file.')).toBeVisible();
    expect(calls.signed).toBe(0);
    expect(calls.saved).toHaveLength(0);
  });
});
