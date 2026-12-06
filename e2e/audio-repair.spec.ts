// Audio self-repair: a stuck AudioContext is replaced at the next tap, and decoded piano samples keep working on the new one.
// The stuck context is simulated by patching the page's AudioContext before the app starts. No absolute time assertions:
// every wait polls a condition.
import { type Page, expect, test } from '@playwright/test';
import { expectMenu, openGame, openTool } from './support/menu';

interface Probe {
  __ctxs: { state: string; closeCalled: boolean; sampleRate: number }[];
  __bufferSets: { ctx: number; ok: boolean; bufferRate: number; ctxRate: number }[];
  __decoded: number;
  __breakFirst(): void;
  __freezeFirst(): void;
  __NR_AUDIO_REPAIR__?: boolean;
}

/** Wrap AudioContext: record every context, optionally make the first one stuck (suspended whatever resume() does) and give the second a different sample rate. */
async function patchAudio(page: Page, opts: { repair: boolean; stuckFirst: boolean; secondRate?: number }) {
  await page.addInitScript((o) => {
    const w = window as unknown as Probe & Record<string, unknown>;
    w.__ctxs = [];
    w.__bufferSets = [];
    w.__decoded = 0;
    if (o.repair) w.__NR_AUDIO_REPAIR__ = true; // automated browsers keep repair off by default
    const Orig = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    let stuck = o.stuckFirst;
    const Patched = function (this: unknown, init?: AudioContextOptions) {
      const n = w.__ctxs.length;
      const c = new Orig(n === 1 && o.secondRate ? { ...init, sampleRate: o.secondRate } : init);
      const rec = { state: c.state, closeCalled: false, sampleRate: c.sampleRate };
      w.__ctxs.push(rec);
      const origClose = c.close.bind(c);
      c.close = () => {
        rec.closeCalled = true;
        return origClose();
      };
      if (n === 0) {
        w.__breakFirst = () => (stuck = true);
        // iOS after the page was hidden: state stays 'running', the clock stops.
        w.__freezeFirst = () => {
          const t = c.currentTime;
          Object.defineProperty(c, 'currentTime', { get: () => t });
        };
        const realState = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'state')!.get!;
        Object.defineProperty(c, 'state', { get: () => (stuck ? 'suspended' : realState.call(c)) });
        const origResume = c.resume.bind(c);
        c.resume = () => (stuck ? Promise.resolve() : origResume());
      }
      const origDecode = c.decodeAudioData.bind(c) as (...a: unknown[]) => Promise<AudioBuffer>;
      (c as unknown as { decodeAudioData: unknown }).decodeAudioData = (...a: unknown[]) => origDecode(...a).then((b) => (w.__decoded++, b));
      const origCreate = c.createBufferSource.bind(c);
      c.createBufferSource = () => {
        const src = origCreate();
        const desc = Object.getOwnPropertyDescriptor(AudioBufferSourceNode.prototype, 'buffer')!;
        Object.defineProperty(src, 'buffer', {
          set(b: AudioBuffer | null) {
            try {
              desc.set!.call(src, b);
              if (b) w.__bufferSets.push({ ctx: n, ok: true, bufferRate: b.sampleRate, ctxRate: c.sampleRate });
            } catch (e) {
              if (b) w.__bufferSets.push({ ctx: n, ok: false, bufferRate: b.sampleRate, ctxRate: c.sampleRate });
              throw e;
            }
          },
          get: () => desc.get!.call(src),
        });
        return src;
      };
      return c;
    } as unknown as typeof AudioContext;
    Patched.prototype = Orig.prototype;
    (window as unknown as { AudioContext: unknown }).AudioContext = Patched;
    (window as unknown as { webkitAudioContext: unknown }).webkitAudioContext = Patched;
  }, opts);
}

const probe = <T,>(page: Page, f: (w: Probe) => T) => page.evaluate((src) => new Function('w', `return (${src})(w)`)(window), f.toString()) as Promise<T>;
const ctxCount = (page: Page) => probe(page, (w) => w.__ctxs.length);

test('a stuck first context is replaced at a later tap, and the old one is closed', async ({ page }) => {
  const errs: string[] = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await patchAudio(page, { repair: true, stuckFirst: true });
  await page.goto('/');
  await expectMenu(page);
  await openGame(page, 'name'); // the first tap makes the context and "resumes" it (it stays suspended)
  await expect.poll(() => ctxCount(page)).toBeGreaterThanOrEqual(1);
  // Taps on an empty corner of the page: each is pointerdown, pointerup, click.
  await expect
    .poll(
      async () => {
        await page.mouse.click(2, 2);
        return ctxCount(page);
      },
      { intervals: [200], timeout: 20_000 },
    )
    .toBeGreaterThanOrEqual(2);
  expect(await probe(page, (w) => w.__ctxs[0]!.closeCalled)).toBe(true);
  expect(errs).toEqual([]);
});

test('without the switch (automated browsers), many taps never rebuild', async ({ page }) => {
  await patchAudio(page, { repair: false, stuckFirst: true });
  await page.goto('/');
  await expectMenu(page);
  await openGame(page, 'name');
  for (let i = 0; i < 8; i++) {
    await page.mouse.click(2, 2);
    await page.waitForTimeout(150); // pacing only: nothing asserts on time
  }
  expect(await ctxCount(page)).toBe(1);
});

