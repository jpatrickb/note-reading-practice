// Real renders (OfflineAudioContext in Chromium) of the real Synth and the real samples: loudness against the
// old oscillator voice, the master limiter on the worst realistic mix, and the low-note compensation.
// Chromium only: the harness is the same code on every engine, and WebKit's offline rendering adds nothing here.
import { expect, test } from '@playwright/test';
import { build } from 'vite';
import type { Hit, RenderOptions, RenderResult } from './support/renderEntry';

test.skip(({ browserName }) => browserName !== 'chromium', 'offline render harness runs in Chromium');

let bundle = '';
test.beforeAll(async () => {
  const out = await build({
    configFile: false,
    logLevel: 'silent',
    build: { write: false, lib: { entry: 'e2e/support/renderEntry.ts', formats: ['iife'], name: 'renderHarness' } },
  });
  const chunk = (Array.isArray(out) ? out[0]! : out) as { output: { type: string; code?: string }[] };
  bundle = chunk.output.find((o) => o.type === 'chunk')!.code!;
});

declare global {
  interface Window {
    renderPiano(o: RenderOptions): Promise<RenderResult>;
  }
}

const db = (x: number) => 20 * Math.log10(x);

test.beforeEach(async ({ page }) => {
  await page.goto('/audio/piano/manifest.json'); // same origin as the samples, and no app running
  await page.addScriptTag({ content: bundle });
});

/** `piano:false, limiter:false` is the sound the app had before the samples (the oscillator voice, no master stage). */
const render = (page: import('@playwright/test').Page, o: Partial<RenderOptions> & { hits: Hit[] }) =>
  page.evaluate((opts) => window.renderPiano(opts), { piano: true, limiter: true, seconds: 2, ...o });
const single = (midi: number): Hit[] => [{ kind: 'melody', midi, at: 0.05, dur: 1.4, vol: 0.35 }];

test('a mid-range piano note is within 2 dB of the old synth, and the fallback synth matches the piano', async ({ page }) => {
  const oldSynth = await render(page, { piano: false, limiter: false, hits: single(60) });
  const piano = await render(page, { hits: single(60) });
  expect(piano.pianoUsed).toBe(true);
  expect(Math.abs(db(piano.rms05) - db(oldSynth.rms05))).toBeLessThanOrEqual(2);
  // The fallback voice: samples not loaded yet (or offline), at the level the Synth uses beside the piano.
  const fallback = await render(page, { load: false, hits: single(60) });
  expect(fallback.pianoUsed).toBe(false);
  expect(Math.abs(db(fallback.rms05) - db(piano.rms05))).toBeLessThanOrEqual(2);
});

test('single notes are not squashed: the limiter only adds its steady makeup gain (no gain reduction)', async ({ page }) => {
  for (const midi of [36, 60, 84]) {
    const on = await render(page, { hits: single(midi) });
    const off = await render(page, { limiter: false, hits: single(midi) });
    const diff = db(on.rms05) - db(off.rms05);
    expect(diff, `midi ${midi}`).toBeGreaterThan(0); // makeup gain, not reduction
    expect(diff, `midi ${midi}`).toBeLessThan(2.6); // and the same for every register: nothing is being pumped
  }
});

const SCENARIOS: Record<string, { melody: number; chord: number[]; bass: number }> = {
  low: { melody: 48, chord: [48, 51, 55], bass: 36 },
  mid: { melody: 60, chord: [60, 64, 67], bass: 48 },
  high: { melody: 84, chord: [72, 76, 79], bass: 48 },
};

for (const [name, s] of Object.entries(SCENARIOS)) {
  test(`worst-case mix stays under full scale: ${name} register (melody + 3-note chord + bass + a ringing tap)`, async ({ page }) => {
    const hits: Hit[] = [
      { kind: 'melody', midi: s.melody, at: 0, dur: 1.4, vol: 0.35 }, // the tap, still ringing
      { kind: 'melody', midi: s.melody, at: 0.12, dur: 1.4, vol: 0.35 },
      ...s.chord.map((midi): Hit => ({ kind: 'chord', midi, at: 0.12, dur: 1.2, vol: 0.16 })),
      { kind: 'bass', midi: s.bass, at: 0.12, dur: 1.2, vol: 0.24 },
    ];
    for (const piano of [true, false]) {
      const limited = await render(page, { piano, hits });
      const unlimited = await render(page, { piano, limiter: false, hits });
      expect(limited.peak, `${name} piano=${piano}`).toBeLessThan(1);
      expect(unlimited.peak, `${name} piano=${piano} (no limiter)`).toBeLessThan(1);
      console.log(`${name} piano=${piano}: peak ${limited.peak.toFixed(3)} (${db(limited.peak).toFixed(1)} dBFS), without limiter ${unlimited.peak.toFixed(3)}`);
    }
  });
}

test('low notes (C2 to E3) hold their own on a small speaker', async ({ page }) => {
  const mid = await render(page, { hits: single(60) });
  const oldSynthC2 = await render(page, { piano: false, limiter: false, hits: single(36) });
  for (const midi of [36, 40, 44, 48, 51]) {
    const low = await render(page, { hits: single(midi) });
    // Through a 250 Hz high-pass: within 4 dB of C4, and far above what the old synth gave at C2.
    expect(db(mid.rms05Small) - db(low.rms05Small), `midi ${midi}`).toBeLessThanOrEqual(4);
  }
  const c2 = await render(page, { hits: single(36) });
  expect(db(c2.rms05Small) - db(oldSynthC2.rms05Small)).toBeGreaterThanOrEqual(8);
  // Full-range level stays even too: the compensation does not make low notes boom.
  expect(db(c2.rms05) - db(mid.rms05)).toBeLessThanOrEqual(3.5);
});
