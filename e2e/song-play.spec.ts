import { type Page, expect, test } from '@playwright/test';

// Song play-along (#52): play an unlocked song on the on-screen piano. A reward screen: no medals, no engine.

async function seed(page: Page, silver: string[], muted = false, clef = 'treble') {
  await page.addInitScript(
    ([ids, mute, cf]) => {
      // Count every note the synth starts (oscillator voice or piano sample), so a test can tell when sound stops.
      const w = window as unknown as { __starts: number };
      w.__starts = 0;
      for (const proto of [OscillatorNode.prototype, AudioBufferSourceNode.prototype]) {
        const start = proto.start as (this: unknown, ...a: unknown[]) => void;
        (proto as { start: unknown }).start = function (this: unknown, ...a: unknown[]) {
          w.__starts++;
          return start.apply(this, a);
        };
      }
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      const rec = { unlocked: true, m: 2, s: 80, n: 8, c: 8, last: Date.now() - 3_600_000, rt: 1500, best: 1, silverDay: 1 };
      const items = Object.fromEntries((ids as string[]).map((id) => [`name:${cf}:${id}`, rec]));
      localStorage.setItem('nrp:v1:state', JSON.stringify({ version: 1, items, rtBaseline: 1500, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
      localStorage.setItem('nrp:v1:settings', JSON.stringify({ clefs: [cf], muted: mute }));
    },
    [silver, muted, clef] as const,
  );
}

const MIDI: Record<string, number> = { C4: 60, D4: 62, E4: 64, F4: 65, G4: 67 };
const key = (page: Page, note: string) => page.locator(`.piano__key[data-midi="${MIDI[note]}"]`);
const starts = (page: Page) => page.evaluate(() => (window as unknown as { __starts: number }).__starts);
const stateOf = (page: Page) => page.evaluate(() => localStorage.getItem('nrp:v1:state'));

async function openSong(page: Page, id = 'au-clair', clef = 'treble') {
  await seed(page, clef === 'bass' ? ['C3', 'E3', 'D3'] : ['C4', 'E4', 'D4'], false, clef);
  await page.goto('/');
  await page.getByRole('button', { name: /Songs/ }).click();
  await page.locator(`.song-card[data-song="${id}"]`).click();
}

/** Plays notes, going on at each line end. */
async function playNotes(page: Page, notes: string[]) {
  for (const n of notes) {
    if (await page.getByTestId('play-next').isVisible()) await page.getByTestId('play-next').click();
    await key(page, n).click();
  }
}

// Au Clair de la Lune (two lines: 6 + 5 notes): C C C D | E D | C E D D | C
const AU_CLAIR = ['C4', 'C4', 'C4', 'D4', 'E4', 'D4', 'C4', 'E4', 'D4', 'D4', 'C4'];

test('play a short song through: cursor waits, progress shows, a reward plays, no engine write', async ({ page }) => {
  await openSong(page);
  const before = await stateOf(page);
  await page.getByTestId('song-playalong').click();
  await expect(page.getByTestId('play-along')).toBeVisible();
  await expect(page.getByTestId('play-progress')).toHaveText('Line 1 of 2 · note 1 of 6');
  await expect(page.locator('.staff-seq__group--cursor')).toHaveAttribute('data-index', '0');
  // No help by default: nothing glows.
  await expect(page.locator('.piano__key--hint')).toHaveCount(0);
  let lastTap = 0;
  for (const [i, n] of AU_CLAIR.entries()) {
    if (await page.getByTestId('play-next').isVisible()) await page.getByTestId('play-next').click();
    await key(page, n).click();
    lastTap = Date.now();
    if (i < AU_CLAIR.length - 1 && i !== 5) await expect(page.locator('.staff-seq__group--cursor')).toHaveAttribute('data-index', String(i + 1));
  }
  const n0 = await starts(page);
  await expect(page.getByTestId('song-celebrate')).toContainText('without a single wrong note');
  await expect(page.locator('.staff-seq__group--reveal')).toHaveCount(0);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/reward-${page.viewportSize()!.width}.png` });
  // The reward plays after a pause (never over the kid's last key).
  await expect.poll(() => starts(page), { timeout: 4000, intervals: [25] }).toBeGreaterThan(n0);
  expect(Date.now() - lastTap).toBeGreaterThanOrEqual(400); // about 600ms after the press (click bookkeeping skews it); a pause after the kid's last key, never over it
  expect(await stateOf(page)).toBe(before); // no engine write, no medals
  // Playing it again clean is not a first time: the modest reward.
  await page.getByTestId('play-again').click();
  await playNotes(page, AU_CLAIR);
  await expect(page.getByTestId('song-reward')).toContainText('whole song');
  await expect(page.getByTestId('song-celebrate')).toHaveCount(0);
  // Stored once per device: still not first after a reload.
  await page.reload();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('nrp:v1:settings')!).songsClean)).toEqual(['au-clair']);
});

test('a wrong note gets a gentle mark and the right key shows; the kid goes on; no big celebration', async ({ page }) => {
  await openSong(page);
  await page.getByTestId('song-playalong').click();
  await key(page, 'D4').click(); // song starts on C4
  await expect(page.getByTestId('play-tip')).toContainText('Not that one');
  await expect(page.locator('.piano__key--target')).toHaveCount(1);
  await expect(page.locator('.piano__key--wrong')).toHaveCount(1);
  await expect(page.locator('.staff-seq__group--cursor')).toHaveAttribute('data-index', '0'); // it waits
  await key(page, 'C4').click();
  await expect(page.locator('.piano__key--target')).toHaveCount(0);
  await expect(page.locator('.staff-seq__group--cursor')).toHaveAttribute('data-index', '1');
  await playNotes(page, AU_CLAIR.slice(1));
  await expect(page.getByTestId('song-reward')).toContainText('kept going');
  await expect(page.getByTestId('song-celebrate')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('nrp:v1:settings')!).songsClean ?? [])).toEqual([]); // not clean: not stored
});

test('the keyboard starts over the song, first key in view (treble and bass)', async ({ page }) => {
  await openSong(page);
  await page.getByTestId('song-playalong').click();
  const visible = (midi: number) =>
    page.evaluate((m) => {
      const k = document.querySelector(`.piano__key[data-midi="${m}"]`)!.getBoundingClientRect();
      const box = document.querySelector('.piano__scroller')!.getBoundingClientRect();
      return k.left >= box.left - 1 && k.right <= box.right + 1;
    }, midi);
  await expect.poll(() => visible(MIDI.C4!)).toBe(true); // Au Clair starts on C4
  await expect(page.locator('.piano__key[data-midi="60"]')).toContainText('Middle C');
});

test('a bass song starts with its first key in view too', async ({ page }) => {
  await openSong(page, 'au-clair-bass', 'bass');
  await page.getByTestId('song-playalong').click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const k = document.querySelector('.piano__key[data-midi="48"]')!.getBoundingClientRect();
        const box = document.querySelector('.piano__scroller')!.getBoundingClientRect();
        return k.left >= box.left - 1 && k.right <= box.right + 1;
      }),
    )
    .toBe(true);
});

test('the help toggle lights the next key and is off by default', async ({ page }) => {
  await openSong(page);
  await page.getByTestId('song-playalong').click();
  await expect(page.getByTestId('play-help')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('play-help').click();
  await expect(page.getByTestId('play-help')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.piano__key--hint')).toHaveCount(1);
  await expect(key(page, 'C4')).toHaveClass(/piano__key--hint/);
  await key(page, 'C4').click();
  await key(page, 'C4').click();
  await key(page, 'C4').click();
  await expect(key(page, 'D4')).toHaveClass(/piano__key--hint/);
  await page.getByTestId('play-help').click();
  await expect(page.locator('.piano__key--hint')).toHaveCount(0);
});

test('a long song goes line by line with progress, and the kid can stop any time', async ({ page }) => {
  await openSong(page, 'hot-cross-buns'); // E D C | E D C | C C C C | D D D D | E D C
  await page.getByTestId('song-playalong').click();
  await expect(page.getByTestId('play-progress')).toHaveText('Line 1 of 3 · note 1 of 6');
  await playNotes(page, ['E4', 'D4', 'C4', 'E4', 'D4', 'C4']);
  await expect(page.getByTestId('play-next')).toBeVisible();
  await expect(page.getByTestId('play-tip')).toContainText('Next line');
  await page.getByTestId('play-next').click();
  await expect(page.getByTestId('play-progress')).toHaveText('Line 2 of 3 · note 1 of 8');
  // Notes outside the line are dimmed; the current line is at full strength; the staff shows the line's first note.
  await expect(page.locator('.staff-seq__group--dim')).toHaveCount(17 - 8);
  await expect(page.locator('.staff-seq__group[data-index="6"]')).not.toHaveClass(/dim/);
  await expect(page.locator('.staff-seq__group[data-index="0"]')).toHaveClass(/dim/);
  const inView = () =>
    page.evaluate(() => {
      const r = document.querySelector('.staff-seq-scroll')!.getBoundingClientRect();
      const g = document.querySelector('.staff-seq__group[data-index="6"] .staff__note')!.getBoundingClientRect();
      return g.left >= r.left && g.right <= r.right;
    });
  await expect.poll(inView).toBe(true);
  await page.getByTestId('play-stop').click();
  await expect(page.getByTestId('song-play')).toBeVisible(); // back on the listening screen
  await expect(page.getByTestId('play-along')).toHaveCount(0);
});

test('leaving the screen stops all sound, even during the pause before the reward', async ({ page }) => {
  await openSong(page);
  await page.getByTestId('song-playalong').click();
  await playNotes(page, AU_CLAIR);
  await expect(page.getByTestId('song-celebrate')).toBeVisible();
  await page.getByRole('button', { name: 'Back to songs' }).click();
  const n0 = await starts(page);
  await page.waitForTimeout(1500);
  expect(await starts(page)).toBe(n0); // the reward never started
});

test('with sound off it is still playable, silently, and says so', async ({ page }) => {
  await seed(page, ['C4', 'E4', 'D4'], true);
  await page.goto('/');
  await page.getByRole('button', { name: /Songs/ }).click();
  await page.locator('.song-card[data-song="au-clair"]').click();
  await page.getByTestId('song-playalong').click();
  await expect(page.getByTestId('play-tip')).toContainText('Sound is off');
  await playNotes(page, AU_CLAIR);
  await expect(page.getByTestId('song-celebrate')).toContainText('Sound is off');
  expect(await starts(page)).toBe(0);
});

for (const [w, h] of [
  [1180, 820],
  [1280, 720],
  [820, 1180],
  [390, 844],
  [360, 640],
] as const) {
  test(`layout fits at ${w}x${h}: no page scroll, big targets, notes legible`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await openSong(page, 'hot-cross-buns');
    const shot = (name: string) => (process.env.SHOT_DIR ? page.screenshot({ path: `${process.env.SHOT_DIR}/${name}-${w}.png` }) : undefined);
    const overflow = () => page.evaluate(() => Math.max(document.documentElement.scrollHeight - window.innerHeight, document.documentElement.scrollWidth - window.innerWidth));
    await shot('listen');
    await page.getByTestId('song-playalong').click();
    await expect(page.getByTestId('play-along')).toBeVisible();
    await shot('play');
    expect(await overflow()).toBeLessThanOrEqual(0); // no page scroll
    // A wrong key shows the tip and the keys: still no page scroll.
    await key(page, 'D4').click();
    await expect(page.getByTestId('play-tip')).toContainText('Not that one');
    expect(await overflow()).toBeLessThanOrEqual(0); // no page scroll
    await shot('wrong');
    // Touch targets.
    for (const sel of ['[data-testid="play-help"]', '[data-testid="play-stop"]', '.piano__key--white']) {
      const boxes = await page.locator(sel).evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.right > 0 && r.left < window.innerWidth));
      expect(boxes.length).toBeGreaterThan(0);
      for (const b of boxes) {
        expect(b.height).toBeGreaterThanOrEqual(44);
        expect(b.width).toBeGreaterThanOrEqual(44);
      }
    }
    // Notes: neighbours at least 28px apart; on phones 5-6 notes are in view at once.
    const info = await page.evaluate(() => {
      const region = document.querySelector('.staff-seq-scroll')!.getBoundingClientRect();
      const heads = [...document.querySelectorAll('.staff-seq__group .staff__note')].map((e) => e.getBoundingClientRect());
      const xs = heads.map((r) => r.left + r.width / 2);
      const gaps = xs.slice(1).map((x, i) => x - xs[i]!).filter((g) => g > 0);
      return { visible: xs.filter((x) => x > region.left && x < region.right).length, minGap: Math.min(...gaps), head: heads[0]!.width };
    });
    expect(info.minGap).toBeGreaterThanOrEqual(28);
    if (w <= 600) {
      expect(info.visible).toBeGreaterThanOrEqual(5);
      expect(info.head).toBeGreaterThanOrEqual(10); // legible
    }
  });
}
