// The sync API (functions/api/**), run against the real migrations on two databases: an in-memory
// SQLite and a real local D1 (see tests/d1.ts). All data is made up; IPs are documentation ranges.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { batchRecords, getRecord, health, putRecord } from '../functions/_lib/handlers';
import type { Ctx, Deps, Env } from '../functions/_lib/env';
import { onRequest as healthAny, onRequestGet as healthGet } from '../functions/api/health';
import { onRequest as batchAny, onRequestPost as batchPost } from '../functions/api/sync/batch';
import { onRequest as codeAny, onRequestGet as codeGet, onRequestPut as codePut } from '../functions/api/sync/[code]';
import { clientId, codeKey } from '../functions/_lib/keys';
import { LIMITS } from '../functions/_lib/rateLimit';
import { cutoff, sweep } from '../functions/_lib/store';
import { encodeProfile } from '../src/core/codec';
import { newStudent } from '../src/core/engine';
import { MAX_BATCH_CODES, MAX_PROGRESS_CHARS, RETENTION_DAYS } from '../src/core/syncProtocol';
import { GOLDEN_CODES } from './fixtures/codes';
import { DAY, T0 } from './helpers';
import { type TestDb, localD1, sqliteDb } from './d1';

// The real-D1 half starts workerd and makes hundreds of calls in the rate-limit tests: slow on a busy CI box.
vi.setConfig({ testTimeout: 60_000 });

const A = 'purple-tiger-river-42';
const B = 'quiet-otter-meadow-07';
const IP = '203.0.113.7';

/** Valid progress codes, all different. */
const P1 = GOLDEN_CODES.v1Played!.code;
const P2 = GOLDEN_CODES.v3Played!.code;
const P3 = GOLDEN_CODES.v3Full!.code;
const FRESH = encodeProfile({ name: newStudent() }, T0);

interface Sent {
  method?: string;
  body?: unknown;
  /** Send this text as the body instead of JSON-encoding `body`. */
  raw?: string;
  ip?: string;
  type?: string | null;
  headers?: Record<string, string>;
}

