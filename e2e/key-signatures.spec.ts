import { type Page, expect, test } from '@playwright/test';
import { skipPlacement } from './skipPlacement';

// Key Signatures: a signature on the staff, answered with the letter pad and its ♯/♭ keys.

/** Sharps (+) or flats (-) of each key; the order sharps and flats are added in. */
const COUNT: Record<string, number> = { G: 1, D: 2, A: 3, E: 4, F: -1, Bb: -2, Eb: -3, Ab: -4, C: 0 };
const SHARPS = 'FCGDAEB';
const FLATS = 'BEADGCF';

/** What an item id like `ks:treble:G` (name) or `ks:treble:G:F` (note in a key) is answered with. */
function answerOf(id: string): string {
  const [, , key, letter] = id.split(':') as [string, string, string, string?];
  if (!letter) return key;
  const n = COUNT[key]!;
  const altered = n > 0 ? SHARPS.slice(0, n) : FLATS.slice(0, -n);
  return altered.includes(letter) ? `${letter}${n > 0 ? '#' : 'b'}` : letter;
}

async function tapAnswer(page: Page, answer: string) {
  if (answer.endsWith('#')) await page.locator('[data-modifier="sharp"]').click();
  if (answer.endsWith('b')) await page.locator('[data-modifier="flat"]').click();
  await page.locator(`.pad [data-answer="${answer[0]}"]`).click();
}

const itemId = async (page: Page) => (await page.getByTestId('ks-question').getAttribute('data-item'))!;

async function start(page: Page) {
  await page.goto('/');
  await page.getByRole('radio', { name: /Key Signatures/ }).click();
  await page.getByRole('button', { name: /Start/ }).click();
  await skipPlacement(page);
  await expect(page.locator('.pad__key:not([disabled])').first()).toBeVisible();
}

test('name the key: a signature on the staff, the ♯/♭ pad is always there, the right key is right', async ({ page }) => {
  await start(page);
  await expect(page.locator('[data-modifier="sharp"]')).toBeVisible(); // present on every question, so it says nothing
  await expect(page.locator('.staff--keysig')).toBeVisible();
  const id = await itemId(page);
  expect(id).toMatch(/^ks:(treble|bass):[A-G][b#]?$/);
  // The staff does not say the key before it is answered.
  await expect(page.locator('.staff--keysig text')).toHaveCount(0);
  await tapAnswer(page, answerOf(id));
  await expect(page.locator('.pad__key--right').first()).toBeVisible();
  await expect(page.locator('.staff--keysig text')).toHaveCount(1); // the key's name shows only now
});

test('a wrong answer explains with the teaching rule, after the answer only', async ({ page }) => {
  await start(page);
  await expect(page.getByText(/last sharp|second-to-last flat/)).toHaveCount(0);
  await page.locator('.pad [data-answer="?"]').click();
  await expect(page.getByText(/last sharp|second-to-last flat|One flat is always F major|No sharps and no flats/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Got it/ })).toBeVisible();
});

test('read a note in a key: F in G major is F♯', async ({ page }) => {
  await page.addInitScript(() => {
    const it = { unlocked: true, m: 4, s: 720, n: 8, c: 8, last: Date.now(), rt: 1500, best: 1, silverDay: 0 };
    const open = { unlocked: true, m: 0, s: 6, n: 0, c: 0, last: 0, rt: 0, best: 0, silverDay: -1 };
    const items: Record<string, unknown> = {};
    for (const k of ['G', 'F', 'D', 'Bb', 'C', 'A', 'Eb', 'E', 'Ab']) items[`ks:treble:${k}`] = it;
    items['ks:treble:G:F'] = open;
    items['ks:treble:G:C'] = open;
    if (!localStorage.getItem('nrp:v1:state:keysig')) {
      localStorage.setItem('nrp:v1:state:keysig', JSON.stringify({ version: 1, items, rtBaseline: 1500, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
    }
  });
  await start(page);
  // The engine asks the strong keys too: say "?" until a note in a key comes up.
  for (let i = 0; i < 40 && (await itemId(page)).split(':').length < 4; i++) {
    await page.locator('.pad [data-answer="?"]').click();
    await page.getByRole('button', { name: /Got it/ }).click();
    await expect(page.locator('.pad__key:not([disabled])').first()).toBeVisible();
  }
  const id = await itemId(page);
  expect(id.split(':').length).toBe(4);
  await expect(page.locator('.staff--keysig path.staff__note')).toHaveCount(1);
  await tapAnswer(page, answerOf(id));
  await expect(page.locator('.pad__key--right').first()).toBeVisible();
});
