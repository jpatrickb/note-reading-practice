import { type Page, expect, test } from '@playwright/test';

// Compose taps pick the nearest open ghost (#134). The mis-tap rate is measured with simulated finger error
// (a Gaussian, sigma 8 CSS px, around the ghost the child means) on the real staff at three widths and three
// numbers of open notes. "Before" is the old rule (the row at the tap's height, computed from the same
// geometry); "after" is what the page really does (real pointer events, the chosen ghost read from the DOM).

const ALL = ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5', 'D5', 'E5', 'F5', 'G5', 'A5', 'B5', 'C6', 'B3', 'A3'];
const SIZES = [
  { name: 'phone 390', width: 390, height: 844 },
  { name: 'iPad 820', width: 820, height: 1180 },
  { name: 'wide 1180', width: 1180, height: 820 },
];
const OPEN = [5, 9, 17];
const SIGMA = 8;
const SAMPLES = 400;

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
async function measure(page: Page, sigma: number, samples: number): Promise<Measured> {
  return page.evaluate(
    ([sg, n]) => {
      let a = 12345;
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
    [sigma, samples] as const,
  );
}

const results: { size: string; open: number; m: Measured }[] = [];

for (const size of SIZES) {
  for (const open of OPEN) {
    test(`mis-tap rate, ${size.name}, ${open} notes open`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await seed(page, ALL.slice(0, open));
      await page.goto('/');
      await page.getByRole('button', { name: /Compose/ }).click();
      await expect(page.locator('.staff-input__open').first()).toBeVisible();
      // Every page of ghosts is measured (a page is one screenful of open notes), weighted by its ghosts.
      const pages: Measured[] = [];
      const higher = page.getByRole('button', { name: 'Show higher notes' });
      for (;;) {
        pages.push(await measure(page, SIGMA, SAMPLES));
        if ((await higher.count()) === 0 || (await higher.isDisabled())) break;
        await higher.click();
      }
      const m: Measured = {
        samples: pages.length * SAMPLES,
        before: pages.reduce((t, x) => t + x.before, 0) / pages.length,
        after: pages.reduce((t, x) => t + x.after, 0) / pages.length,
        minGap: Math.min(...pages.map((x) => x.minGap)),
      };
      results.push({ size: size.name, open, m });
      console.log(`MISTAP pages=${pages.length} ${size.name} open=${open} before=${(m.before * 100).toFixed(1)}% after=${(m.after * 100).toFixed(1)}% gap=${m.minGap.toFixed(1)}px`);
      expect(m.after).toBeLessThan(0.1);
      expect(m.after).toBeLessThan(m.before / 4);
    });
  }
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
