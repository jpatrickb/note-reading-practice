import { type Page, expect, test } from '@playwright/test';
import { skipPlacement } from './skipPlacement';

// Snowman Chords: spell a triad on the pad, build one on the staff by touch, and a wrong build reveals the answer.

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const up = (root: string, n: number) => LETTERS[(LETTERS.indexOf(root) + n) % 7]!;
// Treble roots sit on C4..B4: position of root R is index(R) - 2 (E4 is position 0).
const treblePos = (root: string) => LETTERS.indexOf(root) - 2;

async function start(page: Page, clef: 'Treble' | 'Bass' = 'Treble') {
  await page.goto('/');
  await page.locator('.mode-card[data-mode="snow"]').click();
  await page.getByRole('button', { name: clef, exact: true }).click();
  await page.getByRole('button', { name: /Start/ }).click();
  await skipPlacement(page);
}

async function question(page: Page): Promise<{ id: string; lane: string; root: string }> {
  const q = page.getByTestId('snow-question');
  await expect(q).toBeVisible();
  const id = (await q.getAttribute('data-item'))!;
  const [, lane, root] = id.split(':') as [string, string, string];
  return { id, lane, root };
}

test('Snowman Chords is under Alphabet & theory', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.mode-card[data-mode="snow"]')).toContainText('Snowman Chords');
});

test('spell a snowman: two letters, then the chord and a drawn snowman (no sound-check needed)', async ({ page }) => {
  let q = await (async () => {
    await start(page);
    return question(page);
  })();
  // Find a spelling question (the session mixes lanes).
  for (let i = 0; i < 20 && q.lane !== 'spell'; i++) {
    await page.locator('[data-answer="?"]:visible').first().click();
    await page.getByTestId('continue').click();
    q = await question(page);
  }
  expect(q.lane).toBe('spell');
  await page.locator(`.pad [data-answer="${up(q.root, 2)}"]`).click();
  await expect(page.locator('.praise')).toHaveCount(0); // one answer, after the second letter
  await page.locator(`.pad [data-answer="${up(q.root, 4)}"]`).click();
  await expect(page.locator('.praise')).toBeVisible();
  await expect(page.locator('.snow-reveal svg')).toBeVisible();
});

test('a right spelling stays on screen while the broken chord is still sounding, then moves on', async ({ page }) => {
  test.setTimeout(60_000);
  await start(page);
  let q = await question(page);
  for (let i = 0; i < 20 && q.lane !== 'spell'; i++) {
    await page.locator('[data-answer="?"]:visible').first().click();
    await page.getByTestId('continue').click();
    q = await question(page);
  }
  const first = q.id;
  await page.locator(`.pad [data-answer="${up(q.root, 2)}"]`).click();
  await page.locator(`.pad [data-answer="${up(q.root, 4)}"]`).click();
  await expect(page.locator('.praise')).toBeVisible();
  // The block chord plus the broken chord last about 1.8 s; the old 1.4 s pace would have moved on by now.
  await page.waitForTimeout(1500);
  await expect(page.locator('.praise')).toBeVisible();
  await expect(page.getByTestId('snow-question')).toHaveAttribute('data-item', first);
  await expect(page.locator('.praise')).toHaveCount(0, { timeout: 10_000 });
});

/** Skip ahead with "?" until a treble build question is showing (the session mixes lanes, so never assume one). */
async function untilBuild(page: Page, after?: string): Promise<{ id: string; lane: string; root: string }> {
  if (after) await expect(page.getByTestId('snow-question')).not.toHaveAttribute('data-item', after, { timeout: 5000 });
  for (let i = 0; i < 30; i++) {
    const q = await question(page);
    if (q.lane === 'treble') {
      await expect(page.locator('.staff-input__slider[aria-disabled="false"]')).toBeVisible();
      return q;
    }
    await page.locator('[data-answer="?"]:visible').first().click();
    await page.getByTestId('continue').click();
    await expect(page.getByTestId('snow-question')).not.toHaveAttribute('data-item', q.id);
  }
  throw new Error('no treble build question came up');
}

test('build a snowman by touch; a wrong build shows the right notes beside it and waits', async ({ page }) => {
  test.setTimeout(90_000);
  await start(page);
  const tap = (pos: number) => page.locator(`.staff-input .staff-input__hit[data-pos="${pos}"]`).click();
  const q = await untilBuild(page);
  const root = treblePos(q.root);
  await tap(root + 2);
  await tap(root + 4);
  await expect(page.locator('.praise')).toBeVisible();
  await expect(page.locator('[data-mark="right"]')).toHaveCount(2);

  // The next build question: build it wrong (one step down from each right spot).
  const q2 = await untilBuild(page, q.id);
  const r2 = treblePos(q2.root);
  await tap(r2 + 1);
  await tap(r2 + 3);
  await expect(page.getByTestId('continue')).toBeVisible();
  await expect(page.locator('[data-reveal]')).toHaveCount(2);
  await expect(page.locator('[data-mark="wrong"]')).toHaveCount(2);
  await expect(page.locator('.hint')).toContainText('Skip a letter');
});

test('after a wrong spelling the pad and the whole answer fit without scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await start(page);
  for (let i = 0; i < 30; i++) {
    const q = await question(page);
    if (q.lane === 'spell') break;
    await page.locator('[data-answer="?"]:visible').first().click();
    await page.getByTestId('continue').click();
    await expect(page.getByTestId('snow-question')).not.toHaveAttribute('data-item', q.id);
  }
  const q = await question(page);
  const wrong = up(q.root, 2) === 'C' ? 'D' : 'C';
  await page.locator(`.pad [data-answer="${wrong}"]`).click();
  await page.locator(`.pad [data-answer="${wrong}"]`).click();
  await expect(page.getByTestId('continue')).toBeVisible();
  const fits = await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1);
  expect(fits).toBe(true);
});
