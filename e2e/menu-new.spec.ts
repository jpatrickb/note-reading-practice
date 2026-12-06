import { type Page, expect, test } from '@playwright/test';

// The new home menu (#136, the default since #146): the switch, one tap starts a game, locked reasons, the one clef switch,
// suggestions, "Almost yours", the new-player state and the layout at every size. Progress is made up (seeded).

const TREBLE = ['G4', 'C4', 'A4', 'F4', 'E4', 'B4', 'D4', 'C5', 'D5', 'E5', 'F5', 'G5', 'A5'];
const DAY = 86_400_000;

interface Seed {
  /** Treble Name It notes at silver. */
  silver?: string[];
  /** When they were last answered, ms before now (default: an hour ago). */
  ago?: number;
  theme?: string;
  calm?: boolean;
}

async function seed(page: Page, { silver = [], ago = 3_600_000, theme = 'sunny', calm = false }: Seed = {}) {
  await page.addInitScript(
    ([ids, agoMs, themeId, calmOn]) => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      const rec = { unlocked: true, m: 1.5, s: 6, n: 8, c: 8, last: Date.now() - (agoMs as number), rt: 1500, best: 1, silverDay: 1 };
      const items = Object.fromEntries((ids as string[]).map((id) => [`name:treble:${id}`, rec]));
      if ((ids as string[]).length > 0) {
        localStorage.setItem('nrp:v1:state', JSON.stringify({ version: 1, items, rtBaseline: 1500, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
      }
      localStorage.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble'], lanes: { name: ['treble'] }, muted: true, theme: themeId, calm: calmOn, songsSeen: ['hot-cross-buns', 'twinkle'] }));
    },
    [silver, ago, theme, calm] as const,
  );
}

/** On a narrower screen the tools (progress, theme, save, weekly goal) sit behind the Menu button. */
async function openTools(page: Page) {
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  if (await menu.isVisible()) await menu.click();
}

const game = (page: Page, id: string) => page.locator(`.nm-game[data-game="${id}"]`);
const screen = (page: Page) => page.locator('#app');

test.describe('the switch: the new menu is the default, ?menu=old keeps the old one', () => {
  test('is the default: a device with nothing stored gets the new menu', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('menu-new')).toBeVisible();
    await expect(page.getByTestId('mode-chooser')).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('nrp:v1:menu'))).toBeNull(); // nothing is written for the default
  });

  test('a device that remembered "new" (the old hidden switch) still gets it, and the query is stripped (keeping the hash)', async ({ page }) => {
    await page.goto('/?menu=new#hello');
    await expect(page.getByTestId('menu-new')).toBeVisible();
    expect(page.url()).not.toContain('menu=');
    expect(page.url()).toContain('#hello');
    await page.goto('/'); // a later visit, no query
    await expect(page.getByTestId('menu-new')).toBeVisible();
  });

  test('?menu=old brings the old menu back, remembers it, and keeps other parameters; ?menu=new returns', async ({ page }) => {
    await page.goto('/?debug&menu=old');
    await expect(page.getByTestId('mode-chooser')).toBeVisible();
    expect(page.url()).toContain('debug');
    expect(page.url()).not.toContain('menu=');
    await page.goto('/'); // a later visit, no query
    await expect(page.getByTestId('mode-chooser')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('mode-chooser')).toBeVisible();
    await page.goto('/?menu=new');
    await expect(page.getByTestId('menu-new')).toBeVisible();
    await page.goto('/');
    await expect(page.getByTestId('menu-new')).toBeVisible();
  });

  test('a device that stored "old" stays old with no query (the installed home-screen app opens with none)', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('nrp:v1:menu', 'old'));
    await page.goto('/');
    await expect(page.getByTestId('mode-chooser')).toBeVisible();
  });
});

