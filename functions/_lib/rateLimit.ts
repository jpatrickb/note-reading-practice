// Guess and create limits in D1. The API is unauthenticated and its credential has ~10^11 values, so
// these are what make guessing impractical. (Request RATE is the edge WAF rule's job, 20 requests
// per 10 s per IP in infra/main.tf: nothing here counts requests, so a refused request costs the
// database nothing.)
//
//   miss       lookups not yet known to be hits, per client            200 / hour
//   miss48     the same, per IPv6 /48                                   600 / hour
//   missAll    wrong guesses, everyone together                       5,000 / hour (a signal only)
//   create     new sync codes, per client                                60 / hour
//   createAll  new sync codes, everyone together                      1,000 / hour
//
// "Per client" is the IP (IPv6: its /64). Schools share one IP across a whole class, so these are
// generous.
//
// How the miss budget works. A request that will look up N codes first RESERVES N against the
// client's counters with one atomic conditional upsert ("add N unless that goes over the limit";
// when it is over, the statement changes nothing and so costs no write). Only a request that got
// its reservation looks anything up, so parallel requests cannot all slip past a budget that was
// read before any of them charged it. When the lookup is done the hits are given back; what stays
// counted is the misses. A client out of budget gets 429 for everything, hits included.
//
// The global counter never blocks anyone by itself. Once it passes 5,000 in an hour the limit for
// each client (and /48) drops from 200 (600) to 10 outstanding lookups for the rest of the hour,
// which cuts off a botnet spread over many addresses. A teacher page then has to ask for its
// students in chunks of at most 10 codes (see src/core/syncProtocol.ts).
//
// Keys are keyed hashes (keys.ts), never raw IPs or codes, and rows disappear in the sweep.

import type { D1Like, Env } from './env.ts';
import { type Client, keyedHash } from './keys.ts';

export const LIMITS = {
  miss: { windowMs: 3_600_000, max: 200 },
  miss48: { windowMs: 3_600_000, max: 600 },
  missAll: { windowMs: 3_600_000, max: 5_000 },
  create: { windowMs: 3_600_000, max: 60 },
  createAll: { windowMs: 3_600_000, max: 1_000 },
} as const;

/** Outstanding lookups a client (or /48) may have once `missAll` is over its limit. */
export const TIGHT_MISSES = 10;

export type Bucket = keyof typeof LIMITS;

/** A claim on `n` units of one counter, allowed only while the counter stays at or below `limit`. */
export interface Claim {
  bucket: Bucket;
  subject: string;
  n: number;
  limit: number;
}

async function keyOf(env: Env, bucket: Bucket, subject: string, now: number): Promise<{ key: string; resetsAt: number }> {
  const { windowMs } = LIMITS[bucket];
  const window = Math.floor(now / windowMs);
  const key = `${bucket}:${(await keyedHash(env, 'bucket', `${bucket}:${subject}`)).slice(0, 32)}:${window}`;
  return { key, resetsAt: (window + 1) * windowMs };
}

const secondsUntil = (resetsAt: number, now: number) => Math.max(1, Math.ceil((resetsAt - now) / 1000));

/** Atomically adds the claim if the counter stays within its limit. True when it did. */
async function add(db: D1Like, env: Env, now: number, c: Claim): Promise<boolean> {
  if (c.n > c.limit) return false;
  const { key, resetsAt } = await keyOf(env, c.bucket, c.subject, now);
  const row = await db
    .prepare(
      'INSERT INTO rate_limit (key, count, expires_at) VALUES (?, ?, ?) ' +
        'ON CONFLICT(key) DO UPDATE SET count = count + ? WHERE count + ? <= ? RETURNING count',
    )
    .bind(key, c.n, resetsAt, c.n, c.n, c.limit)
    .first<{ count: number }>();
  return row !== null;
}

/** Gives `n` units back (never below zero). */
async function give(db: D1Like, env: Env, now: number, bucket: Bucket, subject: string, n: number): Promise<void> {
  if (n <= 0) return;
  const { key } = await keyOf(env, bucket, subject, now);
  await db.prepare('UPDATE rate_limit SET count = MAX(count - ?, 0) WHERE key = ?').bind(n, key).run();
}

/**
 * Takes every claim or none: if one is refused, the ones already taken are given back. Returns
 * null when all were taken, else the seconds until the refusing counter's window ends.
 */
export async function claimAll(db: D1Like, env: Env, now: number, claims: Claim[]): Promise<number | null> {
  const taken: Claim[] = [];
  for (const c of claims) {
    if (await add(db, env, now, c)) {
      taken.push(c);
      continue;
    }
    for (const t of taken) await give(db, env, now, t.bucket, t.subject, t.n);
    return secondsUntil((await keyOf(env, c.bucket, c.subject, now)).resetsAt, now);
  }
  return null;
}

