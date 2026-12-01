import { type BrowserContext, type Page, expect, test } from '@playwright/test';

// Sync (#124) with the new home menu on (#136): its card, QR and status are on Save / load, a #sync= link works,
// and nothing syncs under a game. /api/* is mocked (never the real service).

test.use({ serviceWorkers: 'block' });

interface Api {
  records: Map<string, { progress: string; version: number }>;
  requests: { method: string; at: number }[];
}

async function mockApi(api: Api, context: BrowserContext) {
  await context.route('**/api/health', (r) => r.fulfill({ status: 200, headers: { date: new Date().toUTCString() }, contentType: 'application/json', body: '{"ok":true,"pepper":true}' }));
  await context.route('**/api/sync', async (route) => {
    const req = route.request();
    const code = req.headers()['x-sync-code'] ?? null;
    api.requests.push({ method: req.method(), at: Date.now() });
    const json = (status: number, body: unknown) => route.fulfill({ status, headers: { date: new Date().toUTCString() }, contentType: 'application/json', body: JSON.stringify(body) });
    if (!code) return json(400, { error: 'bad_request' });
    const rec = api.records.get(code);
    if (req.method() === 'GET') return rec ? json(200, { ...rec, updatedAt: Date.now() }) : json(404, { error: 'not_found' });
    const body = JSON.parse(req.postData() ?? '{}') as { progress: string; baseVersion: number };
    if (body.baseVersion === 0) {
      if (rec) return json(409, { error: 'conflict' });
      api.records.set(code, { progress: body.progress, version: 100 });
      return json(201, { version: 100, updatedAt: Date.now() });
    }
    if (!rec || rec.version !== body.baseVersion) return json(409, { error: 'conflict', current: rec ? { ...rec, updatedAt: Date.now() } : undefined });
    api.records.set(code, { progress: body.progress, version: rec.version + 1 });
    return json(200, { version: rec.version + 1, updatedAt: Date.now() });
  });
}

async function device(browser: import('@playwright/test').Browser, api: Api): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await mockApi(api, context);
  await context.addInitScript(() => {
    if (localStorage.getItem('nrp:test:seeded')) return;
    localStorage.setItem('nrp:test:seeded', '1');
    const rec = { unlocked: true, m: 2, s: 80, n: 8, c: 8, last: Date.now() - 3_600_000, rt: 1500, best: 1, silverDay: 1 };
    const items = Object.fromEntries(['G4', 'C4', 'A4', 'F4', 'E4', 'B4', 'D4'].map((id) => [`name:treble:${id}`, rec]));
    localStorage.setItem('nrp:v1:state', JSON.stringify({ version: 1, items, rtBaseline: 1500, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
    localStorage.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble'], lanes: { name: ['treble'] }, muted: true, songsSeen: ['x'] }));
    localStorage.setItem('nrp:v1:menu', 'new');
  });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByTestId('menu-new')).toBeVisible();
  return { page, context };
}

const openSave = async (page: Page) => {
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('button', { name: /Save \/ load/ }).click();
};

test('the sync card, code, QR and status are on Save / load, reached from the new menu', async ({ browser }) => {
  const api: Api = { records: new Map(), requests: [] };
  const { page, context } = await device(browser, api);
  await openSave(page);
  await expect(page.getByTestId('sync-card')).toBeVisible();
  await page.getByTestId('sync-on').click();
  await expect(page.getByTestId('sync-code')).toBeVisible();
  await expect(page.getByTestId('sync-qr')).toBeVisible();
  await expect(page.getByTestId('sync-status')).toContainText('Synced');
  await page.getByRole('button', { name: /Back/ }).first().click();
  await expect(page.getByTestId('menu-new')).toBeVisible(); // back on the new menu
  await context.close();
});

test('a #sync= link works with the new menu on, and lands on it', async ({ browser }) => {
  const api: Api = { records: new Map(), requests: [] };
  const a = await device(browser, api);
  await openSave(a.page);
  await a.page.getByTestId('sync-on').click();
  const code = (await a.page.getByTestId('sync-code').textContent())!;

  const b = await device(browser, api);
  const link = await b.context.newPage();
  await link.goto(`/#sync=${code}`);
  await expect(link.getByTestId('join-warning')).toBeVisible();
  await link.getByTestId('join-confirm').click();
  await expect(link.getByTestId('menu-new')).toBeVisible();
  expect(await link.evaluate(() => JSON.parse(localStorage.getItem('nrp:v1:sync')!).code)).toBe(code);
  await a.context.close();
  await b.context.close();
});

test('sync never runs under a game started from the new menu', async ({ browser }) => {
  const api: Api = { records: new Map(), requests: [] };
  const { page, context } = await device(browser, api);
  await openSave(page);
  await page.getByTestId('sync-on').click();
  await expect(page.getByTestId('sync-status')).toContainText('Synced');
  await page.getByRole('button', { name: /Back/ }).first().click();
  await page.waitForTimeout(400);
  await page.locator('.nm-game[data-game="name"]').click();
  await expect(page.locator('#app')).toHaveAttribute('data-screen', 'play');
  const before = api.requests.length;
  await page.evaluate(() => window.dispatchEvent(new Event('online'))); // a reason to sync, in the middle of a game
  await page.waitForTimeout(2500);
  expect(api.requests.length).toBe(before);
  await context.close();
});
