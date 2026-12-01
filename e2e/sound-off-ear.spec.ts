import { type Page, expect, test } from '@playwright/test';
import { skipPlacement } from './skipPlacement';

// One rule for every by-ear lane: a session started with the sound off leaves the ear lanes out; if the sound goes off
// while an ear question is up, it cannot be answered blind but can always be left (no score), and the rest of the session
// has no ear questions. Echo is ear all the way: it keeps its message and can be left through the X.

const NATURAL = ['C', 'G', 'F', 'A', 'D', 'E', 'B'];
const SNOW_IDS = [
  ...['spell', 'treble', 'bass'].flatMap((lane) => NATURAL.map((l) => `snow:${lane}:${l}`)),
  ...['C', 'G', 'D', 'F', 'A', 'E', 'B'].flatMap((l) => [`snow:quality:${l}:major`, `snow:quality:${l}:minor`]),
  ...['MMm', 'mMm', 'mmM', 'MmM', 'mMM', 'Mmm'].map((p) => `snow:hear:${p}`),
];

/** The seven spelling snowmen silver (the hear lane is offered), spelling C and G open, and one hear pattern open. */
async function seedSnow(page: Page, muted: boolean) {
  await page.addInitScript(
    ([ids, m]) => {
      if (localStorage.getItem('nrp:v1:state:snow')) return;
      const items: Record<string, unknown> = {};
      for (const id of ids!) {
        const spell = id.startsWith('snow:spell');
        const open = id === 'snow:hear:MmM' || id === 'snow:spell:C' || id === 'snow:spell:G' || id === 'snow:spell:F' || id === 'snow:spell:A' || id === 'snow:spell:D';
        items[id] = { unlocked: open, best: spell ? 1 : 0, m: spell ? 6 : 0, n: spell ? 6 : 0, c: spell ? 6 : 0, last: spell ? Date.now() : 0, rt: 1500, s: spell ? 1000 : 6, silverDay: spell ? 1 : -1 };
      }
      localStorage.setItem('nrp:v1:state:snow', JSON.stringify({ version: 1, items, rtBaseline: 1500, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
      localStorage.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble'], muted: m }));
    },
    [SNOW_IDS, muted] as const,
  );
}

async function startSnow(page: Page) {
  await page.goto('/');
  await page.locator('.mode-card[data-mode="snow"]').click();
  await page.getByRole('button', { name: 'Treble', exact: true }).click();
  await page.getByRole('button', { name: /Start/ }).click();
  await skipPlacement(page);
}

/** Everything the app saved, as one string: a muted ear question must leave it byte-identical. */
const saved = (page: Page) => page.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()));
const PRESS = ['?', '/', '1', '2', 'a', 'B', 'Backspace', 'r', 'R'];

const lane = async (page: Page) => (await page.getByTestId('snow-question').getAttribute('data-lane'))!;

test('Snowman started with the sound off never asks a hear question', async ({ page }) => {
  await seedSnow(page, true);
  await startSnow(page);
  for (let i = 0; i < 12; i++) {
    await expect(page.getByTestId('snow-question')).toBeVisible();
    expect(await lane(page)).not.toBe('hear');
    await page.locator('[data-answer="?"]:not([disabled])').first().click();
    await page.getByTestId('continue').click();
  }
});

test('Snowman: sound goes off during a hear question: no blind answer, a way out with no score, no more ear questions', async ({ page }) => {
  await seedSnow(page, false);
  await startSnow(page);
  // Answer "?" until the hear question is up.
  for (let i = 0; i < 40 && (await lane(page)) !== 'hear'; i++) {
    await page.locator('[data-answer="?"]:not([disabled])').first().click();
    await page.getByTestId('continue').click();
    await expect(page.getByTestId('snow-question')).toBeVisible();
  }
  expect(await lane(page)).toBe('hear');
  const scoredBefore = await page.getByTestId('trophy').textContent().catch(() => null);
  await page.getByRole('button', { name: 'Turn sound off' }).click();
  await expect(page.getByTestId('snow-nosound')).toBeVisible();
  await expect(page.getByTestId('hear-major')).toBeDisabled();
  await expect(page.locator('.snow-hear-pad [data-answer="?"]')).toBeDisabled();
  // Keys cannot answer it either: "?" and "/" record nothing, the saved state stays byte-identical.
  const before = await saved(page);
  for (const k of PRESS) await page.keyboard.press(k);
  await expect(page.getByTestId('continue')).toHaveCount(0);
  await expect(page.getByTestId('snow-nosound')).toBeVisible();
  expect(await saved(page)).toBe(before);
  await page.getByTestId('snow-skip-ear').click();
  await expect(page.getByTestId('snow-question')).toBeVisible();
  expect(await lane(page)).not.toBe('hear');
  expect(await page.getByTestId('trophy').textContent().catch(() => null)).toBe(scoredBefore);
  // The rest of the session has no ear questions, even with the sound back on.
  await page.getByRole('button', { name: 'Turn sound on' }).click();
  for (let i = 0; i < 10; i++) {
    expect(await lane(page)).not.toBe('hear');
    await page.locator('[data-answer="?"]:not([disabled])').first().click();
    await page.getByTestId('continue').click();
    await expect(page.getByTestId('snow-question')).toBeVisible();
  }
});

test('Echo with the sound off keeps its message and can be left through the X', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble'], muted: true })));
  await page.goto('/');
  await page.getByRole('radio', { name: /Echo/ }).click();
  await page.getByRole('button', { name: /Start/ }).click();
  await skipPlacement(page);
  await expect(page.getByTestId('echo-status')).toContainText('or the X to go back');
  const before = await saved(page);
  for (const k of PRESS) await page.keyboard.press(k);
  await expect(page.getByTestId('continue')).toHaveCount(0);
  await expect(page.getByTestId('echo-status')).toContainText('needs sound');
  expect(await saved(page)).toBe(before);
  await page.getByRole('button', { name: 'Stop and go home' }).click();
  await expect(page.getByRole('heading', { name: /What do you want to practice/ })).toBeVisible();
});
