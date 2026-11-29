// The sync API (see src/core/syncProtocol.ts for the wire format and docs/design.md §6 for the
// design). Route files in functions/api/** are one-line wrappers around these.
//
// Rules every handler follows:
//   - The sync code is a bearer secret: sent in a header (never the URL), never logged, never in an
//     error body, and looked up only by its keyed hash. Unknown and malformed codes get the same
//     404 after the same work.
//   - Nothing but the progress code, a version and a timestamp is stored, and the progress code
//     must be exactly what this build's encoder writes (no stuffing).
//   - Before any lookup the client's miss budget is checked: out of budget means 429 for everything.
//   - Failures from storage become a bare 503; details never reach the client or the logs.

import { decodeProfileSections, encodeProfile } from '../../src/core/codec.ts';
import {
  MAX_BATCH_CODES,
  MAX_PROGRESS_CHARS,
  SYNC_CODE_HEADER,
  isProgressShape,
  isSyncCode,
  type BatchResponse,
  type ConflictResponse,
  type PutResponse,
  type SyncRecord,
} from '../../src/core/syncProtocol.ts';
import type { Ctx, D1Like, Deps, Env } from './env.ts';
import { fail, json, readJson } from './http.ts';
import { type Client, clientId, codeKey, hasPepper } from './keys.ts';
import { chargeMisses, hit, missBudget } from './rateLimit.ts';
import * as store from './store.ts';

/** A progress code is at most 3,600 characters; with the JSON around it this is a generous cap on the body. */
const MAX_PUT_BYTES = MAX_PROGRESS_CHARS + 512;
/** 60 codes of at most 80 characters each, plus JSON. */
const MAX_BATCH_BYTES = 8 * 1024;
/** Roughly one request in this many also runs the cleanup sweep (Pages Functions have no cron). */
const SWEEP_ODDS = 1 / 50;
/** How much longer than its canonical re-encoding a progress code may be (base64 padding, nothing more). */
const CANONICAL_SLACK = 16;

const limited = (seconds: number): Response => fail('rate_limited', { 'Retry-After': String(seconds) });

type Run = (db: D1Like, env: Env, who: Client) => Promise<Response>;

/** The request is for the host this API serves (always true when SYNC_HOST is unset). */
function rightHost(ctx: Ctx): boolean {
  const host = ctx.env.SYNC_HOST;
  return !host || new URL(ctx.request.url).host.toLowerCase() === host.toLowerCase();
}

/**
 * Everything shared: the host is right, the pepper and database binding exist, the client is under
 * its request limit and its miss budget, and storage errors become 503. Cleanup runs after.
 */
async function guarded(ctx: Ctx, deps: Deps, run: Run): Promise<Response> {
  if (!rightHost(ctx)) return fail('forbidden');
  const db = ctx.env.DB;
  if (!db || !hasPepper(ctx.env)) return fail('unavailable');
  try {
    const who = clientId(ctx.request);
    const wait = await hit(db, ctx.env, deps.now(), 'ip', who.client);
    if (wait !== null) return limited(wait);
    const budget = await missBudget(db, ctx.env, deps.now(), who);
    if (budget !== null) return limited(budget);
    const response = await run(db, ctx.env, who);
    await sweepSometimes(ctx, deps, db);
    return response;
  } catch {
    console.error('sync: storage error'); // deliberately nothing more: no codes, no details
    return fail('unavailable');
  }
}

/** A lookup found nothing: count it against the client's miss budget and answer 404. */
async function missed(db: D1Like, env: Env, deps: Deps, who: Client, cost = 1): Promise<Response> {
  await chargeMisses(db, env, deps.now(), who, cost);
  return fail('not_found');
}

/** Expired records and finished rate-limit windows are deleted on about 1 request in 50. */
function sweepSometimes(ctx: Ctx, deps: Deps, db: D1Like): Promise<void> | undefined {
  if (deps.random() >= SWEEP_ODDS) return undefined;
  const sweep = store.sweep(db, deps.now()).catch(() => undefined);
  if (ctx.waitUntil) {
    ctx.waitUntil(sweep);
    return undefined;
  }
  return sweep;
}

/** The sync code header, or null when the request has none (it is then not from our client). */
const codeHeader = (ctx: Ctx): string | null => ctx.request.headers.get(SYNC_CODE_HEADER);

export function getRecord(ctx: Ctx, deps: Deps): Promise<Response> {
  const code = codeHeader(ctx);
  if (code === null) return Promise.resolve(fail('bad_request'));
  return guarded(ctx, deps, async (db, env, who) => {
    // A malformed code takes the same path as an unknown one: same lookup, same 404.
    const record = await store.find(db, await codeKey(env, code), deps.now());
    if (!record || !isSyncCode(code)) return missed(db, env, deps, who);
    const wait = await hit(db, env, deps.now(), 'code', code);
    return wait === null ? json(record) : limited(wait);
  });
}

