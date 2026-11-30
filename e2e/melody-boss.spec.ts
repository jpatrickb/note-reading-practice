import { type Page, expect, test } from '@playwright/test';

// Melody Boss: read a phrase, play it on the piano, hear it come alive. Needs Name It progress, so these
// tests seed a made-up Name It learner model with silver treble notes (as the Word Decoder tests do).

// The keyboard scrolls smoothly; reduced motion makes it instant so a click hits the key it targeted (#95).
test.use({ reducedMotion: 'reduce' });

const SILVER_TREBLE = ['G4', 'C4', 'A4', 'F4', 'E4', 'B4', 'D4', 'C5', 'D5'];
const card = (page: Page, mode: string) => page.locator(`.mode-card[data-mode="${mode}"]`);
const key = (page: Page, note: string) => page.locator(`.piano [data-note="${note}"]`);

async function seed(page: Page, silver: string[]) {
  await page.addInitScript((ids) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    const rec = { unlocked: true, m: 2, s: 80, n: 8, c: 8, last: Date.now() - 3_600_000, rt: 1500, best: 1, silverDay: 1 };
    const items = Object.fromEntries(ids.map((id) => [`name:treble:${id}`, rec]));
    localStorage.setItem('nrp:v1:state', JSON.stringify({ version: 1, items, rtBaseline: 1500, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
    localStorage.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble'], muted: true, mode: 'melody' }));
  }, silver);
}

async function start(page: Page) {
  await page.goto('/');
  await card(page, 'melody').click();
  await page.getByRole('button', { name: /Start/ }).click();
  await expect(page.getByTestId('mb-question')).toBeVisible();
}

async function pitches(page: Page): Promise<string[]> {
  await expect(page.locator('.piano__key[aria-disabled="true"]')).toHaveCount(0);
  const id = (await page.getByTestId('mb-question').getAttribute('data-item'))!;
  return id.split(':')[2]!.split('-');
}

test('is locked with a reason until Name It has silver notes', async ({ page }) => {
  await page.goto('/');
  await expect(card(page, 'melody')).toContainText('Name It');
  await expect(card(page, 'melody')).toHaveAttribute('aria-disabled', 'true');
});

test('is offered once there are silver notes', async ({ page }) => {
  await seed(page, SILVER_TREBLE);
  await page.goto('/');
  await expect(card(page, 'melody')).not.toHaveAttribute('aria-disabled', 'true');
  await expect(card(page, 'melody')).toContainText('Read a tune, make music');
});

test('a clean phrase: the cursor follows the taps, then the tune comes alive', async ({ page }, info) => {
  await seed(page, SILVER_TREBLE);
  await start(page);
  const notes = await pitches(page);
  await expect(page.locator('.piano__label')).toHaveCount(0);
  await expect(page.locator('.staff-seq__label')).toHaveCount(0);
  if (info.project.name === 'desktop-chromium') await page.screenshot({ path: process.env.MB_SHOTS ? `${process.env.MB_SHOTS}/question.png` : undefined });
  for (let i = 0; i < notes.length; i++) {
    await expect(page.locator('.staff-seq__group--cursor')).toHaveAttribute('data-index', String(i));
    await key(page, notes[i]!).click();
  }
  // A right phrase is rewarded: it can be played again, and nothing asks "Got it".
  await expect(page.getByTestId('mb-replay')).toBeVisible();
  await expect(page.getByTestId('continue')).toHaveCount(0);
  if (info.project.name === 'desktop-chromium') await page.screenshot({ path: process.env.MB_SHOTS ? `${process.env.MB_SHOTS}/alive.png` : undefined });
});

for (const [w, h] of [[1280, 720], [1180, 820], [390, 844], [360, 640]] as const) {
  test(`the question fits the screen without scrolling at ${w}x${h}, and the first tap does not move the page`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await seed(page, SILVER_TREBLE);
    await start(page);
    const notes = await pitches(page);
    const fits = () => page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1);
    expect(await fits()).toBe(true);
    const staff = await page.locator('.staff--seq').boundingBox();
    const card = await page.locator('.mb-card').boundingBox();
    expect(staff!.width).toBeGreaterThan(0.85 * card!.width);
    await key(page, notes[0]!).click();
    expect(await page.evaluate(() => scrollY)).toBe(0);
    expect(await fits()).toBe(true);
  });
}

test('a phrase with a miss: the note is marked, the cursor goes on, and it plays plainly with a hint', async ({ page }, info) => {
  await seed(page, SILVER_TREBLE);
  await start(page);
  const notes = await pitches(page);
  const wrong = notes[0] === 'D4' ? 'C4' : 'D4';
  await key(page, wrong).click();
  await expect(page.locator('.staff-seq__group--cursor')).toHaveAttribute('data-index', '1');
  await expect(page.locator('.staff-seq__label')).toHaveCount(1);
  if (info.project.name === 'desktop-chromium') await page.screenshot({ path: process.env.MB_SHOTS ? `${process.env.MB_SHOTS}/miss.png` : undefined });
  for (const n of notes.slice(1)) await key(page, n).click();
  await expect(page.getByTestId('continue')).toBeVisible();
  await expect(page.locator('.hint')).toContainText("Here's how it goes");
});

test('"?" shows the tune and waits for Got it', async ({ page }) => {
  await seed(page, SILVER_TREBLE);
  await start(page);
  await pitches(page);
  await page.locator('[data-answer="?"]').click();
  await expect(page.getByTestId('continue')).toBeVisible();
});
