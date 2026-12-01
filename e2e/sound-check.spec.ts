import { type Page, expect, test } from '@playwright/test';

// The owner's sound-check page (sound-check.html): loads, every numbered test runs without throwing, the
// results can be copied, and the kids' app is untouched by it. Whether anything is audible cannot be tested here.

test.use({ serviceWorkers: 'block' });

const hook = (name: string) => `[data-hook="${name}"]`;

/** Pretend the kid left the page and came back (the page listens to visibilitychange). */
async function hideAndShow(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const state of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }
  });
}

test('the sound check loads with its ten tests, the three questions and a live readout', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/sound-check.html');
  await expect(page.getByRole('heading', { name: 'Sound check', level: 1 })).toBeVisible();
  await expect(page.locator('section.step')).toHaveCount(10);
  await expect(page.getByText('Is silent mode (mute) on?').first()).toBeVisible();
  await expect(page.getByText('Is Bluetooth sound', { exact: false }).first()).toBeVisible();
  const readout = page.locator(hook('readout'));
  for (const label of ['Build of this page:', 'Device:', 'Opened as:', 'audioSession:', "App's saved setting in THIS storage", 'Piano samples:', 'Gesture events seen:']) {
    await expect(readout).toContainText(label);
  }
  await expect(page.locator(hook('mode'))).toContainText(/SAFARI TAB|HOME-SCREEN ICON/);
  await expect(page.locator(hook('safari-checks'))).toContainText('Stop Media with Sound');
  await expect(page.locator(hook('safari-checks'))).toContainText('Is this Safari tab muted?');
  await expect(readout).toContainText('(this page is current)'); // the page asks the server which build is newest
  await expect(readout).toContainText("Kids' app cached on this device:");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
  // Big enough to tap on an iPad.
  for (const b of await page.locator('button.play').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(errors).toEqual([]);
});

test('every test runs without throwing, answers are recorded, and the results copy', async ({ page, context, browserName }) => {
  test.setTimeout(150_000);
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/sound-check.html');

  await page.locator(`${hook('setup-silent')}:text-is("Off")`).click();
  await page.locator(`${hook('setup-volume')}:text-is("Loud")`).click();
  await page.locator(`${hook('setup-bluetooth')}:text-is("No")`).click();

  for (let i = 1; i <= 10; i++) {
    await page.locator(hook(`play-${i}`)).scrollIntoViewIfNeeded();
    await page.locator(hook(`play-${i}`)).click();
    const waiting = page.locator(`${hook(`ask-${i}`)}:not([hidden]), ${hook(`follow-${i}`)}:not([hidden])`);
    await expect(waiting).toBeVisible({ timeout: 35_000 });
    if (await page.locator(`${hook(`follow-${i}`)}:not([hidden])`).count()) {
      if (i === 10) {
        await expect(page.locator(hook(`follow-go-${i}`))).toBeDisabled(); // not until the page was left and re-entered
        await hideAndShow(page);
      }
      await expect(page.locator(hook(`follow-go-${i}`))).toBeEnabled({ timeout: 5000 });
      await page.locator(hook(`follow-go-${i}`)).click();
      await expect(page.locator(`${hook(`ask-${i}`)}:not([hidden])`)).toBeVisible({ timeout: 20_000 });
    }
    await page.locator(hook(i % 3 === 0 ? `no-${i}` : `yes-${i}`)).click();
    await expect(page.locator(`section[data-step="${i}"] .badge`)).toHaveText(i % 3 === 0 ? 'NOT HEARD' : 'HEARD');
  }

  const summary = page.locator(hook('summary'));
  await expect(summary).toContainText('1. Plain audio element beep: HEARD');
  await expect(summary).toContainText('3. Web Audio, playback mode set BEFORE: NOT HEARD');
  await expect(summary).toContainText('Heard: 1, 2, 4, 5, 7, 8, 10. Not heard: 3, 6, 9.');

  await page.locator(hook('copy')).click();
  await expect(page.locator(hook('copy-status'))).not.toBeEmpty();
  const text = await page.locator(hook('report')).inputValue();
  expect(text.split('\n')[0]).toMatch(/^Note Reader sound check \(build \S+, /);
  expect(text).toContain('Is silent mode (mute) on? Off');
  expect(text).toContain('Is the iPad volume turned up? Loud');
  expect(text).toContain('10. The app\'s sound after leaving the page: HEARD');
  expect(text).toContain('Device: ');
  expect(text).toContain('Log (latest):');
  if (browserName === 'chromium') expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text);

  // Whatever the engine could not do was reported on the page, not thrown.
  expect(errors).toEqual([]);
});

