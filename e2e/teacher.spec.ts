import { type BrowserContext, type Page, expect, test } from '@playwright/test';
import { fakeCode } from '../tests/teacherFixtures';
import { NOON_ISH, atLocal, codeForIn, freezeClock } from './support/fixedClock';

// The teacher page (#42) with /api/* mocked by Playwright (never the real service). The mock is a tiny
// read-only server: GET /api/sync, POST /api/sync/batch, GET /api/health. Every request is recorded, so
// the tests can prove that nothing is ever written and that names never leave the page.

test.use({ serviceWorkers: 'block', timezoneId: 'UTC' });
// Every date is computed from one fixed instant (NOON_ISH, in UTC): the page, the mocked server and the fixtures.
const NOW = NOON_ISH;

interface Rec {
  progress: string;
  version: number;
}
interface Api {
  records: Map<string, Rec>;
  requests: { method: string; url: string; code: string | null; body: string | null }[];
  limitNext: number;
  offline: boolean;
  /** The mocked server's clock (its Date header and updatedAt). */
  at: number;
}

async function mockApi(api: Api, context: BrowserContext): Promise<void> {
  const date = () => new Date(api.at).toUTCString();
  const json = (route: import('@playwright/test').Route, status: number, body: unknown, headers: Record<string, string> = {}) =>
    route.fulfill({ status, headers: { date: date(), ...headers }, contentType: 'application/json', body: JSON.stringify(body) });
  await context.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    api.requests.push({ method: req.method(), url: req.url(), code: req.headers()['x-sync-code'] ?? null, body: req.postData() });
    if (api.offline) return route.abort('internetdisconnected');
    if (api.limitNext > 0) {
      api.limitNext--;
      return json(route, 429, { error: 'rate_limited' }, { 'retry-after': '120' });
    }
    if (url.pathname === '/api/health') return json(route, 200, { ok: true });
    if (url.pathname === '/api/sync/batch' && req.method() === 'POST') {
      const { codes } = JSON.parse(req.postData() ?? '{}') as { codes: string[] };
      return json(route, 200, { records: codes.map((c) => (api.records.has(c) ? { ...api.records.get(c), updatedAt: api.at } : null)) });
    }
    if (url.pathname === '/api/sync' && req.method() === 'GET') {
      const code = req.headers()['x-sync-code'] ?? '';
      const rec = api.records.get(code);
      return rec ? json(route, 200, { ...rec, updatedAt: api.at }) : json(route, 404, { error: 'not_found' });
    }
    return json(route, 405, { error: 'method_not_allowed' });
  });
}

const newApi = (): Api => ({ records: new Map(), requests: [], limitNext: 0, offline: false, at: NOW });
const code = (n: number) => fakeCode(n);
const progress = (name: { silver?: number; gold?: number; faded?: number }, extra: Record<string, { silver?: number }> = {}) =>
  codeForIn('UTC', { modes: { name: { learning: 2, ...name }, ...extra }, lastAgoHours: 6, daysAgo: [0, 1, 3] }, NOW);

async function open(page: Page, api: Api, context: BrowserContext) {
  await mockApi(api, context);
  await freezeClock(context, api.at);
  await page.goto('/teacher.html');
}

const rows = (page: Page) => page.getByTestId('student-row');

async function addStudent(page: Page, name: string, syncCode: string) {
  await page.getByTestId('student-name').fill(name);
  await page.getByTestId('student-code').fill(syncCode);
  await page.getByTestId('add-student').click();
}

