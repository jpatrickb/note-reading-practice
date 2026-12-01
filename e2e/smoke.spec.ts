// Smoke tests run against the live site after each deploy (`--grep @smoke`). Keep them fast and
// read-only apart from the visitor's own browser storage.
import { expect, test } from '@playwright/test';
import { skipPlacement } from './skipPlacement';
import { openGame, openTool } from './support/menu';

test('@smoke home loads and a question can be answered', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Note Reader/ })).toBeVisible();
  await openGame(page, 'name');
  await skipPlacement(page);
  const staff = page.locator('svg.staff');
  await expect(staff).toBeVisible();
  const letter = (await staff.getAttribute('data-note'))![0]!;
  await page.locator(`[data-answer="${letter}"]`).click();
  await expect(page.locator('.praise')).toBeVisible();
});

test('@smoke save screen renders a QR progress code', async ({ page }) => {
  await page.goto('/');
  await openTool(page, /Save/);
  await expect(page.locator('.qr svg')).toBeVisible();
});

test('@smoke our security headers are served', async ({ request }) => {
  test.skip(!process.env.E2E_BASE_URL, 'headers come from Cloudflare Pages, not the local preview');
  const headers = (await request.get('/')).headers();
  // Pages sends nosniff and referrer-policy by default, so check headers only public/_headers sets.
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['permissions-policy']).toContain('camera=()');
  if (new URL(process.env.E2E_BASE_URL!).hostname.includes('staging')) {
    expect(headers['x-robots-tag']).toBe('noindex');
  }
});

test('@smoke a missing built file is a 404, never the page, and never kept (#174)', async ({ request }) => {
  test.skip(!process.env.E2E_BASE_URL, 'the SPA fallback is a Cloudflare Pages behavior, not the local preview');
  // A name no page asks for, so this cannot affect a real file.
  const res = await request.get(`/app-assets/missing-${Date.now()}.js`);
  expect(res.status()).toBe(404);
  expect(res.headers()['content-type']).not.toMatch(/javascript/);
  expect(res.headers()['cache-control'] ?? '').not.toMatch(/immutable|max-age=[1-9]\d{3,}/);
  // The built files are revalidated, not kept for a year.
  const page = await request.get('/');
  const main = /src="([^"]*\/app-assets\/index-[^"]+\.js)"/.exec(await page.text())![1]!;
  const asset = await request.get(main);
  expect(asset.status()).toBe(200);
  expect(asset.headers()['content-type']).toMatch(/javascript/);
  expect(asset.headers()['cache-control'] ?? '').not.toMatch(/immutable/);
});
