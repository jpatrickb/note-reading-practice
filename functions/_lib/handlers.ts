// The sync API (see src/core/syncProtocol.ts for the wire format and docs/design.md §6 for the
// threat model). Route files in functions/api/** are one-line wrappers around these.
//
// Rules every handler follows:
//   - The sync code is a bearer secret: never logged, never in an error body, and looked up only by
//     its keyed hash. Unknown and malformed codes get the same 404 after the same work.
//   - Nothing but the progress code, a version and a timestamp is stored.
//   - Failures from storage become a bare 503; details never reach the client or the logs.

import { decodeProfileSections } from '../../src/core/codec.ts';
import {
  MAX_BATCH_CODES,
  MAX_PROGRESS_CHARS,
  isProgressShape,
  isSyncCode,
  type BatchResponse,
  type ConflictResponse,
  type PutResponse,
  type SyncRecord,
} from '../../src/core/syncProtocol.ts';
import type { Ctx, D1Like, Deps, Env } from './env.ts';
import { fail, json, readJson } from './http.ts';
import { clientId, codeKey } from './keys.ts';
import { hit } from './rateLimit.ts';
import * as store from './store.ts';

/** A progress code is at most 8,192 characters; with the JSON around it this is a generous cap on the body. */
const MAX_PUT_BYTES = MAX_PROGRESS_CHARS + 512;
/** 60 codes of at most 64 characters each, plus JSON. */
const MAX_BATCH_BYTES = 8 * 1024;
/** Roughly one write in this many also runs the retention sweep (Pages Functions have no cron). */
const SWEEP_ODDS = 1 / 50;

const limited = (seconds: number): Response => fail('rate_limited', { 'Retry-After': String(seconds) });

type Run = (db: D1Like, env: Env, client: string) => Promise<Response>;

/** Everything shared: the binding exists, the client is under its request limit, storage errors become 503. */
async function guarded(ctx: Ctx, deps: Deps, run: Run): Promise<Response> {
  const db = ctx.env.DB;
  if (!db) return fail('unavailable');
  try {
    const client = clientId(ctx.request);
    const wait = await hit(db, ctx.env, deps.now(), 'ip', client);
    if (wait !== null) return limited(wait);
    return await run(db, ctx.env, client);
  } catch {
    console.error('sync: storage error'); // deliberately nothing more: no codes, no details
    return fail('unavailable');
  }
}

/** Counts `cost` lookups of unknown codes against this client and everyone; 429 when over, else 404. */
async function missed(db: D1Like, env: Env, deps: Deps, client: string, cost = 1): Promise<Response> {
  const mine = await hit(db, env, deps.now(), 'miss', client, cost);
  const all = mine === null ? await hit(db, env, deps.now(), 'missAll', 'all', cost) : mine;
  return all === null ? fail('not_found') : limited(all);
}

function sweepSometimes(ctx: Ctx, deps: Deps, db: D1Like): Promise<void> | undefined {
  if (deps.random() >= SWEEP_ODDS) return undefined;
  const sweep = store.sweep(db, deps.now()).catch(() => undefined);
  if (ctx.waitUntil) {
    ctx.waitUntil(sweep);
    return undefined;
  }
  return sweep;
}

const codeParam = (ctx: Ctx): string => (typeof ctx.params.code === 'string' ? ctx.params.code : '');

export function getRecord(ctx: Ctx, deps: Deps): Promise<Response> {
  return guarded(ctx, deps, async (db, env, client) => {
    const code = codeParam(ctx);
    // A malformed code takes the same path as an unknown one: same lookup, same 404.
    const record = await store.find(db, await codeKey(env, code), deps.now());
    if (!record || !isSyncCode(code)) return missed(db, env, deps, client);
    const wait = await hit(db, env, deps.now(), 'code', code);
    return wait === null ? json(record) : limited(wait);
  });
}

