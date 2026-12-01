import { type Page, expect, test } from '@playwright/test';
import { skipPlacement } from './skipPlacement';
import { budget } from './support/budget';

// Echo: hear a reference note, then find the second note on the piano (relative pitch only).

test.use({ reducedMotion: 'reduce' });

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const STEPS: Record<string, number> = { stepUp: 1, stepDown: -1, skipUp: 2, skipDown: -2, fifthUp: 4, fifthDown: -4, octaveUp: 7, octaveDown: -7 };
/** The target key of an item id like echo:skipUp:G (the reference is in octave 4). */
function targetOf(id: string): string {
  const [, rung, letter] = id.split(':');
  const d = 4 * 7 + LETTERS.indexOf(letter!) + STEPS[rung!]!;
  return `${LETTERS[((d % 7) + 7) % 7]}${Math.floor(d / 7)}`;
}

const key = (page: Page, note: string) => page.locator('.piano').locator(`[data-note="${note}"]`);

async function start(page: Page, muted = false) {
  await page.addInitScript((m) => localStorage.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble'], muted: m })), muted);
  await page.goto('/');
  await page.getByRole('radio', { name: /Echo/ }).click();
  await page.getByRole('button', { name: /Start/ }).click();
  await skipPlacement(page);
}

async function itemId(page: Page): Promise<string> {
  await expect(page.locator('.piano__key[aria-disabled="true"]')).toHaveCount(0);
  return (await page.getByTestId('echo-question').getAttribute('data-item'))!;
}

test('the home screen offers Echo under Listen', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Listen' })).toBeVisible();
  await expect(page.locator('.mode-card[data-mode="echo"]')).toContainText('Hear a note, find the next one');
});

test('a perfect session; the reference is named and glows before every answer', async ({ page }) => {
  test.setTimeout(budget(90_000));
  await start(page);
  for (let i = 0; i < 20; i++) {
    const id = await itemId(page);
    const letter = id.split(':')[2]!;
    await expect(page.getByTestId('echo-question')).toContainText(`This is ${letter}`);
    await expect(page.locator('.piano__key--glow')).toHaveCount(1);
    await expect(page.locator('.piano__key--glow')).toHaveAttribute('data-note', `${letter}4`);
    await key(page, targetOf(id)).click();
  }
  await expect(page.getByTestId('score')).toHaveText('20 of 20 right', { timeout: 8000 });
});

test('"Hear it again" replays without answering', async ({ page }) => {
  await start(page);
  const id = await itemId(page);
  await page.getByTestId('echo-replay').click();
  await page.getByTestId('echo-replay').click();
  await expect(page.getByTestId('continue')).toHaveCount(0);
  expect(await itemId(page)).toBe(id);
});

test('a wrong key says how far off it was, kindly, and waits', async ({ page }) => {
  await start(page);
  const id = await itemId(page);
  const target = targetOf(id);
  const wrong = ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4'].find((n) => n !== target && n !== `${id.split(':')[2]}4`)!;
  await key(page, wrong).click();
  await expect(page.locator('.hint__lead')).toContainText(/white keys? too (high|low)/);
  await expect(page.getByTestId('continue')).toBeVisible();
});

test('with sound off, Echo says it needs sound and nothing can be answered', async ({ page }) => {
  await start(page, true);
  await expect(page.getByTestId('echo-status')).toContainText('Echo needs sound');
  await expect(page.locator('.echo__idk')).toBeDisabled();
  await page.getByRole('button', { name: 'Turn sound on' }).click();
  await expect(page.getByTestId('echo-status')).not.toContainText('needs sound');
  await expect(page.locator('.echo__idk')).toBeEnabled();
});
