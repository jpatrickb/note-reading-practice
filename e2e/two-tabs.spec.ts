import { type BrowserContext, type Page, expect, test } from '@playwright/test';
import { decodeProfile, encodeProfile } from '../src/core/codec';
import type { StudentState } from '../src/core/engine';
import { GOLDEN_CODES } from '../tests/fixtures/codes';

// Two tabs of one browser share storage (#154). Each keeps its own in-memory progress, so saving used to
// let the last tab win. Pages of ONE context share localStorage, like two Safari tabs.

test.use({ serviceWorkers: 'block' });

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const shift = (l: string, n: number) => LETTERS[(((LETTERS.indexOf(l) + n) % 7) + 7) % 7]!;
function steps(rung: string): number {
  if (rung === 'after') return 1;
  if (rung === 'before') return -1;
  if (rung === 'skipUp') return 2;
  if (rung === 'skipDown') return -2;
  const size = Number(rung.slice(-1));
  return rung.startsWith('up') ? size - 1 : 1 - size;
}

const LM = 'nrp:v1:state:letters';
const NAME = 'nrp:v1:state';
const played = GOLDEN_CODES.v3Played!.expected;

const read = async (page: Page, key: string): Promise<StudentState | null> => JSON.parse((await page.evaluate((k) => localStorage.getItem(k), key)) ?? 'null') as StudentState | null;
const sumN = (s: StudentState | null) => Object.values(s?.items ?? {}).reduce((t, i) => t + i.n, 0);
const medals = (s: StudentState | null) => Object.values(s?.items ?? {}).filter((i) => i.best > 0).length;
const unlocked = (s: StudentState | null) => Object.values(s?.items ?? {}).filter((i) => i.unlocked).length;

async function twoTabs(context: BrowserContext, seed: { name?: StudentState; letters?: StudentState } = {}) {
  await context.addInitScript(
    ([name, letters]) => {
      if (localStorage.getItem('nrp:test:seeded')) return;
      localStorage.setItem('nrp:test:seeded', '1');
      if (name) localStorage.setItem('nrp:v1:state', name);
      if (letters) localStorage.setItem('nrp:v1:state:letters', letters);
    },
    [seed.name ? JSON.stringify(seed.name) : null, seed.letters ? JSON.stringify(seed.letters) : null],
  );
  const a = await context.newPage();
  const b = await context.newPage();
  await a.goto('/');
  await b.goto('/');
  return { a, b };
}

async function question(page: Page): Promise<string> {
  await expect(page.locator('.pad__key:not([disabled])').first()).toBeVisible();
  const [, rung, start] = (await page.getByTestId('lm-question').getAttribute('data-item'))!.split(':') as [string, string, string];
  return shift(start, steps(rung));
}

async function startLetters(page: Page) {
  await page.getByRole('radio', { name: /Letter Math/ }).click();
  await page.getByRole('button', { name: /Start/ }).click();
  const skip = page.getByTestId('placement-skip');
  if (await skip.isVisible()) await skip.click();
}

/** Answer `n` Letter Math questions right (each is saved when answered). Stays on the play screen. */
async function answer(page: Page, n: number) {
  for (let i = 0; i < n; i++) {
    const right = await question(page);
    await page.locator(`[data-answer="${right}"]`).click();
    await expect(page.locator('.pad__key--right')).toBeVisible();
    await expect(page.locator('.pad__key--right')).toHaveCount(0); // the next question is up
  }
}

const stop = async (page: Page) => {
  await page.getByRole('button', { name: 'Stop and go home' }).click();
  await expect(page.getByRole('button', { name: /Start/ })).toBeVisible();
};

/** A lower copy of Letter Math progress, as a progress code would carry it. */
function lowerLetters(): StudentState {
  const low = structuredClone(played.letters!);
  for (const it of Object.values(low.items)) {
    it.best = 0;
    it.silverDay = -1;
    it.n = Math.min(it.n, 3);
    it.c = Math.min(it.c, it.n);
    it.m = 0;
    it.s = 6;
  }
  return low;
}
const lowCode = () => encodeProfile({ letters: lowerLetters() }, Date.now());

async function importCode(page: Page, code: string) {
  await page.getByRole('button', { name: /Save/ }).first().click();
  await page.getByLabel('Progress code to load').fill(code);
  await page.getByRole('button', { name: 'Load…' }).click();
  await page.getByTestId('confirm-import').click();
  await expect(page.getByRole('button', { name: /Start/ })).toBeVisible();
}

