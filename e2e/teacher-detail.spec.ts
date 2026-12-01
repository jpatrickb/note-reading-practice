import { readFileSync } from 'node:fs';
import { type BrowserContext, type Page, type Route, expect, test } from '@playwright/test';
import { fakeCode } from '../tests/teacherFixtures';
import { NOON_ISH, codeForIn, freezeClock } from './support/fixedClock';

// Teacher page: student detail and roster backup (#43), with /api/* mocked (never the real service).
// Read-only server: GET /api/sync, POST /api/sync/batch, GET /api/health. Every request is recorded.

test.use({ serviceWorkers: 'block', timezoneId: 'UTC' });
// Every date is computed from one fixed instant (NOON_ISH, in UTC): the page, the mocked server and the fixtures.
const NOW = NOON_ISH;

interface Api {
  records: Map<string, { progress: string; version: number }>;
  requests: { method: string; url: string; body: string | null }[];
  /** When set, single-code lookups (adding a student) wait for it: holds the "Checking the code…" moment open. */
  gate?: Promise<void>;
}

async function mockApi(api: Api, context: BrowserContext): Promise<void> {
  const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, headers: { date: new Date(NOW).toUTCString() }, contentType: 'application/json', body: JSON.stringify(body) });
  await context.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    api.requests.push({ method: req.method(), url: req.url(), body: req.postData() });
    if (url.pathname === '/api/health') return json(route, 200, { ok: true });
    if (url.pathname === '/api/sync/batch' && req.method() === 'POST') {
      const { codes } = JSON.parse(req.postData() ?? '{}') as { codes: string[] };
      return json(route, 200, { records: codes.map((c) => (api.records.has(c) ? { ...api.records.get(c), updatedAt: NOW } : null)) });
    }
    if (url.pathname === '/api/sync' && req.method() === 'GET') {
      await api.gate;
      const rec = api.records.get(req.headers()['x-sync-code'] ?? '');
      return rec ? json(route, 200, { ...rec, updatedAt: NOW }) : json(route, 404, { error: 'not_found' });
    }
    return json(route, 405, { error: 'method_not_allowed' });
  });
}

const newApi = (): Api => ({ records: new Map(), requests: [] });
const progress = (silver: number) => codeForIn('UTC', { modes: { name: { silver, learning: 2 } }, lastAgoHours: 6, daysAgo: [0, 1, 3] }, NOW);
const moreProgress = () => codeForIn('UTC', { modes: { name: { silver: 4, gold: 1, learning: 2, faded: 1 }, letters: { silver: 2 } }, lastAgoHours: 20, daysAgo: [0, 1, 4, 8, 9] }, NOW);
const rows = (page: Page) => page.getByTestId('student-row');

async function open(page: Page, api: Api, context: BrowserContext) {
  await mockApi(api, context);
  await freezeClock(context, NOW);
  await page.goto('/teacher.html');
}

async function addStudent(page: Page, name: string, syncCode: string) {
  await page.getByTestId('student-name').fill(name);
  await page.getByTestId('student-code').fill(syncCode);
  await page.getByTestId('add-student').click();
}

test('open a student: every mode’s map, a lesson summary, calendar, seen cleared, no names in the address, nothing written', async ({ page, context }) => {
  const api = newApi();
  api.records.set(fakeCode(1), { progress: progress(2), version: 1 });
  await open(page, api, context);
  await addStudent(page, 'Ava Quill', fakeCode(1));
  await expect(rows(page)).toHaveCount(1);
  api.records.set(fakeCode(1), { progress: moreProgress(), version: 2 });
  await page.getByTestId('refresh').click();
  await expect(page.getByTestId('new')).toBeVisible();
  const url = page.url();
  const title = await page.title();

  await page.getByTestId('open').click();
  const detail = page.getByTestId('detail');
  await expect(detail.getByRole('heading', { name: 'Ava Quill' })).toBeFocused();
  await expect(detail.getByTestId('lesson-summary')).toContainText('New since you last looked');
  await expect(detail.getByTestId('lesson-summary')).toContainText(/of 4 days (this|last) week/);
  await expect(detail.getByTestId('mode-map')).toHaveCount(2);
  await expect(detail.getByTestId('mode-map').first()).toContainText('Name It');
  await expect(detail.getByTestId('calendar').locator('tbody tr')).toHaveCount(3);
  await expect(detail.getByTestId('clefs')).toContainText('Has started: treble in Name It');
  expect(page.url()).toBe(url);
  expect(await page.title()).toBe(title);
  expect(await page.evaluate(() => JSON.stringify(history.state))).toBe('{"nrpTeacher":"detail"}'); // neutral: no name, no id

  // Opening counts as looking: back in the list nothing is new, and it stays that way after a reload.
  await detail.getByTestId('back').click();
  await expect(page.getByTestId('open')).toBeFocused();
  await expect(page.getByTestId('new')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('new')).toHaveCount(0);

  // Escape also goes back.
  await page.getByTestId('open').click();
  await expect(detail).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(detail).toBeHidden();

  for (const r of api.requests) {
    expect(['GET', 'POST']).toContain(r.method);
    expect(`${r.url}${r.body ?? ''}`).not.toMatch(/Ava|Quill/);
  }
});

