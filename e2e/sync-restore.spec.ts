import { type Browser, type BrowserContext, type Page, expect, test } from '@playwright/test';
import { type StudentState } from '../src/core/engine';
import { GOLDEN_CODES } from '../tests/fixtures/codes';
import { openTool } from './support/menu';

// Restore from before the last sync (#138), with /api/* mocked (never the real service): a second device
// joins, the merge keeps a backup, and the Save screen can put it back (and undo that). Old and new home menu.

test.use({ serviceWorkers: 'block' });

interface Api {
  records: Map<string, { progress: string; version: number }>;
  requests: number;
}

async function mockApi(api: Api, context: BrowserContext): Promise<void> {
  await context.route('**/api/health', (r) => r.fulfill({ status: 200, headers: { date: new Date().toUTCString() }, contentType: 'application/json', body: '{"ok":true,"pepper":true}' }));
  await context.route('**/api/sync', async (route) => {
    const req = route.request();
    api.requests++;
    const code = req.headers()['x-sync-code'] ?? null;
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

const played = GOLDEN_CODES.v3Played!.expected;
const medals = (s: StudentState | null) => Object.values(s?.items ?? {}).filter((i) => i.best > 0).length;
const stored = async (page: Page, key: string): Promise<StudentState | null> => JSON.parse((await page.evaluate((k) => localStorage.getItem(k), key)) ?? 'null') as StudentState | null;

async function device(browser: Browser, api: Api, menu: 'old' | 'new', progress: { name?: boolean; letters?: boolean }) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await mockApi(api, context);
  await context.addInitScript(
    ([name, letters, which]) => {
      if (localStorage.getItem('nrp:test:seeded')) return;
      localStorage.setItem('nrp:test:seeded', '1');
      if (name) localStorage.setItem('nrp:v1:state', name);
      if (letters) localStorage.setItem('nrp:v1:state:letters', letters);
      localStorage.setItem('nrp:v1:menu', which!);
    },
    [progress.name ? JSON.stringify(played.name) : null, progress.letters ? JSON.stringify(played.letters) : null, menu],
  );
  const page = await context.newPage();
  await page.goto('/');
  return { context, page };
}

async function openSave(page: Page): Promise<void> {
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  if (await menu.isVisible()) await menu.click();
  await openTool(page, /Save/);
  await expect(page.getByTestId('sync-card')).toBeVisible();
}

for (const menu of ['old', 'new'] as const) {
  test.describe(`restore the pre-sync backup (${menu} home menu)`, () => {
    test('sync merges, restore turns sync off and sends nothing, undo brings it back, reloads keep it', async ({ browser }, info) => {
      const api: Api = { records: new Map(), requests: 0 };
      const a = await device(browser, api, menu, { name: true });
      await openSave(a.page);
      await expect(a.page.getByTestId('restore-card')).toHaveCount(0); // nothing to restore yet
      await a.page.getByTestId('sync-on').click();
      const code = (await a.page.getByTestId('sync-code').textContent())!;

      // B only has Letter Math; joining merges A's Name It in, and keeps B's earlier progress as the backup.
      const b = await device(browser, api, menu, { letters: true });
      await openSave(b.page);
      await expect(b.page.getByTestId('restore-card')).toHaveCount(0);
      await b.page.getByTestId('sync-have').click();
      await b.page.getByTestId('sync-code-input').fill(code);
      await b.page.getByTestId('sync-join').click();
      await expect.poll(async () => medals(await stored(b.page, 'nrp:v1:state'))).toBe(medals(played.name));
      await openSave(b.page);
      const card = b.page.getByTestId('restore-card');
      await expect(card).toBeVisible();
      await expect(b.page.getByTestId('restore-text')).toContainText('just before it last combined progress');
      await expect(b.page.getByTestId('restore-text')).toContainText('just now');
      await b.page.screenshot({ path: `${process.env.SHOTS ?? info.outputDir}/restore-${menu}-offer.png`, fullPage: true });

      // Two steps: nothing happens until confirmed, and it says that sync goes off.
      await b.page.getByTestId('restore-start').click();
      await expect(b.page.getByTestId('restore-sync-note')).toContainText('sync will be turned off on this device first');
      await expect(b.page.getByTestId('restore-sync-later')).toContainText('largely undoes this restore');
      await b.page.getByTestId('restore-cancel').click();
      expect(medals(await stored(b.page, 'nrp:v1:state'))).toBe(medals(played.name));
      await b.page.getByTestId('restore-start').click();
      await b.page.screenshot({ path: `${process.env.SHOTS ?? info.outputDir}/restore-${menu}-confirm.png`, fullPage: true });
      const sent = api.requests;
      await b.page.getByTestId('restore-confirm').click();

      await expect(b.page.getByTestId('restore-done')).toContainText('merges the online progress back in');
      // Restored: Name It is gone from this device, Letter Math is back; sync is off; nothing was sent.
      await expect(b.page.getByTestId('sync-on')).toBeVisible();
      expect(await b.page.evaluate(() => localStorage.getItem('nrp:v1:sync'))).toBeNull();
      expect(medals(await stored(b.page, 'nrp:v1:state'))).toBe(0);
      expect(medals(await stored(b.page, 'nrp:v1:state:letters'))).toBe(medals(played.letters));
      await b.page.waitForTimeout(2500);
      expect(api.requests).toBe(sent);

      // The merged progress is the new backup, so the restore can be undone.
      await expect(b.page.getByTestId('restore-card')).toBeVisible();
      await b.page.reload();
      expect(medals(await stored(b.page, 'nrp:v1:state'))).toBe(0);
      await openSave(b.page);
      await b.page.getByTestId('restore-start').click();
      await expect(b.page.getByTestId('restore-sync-note')).toHaveCount(0); // sync is already off
      await b.page.getByTestId('restore-confirm').click();
      await expect(b.page.getByTestId('sync-on')).toBeVisible();
      expect(medals(await stored(b.page, 'nrp:v1:state'))).toBe(medals(played.name));
      expect(medals(await stored(b.page, 'nrp:v1:state:letters'))).toBe(medals(played.letters));
      await b.page.reload();
      expect(medals(await stored(b.page, 'nrp:v1:state'))).toBe(medals(played.name));
      expect(await b.page.evaluate(() => localStorage.getItem('nrp:v1:sync'))).toBeNull();
      await b.page.waitForTimeout(1500);
      expect(api.requests).toBe(sent);
      await a.context.close();
      await b.context.close();
    });

    test('a second open tab follows a restore: its sync is off and it sends nothing', async ({ browser }) => {
      const api: Api = { records: new Map(), requests: 0 };
      const a = await device(browser, api, menu, { name: true });
      await openSave(a.page);
      await a.page.getByTestId('sync-on').click();
      const code = (await a.page.getByTestId('sync-code').textContent())!;
      const b = await device(browser, api, menu, { letters: true });
      await openSave(b.page);
      await b.page.getByTestId('sync-have').click();
      await b.page.getByTestId('sync-code-input').fill(code);
      await b.page.getByTestId('sync-join').click();
      await expect.poll(async () => medals(await stored(b.page, 'nrp:v1:state'))).toBe(medals(played.name));
      // A second tab of the same browser profile, also on Save / load with sync on.
      const tab2 = await b.context.newPage();
      await tab2.goto('/');
      await openSave(tab2);
      await expect(tab2.getByTestId('sync-code')).toHaveText(code);

      await openSave(b.page);
      await b.page.getByTestId('restore-start').click();
      await b.page.getByTestId('restore-confirm').click();
      await expect(b.page.getByTestId('sync-on')).toBeVisible();
      const sent = api.requests;
      // The other tab sees sync turned off (storage event) and cannot sync the restore away.
      await expect(tab2.getByTestId('sync-on')).toBeVisible();
      await expect(tab2.getByTestId('sync-code')).toHaveCount(0);
      await tab2.evaluate(() => window.dispatchEvent(new Event('online')));
      await b.page.waitForTimeout(3000);
      expect(api.requests).toBe(sent);
      expect(medals(await stored(b.page, 'nrp:v1:state'))).toBe(0);
      expect(await b.page.evaluate(() => localStorage.getItem('nrp:v1:sync'))).toBeNull();
      await a.context.close();
      await b.context.close();
    });

    test('a damaged or oversized backup is left alone with a kind message, and nothing changes', async ({ browser }) => {
      const api: Api = { records: new Map(), requests: 0 };
      for (const raw of ['{"at":1,"progress":"@@@@"}', 'x'.repeat(250_000)]) {
        const d = await device(browser, api, menu, { name: true });
        await d.page.evaluate((r) => localStorage.setItem('nrp:v1:sync-backup', r), raw);
        await d.page.reload();
        await openSave(d.page);
        await expect(d.page.getByTestId('restore-problem')).toContainText('left alone');
        await expect(d.page.getByTestId('restore-start')).toHaveCount(0);
        expect(await d.page.evaluate(() => localStorage.getItem('nrp:v1:sync-backup'))).toBe(raw);
        expect(medals(await stored(d.page, 'nrp:v1:state'))).toBe(medals(played.name));
        await d.context.close();
      }
    });
  });
}