test.describe('two tabs, one browser', () => {
  test('same mode: a tab that played earlier is not overwritten by one that loaded before it', async ({ context }) => {
    const { a, b } = await twoTabs(context);
    await startLetters(a);
    await answer(a, 6);
    await stop(a);
    const afterA = await read(a, LM);
    expect(sumN(afterA)).toBe(6);

    // B was opened before A played and still shows the old numbers; it now plays a little.
    await startLetters(b);
    await answer(b, 2);
    await stop(b);
    const stored = await read(b, LM);
    expect(sumN(stored)).toBeGreaterThanOrEqual(8);
    expect(unlocked(stored)).toBeGreaterThanOrEqual(unlocked(afterA));
  });

  test('same mode, both mid-session: the second tab folds the first one in and keeps playing', async ({ context }) => {
    const { a, b } = await twoTabs(context);
    await startLetters(b);
    await question(b); // B's session is running, on empty progress
    await startLetters(a);
    await answer(a, 5);
    const afterA = await read(a, LM);
    await answer(b, 2); // B saves while A's progress is in storage
    const stored = await read(b, LM);
    expect(sumN(stored)).toBeGreaterThanOrEqual(sumN(afterA));
    expect(unlocked(stored)).toBeGreaterThanOrEqual(unlocked(afterA));
    // B is still on its question: nothing was swapped under it.
    await expect(b.getByTestId('lm-question')).toBeVisible();
    await stop(b);
    await stop(a);
  });

  test('different modes: loading a code that carries one mode leaves the other mode alone', async ({ context }) => {
    const { a, b } = await twoTabs(context);
    await startLetters(a);
    await answer(a, 4);
    await stop(a);
    const letters = await read(a, LM);
    // B (stale: it has never seen Letter Math played) loads a Name It-only code.
    await importCode(b, encodeProfile({ name: played.name }, Date.now()));
    expect(medals(await read(b, NAME))).toBe(medals(decodeProfile(encodeProfile({ name: played.name }, Date.now()), Date.now()).name));
    expect(sumN(await read(b, LM))).toBe(sumN(letters));
  });

  test('a load replaces on purpose: a stale tab playing on does not bring the old progress back', async ({ context }) => {
    const { a, b } = await twoTabs(context, { letters: played.letters! });
    const code = lowCode();
    const low = decodeProfile(code, Date.now()).letters!;
    expect(medals(low)).toBeLessThan(medals(played.letters!));
    await importCode(b, code);
    expect(medals(await read(b, LM))).toBe(medals(low));

    // A still holds the old, higher progress in memory. It plays; the replacement must stand.
    await startLetters(a);
    await answer(a, 3);
    const stored = await read(a, LM);
    expect(medals(stored)).toBeLessThanOrEqual(medals(low) + 3); // at most one new medal per answer
    expect(medals(stored)).toBeLessThan(medals(played.letters!) - 20);
    await stop(a);
  });

  test('a load while the other tab is mid-session: the session carries on, the load stands, and a kind note follows', async ({ context }) => {
    const { a, b } = await twoTabs(context, { letters: played.letters! });
    const low = decodeProfile(lowCode(), Date.now()).letters!;
    await startLetters(a);
    await question(a);
    await importCode(b, lowCode());
    await answer(a, 2);
    // Not swapped under the question: A is still playing.
    await expect(a.getByTestId('lm-question')).toBeVisible();
    expect(medals(await read(a, LM))).toBeLessThanOrEqual(medals(low) + 2);
    await a.getByRole('button', { name: 'Stop and go home' }).click();
    await expect(a.getByText(/replaced in another window/i)).toBeVisible();
    await expect(a.getByRole('button', { name: /Start/ })).toBeVisible();
    expect(medals(await read(a, LM))).toBeLessThanOrEqual(medals(low) + 2);
  });

  test('restore from the sync backup while the other tab plays: the restore stands and the other tab follows it after its session', async ({ context }) => {
    const { a, b } = await twoTabs(context, { name: played.name!, letters: played.letters! });
    const low = decodeProfile(lowCode(), Date.now()).letters!;
    await b.evaluate((progress) => localStorage.setItem('nrp:v1:sync-backup', JSON.stringify({ at: Date.now(), progress })), lowCode());
    await startLetters(a);
    await question(a);

    await b.getByRole('button', { name: /Save/ }).first().click();
    await b.getByTestId('restore-start').click();
    await b.getByTestId('restore-confirm').click();
    await expect(b.getByTestId('restore-done')).toBeVisible();
    expect(medals(await read(b, LM))).toBe(medals(low));
    expect(medals(await read(b, NAME))).toBe(0); // the backup holds no Name It: exactly the backup is back

    await answer(a, 2); // A still plays on its old numbers; nothing of them is written
    await expect(a.getByTestId('lm-question')).toBeVisible();
    expect(medals(await read(b, LM))).toBe(medals(low));
    expect(medals(await read(b, NAME))).toBe(0);
    await stop(a);
    await expect(a.getByText(/replaced in another window/i)).toBeVisible();
    expect(medals(await read(a, LM))).toBe(medals(low));
    expect(medals(await read(a, NAME))).toBe(0);
    // And A plays normally again afterwards.
    await startLetters(a);
    await answer(a, 1);
    expect(sumN(await read(a, LM))).toBeGreaterThanOrEqual(sumN(low));
  });

  test('settings: a change in one tab does not revert another tab’s change', async ({ context }) => {
    const { a, b } = await twoTabs(context);
    await a.getByRole('button', { name: /Theme/ }).click();
    await a.getByRole('radio', { name: 'Space' }).click();
    await a.getByRole('button', { name: 'Done' }).click();
    // B has no idea; it turns the sound off.
    await b.getByRole('button', { name: /Turn sound off/ }).first().click();
    const settings = JSON.parse((await a.evaluate(() => localStorage.getItem('nrp:v1:settings'))) ?? '{}') as { theme?: string; muted?: boolean };
    expect(settings.theme).toBe('space');
    expect(settings.muted).toBe(true);
  });

  test('an idle tab follows the other tab by itself, with no toast, medal or reload', async ({ context }) => {
    const { a, b } = await twoTabs(context);
    const pill = b.locator('.pill[aria-label$="silver"]').first();
    await expect(pill).toHaveAttribute('aria-label', '0 gold, 0 silver');
    await importCode(a, GOLDEN_CODES.v3Played!.code);
    // B sits on the home screen; the new numbers appear from the storage event alone.
    await expect(pill).not.toHaveAttribute('aria-label', '0 gold, 0 silver');
    await expect(b.locator('.toast')).toHaveCount(0);
    await expect(b.getByText(/replaced in another window/i)).toHaveCount(0);
  });
});
