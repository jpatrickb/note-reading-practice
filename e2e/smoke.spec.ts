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
