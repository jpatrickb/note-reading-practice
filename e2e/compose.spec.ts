import { type Page, expect, test } from '@playwright/test';
import { budget } from './support/budget';

// Compose sandbox: write a tune with the notes you have mastered, play it, keep it, share it.

const SHOTS = process.env.COMPOSE_SHOTS;

/** Name It notes at silver (made up). Only set once, so a reload keeps whatever the page saved. */
async function seed(page: Page, silver: string[]) {
  await page.addInitScript((ids) => {
    if (localStorage.getItem('nrp:v1:state')) return;
    const items: Record<string, unknown> = {};
    for (const id of ids) items[`name:treble:${id}`] = { unlocked: true, best: 1, m: 0, n: 6, c: 6, last: 0, rt: 0, s: 6, silverDay: 0 };
    localStorage.setItem('nrp:v1:state', JSON.stringify({ version: 1, items, rtBaseline: 0, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
  }, silver);
}
const open = async (page: Page) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Compose/ }).click();
};
/**
 * Tap a note the way a child does: on its ghost when it is open (taps pick the nearest ghost, #134), else along its
 * line or space at the right-hand end, away from every ghost (a locked position, or a note on another page).
 */
async function tapNote(page: Page, id: string) {
  const hit = page.locator(`.staff-input__hit[data-note="${id}"]`);
  const pos = await hit.getAttribute('data-pos');
  const head = page.locator(`.staff-input__open[data-pos="${pos}"] .staff-input__open-head`);
  if (await head.count()) await head.click({ force: true });
  else {
    const box = (await hit.boundingBox())!;
    await page.mouse.click(box.x + box.width - 3, box.y + box.height / 2);
  }
}
const noteCount = (page: Page) => page.locator('[data-testid="compose-song"] .staff-seq__group');

test('with nothing mastered, Compose explains how to open it', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('compose-empty')).toContainText('Earn a silver note in Name It');
});

test('only mastered notes can be placed; the others say what to learn', async ({ page }) => {
  await seed(page, ['C4', 'D4', 'E4', 'F4', 'G4']);
  await open(page);
  await tapNote(page, 'E4');
  await expect(noteCount(page)).toHaveCount(1);
  await tapNote(page, 'A4');
  await expect(page.getByTestId('compose-hint')).toHaveText('Learn A in Name It to use it here.');
  await expect(noteCount(page)).toHaveCount(1);
  await expect(page.locator('.staff-input__open')).toHaveCount(5);
  await expect(page.getByTestId('compose-how')).toHaveText('Keep adding notes, or tap one below to change it');
});

