import { type Page, expect, test } from '@playwright/test';
import { skipPlacement } from './skipPlacement';

// Black keys in Note Catcher and Find All (issue #36): seeded saves with the naturals silver and one sharp or flat
// open, so the question is known. A black key is then a real answer, with a hit area of 44px or more.

const piano = (page: Page) => page.locator('.piano');
const key = (page: Page, note: string) => piano(page).locator(`[data-note="${note}"]`);

const CATCH_NATURALS = ['G4', 'A4', 'F4', 'E4', 'B4', 'D4', 'C5', 'D5', 'E5', 'F5', 'G5', 'A5', 'C6', 'B5', 'A3', 'B3'].map((n) => `catch:treble:${n}`);
const FIND_NATURALS = 'CFEBDGA'.split('').map((l) => `find:2oct:${l}`);

/** Seed `mode`'s save: the given ids silver (but closed), `only` the one open question. */
async function seed(page: Page, mode: 'catch' | 'find', silver: readonly string[], only: string, all: readonly string[]) {
  await page.addInitScript(
    ([m, silvers, one, every]) => {
      const k = `nrp:v1:state:${m}`;
      if (localStorage.getItem(k)) return;
      const items: Record<string, unknown> = {};
      for (const id of every!) {
        const s = silvers!.includes(id);
        items[id] = { unlocked: id === one, best: s ? 1 : 0, m: s ? 6 : 0, n: s ? 6 : 0, c: s ? 6 : 0, last: s ? Date.now() : 0, rt: 1500, s: s ? 1000 : 6, silverDay: s ? 1 : -1 };
      }
      localStorage.setItem(k, JSON.stringify({ version: 1, items, rtBaseline: 1500, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
    },
    [mode, silver, only, all] as const,
  );
}

async function openMode(page: Page, name: RegExp, clef?: 'Treble') {
  await page.goto('/');
  await page.getByRole('radio', { name }).click();
  if (clef) await page.getByRole('button', { name: clef, exact: true }).click();
  await page.getByRole('button', { name: /Start/ }).click();
  await skipPlacement(page);
  await expect(page.locator('.piano__key[aria-disabled="true"]')).toHaveCount(0);
}

test.describe('Note Catcher', () => {
  const ALL = [...CATCH_NATURALS, 'catch:treble:F#4', 'catch:treble:Bb4'];

  test('B flat is answered on the A sharp key; every black key is at least 44px wide to tap; nothing gives it away', async ({ page }) => {
    await seed(page, 'catch', CATCH_NATURALS, 'catch:treble:Bb4', ALL);
    await openMode(page, /Note Catcher/, 'Treble');
    await expect(page.locator('.staff')).toHaveAttribute('data-note', 'Bb4');
    await expect(page.locator('.staff__label')).toHaveCount(0);
    const labels = await piano(page).locator('.piano__key').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
    for (const l of labels) expect(l).toMatch(/^(Piano key \d+ of \d+(, middle C)?|Black key after white key \d+)$/);
    const widths = await piano(page).locator('.piano__key--black').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
    expect(widths.length).toBe(20);
    for (const w of widths) expect(w).toBeGreaterThanOrEqual(44);
    await key(page, 'A#4').click();
    await expect(key(page, 'A#4')).toHaveAttribute('data-mark', 'right');
    await expect(page.locator('.staff__label')).toHaveText('B♭');
  });

  test('the white key of a sharp is wrong, with the sign explained kindly', async ({ page }) => {
    await seed(page, 'catch', CATCH_NATURALS, 'catch:treble:F#4', ALL);
    await openMode(page, /Note Catcher/, 'Treble');
    // The wide black hit areas cover the top of the white keys beside them (black wins); the lower part is white.
    await key(page, 'F4').click({ position: { x: 6, y: (await key(page, 'F4').boundingBox())!.height - 8 } });
    await expect(page.locator('.hint')).toContainText('Look left of the note: the ♯ raises it to a black key.');
    await expect(key(page, 'F#4')).toHaveAttribute('data-mark', 'target');
  });

  test('a black key for a white-key question is only a tip until the naturals are silver', async ({ page }) => {
    await seed(page, 'catch', [], 'catch:treble:G4', ALL);
    await openMode(page, /Note Catcher/, 'Treble');
    await key(page, 'F#4').click();
    await expect(page.getByTestId('catcher-tip')).toContainText('black key');
    await expect(page.locator('.hint')).toHaveCount(0);
  });
});

test.describe('Find All', () => {
  const ALL = [...FIND_NATURALS, 'find:2oct:F#', 'find:2oct:Bb'];

  test('"Find all the F sharps!": both black keys in the zone, by touch or mouse', async ({ page }) => {
    await seed(page, 'find', FIND_NATURALS, 'find:2oct:F#', ALL);
    await openMode(page, /Find All/);
    await expect(page.locator('.lm-prompt')).toHaveText('Find all the F♯s!');
    await expect(page.getByTestId('find-count')).toHaveText('0 of 2 found');
    for (const w of await piano(page).locator('.piano__key--black').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width))) expect(w).toBeGreaterThanOrEqual(44);
    // Black keys in the zone are tinted too (a bar on their bottoms), so the zone reads as one.
    await expect(piano(page).locator('.piano__key--black.is-zone')).toHaveCount(10);
    await key(page, 'F#3').click();
    await expect(page.getByTestId('find-count')).toHaveText('1 of 2 found');
    await key(page, 'F#4').click();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('nrp:v1:state:find')!).items['find:2oct:F#']), { timeout: 10_000 }).toMatchObject({ n: 1, c: 1 });
  });

  test('another black key ends it kindly, naming both of its names', async ({ page }) => {
    await seed(page, 'find', FIND_NATURALS, 'find:2oct:Bb', ALL);
    await openMode(page, /Find All/);
    await expect(page.locator('.lm-prompt')).toHaveText('Find all the B♭s!');
    await key(page, 'G#3').click();
    await expect(page.locator('.hint__lead')).toContainText('That key is G♯ (also called A♭). We were finding B♭s.');
    await expect(page.locator('.hint')).toContainText('B♭ and A♯ are the same keys: one key, two names.');
    await expect(key(page, 'A#3')).toHaveAttribute('data-mark', 'target');
  });
});