test.describe('the new menu', () => {
  test('shows every game in five labelled categories, each sign with an icon', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Read notes', 'Find keys', 'Letters and chords', 'Listen', 'Make music']) {
      await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible();
    }
    await expect(page.locator('.nm-sign .nm-icon')).toHaveCount(5);
    await expect(page.locator('.nm-game')).toHaveCount(14); // 12 games + Songs + Compose
    const make = page.locator('.nm-row[data-group="music"] .nm-game');
    await expect(make.locator('.nm-game__name')).toHaveText(['Songs', 'Compose', 'Melody Boss']);
    // Every game has its own icon.
    const paths = await page.locator('.nm-game:not([aria-disabled="true"]) .nm-game__disc .nm-icon path').evaluateAll((els) => els.map((e) => e.getAttribute('d')));
    expect(new Set(paths).size).toBe(paths.length);
  });

  test('one tap on an open game starts it (a lane with progress goes straight to the questions)', async ({ page }) => {
    await seed(page, { silver: TREBLE });
    await page.goto('/');
    await game(page, 'name').click();
    await expect(screen(page)).toHaveAttribute('data-screen', 'play');
    await expect(page.locator('.pad__key').first()).toBeVisible();
  });

  test('a game that offers a placement round still does, once, on a fresh lane (and Back returns to the menu)', async ({ page }) => {
    await page.goto('/');
    await game(page, 'letters').click();
    await expect(page.getByTestId('placement-offer')).toBeVisible();
    await page.waitForTimeout(400); // taps right after a start are held back (double-tap guard)
    await page.getByTestId('placement-skip').click();
    await expect(screen(page)).toHaveAttribute('data-screen', 'play');
  });

  test('a double tap starts the game once and cannot answer its first question', async ({ page }) => {
    await seed(page, { silver: TREBLE });
    await page.goto('/');
    // The second tap of a double tap arrives in the same instant, on whatever the new screen put under the finger.
    await page.evaluate(() => {
      (document.querySelector('.nm-game[data-game="name"]') as HTMLElement).click();
      (document.querySelector('.nm-game[data-game="name"]') as HTMLElement | null)?.click();
      (document.querySelector('[data-answer="C"]') as HTMLElement).click();
    });
    await expect(screen(page)).toHaveAttribute('data-screen', 'play');
    await page.waitForTimeout(100);
    await expect(page.locator('.praise, .hint')).toHaveCount(0);
    // Later taps work normally.
    await page.waitForTimeout(600);
    await page.locator('[data-answer="C"]').click();
    await expect(page.locator('.praise, .hint').first()).toBeVisible();
  });

  test('a swipe or a drag that ends elsewhere never starts a game', async ({ page, isMobile }) => {
    await seed(page, { silver: TREBLE });
    await page.goto('/');
    const a = (await game(page, 'name').boundingBox())!;
    const b = (await game(page, 'find').boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 });
    await page.mouse.up();
    if (!isMobile) await page.mouse.wheel(0, 300); // mobile WebKit has no wheel
    await expect(screen(page)).toHaveAttribute('data-screen', 'home');
  });

  test('a locked game shows its kind reason, says it when tapped, and does not start', async ({ page }) => {
    await page.goto('/');
    const words = game(page, 'words');
    await expect(words).toHaveAttribute('aria-disabled', 'true');
    await expect(words).toContainText('Learn a few more notes in Name It first!');
    await expect(game(page, 'melody')).toContainText('Learn 5 more notes in Name It to play tunes');
    await words.click({ force: true }); // aria-disabled: Playwright would wait forever for it to be enabled
    await expect(screen(page)).toHaveAttribute('data-screen', 'home');
    await expect(page.getByRole('status')).toContainText('Word Decoder: Learn a few more notes');
  });

  test('keyboard: arrows move between games, Enter starts one', async ({ page, isMobile }) => {
    test.skip(!!isMobile, 'keyboard navigation is a desktop feature');
    await seed(page, { silver: TREBLE });
    await page.goto('/');
    await game(page, 'name').focus();
    await page.keyboard.press('ArrowRight');
    await expect(game(page, 'place')).toBeFocused();
    // The keyboard ring shows on the focused tile: solid, 4px, in a visible color.
    await expect(game(page, 'place')).toHaveCSS('outline-style', 'solid');
    await expect(game(page, 'place')).toHaveCSS('outline-width', '4px');
    await expect(game(page, 'place')).not.toHaveCSS('outline-color', 'rgba(0, 0, 0, 0)');
    await page.keyboard.press('ArrowDown');
    await expect(game(page, 'find')).toBeFocused(); // same place in the next row
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowLeft');
    await expect(game(page, 'name')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(screen(page)).toHaveAttribute('data-screen', 'play');
  });

  test('songs, compose, progress, theme and save/load are reachable from the menu', async ({ page }) => {
    await page.goto('/');
    await game(page, 'songs').click();
    await expect(screen(page)).toHaveAttribute('data-screen', 'songs');
    await page.waitForTimeout(400); // taps right after a start are held back (double-tap guard)
    await page.getByRole('button', { name: 'Back' }).click();
    await game(page, 'compose').click();
    await expect(screen(page)).toHaveAttribute('data-screen', 'compose');
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: /Back/ }).first().click();
    await openTools(page);
    await page.getByRole('button', { name: /My progress/ }).click();
    await expect(screen(page)).toHaveAttribute('data-screen', 'map');
    await page.getByRole('button', { name: 'Back' }).click();
    await openTools(page);
    await page.getByRole('button', { name: /Theme/ }).click();
    await expect(screen(page)).toHaveAttribute('data-screen', 'theme');
    await page.getByRole('button', { name: /Done|Back/ }).first().click();
    await openTools(page);
    await page.getByRole('button', { name: /Save \/ load/ }).click();
    await expect(screen(page)).toHaveAttribute('data-screen', 'save');
  });

  test('the sound button and the weekly goal are on the menu', async ({ page }) => {
    await page.goto('/');
    await openTools(page);
    await expect(page.getByTestId('weekly-goal')).toBeVisible();
    const mute = page.getByRole('button', { name: /Turn sound/ });
    await expect(mute).toBeVisible();
    await mute.click();
    await expect(page.getByRole('button', { name: /Turn sound/ })).toHaveAttribute('aria-pressed', /true|false/);
  });

  test('new songs are a small badge on Songs, told once', async ({ page }) => {
    await page.addInitScript(() => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      const rec = { unlocked: true, m: 2, s: 80, n: 8, c: 8, last: Date.now() - 3_600_000, rt: 1500, best: 1, silverDay: 1 };
      const items = Object.fromEntries(['C4', 'E4', 'D4'].map((id) => [`name:treble:${id}`, rec]));
      localStorage.setItem('nrp:v1:state', JSON.stringify({ version: 1, items, rtBaseline: 1500, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
      localStorage.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble'], muted: true }));
    });
    await page.goto('/');
    await expect(game(page, 'songs')).toContainText('2 new songs!');
    await expect(page.locator('.home-banner--song')).toHaveCount(0); // no big card
    await page.reload();
    await expect(game(page, 'songs')).toContainText('2 of 18 open');
  });
});