test('the browser Back button returns to the list instead of leaving the page', async ({ page, context }) => {
  const api = newApi();
  api.records.set(fakeCode(1), { progress: progress(2), version: 1 });
  await open(page, api, context);
  await addStudent(page, 'Ava', fakeCode(1));
  await expect(rows(page)).toHaveCount(1);
  const url = page.url();
  await page.getByTestId('open').click();
  await expect(page.getByTestId('detail')).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('detail')).toBeHidden();
  await expect(rows(page)).toHaveCount(1);
  expect(page.url()).toBe(url);
  // The on-screen Back button leaves no extra entry behind.
  await page.getByTestId('open').click();
  await page.getByTestId('back').click();
  await expect(page.getByTestId('detail')).toBeHidden();
  await page.waitForTimeout(100);
  expect(page.url()).toBe(url);
  await expect(rows(page)).toHaveCount(1);
});

test('typing the next student while the last one is still being checked is not wiped when the check finishes', async ({ page, context }) => {
  const api = newApi();
  api.records.set(fakeCode(1), { progress: progress(3), version: 1 });
  api.records.set(fakeCode(2), { progress: progress(2), version: 1 });
  let release!: () => void;
  api.gate = new Promise<void>((r) => (release = r));
  await open(page, api, context);
  await addStudent(page, 'Ava', fakeCode(1));
  await expect(page.getByTestId('form-message')).toContainText('Checking');
  // The teacher keeps typing while the server answers (a slow connection, a throttled CPU).
  await page.getByTestId('student-name').fill('Ben');
  await page.getByTestId('student-code').fill(fakeCode(2));
  release();
  await expect(rows(page)).toHaveCount(1);
  await expect(page.getByTestId('student-name')).toHaveValue('Ben');
  await expect(page.getByTestId('student-code')).toHaveValue(fakeCode(2));
  await page.getByTestId('add-student').click();
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByTestId('student-name')).toHaveValue('');
});

test('a code the server does not know opens to a plain message, with no maps', async ({ page, context }) => {
  const api = newApi();
  api.records.set(fakeCode(1), { progress: progress(2), version: 1 });
  await open(page, api, context);
  await addStudent(page, 'Ava', fakeCode(1));
  await expect(rows(page)).toHaveCount(1);
  api.records.clear();
  await page.reload();
  await expect(rows(page)).toHaveAttribute('data-state', 'notfound');
  await page.getByTestId('open').click();
  await expect(page.getByTestId('detail-status')).toContainText('Not found');
  await expect(page.getByTestId('mode-map')).toHaveCount(0);
});

