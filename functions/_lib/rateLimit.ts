// Fixed-window counters in D1. The API is unauthenticated and its credential has ~10^11 values, so
// the limits are what make guessing impractical:
//
//   ip        every request from one client                      120 / minute
//   miss      wrong guesses, per client                          200 / hour
//   miss48    wrong guesses, per IPv6 /48                        600 / hour
//   missAll   wrong guesses, everyone together                 5,000 / hour
//   create    new sync codes, per client                          60 / hour
//   createAll new sync codes, everyone together                1,000 / hour
//   code      requests naming one existing sync code              30 / minute
//
// "Per client" is the IP (IPv6: its /64). Schools share one IP across a whole class, so these are
// generous.
//
// The miss budget GATES lookups: before any lookup, a client that has used its budget (its own, or
// its /48's) gets 429 for every request, whether the code it names exists or not. Counting misses
// but still serving hits would only turn a 404 into a 429 and let a guesser keep going. A "miss" is
// a lookup that found nothing, and every create attempt (a create that collides is a hit on a
// stranger's code). The global counter never blocks anyone by itself: once it passes 5,000 an
// hour, clients that already have 10 or more misses in the window (or sit in a /48 that does) are
// blocked, so a botnet spread over many addresses is cut off while a teacher with a couple of
// stale codes is not.
//
// Each counted request costs a D1 write (free tier: 100,000 writes a day), so a flood is also a
// denial of service on the free tier. The rate-limit rule at the edge (WAF, #40/#105) is what stops
// a flood before it reaches a Function; these counters bound what gets through.
//
// Keys are keyed hashes (keys.ts), never raw IPs or codes, and rows disappear in the sweep.

import type { D1Like, Env } from './env.ts';
import { type Client, keyedHash } from './keys.ts';

export const LIMITS = {
  ip: { windowMs: 60_000, max: 120 },
  miss: { windowMs: 3_600_000, max: 200 },
  miss48: { windowMs: 3_600_000, max: 600 },
  missAll: { windowMs: 3_600_000, max: 5_000 },
  create: { windowMs: 3_600_000, max: 60 },
  createAll: { windowMs: 3_600_000, max: 1_000 },
  code: { windowMs: 60_000, max: 30 },
} as const;

/** Misses a client (or its /48) may have in the hour once `missAll` is over its limit. */
export const TIGHT_MISSES = 10;

export type Bucket = keyof typeof LIMITS;

async function keyOf(env: Env, bucket: Bucket, subject: string, now: number): Promise<{ key: string; resetsAt: number }> {
  const { windowMs } = LIMITS[bucket];
  const window = Math.floor(now / windowMs);
  const key = `${bucket}:${(await keyedHash(env, 'bucket', `${bucket}:${subject}`)).slice(0, 32)}:${window}`;
  return { key, resetsAt: (window + 1) * windowMs };
}

const secondsUntil = (resetsAt: number, now: number) => Math.max(1, Math.ceil((resetsAt - now) / 1000));

/**
 * Adds `cost` to the counter for `bucket` + `subject` in the current window. Returns null when
 * the count is still within the limit, or the seconds until the window resets when it isn't.
 */
export async function hit(db: D1Like, env: Env, now: number, bucket: Bucket, subject: string, cost = 1): Promise<number | null> {
  const { key, resetsAt } = await keyOf(env, bucket, subject, now);
  const row = await db
    .prepare(
      'INSERT INTO rate_limit (key, count, expires_at) VALUES (?, ?, ?) ' +
        'ON CONFLICT(key) DO UPDATE SET count = count + excluded.count RETURNING count',
    )
    .bind(key, cost, resetsAt)
    .first<{ count: number }>();
  if (row && row.count <= LIMITS[bucket].max) return null;
  return secondsUntil(resetsAt, now);
}

/**
 * Read-only (no write): is this client out of miss budget? Null if it may look things up, else the
 * seconds until its budget resets. Call before any lookup, and refuse every request when it says no.
 */
export async function missBudget(db: D1Like, env: Env, now: number, who: Client): Promise<number | null> {
  const mine = await keyOf(env, 'miss', who.client, now);
  const all = await keyOf(env, 'missAll', 'all', now);
  const wide = who.wide === null ? null : await keyOf(env, 'miss48', who.wide, now);
  const keys = [mine.key, all.key, ...(wide ? [wide.key] : [])];
  const { results } = await db
    .prepare(`SELECT key, count FROM rate_limit WHERE key IN (${keys.map(() => '?').join(', ')})`)
    .bind(...keys)
    .all<{ key: string; count: number }>();
  const count = (key: string | undefined) => results.find((r) => r.key === key)?.count ?? 0;
  const own = count(mine.key);
  const block = count(wide?.key);
  const tight = count(all.key) > LIMITS.missAll.max;
  const blocked =
    own >= LIMITS.miss.max || block >= LIMITS.miss48.max || (tight && (own >= TIGHT_MISSES || block >= TIGHT_MISSES));
  return blocked ? secondsUntil(mine.resetsAt, now) : null;
}

/** Records `cost` wrong guesses against the client, its /48 and everyone. */
export async function chargeMisses(db: D1Like, env: Env, now: number, who: Client, cost = 1): Promise<void> {
  await hit(db, env, now, 'miss', who.client, cost);
  if (who.wide !== null) await hit(db, env, now, 'miss48', who.wide, cost);
  await hit(db, env, now, 'missAll', 'all', cost);
}
