import { type Page, expect, test } from '@playwright/test';
import { encodeProfile } from '../src/core/codec';
import type { StudentState } from '../src/core/engine';
import { GOLDEN_CODES } from '../tests/fixtures/codes';
import { expectMenu, openGame, openTool } from './support/menu';

// Undo the load (#186): a mistaken load of a lower code is undone from Save / load; another window never writes the loaded progress back.

test.use({ serviceWorkers: 'block' });

const LM = 'nrp:v1:state:letters';
const played = GOLDEN_CODES.v3Played!.expected;

const read = async (page: Page, key: string): Promise<StudentState | null> => JSON.parse((await page.evaluate((k) => localStorage.getItem(k), key)) ?? 'null') as StudentState | null;
const medals = (s: StudentState | null) => Object.values(s?.items ?? {}).filter((i) => i.best > 0).length;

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

/** Window B plays Letter Math (it saves on each answer) and stops. */
async function playLetters(page: Page, n: number) {
  await openGame(page, 'letters');
  const skip = page.getByTestId('placement-skip');
  if (await skip.isVisible()) await skip.click();
  for (let i = 0; i < n; i++) {
    await expect(page.locator('.pad__key:not([disabled])').first()).toBeVisible();
    const [, rung, start] = (await page.getByTestId('lm-question').getAttribute('data-item'))!.split(':') as [string, string, string];
    await page.locator(`[data-answer="${shift(start, steps(rung))}"]`).click();
    await expect(page.locator('.pad__key--right')).toBeVisible();
    await expect(page.locator('.pad__key--right')).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'Stop and go home' }).click();
  await expectMenu(page);
}

async function loadCode(page: Page, code: string) {
  await openTool(page, /Save/);
  await page.getByLabel('Progress code to load').fill(code);
  await page.getByRole('button', { name: 'Load…' }).click();
  await page.getByTestId('confirm-import').click();
  await expectMenu(page);
}

test('load a lower code, undo it: the medals come back, and a second window does not write the loaded progress back', async ({ context }) => {
  await context.addInitScript(() => Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_n: string, _o: unknown, cb: (l: unknown) => unknown) => Promise.resolve(cb({})) } }));
  await context.addInitScript(
    ([name, letters]) => {
      if (localStorage.getItem('nrp:test:seeded')) return;
      localStorage.setItem('nrp:test:seeded', '1');
      localStorage.setItem('nrp:v1:state', name!);
      localStorage.setItem('nrp:v1:state:letters', letters!);
    },
    [JSON.stringify(played.name), JSON.stringify(played.letters)],
  );
  const a = await context.newPage();
  const b = await context.newPage();
  await a.goto('/');
  await b.goto('/');
  const before = medals(await read(a, LM));
  expect(before).toBeGreaterThan(0);

  // No load yet: nothing to undo.
  await openTool(a, /Save/);
  await expect(a.getByTestId('undo-card')).toHaveCount(0);
  await a.goto('/');

  await loadCode(a, lowCode());
  expect(medals(await read(a, LM))).toBe(0);

  await openTool(a, /Save/);
  await expect(a.getByTestId('undo-card')).toContainText('Loaded by mistake?');
  await a.getByTestId('undo-start').click();
  await expect(a.getByTestId('undo-modes')).toContainText('Letter Math');
  await expect(a.getByTestId('undo-effect')).toBeVisible();
  await a.getByTestId('undo-confirm').click();
  await expectMenu(a);
  expect(medals(await read(a, LM))).toBe(before);

  // Window B was opened before the load and never heard of it (it holds the old progress): it plays now, and its save must not bring back
  // the loaded progress nor mix in anything: the undone progress stays.
  await b.bringToFront();
  await playLetters(b, 2);
  expect(medals(await read(b, LM))).toBeGreaterThanOrEqual(before);
  expect(medals(await read(a, LM))).toBeGreaterThanOrEqual(before);

  // One level: the undone load is not offered again.
  await openTool(a, /Save/);
  await expect(a.getByTestId('undo-card')).toHaveCount(0);
});