test('empty state explains the three steps, then two students show in the overview', async ({ page, context }) => {
  const api = newApi();
  api.records.set(code(1), { progress: progress({ silver: 3, gold: 1 }), version: 1 });
  api.records.set(code(2), { progress: progress({ silver: 5 }, { letters: { silver: 2 } }), version: 1 });
  await open(page, api, context);

  await expect(page.getByTestId('empty')).toContainText('On the child’s device');
  await expect(page.getByTestId('empty').locator('li')).toHaveCount(3);
  await expect(page.getByTestId('privacy')).toContainText('Names stay on this device');
  expect(api.requests).toHaveLength(0); // nothing to look up yet

  await addStudent(page, 'Ava', code(1));
  await expect(rows(page)).toHaveCount(1);
  await addStudent(page, 'Ben', code(2).toUpperCase().replace(/-/g, ' '));
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByTestId('empty')).toHaveCount(0);

  const ava = rows(page).filter({ hasText: 'Ava' });
  await expect(ava).toContainText('Today'); // the last answer was 6 hours before the fixed clock, the same day
  await expect(ava).toContainText(/[0-3] of 4 days/);
  await expect(ava.getByLabel('3 silver')).toBeVisible();
  await expect(ava.getByLabel('1 gold')).toBeVisible();
  await expect(ava).toContainText('Nothing new');

  // By mode on demand.
  const ben = rows(page).filter({ hasText: 'Ben' });
  await ben.getByTestId('by-mode').click();
  await expect(ben.getByTestId('modes')).toContainText('Name It');
  await expect(ben.getByTestId('modes')).toContainText('Letter');

  // It is saved on this device only, and survives a reload.
  await page.reload();
  await expect(rows(page)).toHaveCount(2);

  // Read-only, and names never leave the page.
  expect(api.requests.length).toBeGreaterThan(2);
  for (const r of api.requests) {
    expect(['GET', 'POST']).toContain(r.method);
    expect(r.url).not.toMatch(/Ava|Ben|plum|tiger/i);
    expect(`${r.body ?? ''}${r.code ?? ''}`).not.toMatch(/Ava|Ben/);
    if (r.method === 'POST') expect(new URL(r.url).pathname).toBe('/api/sync/batch');
  }
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  expect(stored).toContain('Ava');
});

test('"new since you last looked" stays through a refresh and clears on "Got it"', async ({ page, context }) => {
  const api = newApi();
  api.records.set(code(1), { progress: progress({ silver: 2 }), version: 1 });
  await open(page, api, context);
  await addStudent(page, 'Ava', code(1));
  await expect(rows(page)).toHaveCount(1);
  await expect(page.getByTestId('new')).toHaveCount(0);

  api.records.set(code(1), { progress: progress({ silver: 4, gold: 1 }), version: 2 });
  await page.getByTestId('refresh').click();
  await expect(page.getByTestId('new')).toContainText('Gold');
  await expect(page.getByTestId('new')).toContainText('Silver');

  // Refreshing and reloading is not "looking": it is still new.
  await page.getByTestId('refresh').click();
  await page.reload();
  await expect(page.getByTestId('new')).toBeVisible();

  await page.getByTestId('got-it').click();
  await expect(page.getByTestId('new')).toHaveCount(0);
  await expect(rows(page)).toContainText('Nothing new');
  await page.reload();
  await expect(rows(page)).toHaveCount(1);
  await expect(page.getByTestId('new')).toHaveCount(0);
});

test('a wrong code gets a friendly message and nothing is added', async ({ page, context }) => {
  const api = newApi();
  await open(page, api, context);
  await addStudent(page, 'Ava', 'hello');
  await expect(page.getByTestId('form-message')).toContainText('does not look like a sync code');
  await addStudent(page, '', code(1));
  await expect(page.getByTestId('form-message')).toContainText('name');
  expect(api.requests).toHaveLength(0);

  await addStudent(page, 'Ava', code(9)); // well-formed, but unknown to the server
  await expect(page.getByTestId('form-message')).toContainText('could not find that code');
  await expect(page.getByTestId('empty')).toBeVisible();
  expect(api.requests.map((r) => r.method)).toEqual(['GET']);
  expect(api.requests.every((r) => r.method !== 'PUT')).toBe(true);
});

test('offline: the list stays, with a calm message; rename and remove work', async ({ page, context }) => {
  const api = newApi();
  api.records.set(code(1), { progress: progress({ silver: 2 }), version: 1 });
  await open(page, api, context);
  await addStudent(page, 'Ava', code(1));
  await expect(rows(page)).toHaveCount(1);

  api.offline = true;
  await page.getByTestId('refresh').click();
  await expect(page.getByTestId('notice')).toContainText('offline');
  await expect(rows(page)).toContainText('Ava');
  await expect(rows(page)).toContainText('2'); // what loaded before is still there

  await rows(page).getByTestId('edit').click();
  await rows(page).getByTestId('rename').click();
  await page.getByTestId('rename-input').fill('Ava L');
  await page.getByTestId('rename-save').click();
  await expect(rows(page)).toContainText('Ava L');

  await rows(page).getByTestId('edit').click();
  await rows(page).getByTestId('remove').click();
  await rows(page).getByTestId('remove-confirm').click();
  await expect(page.getByTestId('empty')).toBeVisible();
});

