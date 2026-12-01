import { type Page, expect, test } from '@playwright/test';
import { skipPlacement } from './skipPlacement';
import { openGame } from './support/menu';

// Key Signatures: a signature on the staff, answered with the letter pad and its ♯/♭ keys.

/** Sharps (+) or flats (-) of each key; the order sharps and flats are added in. */
const COUNT: Record<string, number> = { G: 1, D: 2, A: 3, E: 4, F: -1, Bb: -2, Eb: -3, Ab: -4, C: 0 };
const SHARPS = 'FCGDAEB';
const FLATS = 'BEADGCF';

/** What a letter becomes in a key: 'F' in G major is 'F#'. */
function inKey(key: string, letter: string): string {
  const n = COUNT[key]!;
  const altered = n > 0 ? SHARPS.slice(0, n) : FLATS.slice(0, -n);
  return altered.includes(letter) ? `${letter}${n > 0 ? '#' : 'b'}` : letter;
}

async function tapAnswer(page: Page, answer: string) {
  if (answer.endsWith('#')) await page.locator('[data-modifier="sharp"]').click();
  if (answer.endsWith('b')) await page.locator('[data-modifier="flat"]').click();
  await page.locator(`.pad [data-answer="${answer[0]}"]`).click();
}

const itemId = async (page: Page) => (await page.getByTestId('ks-question').getAttribute('data-item'))!;

async function start(page: Page, clef?: 'Treble' | 'Bass' | 'Both') {
  await page.goto('/');
  await openGame(page, 'keysig', clef);
  await skipPlacement(page);
  await expect(page.locator('.pad__key:not([disabled])').first()).toBeVisible();
}

test('name the key: a signature on the staff, the ♯/♭ pad is always there, the right key is right', async ({ page }) => {
  await start(page);
  await expect(page.locator('[data-modifier="sharp"]')).toBeVisible(); // present on every question, so it says nothing
  await expect(page.locator('.staff--keysig')).toBeVisible();
  const id = await itemId(page);
  expect(id).toMatch(/^ks:(treble|bass):[A-G][b#]?$/);
  // The staff does not say the key before it is answered.
  await expect(page.locator('.staff--keysig text')).toHaveCount(0);
  // A right answer moves on by itself after about a second, so on a slow device the name can already be gone when a
  // locator looks: watch the staff for the name appearing instead of racing the next question.
  await page.evaluate(() => {
    const w = window as unknown as { __sawName: boolean; __sawRight: boolean };
    w.__sawName = false;
    w.__sawRight = false;
    new MutationObserver(() => {
      if (document.querySelector('.staff--keysig text')) w.__sawName = true;
      if (document.querySelector('.pad__key--right')) w.__sawRight = true;
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  });
  await tapAnswer(page, id.split(':')[2]!);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sawRight: boolean }).__sawRight)).toBe(true);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sawName: boolean }).__sawName)).toBe(true); // the key's name shows only now
});

test('a wrong answer explains with the teaching rule, after the answer only', async ({ page }) => {
  await start(page);
  await expect(page.getByText(/last sharp|second-to-last flat/)).toHaveCount(0);
  await page.locator('.pad [data-answer="?"]').click();
  await expect(page.getByText(/last sharp|second-to-last flat|One flat is always F major|No sharps and no flats/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Got it/ })).toBeVisible();
});

