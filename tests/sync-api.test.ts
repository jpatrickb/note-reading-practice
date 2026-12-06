// The sync API (functions/api/**), run against the real migrations on two databases: an in-memory
// SQLite and a real local D1 (see tests/d1.ts). All data is made up; IPs are documentation ranges.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { batchRecords, getRecord, health, putRecord } from '../functions/_lib/handlers';
import type { Ctx, D1Like, Deps, Env } from '../functions/_lib/env';
import { onRequest as healthAny, onRequestGet as healthGet } from '../functions/api/health';
import { onRequest as batchAny, onRequestPost as batchPost } from '../functions/api/sync/batch';
import { onRequest as codeAny, onRequestGet as codeGet, onRequestPut as codePut } from '../functions/api/sync/index';
import { clientId, codeKey } from '../functions/_lib/keys';
import { LIMITS, TIGHT_MISSES, claimAll } from '../functions/_lib/rateLimit';
import { cutoff, sweep } from '../functions/_lib/store';
import { crc16, decodeProfileSections, encodeProfile } from '../src/core/codec';
import { MAX_BATCH_CODES, MAX_PROGRESS_CHARS, RETENTION_DAYS, SYNC_CODE_HEADER, TIGHT_BATCH_CODES } from '../src/core/syncProtocol';
import { GOLDEN_CODES } from './fixtures/codes';
import { DAY, T0 } from './helpers';
import { type TestDb, localD1, sqliteDb } from './d1';

// The real-D1 half starts workerd and makes hundreds of calls in the rate-limit tests: slow on a busy CI box.
vi.setConfig({ testTimeout: 60_000 });

const A = 'purple-tiger-river-42';
const B = 'quiet-otter-meadow-07';
const IP = '203.0.113.7';
const PEPPER = 'test-pepper-not-a-real-secret-0123456789';
const HOST = 'notepractice.test';

/** What the encoder writes for a golden profile today. The server accepts only such codes. */
function canonical(key: string): string {
  const g = GOLDEN_CODES[key]!;
  const d = decodeProfileSections(g.code, g.decodeAt);
  return encodeProfile(Object.fromEntries(d.present.map((id) => [id, d.profile[id]])), g.decodeAt);
}
const P1 = canonical('v1Played');
const P2 = canonical('v3Played');
const P3 = canonical('v3Full');

// Byte-level helpers to build codes with data stuffed into them (valid checksums, canonical length not).
const toBytes = (code: string) => Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const toCode = (bytes: readonly number[]) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function crc8(bytes: readonly number[]): number {
  let crc = 0;
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
  }
  return crc;
}
function sign(body: readonly number[]): string {
  const c16 = crc16(Uint8Array.from(body));
  const withCrc = [...body, c16 >> 8, c16 & 0xff];
  return toCode([...withCrc, crc8(withCrc)]);
}
const JUNK = Array.from({ length: 1200 }, (_, i) => 65 + (i % 26));

interface Sent {
  method?: string;
  body?: unknown;
  /** Send this text as the body instead of JSON-encoding `body`. */
  raw?: string;
  ip?: string;
  host?: string;
  type?: string | null;
  /** The sync code header; omitted when undefined. */
  code?: string;
  headers?: Record<string, string>;
}

