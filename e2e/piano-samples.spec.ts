// Real piano samples: they load after the first tap, the app never breaks without them, and they work offline.
import { type Page, expect, test } from '@playwright/test';
import { expectMenu, openGame } from './support/menu';

const errors = (page: Page) => {
  const list: string[] = [];
  page.on('pageerror', (e) => list.push(e.message));
  return list;
};

test('samples are fetched after the first tap and the app keeps working', async ({ page }) => {
  const errs = errors(page);
  const sampleResponses: number[] = [];
  page.on('response', (r) => {
    if (/\/audio\/piano\/.*\.(mp3|json)$/.test(r.url())) sampleResponses.push(r.status());
  });
  await page.goto('/');
  await expectMenu(page);
  expect(sampleResponses).toHaveLength(0); // lazy: nothing before a gesture
  await openGame(page, 'name');
  await expect.poll(() => sampleResponses.length, { timeout: 15_000 }).toBeGreaterThan(20);
  expect(sampleResponses.every((s) => s === 200)).toBe(true);
  expect(errs).toEqual([]);
});

test('the samples are served as mp3 within the size budget', async ({ request }) => {
  const manifest = await (await request.get('/audio/piano/manifest.json')).json();
  let total = 0;
  for (const s of manifest.samples) {
    const res = await request.get(`/audio/piano/${s.file}`);
    expect(res.status(), s.file).toBe(200);
    total += (await res.body()).length;
  }
  expect(total).toBeLessThan(2_000_000);
});

test('offline after the first visit: samples come from the cache and nothing breaks', async ({ page, context }) => {
  const errs = errors(page);
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 15_000 }).toBe(true);
  // First use: the tap loads the samples, and the worker caches each one as it passes through.
  await openGame(page, 'name');
  await expect
    .poll(() => page.evaluate(async () => (await (await caches.open('nrp-audio')).keys()).length), { timeout: 20_000 })
    .toBeGreaterThan(30);
  await page.goto('/');
  await context.setOffline(true);
  await page.reload();
  await openGame(page, 'name');
  const status = await page.evaluate(async () => (await fetch('audio/piano/C4.mp3')).status);
  expect(status).toBe(200);
  expect(errs).toEqual([]);
});
