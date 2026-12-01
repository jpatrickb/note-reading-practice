import { type Page, expect, test } from '@playwright/test';
import { skipPlacement } from './skipPlacement';
import { budget } from './support/budget';

// Snowman Chords: spell a triad on the pad, build one on the staff by touch, and a wrong build reveals the answer.

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const up = (root: string, n: number) => LETTERS[(LETTERS.indexOf(root) + n) % 7]!;
// Treble roots sit on C4..B4: position of root R is index(R) - 2 (E4 is position 0).
const treblePos = (root: string) => LETTERS.indexOf(root) - 2;

async function start(page: Page, clef: 'Treble' | 'Bass' = 'Treble') {
  await page.goto('/');
  await page.locator('.mode-card[data-mode="snow"]').click();
  await page.getByRole('button', { name: clef, exact: true }).click();
  await page.getByRole('button', { name: /Start/ }).click();
  await skipPlacement(page);
}

async function question(page: Page): Promise<{ id: string; lane: string; root: string }> {
  const q = page.getByTestId('snow-question');
  await expect(q).toBeVisible();
  const id = (await q.getAttribute('data-item'))!;
  const [, lane, root] = id.split(':') as [string, string, string];
  return { id, lane, root };
}

test('Snowman Chords is under Alphabet & theory', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.mode-card[data-mode="snow"]')).toContainText('Snowman Chords');
});

test('spell a snowman: two letters, then the chord and a drawn snowman (no sound-check needed)', async ({ page }) => {
  let q = await (async () => {
    await start(page);
    return question(page);
  })();
  // Find a spelling question (the session mixes lanes).
  for (let i = 0; i < 20 && q.lane !== 'spell'; i++) {
    await page.locator('[data-answer="?"]:visible').first().click();
    await page.getByTestId('continue').click();
    q = await question(page);
  }
  expect(q.lane).toBe('spell');
  await page.locator(`.pad [data-answer="${up(q.root, 2)}"]`).click();
  await expect(page.locator('.praise')).toHaveCount(0); // one answer, after the second letter
  await page.locator(`.pad [data-answer="${up(q.root, 4)}"]`).click();
  await expect(page.locator('.praise')).toBeVisible();
  await expect(page.locator('.snow-reveal svg')).toBeVisible();
});

test('a right spelling stays on screen while the broken chord is still sounding, then moves on', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'wall-clock timing; slow CI WebKit cannot hold a 0.3 s margin (unit tests cover the logic)');
  test.setTimeout(budget(60_000));
  await start(page);
  let q = await question(page);
  for (let i = 0; i < 20 && q.lane !== 'spell'; i++) {
    await page.locator('[data-answer="?"]:visible').first().click();
    await page.getByTestId('continue').click();
    q = await question(page);
  }
  const first = q.id;
  await page.locator(`.pad [data-answer="${up(q.root, 2)}"]`).click();
  await page.locator(`.pad [data-answer="${up(q.root, 4)}"]`).click();
  await expect(page.locator('.praise')).toBeVisible();
  // The block chord plus the broken chord last about 1.8 s; the old 1.4 s pace would have moved on by now.
  await page.waitForTimeout(1450);
  await expect(page.locator('.praise')).toBeVisible();
  await expect(page.getByTestId('snow-question')).toHaveAttribute('data-item', first);
  await expect(page.locator('.praise')).toHaveCount(0, { timeout: 10_000 });
});

/** Skip ahead with "?" until a treble build question is showing (the session mixes lanes, so never assume one). */
async function untilBuild(page: Page, after?: string): Promise<{ id: string; lane: string; root: string }> {
  if (after) await expect(page.getByTestId('snow-question')).not.toHaveAttribute('data-item', after, { timeout: 5000 });
  for (let i = 0; i < 30; i++) {
    const q = await question(page);
    if (q.lane === 'treble') {
      await expect(page.locator('.staff-input__slider[aria-disabled="false"]')).toBeVisible();
      return q;
    }
    await page.locator('[data-answer="?"]:visible').first().click();
    await page.getByTestId('continue').click();
    await expect(page.getByTestId('snow-question')).not.toHaveAttribute('data-item', q.id);
  }
  throw new Error('no treble build question came up');
}