test.describe('the clef switch', () => {
  test('is one setting for the clef-based games, remembered, and carried into a game', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Bass', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Bass', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await game(page, 'name').click();
    await expect(page.getByTestId('placement-lane')).toHaveText('Bass clef');
    await page.waitForTimeout(400);
    await page.getByTestId('placement-skip').click();
    await page.getByRole('button', { name: 'Stop and go home' }).click();
    // Remembered, and the same for another clef-based game.
    await page.reload();
    await expect(page.getByRole('button', { name: 'Bass', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await game(page, 'place').click();
    await expect(page.getByTestId('placement-lane')).toHaveText('Bass clef');
  });

  // #146: what a player who already has settings first sees. Nobody loses a clef they use (see inferMenuClef).
  async function upgraded(page: Page, settings: object, bassSilver: string[] = []) {
    await page.addInitScript(
      ([json, ids]) => {
        if (sessionStorage.getItem('seeded')) return;
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem('nrp:v1:settings', json as string);
        if ((ids as string[]).length > 0) {
          const rec = { unlocked: true, m: 1.5, s: 6, n: 8, c: 8, last: Date.now() - 3_600_000, rt: 1500, best: 1, silverDay: 1 };
          const items = Object.fromEntries((ids as string[]).map((id) => [`name:bass:${id}`, rec]));
          localStorage.setItem('nrp:v1:state', JSON.stringify({ version: 1, items, rtBaseline: 1500, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
        }
      },
      [JSON.stringify(settings), bassSilver] as const,
    );
    await page.goto('/');
  }
  const pressed = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

  test('an existing bass-only player first sees Bass, not Treble, and a game starts in bass', async ({ page }) => {
    await upgraded(page, { clefs: ['bass'], muted: true, lanes: { name: ['bass'] } }, ['G2', 'F3', 'A2']);
    await expect(pressed(page, 'Bass')).toHaveAttribute('aria-pressed', 'true');
    await expect(pressed(page, 'Treble')).toHaveAttribute('aria-pressed', 'false');
    await game(page, 'name').click();
    await expect(page.locator('svg.staff')).toHaveAttribute('data-clef', 'bass');
  });

  test('a player with game choices that differ (Name It on bass, Place It on treble) first sees Both', async ({ page }) => {
    await upgraded(page, { clefs: ['treble'], muted: true, lanes: { name: ['bass'], place: ['treble'] } });
    await expect(pressed(page, 'Both')).toHaveAttribute('aria-pressed', 'true');
  });

  test('bass progress and no settings at all (a restored device) shows Both, and the game starts on bass (gentle start)', async ({ page }) => {
    await page.addInitScript(() => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      const rec = { unlocked: true, m: 1.5, s: 6, n: 8, c: 8, last: Date.now() - 3_600_000, rt: 1500, best: 1, silverDay: 1 };
      const items = Object.fromEntries(['G2', 'F3', 'A2'].map((id) => [`name:bass:${id}`, rec]));
      localStorage.setItem('nrp:v1:state', JSON.stringify({ version: 1, items, rtBaseline: 1500, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
    });
    await page.goto('/');
    await expect(pressed(page, 'Both')).toHaveAttribute('aria-pressed', 'true');
    await game(page, 'name').click();
    await expect(page.locator('svg.staff')).toHaveAttribute('data-clef', 'bass');
  });

  test('does not touch the per-mode choices the old menu keeps', async ({ page }) => {
    await page.addInitScript(() => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble'], muted: true, lanes: { name: ['treble'], place: ['bass'] } }));
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Both', exact: true }).click();
    const settings = await page.evaluate(() => JSON.parse(localStorage.getItem('nrp:v1:settings')!));
    expect(settings.lanes).toEqual({ name: ['treble'], place: ['bass'] });
    await page.goto('/?menu=old'); // nothing lost: the old menu still has them
    await page.getByRole('radio', { name: /Place It/ }).click();
    await expect(page.locator('[data-clef="bass"]')).toHaveAttribute('aria-pressed', 'true');
  });

  test('a game that is not open in the chosen clef says so kindly instead of breaking', async ({ page }) => {
    await seed(page, { silver: TREBLE });
    await page.goto('/');
    await page.getByRole('button', { name: 'Treble', exact: true }).click();
    await expect(game(page, 'melody')).not.toHaveAttribute('aria-disabled', 'true');
    await page.getByRole('button', { name: 'Bass', exact: true }).click();
    await expect(game(page, 'melody')).toHaveAttribute('aria-disabled', 'true');
    await expect(game(page, 'melody')).toContainText('Not open in Bass yet. Try Treble!');
    await game(page, 'melody').click({ force: true });
    await expect(screen(page)).toHaveAttribute('data-screen', 'home');
    await page.getByRole('button', { name: 'Both', exact: true }).click();
    await expect(game(page, 'melody')).not.toHaveAttribute('aria-disabled', 'true'); // Both plays what is open
  });

  test('Word Decoder and Snowman start with Bass chosen', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      const rec = { unlocked: true, m: 1.5, s: 6, n: 8, c: 8, last: Date.now() - 3_600_000, rt: 1500, best: 1, silverDay: 1 };
      const items = Object.fromEntries(['F3', 'G3', 'E3', 'A3', 'D3', 'C3', 'B2', 'G2', 'A2'].map((id) => [`name:bass:${id}`, rec]));
      localStorage.setItem('nrp:v1:state', JSON.stringify({ version: 1, items, rtBaseline: 1500, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
      localStorage.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble'], muted: true }));
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Bass', exact: true }).click();
    await expect(game(page, 'words')).not.toHaveAttribute('aria-disabled', 'true');
    await game(page, 'words').click();
    await expect(screen(page)).toHaveAttribute('data-screen', 'play');
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: 'Stop and go home' }).click();
    await game(page, 'snow').click();
    await page.waitForTimeout(100);
    if (await page.getByTestId('placement-skip').isVisible()) {
      await expect(page.getByTestId('placement-lane')).toBeVisible();
      await page.waitForTimeout(400);
      await page.getByTestId('placement-skip').click();
    }
    await expect(screen(page)).toHaveAttribute('data-screen', 'play');
    expect(errors).toEqual([]);
  });

  test('Songs keep their own clef: the switch does not change them', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Bass', exact: true }).click();
    await expect(game(page, 'songs')).not.toHaveAttribute('aria-disabled', 'true');
    await game(page, 'songs').click();
    await expect(page.locator('.song-card').first()).toBeVisible();
  });
});

test.describe('the gentle start from the new menu (#137)', () => {
  async function answerNext(page: Page): Promise<string> {
    await expect(page.locator('.pad__key:not([disabled])').first()).toBeVisible();
    const staff = page.locator('svg.staff');
    const clef = (await staff.getAttribute('data-clef'))!;
    await page.locator(`[data-answer="${(await staff.getAttribute('data-note'))![0]}"]`).click();
    return clef;
  }
  const seedTreble = (page: Page, ids: string[]) =>
    page.addInitScript((list) => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      const items = Object.fromEntries(list.map((id) => [`name:treble:${id}`, { unlocked: true, m: 2, s: 80, n: 8, c: 8, last: Date.now() - 3_600_000, rt: 1500, best: 1, silverDay: 1 }]));
      localStorage.setItem('nrp:v1:state', JSON.stringify({ version: 1, items, rtBaseline: 1500, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
      localStorage.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble', 'bass'], muted: true, songsSeen: ['x'] }));
    }, ids);

  test('REGRESSION: a fresh child answers some treble questions, then reloads (and changes a setting): still Both, so bass can join', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Both', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await game(page, 'name').click();
    await page.waitForTimeout(400);
    if (await page.getByTestId('placement-skip').isVisible()) await page.getByTestId('placement-skip').click();
    for (let i = 0; i < 6; i++) expect(await answerNext(page)).toBe('treble');
    await page.getByRole('button', { name: 'Stop and go home' }).click();
    for (let reload = 0; reload < 3; reload++) {
      await expect(page.getByRole('button', { name: 'Both', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await page.getByRole('button', { name: /Turn sound (off|on)/ }).first().click(); // a settings save that writes the default clef back
      await page.reload();
    }
    await expect(page.getByRole('button', { name: 'Both', exact: true })).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => localStorage.getItem('nrp:v1:menu-clef'))).toBeNull(); // nobody chose; nothing stored
  });

  test('a new player defaults to Both and the first session from the menu is treble only, with no toast', async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Both', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await game(page, 'name').click();
    await page.waitForTimeout(400);
    if (await page.getByTestId('placement-skip').isVisible()) await page.getByTestId('placement-skip').click();
    const clefs = new Set<string>();
    for (let i = 0; i < 12; i++) clefs.add(await answerNext(page));
    expect([...clefs]).toEqual(['treble']);
    await expect(page.locator('.toast')).toHaveCount(0);
  });

  test('once treble is solid, bass joins from the menu with the same toast', async ({ page }) => {
    await seedTreble(page, ['C4', 'E4', 'D4', 'F4', 'G4']);
    await page.goto('/');
    await game(page, 'name').click();
    await expect(page.getByTestId('placement-lane')).toContainText('Bass clef');
    await page.waitForTimeout(400);
    await page.getByTestId('placement-skip').click();
    await expect(page.locator('.toast', { hasText: 'Bass clef notes are joining in!' })).toBeVisible();
  });

  test('a waiting clef is not a lock or a failure: nothing is greyed out for it, and nothing says "not open"', async ({ page }) => {
    await seedTreble(page, ['C4', 'E4', 'D4']); // bass keeps waiting under Both
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Both', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(game(page, 'name')).not.toHaveAttribute('aria-disabled', 'true');
    await expect(game(page, 'place')).not.toHaveAttribute('aria-disabled', 'true');
    await expect(page.locator('.nm-rows')).not.toContainText(/Not open in/);
    await expect(page.locator('.nm-strip')).not.toContainText(/bass|fail/i);
    await expect(page.locator('.nm-game--review .nm-game__note, .nm-game--fresh .nm-game__note')).not.toContainText(/bass/i);
  });
});

test.describe('suggestions and Almost yours', () => {
  test('at most one review and one new game, an outline plus words, only on open games', async ({ page }) => {
    await seed(page, { silver: TREBLE, ago: 40 * DAY });
    await page.goto('/');
    await expect(page.locator('.nm-game--review')).toHaveCount(1);
    await expect(game(page, 'name')).toHaveClass(/nm-game--review/);
    await expect(game(page, 'name')).toContainText('Good one to review');
    await expect(page.locator('.nm-game--fresh')).toHaveCount(1);
    await expect(page.locator('.nm-game--fresh')).toContainText('Something new');
    await expect(page.locator('.nm-game--fresh')).not.toHaveAttribute('aria-disabled', 'true');
    // The same all day: a reload shows the same two.
    const before = await page.locator('.nm-game--fresh').getAttribute('data-game');
    await page.reload();
    await expect(page.locator('.nm-game--fresh')).toHaveAttribute('data-game', before!);
  });

  test('no suggestions when everything is fresh and tried', async ({ page }) => {
    await seed(page, { silver: TREBLE });
    await page.goto('/');
    await expect(page.locator('.nm-game--review')).toHaveCount(0);
  });

  test('Almost yours shows the real nearest unlocks with honest progress', async ({ page }) => {
    await seed(page, { silver: ['C4', 'E4'] });
    await page.goto('/');
    const strip = page.locator('.nm-strip');
    await expect(strip.getByRole('heading', { name: 'Almost yours' })).toBeVisible();
    await expect(strip.locator('.nm-unlock')).toHaveCount(3);
    await expect(strip.locator('[data-unlock="song:hot-cross-buns"]')).toContainText('Hot Cross Buns learn D');
    await expect(strip.locator('[data-unlock="song:hot-cross-buns"] .nm-bar')).toHaveAttribute('aria-label', '2 of 3');
    await expect(strip.locator('[data-unlock="melody"]')).toContainText('3 more silver notes');
  });
});

test.describe('the new player', () => {
  test('sees one large "Start here" on Name It, no suggestions, and nothing locked just for a goal', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.nm-chip')).toHaveCount(1);
    await expect(game(page, 'name').locator('.nm-chip')).toHaveText('Start here');
    await expect(game(page, 'name')).toHaveClass(/nm-game--start/);
    await expect(page.locator('.nm-game--review, .nm-game--fresh')).toHaveCount(0);
    // Only the two games that really need Name It notes are locked.
    await expect(page.locator('.nm-game[aria-disabled="true"]')).toHaveCount(2);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/new-player.png` });
  });

  test('the strip is headed "Coming up" until something is earned, then "Almost yours"', async ({ page }) => {
    await page.goto('/');
    const strip = page.locator('.nm-strip');
    await expect(strip.getByRole('heading', { name: 'Coming up' })).toBeVisible();
    await expect(strip).not.toContainText('Almost yours');
    await expect(strip.locator('.nm-unlock').first()).toBeVisible();
  });

  test('"Start here" goes away once a first session is done', async ({ page }) => {
    await seed(page, { silver: TREBLE.slice(0, 3) }); // 24 answers
    await page.goto('/');
    await expect(page.locator('.nm-game--start')).toHaveCount(0);
  });
});

const SIZES = [
  { w: 1180, h: 820 },
  { w: 1280, h: 720 },
  { w: 820, h: 1180 },
  { w: 390, h: 844 },
];
for (const theme of ['sunny', 'space']) {
  test.describe(`layout in ${theme}`, () => {
    for (const { w, h } of SIZES) {
      test(`${w}x${h}: fits without scrolling, every game visible, targets at least 44px`, async ({ page, isMobile }) => {
        test.skip(isMobile, 'a phone-sized window on the iPad profile is not a real device; the iPad has its own test below');
        await seed(page, { silver: TREBLE, ago: 40 * DAY, theme });
        await page.setViewportSize({ width: w, height: h });
        await page.goto('/');
        await expect(page.getByTestId('menu-new')).toBeVisible();
        const fit = await page.evaluate(() => ({ sh: document.documentElement.scrollHeight, sw: document.documentElement.scrollWidth, ih: innerHeight, iw: innerWidth }));
        expect(fit.sh).toBeLessThanOrEqual(fit.ih);
        expect(fit.sw).toBeLessThanOrEqual(fit.iw);
        const boxes = await page.locator('.nm-game, .nm-seg').evaluateAll((els) =>
          els.map((e) => {
            const r = e.getBoundingClientRect();
            return { w: r.width, h: r.height, top: r.top, bottom: r.bottom, left: r.left, right: r.right };
          }),
        );
        expect(boxes.length).toBe(17);
        for (const b of boxes) {
          expect(b.h).toBeGreaterThanOrEqual(44);
          expect(b.w).toBeGreaterThanOrEqual(44);
          expect(b.top).toBeGreaterThanOrEqual(0);
          expect(b.bottom).toBeLessThanOrEqual(h);
          expect(b.right).toBeLessThanOrEqual(w);
        }
        if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${theme}-${w}x${h}.png` });
      });
    }
    test('360x640 is usable (it may scroll)', async ({ page, isMobile }) => {
      test.skip(isMobile, 'see above');
      await seed(page, { theme });
      await page.setViewportSize({ width: 360, height: 640 });
      await page.goto('/');
      const boxes = await page.locator('.nm-game, .nm-seg').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ w: r.width, h: r.height, right: r.right })));
      for (const b of boxes) {
        expect(b.h).toBeGreaterThanOrEqual(44);
        expect(b.w).toBeGreaterThanOrEqual(44);
        expect(b.right).toBeLessThanOrEqual(360);
      }
      const sw = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(sw).toBeLessThanOrEqual(360);
    });
  });
}

