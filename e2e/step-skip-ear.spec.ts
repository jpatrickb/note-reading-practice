import { type Page, expect, test } from '@playwright/test';
import { skipPlacement } from './skipPlacement';

// Step or Skip by ear (#109): a named first note, the pair sounds, name the interval and its direction. Seeded saves have
// reading silver on 2nd, 3rd, 5th and 8th (the gate open) and ONE by-ear item open, so the question is known.
// Screenshots go to $SHOTS when it is set.

const READING = ['treble', 'bass'].flatMap((clef) =>
  ['up2', 'up3', 'up4', 'down2', 'down3', 'down4', 'up5', 'down5', 'up8', 'down8', 'up6', 'down6', 'up7', 'down7'].map((k) => `ss:${clef}:${k}`),
);
const HEAR = ['up2', 'up3', 'up5', 'up8', 'down2', 'down3', 'down5', 'down8', 'up4', 'down4', 'up6', 'down6', 'up7', 'down7'].map((k) => `ss:hear:${k}`);
// The gate: reading well along (12 silver, among them 2nd, 3rd, 5th and 8th).
const GATE_SILVER = READING.slice(0, 12);

async function seed(page: Page, open: string, muted = false) {
  await page.addInitScript(
    ([ids, silverIds, one, m]) => {
      if (localStorage.getItem('nrp:v1:state:steps')) return;
      const items: Record<string, unknown> = {};
      for (const id of ids!) {
        const s = silverIds!.includes(id);
        items[id] = { unlocked: id === one, best: s ? 1 : 0, m: s ? 6 : 0, n: s ? 6 : 0, c: s ? 6 : 0, last: s ? Date.now() : 0, rt: 1500, s: s ? 1000 : 6, silverDay: s ? 1 : -1 };
      }
      localStorage.setItem('nrp:v1:state:steps', JSON.stringify({ version: 1, items, rtBaseline: 1500, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
      localStorage.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble'], muted: m }));
    },
    [[...READING, ...HEAR], GATE_SILVER, open, muted] as const,
  );
}

async function start(page: Page) {
  await page.goto('/');
  await page.getByRole('radio', { name: /Step or Skip/ }).click();
  await page.getByRole('button', { name: /Start/ }).click();
  await skipPlacement(page);
}

/** Questions are asked from the open items: keep answering "?" until the by-ear one is up (the seeded reading items are not open). */
const earQuestion = async (page: Page) => {
  await expect(page.getByTestId('ss-question')).toHaveAttribute('data-lane', 'hear');
};

/** Everything the app saved, as one string: a muted ear question must leave it byte-identical. */
const saved = (page: Page) => page.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()));
const PRESS = ['?', '/', 'r', 'R', '2', 'u', 'Backspace'];

const SHAPES = [
  { w: 1180, h: 820 },
  { w: 1280, h: 720 },
  { w: 820, h: 1180 },
  { w: 390, h: 844 },
] as const;

for (const { w, h } of SHAPES) {
  test(`by ear: a named first note, fourteen answers, no scroll at ${w}x${h}; a right answer shows both notes`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await seed(page, 'ss:hear:down5');
    await start(page);
    await earQuestion(page);
    await expect(page.locator('.ss-ear .pad__key[data-answer]:not(.pad__idk)')).toHaveCount(14);
    await expect(page.locator('.ss-prompt strong')).toHaveText(/^[A-G]$/);
    await expect(page.locator('svg.staff--seq .staff__note')).toHaveCount(1);
    await expect(page.getByTestId('ss-replay')).toBeVisible();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/ear-question-${w}x${h}.png` });
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBe(true);
    for (const b of await page.locator('.ss-ear .pad__key').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    for (const b of await page.locator('.ss-ear .pad__key').all()) expect((await b.boundingBox())!.width).toBeGreaterThanOrEqual(40);
    await page.locator('[data-answer="down5"]').click();
    await expect(page.locator('.praise')).toBeVisible();
    await expect(page.locator('svg.staff--seq .staff__note')).toHaveCount(2);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/ear-right-${w}x${h}.png` });
  });
}