test('build a snowman by touch; a wrong build shows the right notes beside it and waits', async ({ page }) => {
  test.setTimeout(budget(90_000));
  await start(page);
  const tap = (pos: number) => page.locator(`.staff-input .staff-input__hit[data-pos="${pos}"]`).click();
  const q = await untilBuild(page);
  const root = treblePos(q.root);
  await tap(root + 2);
  await tap(root + 4);
  await expect(page.locator('.praise')).toBeVisible();
  await expect(page.locator('[data-mark="right"]')).toHaveCount(2);

  // The next build question: build it wrong (one step down from each right spot).
  const q2 = await untilBuild(page, q.id);
  const r2 = treblePos(q2.root);
  await tap(r2 + 1);
  await tap(r2 + 3);
  await expect(page.getByTestId('continue')).toBeVisible();
  await expect(page.locator('[data-reveal]')).toHaveCount(2);
  await expect(page.locator('[data-mark="wrong"]')).toHaveCount(2);
  await expect(page.locator('.hint')).toContainText('Skip a letter');
});

test('after a wrong spelling the pad and the whole answer fit without scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await start(page);
  for (let i = 0; i < 30; i++) {
    const q = await question(page);
    if (q.lane === 'spell') break;
    await page.locator('[data-answer="?"]:visible').first().click();
    await page.getByTestId('continue').click();
    await expect(page.getByTestId('snow-question')).not.toHaveAttribute('data-item', q.id);
  }
  const q = await question(page);
  const wrong = up(q.root, 2) === 'C' ? 'D' : 'C';
  await page.locator(`.pad [data-answer="${wrong}"]`).click();
  await page.locator(`.pad [data-answer="${wrong}"]`).click();
  await expect(page.getByTestId('continue')).toBeVisible();
  const fits = await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1);
  expect(fits).toBe(true);
});

// Major and minor (#46): seeded saves with the seven spelling snowmen silver (the gate open) and ONE quality or hear
// item open, so the question is known. The lanes are not offered at all before that.

const NATURAL_ORDER = ['C', 'G', 'F', 'A', 'D', 'E', 'B'];
const QUALITY_IDS = ['C', 'G', 'D', 'F', 'A', 'E', 'B'].flatMap((l) => [`snow:quality:${l}:major`, `snow:quality:${l}:minor`]);
const PAIR_IDS = ['Bb:major+A:minor', 'Eb:major+D:minor', 'Bb:minor+D:major', 'Eb:minor+F:major', 'Eb:major+C:minor', 'F#:minor+G:major', 'Ab:major+E:minor', 'Db:major+B:minor', 'C:dim+F:major', 'G:aug+A:minor', 'D:aug+C:minor', 'B:dim+E:major'].map((k) => `snow:pair:${k}`);
const HEAR_IDS = ['MMm', 'mMm', 'mmM', 'MmM', 'mMM', 'Mmm'].map((p) => `snow:hear:${p}`);

async function seedMajorMinor(page: Page, open: string, solid = true) {
  const every = [
    ...['spell', 'treble', 'bass'].flatMap((lane) => NATURAL_ORDER.map((l) => `snow:${lane}:${l}`)),
    ...QUALITY_IDS,
    ...HEAR_IDS,
    ...PAIR_IDS,
  ];
  const silvers = solid ? [...NATURAL_ORDER.map((l) => `snow:spell:${l}`), ...(open.startsWith('snow:pair') ? QUALITY_IDS.slice(0, 10) : [])] : [];
  await page.addInitScript(
    ([ids, silverIds, one]) => {
      if (localStorage.getItem('nrp:v1:state:snow')) return;
      const items: Record<string, unknown> = {};
      for (const id of ids!) {
        const s = silverIds!.includes(id);
        items[id] = { unlocked: id === one, best: s ? 1 : 0, m: s ? 6 : 0, n: s ? 6 : 0, c: s ? 6 : 0, last: s ? Date.now() : 0, rt: 1500, s: s ? 1000 : 6, silverDay: s ? 1 : -1 };
      }
      localStorage.setItem('nrp:v1:state:snow', JSON.stringify({ version: 1, items, rtBaseline: 1500, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
    },
    [every, silvers, open] as const,
  );
}

/** The pad: modifier first, then the letter, as a kid does. */
async function note(page: Page, name: string) {
  if (name[1]) await page.locator(`[data-modifier="${name[1] === '#' ? 'sharp' : 'flat'}"]`).click();
  await page.locator(`.apad .pad [data-answer="${name[0]}"]`).click();
}

test('Make D major: spell F♯ and A on the pad with the sharp key; a right spelling is correct', async ({ page }) => {
  await seedMajorMinor(page, 'snow:quality:D:major');
  await start(page);
  await expect(page.getByTestId('snow-question')).toContainText('Make D major');
  await expect(page.locator('.apad [data-modifier]')).toHaveCount(2);
  await note(page, 'F#');
  await expect(page.locator('.snow-slot').first()).toHaveText('F♯');
  await note(page, 'A');
  await expect(page.locator('.praise')).toBeVisible();
  await expect(page.locator('.snow-reveal svg')).toBeVisible();
});

test('Make C minor: the flat is part of the answer; the same key spelled D♯ is wrong, gently, with no scroll at 1180x820', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await seedMajorMinor(page, 'snow:quality:C:minor');
  await start(page);
  await expect(page.getByTestId('snow-question')).toContainText('Make C minor');
  await note(page, 'D#'); // the same key as E♭, but the letters must be C-E-G
  await note(page, 'G');
  await expect(page.getByTestId('continue')).toBeVisible();
  await expect(page.locator('.hint')).toContainText('names must follow the letters');
  await expect(page.locator('.hint')).toContainText('C-E♭-G');
  const fits = await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1);
  expect(fits).toBe(true);
});

test('hear it: three named chords, Major or Minor for each; a wrong pattern marks the chords and waits; the pad fits at 1180x820', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await seedMajorMinor(page, 'snow:hear:MmM');
  await start(page);
  await expect(page.locator('.snow-chord')).toHaveCount(3);
  const roots = await page.locator('.snow-chord__root').allTextContents();
  expect(new Set(roots.map((r) => r.trim()[0])).size).toBe(3); // three different named roots
  // Before the answer nothing says which chord is which.
  await expect(page.locator('.snow-chord__note')).toHaveText(['', '', '']);
  for (const q of ['major', 'major', 'major']) await page.getByTestId(`hear-${q}`).click();
  await expect(page.getByTestId('continue')).toBeVisible();
  await expect(page.locator('.snow-chord.is-wrong')).toHaveCount(1);
  await expect(page.locator('.snow-chord__note').first()).toContainText(/major|minor/);
  const fits = await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1);
  expect(fits).toBe(true);
});