test('compose, edit, play, save, reload, share and open the link', async ({ page, browser }) => {
  test.setTimeout(budget(60_000));
  await seed(page, ['C4', 'D4', 'E4', 'F4', 'G4']);
  await open(page);
  for (const n of ['C4', 'E4', 'G4']) await tapNote(page, n);
  await page.getByTestId('compose-length').getByText('Half').click();
  await tapNote(page, 'E4');
  await expect(noteCount(page)).toHaveCount(5);

  // Select a note, make it lower, delete it, undo.
  await noteCount(page).nth(1).locator('.staff__note').click({ force: true });
  await expect(page.getByTestId('compose-delete')).toBeEnabled();
  await page.getByTestId('compose-down').click();
  await expect(noteCount(page).nth(1)).toHaveAttribute('data-note', 'D4');
  await page.getByTestId('compose-delete').click();
  await expect(noteCount(page)).toHaveCount(3);
  await page.getByTestId('compose-undo').click();
  await expect(noteCount(page)).toHaveCount(5);

  // Play follows with a cursor, and Stop works.
  await page.getByTestId('compose-tempo').getByText('Slow').click();
  await page.getByTestId('compose-play').click();
  await expect(page.getByTestId('compose-play')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.staff-seq__cursor')).toBeVisible();
  await page.getByTestId('compose-play').click();
  await expect(page.getByTestId('compose-play')).toHaveAttribute('aria-pressed', 'false');

  if (SHOTS) await page.screenshot({ path: `${SHOTS}/compose-${page.viewportSize()!.width}.png` });

  // Save, reload, open from My tunes.
  await page.getByTestId('compose-save').click();
  await expect(page.getByTestId('compose-hint')).toContainText('Saved');
  await page.reload();
  await page.getByRole('button', { name: /Compose/ }).click();
  await page.getByTestId('compose-tunes').click();
  await expect(page.getByTestId('compose-saved')).toHaveCount(1);
  await page.getByTestId('compose-open').click();
  await expect(noteCount(page)).toHaveCount(5);

  // Share: the link opens a read-only player, in a fresh browser with no progress.
  await page.getByTestId('compose-share').click();
  const link = await page.getByTestId('compose-link').inputValue();
  expect(link).toContain('#tune=');
  const other = await browser.newContext();
  const friend = await other.newPage();
  await friend.goto(link);
  await expect(friend.getByText('A tune to play')).toBeVisible();
  await expect(friend.locator('[data-testid="compose-song"] .staff-seq__group')).toHaveCount(5);
  await expect(friend.getByTestId('compose-input')).toHaveCount(0);
  await friend.getByTestId('compose-play').click();
  await expect(friend.getByTestId('compose-play')).toHaveAttribute('aria-pressed', 'true');
  await other.close();
});

test('a broken saved tune and a broken link fail closed', async ({ page }) => {
  await seed(page, ['C4', 'D4']);
  await page.addInitScript(() => localStorage.setItem('nrp:v1:compose', '{oops'));
  await page.goto('/#tune=treble_4/4_80_Z9q');
  await expect(page.getByRole('heading', { name: 'Note Reader' })).toBeVisible();
  await page.getByRole('button', { name: /Compose/ }).click();
  await page.getByTestId('compose-tunes').click();
  await expect(page.getByTestId('compose-saved')).toHaveCount(0);
});

test('targets are big enough and the page needs no scrolling', async ({ page }) => {
  await seed(page, ['C4', 'D4', 'E4', 'F4', 'G4']);
  await open(page);
  for (const n of ['C4', 'D4', 'E4', 'F4']) await tapNote(page, n);
  // One atomic read in the page: a locator per button is a round trip each, and any re-render between
  // them left a handle waiting on a detached node (a 30 s timeout on a loaded iPad WebKit runner).
  const small = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.compose button')]
      .filter((b) => b.getClientRects().length > 0 && getComputedStyle(b).visibility !== 'hidden')
      .map((b) => ({ text: b.innerText, h: b.getBoundingClientRect().height }))
      .filter((b) => b.h < 44),
  );
  expect(small, 'buttons under 44px tall').toEqual([]);
  const size = page.viewportSize()!;
  if (size.width >= 800) expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(1);
});

test('eighth notes: pick Eighth, notes beam in pairs and the bar still fills', async ({ page }) => {
  await seed(page, ['C4', 'D4', 'E4', 'F4', 'G4']);
  await open(page);
  await page.getByTestId('compose-length').getByText('Eighth').click();
  for (const n of ['C4', 'D4', 'E4', 'F4']) await tapNote(page, n);
  await expect(noteCount(page)).toHaveCount(4);
  // Two pairs joined by beams inside the song staff; no flags.
  await expect(page.locator('[data-testid="compose-song"] polygon.staff-seq__beam')).not.toHaveCount(0);
  await expect(page.locator('[data-testid="compose-song"] .staff-seq__flag')).toHaveCount(0);
  // Two beats of eighths, then a whole note: it crosses the bar line, so it is drawn as two tied halves.
  await page.getByTestId('compose-length').getByText('Whole').click();
  await tapNote(page, 'G4');
  await expect(page.locator('[data-testid="compose-song"] path.staff-seq__tie')).toHaveCount(1);
  // The length buttons and the page fit without sideways scroll.
  const seg = page.getByTestId('compose-length');
  expect(await seg.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});
