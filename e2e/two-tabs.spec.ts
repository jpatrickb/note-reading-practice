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

interface Opts {
  /** 'grant': a browser lock that never excludes (the merge alone, as the safety net); 'heartbeat': no Web Locks (an old iPad). */
  lock?: 'grant' | 'heartbeat';
  /** Tab B never hears about other tabs' storage changes (a missed or throttled event). */
  deafB?: boolean;
}

async function twoTabs(context: BrowserContext, seed: { name?: StudentState; letters?: StudentState } = {}, opts: Opts = {}) {
  if (opts.lock === 'grant') await context.addInitScript(() => Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_n: string, _o: unknown, cb: (l: unknown) => unknown) => Promise.resolve(cb({})) } }));
  if (opts.lock === 'heartbeat') await context.addInitScript(() => Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined }));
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
  if (opts.deafB) await b.addInitScript(() => window.addEventListener('storage', (e) => e.stopImmediatePropagation(), true));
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

/** Every toast that ever appears on the page, in order (a toast fades, so counting the ones on screen is a race). */
async function logToasts(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __toasts?: string[] };
    w.__toasts = [];
    new MutationObserver((records) => {
      for (const r of records) r.addedNodes.forEach((n) => n instanceof HTMLElement && n.classList.contains('toast') && w.__toasts!.push(n.textContent ?? ''));
    }).observe(document.body, { childList: true, subtree: true });
  });
}
const toasts = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { __toasts?: string[] }).__toasts ?? []);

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

  test('safety net, no lock at all: both tabs mid-session, the second folds the first one in and keeps playing', async ({ context }) => {
    const { a, b } = await twoTabs(context, {}, { lock: 'grant' });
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

  test('safety net, no lock: a running session is never changed by another tab\u2019s progress (its questions stay on what it started with)', async ({ context }) => {
    const { a, b } = await twoTabs(context, {}, { lock: 'grant' });
    await startLetters(b);
    await answer(b, 1);
    const open = new Set(Object.entries((await read(b, LM))!.items).filter(([, it]) => it.unlocked).map(([id]) => id));
    // Another tab saves a far richer Letter Math (every question open) while B's session runs.
    await a.evaluate((json) => localStorage.setItem('nrp:v1:state:letters', json), JSON.stringify(played.letters!));
    const seen: string[] = [];
    for (let i = 0; i < 6; i++) {
      seen.push((await b.getByTestId('lm-question').getAttribute('data-item'))!);
      await answer(b, 1);
    }
    // B's own engine may open a new question or two as it answers; it must not suddenly draw from the other tab's whole lane.
    expect(seen.filter((id) => !open.has(id)).length).toBeLessThanOrEqual(2);
    // The richer progress is not lost: it is in storage, merged.
    expect(unlocked(await read(b, LM))).toBeGreaterThan(open.size + 20);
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

  test('a load while the other tab is mid-session: told at once, the session ends after that answer, the load stands', async ({ context }) => {
    const { a, b } = await twoTabs(context, { letters: played.letters! });
    const low = decodeProfile(lowCode(), Date.now()).letters!;
    await startLetters(a);
    await question(a);
    await importCode(b, lowCode());
    const right = await question(a);
    await a.locator(`[data-answer="${right}"]`).click(); // this one answer is lost
    await expect(a.getByText(/replaced in another window/i)).toBeVisible();
    // The long note is read, not glimpsed: it is in a polite live region, stays well past the 3 s of a toast, and has an OK.
    await expect(a.locator('.toasts')).toHaveAttribute('aria-live', 'polite');
    await a.waitForTimeout(4500);
    await expect(a.getByTestId('notice')).toBeVisible();
    // The session ends at the next safe point (its summary), not at 20 answers.
    await expect(a.getByTestId('score')).toBeVisible();
    await expect(a.getByTestId('notice')).toBeVisible(); // still there on the summary
    await a.getByTestId('notice-ok').click();
    await expect(a.getByTestId('notice')).toHaveCount(0);
    expect(medals(await read(a, LM))).toBe(medals(low));
    expect(sumN(await read(a, LM))).toBe(sumN(low));
    // Its Save screen offers the code of what is stored now, not of what was replaced.
    await a.getByRole('button', { name: 'Home', exact: true }).click();
    await a.getByRole('button', { name: /Save/ }).first().click();
    const code = await a.getByTestId('progress-code').inputValue();
    expect(medals(decodeProfile(code, Date.now()).letters!)).toBe(medals(low));
  });

  test('a missed storage event changes nothing: leaving a replaced session still lands on the replacement, and the Save code is the new one', async ({ context }) => {
    const { a, b } = await twoTabs(context, { letters: played.letters! }, { deafB: true });
    const low = decodeProfile(lowCode(), Date.now()).letters!;
    await importCode(a, lowCode());
    await b.getByRole('button', { name: /Save/ }).first().click(); // B never heard: leaving for Save must still refresh it
    const code = await b.getByTestId('progress-code').inputValue();
    expect(medals(decodeProfile(code, Date.now()).letters!)).toBe(medals(low));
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
    // The window that restored is current at once: no "updated from another window" for its own restore.
    await b.waitForTimeout(300);
    // (read once: `toHaveCount(0)` would wait for the note to fade and pass)
    expect(await b.evaluate(() => document.querySelector('.toasts')?.textContent ?? '')).not.toMatch(/updated from another window/i);
    expect(medals(await read(b, LM))).toBe(medals(low));
    expect(medals(await read(b, NAME))).toBe(0); // the backup holds no Name It: exactly the backup is back

    const right = await question(a);
    await a.locator(`[data-answer="${right}"]`).click(); // A still has its old numbers: this one answer is not written, and A is told
    await expect(a.getByText(/replaced in another window/i)).toBeVisible();
    await expect(a.getByTestId('score')).toBeVisible(); // the session ends at the next safe point
    expect(medals(await read(b, LM))).toBe(medals(low));
    expect(medals(await read(b, NAME))).toBe(0);
    await a.getByRole('button', { name: 'Home', exact: true }).click();
    expect(medals(await read(a, LM))).toBe(medals(low));
    expect(medals(await read(a, NAME))).toBe(0);
    // And A plays normally again afterwards.
    await startLetters(a);
    await answer(a, 1);
    expect(sumN(await read(a, LM))).toBeGreaterThanOrEqual(sumN(low));
    // The tab that restored plays on normally too (it adopted the new generation).
    await stop(a);
    await b.getByRole('button', { name: 'Back' }).click();
    // The window that restored is current: leaving the Save screen does not tell it about a change "from another window".
    await expect(b.getByRole('button', { name: /Start/ })).toBeVisible();
    expect(await b.evaluate(() => document.querySelector('.toasts')?.textContent ?? '')).not.toMatch(/updated from another window/i);
    await startLetters(b);
    await answer(b, 1);
    expect(sumN(await read(b, LM))).toBeGreaterThan(sumN(low));
  });

  test('a restore keeps as its undo copy what ALL tabs saved, even from a tab that never heard of them', async ({ context }) => {
    const { a, b } = await twoTabs(context, {}, { deafB: true });
    await b.evaluate((progress) => localStorage.setItem('nrp:v1:sync-backup', JSON.stringify({ at: Date.now(), progress })), lowCode());
    await startLetters(a);
    await answer(a, 4);
    await stop(a);
    const aN = sumN(await read(a, LM));
    await b.getByRole('button', { name: /Save/ }).first().click();
    await b.getByTestId('restore-start').click();
    await b.getByTestId('restore-confirm').click();
    await expect(b.getByTestId('restore-done')).toBeVisible();
    const undo = JSON.parse((await b.evaluate(() => localStorage.getItem('nrp:v1:sync-backup'))) ?? '{}') as { progress: string };
    expect(sumN(decodeProfile(undo.progress, Date.now()).letters!)).toBeGreaterThanOrEqual(Math.min(aN, 4));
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

  test('an idle tab takes the other tab’s numbers without being rebuilt: no toast, no focus jump, and they are there when it next shows them', async ({ context }) => {
    const { a, b } = await twoTabs(context);
    await b.evaluate(() => {
      const el = document.querySelector('button.primary') as HTMLElement;
      el.setAttribute('data-mark', 'kept');
      el.focus();
    });
    await importCode(a, GOLDEN_CODES.v3Played!.code);
    await b.waitForTimeout(600);
    expect(await b.evaluate(() => document.activeElement?.getAttribute('data-mark'))).toBe('kept'); // the same node: home was not rebuilt
    await expect(b.locator('.toast')).toHaveCount(0);
    await b.getByRole('button', { name: /Save/ }).first().click();
    await b.getByRole('button', { name: 'Back' }).click();
    await expect(b.locator('.pill[aria-label$="silver"]').first()).not.toHaveAttribute('aria-label', '0 gold, 0 silver');
    await expect(b.getByText(/replaced in another window/i)).toHaveCount(0);
  });

  test('one window plays at a time: a second window is asked, and playing there takes over calmly', async ({ context }) => {
    const { a, b } = await twoTabs(context);
    await startLetters(a);
    await answer(a, 3);
    const aN = sumN(await read(a, LM));

    await b.getByRole('radio', { name: /Letter Math/ }).click();
    await b.getByRole('button', { name: /Start/ }).click();
    await expect(b.getByTestId('play-elsewhere')).toContainText('playing in another window');
    await expect(a.getByTestId('lm-question')).toBeVisible(); // A is untouched while B only asks
    await b.getByTestId('play-here').click();
    const skip = b.getByTestId('placement-skip');
    if (await skip.isVisible()) await skip.click();
    await question(b);
    // A ends calmly with its summary and a kind note; what it saved is kept.
    await expect(a.getByTestId('score')).toBeVisible();
    await expect(a.getByText(/started playing in another window/i)).toBeVisible();
    await answer(b, 2);
    expect(sumN(await read(b, LM))).toBeGreaterThanOrEqual(aN + 2 - 1);
    await stop(b);
  });

  test('"Not now" leaves the playing window alone, and a finished session lets the other window start with no question', async ({ context }) => {
    const { a, b } = await twoTabs(context);
    await startLetters(a);
    await answer(a, 1);
    await b.getByRole('radio', { name: /Letter Math/ }).click();
    await b.getByRole('button', { name: /Start/ }).click();
    await b.getByTestId('play-not-now').click();
    await expect(b.getByTestId('play-elsewhere')).toHaveCount(0);
    await expect(b.getByRole('button', { name: /Start/ })).toBeVisible();
    await expect(a.getByTestId('lm-question')).toBeVisible();
    await stop(a); // the lock is let go
    await b.getByRole('button', { name: /Start/ }).click();
    const skip = b.getByTestId('placement-skip');
    if (await skip.isVisible()) await skip.click();
    await question(b);
    await expect(b.getByTestId('play-elsewhere')).toHaveCount(0);
  });

  test('without Web Locks (an old iPad) a heartbeat key does the same job', async ({ context }) => {
    const { a, b } = await twoTabs(context, {}, { lock: 'heartbeat' });
    await startLetters(a);
    await answer(a, 2);
    await b.getByRole('radio', { name: /Letter Math/ }).click();
    await b.getByRole('button', { name: /Start/ }).click();
    await expect(b.getByTestId('play-elsewhere')).toBeVisible();
    await b.getByTestId('play-here').click();
    // Told by the storage event, not by the next beat (3 s later).
    await expect(a.getByTestId('score')).toBeVisible({ timeout: 1500 });
    await expect(a.getByText(/started playing in another window/i)).toBeVisible();
  });

  test('leaving the page (bfcache) lets go of the lock; coming back while another window plays ends the stale session calmly', async ({ context }) => {
    const { a, b } = await twoTabs(context);
    await startLetters(a);
    await answer(a, 2);
    await a.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
    await startLetters(b); // no question: A let go
    await expect(b.getByTestId('play-elsewhere')).toHaveCount(0);
    await question(b);
    await a.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await expect(a.getByText(/started playing in another window/i)).toBeVisible();
    await expect(a.getByTestId('lm-question')).toHaveCount(0);
  });

  test('a reload in the middle of a session (an app update) loses nothing and the window can play again at once', async ({ context }) => {
    const { a } = await twoTabs(context);
    await startLetters(a);
    await answer(a, 3);
    const n = sumN(await read(a, LM));
    await a.reload();
    expect(sumN(await read(a, LM))).toBe(n);
    await startLetters(a);
    await expect(a.getByTestId('play-elsewhere')).toHaveCount(0);
    await answer(a, 1);
    expect(sumN(await read(a, LM))).toBeGreaterThan(n - 1);
  });

  test('the question is a real modal: Tab stays inside it, Escape is "Not now", and nothing behind it can start a game', async ({ context }) => {
    const { a, b } = await twoTabs(context);
    await startLetters(a);
    await answer(a, 1);
    await b.getByRole('radio', { name: /Letter Math/ }).click();
    await b.getByRole('button', { name: /Start/ }).click();
    await expect(b.getByTestId('play-elsewhere')).toBeVisible();
    // Everything behind the question is inert and hidden from screen readers.
    await expect(b.locator('[inert][aria-hidden=true]')).toHaveCount(1);
    for (let i = 0; i < 4; i++) {
      await b.keyboard.press('Tab');
      expect(await b.evaluate(() => !!document.activeElement?.closest('[data-testid=play-elsewhere]'))).toBe(true);
    }
    // A second Start from behind (a script, or a screen reader) does not stack a second question or start a second game.
    await b.evaluate(() => (document.querySelector('.primary') as HTMLElement | null)?.click());
    await expect(b.getByTestId('play-elsewhere')).toHaveCount(1);
    await b.keyboard.press('Escape');
    await expect(b.getByTestId('play-elsewhere')).toHaveCount(0);
    await expect(b.getByTestId('lm-question')).toHaveCount(0); // B is not playing
    await expect(a.getByTestId('lm-question')).toBeVisible(); // and A was not ended
  });

  test('a takeover the browser never answers still starts the session here within a second, and A is left alone', async ({ context }) => {
    await context.addInitScript(() => {
      const real = navigator.locks.request.bind(navigator.locks) as (...args: unknown[]) => Promise<unknown>;
      Object.defineProperty(navigator, 'locks', {
        configurable: true,
        value: { request: (n: string, o: { steal?: boolean }, cb: unknown) => (o.steal ? new Promise(() => undefined) : real(n, o, cb)) },
      });
    });
    const { a, b } = await twoTabs(context);
    await startLetters(a);
    await answer(a, 1);
    await b.getByRole('radio', { name: /Letter Math/ }).click();
    await b.getByRole('button', { name: /Start/ }).click();
    await b.getByTestId('play-here').dblclick(); // two quick taps: still one yes
    const skip = b.getByTestId('placement-skip');
    await expect(skip.or(b.getByTestId('lm-question'))).toBeVisible({ timeout: 2500 });
    if (await skip.isVisible()) await skip.click();
    await question(b);
    await b.waitForTimeout(1200);
    await expect(b.getByTestId('play-elsewhere')).toHaveCount(0);
    await expect(b.getByText(/started playing in another window/i)).toHaveCount(0); // B did not end itself
    await expect(b.getByTestId('lm-question')).toBeVisible();
    await expect(a.getByTestId('lm-question')).toBeVisible(); // the steal never happened, so A was not told
  });

  test('letting go of the placement offer lets the other window start with no question; the offer itself holds the lock', async ({ context }) => {
    const { a, b } = await twoTabs(context);
    await a.getByRole('radio', { name: /Letter Math/ }).click();
    await a.getByRole('button', { name: /Start/ }).click();
    await expect(a.getByTestId('placement-offer')).toBeVisible();
    await b.getByRole('radio', { name: /Letter Math/ }).click();
    await b.getByRole('button', { name: /Start/ }).click();
    await expect(b.getByTestId('play-elsewhere')).toBeVisible();
    await b.getByTestId('play-not-now').click();
    await a.getByRole('button', { name: 'Back' }).click();
    await expect(a.getByRole('button', { name: /Start/ })).toBeVisible();
    await b.getByRole('button', { name: /Start/ }).click();
    await expect(b.getByTestId('play-elsewhere')).toHaveCount(0);
    await expect(b.getByTestId('placement-offer')).toBeVisible();
  });

  test('a window that gains focus with nothing new is not rebuilt', async ({ context }) => {
    const { b } = await twoTabs(context);
    await b.evaluate(() => {
      const el = document.querySelector('button.primary') as HTMLElement;
      el.setAttribute('data-mark', 'kept');
      el.focus();
    });
    await b.evaluate(() => window.dispatchEvent(new Event('focus')));
    await b.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(await b.evaluate(() => document.activeElement?.getAttribute('data-mark'))).toBe('kept');
  });

  test('a window that never heard about the other one still starts from the newest progress (no placement offer for a lane another window played)', async ({ context }) => {
    const { a, b } = await twoTabs(context, {}, { deafB: true });
    await a.evaluate((json) => localStorage.setItem('nrp:v1:state:letters', json), JSON.stringify(played.letters!));
    await b.getByRole('radio', { name: /Letter Math/ }).click();
    await b.getByRole('button', { name: /Start/ }).click();
    // B's own copy of the lane is empty (it would offer the placement round); the stored progress says otherwise.
    await expect(b.getByTestId('lm-question')).toBeVisible();
    await expect(b.getByTestId('placement-offer')).toHaveCount(0);
  });

  test('back from the cache after the other window played: the old session ends calmly instead of going on from old numbers', async ({ context }) => {
    const { a, b } = await twoTabs(context);
    await startLetters(a);
    await answer(a, 2);
    await a.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
    await startLetters(b);
    await answer(b, 2);
    await stop(b); // B finished and let go: the lock is free again
    await a.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await expect(a.getByText(/updated in another window/i)).toBeVisible();
    await expect(a.getByTestId('lm-question')).toHaveCount(0);
  });

  test('progress from a newer version of the game is not overwritten, and the family is told once that playing here is not saved', async ({ context }) => {
    await context.addInitScript(() => {
      if (!localStorage.getItem('nrp:test:future')) {
        localStorage.setItem('nrp:test:future', '1');
        localStorage.setItem('nrp:v1:state:letters', JSON.stringify({ version: 2, items: {}, from: 'tomorrow' }));
      }
    });
    const { a } = await twoTabs(context);
    await logToasts(a);
    await startLetters(a);
    await answer(a, 2);
    // Said once, and not over a question: it waits until the session is over.
    expect((await toasts(a)).filter((t) => /newer version of the game/i.test(t))).toHaveLength(0);
    await stop(a);
    expect((await toasts(a)).filter((t) => /newer version of the game/i.test(t))).toHaveLength(1);
    await expect(a.getByTestId('notice')).toHaveCount(1);
    // It never follows the child into the next game (on a phone it would cover the question), and comes back afterwards.
    await startLetters(a);
    await question(a);
    await expect(a.getByTestId('notice')).toHaveCount(0);
    await stop(a);
    await expect(a.getByTestId('notice')).toHaveCount(1);
    expect(await a.evaluate(() => localStorage.getItem('nrp:v1:state:letters'))).toBe(JSON.stringify({ version: 2, items: {}, from: 'tomorrow' }));
  });

  test('a full device says once, kindly, that progress is not being saved', async ({ context }) => {
    const { a } = await twoTabs(context);
    await logToasts(a);
    await startLetters(a);
    await a.evaluate(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k: string, v: string) {
        if (k.startsWith('nrp:v1:state')) throw new DOMException('full', 'QuotaExceededError');
        return set.call(this, k, v);
      };
    });
    await answer(a, 2);
    expect((await toasts(a)).filter((t) => /couldn’t be saved on this device/i.test(t))).toHaveLength(0);
    await stop(a);
    expect((await toasts(a)).filter((t) => /couldn’t be saved on this device/i.test(t))).toHaveLength(1);
  });

  test('a load while the other tab sits on the placement offer: the offer carries on from the replacement', async ({ context }) => {
    const { a, b } = await twoTabs(context);
    await a.getByRole('radio', { name: /Letter Math/ }).click();
    await a.getByRole('button', { name: /Start/ }).click();
    await expect(a.getByTestId('placement-offer')).toBeVisible();
    const low = decodeProfile(lowCode(), Date.now()).letters!;
    await importCode(b, lowCode());
    await a.getByTestId('placement-skip').click();
    await question(a);
    await answer(a, 1);
    const stored = await read(a, LM);
    expect(sumN(stored)).toBeGreaterThanOrEqual(sumN(low)); // the replacement is the base, not a fresh learner
    expect(unlocked(stored)).toBeGreaterThanOrEqual(unlocked(low));
  });
});

// Two tabs with sync on, end to end (the service is mocked, never the real one).
test.describe('two tabs with sync on', () => {
  const CODE = 'plum-tiger-river-kite-42';
  type Api = {
    record: { progress: string; version: number } | null;
    puts: number;
    hold: Promise<void> | null;
    /** The windows whose GET reached the service, in order (a GET waiting on `hold` is counted when it arrives). */
    gets?: Page[];
  };
  async function mock(context: BrowserContext, api: Api) {
    await context.route('**/api/health', (r) => r.fulfill({ status: 200, headers: { date: new Date().toUTCString() }, contentType: 'application/json', body: '{"ok":true,"pepper":true}' }));
    await context.route('**/api/sync', async (route) => {
      const req = route.request();
      const json = (status: number, body: unknown) => route.fulfill({ status, headers: { date: new Date().toUTCString() }, contentType: 'application/json', body: JSON.stringify(body) });
      if (req.method() === 'GET') {
        api.gets?.push(req.frame().page()!);
        await api.hold;
        return api.record ? json(200, { ...api.record, updatedAt: Date.now() }) : json(404, { error: 'not_found' });
      }
      const body = JSON.parse(req.postData() ?? '{}') as { progress: string; baseVersion: number };
      if (!api.record && body.baseVersion === 0) {
        api.puts++;
        api.record = { progress: body.progress, version: 1 };
        return json(201, { version: 1, updatedAt: Date.now() });
      }
      if (!api.record || api.record.version !== body.baseVersion) return json(409, { error: 'conflict', current: api.record ? { ...api.record, updatedAt: Date.now() } : undefined });
      api.puts++;
      api.record = { progress: body.progress, version: api.record.version + 1 };
      return json(200, { version: api.record.version, updatedAt: Date.now() });
    });
  }
  async function syncTabs(context: BrowserContext, api: Parameters<typeof mock>[1], seed: { letters?: StudentState }, deafA = false) {
    await mock(context, api);
    await context.addInitScript(
      ([letters, code]) => {
        if (localStorage.getItem('nrp:test:seeded')) return;
        localStorage.setItem('nrp:test:seeded', '1');
        if (letters) localStorage.setItem('nrp:v1:state:letters', letters);
        localStorage.setItem('nrp:v1:sync', JSON.stringify({ code, lastSyncedAt: 1 }));
      },
      [seed.letters ? JSON.stringify(seed.letters) : null, CODE],
    );
    const a = await context.newPage();
    const b = await context.newPage();
    if (deafA) await a.addInitScript(() => window.addEventListener('storage', (e) => e.stopImmediatePropagation(), true));
    await a.goto('/');
    await b.goto('/');
    return { a, b };
  }
  const syncNow = async (page: Page) => {
    await page.getByRole('button', { name: /Save/ }).first().click();
    await page.getByTestId('sync-now').click();
  };

  test('a session in one tab reaches the service once, and the other tab neither loses nor re-sends it', async ({ context }) => {
    const api = { record: null as { progress: string; version: number } | null, puts: 0, hold: null as Promise<void> | null };
    const { a, b } = await syncTabs(context, api, {});
    await startLetters(a);
    await answer(a, 4);
    await stop(a);
    await syncNow(a);
    await expect.poll(() => api.puts).toBeGreaterThan(0);
    await a.waitForTimeout(2500); // every round of both tabs has finished
    const sent = decodeProfile(api.record!.progress, Date.now()).letters!;
    expect(sumN(sent)).toBeGreaterThanOrEqual(1);
    const before = api.puts;
    await syncNow(b); // B follows A's saves from storage: nothing new to send
    await b.waitForTimeout(1500);
    expect(api.puts).toBe(before);
    expect(sumN(await read(b, LM))).toBe(sumN(await read(a, LM)));
  });

  // Both windows' launch rounds are held at the service on purpose (no timing luck): each has read the old progress and waits.
  // Then one window replaces the progress and the rounds are let go. Nothing may be sent, and each round must end by itself
  // (a fresh round follows: a second GET from the window).
  async function heldRounds(context: BrowserContext, closeA: boolean) {
    const low = lowerLetters();
    const lowProgress = encodeProfile({ letters: low }, Date.now());
    const gets: Page[] = [];
    const api: Api = { record: { progress: lowProgress, version: 100 }, puts: 0, hold: null, gets };
    let release!: () => void;
    api.hold = new Promise<void>((r) => (release = r));
    const { a, b } = await syncTabs(context, api, { letters: played.letters! }, true); // A misses the storage event: only the round's own check can stop it
    await expect.poll(() => [a, b].every((p) => gets.includes(p)), { timeout: 15_000 }).toBe(true); // the launch round of each window is waiting at the GET
    if (closeA) await a.close();
    return { a, b, api, gets, low, lowProgress, release: () => release() };
  }

  test('progress replaced in another window while a round is on the wire is never sent', async ({ context }) => {
    const { a, b, api, gets, low, release } = await heldRounds(context, false);
    await importCode(b, lowCode()); // B replaces the progress on purpose while A's round (and B's own) wait
    api.hold = null;
    release();
    // B's old round ends and a fresh one follows (1.5 s later): by then A's released round has long had the chance to send. (A
    // is stale and deaf, so it starts no fresh round before it takes up the storage.)
    await expect.poll(() => gets.filter((p) => p === b).length, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
    await a.waitForTimeout(500);
    expect(api.puts).toBe(0); // neither window's old, higher progress was sent
    expect(medals(await read(b, LM))).toBe(medals(low));
  });

  test('progress replaced in the same window while its own round is on the wire is never sent (#175)', async ({ context }) => {
    const { b, api, gets, low, release } = await heldRounds(context, true);
    await importCode(b, lowCode()); // the window that is waiting loads a lower progress code
    api.hold = null;
    release();
    await expect.poll(() => gets.filter((p) => p === b).length, { timeout: 15_000 }).toBeGreaterThanOrEqual(2); // B's old round ended and a fresh one followed
    await b.waitForTimeout(500);
    expect(api.puts).toBe(0);
    expect(medals(await read(b, LM))).toBe(medals(low));
  });
  test('the Load screen says sync will bring back higher levels, only with sync on and a lower code', async ({ context, browser }) => {
    const api = { record: null as { progress: string; version: number } | null, puts: 0, hold: null as Promise<void> | null };
    const { a } = await syncTabs(context, api, { letters: played.letters! });
    await a.setViewportSize({ width: 390, height: 844 });
    await a.getByRole('button', { name: /Save/ }).first().click();
    await a.getByLabel('Progress code to load').fill(lowCode());
    await a.getByRole('button', { name: 'Load…' }).click();
    const note = a.getByTestId('import-sync-note');
    await expect(note).toBeVisible();
    await expect(note).toHaveText('Sync is on: the next sync brings back any higher levels already saved with your sync code, because sync never lowers a level.');
    await expect(a.getByTestId('confirm-import')).toBeInViewport();
    // Sync off (a fresh browser context, nothing seeded): no note.
    const off = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const p = await off.newPage();
    await p.addInitScript((l) => localStorage.setItem('nrp:v1:state:letters', l), JSON.stringify(played.letters));
    await p.goto('/');
    await p.getByRole('button', { name: /Save/ }).first().click();
    await p.getByLabel('Progress code to load').fill(lowCode());
    await p.getByRole('button', { name: 'Load…' }).click();
    await expect(p.getByTestId('import-less')).toBeVisible();
    await expect(p.getByTestId('import-sync-note')).toHaveCount(0);
    await off.close();
  });
});