test('a 429 waits for Retry-After: no request until then', async ({ page, context }) => {
  const api = newApi();
  api.records.set(code(1), { progress: progress({ silver: 2 }), version: 1 });
  await open(page, api, context);
  await addStudent(page, 'Ava', code(1));
  await expect(rows(page)).toHaveCount(1);

  api.limitNext = 1;
  await page.getByTestId('refresh').click();
  await expect(page.getByTestId('notice')).toContainText('asked us to wait');
  const sent = api.requests.length;
  await page.getByTestId('refresh').click();
  await expect(page.getByTestId('notice')).toContainText('asked us to wait');
  expect(api.requests).toHaveLength(sent);
  // The wait is remembered across a reload too.
  await page.reload();
  await expect(page.getByTestId('notice')).toContainText('asked us to wait');
  expect(api.requests).toHaveLength(sent);
  expect(api.requests.every((r) => r.method !== 'PUT')).toBe(true);
});

test('the teacher page is not part of the kids’ app', async ({ page, context, request }) => {
  const api = newApi();
  await open(page, api, context);
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/);
  await expect(page.locator('link[rel=manifest]')).toHaveCount(0);
  await page.goto('/');
  await expect(page.locator('a[href*="teacher"]')).toHaveCount(0);
  const sw = await (await request.get('/sw.js')).text();
  expect(sw).not.toMatch(/teacher/);
});

test('remove everyone and forget this device is a two-step', async ({ page, context }) => {
  const api = newApi();
  api.records.set(code(1), { progress: progress({ silver: 2 }), version: 1 });
  await open(page, api, context);
  await addStudent(page, 'Ava', code(1));
  await expect(rows(page)).toHaveCount(1);
  await expect(page.getByTestId('privacy')).toContainText('remove the list when you are done');
  await page.getByTestId('wipe').click();
  await expect(rows(page)).toHaveCount(1); // not yet
  await page.getByTestId('wipe-confirm').click();
  await expect(page.getByTestId('empty')).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('nrp:teacher:')))).toEqual([]);
  await page.reload();
  await expect(page.getByTestId('empty')).toBeVisible();
});

// The label and the week count come from the same local day, whatever the time of day, week or zone.
// Wednesday 2029-06-13 (week starts Monday 06-11) and Monday 2029-06-18; the last answer is 6 hours before "now".
const CASES: { zone: string; wall: string; label: string; days: number }[] = [];
for (const zone of ['America/Los_Angeles', 'Pacific/Auckland']) {
  CASES.push(
    { zone, wall: '2029-06-13 00:05', label: 'Yesterday', days: 1 }, // answered Tue 18:05; Tue counts, Sun does not
    { zone, wall: '2029-06-13 05:59', label: 'Yesterday', days: 1 }, // answered Tue 23:59
    { zone, wall: '2029-06-13 23:59', label: 'Today', days: 2 }, // answered Wed 17:59; today and Tue count
    { zone, wall: '2029-06-18 00:05', label: 'Yesterday', days: 0 }, // Monday: Sunday's practice belongs to last week
  );
}
for (const c of CASES) {
  test.describe(`${c.zone} ${c.wall}`, () => {
    test.use({ timezoneId: c.zone });
    test(`the last answer reads "${c.label}" and the week shows ${c.days} of 4 days`, async ({ page, context }) => {
      const at = atLocal(c.zone, c.wall);
      const api = newApi();
      api.at = at;
      api.records.set(code(1), { progress: codeForIn(c.zone, { modes: { name: { silver: 3, learning: 2 } }, lastAgoHours: 6, daysAgo: [0, 1, 3] }, at), version: 1 });
      await open(page, api, context);
      await addStudent(page, 'Ava', code(1));
      const ava = rows(page).filter({ hasText: 'Ava' });
      await expect(ava).toHaveCount(1);
      await expect(ava).toContainText(c.label);
      await expect(ava).not.toContainText(c.label === 'Today' ? 'Yesterday' : 'Today');
      await expect(ava).toContainText(`${c.days} of 4 days`);
      await expect(ava.getByTitle(`${c.days} of 4 days this week`)).toBeVisible();
    });
  });
}