test('decoded piano samples work on the rebuilt context, even at another sample rate', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    const rec = { unlocked: true, m: 2, s: 80, n: 8, c: 8, last: Date.now() - 3_600_000, rt: 1500, best: 1, silverDay: 1 };
    const items = Object.fromEntries(['C4', 'E4', 'D4'].map((id) => [`name:treble:${id}`, rec]));
    localStorage.setItem('nrp:v1:state', JSON.stringify({ version: 1, items, rtBaseline: 1500, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
    localStorage.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble'], muted: false }));
  });
  await patchAudio(page, { repair: true, stuckFirst: false, secondRate: 22050 });
  const errs: string[] = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto('/');
  await openGame(page, 'songs');
  await page.locator('.song-card[data-song="au-clair"]').click();
  await page.getByTestId('song-playalong').click();
  const key = page.locator('.piano__key[data-midi="60"]');
  await key.click();
  await expect.poll(() => probe(page, (w) => w.__decoded), { timeout: 30_000 }).toBeGreaterThan(20); // the piano is decoded on the first context
  await probe(page, (w) => w.__breakFirst());
  // Taps until the app has replaced the context (the first one now reads as stuck), then notes on the second.
  await expect
    .poll(
      async () => {
        await page.mouse.click(2, 2);
        return ctxCount(page);
      },
      { intervals: [200], timeout: 20_000 },
    )
    .toBeGreaterThanOrEqual(2);
  const decodedBefore = await probe(page, (w) => w.__decoded);
  await expect
    .poll(
      async () => {
        await key.click();
        return probe(page, (w) => w.__bufferSets.filter((s) => s.ctx === 1).length);
      },
      { intervals: [300], timeout: 20_000 },
    )
    .toBeGreaterThan(0);
  const sets = await probe(page, (w) => w.__bufferSets.filter((s) => s.ctx === 1));
  const info = await probe(page, (w) => ({ rates: w.__ctxs.map((c) => c.sampleRate), reDecoded: w.__decoded }));
  test.info().annotations.push({ type: 'reuse', description: `sets on new context ok=${sets.every((s) => s.ok)} bufferRate=${sets[0]!.bufferRate} ctxRate=${sets[0]!.ctxRate} rates=${info.rates} decodedBefore=${decodedBefore} after=${info.reDecoded}` });
  console.log('REUSE', JSON.stringify({ ok: sets.every((s) => s.ok), bufferRate: sets[0]!.bufferRate, ctxRate: sets[0]!.ctxRate, rates: info.rates, decodedBefore, decodedAfter: info.reDecoded }));
  expect(errs).toEqual([]);
  // Buffers decoded at one rate play on a context at another: every assignment was accepted.
  expect(sets.every((s) => s.ok)).toBe(true);
});

test('the build line is on Save / load, quiet and short, and not on the home menu', async ({ page }) => {
  await page.goto('/');
  await expectMenu(page);
  await expect(page.getByTestId('build-stamp')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 15_000 }).toBe(true);
  await openTool(page, /Save \/ load/);
  const stamp = page.getByTestId('build-stamp');
  await expect(stamp).toBeVisible();
  await expect(stamp).toHaveText(/^Build [0-9a-f]{7,}|^Build unknown/);
  await expect(stamp).toContainText('offline copy'); // the service worker answered the version question
  expect((await stamp.innerText()).length).toBeLessThan(60);
});

test('frozen after the page was hidden: the first tap after coming back replaces the context and its note sounds on the new one', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    const rec = { unlocked: true, m: 2, s: 80, n: 8, c: 8, last: Date.now() - 3_600_000, rt: 1500, best: 1, silverDay: 1 };
    const items = Object.fromEntries(['C4', 'E4', 'D4'].map((id) => [`name:treble:${id}`, rec]));
    localStorage.setItem('nrp:v1:state', JSON.stringify({ version: 1, items, rtBaseline: 1500, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} }));
    localStorage.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble'], muted: false }));
  });
  await patchAudio(page, { repair: true, stuckFirst: false });
  const errs: string[] = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto('/');
  await openGame(page, 'songs');
  await page.locator('.song-card[data-song="au-clair"]').click();
  await page.getByTestId('song-playalong').click();
  const key = page.locator('.piano__key[data-midi="60"]');
  await key.click();
  await expect.poll(() => probe(page, (w) => w.__decoded), { timeout: 30_000 }).toBeGreaterThan(20);
  const setVisibility = (v: 'hidden' | 'visible') =>
    page.evaluate((state) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      document.dispatchEvent(new Event('visibilitychange'));
    }, v);
  await page.waitForTimeout(1200); // pacing only: a context younger than a second is not probed
  await setVisibility('hidden');
  await probe(page, (w) => w.__freezeFirst());
  await setVisibility('visible'); // coming back: the app probes the clock (no tap yet, so nothing is rebuilt)
  await page.waitForTimeout(1200); // pacing only: the probe window is a fraction of this
  expect(await ctxCount(page)).toBe(1);
  await key.click(); // the first tap after coming back
  await expect.poll(() => ctxCount(page), { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
  expect(await probe(page, (w) => w.__ctxs[0]!.closeCalled)).toBe(true);
  // No further taps: the note of that very tap plays on the new context.
  await expect.poll(() => probe(page, (w) => w.__bufferSets.filter((s) => s.ctx === 1 && s.ok).length), { timeout: 10_000 }).toBeGreaterThan(0);
  expect(errs).toEqual([]);
});
