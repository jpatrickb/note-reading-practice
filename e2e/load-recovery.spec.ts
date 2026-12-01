// If the page's main script comes back as HTML (a deploy in flight, #174), the page recovers or says so.
import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const HTML = '<!doctype html><title>Note Reader</title>';
const MAIN = '**/app-assets/index-*.js';

test('a bad main script once: the page retries by itself and loads', async ({ page }) => {
  let served = 0;
  await page.route(MAIN, (route) => {
    if (served++ === 0) return route.fulfill({ status: 200, contentType: 'text/html', body: HTML });
    return route.continue();
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Note Reader/ })).toBeVisible({ timeout: 20_000 });
  // The retry marker is tidied away once the page has loaded.
  await expect.poll(() => new URL(page.url()).searchParams.has('_r')).toBe(false);
});

test('a bad main script every time: one retry, then a kid-friendly message and a working button', async ({ page }) => {
  let bad = true;
  let requests = 0;
  await page.route(MAIN, (route) => {
    requests++;
    return bad ? route.fulfill({ status: 200, contentType: 'text/html', body: HTML }) : route.continue();
  });
  await page.goto('/');
  const message = page.getByRole('alert');
  await expect(message).toContainText(/didn't load/, { timeout: 20_000 });
  expect(new URL(page.url()).searchParams.has('_r')).toBe(true);
  const settled = requests;
  await page.waitForTimeout(4500); // longer than the retry delay: it must not loop
  expect(requests).toBe(settled);
  bad = false;
  await message.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: /Note Reader/ })).toBeVisible({ timeout: 20_000 });
});

test('a missing stylesheet also triggers the recovery message', async ({ page }) => {
  await page.route('**/app-assets/index-*.css', (route) => route.fulfill({ status: 404, body: 'x' }));
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText(/didn't load/, { timeout: 20_000 });
});
