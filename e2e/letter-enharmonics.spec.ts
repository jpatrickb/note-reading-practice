import { expect, test } from '@playwright/test';
import { skipPlacement } from './skipPlacement';

// Letter Math "another name for C♯?": the A–G pad with ♯/♭, the same name is gently wrong.

const OTHER: Record<string, [string, string]> = { 'F#': ['flat', 'G'], Bb: ['sharp', 'A'], 'C#': ['flat', 'D'] };

test('another name for a black key: the pad takes sharp/flat, the same name is gently wrong', async ({ page }) => {
  await page.addInitScript(() => {
    const it = { unlocked: true, m: 0, s: 6, n: 0, c: 0, last: 0, rt: 0, best: 0, silverDay: -1 };
    if (!localStorage.getItem('nrp:v1:state:letters')) {
      localStorage.setItem(
        'nrp:v1:state:letters',
        JSON.stringify({ version: 1, items: { 'lm:enh:F#': it, 'lm:enh:Bb': it, 'lm:enh:C#': it }, rtBaseline: 0, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }),
      );
    }
  });
  await page.goto('/');
  await page.getByRole('radio', { name: /Letter Math/ }).click();
  await page.getByRole('button', { name: /Start/ }).click();
  await skipPlacement(page);
  await expect(page.locator('.pad__key:not([disabled])').first()).toBeVisible();
  // The engine also opens the first few ordinary questions; skip past them with "?" to reach an enharmonic one.
  const toEnharmonic = async () => {
    for (let i = 0; i < 12 && !(await itemId()).startsWith('lm:enh:'); i++) {
      await page.locator('.pad [data-answer="?"]').click();
      await page.getByRole('button', { name: /Got it/ }).click();
      await expect(page.locator('.pad__key:not([disabled])').first()).toBeVisible();
    }
  };
  const itemId = async () => (await page.getByTestId('lm-question').getAttribute('data-item'))!;
  await toEnharmonic();
  const name = (await itemId()).split(':')[2]!;
  await expect(page.locator('[data-modifier="sharp"]')).toBeVisible();
  // Giving back the written spelling is wrong, and the feedback says so kindly.
  await page.locator(`[data-modifier="${name.endsWith('#') ? 'sharp' : 'flat'}"]`).click();
  await page.locator(`.pad [data-answer="${name[0]}"]`).click();
  await expect(page.getByText(/is the name I gave you/)).toBeVisible();
  await page.getByRole('button', { name: /Got it/ }).click();
  // The other spelling is right.
  await expect(page.locator('.pad__key:not([disabled])').first()).toBeVisible();
  await expect(page.getByText(/is the name I gave you/)).toHaveCount(0);
  await toEnharmonic();
  const next = (await itemId()).split(':')[2]!;
  const [mod, letter] = OTHER[next]!;
  await page.locator(`[data-modifier="${mod}"]`).click();
  await page.locator(`.pad [data-answer="${letter}"]`).click();
  await expect(page.locator('.pad__key--right').first()).toBeVisible();
});
