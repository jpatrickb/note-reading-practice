import { type Page, expect, test } from '@playwright/test';

// Compose taps pick the nearest open ghost (#134). The mis-tap rate is measured with simulated finger error
// (a Gaussian, sigma 8 CSS px, around the ghost the child means) on the real staff at three widths and three
// numbers of open notes. "Before" is the old rule (the row at the tap's height, computed from the same
// geometry); "after" is what the page really does (real pointer events, the chosen ghost read from the DOM).

const ALL = ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5', 'D5', 'E5', 'F5', 'G5', 'A5', 'B5', 'C6', 'B3', 'A3'];
// Touch devices report a coarse pointer (6 notes per page); the desktop row has a mouse (9 per page).
const SIZES = [
  { name: 'phone 390', width: 390, height: 844, touch: true },
  { name: 'iPad 820', width: 820, height: 1180, touch: true },
  { name: 'iPad 1180', width: 1180, height: 820, touch: true },
  { name: 'desktop 1180', width: 1180, height: 820, touch: false },
];
const OPEN = [5, 9, 17];
/** Finger error in CSS px: a steady hand, and a 5 to 7 year old's. */
const SIGMAS = [8, 11];
const SEEDS = [11, 23, 37, 41, 59];
const SAMPLES = 200; // per page, per seed

