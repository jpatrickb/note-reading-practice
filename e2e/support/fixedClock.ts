import type { BrowserContext } from '@playwright/test';
import { type ProfileSpec, codeFor } from '../../tests/teacherFixtures';

// A fixed clock for the teacher tests: the page's Date, the mocked server's Date header and updatedAt, and the
// fixture's progress codes all come from one instant and one time zone, so nothing depends on when the suite runs.

// Why 2029: the page distrusts a server date that is before the build's commit time (minus 30 days) or more than
// 5 years after it (plausibleServerDate), and then shows every date as "Unknown". Mid-2029 is valid for builds
// from mid-2024 to mid-2029; if this repo outlives that, move these dates (and the CASES in teacher.spec.ts).

/** Wednesday 15:00 UTC: mid-week, and far from midnight in any time zone the specs use. */
export const NOON_ISH = Date.UTC(2029, 5, 13, 15, 0);

/** The epoch ms of a wall-clock time ("2026-06-10 00:05") in an IANA time zone. */
export function atLocal(timeZone: string, wall: string): number {
  const [d, t] = wall.split(' ') as [string, string];
  const [y, mo, da] = d.split('-').map(Number) as [number, number, number];
  const [h, mi] = t.split(':').map(Number) as [number, number];
  const want = Date.UTC(y, mo - 1, da, h, mi);
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  const shown = (ms: number) => {
    const p = Object.fromEntries(fmt.formatToParts(ms).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!);
  };
  let guess = want;
  for (let i = 0; i < 3; i++) guess -= shown(guess) - want;
  return guess;
}

/** A progress code written by a device whose own time zone is `timeZone` (days are that device's local days). */
export function codeForIn(timeZone: string, spec: ProfileSpec, at: number): string {
  const was = process.env.TZ;
  process.env.TZ = timeZone;
  try {
    return codeFor(spec, at);
  } finally {
    if (was === undefined) delete process.env.TZ;
    else process.env.TZ = was;
  }
}

/** Freeze `Date.now()` in every page of the context (timers still run). */
export const freezeClock = (context: BrowserContext, at: number) => context.clock.setFixedTime(at);