test('the iPad at its own size: fits without scrolling, targets at least 44px', async ({ page }) => {
  await seed(page, { silver: TREBLE, ago: 40 * DAY });
  await page.goto('/');
  await expect(page.getByTestId('menu-new')).toBeVisible();
  const fit = await page.evaluate(() => ({ sh: document.documentElement.scrollHeight, sw: document.documentElement.scrollWidth, ih: innerHeight, iw: innerWidth }));
  expect(fit.sh).toBeLessThanOrEqual(fit.ih);
  expect(fit.sw).toBeLessThanOrEqual(fit.iw);
  const small = await page.locator('.nm-game, .nm-seg').evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height < 44 || e.getBoundingClientRect().width < 44).length);
  expect(small).toBe(0);
});

test.describe('phones fold the tools into a Menu button', () => {
  test('Menu opens a panel with progress, theme, save/load; Escape closes it', async ({ page, isMobile }) => {
    test.skip(isMobile, 'see above');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const tools = page.getByTestId('menu-tools');
    await expect(tools).toBeHidden();
    const menu = page.getByRole('button', { name: 'Menu' });
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await menu.click();
    await expect(menu).toHaveAttribute('aria-expanded', 'true');
    await expect(tools.getByRole('button', { name: /My progress/ })).toBeVisible();
    await expect(tools.getByRole('button', { name: /Theme/ })).toBeVisible();
    await expect(tools.getByTestId('weekly-goal')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tools).toBeHidden();
  });
});

