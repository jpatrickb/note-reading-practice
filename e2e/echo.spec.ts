import { type Page, expect, test } from '@playwright/test';
import { skipPlacement } from './skipPlacement';
import { budget } from './support/budget';
import { gameTile, openGame } from './support/menu';

// Echo: hear a reference note, then find the second note on the piano (relative pitch only).

test.use({ reducedMotion: 'reduce' });

// E2E_CPU_THROTTLE=6 slows the page's CPU like a slow iPad (Chromium only): the black-key tap timing must not depend on it.
test.beforeEach(async ({ page, browserName }) => {
  const rate = Number(process.env.E2E_CPU_THROTTLE ?? 0);
  if (rate > 1 && browserName === 'chromium') await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate });
});

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const STEPS: Record<string, number> = { stepUp: 1, stepDown: -1, skipUp: 2, skipDown: -2, fifthUp: 4, fifthDown: -4, octaveUp: 7, octaveDown: -7 };
/** The target key of an item id like echo:skipUp:G (the reference is in octave 4). */
function targetOf(id: string): string {
  const [, rung, letter] = id.split(':');
  const d = 4 * 7 + LETTERS.indexOf(letter!) + STEPS[rung!]!;
  return `${LETTERS[((d % 7) + 7) % 7]}${Math.floor(d / 7)}`;
}

const key = (page: Page, note: string) => page.locator('.piano').locator(`[data-note="${note}"]`);

async function start(page: Page, muted = false) {
  await page.addInitScript((m) => localStorage.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble'], muted: m })), muted);
  await page.goto('/');
  await openGame(page, 'echo');
  await skipPlacement(page);
}

async function itemId(page: Page): Promise<string> {
  await expect(page.locator('.piano__key[aria-disabled="true"]')).toHaveCount(0);
  return (await page.getByTestId('echo-question').getAttribute('data-item'))!;
}

test('the home screen offers Echo under Listen', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Listen' })).toBeVisible();
  await expect(gameTile(page, 'echo')).toHaveAttribute('aria-label', /Hear a note, find the next one/);
});

test('a perfect session; the reference is named and glows before every answer', async ({ page }) => {
  test.setTimeout(budget(90_000));
  await start(page);
  for (let i = 0; i < 20; i++) {
    const id = await itemId(page);
    const letter = id.split(':')[2]!;
    await expect(page.getByTestId('echo-question')).toContainText(`This is ${letter}`);
    await expect(page.locator('.piano__key--glow')).toHaveCount(1);
    await expect(page.locator('.piano__key--glow')).toHaveAttribute('data-note', `${letter}4`);
    await key(page, targetOf(id)).click();
  }
  await expect(page.getByTestId('score')).toHaveText('20 of 20 right', { timeout: 8000 });
});

test('"Hear it again" replays without answering', async ({ page }) => {
  await start(page);
  const id = await itemId(page);
  await page.getByTestId('echo-replay').click();
  await page.getByTestId('echo-replay').click();
  await expect(page.getByTestId('continue')).toHaveCount(0);
  expect(await itemId(page)).toBe(id);
});

test('a wrong key says how far off it was, kindly, and waits', async ({ page }) => {
  await start(page);
  const id = await itemId(page);
  const target = targetOf(id);
  const wrong = ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4'].find((n) => n !== target && n !== `${id.split(':')[2]}4`)!;
  await key(page, wrong).click();
  await expect(page.locator('.hint__lead')).toContainText(/white keys? too (high|low)/);
  await expect(page.getByTestId('continue')).toBeVisible();
});

test('with sound off, Echo says it needs sound and nothing can be answered', async ({ page }) => {
  await start(page, true);
  await expect(page.getByTestId('echo-status')).toContainText('Echo needs sound');
  await expect(page.locator('.echo__idk')).toBeDisabled();
  await page.getByRole('button', { name: 'Turn sound on' }).click();
  await expect(page.getByTestId('echo-status')).not.toContainText('needs sound');
  await expect(page.locator('.echo__idk')).toBeEnabled();
});

// ── the replay after a miss (#171) ──

/** Counts every note the synth starts and logs which key glows as it changes (the reference, then each replayed note). */
async function spy(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __starts: number; __glow: string[] };
    w.__starts = 0;
    w.__glow = [];
    for (const proto of [OscillatorNode.prototype, AudioBufferSourceNode.prototype]) {
      const start = proto.start as (this: unknown, ...a: unknown[]) => void;
      (proto as { start: unknown }).start = function (this: unknown, ...a: unknown[]) {
        w.__starts++;
        return start.apply(this, a);
      };
    }
    addEventListener('DOMContentLoaded', () => {
      new MutationObserver(() => {
        const g = document.querySelector('.piano__key--glow')?.getAttribute('data-note') ?? '';
        if (g && w.__glow[w.__glow.length - 1] !== g) w.__glow.push(g);
      }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true });
    });
  });
}
const starts = (page: Page) => page.evaluate(() => (window as unknown as { __starts: number }).__starts);
const glowLog = (page: Page) => page.evaluate(() => (window as unknown as { __glow: string[] }).__glow.slice());
const wrongKey = (id: string) => ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4'].find((n) => n !== targetOf(id) && n !== `${id.split(':')[2]}4`)!;