test('export the roster, import it in a fresh context (merged by code, after a confirmation); bad files are refused', async ({ page, context, browser }, info) => {
  const api = newApi();
  api.records.set(fakeCode(1), { progress: progress(3), version: 1 });
  api.records.set(fakeCode(2), { progress: progress(2), version: 1 });
  await open(page, api, context);
  await addStudent(page, 'Ava', fakeCode(1));
  await addStudent(page, 'Ben', fakeCode(2));
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByTestId('roster-tools-note')).toContainText('secret sync codes');

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export').click()]);
  expect(download.suggestedFilename()).toBe('note-reader-roster.json');
  const file = info.outputPath('roster.json');
  await download.saveAs(file);
  expect(readFileSync(file, 'utf8')).toContain('Keep it private');

  // A fresh browser context (another device) with one of the two already in its list.
  const ctx2 = await browser.newContext({ serviceWorkers: 'block', timezoneId: 'UTC' });
  const page2 = await ctx2.newPage();
  const api2 = newApi();
  api2.records = api.records;
  await open(page2, api2, ctx2);
  await addStudent(page2, 'Ben (renamed here)', fakeCode(2));
  await expect(rows(page2)).toHaveCount(1);

  await page2.getByTestId('import-file').setInputFiles(file);
  const confirm = page2.getByTestId('import-confirm');
  await expect(confirm).toContainText('1 student');
  await expect(confirm).toContainText('1 already is in your list');
  await expect(rows(page2)).toHaveCount(1); // nothing happens until she says so
  await page2.getByTestId('import-no').click();
  await expect(rows(page2)).toHaveCount(1);

  await page2.getByTestId('import-file').setInputFiles(file);
  await page2.getByTestId('import-yes').click();
  await expect(rows(page2)).toHaveCount(2);
  await expect(rows(page2).filter({ hasText: 'Ava' })).toContainText('Today'); // the last answer was 6 hours before the fixed clock, the same day
  await expect(rows(page2).filter({ hasText: 'Ben (renamed here)' })).toHaveCount(1); // a name already on the list is kept
  await expect(page2.getByTestId('student-name-text').filter({ hasText: /^Ben$/ })).toHaveCount(0);

  // Importing the same file again changes nothing.
  await page2.getByTestId('import-file').setInputFiles(file);
  await expect(page2.getByTestId('tools-message')).toContainText('already in your list');
  await expect(page2.getByTestId('import-confirm')).toHaveCount(0);

  // Bad files: friendly messages, nothing added.
  const bad = async (name: string, content: string, message: RegExp) => {
    await page2.getByTestId('import-file').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(content) });
    await expect(page2.getByTestId('tools-message')).toContainText(message);
    await expect(rows(page2)).toHaveCount(2);
  };
  await bad('a.json', '{nope', /could not be read/);
  await bad('b.json', JSON.stringify({ hello: 'world' }), /not a Note Reader roster backup/);
  await bad('c.json', JSON.stringify({ app: 'note-reader-roster', v: 1, students: [{ name: '<img src=x onerror=alert(1)>', code: 'bad code' }] }), /not a name with a valid sync code/);
  await bad('d.json', 'x'.repeat(500_000), /too big/);
  for (const r of api2.requests) expect(['GET', 'POST']).toContain(r.method);
  await ctx2.close();
});

test('two tabs: confirming an import keeps a student another tab added in the meantime', async ({ page, context }) => {
  const api = newApi();
  for (const n of [1, 2, 3]) api.records.set(fakeCode(n), { progress: progress(n), version: 1 });
  await open(page, api, context);
  await addStudent(page, 'Ava', fakeCode(1));
  await expect(rows(page)).toHaveCount(1);
  const file = JSON.stringify({ app: 'note-reader-roster', v: 1, students: [{ name: 'Ben', code: fakeCode(2) }] });
  await page.getByTestId('import-file').setInputFiles({ name: 'r.json', mimeType: 'application/json', buffer: Buffer.from(file) });
  await expect(page.getByTestId('import-confirm')).toBeVisible();

  const other = await context.newPage(); // the same browser, a second tab
  await other.goto('/teacher.html');
  await expect(rows(other)).toHaveCount(1);
  await addStudent(other, 'Cara', fakeCode(3));
  await expect(rows(other)).toHaveCount(2);

  await page.getByTestId('import-yes').click();
  await page.reload();
  await expect(rows(page)).toHaveCount(3);
  for (const n of ['Ava', 'Ben', 'Cara']) await expect(rows(page).filter({ hasText: n })).toHaveCount(1);
});

test('"Remove everyone" closes an open student and leaves nothing behind', async ({ page, context }) => {
  const api = newApi();
  api.records.set(fakeCode(1), { progress: progress(2), version: 1 });
  await open(page, api, context);
  await addStudent(page, 'Ava', fakeCode(1));
  await page.getByTestId('open').click();
  await page.getByTestId('wipe').click();
  await page.getByTestId('wipe-confirm').click();
  await expect(page.getByTestId('detail')).toBeHidden();
  await expect(page.getByTestId('empty')).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toMatch(/Ava|plum/);
});

test('the detail and the backup tools fit and are touchable at 1180x820 and 1280x720', async ({ page, context }) => {
  const api = newApi();
  api.records.set(fakeCode(1), { progress: moreProgress(), version: 1 });
  await open(page, api, context);
  await addStudent(page, 'Ava', fakeCode(1));
  await expect(rows(page)).toHaveCount(1);
  for (const size of [{ width: 1180, height: 820 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(size);
    await page.getByTestId('open').click();
    await expect(page.getByTestId('detail')).toBeVisible();
    const small = await page.getByTestId('detail').locator('button').evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height < 44).length);
    expect(small).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByTestId('back').click();
    for (const id of ['export', 'import']) expect((await page.getByTestId(id).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
});
