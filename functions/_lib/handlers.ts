// The sync API (see src/core/syncProtocol.ts for the wire format and docs/design.md §6 for the
// design). Route files in functions/api/** are one-line wrappers around these.
//
// Rules every handler follows:
//   - The sync code is a bearer secret: sent in a header (never the URL), never logged, never in an
//     error body, and looked up only by its keyed hash. Unknown and malformed codes get the same
//     404 after the same work.
//   - Nothing but the progress code, a version and a timestamp is stored, and the progress code
//     must be exactly what this build's encoder writes (no stuffing).
//   - Before any lookup the client's miss budget is RESERVED atomically: out of budget means 429 for
//     everything, and a refused request writes nothing. Request rate is the edge WAF rule's job.
//   - Everything that needs no database (host, pepper, header, content type, body) is checked first.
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
import { reserveCreate, reserveLookups, settleLookups } from './rateLimit.ts';
import * as store from './store.ts';

/** A progress code is at most MAX_PROGRESS_CHARS characters; with the JSON around it this is a generous cap on the body. */
const MAX_PUT_BYTES = MAX_PROGRESS_CHARS + 512;
/** 60 codes of at most 80 characters each, plus JSON. */
const MAX_BATCH_BYTES = 8 * 1024;
/** Roughly one request in this many also runs the cleanup sweep (Pages Functions have no cron). */
const SWEEP_ODDS = 1 / 50;
/** How much longer than its canonical re-encoding a progress code may be (base64 padding, nothing more). */
const CANONICAL_SLACK = 16;

const limited = (seconds: number): Response => fail('rate_limited', { 'Retry-After': String(seconds) });

/** The request is for the host this API serves (always true when SYNC_HOST is unset). */
function rightHost(ctx: Ctx): boolean {
  const host = ctx.env.SYNC_HOST;
  return !host || new URL(ctx.request.url).host.toLowerCase() === host.toLowerCase();
}

/** Everything that can be refused without a single database statement: wrong host, no pepper, no binding. */
function precheck(ctx: Ctx): Response | null {
  if (!rightHost(ctx)) return fail('forbidden');
  if (!ctx.env.DB || !hasPepper(ctx.env)) return fail('unavailable');
  return null;
}

type Run = (db: D1Like, env: Env, who: Client) => Promise<Response>;

/**
 * Runs the part of a request that uses the database. Callers have already done every check that
 * needs no database (precheck, header, content type, body), so a request refused for those costs
 * nothing. Storage errors become 503. Cleanup runs after requests that were not refused.
 */
async function guarded(ctx: Ctx, deps: Deps, run: Run): Promise<Response> {
  const db = ctx.env.DB!;
  try {
    const response = await run(db, ctx.env, clientId(ctx.request));
    if (response.status !== 429) await sweepSometimes(ctx, deps, db);
    return response;
  } catch {
    console.error('sync: storage error'); // deliberately nothing more: no codes, no details
    return fail('unavailable');
  }
}

/** What a lookup found: the response, and how many of the codes it asked about did not exist. */
interface Looked {
  response: Response;
  misses: number;
}

/**
 * Reserves `n` lookups against the client's miss budget BEFORE looking anything up (atomically, so
 * parallel requests cannot overspend it), runs them, and gives the hits back. Out of budget: 429
 * for everything, and nothing is written.
 */