export function putRecord(ctx: Ctx, deps: Deps): Promise<Response> {
  const code = codeHeader(ctx);
  if (code === null) return Promise.resolve(fail('bad_request'));
  return guarded(ctx, deps, async (db, env, who) => {
    const hash = await codeKey(env, code);
    if (!isSyncCode(code)) {
      await store.find(db, hash, deps.now()); // keep the work (and so the timing) the same as for an unknown code
      return missed(db, env, deps, who);
    }

    const body = await readJson(ctx.request, MAX_PUT_BYTES);
    if (!body.ok) return body.response;
    const parsed = parsePut(body.value, deps.now());
    if (parsed instanceof Response) return parsed;
    const { progress, baseVersion } = parsed;

    if (baseVersion === 0) return createRecord(db, env, deps, who, hash, progress);

    const existing = await store.find(db, hash, deps.now());
    if (!existing) return missed(db, env, deps, who);
    const wait = await hit(db, env, deps.now(), 'code', code);
    if (wait !== null) return limited(wait);
    const updated = await store.update(db, hash, progress, baseVersion, deps.now());
    if (updated) return json(updated satisfies PutResponse);
    // Not at the version the client built on: hand the record over so the client can merge. The
    // caller has already proven it holds the code (the lookup above found it).
    const current = await store.find(db, hash, deps.now());
    if (!current) return fail('not_found'); // it expired between the write and now
    if (current.progress === progress) return json({ version: current.version, updatedAt: current.updatedAt } satisfies PutResponse);
    return json({ error: 'conflict', current } satisfies ConflictResponse, 409);
  });
}

/**
 * A create is a guess at a free code, so it is limited (per client and overall) and counts toward
 * the client's miss budget whether or not it wins. A create that finds the code taken says only
 * "conflict": it must never hand a stranger the record (GET it, with the code, instead).
 */
async function createRecord(db: D1Like, env: Env, deps: Deps, who: Client, hash: string, progress: string): Promise<Response> {
  const mine = await hit(db, env, deps.now(), 'create', who.client);
  if (mine !== null) return limited(mine);
  const all = await hit(db, env, deps.now(), 'createAll', 'all');
  if (all !== null) return limited(all);
  await chargeMisses(db, env, deps.now(), who);
  const made = await store.create(db, hash, progress, deps.now(), 1 + Math.floor(deps.random() * 2 ** 30));
  if (made) return json(made satisfies PutResponse, 201);
  const current = await store.find(db, hash, deps.now());
  // A retried create whose first attempt landed (the response was lost) is already done.
  if (current && current.progress === progress) return json({ version: current.version, updatedAt: current.updatedAt } satisfies PutResponse);
  return json({ error: 'conflict' } satisfies ConflictResponse, 409);
}

export function batchRecords(ctx: Ctx, deps: Deps): Promise<Response> {
  return guarded(ctx, deps, async (db, env, who) => {
    const body = await readJson(ctx.request, MAX_BATCH_BYTES);
    if (!body.ok) return body.response;
    const codes = isObject(body.value) && Object.keys(body.value).join() === 'codes' ? body.value.codes : null;
    if (!Array.isArray(codes) || codes.length > MAX_BATCH_CODES || !codes.every((c) => typeof c === 'string')) {
      return fail('bad_request');
    }
    const hashes = await Promise.all((codes as string[]).map((c) => codeKey(env, c)));
    const found = await store.findMany(db, [...new Set(hashes)], deps.now());
    const records = hashes.map((h, i): SyncRecord | null => (isSyncCode(codes[i]) ? (found.get(h) ?? null) : null));
    // The client was within its budget when it asked, so it gets its hits and nulls; the misses are
    // charged and the next request is refused if they used the budget up.
    const misses = new Set(hashes.filter((_, i) => !records[i])).size;
    if (misses > 0) await chargeMisses(db, env, deps.now(), who, misses);
    return json({ records } satisfies BatchResponse);
  });
}

export async function health(ctx: Ctx): Promise<Response> {
  if (!rightHost(ctx)) return fail('forbidden');
  try {
    const row = await ctx.env.DB?.prepare('SELECT 1 AS ok').first<{ ok: number }>();
    return row?.ok === 1 ? json({ ok: true, pepper: hasPepper(ctx.env) }) : fail('unavailable');
  } catch {
    return fail('unavailable');
  }
}

export const notAllowed = (allow: string): Response => fail('method_not_allowed', { Allow: allow });

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Is this exactly what the encoder writes for some profile? Decoding must work, every section must
 * be one this build knows, and the code may not be longer than re-encoding what it decodes to.
 * The checksums are not authentication: without this, "valid progress" could carry kilobytes of
 * arbitrary data in an unknown section or after the records.
 */
function isCanonicalProgress(progress: string, now: number): boolean {
  try {
    const decoded = decodeProfileSections(progress, now);
    if (decoded.unreadable > 0) return false;
    const canonical = encodeProfile(Object.fromEntries(decoded.present.map((id) => [id, decoded.profile[id]])), now);
    return progress.length <= canonical.length + CANONICAL_SLACK;
  } catch {
    return false;
  }
}

/** `{ progress, baseVersion }` and nothing else, where progress is a canonical progress code. */
function parsePut(value: unknown, now: number): { progress: string; baseVersion: number } | Response {
  if (!isObject(value) || Object.keys(value).sort().join() !== 'baseVersion,progress') return fail('bad_request');
  const { progress, baseVersion } = value;
  if (typeof baseVersion !== 'number' || !Number.isSafeInteger(baseVersion) || baseVersion < 0 || baseVersion > 0x7fffffff) {
    return fail('bad_request');
  }
  if (typeof progress === 'string' && progress.length > MAX_PROGRESS_CHARS) return fail('too_large');
  if (!isProgressShape(progress) || !isCanonicalProgress(progress, now)) return fail('invalid_progress');
  return { progress, baseVersion };
}