test('a wrong answer replays only the reference and the right note; "Hear it again" compares with the child\'s own, lighting each key', async ({ page }) => {
  test.setTimeout(budget(60_000));
  await spy(page);
  await start(page);
  const id = await itemId(page);
  const ref = `${id.split(':')[2]}4`;
  const wrong = wrongKey(id);
  await key(page, wrong).click();
  await expect(page.getByTestId('continue')).toBeVisible();
  // automatically: just the reference, then the right note, then back to the reference
  await expect.poll(async () => (await glowLog(page)).slice(-3).join(), { timeout: 20_000 }).toBe([ref, targetOf(id), ref].join());
  await page.waitForTimeout(500);
  expect(await glowLog(page)).not.toContain(wrong); // the child's own note is not replayed automatically
  // "Hear it again" compares: reference + right note, then reference + the child's own
  await page.evaluate(() => ((window as unknown as { __glow: string[] }).__glow.length = 0));
  const n = await starts(page);
  await page.getByTestId('echo-replay').click();
  await expect.poll(() => starts(page), { timeout: 5000 }).toBeGreaterThan(n);
  await expect.poll(async () => (await glowLog(page)).join(), { timeout: 20_000 }).toBe([ref, targetOf(id), ref, wrong, ref].join());
});

test('Got it stops the replay at once and the next question carries on', async ({ page }) => {
  await spy(page);
  await start(page);
  const id = await itemId(page);
  await key(page, wrongKey(id)).click();
  await expect.poll(async () => (await glowLog(page)).includes(targetOf(id)), { timeout: 8000 }).toBe(true);
  await page.getByTestId('echo-replay').click(); // start the longer comparison, then stop it
  await page.waitForTimeout(200);
  await page.getByTestId('continue').click();
  await expect(page.getByTestId('continue')).toHaveCount(0);
  await page.waitForTimeout(300); // the fade
  const n = await starts(page);
  await page.waitForTimeout(2500); // the comparison's later notes would have started in this time
  expect(await starts(page)).toBeLessThanOrEqual(n + 2); // only the new question's own pair may sound
  await expect(page.getByTestId('echo-question')).toBeVisible();
});

test('a right answer is never replayed: only references ever glow', async ({ page }) => {
  test.setTimeout(budget(40_000));
  await spy(page);
  await start(page);
  const id = await itemId(page);
  await key(page, targetOf(id)).click();
  await expect.poll(async () => (await page.getByTestId('echo-question').getAttribute('data-item')) !== id, { timeout: 8000 }).toBe(true);
  const next = (await page.getByTestId('echo-question').getAttribute('data-item'))!.split(':')[2];
  expect(await glowLog(page)).toEqual([...new Set([`${id.split(':')[2]}4`])].concat(`${next}4` === `${id.split(':')[2]}4` ? [] : [`${next}4`]));
});

test('with sound off after a miss, "Hear it again" plays nothing and Got it works at once', async ({ page }) => {
  await spy(page);
  await start(page);
  const id = await itemId(page);
  await key(page, wrongKey(id)).click();
  await page.getByRole('button', { name: 'Turn sound off' }).click();
  await page.waitForTimeout(300);
  const n = await starts(page);
  await page.getByTestId('echo-replay').click();
  await page.waitForTimeout(500);
  expect(await starts(page)).toBe(n);
  await page.getByTestId('continue').click();
  await expect(page.getByTestId('continue')).toHaveCount(0);
});