/** What the miss counters say right now (one read, no write). */
export interface MissState {
  /** The global counter is over its limit: budgets are tight. */
  tight: boolean;
  /** Limits to claim against: this client's, and its /48's. */
  own: number;
  wide: number;
  /** Seconds until the hour's counters reset. */
  resetIn: number;
  /** Counts used so far. */
  used: { own: number; wide: number };
}

export async function missState(db: D1Like, env: Env, now: number, who: Client): Promise<MissState> {
  const mine = await keyOf(env, 'miss', who.client, now);
  const all = await keyOf(env, 'missAll', 'all', now);
  const wide = who.wide === null ? null : await keyOf(env, 'miss48', who.wide, now);
  const keys = [mine.key, all.key, ...(wide ? [wide.key] : [])];
  const { results } = await db
    .prepare(`SELECT key, count FROM rate_limit WHERE key IN (${keys.map(() => '?').join(', ')})`)
    .bind(...keys)
    .all<{ key: string; count: number }>();
  const count = (key: string | undefined) => results.find((r) => r.key === key)?.count ?? 0;
  const tight = count(all.key) > LIMITS.missAll.max;
  return {
    tight,
    own: tight ? TIGHT_MISSES : LIMITS.miss.max,
    wide: tight ? TIGHT_MISSES : LIMITS.miss48.max,
    resetIn: secondsUntil(mine.resetsAt, now),
    used: { own: count(mine.key), wide: count(wide?.key) },
  };
}

/**
 * Reserves `n` lookups for this client and its /48. Null when granted, else the seconds until the
 * budget resets. A client that is plainly over budget is refused from the read alone, with no
 * write; the atomic claims then settle any race between parallel requests.
 */
export async function reserveLookups(db: D1Like, env: Env, now: number, who: Client, n: number): Promise<{ wait: number | null; state: MissState }> {
  const state = await missState(db, env, now, who);
  if (state.used.own + n > state.own || (who.wide !== null && state.used.wide + n > state.wide)) return { wait: state.resetIn, state };
  const claims: Claim[] = [{ bucket: 'miss', subject: who.client, n, limit: state.own }];
  if (who.wide !== null) claims.push({ bucket: 'miss48', subject: who.wide, n, limit: state.wide });
  return { wait: await claimAll(db, env, now, claims), state };
}

/** After the lookups: gives back the reservation for the hits and records the misses for everyone. */
export async function settleLookups(db: D1Like, env: Env, now: number, who: Client, n: number, misses: number): Promise<void> {
  const hits = n - misses;
  if (hits > 0) {
    await give(db, env, now, 'miss', who.client, hits);
    if (who.wide !== null) await give(db, env, now, 'miss48', who.wide, hits);
  }
  if (misses > 0) {
    const { key, resetsAt } = await keyOf(env, 'missAll', 'all', now);
    await db
      .prepare('INSERT INTO rate_limit (key, count, expires_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET count = count + excluded.count')
      .bind(key, misses, resetsAt)
      .run();
  }
}

/**
 * Reserves one new sync code: the create limits (per client, and overall) plus one miss, since a
 * create that collides is a hit on a stranger's code. Nothing is given back afterwards (call
 * settleLookups with `misses: 1` to record it for everyone). Null when granted, else seconds to wait.
 */
export async function reserveCreate(db: D1Like, env: Env, now: number, who: Client): Promise<number | null> {
  const state = await missState(db, env, now, who);
  if (state.used.own + 1 > state.own || (who.wide !== null && state.used.wide + 1 > state.wide)) return state.resetIn;
  // Read the create counters too, so a refusal (the common case once createAll is full) writes nothing.
  const mine = await keyOf(env, 'create', who.client, now);
  const all = await keyOf(env, 'createAll', 'all', now);
  const { results } = await db.prepare('SELECT key, count FROM rate_limit WHERE key IN (?, ?)').bind(mine.key, all.key).all<{ key: string; count: number }>();
  const count = (key: string) => results.find((r) => r.key === key)?.count ?? 0;
  if (count(mine.key) + 1 > LIMITS.create.max) return secondsUntil(mine.resetsAt, now);
  if (count(all.key) + 1 > LIMITS.createAll.max) return secondsUntil(all.resetsAt, now);
  const claims: Claim[] = [
    { bucket: 'createAll', subject: 'all', n: 1, limit: LIMITS.createAll.max },
    { bucket: 'create', subject: who.client, n: 1, limit: LIMITS.create.max },
    { bucket: 'miss', subject: who.client, n: 1, limit: state.own },
  ];
  if (who.wide !== null) claims.push({ bucket: 'miss48', subject: who.wide, n: 1, limit: state.wide });
  return claimAll(db, env, now, claims);
}