test('hear it: the right pattern is correct (undo fixes a mis-tap first)', async ({ page }) => {
  await seedMajorMinor(page, 'snow:hear:MmM');
  await start(page);
  await page.getByTestId('hear-minor').click(); // a mis-tap
  await page.locator('.snow-undo').click();
  for (const q of ['major', 'minor', 'major']) await page.getByTestId(`hear-${q}`).click();
  await expect(page.locator('.praise')).toBeVisible();
});

test('before the spelling snowmen are silver, the major/minor lanes are not offered', async ({ page }) => {
  await seedMajorMinor(page, 'snow:spell:C', false);
  await start(page);
  const q = await question(page);
  expect(q.lane).toBe('spell');
});

// #122: chord pairs. Screenshots go to $SHOTS when it is set.
const SHAPES = [
  { w: 1180, h: 820 },
  { w: 1280, h: 720 },
  { w: 820, h: 1180 },
  { w: 390, h: 844 },
] as const;
const PAIR = 'snow:pair:Bb:major+A:minor';
for (const { w, h } of SHAPES) {
  test(`Make B\u266D major and A minor: four notes, both chords on screen, no scroll at ${w}x${h}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await seedMajorMinor(page, PAIR);
    await start(page);
    await expect(page.getByTestId('snow-question')).toContainText('B\u266D major and A minor');
    await expect(page.locator('.snow-pairchord')).toHaveCount(2);
    await expect(page.locator('.snow-pair .snow-slot')).toHaveCount(4);
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBe(true);
    for (const b of await page.locator('.snow-pair .snow-slot').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await note(page, 'D');
    await note(page, 'F');
    await note(page, 'C');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/pair-${w}x${h}-three.png` });
    await note(page, 'E');
    await expect(page.locator('.praise')).toBeVisible();
    await expect(page.locator('.snow-reveal svg')).toBeVisible();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/pair-${w}x${h}-right.png` });
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBe(true);
  });
}

test('chord pair: fix a note in the first chord after entering the second; a wrong pair names the right chord; Got it stays in view at 390x844', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedMajorMinor(page, PAIR);
  await start(page);
  await note(page, 'Db'); // wrong third
  await note(page, 'F');
  await note(page, 'C');
  await page.locator('.snow-pair .snow-slot').first().click(); // clear just that note
  await expect(page.locator('.snow-pair .snow-slot').nth(1)).toHaveText('F');
  await note(page, 'D');
  await note(page, 'Eb'); // wrong: A minor is A-C-E
  await expect(page.getByTestId('continue')).toBeVisible();
  await expect(page.locator('.hint')).toContainText('B\u266D major was right');
  await expect(page.locator('.hint')).toContainText('A minor is A-C-E');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/pair-390x844-wrong.png` });
  const box = (await page.getByTestId('continue').boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(844);
});