test('by ear: a wrong direction explains itself and waits; replay is always there; no scroll at 1180x820', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await seed(page, 'ss:hear:up3');
  await start(page);
  await earQuestion(page);
  for (let i = 0; i < 4; i++) await page.getByTestId('ss-replay').click();
  await page.locator('[data-answer="down3"]').click();
  await expect(page.getByTestId('continue')).toBeVisible();
  await expect(page.getByTestId('ss-walk')).toContainText("That's not a 3rd down");
  await expect(page.locator('.hint')).toContainText('this one went up');
  await expect(page.getByTestId('ss-hear')).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/ear-wrong-1180x820.png` });
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBe(true);
});

test('by ear: sound goes off during the question: a kind message, nothing can be answered, a way out; no scroll at 390x844', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, 'ss:hear:up5');
  await start(page);
  await earQuestion(page);
  await page.getByRole('button', { name: 'Turn sound off' }).click();
  await expect(page.getByTestId('ss-ear-status')).toContainText('needs sound');
  await expect(page.locator('.ss-ear .pad__key').first()).toBeDisabled();
  await expect(page.locator('.ss-ear .pad__key:not([disabled])')).toHaveCount(0);
  await expect(page.getByTestId('ss-skip-ear')).toBeVisible();
  // Keys cannot answer it either ("?" and "/" included): the saved state stays byte-identical and nothing is scored.
  const before = await saved(page);
  for (const k of PRESS) await page.keyboard.press(k);
  await expect(page.getByTestId('continue')).toHaveCount(0);
  expect(await saved(page)).toBe(before);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/ear-nosound-390x844.png` });
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBe(true);
});

test('by ear: sound goes off mid-session: a way out with no score, and no more ear questions', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  // One hear item and one reading item open: the question is one or the other.
  await seed(page, 'ss:hear:up5');
  await page.addInitScript(() => {
    const raw = localStorage.getItem('nrp:v1:state:steps');
    if (raw && !localStorage.getItem('e2e-seeded')) {
      const st = JSON.parse(raw);
      st.items['ss:treble:up7'].unlocked = true;
      st.items['ss:treble:up7'].best = 0;
      localStorage.setItem('nrp:v1:state:steps', JSON.stringify(st));
      localStorage.setItem('e2e-seeded', '1');
    }
  });
  await start(page);
  const lane = async () => (await page.getByTestId('ss-question').getAttribute('data-lane'))!;
  await expect(page.getByTestId('ss-question')).toBeVisible();
  for (let i = 0; i < 40 && (await lane()) !== 'hear'; i++) {
    await page.locator('[data-answer="?"]:not([disabled])').first().click();
    await page.getByTestId('continue').click();
    await expect(page.getByTestId('ss-question')).toBeVisible();
  }
  expect(await lane()).toBe('hear');
  await page.getByRole('button', { name: 'Turn sound off' }).click();
  await expect(page.getByTestId('ss-ear-status')).toContainText('needs sound');
  await expect(page.locator('.ss-ear .pad__key:not([disabled])')).toHaveCount(0);
  const before = await saved(page);
  for (const k of PRESS) await page.keyboard.press(k);
  await expect(page.getByTestId('continue')).toHaveCount(0);
  expect(await saved(page)).toBe(before);
  await page.getByTestId('ss-skip-ear').click();
  await expect(page.getByTestId('ss-question')).toBeVisible();
  expect(await lane()).not.toBe('hear');
  await page.getByRole('button', { name: 'Turn sound on' }).click();
  for (let i = 0; i < 8; i++) {
    expect(await lane()).not.toBe('hear');
    await page.locator('[data-answer="?"]:not([disabled])').first().click();
    await page.getByTestId('continue').click();
    await expect(page.getByTestId('ss-question')).toBeVisible();
  }
});

test('by ear: a session started with the sound off has no ear questions', async ({ page }) => {
  await seed(page, 'ss:hear:up5', true);
  await page.addInitScript(() => {
    const raw = localStorage.getItem('nrp:v1:state:steps');
    if (raw && !localStorage.getItem('e2e-seeded')) {
      const st = JSON.parse(raw);
      st.items['ss:treble:up7'].unlocked = true;
      localStorage.setItem('nrp:v1:state:steps', JSON.stringify(st));
      localStorage.setItem('e2e-seeded', '1');
    }
  });
  await start(page);
  for (let i = 0; i < 10; i++) {
    await expect(page.getByTestId('ss-question')).toBeVisible();
    expect(await page.getByTestId('ss-question').getAttribute('data-lane')).not.toBe('hear');
    await page.locator('[data-answer="?"]:not([disabled])').first().click();
    await page.getByTestId('continue').click();
  }
});

test('by ear: pause and resume: sound off then on again wakes the same question, which can then be answered', async ({ page }) => {
  await seed(page, 'ss:hear:up5');
  await start(page);
  await earQuestion(page);
  const id = await page.getByTestId('ss-question').getAttribute('data-item');
  await page.getByRole('button', { name: 'Turn sound off' }).click();
  await expect(page.getByTestId('ss-ear-status')).toContainText('needs sound');
  await expect(page.locator('.ss-ear .pad__key:not([disabled])')).toHaveCount(0);
  await page.getByRole('button', { name: 'Turn sound on' }).click();
  await expect(page.getByTestId('ss-ear-status')).toBeHidden();
  expect(await page.getByTestId('ss-question').getAttribute('data-item')).toBe(id);
  await page.locator('[data-answer="up5"]').click();
  await expect(page.locator('.praise')).toBeVisible();
});