for (const [w, h] of [[390, 844], [820, 1180], [1180, 820]] as const) {
  test(`the miss feedback and replay fit at ${w}x${h}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await spy(page);
    await start(page);
    const id = await itemId(page);
    await key(page, wrongKey(id)).click();
    await expect(page.getByTestId('continue')).toBeInViewport();
    await expect(page.getByTestId('echo-replay')).toBeInViewport();
    await expect(page.locator('.hint__lead')).toContainText(/too (high|low)/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const box = await page.getByTestId('echo-replay').boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await page.screenshot({ path: `/tmp/claude-1000/-home-jpatrickb-Projects-note-reading-practice/096e9c16-44e2-431b-8772-e5bda4060117/scratchpad/builder-171/echo-miss-${w}x${h}.png` });
  });
}

// ── later rungs (#163): leaps of three and five keys, black-key half steps ──

const ORIGINALS = ['stepUp:C', 'stepDown:G', 'skipUp:F', 'skipDown:D', 'fifthUp:A', 'fifthDown:C', 'octaveUp:G', 'octaveDown:F'];

/** Seed Echo: only `open` items are open (fresh, never asked); the first forty are silver, so the later stages are allowed. */
async function seedLater(page: Page, open: string[], muted = false, originalsOpen = true) {
  await page.addInitScript(
    ([ids, m, orig]) => {
      if (localStorage.getItem('nrp:v1:state:echo')) return;
      const letters = 'CGFDA';
      const rungs = ['stepUp', 'stepDown', 'skipUp', 'skipDown', 'fifthUp', 'fifthDown', 'octaveUp', 'octaveDown'];
      const items: Record<string, unknown> = {};
      for (const rung of rungs)
        for (const l of letters) items[`echo:${rung}:${l}`] = { unlocked: orig, best: 1, m: 6, n: 9, c: 9, last: Date.now(), rt: 1500, s: 1000, silverDay: 1 };
      for (const id of ids!) items[id] = { unlocked: true, best: 0, m: 0, n: 0, c: 0, last: 0, rt: 0, s: 6, silverDay: -1 };
      localStorage.setItem('nrp:v1:state:echo', JSON.stringify({ version: 1, items, rtBaseline: 1500, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
      localStorage.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble'], muted: m }));
    },
    [open, muted, originalsOpen] as const,
  );
}
void ORIGINALS;

test('a black key before any black-key target is open is a tip, not an answer', async ({ page }) => {
  await seedLater(page, ['echo:fourthUp:C']);
  await page.goto('/');
  await openGame(page, 'echo');
  await skipPlacement(page);
  const id = await itemId(page);
  // Some question from the forty or the new leap is up: a black key is only a tip.
  await key(page, 'F#4').click();
  await expect(page.getByTestId('echo-tip')).toContainText('white key');
  await expect(page.getByTestId('continue')).toHaveCount(0);
  expect(await itemId(page)).toBe(id);
});

test('once a black-key target is open, every black key is a real answer on its second tap, on every question, and says how far off in half steps', async ({ page }) => {
  await seedLater(page, ['echo:halfUp:C']);
  await page.goto('/');
  await openGame(page, 'echo');
  await skipPlacement(page);
  const id = await itemId(page);
  expect(id).toMatch(/^echo:/);
  // The same on every question: the first tap of a black key only picks it (never the white-key tip), the second answers.
  await key(page, 'F#4').click();
  await expect(page.getByTestId('echo-tip')).toContainText('again');
  await expect(page.getByTestId('continue')).toHaveCount(0);
  await expect(page.locator('.echo__picked')).toHaveCount(1);
  // A stutter: a FRESH pick (by way of another black key) and two more taps, all in the same instant, so their gap is ~0 ms
  // however slow the browser is (#178: after the real tap above, a slow one is over 400 ms later and rightly answers).
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('.piano [data-note="G#4"]')!.click();
    const b = document.querySelector<HTMLElement>('.piano [data-note="F#4"]')!;
    b.click();
    b.click();
    b.click();
  });
  await expect(page.getByTestId('continue')).toHaveCount(0);
  await expect(page.locator('.echo__picked')).toHaveCount(1);
  await page.waitForTimeout(450); // a deliberate second tap: later is always fine, so this cannot flake
  await key(page, 'F#4').click();
  await expect(page.getByTestId('echo-tip')).toHaveText('');
  if (id === 'echo:halfUp:C') {
    await expect(page.locator('.hint__lead')).toContainText(/half steps? too (high|low)/);
  } else {
    await expect(page.locator('.hint__lead')).toContainText(/too (high|low)/);
  }
  await expect(page.getByTestId('continue')).toBeVisible();
});

test('a half step up from C: the right answer is the black key C♯ and it is named C♯', async ({ page }) => {
  await seedLater(page, ['echo:halfUp:C'], false, false); // the half step is the only open question
  await page.goto('/');
  await openGame(page, 'echo');
  await skipPlacement(page);
  expect(await itemId(page)).toBe('echo:halfUp:C');
  await key(page, 'C#4').click();
  await page.waitForTimeout(450);
  await key(page, 'C#4').click();
  await expect(page.locator('.piano__key--right')).toHaveCount(1);
});

test('with sound off a black key is not answered either', async ({ page }) => {
  await seedLater(page, ['echo:halfUp:C'], true);
  await page.goto('/');
  await openGame(page, 'echo');
  await skipPlacement(page);
  await expect(page.getByTestId('echo-status')).toContainText('Echo needs sound');
  await key(page, 'C#4').click({ force: true });
  await expect(page.getByTestId('continue')).toHaveCount(0);
  await expect(page.locator('.piano__key--right, .piano__key--wrong')).toHaveCount(0);
});

test('a tap meant for a white key that lands on a black one costs nothing: pick another key', async ({ page }) => {
  await seedLater(page, ['echo:halfUp:C']);
  await page.goto('/');
  await openGame(page, 'echo');
  await skipPlacement(page);
  const id = await itemId(page);
  // A white key that is NOT the answer (a right answer moves on by itself, with no "Got it" button).
  const target = id === 'echo:halfUp:C' ? 'C#4' : targetOf(id);
  const white = ['E4', 'F4', 'G4'].find((n) => n !== target)!;
  await key(page, 'D#4').click();
  await key(page, white).click(); // a different key: the pick is dropped, this one answers
  await expect(page.getByTestId('continue')).toBeVisible();
  await expect(page.locator('.piano__key[data-mark]').first()).toBeVisible();
  await expect(page.locator('.echo__picked')).toHaveCount(0);
});