async function withLookups(db: D1Like, env: Env, deps: Deps, who: Client, n: number, lookup: () => Promise<Looked>): Promise<Response> {
  const now = deps.now(); // read once: a request that straddles the hour must refund into the counter it took from
  const { wait } = await reserveLookups(db, env, now, who, n);
  if (wait !== null) return limited(wait);
  const { response, misses } = await lookup();
  await settleLookups(db, env, now, who, n, misses);
  return response;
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

const notFound = (): Looked => ({ response: fail('not_found'), misses: 1 });
const ok = (response: Response): Looked => ({ response, misses: 0 });

/** The sync code header, or null when the request has none (it is then not from our client). */
const codeHeader = (ctx: Ctx): string | null => ctx.request.headers.get(SYNC_CODE_HEADER);

export function getRecord(ctx: Ctx, deps: Deps): Promise<Response> {
  const refused = precheck(ctx);
  if (refused) return Promise.resolve(refused);
  const code = codeHeader(ctx);
  if (code === null) return Promise.resolve(fail('bad_request'));
  return guarded(ctx, deps, (db, env, who) =>
    withLookups(db, env, deps, who, 1, async () => {
      // A malformed code takes the same path as an unknown one: same lookup, same 404.
      const record = await store.find(db, await codeKey(env, code), deps.now());
      return !record || !isSyncCode(code) ? notFound() : ok(json(record));
    }),
  );
}

export async function putRecord(ctx: Ctx, deps: Deps): Promise<Response> {
  const refused = precheck(ctx);
  if (refused) return refused;
  const code = codeHeader(ctx);
  if (code === null) return fail('bad_request');
  // Everything that needs no database comes first: a cross-site text/plain post costs nothing.
  const body = await readJson(ctx.request, MAX_PUT_BYTES);
  if (!body.ok) return body.response;
  const parsed = parsePut(body.value, deps.now());
  if (parsed instanceof Response) return parsed;
  const { progress, baseVersion } = parsed;

  return guarded(ctx, deps, async (db, env, who) => {
    const hash = await codeKey(env, code);
    if (!isSyncCode(code)) {
      // Same work as for an unknown code.
      return withLookups(db, env, deps, who, 1, async () => {
        await store.find(db, hash, deps.now());
        return notFound();
      });
    }
    if (baseVersion === 0) return createRecord(db, env, deps, who, hash, progress);

    return withLookups(db, env, deps, who, 1, async () => {
      const existing = await store.find(db, hash, deps.now());
      if (!existing) return notFound();
      const updated = await store.update(db, hash, progress, baseVersion, deps.now());
      if (updated) return ok(json(updated satisfies PutResponse));
      // Not at the version the client built on: hand the record over so the client can merge. The
      // caller has already proven it holds the code (the lookup above found it).
      const current = await store.find(db, hash, deps.now());
      if (!current) return notFound(); // it expired between the write and now
      if (current.progress === progress) return ok(json({ version: current.version, updatedAt: current.updatedAt } satisfies PutResponse));
      return ok(json({ error: 'conflict', current } satisfies ConflictResponse, 409));
    });
  });
}

/**
 * A create is a guess at a free code, so it is limited (per client, and overall) and always counts
 * as a miss, whether or not it wins. A create that finds the code taken says only "conflict": it
 * must never hand a stranger the record (GET it, with the code, instead).
 */
async function createRecord(db: D1Like, env: Env, deps: Deps, who: Client, hash: string, progress: string): Promise<Response> {
  const now = deps.now(); // read once, as in withLookups
  const wait = await reserveCreate(db, env, now, who);
  if (wait !== null) return limited(wait);
  const made = await store.create(db, hash, progress, deps.now(), 1 + Math.floor(deps.random() * 2 ** 30));
  await settleLookups(db, env, now, who, 1, 1);
  if (made) return json(made satisfies PutResponse, 201);
  const current = await store.find(db, hash, deps.now());
  // A retried create whose first attempt landed (the response was lost) is already done.
  if (current && current.progress === progress) return json({ version: current.version, updatedAt: current.updatedAt } satisfies PutResponse);
  return json({ error: 'conflict' } satisfies ConflictResponse, 409);
}

export async function batchRecords(ctx: Ctx, deps: Deps): Promise<Response> {
  const refused = precheck(ctx);
  if (refused) return refused;
  const body = await readJson(ctx.request, MAX_BATCH_BYTES);
  if (!body.ok) return body.response;
  const codes = isObject(body.value) && Object.keys(body.value).join() === 'codes' ? body.value.codes : null;
  if (!Array.isArray(codes) || codes.length > MAX_BATCH_CODES || !codes.every((c) => typeof c === 'string')) {
    return fail('bad_request');
  }
  if (codes.length === 0) return json({ records: [] } satisfies BatchResponse);

  return guarded(ctx, deps, async (db, env, who) => {
    const hashes = await Promise.all((codes as string[]).map((c) => codeKey(env, c)));
    const unique = [...new Set(hashes)];
    return withLookups(db, env, deps, who, unique.length, async () => {
      const found = await store.findMany(db, unique, deps.now());
      const records = hashes.map((h, i): SyncRecord | null => (isSyncCode(codes[i]) ? (found.get(h) ?? null) : null));
      const misses = new Set(hashes.filter((_, i) => !records[i])).size;
      return { response: json({ records } satisfies BatchResponse), misses };
    });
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