test.describe('small screens', () => {
  for (const w of [390, 360]) {
    test(`${w}px: the last row is not covered by the strip`, async ({ page, isMobile }) => {
      test.skip(isMobile, 'phone-sized window on the iPad profile');
      await page.setViewportSize({ width: w, height: 844 });
      await page.goto('/');
      const tiles = await page.locator('.nm-row:last-child .nm-game').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().bottom));
      const strip = (await page.locator('.nm-strip').boundingBox())!;
      for (const b of tiles) expect(b).toBeLessThanOrEqual(strip.y + 1);
    });
  }

  test('a locked game on a phone is a lock with its reason in its name, and tapping says it', async ({ page, isMobile }) => {
    test.skip(isMobile, 'phone-sized window on the iPad profile');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const words = game(page, 'words');
    await expect(words).toHaveAttribute('aria-label', /Word Decoder\. Learn a few more notes in Name It first!/);
    await words.click({ force: true });
    await expect(page.getByRole('status')).toContainText('Word Decoder: Learn a few more notes');
    await expect(screen(page)).toHaveAttribute('data-screen', 'home');
  });

  for (const w of [390, 360]) {
    test(`${w}px: "Start here" covers neither its sign nor anything else`, async ({ page, isMobile }) => {
      test.skip(isMobile, 'phone-sized window on the iPad profile');
      await page.setViewportSize({ width: w, height: 844 });
      await page.goto('/');
      const chip = (await page.locator('.nm-chip').boundingBox())!;
      const sign = (await page.locator('.nm-row[data-group="read"] .nm-sign').boundingBox())!;
      const tile = (await game(page, 'name').boundingBox())!;
      expect(chip.y).toBeGreaterThanOrEqual(sign.y + sign.height - 1);
      expect(chip.x).toBeGreaterThanOrEqual(tile.x);
      expect(chip.x + chip.width).toBeLessThanOrEqual(tile.x + tile.width);
    });
  }

  test('two unlocks share the whole strip', async ({ page }) => {
    await seed(page, { silver: TREBLE });
    await page.goto('/');
    const boxes = await page.locator('.nm-unlock').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
    const strip = (await page.locator('.nm-unlocks').boundingBox())!;
    expect(boxes.length).toBeGreaterThanOrEqual(1);
    expect(boxes.at(-1)!.right).toBeGreaterThan(strip.x + strip.width - 4);
  });
});

test.describe('scenery', () => {
  for (const theme of ['sunny', 'ocean', 'forest', 'candy', 'space', 'studio']) {
    test(`${theme}: five hills and its own scenery, never under text`, async ({ page }) => {
      await seed(page, { theme });
      await page.goto('/');
      await expect(page.locator('.nm-land')).toHaveCount(5);
      await expect(page.locator('.nm-deco svg')).toHaveCount(10);
      const decoDecorative = await page.locator('.nm-deco').evaluateAll((els) => els.every((e) => getComputedStyle(e).pointerEvents === 'none' && !e.textContent));
      expect(decoDecorative).toBe(true);
    });
  }

  test('calm mode: nothing on the menu moves', async ({ page }) => {
    await seed(page, { calm: true });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-calm', 'true');
    const moving = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && (a.effect as KeyframeEffect | null)?.target?.closest?.('.nm')).length);
    expect(moving).toBe(0);
  });

  test('reduced motion: nothing on the menu moves', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await seed(page);
    await page.goto('/');
    const moving = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && (a.effect as KeyframeEffect | null)?.target?.closest?.('.nm')).length);
    expect(moving).toBe(0);
  });
});
