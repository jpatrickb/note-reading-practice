import { type BrowserContext, type Page, expect, test } from '@playwright/test';
import jsQR from 'jsqr';
import { decodeProfile } from '../src/core/codec';
import { type StudentState, level } from '../src/core/engine';
import { syncCodeFromHash } from '../src/core/progress-qr';
import { isSyncCode } from '../src/core/syncProtocol';
import { GOLDEN_CODES } from '../tests/fixtures/codes';

// Sync with /api/* mocked by Playwright (never the real service). The mock is a small in-memory
// compare-and-set store with the same rules as the real server, shared by both "devices".

test.use({ serviceWorkers: 'block' });

interface Rec {
  progress: string;
  version: number;
}
interface Api {
  records: Map<string, Rec>;
  requests: { method: string; url: string; code: string | null; body: string | null }[];
  /** Answer the next requests with this status instead (to test offline and rate limits). */
  failNext: { status: number; headers?: Record<string, string>; times: number } | null;
  offline: boolean;
}

async function mockApi(api: Api, context: BrowserContext): Promise<void> {
  await context.route('**/api/health', (route) => route.fulfill({ status: 200, headers: { date: new Date().toUTCString() }, contentType: 'application/json', body: '{"ok":true,"pepper":true}' }));
  await context.route('**/api/sync', async (route) => {
    const req = route.request();
    const code = req.headers()['x-sync-code'] ?? null;
    api.requests.push({ method: req.method(), url: req.url(), code, body: req.postData() });
    if (api.offline) return route.abort('internetdisconnected');
    if (api.failNext && api.failNext.times > 0) {
      api.failNext.times--;
      return route.fulfill({ status: api.failNext.status, headers: { date: new Date().toUTCString(), ...api.failNext.headers }, contentType: 'application/json', body: '{"error":"x"}' });
    }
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

const newApi = (): Api => ({ records: new Map(), requests: [], failNext: null, offline: false });

const played = GOLDEN_CODES.v3Played!.expected;
const silverOrBetter = (s: StudentState) => Object.values(s.items).filter((i) => i.best > 0).length;
const stored = async (page: Page, key: string): Promise<StudentState | null> =>
  JSON.parse((await page.evaluate((k) => localStorage.getItem(k), key)) ?? 'null') as StudentState | null;

/** A device with a mode's progress already saved (Name It on one, Letter Math on the other). */
async function device(browser: import('@playwright/test').Browser, api: Api, progress: { name?: boolean; letters?: boolean }) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await mockApi(api, context);
  await context.addInitScript(
    ([name, letters]) => {
      // Only on a fresh device: a reload must not overwrite what sync saved.
      if (localStorage.getItem('nrp:test:seeded')) return;
      localStorage.setItem('nrp:test:seeded', '1');
      if (name) localStorage.setItem('nrp:v1:state', name);
      if (letters) localStorage.setItem('nrp:v1:state:letters', letters);
    },
    [progress.name ? JSON.stringify(played.name) : null, progress.letters ? JSON.stringify(played.letters) : null],
  );
  const page = await context.newPage();
  await page.goto('/');
  return { context, page };
}

const openSave = async (page: Page) => {
  await page.getByRole('button', { name: /Save/ }).click();
  await expect(page.getByTestId('sync-card')).toBeVisible();
};

/** Read the sync QR the way a camera does. */
async function scanSyncQr(page: Page): Promise<string | undefined> {
  const raster = await page.evaluate(async () => {
    const svg = document.querySelector('[data-testid="sync-qr"] svg')!;
    const side = Number(svg.getAttribute('viewBox')!.trim().split(/\s+/)[2]);
    const scale = 4;
    const xml = new XMLSerializer().serializeToString(svg).replace('<svg ', `<svg width="${side * scale}" height="${side * scale}" `);
    const img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = side * scale;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);
    const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let bin = '';
    for (let i = 0; i < px.length; i += 8192) bin += String.fromCharCode(...px.subarray(i, i + 8192));
    return { width: canvas.width, height: canvas.height, base64: btoa(bin) };
  });
  return jsQR(Uint8ClampedArray.from(Buffer.from(raster.base64, 'base64')), raster.width, raster.height)?.data;
}

test.describe('optional sync', () => {
  test('is off by default: no sync code, no request to the server, and an explanation', async ({ browser }) => {
    const api = newApi();
    const { page, context } = await device(browser, api, { name: true });
    await openSave(page);
    await expect(page.getByTestId('sync-on')).toBeVisible();
    await expect(page.getByTestId('sync-code')).toHaveCount(0);
    await expect(page.getByTestId('sync-card')).toContainText('off unless you turn it on');
    await expect(page.getByTestId('sync-card')).toContainText('no name, email');
    await page.waitForTimeout(2000);
    expect(api.requests).toHaveLength(0);
    expect(await page.evaluate(() => localStorage.getItem('nrp:v1:sync'))).toBeNull();
    await context.close();
  });

  test('turn on, see the code, join on a second device by typing it, progress merges, sync off', async ({ browser }, info) => {
    const api = newApi();
    const a = await device(browser, api, { name: true });
    await openSave(a.page);

    // Turn on: a code (four words and two digits) is made and the progress is stored under it.
    await a.page.getByTestId('sync-on').click();
    const codeEl = a.page.getByTestId('sync-code');
    await expect(codeEl).toBeVisible();
    const code = (await codeEl.textContent())!;
    expect(isSyncCode(code)).toBe(true);
    expect(code.split('-')).toHaveLength(5);
    await expect(a.page.getByTestId('sync-status')).toContainText('Synced');
    expect(await a.page.evaluate(() => JSON.parse(localStorage.getItem('nrp:v1:sync')!).code)).toBe(code);
    expect(api.requests[0]).toMatchObject({ method: 'PUT', code });
    expect(api.requests[0]!.url).not.toContain(code);
    expect(decodeProfile(api.records.get(code)!.progress, Date.now()).name.items['name:treble:G4']!.best).toBe(2);
    await a.page.screenshot({ path: `${info.outputDir}/sync-on.png` });
    await a.page.screenshot({ path: process.env.SYNC_SHOTS ? `${process.env.SYNC_SHOTS}/sync-on.png` : `${info.outputDir}/sync-on-copy.png`, fullPage: true });

    // A second device (it has Letter Math progress, A has Name It) types the code, in any case and spacing.
    const b = await device(browser, api, { letters: true });
    await openSave(b.page);
    await b.page.getByTestId('sync-have').click();
    await b.page.getByTestId('sync-code-input').fill(`  ${code.toUpperCase().replace(/-/g, ' ')} `);
    if (process.env.SYNC_SHOTS) await b.page.screenshot({ path: `${process.env.SYNC_SHOTS}/join.png`, fullPage: true });
    await b.page.getByTestId('sync-join').click();
    await expect(b.page.getByRole('button', { name: /Start/ })).toBeVisible(); // back on the home screen

    // B has A's Name It progress and kept its own Letter Math; the server holds both.
    expect(silverOrBetter((await stored(b.page, 'nrp:v1:state'))!)).toBe(silverOrBetter(played.name));
    expect(silverOrBetter((await stored(b.page, 'nrp:v1:state:letters'))!)).toBe(silverOrBetter(played.letters));
    const onServer = decodeProfile(api.records.get(code)!.progress, Date.now());
    expect(silverOrBetter(onServer.name)).toBe(silverOrBetter(played.name));
    expect(silverOrBetter(onServer.letters)).toBe(silverOrBetter(played.letters));
    expect(await b.page.evaluate(() => JSON.parse(localStorage.getItem('nrp:v1:sync')!).code)).toBe(code);

    // A pulls B's Letter Math with Sync now. Nothing on A went down.
    await a.page.getByTestId('sync-now').click();
    await expect.poll(async () => silverOrBetter((await stored(a.page, 'nrp:v1:state:letters')) ?? { items: {} } as unknown as StudentState)).toBe(silverOrBetter(played.letters));
    expect(silverOrBetter((await stored(a.page, 'nrp:v1:state'))!)).toBe(silverOrBetter(played.name));
    expect(Object.values((await stored(a.page, 'nrp:v1:state'))!.items).filter((i) => level(i) === 'gold')).toHaveLength(Object.values(played.name.items).filter((i) => i.best === 2).length);

    // Turn sync off on A: it says what happens, then forgets the code. Progress stays; the code still works.
    await a.page.getByTestId('sync-stop').click();
    await expect(a.page.getByTestId('sync-stop-text')).toContainText('still works on your other devices');
    const requestsBefore = api.requests.length;
    await a.page.getByTestId('sync-stop-confirm').click();
    await expect(a.page.getByTestId('sync-on')).toBeVisible();
    await expect(a.page.getByTestId('sync-code')).toHaveCount(0);
    expect(await a.page.evaluate(() => localStorage.getItem('nrp:v1:sync'))).toBeNull();
    expect(silverOrBetter((await stored(a.page, 'nrp:v1:state'))!)).toBe(silverOrBetter(played.name));
    expect(api.records.has(code)).toBe(true);
    await a.page.waitForTimeout(2500);
    expect(api.requests.length).toBe(requestsBefore); // nothing more is sent
    // B is still syncing.
    await b.page.getByRole('button', { name: /Save/ }).click();
    await expect(b.page.getByTestId('sync-code')).toHaveText(code);

    await a.context.close();
    await b.context.close();
  });

  test('the QR code carries the sync code: scanning it opens a join screen on another device', async ({ browser, baseURL }, info) => {
    const api = newApi();
    const a = await device(browser, api, { name: true });
    await openSave(a.page);
    await a.page.getByTestId('sync-on').click();
    const code = (await a.page.getByTestId('sync-code').textContent())!;
    const scanned = await scanSyncQr(a.page);
    expect(scanned).toBe(`${new URL('/', baseURL).href}#sync=${code}`);
    expect(syncCodeFromHash(`#${scanned!.split('#')[1]}`)).toBe(code);
    await a.page.getByTestId('sync-qr').screenshot({ path: `${info.outputDir}/sync-qr.png` });
    if (process.env.SYNC_SHOTS) await a.page.getByTestId('sync-card').screenshot({ path: `${process.env.SYNC_SHOTS}/qr.png` });

    const b = await device(browser, api, { letters: true });
    b.page = await b.context.newPage(); // a link opens a fresh page (a hash-only change would not reload the app)
    await b.page.goto(scanned!);
    await expect(b.page.getByTestId('join-code')).toHaveText(code);
    expect(b.page.url()).not.toContain('sync='); // the secret is out of the address bar
    expect(api.requests.filter((r) => r.code === code && r.method === 'GET')).toHaveLength(0); // nothing happens before the family agrees
    await b.page.getByTestId('join-confirm').click();
    await expect(b.page.getByRole('button', { name: /Start/ })).toBeVisible();
    expect(silverOrBetter((await stored(b.page, 'nrp:v1:state'))!)).toBe(silverOrBetter(played.name));
    await a.context.close();
    await b.context.close();
  });

  test('a code that does not exist is not created by a typo', async ({ browser }) => {
    const api = newApi();
    const { page, context } = await device(browser, api, { name: true });
    await openSave(page);
    await page.getByTestId('sync-have').click();
    await page.getByTestId('sync-code-input').fill('plum-tiger-river-kite-42');
    await page.getByTestId('sync-join').click();
    await expect(page.getByTestId('sync-msg')).toContainText('no progress saved under that code');
    expect(api.records.size).toBe(0);
    expect(api.requests.map((r) => r.method)).toEqual(['GET']);
    expect(await page.evaluate(() => localStorage.getItem('nrp:v1:sync'))).toBeNull();
    await page.getByTestId('sync-code-input').fill('hello');
    await page.getByTestId('sync-join').click();
    await expect(page.getByTestId('sync-msg')).toContainText('doesn’t look like a sync code');
    await context.close();
  });

  test('offline: turning on says so calmly, and a device that is already syncing keeps playing and retries later', async ({ browser }) => {
    const api = newApi();
    const { page, context } = await device(browser, api, { name: true });
    await openSave(page);
    api.offline = true;
    await page.getByTestId('sync-on').click();
    await expect(page.getByTestId('sync-msg')).toContainText('Couldn’t reach the sync service');
    await expect(page.getByTestId('sync-code')).toHaveCount(0);

    api.offline = false;
    await page.getByTestId('sync-on').click();
    await expect(page.getByTestId('sync-status')).toContainText('Synced');

    api.offline = true;
    await page.getByTestId('sync-now').click();
    await expect(page.getByTestId('sync-status')).toContainText('Offline');
    await expect(page.getByTestId('sync-status')).toContainText('safe on this device');
    // Play is unaffected.
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page.getByRole('button', { name: /Start/ })).toBeVisible();
    await context.close();
  });

  test('429 is respected: one request, then it waits', async ({ browser }) => {
    const api = newApi();
    const { page, context } = await device(browser, api, { name: true });
    await openSave(page);
    await page.getByTestId('sync-on').click();
    await expect(page.getByTestId('sync-status')).toContainText('Synced');
    const before = api.requests.length;
    api.failNext = { status: 429, headers: { 'retry-after': '600' }, times: 50 };
    await page.getByTestId('sync-now').click();
    await expect(page.getByTestId('sync-status')).toContainText('safe on this device');
    await page.waitForTimeout(3000);
    expect(api.requests.length).toBe(before + 1);
    await context.close();
  });

  test('a launch pulls once, but a plain reload soon after a good sync does not', async ({ browser }) => {
    const api = newApi();
    const { page, context } = await device(browser, api, { name: true });
    await openSave(page);
    await page.getByTestId('sync-on').click();
    await expect(page.getByTestId('sync-status')).toContainText('Synced');
    api.requests.length = 0;
    await page.reload();
    await page.waitForTimeout(2500);
    expect(api.requests).toHaveLength(0); // synced a moment ago
    // An hour later (the last good sync is old), a launch pulls once.
    await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('nrp:v1:sync')!);
      localStorage.setItem('nrp:v1:sync', JSON.stringify({ ...s, lastSyncedAt: Date.now() - 3_600_000 }));
    });
    await page.reload();
    await expect.poll(() => api.requests.filter((r) => r.method === 'GET').length).toBe(1);
    expect(api.requests.every((r) => r.url.endsWith('/api/sync'))).toBe(true);
    await context.close();
  });

  test('a 429 with Retry-After 1800 stops every trigger, across reloads and Sync now', async ({ browser }) => {
    const api = newApi();
    const { page, context } = await device(browser, api, { name: true });
    await openSave(page);
    await page.getByTestId('sync-on').click();
    await expect(page.getByTestId('sync-status')).toContainText('Synced');
    await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('nrp:v1:sync')!);
      localStorage.setItem('nrp:v1:sync', JSON.stringify({ ...s, lastSyncedAt: Date.now() - 3_600_000 }));
    });
    api.failNext = { status: 429, headers: { 'retry-after': '1800' }, times: 100 };
    await page.getByTestId('sync-now').click();
    await expect(page.getByTestId('sync-status')).toContainText('safe on this device');
    const sent = api.requests.length;
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('nrp:v1:sync')!).nextAllowedAt)).toBeGreaterThan(Date.now() + 25 * 60_000);
    for (let i = 0; i < 3; i++) {
      await page.reload();
      await page.waitForTimeout(2200); // longer than the start debounce
    }
    await openSave(page);
    await page.getByTestId('sync-now').click(); // says when, does not send
    await expect(page.getByTestId('sync-status')).toContainText('Try again in');
    await page.waitForTimeout(500);
    expect(api.requests.length).toBe(sent); // not one more request
    await context.close();
  });

  test('sync leaves settings (songsSeen, songsClean) and every other storage key alone', async ({ browser }) => {
    const api = newApi();
    const a = await device(browser, api, { name: true });
    await a.page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('nrp:v1:settings') ?? '{}');
      localStorage.setItem('nrp:v1:settings', JSON.stringify({ ...s, songsSeen: ['song-a', 'song-b'], songsClean: ['song-a'] }));
      localStorage.setItem('nrp:v1:compose-draft', 'untouched');
    });
    const snapshot = () =>
      a.page.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter((k) => !/^nrp:v1:(state|sync)/.test(k) && k !== 'nrp:test:seeded').sort().map((k) => [k, localStorage.getItem(k)])));
    const before = await snapshot();
    expect(before['nrp:v1:settings']).toContain('songsClean');
    await openSave(a.page);
    await a.page.getByTestId('sync-on').click();
    await expect(a.page.getByTestId('sync-status')).toContainText('Synced');
    const b = await device(browser, api, { letters: true });
    const code = (await a.page.getByTestId('sync-code').textContent())!;
    await openSave(b.page);
    await b.page.getByTestId('sync-have').click();
    await b.page.getByTestId('sync-code-input').fill(code);
    await b.page.getByTestId('sync-join').click();
    await expect(b.page.getByRole('button', { name: /Start/ })).toBeVisible();
    await a.page.getByTestId('sync-now').click();
    await expect(a.page.getByTestId('sync-status')).toContainText('Synced');
    expect(await snapshot()).toEqual(before);
    // Nothing of settings reaches the server: only a progress code is stored.
    expect(Object.keys(JSON.parse(api.requests.find((r) => r.method === 'PUT')!.body!)).sort()).toEqual(['baseVersion', 'progress']);
    await a.context.close();
    await b.context.close();
  });

  test('the confirm screen warns to use only this same child’s other device, and the QR codes are labelled', async ({ browser }) => {
    const api = newApi();
    const a = await device(browser, api, { name: true });
    await openSave(a.page);
    await a.page.getByTestId('sync-on').click();
    await expect(a.page.getByTestId('sync-qr-label')).toContainText('Sync code: scan on this child’s other device');
    await expect(a.page.getByTestId('progress-qr-label')).toContainText('Progress code');
    const code = (await a.page.getByTestId('sync-code').textContent())!;
    const b = await device(browser, api, {});
    await b.page.goto('about:blank');
    b.page = await b.context.newPage();
    await b.page.goto(`/#sync=${code}`);
    await expect(b.page.getByTestId('join-warning')).toContainText('Only use a code from this same child’s other device');
    await expect(b.page.getByTestId('join-warning')).toContainText('can’t be undone');
    await expect(b.page.locator('body')).not.toContainText('nothing is lost');
    await a.context.close();
    await b.context.close();
  });
});