describe.each([
  ['in-memory SQLite', sqliteDb],
  ['local D1 (workerd)', localD1],
])('sync API on %s', (_name, open) => {
  let testDb: TestDb;
  let env: Env;
  let t: number;
  /** What Math.random returns: high enough that no request runs the cleanup sweep. */
  let random: number;
  const deps: Deps = { now: () => t, random: () => random };

  beforeAll(async () => {
    testDb = await open();
  }, 180_000);
  afterAll(async () => testDb.dispose());
  beforeEach(async () => {
    await testDb.reset();
    env = { DB: testDb.db, SYNC_PEPPER: PEPPER };
    t = T0;
    random = 0.99;
  });
  afterEach(() => vi.restoreAllMocks());

  function request(path: string, s: Sent): Request {
    const headers = new Headers({ 'CF-Connecting-IP': s.ip ?? IP, ...s.headers });
    if (s.type !== null) headers.set('Content-Type', s.type ?? 'application/json');
    if (s.code !== undefined) headers.set(SYNC_CODE_HEADER, s.code);
    const hasBody = s.raw !== undefined || s.body !== undefined;
    return new Request(`https://${s.host ?? HOST}${path}`, {
      method: s.method ?? 'GET',
      headers,
      body: hasBody ? (s.raw ?? JSON.stringify(s.body)) : undefined,
    });
  }
  const ctx = (path: string, s: Sent, e: Env = env): Ctx => ({ request: request(path, s), env: e });

  const get = (code: string, s: Sent = {}, e: Env = env) => getRecord(ctx('/api/sync', { code, ...s }, e), deps);
  const put = (code: string, body: unknown, s: Sent = {}, e: Env = env) => putRecord(ctx('/api/sync', { method: 'PUT', code, body, ...s }, e), deps);
  const batch = (codes: unknown, s: Sent = {}, e: Env = env) => batchRecords(ctx('/api/sync/batch', { method: 'POST', body: { codes }, ...s }, e), deps);
  const create = (code: string, progress = P1, s: Sent = {}) => put(code, { progress, baseVersion: 0 }, s);
  const jsonOf = async (r: Response) => (await r.json()) as Record<string, unknown>;
  /** Creates a record and returns its version. */
  const made = async (code: string, progress = P1) => (await jsonOf(await create(code, progress))).version as number;
  const unknownCodes = (n: number, tag = 'guess') => Array.from({ length: n }, (_, i) => `${tag}-guess-guess-${String(i).padStart(2, '0')}`);
  /** Counter rows written directly, to reach a limit without thousands of requests. */
  const seed = (bucket: Parameters<typeof claimAll>[3][number]['bucket'], subject: string, n: number, ip = IP) =>
    claimAll(testDb.db, env, t, [{ bucket, subject: subject === 'ip' ? clientId(request('/', { ip })).client : subject, n, limit: 1e9 }]);
  const counters = async () => JSON.stringify((await testDb.db.prepare('SELECT key, count FROM rate_limit ORDER BY key').all()).results);
  const missCount = async () =>
    (await testDb.db.prepare("SELECT COALESCE(SUM(count), 0) AS n FROM rate_limit WHERE key LIKE 'miss:%'").first<{ n: number }>())!.n;
  /** The same database, remembering every statement prepared on it. */
  const spyOn = (db: D1Like) => {
    const sql: string[] = [];
    return { sql, db: { prepare: (q: string) => (sql.push(q), db.prepare(q)) } satisfies D1Like };
  };

  describe('create and fetch', () => {
    it('creates a record and returns it by sync code', async () => {
      const res = await create(A);
      expect(res.status).toBe(201);
      const body = (await jsonOf(res)) as { version: number; updatedAt: number };
      expect(body.updatedAt).toBe(T0);
      expect(Number.isInteger(body.version) && body.version >= 1 && body.version <= 2 ** 30 + 1).toBe(true);

      const got = await get(A);
      expect(got.status).toBe(200);
      expect(await jsonOf(got)).toEqual({ progress: P1, version: body.version, updatedAt: T0 });
    });

    it('starts a new record at a random version', async () => {
      random = 0;
      expect(await made(A)).toBe(1);
      random = 0.5;
      expect(await made(B)).toBe(1 + 2 ** 29);
    });

    it('keeps codes apart', async () => {
      await create(A, P1);
      await create(B, P2);
      expect(await jsonOf(await get(A))).toMatchObject({ progress: P1 });
      expect(await jsonOf(await get(B))).toMatchObject({ progress: P2 });
    });

    it('takes three to five words and refuses anything else', async () => {
      expect((await create('one-two-three-four-five-42')).status).toBe(201);
      expect((await create('one-two-three-four-42')).status).toBe(201);
      expect((await get('one-two-three-four-five-six-42')).status).toBe(404);
      expect((await put('one-two-42', { progress: P1, baseVersion: 0 })).status).toBe(404);
      expect(await jsonOf(await get('one-two-three-four-five-42'))).toMatchObject({ progress: P1 });
    });

    it('stores a replacement at the next version', async () => {
      const v = await made(A, P1);
      t += 5000;
      const res = await put(A, { progress: P2, baseVersion: v });
      expect(res.status).toBe(200);
      expect(await jsonOf(res)).toEqual({ version: v + 1, updatedAt: T0 + 5000 });
      expect(await jsonOf(await get(A))).toEqual({ progress: P2, version: v + 1, updatedAt: T0 + 5000 });
    });

    it('answers every response with no-store, nosniff and no referrer, and no CORS', async () => {
      const v = await made(A);
      for (const res of [await get(A), await get(B), await put(A, { progress: P2, baseVersion: v + 9 }), await create(A, P2)]) {
        expect(res.headers.get('Cache-Control')).toBe('no-store');
        expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
        expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
        expect(res.headers.get('Content-Type')).toContain('application/json');
        expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
      }
    });
  });

  describe('compare-and-set', () => {
    it('refuses a stale baseVersion with 409 and the current record, then accepts the retry', async () => {
      const v = await made(A, P1);
      await put(A, { progress: P2, baseVersion: v }); // another device got there first
      const stale = await put(A, { progress: P3, baseVersion: v });
      expect(stale.status).toBe(409);
      const body = (await jsonOf(stale)) as { error: string; current: { progress: string; version: number } };
      expect(body.error).toBe('conflict');
      expect(body.current).toMatchObject({ progress: P2, version: v + 1 });

      const retry = await put(A, { progress: P3, baseVersion: body.current.version });
      expect(retry.status).toBe(200);
      expect(await jsonOf(retry)).toMatchObject({ version: v + 2 });
      expect(await jsonOf(await get(A))).toMatchObject({ progress: P3, version: v + 2 });
    });

    it('refuses a baseVersion from the future', async () => {
      const v = await made(A, P1);
      expect((await put(A, { progress: P2, baseVersion: v + 6 })).status).toBe(409);
    });

    it('refuses to create over a live record, and does NOT hand back what is there', async () => {
      await create(A, P1);
      const again = await create(A, P2);
      expect(again.status).toBe(409);
      expect(await again.text()).toBe('{"error":"conflict"}');
    });

    it('lets exactly one of two racing creates win', async () => {
      const results = await Promise.all([create(A, P1), create(A, P2)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    });

    it('lets exactly one of two racing updates win', async () => {
      const v = await made(A, P1);
      const results = await Promise.all([put(A, { progress: P2, baseVersion: v }), put(A, { progress: P3, baseVersion: v })]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(await jsonOf(await get(A))).toMatchObject({ version: v + 1 });
    });

    it('treats a retry of a write that already landed as done', async () => {
      const v = await made(A, P1);
      await put(A, { progress: P2, baseVersion: v });
      const retry = await put(A, { progress: P2, baseVersion: v }); // the first response was lost
      expect(retry.status).toBe(200);
      expect(await jsonOf(retry)).toMatchObject({ version: v + 1 });
    });

    it('treats a retried create the same way', async () => {
      const v = await made(A, P1);
      const retry = await create(A, P1);
      expect(retry.status).toBe(200);
      expect(await jsonOf(retry)).toMatchObject({ version: v });
    });

    it('answers 404 for an update to a code that does not exist', async () => {
      expect((await put(A, { progress: P1, baseVersion: 3 })).status).toBe(404);
    });
  });

  describe('no enumeration oracle', () => {
    it('answers an unknown code and a malformed one identically', async () => {
      await create(A);
      const probes = [B, 'nope', '', 'UPPER-CASE-WORDS-42', 'a-b-c-1', `${A}x`, 'x'.repeat(5000), '../health', 'batch'];
      const answers = await Promise.all(
        probes.map(async (code, i) => {
          const res = await get(code, { ip: `198.51.100.${i + 1}` });
          return [res.status, await res.text()];
        }),
      );
      for (const a of answers) expect(a).toEqual([404, '{"error":"not_found"}']);
    });

    it('answers PUT to a malformed code like a PUT to an unknown one', async () => {
      const unknown = await put(B, { progress: P1, baseVersion: 2 });
      const malformed = await put('not a code', { progress: P1, baseVersion: 2 });
      expect([malformed.status, await malformed.text()]).toEqual([unknown.status, await unknown.text()]);
      expect(malformed.status).toBe(404);
    });

    it('checks the body before the code, so a bad body is a 400 whatever the code', async () => {
      expect((await put('nope', undefined, { raw: '{not json' })).status).toBe(400);
      expect((await put(B, undefined, { raw: '{not json' })).status).toBe(400);
    });

    it('gives a create that collides nothing but the word "conflict"', async () => {
      await create(A, P1);
      const taken = await create(A, P2, { ip: '198.51.100.1' });
      expect(taken.status).toBe(409);
      expect(await taken.text()).not.toContain(P1);
    });
  });

  describe('the sync code travels in a header, not the URL', () => {
    it('answers 400 for a request with no code header, without touching the database', async () => {
      const broken: Env = { DB: { prepare: () => { throw new Error('should not be called'); } }, SYNC_PEPPER: PEPPER };
      const noHeader = (extra: Sent) => ctx('/api/sync', extra, broken);
      expect((await getRecord(noHeader({}), deps)).status).toBe(400);
      expect((await putRecord(noHeader({ method: 'PUT', body: { progress: P1, baseVersion: 0 } }), deps)).status).toBe(400);
    });

    it('uses a constant path: the URL never contains the code', async () => {
      const seen: string[] = [];
      const r = request('/api/sync', { code: A });
      seen.push(r.url);
      expect(seen.join()).not.toContain('purple');
      expect(new URL(r.url).pathname).toBe('/api/sync');
    });

    it('refuses a CORS preflight and other methods without touching the database', async () => {
      for (const [res, allow] of [
        [codeAny(), 'GET, PUT'],
        [batchAny(), 'POST'],
        [healthAny(), 'GET'],
      ] as const) {
        expect(res.status).toBe(405);
        expect(res.headers.get('Allow')).toBe(allow);
        expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
        expect(res.headers.get('Access-Control-Allow-Headers')).toBeNull();
      }
    });
  });

  describe('validation', () => {
    it('refuses a body that is not JSON content', async () => {
      expect((await put(A, undefined, { raw: JSON.stringify({ progress: P1, baseVersion: 0 }), type: 'text/plain' })).status).toBe(415);
      expect((await put(A, undefined, { raw: JSON.stringify({ progress: P1, baseVersion: 0 }), type: null })).status).toBe(415);
      expect((await batch([A], { type: 'text/plain' })).status).toBe(415);
    });

    it.each([
      ['unparseable JSON', { raw: '{"progress":' }],
      ['an array', { body: [P1, 0] }],
      ['null', { body: null }],
      ['a string', { body: P1 }],
      ['no baseVersion', { body: { progress: P1 } }],
      ['no progress', { body: { baseVersion: 0 } }],
      ['an extra field (names are never stored)', { body: { progress: P1, baseVersion: 0, name: 'Sam' } }],
      ['a negative baseVersion', { body: { progress: P1, baseVersion: -1 } }],
      ['a fractional baseVersion', { body: { progress: P1, baseVersion: 1.5 } }],
      ['a string baseVersion', { body: { progress: P1, baseVersion: '0' } }],
      ['an enormous baseVersion', { body: { progress: P1, baseVersion: 2 ** 40 } }],
    ] as [string, Sent][])('refuses %s with 400', async (_what, sent) => {
      const res = await put(A, undefined, sent);
      expect(res.status).toBe(400);
      expect(await jsonOf(res)).toEqual({ error: expect.stringMatching(/^(bad_request|invalid_progress)$/) });
    });

    it('refuses invalid UTF-8 bytes', async () => {
      const bad = new Request(`https://${HOST}/api/sync`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': IP, [SYNC_CODE_HEADER]: A },
        body: new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]),
      });
      expect((await putRecord({ request: bad, env }, deps)).status).toBe(400);
    });

    it.each([
      ['an empty string', ''],
      ['text outside the base64url alphabet', 'not a progress code!'],
      ['the right alphabet but not a code', 'AAAAAAAAAAAAAAAAAAAA'],
      ['a code with a typo (bad checksum)', P2.slice(0, 20) + (P2[20] === 'A' ? 'B' : 'A') + P2.slice(21)],
      ['a truncated code', P2.slice(0, P2.length - 10)],
      ['a code from an older encoder (longer than what it decodes to)', GOLDEN_CODES.v2Full!.code],
      ['a number', 12345],
      ['an object', { code: P1 }],
    ])('refuses progress that is %s', async (_what, progress) => {
      const res = await put(A, { progress, baseVersion: 0 });
      expect(res.status).toBe(400);
      expect(await jsonOf(res)).toEqual({ error: 'invalid_progress' });
      expect((await get(A)).status).toBe(404); // nothing was stored
    });

    it('accepts what the encoder writes for every kind of profile', async () => {
      let i = 0;
      for (const key of Object.keys(GOLDEN_CODES)) {
        const res = await create(`word-word-word-${String(10 + i++)}`, canonical(key));
        expect(res.status, key).toBe(201);
      }
      const fresh = encodeProfile({}, T0);
      expect((await create(A, fresh)).status).toBe(201);
    });

    describe('no data stuffing (checksums are not authentication)', () => {
      const body = (code: string) => [...toBytes(code).subarray(0, -3)];
      const stuffed: [string, string][] = [
        ['bytes after the last section', sign([...body(P2), ...JUNK])],
        ['an unknown section', sign([...body(P2).slice(0, 3), body(P2)[3]! + 1, ...body(P2).slice(4), 0xee, JUNK.length >> 8, JUNK.length & 255, ...JUNK])],
        [
          'padding inside a known section',
          (() => {
            const b = body(P2);
            const len = (b[5]! << 8) | b[6]!; // first section: tag at 4, length at 5-6
            const grown = len + JUNK.length;
            b[5] = grown >> 8;
            b[6] = grown & 255;
            b.splice(7 + len, 0, ...JUNK);
            return sign(b);
          })(),
        ],
      ];

      it.each(stuffed)('refuses %s', async (_what, progress) => {
        expect(progress.length).toBeLessThan(MAX_PROGRESS_CHARS); // it is the stuffing check that refuses it, not the size cap
        expect(() => decodeProfileSections(progress, T0)).not.toThrow(); // and it really is a code the decoder reads
        const res = await put(A, { progress, baseVersion: 0 });
        expect(res.status).toBe(400);
        expect(await jsonOf(res)).toEqual({ error: 'invalid_progress' });
      });
    });

    it(`refuses progress longer than ${MAX_PROGRESS_CHARS} characters with 413`, async () => {
      const res = await put(A, { progress: 'A'.repeat(MAX_PROGRESS_CHARS + 1), baseVersion: 0 });
      expect(res.status).toBe(413);
      expect(await jsonOf(res)).toEqual({ error: 'too_large' });
    });

    it('leaves room for the biggest real profile and for new modes', () => {
      expect(MAX_PROGRESS_CHARS).toBeGreaterThanOrEqual(1.8 * 2000); // tests/sync-size.test.ts holds the real worst case
      expect(P3.length * 3).toBeLessThan(MAX_PROGRESS_CHARS); // today's fullest fixture
    });

    it('refuses an oversized body by its declared length, and by counting when none is declared', async () => {
      const huge = JSON.stringify({ progress: 'A'.repeat(40_000), baseVersion: 0 });
      expect((await put(A, undefined, { raw: huge, headers: { 'Content-Length': String(huge.length) } })).status).toBe(413);

      let sent = 0;
      const chunk = new TextEncoder().encode('x'.repeat(4096));
      const stream = new ReadableStream({
        pull(controller) {
          if (sent++ > 50) controller.close();
          else controller.enqueue(chunk);
        },
      });
      const streamed = new Request(`https://${HOST}/api/sync`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': IP, [SYNC_CODE_HEADER]: A },
        body: stream,
        duplex: 'half',
      } as RequestInit);
      expect((await putRecord({ request: streamed, env }, deps)).status).toBe(413);
      expect(sent).toBeLessThan(10); // it stopped reading early
    });
  });

  describe('batch', () => {
    it('returns records in the order asked, null for codes with none', async () => {
      const v1 = await made(A, P1);
      const v2 = await made(B, P2);
      const res = await batch([B, 'nope', A, 'zzz-zzz-zzz-99', A]);
      expect(res.status).toBe(200);
      const { records } = (await jsonOf(res)) as { records: unknown[] };
      expect(records).toEqual([
        { progress: P2, version: v2, updatedAt: T0 },
        null,
        { progress: P1, version: v1, updatedAt: T0 },
        null,
        { progress: P1, version: v1, updatedAt: T0 },
      ]);
    });

    it('takes an empty list', async () => {
      expect(await jsonOf(await batch([]))).toEqual({ records: [] });
    });

    it(`takes ${MAX_BATCH_CODES} codes and refuses more with 400`, async () => {
      expect((await batch(unknownCodes(MAX_BATCH_CODES))).status).toBe(200);
      const res = await batch(unknownCodes(MAX_BATCH_CODES + 1));
      expect(res.status).toBe(400);
      expect(await jsonOf(res)).toEqual({ error: 'bad_request' });
    });

    it.each([
      ['no codes field', {}],
      ['codes that is not a list', { codes: A }],
      ['a code that is not a string', { codes: [A, 5] }],
      ['an extra field', { codes: [A], names: ['Sam'] }],
    ])('refuses %s', async (_what, body) => {
      const res = await batchRecords(ctx('/api/sync/batch', { method: 'POST', body }), deps);
      expect(res.status).toBe(400);
    });

    it('refuses a body over its size cap', async () => {
      const res = await batchRecords(ctx('/api/sync/batch', { method: 'POST', raw: JSON.stringify({ codes: ['x'.repeat(20_000)] }) }), deps);
      expect(res.status).toBe(413);
    });
  });

  describe('the miss budget (guessing limits)', () => {
    it('turns away a client that used its budget, even when the code it asks for exists, and writes nothing', async () => {
      await create(A);
      const per = LIMITS.miss.max / 10;
      await seed('miss', 'ip', 1); // (the create above already cost one miss)
      for (let i = 0; i < 9; i++) expect((await batch(unknownCodes(per, `g${i}`))).status).toBe(200);
      expect((await batch(unknownCodes(per - 2, 'last'))).status).toBe(200); // 1 + 1 + 180 + 18 = 200
      const before = await counters();
      // Budget gone: everything is refused, hits included, on every path.
      expect((await get(A)).status).toBe(429);
      expect((await get(B)).status).toBe(429);
      expect((await batch([A])).status).toBe(429);
      expect((await put(A, { progress: P2, baseVersion: 1 })).status).toBe(429);
      expect((await create(B)).status).toBe(429);
      expect(await counters()).toBe(before); // refused requests wrote nothing
      const refused = await get(A);
      expect(refused.headers.get('Retry-After')).not.toBeNull();
      expect(await refused.text()).toBe('{"error":"rate_limited"}'); // no record
      t += 3_600_000; // the hour is over
      expect((await get(A)).status).toBe(200);
    });

    it('reserves a batch before looking anything up: one that does not fit what is left is refused whole', async () => {
      await create(A);
      await seed('miss', 'ip', LIMITS.miss.max - 11);
      const fits = await batch([A, ...unknownCodes(9)]);
      expect(fits.status).toBe(200);
      const { records } = (await jsonOf(fits)) as { records: unknown[] };
      expect(records[0]).toMatchObject({ progress: P1 });
      expect(records.slice(1).every((r) => r === null)).toBe(true);
      const before = await counters();
      expect((await batch(unknownCodes(5, 'next'))).status).toBe(429); // 9 misses are on the books; 5 more do not fit...
      expect(await counters()).toBe(before);
    });

    it('gives the hits back, so a client that only finds its records is never throttled', async () => {
      await create(A);
      for (let i = 0; i < LIMITS.miss.max + 50; i++) expect((await get(A)).status).toBe(200);
      expect((await batch([A, A, A])).status).toBe(200);
      expect(await missCount()).toBe(1); // just the create
    });

    it('refunds into the same hour it reserved from, even when the request straddles the hour', async () => {
      await create(A);
      await testDb.db.prepare('DELETE FROM rate_limit').run();
      const base = (Math.floor(T0 / 3_600_000) + 1) * 3_600_000 - 1000; // one second before the hour turns
      let calls = 0;
      const straddling: Deps = { now: () => (calls++ === 0 ? base : base + 2000), random: () => 0.99 };
      expect((await getRecord(ctx('/api/sync', { code: A }), straddling)).status).toBe(200);
      expect(calls).toBeGreaterThan(1); // the clock really did move on during the request
      const rows = (await testDb.db.prepare("SELECT key, count FROM rate_limit WHERE key LIKE 'miss:%'").all<{ key: string; count: number }>()).results;
      expect(rows.every((r) => r.count === 0)).toBe(true); // nothing is left counted for a hit
      expect(rows).toHaveLength(1); // and it was all done in the hour it started
    });

    it('counts every create attempt as a miss', async () => {
      await seed('miss', 'ip', LIMITS.miss.max - 1);
      expect((await create(A)).status).toBe(201); // the 200th miss
      expect((await get(A)).status).toBe(429);
    });

    it('caps misses for a whole IPv6 /48, however many /64s it spreads over', async () => {
      const inBlock = (n: number) => `2001:db8:77:${n.toString(16)}::1`;
      await seed('miss48', '2001:db8:77', LIMITS.miss48.max);
      // None of these /64s has a miss of its own, but the /48 is out of budget.
      expect((await get(A, { ip: inBlock(9) })).status).toBe(429);
      expect((await get(A, { ip: '2001:db8:78::1' })).status).toBe(404); // another /48 is fine
      expect((await get(A, { ip: IP })).status).toBe(404);
    });

    it('charges IPv6 misses to the /48 too', async () => {
      await get(B, { ip: '2001:db8:5:1::1' });
      await get(B, { ip: '2001:db8:5:2::1' });
      const rows = await testDb.db.prepare("SELECT count FROM rate_limit WHERE key LIKE 'miss48:%'").all<{ count: number }>();
      expect(rows.results.map((r) => r.count)).toEqual([2]);
    });

    describe('parallel requests cannot overspend it', () => {
      it('120 parallel batches of 60 unknown codes from one IP do at most budget-many lookups', async () => {
        const spy = spyOn(testDb.db);
        const e: Env = { DB: spy.db, SYNC_PEPPER: PEPPER };
        const codes = unknownCodes(60);
        const results = await Promise.all(Array.from({ length: 120 }, () => batch(codes, {}, e)));
        const served = results.filter((r) => r.status === 200).length;
        expect(served).toBeLessThanOrEqual(Math.floor(LIMITS.miss.max / 60)); // 3
        expect(served).toBeGreaterThan(0);
        expect(results.filter((r) => r.status === 429)).toHaveLength(120 - served);
        // The lookups themselves: one SELECT on the sync table per served batch, never more.
        expect(spy.sql.filter((q) => /FROM sync\b/.test(q))).toHaveLength(served);
        expect(await missCount()).toBeLessThanOrEqual(LIMITS.miss.max);
      });

      it('parallel single lookups: exactly the remaining budget gets through', async () => {
        await seed('miss', 'ip', LIMITS.miss.max - 10);
        const results = await Promise.all(Array.from({ length: 60 }, (_, i) => get(`word-word-word-${String(i).padStart(2, '0')}`)));
        expect(results.filter((r) => r.status === 404)).toHaveLength(10);
        expect(results.filter((r) => r.status === 429)).toHaveLength(50);
        expect(await missCount()).toBe(LIMITS.miss.max);
      });

      it('parallel lookups that hit give everything back', async () => {
        await create(A);
        const results = await Promise.all(Array.from({ length: 80 }, () => get(A)));
        expect(results.every((r) => r.status === 200)).toBe(true);
        expect(await missCount()).toBe(1);
      });

      it('a /48 is capped under parallel requests from many /64s too', async () => {
        await seed('miss48', '2001:db8:99', LIMITS.miss48.max - 7);
        const results = await Promise.all(Array.from({ length: 40 }, (_, i) => get(B, { ip: `2001:db8:99:${(i + 1).toString(16)}::1` })));
        expect(results.filter((r) => r.status === 404)).toHaveLength(7);
        expect(results.filter((r) => r.status === 429)).toHaveLength(33);
      });

      it('parallel creates stop at the create limit', async () => {
        await seed('create', 'ip', LIMITS.create.max - 5);
        const results = await Promise.all(Array.from({ length: 30 }, (_, i) => create(`word-word-word-${String(i).padStart(2, '0')}`)));
        expect(results.filter((r) => r.status === 201)).toHaveLength(5);
        expect(results.filter((r) => r.status === 429)).toHaveLength(25);
      });
    });

    describe('when the global guess counter is over its limit', () => {
      beforeEach(async () => {
        await create(A);
        await seed('missAll', 'all', LIMITS.missAll.max + 1);
      });

      it('leaves a teacher with a couple of stale codes alone', async () => {
        expect((await get(A, { ip: '192.0.2.1' })).status).toBe(200);
        const res = await batch([A, 'stale-old-code-01', 'stale-old-code-02'], { ip: '192.0.2.2' });
        expect(res.status).toBe(200);
        expect(((await jsonOf(res)).records as unknown[])[0]).toMatchObject({ progress: P1 });
        expect((await batch([A], { ip: '192.0.2.2' })).status).toBe(200);
      });

      it(`allows ${TIGHT_MISSES} outstanding lookups a client, so a teacher page asks ${TIGHT_BATCH_CODES} at a time`, async () => {
        const ip = '192.0.2.3';
        expect((await batch(unknownCodes(TIGHT_BATCH_CODES + 1), { ip })).status).toBe(429); // too big for tight mode
        const chunk = await batch([A, ...unknownCodes(TIGHT_BATCH_CODES - 1)], { ip });
        expect(chunk.status).toBe(200); // fits, and its hit is given back
        expect(((await jsonOf(chunk)).records as unknown[])[0]).toMatchObject({ progress: P1 });
        expect((await batch(unknownCodes(2, 'more'), { ip })).status).toBe(429); // 9 misses on the books
        expect((await get(A, { ip: '192.0.2.4' })).status).toBe(200); // a client with none is unaffected
      });

      it('does not apply before the global counter is over its limit', async () => {
        await testDb.reset();
        await create(A);
        const ip = '192.0.2.5';
        expect((await batch(unknownCodes(60), { ip })).status).toBe(200);
        expect((await get(A, { ip })).status).toBe(200);
      });
    });

    describe('creating codes', () => {
      it(`allows ${LIMITS.create.max} new codes an hour per client`, async () => {
        for (let i = 0; i < LIMITS.create.max; i++) expect((await create(`word-word-word-${String(i).padStart(2, '0')}`)).status).toBe(201);
        const before = await counters();
        expect((await create(A)).status).toBe(429);
        expect(await counters()).toBe(before);
        expect((await put('word-word-word-00', { progress: P2, baseVersion: 1 })).status).toBe(409); // updates are not creates
        expect((await create(A, P1, { ip: '203.0.113.50' })).status).toBe(201);
      });

      it('costs no write to refuse a create when the overall limit (or the client limit) is already full', async () => {
        const writes = (sql: string[]) => sql.filter((q) => /^\s*(INSERT|UPDATE|DELETE)/i.test(q));
        for (const full of ['createAll', 'create'] as const) {
          await testDb.reset();
          await seed(full, full === 'create' ? 'ip' : 'all', LIMITS[full].max);
          const before = await counters();
          const spy = spyOn(testDb.db);
          const res = await put(A, { progress: P1, baseVersion: 0 }, {}, { DB: spy.db, SYNC_PEPPER: PEPPER });
          expect(res.status, full).toBe(429);
          expect(res.headers.get('Retry-After')).not.toBeNull();
          expect(writes(spy.sql), full).toEqual([]);
          expect(await counters(), full).toBe(before);
        }
      });

      it(`allows ${LIMITS.createAll.max} new codes an hour in total, from any clients`, async () => {
        await seed('createAll', 'all', LIMITS.createAll.max - 1);
        expect((await create(A, P1, { ip: '198.51.100.1' })).status).toBe(201);
        const over = await create(B, P1, { ip: '198.51.100.2' });
        expect(over.status).toBe(429);
        expect(over.headers.get('Retry-After')).not.toBeNull();
        expect((await get(A, { ip: '198.51.100.3' })).status).toBe(200); // reads still work
        t += 3_600_000;
        expect((await create(B, P1, { ip: '198.51.100.2' })).status).toBe(201);
      });
    });
  });

  describe('a request that needs no database costs none', () => {
    it('refuses cross-site and malformed requests before any statement', async () => {
      const spy = spyOn(testDb.db);
      const e: Env = { DB: spy.db, SYNC_PEPPER: PEPPER, SYNC_HOST: HOST };
      const good = JSON.stringify({ progress: P1, baseVersion: 0 });
      const cases: [string, Promise<Response>, number][] = [
        ['text/plain PUT', put(A, undefined, { raw: good, type: 'text/plain' }, e), 415],
        ['text/plain batch', batch([A], { type: 'text/plain' }, e), 415],
        ['no content type', put(A, undefined, { raw: good, type: null }, e), 415],
        ['no code header', putRecord(ctx('/api/sync', { method: 'PUT', body: { progress: P1, baseVersion: 0 } }, e), deps), 400],
        ['no code header (GET)', getRecord(ctx('/api/sync', {}, e), deps), 400],
        ['bad JSON', put(A, undefined, { raw: '{nope' }, e), 400],
        ['extra field', put(A, { progress: P1, baseVersion: 0, x: 1 }, {}, e), 400],
        ['bad progress', put(A, { progress: 'AAAA', baseVersion: 0 }, {}, e), 400],
        ['oversized progress', put(A, { progress: 'A'.repeat(MAX_PROGRESS_CHARS + 1), baseVersion: 0 }, {}, e), 413],
        ['bad batch', batch('nope', {}, e), 400],
        ['too many codes', batch(unknownCodes(MAX_BATCH_CODES + 1), {}, e), 400],
        ['empty batch', batch([], {}, e), 200],
        ['wrong host', get(A, { host: 'x.pages.dev' }, e), 403],
        ['no pepper', get(A, {}, { DB: spy.db, SYNC_HOST: HOST }), 503],
      ];
      for (const [what, response, status] of cases) expect((await response).status, what).toBe(status);
      expect(spy.sql).toEqual([]);
    });
  });

  describe('retention and cleanup', () => {
    it(`stops finding a record ${RETENTION_DAYS} days after its last write`, async () => {
      await create(A);
      t = T0 + (RETENTION_DAYS - 1) * DAY;
      expect((await get(A)).status).toBe(200);
      t = T0 + RETENTION_DAYS * DAY;
      expect((await get(A)).status).toBe(404);
      expect(await jsonOf(await batch([A]))).toEqual({ records: [null] });
    });

    it('counts from the last write, not from creation', async () => {
      const v = await made(A, P1);
      t = T0 + 300 * DAY;
      await put(A, { progress: P2, baseVersion: v });
      t = T0 + 600 * DAY;
      expect(await jsonOf(await get(A))).toMatchObject({ progress: P2, version: v + 1 });
    });

    it('lets an expired code be created again, and its version keeps climbing', async () => {
      const v = await made(A, P1);
      t = T0 + (RETENTION_DAYS + 1) * DAY;
      expect((await put(A, { progress: P2, baseVersion: v })).status).toBe(404);
      const again = await create(A, P2);
      expect(again.status).toBe(201);
      // A device still holding `v` cannot overwrite the new record without a conflict.
      expect(await jsonOf(again)).toMatchObject({ version: v + 1 });
      const stale = await put(A, { progress: P3, baseVersion: v });
      expect(stale.status).toBe(409);
      expect(await jsonOf(await get(A))).toMatchObject({ progress: P2, version: v + 1 });
    });

    it('starts a code whose old row is gone at a fresh random version', async () => {
      random = 0.25;
      const v = await made(A, P1);
      t = T0 + (RETENTION_DAYS + 1) * DAY;
      await sweep(testDb.db, t);
      random = 0.75;
      expect(await made(A, P2)).not.toBe(v);
    });

    it('deletes expired records and finished rate windows when a request runs the sweep', async () => {
      await create(A);
      await create(B);
      t = T0 + (RETENTION_DAYS + 1) * DAY;
      random = 0; // this request sweeps
      expect((await get(A)).status).toBe(404);
      const rows = await testDb.db.prepare('SELECT COUNT(*) AS n FROM sync').first<{ n: number }>();
      expect(rows?.n).toBe(0);
      const windows = await testDb.db.prepare('SELECT COUNT(*) AS n FROM rate_limit WHERE expires_at <= ?').bind(t).first<{ n: number }>();
      expect(windows?.n).toBe(0);
    });

    it('cleans up rate-limit rows left behind by a flood of misses', async () => {
      for (let i = 1; i <= 5; i++) await get(B, { ip: `198.51.100.${i}` }); // a miss row each, plus the shared global one
      const rows = async () => (await testDb.db.prepare('SELECT COUNT(*) AS n FROM rate_limit').first<{ n: number }>())!.n;
      expect(await rows()).toBeGreaterThanOrEqual(6);
      t += 2 * 3_600_000;
      random = 0;
      expect((await get(B, { ip: '203.0.113.200' })).status).toBe(404);
      expect(await rows()).toBeLessThanOrEqual(2); // only this request's own fresh rows
    });

    it('sweeps in bounded batches', async () => {
      for (let i = 0; i < 5; i++) await create(`word-word-word-${String(i).padStart(2, '0')}`);
      t = T0 + (RETENTION_DAYS + 1) * DAY;
      await sweep(testDb.db, t, 2);
      const left = await testDb.db.prepare('SELECT COUNT(*) AS n FROM sync').first<{ n: number }>();
      expect(left?.n).toBe(3);
      expect(cutoff(t)).toBe(T0 + DAY);
    });

    it('hands the sweep to waitUntil when the platform offers it', async () => {
      random = 0;
      const pending: Promise<unknown>[] = [];
      const c = ctx('/api/sync', { method: 'PUT', code: A, body: { progress: P1, baseVersion: 0 } });
      c.waitUntil = (p) => pending.push(p);
      expect((await putRecord(c, deps)).status).toBe(201);
      expect(pending).toHaveLength(1);
      await Promise.all(pending);
    });
  });

  describe('privacy', () => {
    it('stores no raw sync code and no IP address, only keyed hashes', async () => {
      const ip = '203.0.113.201';
      await create(A, P1, { ip });
      await get(A, { ip });
      await get(B, { ip: '2001:db8:aaaa:bbbb::5' });
      const dump = JSON.stringify([
        ...(await testDb.db.prepare('SELECT * FROM sync').all()).results,
        ...(await testDb.db.prepare('SELECT * FROM rate_limit').all()).results,
      ]);
      for (const secret of [A, B, ip, '2001:db8', 'aaaa:bbbb', 'purple', 'tiger', 'otter']) expect(dump).not.toContain(secret);
      expect(dump).toContain(P1); // the progress code is the one thing stored
      const hash = await codeKey(env, A);
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
      expect(dump).toContain(hash);
    });

    it('never logs a sync code, even when storage fails', async () => {
      const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
      await create(A);
      await get(A);
      await put(A, { progress: P2, baseVersion: 0 });
      await get(B);
      const broken: Env = { DB: { prepare: () => { throw new Error(`boom ${A}`); } }, SYNC_PEPPER: PEPPER };
      const res = await get(A, {}, broken);
      expect(res.status).toBe(503);
      expect(await res.text()).toBe('{"error":"unavailable"}');
      expect(JSON.stringify(spies.map((s) => s.mock.calls))).not.toContain('purple');
      expect(JSON.stringify(spies.map((s) => s.mock.calls))).not.toContain(A);
    });
  });

  describe('the pepper is required', () => {
    it.each([
      ['missing', undefined],
      ['empty', ''],
      ['too short', 'short-secret'],
    ])('answers 503 on every endpoint when SYNC_PEPPER is %s, and writes nothing', async (_what, pepper) => {
      const e: Env = { DB: testDb.db, SYNC_PEPPER: pepper };
      expect((await get(A, {}, e)).status).toBe(503);
      expect((await put(A, { progress: P1, baseVersion: 0 }, {}, e)).status).toBe(503);
      expect((await batch([A], {}, e)).status).toBe(503);
      const rows = await testDb.db.prepare('SELECT (SELECT COUNT(*) FROM sync) + (SELECT COUNT(*) FROM rate_limit) AS n').first<{ n: number }>();
      expect(rows?.n).toBe(0);
    });

    it('is reported by /api/health, which still answers', async () => {
      const without = await health(ctx('/api/health', {}, { DB: testDb.db }));
      expect(without.status).toBe(200);
      expect(await jsonOf(without)).toEqual({ ok: true, pepper: false });
      expect(await jsonOf(await health(ctx('/api/health', {})))).toEqual({ ok: true, pepper: true });
    });

    it('keys the hashes: another pepper cannot reach a record, and codes hash differently', async () => {
      const other: Env = { DB: testDb.db, SYNC_PEPPER: 'another-pepper-also-not-a-secret-9876543210' };
      expect(await codeKey(other, A)).not.toBe(await codeKey(env, A));
      expect(await codeKey(env, A)).toBe(await codeKey(env, A));
      await create(A);
      expect((await get(A, {}, other)).status).toBe(404);
      expect((await get(A)).status).toBe(200);
    });
  });

  describe('the host', () => {
    const only: () => Env = () => ({ DB: testDb.db, SYNC_PEPPER: PEPPER, SYNC_HOST: HOST });

    it('serves the configured host and refuses any other before touching the database', async () => {
      await create(A);
      expect((await get(A, {}, only())).status).toBe(200);
      expect((await get(A, { host: 'NOTEPRACTICE.test' }, only())).status).toBe(200);
      const rowsBefore = await testDb.db.prepare('SELECT COUNT(*) AS n FROM rate_limit').first<{ n: number }>();
      for (const host of ['notepractice.pages.dev', 'evil.test', `${HOST}.evil.test`]) {
        const e = only();
        expect((await get(A, { host }, e)).status).toBe(403);
        expect((await put(A, { progress: P1, baseVersion: 0 }, { host }, e)).status).toBe(403);
        expect((await batch([A], { host }, e)).status).toBe(403);
        expect((await health(ctx('/api/health', { host }, e))).status).toBe(403);
      }
      const rowsAfter = await testDb.db.prepare('SELECT COUNT(*) AS n FROM rate_limit').first<{ n: number }>();
      expect(rowsAfter?.n).toBe(rowsBefore!.n); // refused requests leave no counter rows
    });

    it('allows every host when SYNC_HOST is not set (local dev)', async () => {
      expect((await get(A, { host: 'localhost:8788' })).status).toBe(404);
    });
  });

  describe('availability and routing', () => {
    it('answers 503 for everything when the database is not bound yet', async () => {
      const bare: Env = { SYNC_PEPPER: PEPPER };
      expect((await get(A, {}, bare)).status).toBe(503);
      expect((await put(A, { progress: P1, baseVersion: 0 }, {}, bare)).status).toBe(503);
      expect((await batch([], {}, bare)).status).toBe(503);
      expect((await health(ctx('/api/health', {}, bare))).status).toBe(503);
    });

    it('answers 503, and nothing else, when the database fails', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const broken: Env = { DB: { prepare: () => { throw new Error('D1_ERROR: details that must not leak'); } }, SYNC_PEPPER: PEPPER };
      const res = await get(A, {}, broken);
      expect(res.status).toBe(503);
      expect(await res.text()).not.toContain('details');
      expect((await health(ctx('/api/health', {}, broken))).status).toBe(503);
    });

    it('reports healthy when the database answers', async () => {
      const res = await health(ctx('/api/health', {}));
      expect(res.status).toBe(200);
      expect(await jsonOf(res)).toEqual({ ok: true, pepper: true });
    });

    it('wires the route files to the handlers', async () => {
      const via = (p: string, s: Sent) => ctx(p, s);
      expect((await healthGet(via('/api/health', {}))).status).toBe(200);
      expect((await codeGet(via('/api/sync', { code: A }))).status).toBe(404);
      expect((await codePut(via('/api/sync', { method: 'PUT', code: A, body: { progress: P1, baseVersion: 0 } }))).status).toBe(201);
      expect((await batchPost(via('/api/sync/batch', { method: 'POST', body: { codes: [A] } }))).status).toBe(200);
    });
  });
});

describe('clientId', () => {
  const id = (ip: string | null) => clientId(new Request('https://x.test/', ip === null ? {} : { headers: { 'CF-Connecting-IP': ip } }));

  it('uses an IPv4 address as is, with no /48', () => {
    expect(id('203.0.113.7')).toEqual({ client: '203.0.113.7', wide: null });
    expect(id('::ffff:203.0.113.7')).toEqual({ client: '203.0.113.7', wide: null });
  });

  it('reduces IPv6 to its /64 and /48, however it is written', () => {
    for (const ip of ['2001:db8:1:2::1', '2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd', '2001:DB8:1:2:0:0:0:9']) {
      expect(id(ip)).toEqual({ client: '2001:db8:1:2', wide: '2001:db8:1' });
    }
    expect(id('2001:db8::1')).toEqual({ client: '2001:db8:0:0', wide: '2001:db8:0' });
    expect(id('::1')).toEqual({ client: '0:0:0:0', wide: '0:0:0' });
    expect(id('fe80::')).toEqual({ client: 'fe80:0:0:0', wide: 'fe80:0:0' });
  });

  it('puts clients with no address together', () => {
    expect(id(null)).toEqual({ client: 'unknown', wide: null });
  });
});