test('a test that cannot run says so and still asks, instead of throwing', async ({ page }) => {
  await page.addInitScript(() => {
    // An iPad with no Web Audio at all.
    Object.defineProperty(window, 'AudioContext', { value: undefined, configurable: true });
    Object.defineProperty(window, 'webkitAudioContext', { value: undefined, configurable: true });
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/sound-check.html');
  await page.locator(hook('play-2')).click();
  await expect(page.locator('section[data-step="2"] .error')).toContainText('no AudioContext');
  await expect(page.locator(hook('ask-2'))).toBeVisible();
  await page.locator(hook('no-2')).click();
  await expect(page.locator(hook('summary'))).toContainText('2. Web Audio, straight to the speakers: NOT HEARD (error)');
  await expect(page.locator(hook('readout'))).toContainText('Errors: test 2');
  expect(errors).toEqual([]);
});

test('pasted results from the other way of opening the page line up side by side', async ({ page }) => {
  await page.goto('/sound-check.html');
  await page.locator(hook('play-2')).click();
  await page.locator(hook('yes-2')).click();
  await page.locator(hook('copy')).click();
  const mine = await page.locator(hook('report')).inputValue();
  const other = mine.replace('Opened as: Safari tab (browser)', 'Opened as: home-screen app (standalone)').replace('2. Web Audio, straight to the speakers: HEARD', '2. Web Audio, straight to the speakers: NOT HEARD');
  await page.locator(hook('paste')).fill(other);
  await page.locator(hook('compare')).click();
  const table = page.locator(`${hook('compare-out')} table`);
  await expect(table.locator('th').nth(1)).toHaveText('Safari tab (this page)');
  await expect(table.locator('th').nth(2)).toHaveText('Home-screen icon (pasted)');
  await expect(table.locator('tr.differs')).toHaveCount(1);
  await expect(table.locator('tr.differs')).toContainText('HEARD');
  await page.locator(hook('paste')).fill('nonsense');
  await page.locator(hook('compare')).click();
  await expect(page.locator(hook('compare-out'))).toContainText('does not look like results');
});

test('watch mode logs changes and each recovery can be tried in place without throwing', async ({ page }) => {
  test.setTimeout(100_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/sound-check.html');
  await expect(page.locator(hook('watch-tools'))).toBeHidden();
  await page.locator(hook('watch-start')).click();
  await expect(page.locator(hook('watch-tools'))).toBeVisible();
  await expect(page.locator(hook('watch-live'))).toContainText('Watched context:', { timeout: 15_000 });
  await expect(page.locator(hook('watch-status'))).toContainText('Watching.', { timeout: 30_000 });
  for (const id of ['note', 'resume', 'suspend', 'session', 'newctx', 'newsynth']) {
    await page.locator(hook(`watch-${id}`)).click();
    await expect(page.locator(`${hook('watch-ask')}:not([hidden])`)).toBeVisible({ timeout: 35_000 });
    await page.locator(hook(id === 'resume' ? 'watch-no' : 'watch-yes')).click();
  }
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  const log = page.locator(hook('log'));
  await expect(log).toContainText('watch: started');
  for (const t of ['TRY 1. Resume', 'TRY 2. Suspend, then resume', 'TRY 3. Reset the audio mode', 'TRY 4. Build a new sound system', 'TRY 5. Build a new app sound engine', 'RESULT 1. Resume: NOT HEARD', 'RESULT 5. Build a new app sound engine: HEARD', 'pagehide', 'pageshow (persisted true)']) {
    await expect(log).toContainText(t);
  }
  await page.locator(hook('copy')).click();
  expect(await page.locator(hook('report')).inputValue()).toContain('RESULT 1. Resume: NOT HEARD');
  expect(errors).toEqual([]);
});

test('the kids\' app does not know about the sound check', async ({ request }) => {
  const home = await (await request.get('/')).text();
  expect(home).not.toContain('sound-check');
  const sw = await (await request.get('/sw.js')).text();
  expect(sw).not.toContain('sound-check');
  expect((await request.get('/sound-check.html')).ok()).toBe(true);
  expect(await (await request.get('/sound-check-build.json')).json()).toHaveProperty('commit');
});
