import { type Page, expect, test } from '@playwright/test';
import { gameTile, openGame } from './support/menu';

// Songs (#51): a reward screen. Needs Name It progress, so these tests seed a made-up Name It model.

async function seed(page: Page, silver: string[], muted = false) {
  await page.addInitScript(
    ([ids, mute]) => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      const rec = { unlocked: true, m: 2, s: 80, n: 8, c: 8, last: Date.now() - 3_600_000, rt: 1500, best: 1, silverDay: 1 };
      const items = Object.fromEntries((ids as string[]).map((id) => [`name:treble:${id}`, rec]));
      localStorage.setItem('nrp:v1:state', JSON.stringify({ version: 1, items, rtBaseline: 1500, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
      localStorage.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble'], muted: mute }));
    },
    [silver, muted] as const,
  );
}

const song = (page: Page, id: string) => page.locator(`.song-card[data-song="${id}"]`);

test('a new profile sees every song locked, with the notes each one needs', async ({ page }) => {
  await page.goto('/');
  await expect(gameTile(page, 'songs')).not.toContainText('new song');
  await openGame(page, 'songs');
  await expect(page.getByTestId('songs-count')).toContainText('0 of');
  await expect(song(page, 'hot-cross-buns')).toHaveAttribute('data-locked', 'true');
  await expect(song(page, 'hot-cross-buns')).toContainText('Learn C, E and D in Name It to unlock');
  await expect(page.locator('button.song-card')).toHaveCount(0);
});

test('mastering notes unlocks a song once; it opens and its cursor follows the music', async ({ page }) => {
  await seed(page, ['C4', 'E4', 'D4']);
  await page.goto('/');
  // The new menu says it on the Songs tile: a badge and "2 new songs!" (the old menu had a banner).
  await expect(gameTile(page, 'songs')).toContainText('2 new songs!');
  await page.reload(); // told once: not again
  await expect(gameTile(page, 'songs')).not.toContainText('new song');
  await expect(gameTile(page, 'songs')).toContainText('2 of 18 open');

  await openGame(page, 'songs');
  await expect(song(page, 'hot-cross-buns')).toHaveClass(/song-card--open/);
  await expect(song(page, 'twinkle')).toHaveAttribute('data-locked', 'true');
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/library.png` });
  await song(page, 'hot-cross-buns').click();

  await expect(page.locator('.staff-seq__group')).toHaveCount(17);
  await expect(page.locator('.staff-seq__group--cursor')).toHaveCount(0);
  await page.getByTestId('song-play').click();
  await expect(page.getByTestId('song-play')).toContainText('Stop');
  await expect(page.locator('.staff-seq__group--cursor')).toHaveCount(1);
  await expect(page.locator('.staff-seq__group--cursor')).not.toHaveAttribute('data-index', '0', { timeout: 8000 });
  await page.getByTestId('song-play').click();
  await expect(page.getByTestId('song-play')).toContainText('Listen');
  await expect(page.locator('.staff-seq__group--cursor')).toHaveCount(0);
});

test('tempo and accompaniment are choices on the listening screen', async ({ page }) => {
  await seed(page, ['C4', 'E4', 'D4']);
  await page.goto('/');
  await openGame(page, 'songs');
  await song(page, 'hot-cross-buns').click();
  await expect(page.getByTestId('song-accompaniment')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('song-accompaniment').click();
  await expect(page.getByTestId('song-accompaniment')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('[data-tempo="slow"]').click();
  await expect(page.locator('[data-tempo="slow"]')).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/song.png` : undefined });
});

test('with sound off the listening screen says so', async ({ page }) => {
  await seed(page, ['C4', 'E4', 'D4'], true);
  await page.goto('/');
  await openGame(page, 'songs');
  await song(page, 'hot-cross-buns').click();
  await page.getByTestId('song-play').click();
  await expect(page.getByTestId('song-status')).toContainText('Sound is off');
});
