import { type Page, expect, test } from '@playwright/test';
import { skipPlacement } from './skipPlacement';
import { budget } from './support/budget';

// Both with a gentle start (#137): a new profile defaults to Both and begins with treble alone; the bass clef
// joins once treble is getting solid, with a kind message; a kid who picks Bass or Treble gets exactly that.


async function seedTrebleSilver(page: Page, ids: string[]) {
  await page.addInitScript((list) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    const items = Object.fromEntries(list.map((id) => [`name:treble:${id}`, { unlocked: true, m: 2, s: 80, n: 8, c: 8, last: Date.now() - 3_600_000, rt: 1500, best: 1, silverDay: 1 }]));
    localStorage.setItem('nrp:v1:state', JSON.stringify({ version: 1, items, rtBaseline: 1500, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
    localStorage.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble', 'bass'], muted: true }));
  }, ids);
}

async function answerNext(page: Page): Promise<string> {
  await expect(page.locator('.pad__key:not([disabled])').first()).toBeVisible();
  const staff = page.locator('svg.staff');
  const clef = (await staff.getAttribute('data-clef'))!;
  await page.locator(`[data-answer="${(await staff.getAttribute('data-note'))![0]}"]`).click();
  return clef;
}

test('a new profile defaults to Both and the first session is treble only', async ({ page }) => {
  test.setTimeout(budget(90_000));
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Both', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /Start/ }).click();
  await skipPlacement(page);
  const clefs = new Set<string>();
  for (let i = 0; i < 14; i++) clefs.add(await answerNext(page));
  expect([...clefs]).toEqual(['treble']);
  await expect(page.locator('.toast')).toHaveCount(0);
});

test('Bass chosen on its own is bass at once', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Bass', exact: true }).click();
  await page.getByRole('button', { name: /Start/ }).click();
  await skipPlacement(page);
  expect(await answerNext(page)).toBe('bass');
});

test('once treble is getting solid, bass is offered and joins with a kind message', async ({ page }) => {
  await seedTrebleSilver(page, ['C4', 'E4', 'D4', 'F4', 'G4']);
  await page.goto('/');
  await page.getByRole('button', { name: /Start/ }).click();
  // Bass is a fresh lane now: the usual warm-up offer, then the message when it begins.
  await expect(page.getByTestId('placement-lane')).toContainText('Bass clef');
  await page.getByTestId('placement-skip').click();
  // Up before the first question can be answered, with a note icon (not the lock), and told once per clef per mode.
  const toast = page.locator('.toast', { hasText: 'Bass clef notes are joining in!' });
  await expect(toast).toBeVisible();
  await expect(toast.locator('.icon--note')).toHaveCount(1);
  await expect(toast.locator('.icon--lock')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('nrp:v1:settings')!).clefsSeen)).toEqual(['name:bass']);
  await expect(page.locator('.toast')).toHaveCount(0, { timeout: 6000 });
  await page.getByRole('button', { name: 'Stop and go home' }).click();
  await page.getByRole('button', { name: /Start/ }).click();
  await skipPlacement(page);
  await expect(page.locator('.pad__key:not([disabled])').first()).toBeVisible();
  await expect(page.locator('.toast', { hasText: 'joining in' })).toHaveCount(0);
  await expect(page.locator('.toast--silver, .toast--gold')).toHaveCount(0);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/bass-joins.png` });
});

test('with fewer than five treble silvers, bass keeps waiting', async ({ page }) => {
  await seedTrebleSilver(page, ['C4', 'E4', 'D4']);
  await page.goto('/');
  await page.getByRole('button', { name: /Start/ }).click();
  await expect(page.getByTestId('placement-offer')).toHaveCount(0);
  expect(await answerNext(page)).toBe('treble');
  await expect(page.locator('.toast')).toHaveCount(0);
});