describe.each([
  ['in-memory SQLite', sqliteDb],
  ['local D1 (workerd)', localD1],
])('sync API on %s', (_name, open) => {
  let testDb: TestDb;
  let env: Env;
  let t: number;
  /** What Math.random returns: high enough that no write runs the retention sweep. */
  let random: number;
  const deps: Deps = { now: () => t, random: () => random };

  beforeAll(async () => {
    testDb = await open();
  }, 60_000);
  afterAll(async () => testDb.dispose());
  beforeEach(async () => {
    await testDb.reset();
    env = { DB: testDb.db };
    t = T0;
    random = 0.99;
  });
  afterEach(() => vi.restoreAllMocks());

  function request(path: string, s: Sent): Request {
    const headers = new Headers({ 'CF-Connecting-IP': s.ip ?? IP, ...s.headers });
    if (s.type !== null) headers.set('Content-Type', s.type ?? 'application/json');
    const hasBody = s.raw !== undefined || s.body !== undefined;
    return new Request(`https://notepractice.test${path}`, {
      method: s.method ?? 'GET',
      headers,
      body: hasBody ? (s.raw ?? JSON.stringify(s.body)) : undefined,
    });
  }
  const ctx = (path: string, s: Sent, code?: string, e: Env = env): Ctx => ({ request: request(path, s), env: e, params: code === undefined ? {} : { code } });

  const get = (code: string, s: Sent = {}) => getRecord(ctx(`/api/sync/${code}`, s, code), deps);
  const put = (code: string, body: unknown, s: Sent = {}) => putRecord(ctx(`/api/sync/${code}`, { method: 'PUT', body, ...s }, code), deps);
  const batch = (codes: unknown, s: Sent = {}) => batchRecords(ctx('/api/sync/batch', { method: 'POST', body: { codes }, ...s }), deps);
  const create = (code: string, progress = P1, s: Sent = {}) => put(code, { progress, baseVersion: 0 }, s);
  const jsonOf = async (r: Response) => (await r.json()) as Record<string, unknown>;

  describe('create and fetch', () => {
    it('creates a record at version 1 and returns it by sync code', async () => {
      const made = await create(A);
      expect(made.status).toBe(201);
      expect(await jsonOf(made)).toEqual({ version: 1, updatedAt: T0 });

      const got = await get(A);
      expect(got.status).toBe(200);
      expect(await jsonOf(got)).toEqual({ progress: P1, version: 1, updatedAt: T0 });
    });

    it('keeps codes apart', async () => {
      await create(A, P1);
      await create(B, P2);
      expect(await jsonOf(await get(A))).toMatchObject({ progress: P1 });
      expect(await jsonOf(await get(B))).toMatchObject({ progress: P2 });
    });

    it('stores a replacement at the next version', async () => {
      await create(A, P1);
      t += 5000;
      const res = await put(A, { progress: P2, baseVersion: 1 });
      expect(res.status).toBe(200);
      expect(await jsonOf(res)).toEqual({ version: 2, updatedAt: T0 + 5000 });
      expect(await jsonOf(await get(A))).toEqual({ progress: P2, version: 2, updatedAt: T0 + 5000 });
    });

    it('answers every response with no-store, nosniff and no referrer', async () => {
      await create(A);
      for (const res of [await get(A), await get(B), await put(A, { progress: P2, baseVersion: 9 })]) {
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
      await create(A, P1);
      await put(A, { progress: P2, baseVersion: 1 }); // another device got there first
      const stale = await put(A, { progress: P3, baseVersion: 1 });
      expect(stale.status).toBe(409);
      const body = (await jsonOf(stale)) as { error: string; current: { progress: string; version: number } };
      expect(body.error).toBe('conflict');
      expect(body.current).toMatchObject({ progress: P2, version: 2 });

      const retry = await put(A, { progress: P3, baseVersion: body.current.version });
      expect(retry.status).toBe(200);
      expect(await jsonOf(retry)).toMatchObject({ version: 3 });
      expect(await jsonOf(await get(A))).toMatchObject({ progress: P3, version: 3 });
    });

    it('refuses a baseVersion from the future', async () => {
      await create(A, P1);
      expect((await put(A, { progress: P2, baseVersion: 7 })).status).toBe(409);
    });

    it('refuses to create over a live record, and hands back what is there', async () => {
      await create(A, P1);
      const again = await create(A, P2);
      expect(again.status).toBe(409);
      expect(await jsonOf(again)).toMatchObject({ error: 'conflict', current: { progress: P1, version: 1 } });
    });

    it('lets exactly one of two racing creates win', async () => {
      const results = await Promise.all([create(A, P1), create(A, P2)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    });

    it('lets exactly one of two racing updates win', async () => {
      await create(A, P1);
      const results = await Promise.all([put(A, { progress: P2, baseVersion: 1 }), put(A, { progress: P3, baseVersion: 1 })]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(await jsonOf(await get(A))).toMatchObject({ version: 2 });
    });

    it('treats a retry of a write that already landed as done', async () => {
      await create(A, P1);
      await put(A, { progress: P2, baseVersion: 1 });
      const retry = await put(A, { progress: P2, baseVersion: 1 }); // the first response was lost
      expect(retry.status).toBe(200);
      expect(await jsonOf(retry)).toMatchObject({ version: 2 });
    });

    it('treats a retried create the same way', async () => {
      await create(A, P1);
      const retry = await create(A, P1);
      expect(retry.status).toBe(200);
      expect(await jsonOf(retry)).toMatchObject({ version: 1 });
    });

    it('answers 404 for an update to a code that does not exist', async () => {
      expect((await put(A, { progress: P1, baseVersion: 3 })).status).toBe(404);
    });
  });

  describe('no enumeration oracle', () => {
    it('answers an unknown code and a malformed one identically', async () => {
      await create(A);
      const probes = [B, 'nope', '', 'UPPER-CASE-WORDS-42', 'a-b-c-1', `${A}x`, 'x'.repeat(5000), '../health', 'batch'];
      const answers = await Promise.all(probes.map(async (code) => {
        const res = await get(code, { ip: `198.51.100.${probes.indexOf(code) + 1}` });
        return [res.status, await res.text()];
      }));
      for (const a of answers) expect(a).toEqual([404, '{"error":"not_found"}']);
    });

    it('answers PUT to a malformed code like a PUT to an unknown one', async () => {
      const unknown = await put(B, { progress: P1, baseVersion: 2 });
      const malformed = await put('not a code', { progress: P1, baseVersion: 2 });
      expect([malformed.status, await malformed.text()]).toEqual([unknown.status, await unknown.text()]);
      expect(malformed.status).toBe(404);
    });

    it('does not read a malformed PUT body before saying 404', async () => {
      expect((await put('nope', undefined, { raw: '{not json', headers: {} })).status).toBe(404);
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
      const bad = new Request('https://notepractice.test/api/sync/x', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': IP },
        body: new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]),
      });
      expect((await putRecord({ request: bad, env, params: { code: A } }, deps)).status).toBe(400);
    });

    it.each([
      ['an empty string', ''],
      ['text outside the base64url alphabet', 'not a progress code!'],
      ['the right alphabet but not a code', 'AAAAAAAAAAAAAAAAAAAA'],
      ['a code with a typo (bad checksum)', P2.slice(0, 20) + (P2[20] === 'A' ? 'B' : 'A') + P2.slice(21)],
      ['a truncated code', P2.slice(0, P2.length - 10)],
      ['a number', 12345],
      ['an object', { code: P1 }],
    ])('refuses progress that is %s', async (_what, progress) => {
      const res = await put(A, { progress, baseVersion: 0 });
      expect(res.status).toBe(400);
      expect(await jsonOf(res)).toEqual({ error: 'invalid_progress' });
      expect((await get(A)).status).toBe(404); // nothing was stored
    });

    it('accepts every kind of valid progress code, old and new', async () => {
      let i = 0;
      for (const g of Object.values(GOLDEN_CODES)) {
        const res = await create(`word-word-word-${String(10 + i++)}`, g.code);
        expect(res.status, g.about).toBe(201);
      }
      expect((await create(A, FRESH)).status).toBe(201);
    });

    it(`refuses progress longer than ${MAX_PROGRESS_CHARS} characters with 413`, async () => {
      const res = await put(A, { progress: 'A'.repeat(MAX_PROGRESS_CHARS + 1), baseVersion: 0 });
      expect(res.status).toBe(413);
      expect(await jsonOf(res)).toEqual({ error: 'too_large' });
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
      const streamed = new Request('https://notepractice.test/api/sync/x', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': IP },
        body: stream,
        duplex: 'half',
      } as RequestInit);
      expect((await putRecord({ request: streamed, env, params: { code: A } }, deps)).status).toBe(413);
      expect(sent).toBeLessThan(10); // it stopped reading early
    });
  });

  describe('batch', () => {
    it('returns records in the order asked, null for codes with none', async () => {
      await create(A, P1);
      await create(B, P2);
      const res = await batch([B, 'nope', A, 'zzz-zzz-zzz-99', A]);
      expect(res.status).toBe(200);
      const { records } = (await jsonOf(res)) as { records: unknown[] };
      expect(records).toEqual([
        { progress: P2, version: 1, updatedAt: T0 },
        null,
        { progress: P1, version: 1, updatedAt: T0 },
        null,
        { progress: P1, version: 1, updatedAt: T0 },
      ]);
    });

    it('takes an empty list', async () => {
      expect(await jsonOf(await batch([]))).toEqual({ records: [] });
    });

    it(`takes ${MAX_BATCH_CODES} codes and refuses more with 400`, async () => {
      const codes = (n: number) => Array.from({ length: n }, (_, i) => `word-word-word-${String(i % 100).padStart(2, '0')}`);
      expect((await batch(codes(MAX_BATCH_CODES))).status).toBe(200);
      const res = await batch(codes(MAX_BATCH_CODES + 1));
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

  describe('rate limits', () => {
    it(`allows ${LIMITS.ip.max} requests a minute per client, then 429 with Retry-After`, async () => {
      for (let i = 0; i < LIMITS.ip.max; i++) expect((await get(B)).status).toBe(404);
      const over = await get(B);
      expect(over.status).toBe(429);
      expect(await jsonOf(over)).toEqual({ error: 'rate_limited' });
      expect(Number(over.headers.get('Retry-After'))).toBeGreaterThan(0);
      expect(Number(over.headers.get('Retry-After'))).toBeLessThanOrEqual(60);

      expect((await get(B, { ip: '203.0.113.99' })).status).toBe(404); // someone else is unaffected
      t += 60_000; // the next window
      expect((await get(B)).status).toBe(404);
    });

    it('counts an IPv6 client by its /64, so rotating addresses inside it does not reset the limit', async () => {
      for (let i = 0; i < LIMITS.ip.max; i++) await get(B, { ip: `2001:db8:1:2:${i.toString(16)}::1` });
      expect((await get(B, { ip: '2001:db8:1:2:dead:beef:0:1' })).status).toBe(429);
      expect((await get(B, { ip: '2001:db8:1:3::1' })).status).toBe(404);
    });

    it('throttles a client that keeps guessing unknown codes, but never one that finds its record', async () => {
      await create(A);
      const guesses = (n: number) => Array.from({ length: n }, (_, i) => `guess-guess-guess-${String(i).padStart(2, '0')}`);
      const per = LIMITS.miss.max / 10;
      for (let i = 0; i < 10; i++) expect((await batch(guesses(per))).status).not.toBe(429);
      expect((await batch(guesses(per))).status).toBe(429); // 200 misses used up
      expect((await get(B)).status).toBe(429); // a single wrong guess is now refused too
      t += 60_000;
      expect((await get(A)).status).toBe(200); // the real code still works
      expect((await batch([A])).status).toBe(200);
      t += 3_600_000;
      expect((await get(B)).status).toBe(404); // the hour is over
    });

    it('caps wrong guesses across all clients, so a botnet cannot out-guess it', async () => {
      await create(A);
      const guesses = Array.from({ length: 60 }, (_, i) => `guess-guess-guess-${String(i).padStart(2, '0')}`);
      let refused = 0;
      let sent = 0;
      for (let ip = 1; ip <= 100 && !refused; ip++) {
        for (let b = 0; b < 3 && !refused; b++, sent += 60) {
          const res = await batch(guesses, { ip: `198.51.100.${ip}` });
          if (res.status === 429) refused = ip;
        }
      }
      expect(refused).toBeGreaterThan(0);
      expect(sent).toBeLessThanOrEqual(LIMITS.missAll.max + 60);
      expect((await get(A, { ip: '192.0.2.200' })).status).toBe(200); // hits still work
      expect((await get(B, { ip: '192.0.2.201' })).status).toBe(429);
    });

    it(`allows ${LIMITS.create.max} new codes an hour per client`, async () => {
      for (let i = 0; i < LIMITS.create.max; i++) {
        expect((await create(`word-word-word-${String(i).padStart(2, '0')}`)).status).toBe(201);
      }
      const over = await create(A);
      expect(over.status).toBe(429);
      expect((await put('word-word-word-00', { progress: P2, baseVersion: 1 })).status).toBe(200); // updates are not creates
      expect((await create(A, P1, { ip: '203.0.113.50' })).status).toBe(201);
    });

    it(`allows ${LIMITS.code.max} requests a minute for one code, from anywhere`, async () => {
      await create(A);
      await create(B);
      for (let i = 0; i < LIMITS.code.max; i++) expect((await get(A, { ip: `198.51.100.${i + 1}` })).status).toBe(200);
      const over = await get(A, { ip: '198.51.100.250' });
      expect(over.status).toBe(429);
      expect((await get(B)).status).toBe(200); // other codes are unaffected
      expect((await put(A, { progress: P2, baseVersion: 1 })).status).toBe(429);
      t += 60_000;
      expect((await get(A)).status).toBe(200);
    });
  });

  describe('retention', () => {
    it(`stops finding a record ${RETENTION_DAYS} days after its last write`, async () => {
      await create(A);
      t = T0 + (RETENTION_DAYS - 1) * DAY;
      expect((await get(A)).status).toBe(200);
      t = T0 + RETENTION_DAYS * DAY;
      expect((await get(A)).status).toBe(404);
      expect((await batch([A])).status).toBe(200);
      expect(await jsonOf(await batch([A]))).toEqual({ records: [null] });
    });

    it('counts from the last write, not from creation', async () => {
      await create(A, P1);
      t = T0 + 300 * DAY;
      await put(A, { progress: P2, baseVersion: 1 });
      t = T0 + 600 * DAY;
      expect(await jsonOf(await get(A))).toMatchObject({ progress: P2, version: 2 });
    });

    it('lets an expired code be created again, from version 1', async () => {
      await create(A, P1);
      t = T0 + (RETENTION_DAYS + 1) * DAY;
      expect((await put(A, { progress: P2, baseVersion: 1 })).status).toBe(404);
      const again = await create(A, P2);
      expect(again.status).toBe(201);
      expect(await jsonOf(again)).toMatchObject({ version: 1 });
      expect(await jsonOf(await get(A))).toMatchObject({ progress: P2, version: 1 });
    });

    it('deletes expired records and finished rate windows when a write runs the sweep', async () => {
      await create(A);
      await create(B);
      t = T0 + (RETENTION_DAYS + 1) * DAY;
      random = 0; // this write sweeps
      await create('fresh-fresh-fresh-11');
      const rows = await testDb.db.prepare('SELECT COUNT(*) AS n FROM sync').first<{ n: number }>();
      expect(rows?.n).toBe(1);
      const windows = await testDb.db.prepare('SELECT COUNT(*) AS n FROM rate_limit WHERE expires_at <= ?').bind(t).first<{ n: number }>();
      expect(windows?.n).toBe(0);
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
      const c = ctx(`/api/sync/${A}`, { method: 'PUT', body: { progress: P1, baseVersion: 0 } }, A);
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
      for (const secret of [A, B, ip, '2001:db8', 'purple', 'tiger', 'otter']) expect(dump).not.toContain(secret);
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
      const broken = { prepare: () => { throw new Error(`boom ${A}`); } };
      const res = await getRecord(ctx(`/api/sync/${A}`, {}, A, { DB: broken }), deps);
      expect(res.status).toBe(503);
      expect(await res.text()).toBe('{"error":"unavailable"}');
      expect(JSON.stringify(spies.map((s) => s.mock.calls))).not.toContain('purple');
      expect(JSON.stringify(spies.map((s) => s.mock.calls))).not.toContain(A);
    });

    it('keys hashes with SYNC_PEPPER when one is set', async () => {
      const peppered: Env = { DB: testDb.db, SYNC_PEPPER: 'test-pepper-not-a-real-secret' };
      expect(await codeKey(peppered, A)).not.toBe(await codeKey(env, A));
      expect(await codeKey(peppered, A)).toBe(await codeKey(peppered, A));
      await putRecord(ctx(`/api/sync/${A}`, { method: 'PUT', body: { progress: P1, baseVersion: 0 } }, A, peppered), deps);
      expect((await getRecord(ctx(`/api/sync/${A}`, {}, A, peppered), deps)).status).toBe(200);
      expect((await get(A)).status).toBe(404); // another pepper cannot reach it
    });
  });

  describe('availability and routing', () => {
    it('answers 503 for everything when the database is not bound yet', async () => {
      const bare: Env = {};
      expect((await getRecord(ctx(`/api/sync/${A}`, {}, A, bare), deps)).status).toBe(503);
      expect((await putRecord(ctx(`/api/sync/${A}`, { method: 'PUT', body: { progress: P1, baseVersion: 0 } }, A, bare), deps)).status).toBe(503);
      expect((await batchRecords(ctx('/api/sync/batch', { method: 'POST', body: { codes: [] } }, undefined, bare), deps)).status).toBe(503);
      expect((await health(ctx('/api/health', {}, undefined, bare))).status).toBe(503);
    });

    it('answers 503, and nothing else, when the database fails', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const broken: Env = { DB: { prepare: () => { throw new Error('D1_ERROR: details that must not leak'); } } };
      const res = await getRecord(ctx(`/api/sync/${A}`, {}, A, broken), deps);
      expect(res.status).toBe(503);
      expect(await res.text()).not.toContain('details');
      expect((await health(ctx('/api/health', {}, undefined, broken))).status).toBe(503);
    });

    it('reports healthy when the database answers', async () => {
      const res = await health(ctx('/api/health', {}));
      expect(res.status).toBe(200);
      expect(await jsonOf(res)).toEqual({ ok: true });
    });

    it('wires the route files to the handlers and refuses other methods', async () => {
      const live: Env = { DB: testDb.db };
      const via = (p: string, s: Sent, code?: string) => ctx(p, s, code, live);
      expect((await healthGet(via('/api/health', {}))).status).toBe(200);
      expect((await codeGet(via(`/api/sync/${A}`, {}, A))).status).toBe(404);
      expect((await codePut(via(`/api/sync/${A}`, { method: 'PUT', body: { progress: P1, baseVersion: 0 } }, A))).status).toBe(201);
      expect((await batchPost(via('/api/sync/batch', { method: 'POST', body: { codes: [A] } }))).status).toBe(200);
      for (const [res, allow] of [
        [codeAny(), 'GET, PUT'],
        [batchAny(), 'POST'],
        [healthAny(), 'GET'],
      ] as const) {
        expect(res.status).toBe(405);
        expect(res.headers.get('Allow')).toBe(allow);
      }
    });
  });
});

describe('clientId', () => {
  const id = (ip: string | null) => clientId(new Request('https://x.test/', ip === null ? {} : { headers: { 'CF-Connecting-IP': ip } }));

  it('uses an IPv4 address as is', () => {
    expect(id('203.0.113.7')).toBe('203.0.113.7');
    expect(id('::ffff:203.0.113.7')).toBe('203.0.113.7');
  });

  it('reduces IPv6 to its /64, however it is written', () => {
    const expected = '2001:db8:1:2';
    for (const ip of ['2001:db8:1:2::1', '2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd', '2001:DB8:1:2:0:0:0:9']) expect(id(ip)).toBe(expected);
    expect(id('2001:db8::1')).toBe('2001:db8:0:0');
    expect(id('::1')).toBe('0:0:0:0');
    expect(id('fe80::')).toBe('fe80:0:0:0');
  });

  it('puts clients with no address together', () => {
    expect(id(null)).toBe('unknown');
  });
});