test('spell three notes in a key: the signature changes some of them', async ({ page }) => {
  await page.addInitScript(() => {
    const it = { unlocked: true, m: 4, s: 720, n: 8, c: 8, last: Date.now(), rt: 1500, best: 1, silverDay: 0 };
    const open = { unlocked: true, m: 0, s: 6, n: 0, c: 0, last: 0, rt: 0, best: 0, silverDay: -1 };
    const items: Record<string, unknown> = {};
    for (const k of ['G', 'F', 'D', 'Bb', 'C', 'A', 'Eb', 'E', 'Ab']) items[`ks:treble:${k}`] = it;
    items['ks:treble:in:G'] = open;
    // A treble reader's real choice (a lanes entry). With nothing chosen the switch is Both, the bass lane joins once treble is
    // solid, and its extra questions can use up the 20 of the session before the spelling question comes up.
    if (!localStorage.getItem('nrp:v1:settings')) localStorage.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble'], lanes: { keysig: ['treble'] }, muted: false }));
    if (!localStorage.getItem('nrp:v1:state:keysig')) {
      localStorage.setItem('nrp:v1:state:keysig', JSON.stringify({ version: 1, items, rtBaseline: 1500, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
    }
  });
  await start(page);
  // The engine asks the strong keys too: say "?" until the spelling question comes up.
  for (let i = 0; i < 60 && !(await itemId(page)).includes(':in:'); i++) {
    await page.locator('.pad [data-answer="?"]').click();
    await page.getByRole('button', { name: /Got it/ }).click();
    await expect(page.locator('.pad__key:not([disabled])').first()).toBeVisible();
  }
  await expect(page.locator('.staff-seq__group')).toHaveCount(3);
  await expect(page.locator('.ks-slot:not([hidden])')).toHaveCount(3);
  const letters = (await page.locator('.staff-seq__group').evaluateAll((gs) => gs.map((g) => g.getAttribute('data-note')![0]!)));
  // One wrong spelling first (the plain letters): wrong, with the rule shown afterwards.
  for (const l of letters) await tapAnswer(page, l);
  await expect(page.getByText(/the signature puts a (sharp|flat) on every/)).toBeVisible();
  await page.getByRole('button', { name: /Got it/ }).click();
  for (let i = 0; i < 40 && !(await itemId(page)).includes(':in:'); i++) {
    await page.locator('.pad [data-answer="?"]').click();
    await page.getByRole('button', { name: /Got it/ }).click();
    await expect(page.locator('.pad__key:not([disabled])').first()).toBeVisible();
  }
  const again = (await page.locator('.staff-seq__group').evaluateAll((gs) => gs.map((g) => g.getAttribute('data-note')![0]!)));
  for (const l of again) await tapAnswer(page, inKey((await itemId(page)).split(':')[3]!, l));
  await expect(page.locator('.staff-seq__group--right')).toHaveCount(3);
});

/** Open only these items (everything else stays locked), then start Key Signatures. */
async function startWith(page: Page, ids: string[], clef?: 'Treble' | 'Bass' | 'Both') {
  await page.addInitScript((open) => {
    const item = { unlocked: true, m: 0, s: 6, n: 0, c: 0, last: 0, rt: 0, best: 0, silverDay: -1 };
    const items: Record<string, unknown> = {};
    // The nine easy keys are open for a new student: close them, so only the wanted items are asked.
    for (const c of ['treble', 'bass']) for (const k of ['G', 'F', 'D', 'Bb', 'C', 'A', 'Eb', 'E', 'Ab']) items[`ks:${c}:${k}`] = { ...item, unlocked: false };
    for (const id of open) items[id] = item;
    if (!localStorage.getItem('nrp:v1:state:keysig')) {
      localStorage.setItem('nrp:v1:state:keysig', JSON.stringify({ version: 1, items, rtBaseline: 1500, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
    }
  }, ids);
  await start(page, clef);
}

test('minor keys: "Which minor key?", the relative-minor hint only after the answer', async ({ page }) => {
  await startWith(page, ['A', 'E', 'B', 'F#', 'D', 'G', 'C'].map((k) => `ks:treble:min:${k}`), 'Treble');
  await expect(page.getByText('Which minor key is this?')).toBeVisible();
  await expect(page.getByText(/share this signature/)).toHaveCount(0);
  const id = await itemId(page);
  expect(id).toMatch(/^ks:treble:min:[A-G][#b]?$/);
  await page.locator('.pad [data-answer="?"]').click();
  await expect(page.locator('.staff--keysig text')).toContainText('minor'); // the name shows only now
  await expect(page.getByText(/share this signature/)).toBeVisible();
  await expect(page.getByText(/minor third/).first()).toBeVisible();
});

test('seven sharps and seven flats are drawn, in either clef, and the key is named C♯ or C♭', async ({ page }) => {
  await startWith(page, ['ks:treble:C#', 'ks:treble:Cb', 'ks:bass:C#', 'ks:bass:Cb'], 'Both');
  const id = await itemId(page);
  await expect(page.locator('.staff__keysig-acc')).toHaveCount(7);
  await tapAnswer(page, id.split(':')[2]!);
  await expect(page.locator('.pad__key--right').first()).toBeVisible();
  await expect(page.locator('.staff--keysig text')).toContainText(/C[♯♭]/);
});