export function putRecord(ctx: Ctx, deps: Deps): Promise<Response> {
  return guarded(ctx, deps, async (db, env, client) => {
    const code = codeParam(ctx);
    const hash = await codeKey(env, code);
    if (!isSyncCode(code)) {
      await store.find(db, hash, deps.now()); // keep the work (and so the timing) the same as for an unknown code
      return missed(db, env, deps, client);
    }

    const body = await readJson(ctx.request, MAX_PUT_BYTES);
    if (!body.ok) return body.response;
    const parsed = parsePut(body.value, deps.now());
    if (parsed instanceof Response) return parsed;
    const { progress, baseVersion } = parsed;

    if (baseVersion === 0) {
      const wait = await hit(db, env, deps.now(), 'create', client);
      if (wait !== null) return limited(wait);
      const made = await store.create(db, hash, progress, deps.now());
      if (made) {
        await sweepSometimes(ctx, deps, db);
        return json(made satisfies PutResponse, 201);
      }
      return conflict(db, hash, progress, deps);
    }

    const existing = await store.find(db, hash, deps.now());
    if (!existing) return missed(db, env, deps, client);
    const wait = await hit(db, env, deps.now(), 'code', code);
    if (wait !== null) return limited(wait);
    const updated = await store.update(db, hash, progress, baseVersion, deps.now());
    if (updated) {
      await sweepSometimes(ctx, deps, db);
      return json(updated satisfies PutResponse);
    }
    return conflict(db, hash, progress, deps);
  });
}

/** The stored record is not at the version the client built on: hand it over so the client can merge. */
async function conflict(db: D1Like, hash: string, progress: string, deps: Deps): Promise<Response> {
  const current = await store.find(db, hash, deps.now());
  if (!current) return fail('not_found'); // it expired between the write and now
  // A retried PUT whose first attempt landed (the response was lost) is already done.
  if (current.progress === progress) return json({ version: current.version, updatedAt: current.updatedAt } satisfies PutResponse);
  return json({ error: 'conflict', current } satisfies ConflictResponse, 409);
}

export function batchRecords(ctx: Ctx, deps: Deps): Promise<Response> {
  return guarded(ctx, deps, async (db, env, client) => {
    const body = await readJson(ctx.request, MAX_BATCH_BYTES);
    if (!body.ok) return body.response;
    const codes = isObject(body.value) && Object.keys(body.value).join() === 'codes' ? body.value.codes : null;
    if (!Array.isArray(codes) || codes.length > MAX_BATCH_CODES || !codes.every((c) => typeof c === 'string')) {
      return fail('bad_request');
    }
    const hashes = await Promise.all((codes as string[]).map((c) => codeKey(env, c)));
    const found = await store.findMany(db, [...new Set(hashes)], deps.now());
    const records = hashes.map((h, i): SyncRecord | null => (isSyncCode(codes[i]) ? (found.get(h) ?? null) : null));
    const misses = new Set(hashes.filter((_, i) => !records[i])).size;
    if (misses > 0) {
      const over = await missed(db, env, deps, client, misses);
      if (over.status !== 404) return over;
    }
    return json({ records } satisfies BatchResponse);
  });
}

export async function health(ctx: Ctx): Promise<Response> {
  try {
    const row = await ctx.env.DB?.prepare('SELECT 1 AS ok').first<{ ok: number }>();
    return row?.ok === 1 ? json({ ok: true }) : fail('unavailable');
  } catch {
    return fail('unavailable');
  }
}

export const notAllowed = (allow: string): Response => fail('method_not_allowed', { Allow: allow });

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** `{ progress, baseVersion }` and nothing else, where progress is a progress code this build can decode. */
function parsePut(value: unknown, now: number): { progress: string; baseVersion: number } | Response {
  if (!isObject(value) || Object.keys(value).sort().join() !== 'baseVersion,progress') return fail('bad_request');
  const { progress, baseVersion } = value;
  if (typeof baseVersion !== 'number' || !Number.isSafeInteger(baseVersion) || baseVersion < 0 || baseVersion > 0x7fffffff) {
    return fail('bad_request');
  }
  if (typeof progress === 'string' && progress.length > MAX_PROGRESS_CHARS) return fail('too_large');
  if (!isProgressShape(progress)) return fail('invalid_progress');
  try {
    decodeProfileSections(progress, now);
  } catch {
    return fail('invalid_progress');
  }
  return { progress, baseVersion };
}
