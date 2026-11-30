import { type Page, expect, test } from '@playwright/test';
import { skipPlacement } from './skipPlacement';
import { budget } from './support/budget';

// Step or Skip: two notes on a staff, named 2nd to 8th on a seven-button pad.

/** Wait for an answerable question; the answer is the interval size in the item id ("ss:treble:up3"). */
async function nextQuestion(page: Page): Promise<{ id: string; answer: string }> {
  await expect(page.locator('.pad__key:not([disabled])').first()).toBeVisible();
  const id = (await page.getByTestId('ss-question').getAttribute('data-item'))!;
  return { id, answer: id.slice(-1) };
}

const tap = (page: Page, answer: string) => page.locator(`[data-answer="${answer}"]`).click();

/** Silver needs a reaction time near the kid's own baseline: make app time move only on a click. */
async function steadyReactionTime(page: Page) {
  await page.addInitScript(() => {
    let t = Date.now();
    Date.now = () => t;
    document.addEventListener('click', () => (t += 800), true);
  });
}

async function start(page: Page) {
  await page.goto('/');
  await page.getByRole('radio', { name: /Step or Skip/ }).click();
  await page.getByRole('button', { name: /Start/ }).click();
  await skipPlacement(page);
}

test('shows two notes and all seven answers from the first question, with nothing named or sounding yet', async ({ page }) => {
  await start(page);
  await nextQuestion(page);
  await expect(page.locator('.pad__key[data-answer]:not(.pad__idk)')).toHaveCount(7);
  await expect(page.locator('.pad__key:not(.pad__idk)')).toHaveText(['2nd', '3rd', '4th', '5th', '6th', '7th', '8th']);
  await expect(page.locator('svg.staff--seq .staff__note')).toHaveCount(2);
  // Letters and "Hear again" only exist after the answer.
  await expect(page.locator('svg.staff--seq .staff__label')).toHaveCount(0);
  await expect(page.getByTestId('ss-hear')).toHaveCount(0);
  // Every pad button is a comfortable touch target.
  for (const b of await page.locator('.pad__key').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test('a perfect session ends with 20 of 20 right', async ({ page }) => {
  test.setTimeout(budget(90_000));
  await steadyReactionTime(page);
  await start(page);
  for (let i = 0; i < 20; i++) await tap(page, (await nextQuestion(page)).answer);
  await expect(page.getByTestId('score')).toHaveText('20 of 20 right', { timeout: 5000 });
});

test('a wrong answer shows the letter walk, and "Hear again" replays without penalty', async ({ page }) => {
  await start(page);
  const q = await nextQuestion(page);
  const wrong = q.answer === '8' ? '2' : String(Number(q.answer) + 1);
  await tap(page, wrong);
  await expect(page.getByTestId('ss-walk')).toContainText(`Not a ${wrong}`);
  await expect(page.getByTestId('ss-walk')).toContainText(/[A-G] to [A-G]: .*, a (step|skip|leap), an? \d(st|nd|rd|th)\./);
  await expect(page.locator('svg.staff--seq .staff__label')).toHaveCount(2);
  await expect(page.locator(`[data-answer="${wrong}"]`)).toHaveClass(/pad__key--wrong/);
  await expect(page.getByTestId('ss-hear')).toBeVisible();
  await page.getByTestId('ss-hear').click();
  await expect(page.getByTestId('continue')).toBeVisible();
  await page.getByTestId('continue').click();
  await nextQuestion(page);
});

test('the first questions do not all share one answer', async ({ page }) => {
  await start(page);
  const answers: string[] = [];
  for (let i = 0; i < 8; i++) {
    const { answer } = await nextQuestion(page);
    answers.push(answer);
    await tap(page, answer);
  }
  const most = Math.max(...answers.map((a) => answers.filter((x) => x === a).length));
  expect(most, answers.join('')).toBeLessThanOrEqual(4);
});
