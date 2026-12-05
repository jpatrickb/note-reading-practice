// #172: a browser that blocks storage (or whose storage is full) must still play, and say so kindly.
import { type Page, expect, test } from '@playwright/test';
import { skipPlacement } from './skipPlacement';
import { expectMenu, openGame } from './support/menu';

const BLOCK = () => {
  const deny = () => {
    throw new DOMException('The operation is insecure.', 'SecurityError');
  };
  Object.defineProperty(window, 'localStorage', { configurable: true, get: deny });
  Object.defineProperty(window, 'sessionStorage', { configurable: true, get: deny });
};
const FULL = () => {
  Storage.prototype.setItem = function () {
    throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
  };
};

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

/** Start Name It and answer one question right. */
async function playOne(page: Page) {
  await openGame(page, 'name', 'Treble');
  await skipPlacement(page);
  await expect(page.locator('.pad__key:not([disabled])').first()).toBeVisible();
  const letter = (await page.locator('svg.staff').getAttribute('data-note'))![0]!;
  await page.locator(`[data-answer="${letter}"]`).click();
  await expect(page.locator('.pad__key--right')).toBeVisible();
}

test('blocked storage: the game starts and plays, one calm notice, no page errors', async ({ page }) => {
  const errors = watchErrors(page);
  await page.addInitScript(BLOCK);
  await page.goto('/');
  await expectMenu(page);
  const notice = page.getByTestId('notice');
  await expect(notice).toHaveCount(1);
  await expect(notice).toContainText('can’t be saved in this browser');
  await expect(notice).toContainText('private browsing');
  await expect(notice).toContainText('progress code');
  await expect(notice).not.toContainText(/error|fail|crash|warning/i);
  await page.getByTestId('notice-ok').click();
  await playOne(page);
  await expect(page.getByTestId('notice')).toHaveCount(0); // said once per visit
  expect(errors).toEqual([]);
});

test('blocked storage: the notice fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(BLOCK);
  await page.goto('/');
  const box = (await page.getByTestId('notice').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('full storage: the game plays, the save problem is said once, no page errors', async ({ page }) => {
  const errors = watchErrors(page);
  await page.addInitScript(FULL);
  await page.goto('/');
  await expectMenu(page);
  await playOne(page);
  await page.getByRole('button', { name: 'Stop and go home' }).click();
  await expectMenu(page);
  const notice = page.getByTestId('notice');
  await expect(notice).toHaveCount(1);
  await expect(notice).toContainText('couldn’t be saved');
  expect(errors).toEqual([]);
});
