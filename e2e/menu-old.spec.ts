import { type Page, expect, test } from '@playwright/test';
import { skipPlacement } from './skipPlacement';

// The OLD home menu (the mode chooser) is kept for this release as a safety net behind `?menu=old` (#146); it can be
// removed after v0.1.0. Every other spec runs on the new menu. This one keeps the old menu working until then.

const card = (page: Page, mode: string) => page.locator(`.mode-card[data-mode="${mode}"]`);

test.beforeEach(async ({ page }) => {
  // The first visit asks for the old menu; it is remembered on the device, so the later goto('/') calls keep it.
  await page.goto('/?menu=old');
  await expect(page.getByTestId('mode-chooser')).toBeVisible();
});

test('the old menu still starts a game: pick a card, Start, play, and come back', async ({ page }) => {
  await card(page, 'letters').click();
  await page.getByRole('button', { name: /Start/ }).click();
  await skipPlacement(page);
  await expect(page.locator('.pad__key:not([disabled])').first()).toBeVisible();
  await page.getByRole('button', { name: 'Stop and go home' }).click();
  await expect(page.getByRole('button', { name: /Start/ })).toBeVisible();
  await expect(page.getByTestId('menu-new')).toHaveCount(0);
});

test('home shows a card per mode, grouped under headings, with the chosen one marked', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('mode-chooser')).toBeVisible();
  await expect(page.locator('.mode-card')).toHaveCount(12);
  await expect(page.getByRole('heading', { name: 'Read notes' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Find keys' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Alphabet & theory' })).toBeVisible();
  await expect(card(page, 'name')).toContainText('Read the note, tap its name');
  await expect(card(page, 'letters')).toContainText('Next letter, skips and intervals');
  await expect(card(page, 'words')).toContainText('Word Decoder'); // locked on a fresh profile, so it shows its reason
  // Name It is chosen by default, and says so without relying on color.
  await expect(card(page, 'name')).toHaveAttribute('aria-checked', 'true');
  await expect(card(page, 'name').locator('.icon--check')).toBeVisible();
  await expect(card(page, 'letters')).toHaveAttribute('aria-checked', 'false');
});

test('the chosen mode persists across a reload, and only clef modes show the clef picker', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('group', { name: 'Clef' })).toBeVisible();
  await card(page, 'letters').click();
  await expect(card(page, 'letters')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('group', { name: 'Clef' })).toHaveCount(0);
  await page.reload();
  await expect(card(page, 'letters')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('group', { name: 'Clef' })).toHaveCount(0);
  await card(page, 'name').click();
  await expect(page.getByRole('group', { name: 'Clef' })).toBeVisible();
});

test('the keyboard focus ring shows on the chosen card, and arrow keys move the choice', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'keyboard navigation is a desktop feature');
  await page.goto('/');
  const name = card(page, 'name');
  // Tab to the chosen card (the group's one tab stop).
  for (let i = 0; i < 12 && !(await name.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(name).toBeFocused();
  // The ring is the theme's focus color (Sunny: reveal #1c7ed6), not the card's own outline.
  await expect(name).toHaveCSS('outline-color', 'rgb(28, 126, 214)');
  await expect(name).toHaveCSS('outline-style', 'solid');
  // Arrow keys choose the next mode and keep focus on it.
  await page.keyboard.press('ArrowRight'); // Place It shares the Read notes group
  await expect(card(page, 'place')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(card(page, 'catch')).toHaveAttribute('aria-checked', 'true'); // cards follow the group order
  await page.keyboard.press('ArrowRight');
  await expect(card(page, 'find')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(card(page, 'k2s')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(card(page, 'letters')).toHaveAttribute('aria-checked', 'true');
  await expect(card(page, 'letters')).toBeFocused();
  await expect(page.getByRole('group', { name: 'Clef' })).toHaveCount(0);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(card(page, 'name')).toHaveAttribute('aria-checked', 'true');
});

test('the clef choice is remembered for Name It', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Bass', exact: true }).click();
  await card(page, 'letters').click();
  await card(page, 'name').click();
  await expect(page.getByRole('button', { name: 'Bass', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Bass', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('an unknown saved mode falls back to Name It', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble'], muted: true, mode: 'from-the-future' })));
  await page.goto('/');
  await expect(card(page, 'name')).toHaveAttribute('aria-checked', 'true');
});

test('a locked mode is shown with its reason and cannot be chosen', async ({ page }) => {
  await page.goto('/?debug');
  const locked = card(page, 'demo-locked');
  await expect(locked).toBeVisible();
  await expect(locked).toContainText('Learn 7 notes in Name It first!');
  await expect(locked).toHaveAttribute('aria-disabled', 'true');
  await locked.click({ force: true }); // aria-disabled: Playwright would wait forever for it to be "enabled"
  await expect(locked).toHaveAttribute('aria-checked', 'false');
  await expect(card(page, 'name')).toHaveAttribute('aria-checked', 'true');
  // Without ?debug the demo is not there.
  await page.goto('/');
  await expect(card(page, 'demo-locked')).toHaveCount(0);
});

test('mode cards and the Start button are touch-sized, and the page never scrolls sideways', async ({ page }) => {
  await page.goto('/?debug');
  for (const c of await page.locator('.mode-card').all()) {
    const box = (await c.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  const start = (await page.getByRole('button', { name: /Start/ }).boundingBox())!;
  expect(start.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('the old menu offers Letter Math (no clef picker for it) and remembers the choice', async ({ page }) => {
  await expect(page.getByRole('radio', { name: /^Name It/ })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('radio', { name: /Letter Math/ }).click();
  await expect(page.getByRole('button', { name: 'Treble', exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('radio', { name: /Letter Math/ })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('radio', { name: /^Name It/ }).click();
  await expect(page.getByRole('button', { name: 'Treble', exact: true })).toBeVisible();
});
