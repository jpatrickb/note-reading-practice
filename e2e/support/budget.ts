import { test } from '@playwright/test';

/**
 * Scale a test's time budget to the runner. On CI the real-WebKit iPad job takes about 2.5x as long as the
 * desktop one for the same specs (median 18 min against 7 min over the last 40 runs), and the long
 * "perfect session" tests are paced by the game itself (a second or so of feedback per question), so a
 * budget that fits desktop Chromium runs out on iPad WebKit. Call inside a test: `test.setTimeout(budget(90_000))`.
 * playwright.config.ts gives the iPad project the same factor for tests that keep the default.
 */
export const WEBKIT_SLOWDOWN = 2.5;

/** Never wait longer than this for one test, however slow the runner: a hang still fails in 2.5 minutes. */
export const MAX_TEST_MS = 150_000;

export function budget(ms: number): number {
  return test.info().project.name === 'ipad-webkit' ? Math.min(Math.round(ms * WEBKIT_SLOWDOWN), MAX_TEST_MS) : ms;
}
