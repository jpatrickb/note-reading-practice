import { type Page, expect, test } from '@playwright/test';
import { skipPlacement } from './skipPlacement';
import { GOLDEN_CODES } from '../tests/fixtures/codes';
import { budget } from './support/budget';
import { expectMenu, openGame, openTool } from './support/menu';

// The per-mode profile and the mode-by-mode save/load of progress, from the home menu. (The old mode chooser: menu-old.spec.ts.)

const STATE_KEYS = ['nrp:v1:state', 'nrp:v1:state:letters'];

/** Answer the current question (anything: right or wrong, it is progress either way). */
async function answerOne(page: Page, answer = 'C') {
  await expect(page.locator('.pad__key:not([disabled])').first()).toBeVisible();
  await page.locator(`[data-answer="${answer}"]`).click();
  await expect(page.locator('.praise, .hint').first()).toBeVisible();
}

async function playSome(page: Page, mode: 'name' | 'letters', questions = 4) {
  await openGame(page, mode);
  await skipPlacement(page);
  for (let i = 0; i < questions; i++) {
    await answerOne(page);
    // A wrong answer or "?" waits for "Got it"; a right one moves on by itself.
    const next = page.getByTestId('continue');
    if (await next.isVisible()) await next.click();
    const lesson = page.getByTestId('lesson');
    if (await lesson.isVisible()) await page.getByTestId('continue').click();
  }
  await page.getByRole('button', { name: 'Stop and go home' }).click();
  await expectMenu(page);
}

test('progress from two modes exports to a code and imports with both restored', async ({ page }) => {
  test.setTimeout(budget(60_000));
  await page.goto('/');
  await playSome(page, 'name');
  await playSome(page, 'letters');

  await openTool(page, /Save/);
  const code = await page.getByTestId('progress-code').inputValue();
  expect(code.length).toBeGreaterThan(20);

  // A different device: clear everything, then open the code.
  await page.evaluate(() => localStorage.clear());
  await page.goto('/');
  await openTool(page, /My progress/);
  await expect(page.getByText('Play a game and your progress will show up here!')).toBeVisible();

  await page.goto('/');
  await openTool(page, /Save/);
  await page.getByLabel('Progress code to load').fill(code);
  await page.getByRole('button', { name: 'Load…' }).click();
  // The preview says which modes the code carries.
  const modes = page.getByTestId('import-modes');
  await expect(modes.locator('li')).toHaveCount(2);
  await expect(modes).toContainText('Name It');
  await expect(modes).toContainText('Letter Math');
  await page.getByTestId('confirm-import').click();
  await expect(page.locator('.toast')).toContainText('Name It, Letter Math');

  await openTool(page, /My progress/);
  await expect(page.locator('.map section[data-mode="name"]')).toBeVisible();
  await expect(page.locator('.map section[data-mode="letters"]')).toBeVisible();
  // And both are on disk, in the keys they have always used.
  for (const key of STATE_KEYS) expect(await page.evaluate((k) => localStorage.getItem(k), key)).not.toBeNull();
});

test('My progress shows a section only for the modes that have progress', async ({ page }) => {
  await page.goto('/');
  await playSome(page, 'letters', 2);
  await openTool(page, /My progress/);
  await expect(page.locator('.map section[data-mode="letters"]')).toBeVisible();
  await expect(page.locator('.map section[data-mode="name"]')).toHaveCount(0);
});

// Issue #72: a state with missing fields used to crash the play screen.
test('a minimal saved state { version: 1, items: {} } still plays Name It and Letter Math', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await page.evaluate((keys) => {
    for (const k of keys) localStorage.setItem(k, JSON.stringify({ version: 1, items: {} }));
  }, STATE_KEYS);
  await page.reload();

  await openGame(page, 'name');
  await skipPlacement(page);
  await answerOne(page);
  await page.getByRole('button', { name: 'Stop and go home' }).click();

  await openGame(page, 'letters');
  await skipPlacement(page);
  await answerOne(page);
  await page.getByRole('button', { name: 'Stop and go home' }).click();
  expect(errors).toEqual([]);
});

// Issue #77: a code only replaces the modes it contains. This v1 code (Name It only) must not
// touch the Letter Math progress already on the device.
test('importing a code without a mode keeps that mode’s progress', async ({ page }) => {
  test.setTimeout(budget(60_000));
  await page.goto('/');
  await playSome(page, 'letters', 2);
  const lettersBefore = await page.evaluate(() => localStorage.getItem('nrp:v1:state:letters'));
  expect(lettersBefore).not.toBeNull();

  await page.goto('about:blank');
  await page.goto(`/#import=${GOLDEN_CODES.v1Played!.code}`);
  await expect(page.getByTestId('import-modes').locator('li')).toHaveCount(1);
  await expect(page.getByTestId('import-effect')).toHaveText('This adds Name It. Your Letter Math progress stays.');
  await page.getByTestId('confirm-import').click();

  expect(await page.evaluate(() => localStorage.getItem('nrp:v1:state:letters'))).toBe(lettersBefore);
  await openTool(page, /My progress/);
  await expect(page.locator('.map section[data-mode="name"]')).toBeVisible();
  await expect(page.locator('.map section[data-mode="letters"]')).toBeVisible();
});