async function seed(page: Page, silver: string[]) {
  await page.addInitScript((ids) => {
    if (localStorage.getItem('nrp:v1:state')) return;
    const items: Record<string, unknown> = {};
    for (const id of ids) items[`name:treble:${id}`] = { unlocked: true, best: 1, m: 0, n: 6, c: 6, last: 0, rt: 0, s: 6, silverDay: 0 };
    localStorage.setItem('nrp:v1:state', JSON.stringify({ version: 1, items, rtBaseline: 0, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
  }, silver);
}

interface Measured {
  samples: number;
  before: number;
  after: number;
  /** Smallest centre-to-centre distance between two ghosts on screen (CSS px). */
  minGap: number;
}

/** Simulate finger error around each ghost; returns mis-tap rates (0..1). */
async function measure(page: Page, sigma: number, samples: number, seed: number): Promise<Measured> {
  return page.evaluate(
    ([sg, n, seed0]) => {
      let a = seed0;
      const rnd = () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
      const wrap = document.querySelector<HTMLElement>('[data-testid="compose-input"]')!;
      const root = wrap.querySelector<HTMLElement>('[role="slider"]')!;
      const svg = root.querySelector('svg')!;
      const rect = svg.getBoundingClientRect();
      const vb = svg.viewBox.baseVal;
      const scale = Math.min(rect.width / vb.width, rect.height / vb.height);
      const offY = (rect.height - vb.height * scale) / 2;
      const heads = [...svg.querySelectorAll<SVGGElement>('.staff-input__open')].map((g) => {
        const r = g.querySelector('.staff-input__open-head')!.getBoundingClientRect();
        return { pos: Number(g.dataset.pos), x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      let gap = Infinity;
      for (const p of heads) for (const q of heads) if (p !== q) gap = Math.min(gap, Math.hypot(p.x - q.x, p.y - q.y));
      const low = Number(root.getAttribute('aria-valuemin'));
      const high = Number(root.getAttribute('aria-valuemax'));
      // The old rule: nearest position band at the tap's height (staff geometry: space 18, bottom line at y 130).
      const oldPos = (clientY: number) => {
        const y = vb.y + (clientY - rect.top - offY) / scale;
        return Math.min(high, Math.max(low, Math.floor(((130 - y) * 2) / 18 + 0.5)));
      };
      let bad0 = 0;
      let bad1 = 0;
      for (let i = 0; i < n; i++) {
        const t = heads[Math.floor(rnd() * heads.length)]!;
        const x = t.x + gauss() * sg;
        const y = t.y + gauss() * sg;
        if (oldPos(y) !== t.pos) bad0++;
        root.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch', clientX: x, clientY: y, button: 0, isPrimary: true }));
        const got = wrap.querySelector<HTMLElement>('.staff-input')?.dataset.ghost ?? wrap.dataset.ghost;
        if (got === undefined || Number(got) !== t.pos) bad1++;
        root.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch', clientX: x, clientY: y }));
      }
      return { samples: n, before: bad0 / n, after: bad1 / n, minGap: gap };
    },
    [sigma, samples, seed] as const,
  );
}

for (const size of SIZES) {
  test.describe(size.name, () => {
  test.use({ hasTouch: size.touch, isMobile: size.touch });
  for (const open of OPEN) {
    test(`mis-tap rate, ${size.name}, ${open} notes open`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await seed(page, ALL.slice(0, open));
      await page.goto('/');
      await page.getByRole('button', { name: /Compose/ }).click();
      await expect(page.locator('.staff-input__open').first()).toBeVisible();
      for (const sigma of SIGMAS) {
        // Every page of ghosts is measured, with several seeds, pooled (each page weighs the same).
        const runs: Measured[] = [];
        const higher = page.getByRole('button', { name: 'Show higher notes' });
        const lower = page.getByRole('button', { name: 'Show lower notes' });
        let pages = 1;
        for (;;) {
          for (const sd of SEEDS) runs.push(await measure(page, sigma, SAMPLES, sd));
          if ((await higher.count()) === 0 || (await higher.isDisabled())) break;
          await higher.click();
          pages++;
        }
        while ((await lower.count()) && !(await lower.isDisabled())) await lower.click();
        const mean = (f: (x: Measured) => number) => runs.reduce((t, x) => t + f(x), 0) / runs.length;
        const before = mean((x) => x.before);
        const after = mean((x) => x.after);
        const worstSeed = Math.max(...runs.map((x) => x.after));
        const gap = Math.min(...runs.map((x) => x.minGap));
        console.log(`MISTAP sigma=${sigma} ${size.name} open=${open} pages=${pages} before=${(before * 100).toFixed(1)}% after=${(after * 100).toFixed(1)}% worstRun=${(worstSeed * 100).toFixed(1)}% gap=${gap.toFixed(1)}px`);
        // Margins: pooled over every page and seed. At 8px the final rate stays under 10% and under a quarter of the
        // row rule's; at 11px (a 5 to 7 year old) under 10% on iPad (any number open); the phone with 17 open (about 21%) and a mouse with 17 open (about 18%) are weaker and bounded at 25%.
        expect(after).toBeLessThan(before / (sigma === 8 ? 4 : 3));
        if (sigma === 8) expect(after).toBeLessThan(0.1);
        else expect(after).toBeLessThan(size.name.startsWith('iPad') ? 0.1 : open === 17 ? 0.25 : 0.15); // phone and mouse with 17 open: 18-21%, said plainly in the PR
      }
    });
  }
  });
}

test('a real press shows the ghost it will choose; releasing places it, sliding off cancels', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, ALL);
  await page.goto('/');
  await page.getByRole('button', { name: /Compose/ }).click();
  const heads = page.locator('.staff-input__open .staff-input__open-head');
  const target = (await heads.nth(2).boundingBox())!;
  const row = Number(await page.locator('.staff-input__open').nth(2).getAttribute('data-pos'));
  const cx = target.x + target.width / 2;
  const cy = target.y + target.height / 2;
  const shots = process.env.SHOTS ?? info.outputDir;

  // Pressing a few px off the ghost (towards the row above) still lights up that ghost.
  await page.mouse.move(cx, cy - 5);
  await page.mouse.down();
  await expect(page.locator('.staff-input__pick-ring')).toHaveCount(1);
  await expect(page.getByTestId('compose-input')).toHaveAttribute('data-ghost', String(row));
  await page.screenshot({ path: `${shots}/press-390-17.png` });
  // Slide off the staff: cancelled, nothing placed.
  await page.mouse.move(cx, 5);
  await expect(page.locator('.staff-input__pick-ring')).toHaveCount(0);
  await page.mouse.up();
  await expect(page.locator('[data-testid="compose-song"] .staff-seq__group')).toHaveCount(0);

  // Press again, release: that note is placed.
  await page.mouse.move(cx + 3, cy - 5);
  await page.mouse.down();
  await page.mouse.up();
  const note = page.locator('[data-testid="compose-song"] .staff-seq__group');
  await expect(note).toHaveCount(1);
  const noteRow = await page.locator(`.staff-input__hit[data-pos="${row}"]`).getAttribute('data-note');
  await expect(note.first()).toHaveAttribute('data-note', noteRow!);
  await page.screenshot({ path: `${shots}/placed-390-17.png` });
});

// A mouse (the iPad project is touch, which would always mean 6), so the width alone decides.
test.describe('re-paging', () => {
test.use({ hasTouch: false, isMobile: false });
test('resizing or rotating re-pages the input staff, and a disabled page button looks disabled', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'the iPad project reports a touch screen (always 6 per page); Chromium covers the width rule');
  await page.setViewportSize({ width: 1180, height: 820 });
  await seed(page, ALL);
  await page.goto('/');
  await page.getByRole('button', { name: /Compose/ }).click();
  await expect(page.locator('.staff-input__open')).toHaveCount(9);
  await expect(page.locator('.staff-input__pager-label')).toHaveText('Notes 1 of 2');
  // A narrower window (a tablet rotated to portrait) means a finger: 6 at a time.
  await page.setViewportSize({ width: 800, height: 1000 });
  await expect(page.locator('.staff-input__open')).toHaveCount(6);
  await expect(page.locator('.staff-input__pager-label')).toHaveText('Notes 1 of 3');
  const lower = page.getByRole('button', { name: 'Show lower notes' });
  const higher = page.getByRole('button', { name: 'Show higher notes' });
  await expect(lower).toBeDisabled();
  const style = (b: typeof lower) => b.evaluate((e) => ({ border: getComputedStyle(e).borderTopStyle, bg: getComputedStyle(e).backgroundColor, color: getComputedStyle(e).color }));
  const off = await style(lower);
  const on = await style(higher);
  expect(off.border).toBe('dashed');
  expect(on.border).not.toBe('dashed');
  expect(off.bg).not.toBe(on.bg);
  expect(off.color).not.toBe(on.color);
});
});
