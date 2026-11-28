// Fixed-window counters in D1. The API is unauthenticated and its credential has ~10^11 values, so
// the limits are what make guessing impractical:
//
//   ip       every request from one client                      120 / minute
//   miss     lookups of unknown codes, per client                200 / hour
//   missAll  lookups of unknown codes, everyone together       5,000 / hour
//   create   new sync codes, per client                          60 / hour
//   code     requests naming one existing sync code              30 / minute
//
// "Per client" is the IP (IPv6: its /64). Schools share one IP across a whole class, so these are
// generous; the global `missAll` cap is what bounds a botnet: at most 5,000 wrong guesses an hour
// in total, against ~10^11 codes. Hits are never throttled by the miss counters, so real users
// are unaffected by someone else's guessing. Each counted request costs one D1 write (free tier:
// 100,000 writes a day), which is why `code` is checked only for records that exist.
//
// Keys are keyed hashes (keys.ts), never raw IPs or codes, and rows disappear in the sweep.

import type { D1Like, Env } from './env.ts';
import { keyedHash } from './keys.ts';

export const LIMITS = {
  ip: { windowMs: 60_000, max: 120 },
  miss: { windowMs: 3_600_000, max: 200 },
  missAll: { windowMs: 3_600_000, max: 5_000 },
  create: { windowMs: 3_600_000, max: 60 },
  code: { windowMs: 60_000, max: 30 },
} as const;

export type Bucket = keyof typeof LIMITS;

/**
 * Adds `cost` to the counter for `bucket` + `subject` in the current window. Returns null when
 * the count is still within the limit, or the seconds until the window resets when it isn't.
 */
export async function hit(
  db: D1Like,
  env: Env,
  now: number,
  bucket: Bucket,
  subject: string,
  cost = 1,
): Promise<number | null> {
  const { windowMs, max } = LIMITS[bucket];
  const window = Math.floor(now / windowMs);
  const key = `${bucket}:${(await keyedHash(env, 'bucket', `${bucket}:${subject}`)).slice(0, 32)}:${window}`;
  const row = await db
    .prepare(
      'INSERT INTO rate_limit (key, count, expires_at) VALUES (?, ?, ?) ' +
        'ON CONFLICT(key) DO UPDATE SET count = count + excluded.count RETURNING count',
    )
    .bind(key, cost, (window + 1) * windowMs)
    .first<{ count: number }>();
  if (row && row.count <= max) return null;
  return Math.max(1, Math.ceil(((window + 1) * windowMs - now) / 1000));
}
