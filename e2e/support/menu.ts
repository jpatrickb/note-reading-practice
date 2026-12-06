import { type Page, expect } from '@playwright/test';

/**
 * Tests exercise the home menu children actually use: the new one (#146), where one tap on a game starts it.
 * `?menu=old` keeps a small spec of its own (e2e/menu-new.spec.ts); everything else goes through here.
 */

export type ClefButton = 'Treble' | 'Bass' | 'Both';

/** A tile on the home menu: a game (`id` is the mode id: 'name', 'echo', 'catch', 'k2s', ...) or 'songs' or 'compose'. */
export const gameTile = (page: Page, id: string) => page.locator(`.nm-game[data-game="${id}"]`);

/** The home menu is showing (the screen a finished or left game comes back to). */
export async function expectMenu(page: Page): Promise<void> {
  await expect(page.getByTestId('menu-new')).toBeVisible();
}

/** Pick the one clef switch (Treble / Bass / Both) on the menu. */
export async function chooseClef(page: Page, clef: ClefButton): Promise<void> {
  await page.getByRole('button', { name: clef, exact: true }).click();
}

/**
 * From the home menu, optionally choose a clef, then tap a tile (a game, or 'songs' / 'compose') to open it. Does not deal with the placement
 * offer (see `skipPlacement`): the caller says what it expects next.
 */
export async function openGame(page: Page, id: string, clef?: ClefButton): Promise<void> {
  await expectMenu(page);
  if (clef) await chooseClef(page, clef);
  await gameTile(page, id).click();
  // A start swallows the taps still on their way for a moment (a double tap must not answer the first question): wait it out.
  await expect(page.locator('html')).not.toHaveAttribute('data-taps-held', 'true');
}

/**
 * Press one of the menu's tools (My progress, Theme, Save / load). From 1099px down they sit behind the Menu button
 * (an iPad in landscape is 1024px), so open that first when it is there.
 */
export async function openTool(page: Page, name: RegExp): Promise<void> {
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  const tool = page.getByRole('button', { name }).first();
  // `isVisible` looks once and does not wait (#178: it looked before the top bar was laid out and never opened the menu),
  // so first wait until one of the two is there. Press Menu at most once: a menu that closed by itself must still fail.
  await expect.poll(async () => (await menu.isVisible()) || (await tool.isVisible())).toBe(true);
  if (!(await tool.isVisible()) && (await menu.getAttribute('aria-expanded')) !== 'true') await menu.click();
  await tool.click();
}
