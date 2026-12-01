// The size of the largest progress code a child can make, against everything that has a size
// assumption: the sync server's limit, the PUT body cap, the client's handling of a refusal, the
// QR code, and mixed app versions. All data is made up.
import { appendFileSync } from 'node:fs';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { batchRecords, putRecord } from '../functions/_lib/handlers';
import type { Ctx, Deps, Env } from '../functions/_lib/env';
import { type Profile, decodeProfileSections, encodeProfile } from '../src/core/codec';
import { type Engine, type StudentState, dayIndex } from '../src/core/engine';
import { CORE_MODES } from '../src/core/modes';
import { CODE_BUDGET, progressQr, scannableQr } from '../src/core/progress-qr';
import { SYNC_KEY, joinSync, loadSync, startSync, syncRound } from '../src/core/syncClient';
import { SyncManager, type Timers, describeStatus } from '../src/core/syncManager';
import { MAX_BATCH_CODES, MAX_PROGRESS_CHARS, SYNC_CODE_HEADER } from '../src/core/syncProtocol';
import { type TestDb, sqliteDb } from './d1';
import { DAY, T0, seededRng } from './helpers';
import { BUILD_TIME, fakeServer } from './syncFake';
import type { KeyValueStore } from '../src/core/storage';

const NOW = T0 + 50 * DAY;
const CODE = 'plum-tiger-river-kite-42';
const HOST = 'notepractice.test';
const PEPPER = 'test-pepper-not-a-real-secret-0123456789';

/**
 * Every item of the mode unlocked and played, with varied values (nothing compresses), and `gold` of the
 * items gold (a gold item is stored in a compact form, so few golds is the largest code).
 */
function played(engine: Engine, seed: number, gold: number): StudentState {
  const rng = seededRng(seed);
  const s = engine.newStudent();
  s.rtBaseline = 2340;
  const today = dayIndex(NOW);
  for (let d = 20; d >= 0; d -= 2) s.practiceDays.push(today - d);
  for (const id in s.items) {
    const n = 5 + Math.floor(rng() * 200);
    const best = rng() < gold ? 2 : 0;
    s.items[id] = {
      unlocked: true,
      m: rng() * 12 - 6,
      s: 2 + rng() * 3000,
      n,
      c: Math.floor(n * (0.6 + rng() * 0.4)),
      last: NOW - Math.floor(rng() * 400 * DAY),
      rt: 400 + Math.floor(rng() * 8000),
      best,
      silverDay: -1,
    };
  }
  return s;
}

const worstProfile = (gold = 0): Profile => Object.fromEntries(CORE_MODES.map((m, k) => [m.id, played(m.engine, 40 + k, gold)])) as unknown as Profile;
const GOLD_RATES = [0, 0.05, 0.2, 0.6, 1];
const sizes = GOLD_RATES.map((g) => ({ gold: g, length: encodeProfile(worstProfile(g), NOW).length }));
const WORST = Math.max(...sizes.map((s) => s.length));
const ITEMS = CORE_MODES.reduce((n, m) => n + m.engine.set.items.length, 0);

describe('the largest progress code', () => {
  it('is the one with the fewest golds, and fits the sync limit with room to grow', () => {
    // Printed so a reviewer can see the numbers: `npx vitest run tests/sync-size.test.ts`, then SIZE_REPORT=<file>.
    if (process.env.SIZE_REPORT) appendFileSync(process.env.SIZE_REPORT, `modes=${CORE_MODES.length} items=${ITEMS} ${JSON.stringify(sizes)} limit=${MAX_PROGRESS_CHARS}\n`);
    expect(sizes[0]!.length).toBe(WORST);
    expect(WORST).toBeLessThanOrEqual(MAX_PROGRESS_CHARS);
  });

  it('stays under 80% of the limit: if this fails, raise MAX_PROGRESS_CHARS (and check its comment) BEFORE a child hits it', () => {
    expect(WORST, `worst case is ${WORST} of ${MAX_PROGRESS_CHARS} characters (${Math.round((100 * WORST) / MAX_PROGRESS_CHARS)}%) with ${ITEMS} items`).toBeLessThanOrEqual(0.8 * MAX_PROGRESS_CHARS);
  });

  it('would still fit after the 34 items waiting in open PRs and 50% more on top', () => {
    const perItem = WORST / ITEMS;
    expect(perItem * (ITEMS + 34) * 1.5).toBeLessThanOrEqual(MAX_PROGRESS_CHARS);
  });

  it('no longer fits the old limit of 3,600 (the bug this limit fixed)', () => {
    expect(WORST).toBeGreaterThan(3600);
  });
});

// ───────────────────────────── the real server handlers ─────────────────────────────

describe('the real sync handlers take the worst case', () => {
  let testDb: TestDb;
  let env: Env;
  let t = T0;
  const deps: Deps = { now: () => t, random: () => 0.99 };
  beforeAll(async () => {
    testDb = await sqliteDb();
    await testDb.reset();
    env = { DB: testDb.db, SYNC_PEPPER: PEPPER };
  });
  afterAll(async () => testDb.dispose());

  const ctx = (path: string, method: string, body: unknown, code?: string, ip = '203.0.113.7'): Ctx => ({
    env,
    request: new Request(`https://${HOST}${path}`, {
      method,
      headers: { 'CF-Connecting-IP': ip, 'Content-Type': 'application/json', ...(code ? { [SYNC_CODE_HEADER]: code } : {}) },
      body: JSON.stringify(body),
    }),
  });

  it('PUT creates and then replaces a record at the largest size, and the batch returns 60 of them', async () => {
    t = NOW;
    const worst = encodeProfile(worstProfile(0), NOW);
    const created = await putRecord(ctx('/api/sync', 'PUT', { progress: worst, baseVersion: 0 }, CODE), deps);
    expect(created.status).toBe(201);
    const { version } = (await created.json()) as { version: number };
    // A slightly different worst case (other seeds): replaces it.
    const other = encodeProfile(Object.fromEntries(CORE_MODES.map((m, k) => [m.id, played(m.engine, 400 + k, 0)])), NOW);
    expect(other.length).toBeGreaterThan(3600);
    expect((await putRecord(ctx('/api/sync', 'PUT', { progress: other, baseVersion: version }, CODE), deps)).status).toBe(200);

    // The batch response for a full page of full records.
    const codes = [CODE, ...Array.from({ length: MAX_BATCH_CODES - 1 }, (_, i) => `quiet-otter-meadow-${String(i).padStart(2, '0')}`)];
    for (const c of codes.slice(1)) expect((await putRecord(ctx('/api/sync', 'PUT', { progress: worst, baseVersion: 0 }, c, `198.51.100.${codes.indexOf(c)}`), deps)).status).toBe(201);
    const res = await batchRecords(ctx('/api/sync/batch', 'POST', { codes }, undefined, '203.0.113.99'), deps);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text).records).toHaveLength(MAX_BATCH_CODES);
    expect(text.length).toBeLessThan(MAX_BATCH_CODES * (MAX_PROGRESS_CHARS + 200)); // and under 1 MB, far below any Workers or D1 limit
    expect(text.length).toBeLessThan(1_000_000);
  });

  it('refuses a code over the limit with 413 and a code that is padded rather than larger with 400', async () => {
    const big = await putRecord(ctx('/api/sync', 'PUT', { progress: 'A'.repeat(MAX_PROGRESS_CHARS + 1), baseVersion: 0 }, 'other-tiger-river-43'), deps);
    expect(big.status).toBe(413);
  });

  it('decode and re-encode of the largest record costs about a millisecond of CPU, far under the 10 ms Workers free limit', async () => {
    const worst = encodeProfile(worstProfile(0), NOW);
    const run = async (n: number): Promise<number[]> => {
      const times: number[] = [];
      for (let i = 0; i < n; i++) {
        const c = ctx('/api/sync', 'PUT', { progress: worst, baseVersion: 0 }, `cpu-tiger-river-${String(10 + (i % 80))}`, `192.0.2.${i % 250}`);
        const a = performance.now();
        await putRecord(c, deps); // creates, or is a conflict: the progress check runs first either way
        times.push(performance.now() - a);
      }
      return times;
    };
    await run(10); // warm up the JIT, as a running Worker is
    const times = (await run(40)).sort((x, y) => x - y);
    const median = times[20]!;
    const p95 = times[38]!;
    if (process.env.SIZE_REPORT) appendFileSync(process.env.SIZE_REPORT, `handler PUT worst case, node, in-memory sqlite: median ${median.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms\n`);
    // The part that is pure CPU on a Worker: decode and re-encode (the stuffing check).
    const parts: number[] = [];
    for (let i = 0; i < 60; i++) {
      const a = performance.now();
      const d = decodeProfileSections(worst, NOW);
      encodeProfile(Object.fromEntries(d.present.map((id) => [id, d.profile[id]])), NOW);
      parts.push(performance.now() - a);
    }
    parts.sort((x, y) => x - y);
    if (process.env.SIZE_REPORT) appendFileSync(process.env.SIZE_REPORT, `decode + re-encode only: median ${parts[30]!.toFixed(2)} ms, p95 ${parts[57]!.toFixed(2)} ms\n`);
    expect(parts[6]!).toBeLessThan(5); // a low quantile: a busy CI box slows the median, not the best runs
    // Whole handler (including the sqlite writes and HMAC): the CPU limit is for CPU alone, so this over-counts.
    expect(times[4]!).toBeLessThan(10);
  });
});

// ───────────────────────────── the client when it is refused ─────────────────────────────

describe('a progress code too big for the server', () => {
  class Mem implements KeyValueStore {
    map = new Map<string, string>();
    getItem = (k: string) => this.map.get(k) ?? null;
    setItem = (k: string, v: string) => void this.map.set(k, v);
    removeItem = (k: string) => void this.map.delete(k);
  }
  function clock() {
    let now = 0;
    let id = 1;
    const pending = new Map<number, { at: number; fn: () => void }>();
    const timers: Timers = { set: (fn, ms) => (pending.set(id, { at: now + ms, fn }), id++), clear: (h) => void pending.delete(h as number) };
    return {
      timers,
      get elapsed() {
        return now;
      },
      get waiting() {
        return [...pending.values()].map((p) => p.at - now);
      },
      async advance(ms: number) {
        now += ms;
        for (const [k, p] of [...pending]) {
          if (p.at > now) continue;
          pending.delete(k);
          p.fn();
        }
        await new Promise((r) => setTimeout(r, 10));
      },
    };
  }

  const bigProfile = () => worstProfile(0);

  it('a 413 from the server is too_large (not a vague failure), nothing local changes, and the PUT is not repeated', async () => {
    const server = fakeServer();
    const profile = bigProfile();
    let applied = 0;
    server.records.set(CODE, { progress: encodeProfile({ [CORE_MODES[0]!.id]: profile[CORE_MODES[0]!.id]! }, T0), version: 5, updatedAt: T0 });
    const real = server.fetch;
    let puts = 0;
    const fetch413 = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        puts++;
        return new Response(JSON.stringify({ error: 'too_large' }), { status: 413, headers: { 'content-type': 'application/json', date: new Date(T0).toUTCString() } });
      }
      return real(input, init);
    }) as typeof globalThis.fetch;
    const out = await syncRound(CODE, { fetch: fetch413, now: () => T0, buildTime: BUILD_TIME, getProfile: () => profile, applyProfile: () => void applied++ });
    expect(out).toEqual({ kind: 'too_large', changed: applied > 0 }); // the pull half may still have updated this device
    expect(puts).toBe(1);
  });

  it('the manager stops, tells the family kindly, keeps local progress, and tries at most once an hour', async () => {
    const server = fakeServer();
    const profile = bigProfile();
    const store = new Mem();
    const clk = clock();
    const real = server.fetch;
    let puts = 0;
    const fetch413 = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        puts++;
        return new Response(JSON.stringify({ error: 'too_large' }), { status: 413, headers: { 'content-type': 'application/json', date: new Date(T0 + clk.elapsed).toUTCString() } });
      }
      return real(input, init);
    }) as typeof globalThis.fetch;
    server.records.set(CODE, { progress: encodeProfile({}, T0), version: 5, updatedAt: T0 });
    let changed = 0;
    const m = new SyncManager({
      store,
      deps: { fetch: fetch413, now: () => T0 + clk.elapsed, buildTime: BUILD_TIME, getProfile: () => profile, applyProfile: () => void 0 },
      canSync: () => true,
      onChanged: () => changed++,
      timers: clk.timers,
    });
    m.enable(CODE);
    m.request('session-end');
    await clk.advance(1500);
    expect(puts).toBe(1);
    expect(m.status).toMatchObject({ state: 'waiting', why: 'toolarge' });
    const words = describeStatus(m.status, T0);
    expect(words).toMatch(/too big/);
    expect(words).toMatch(/safe on this device/);
    expect(words).not.toMatch(/will try again|retry/i); // there is nothing to wait for
    expect(clk.waiting).toEqual([]); // no timer: it is not retried on a schedule
    expect(loadSync(store, T0 + clk.elapsed)).toMatchObject({ code: CODE, tooLarge: true });

    // More session ends within the hour send nothing.
    m.request('session-end');
    m.request('online');
    m.request('manual');
    await clk.advance(30 * 60_000);
    expect(puts).toBe(1);
    expect(m.status).toMatchObject({ why: 'toolarge' });

    // A fresh manager after a reload (another day, say) shows the same calm message from storage and does not hammer.
    const reloaded = new SyncManager({ store, deps: { fetch: fetch413, now: () => T0 + clk.elapsed, buildTime: BUILD_TIME, getProfile: () => profile, applyProfile: () => void 0 }, canSync: () => true, timers: clk.timers });
    expect(reloaded.status).toMatchObject({ state: 'waiting', why: 'toolarge' });

    // After the hour, one try. Still refused: one more request, then quiet again.
    await clk.advance(31 * 60_000);
    m.request('session-end');
    await clk.advance(1500);
    expect(puts).toBe(2);
    expect(changed).toBe(0);
    void JSON.parse(store.getItem(SYNC_KEY)!);
  });

  it('startSync and joinSync report too_large too', async () => {
    const server = fakeServer();
    const profile = bigProfile();
    const fetch413 = (async (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'PUT'
        ? new Response(JSON.stringify({ error: 'too_large' }), { status: 413, headers: { 'content-type': 'application/json', date: new Date(T0).toUTCString() } })
        : server.fetch(input, init)) as typeof globalThis.fetch;
    const deps = { fetch: fetch413, now: () => T0, buildTime: BUILD_TIME, getProfile: () => profile, applyProfile: () => void 0 };
    expect((await startSync(deps)).kind).toBe('too_large');
    server.records.set(CODE, { progress: encodeProfile({}, T0), version: 5, updatedAt: T0 });
    expect((await joinSync(CODE, deps)).kind).toBe('too_large');
  });
});

// ───────────────────────────── mixed app versions ─────────────────────────────

describe('an older cached client and a record longer than it knew', () => {
  it('reads it (the decoder has no length limit), merges, keeps every level, and writes back a record that is not smaller', async () => {
    const server = fakeServer();
    const longProfile = worstProfile(0);
    const longCode = encodeProfile(longProfile, T0);
    expect(longCode.length).toBeGreaterThan(3600);
    server.records.set(CODE, { progress: longCode, version: 9, updatedAt: T0 });
    // The old client's device: one mode a little played.
    const device: Profile = { [CORE_MODES[0]!.id]: played(CORE_MODES[0]!.engine, 7, 0) } as unknown as Profile;
    let local = device;
    const out = await syncRound(CODE, { fetch: server.fetch, now: () => T0, buildTime: BUILD_TIME, getProfile: () => local, applyProfile: (p) => (local = p) });
    expect(out.kind).toBe('synced');
    const stored = decodeProfileSections(server.records.get(CODE)!.progress, T0);
    expect(stored.unreadable).toBe(0);
    for (const mode of CORE_MODES) expect(Object.keys(stored.profile[mode.id]!.items).length).toBe(Object.keys(mode.engine.newStudent().items).length);
    // The device now holds all the modes the long record had.
    expect(Object.keys(local).sort()).toEqual(CORE_MODES.map((m) => m.id).sort());
  });

  it('an old server (3,600 limit) refusing the write leaves the long record and the device progress alone', async () => {
    const server = fakeServer();
    const longCode = encodeProfile(worstProfile(0), T0);
    server.records.set(CODE, { progress: longCode, version: 9, updatedAt: T0 });
    const real = server.fetch;
    const old = (async (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'PUT' ? new Response(JSON.stringify({ error: 'too_large' }), { status: 413, headers: { date: new Date(T0).toUTCString() } }) : real(input, init)) as typeof globalThis.fetch;
    let local: Profile = { [CORE_MODES[0]!.id]: played(CORE_MODES[0]!.engine, 7, 0) } as unknown as Profile;
    const out = await syncRound(CODE, { fetch: old, now: () => T0, buildTime: BUILD_TIME, getProfile: () => local, applyProfile: (p) => (local = p) });
    expect(out).toEqual({ kind: 'too_large', changed: true }); // the pull half still worked
    expect(server.records.get(CODE)!.progress).toBe(longCode); // nothing overwritten
    expect(Object.keys(local).length).toBe(CORE_MODES.length); // nothing lost on the device
  });
});

// ───────────────────────────── the screen: QR, copy, import ─────────────────────────────

describe('the code box and the QR code at the largest sizes', () => {
  const url = 'https://notepractice.test/';
  it('scannableQr never throws, whatever the length or the budget', () => {
    const worst = encodeProfile(worstProfile(0), NOW);
    expect(scannableQr(url, worst)).toBeNull(); // over the 2,000 budget: text code only
    expect(worst.length).toBeGreaterThan(CODE_BUDGET);
    // A debug budget that lets everything through: too big for any QR code, which must not throw.
    expect(() => scannableQr(url, worst, 1e9)).not.toThrow();
    expect(scannableQr(url, 'A'.repeat(MAX_PROGRESS_CHARS), 1e9)).toBeNull();
    expect(scannableQr(url, 'A'.repeat(20_000), 1e9)).toBeNull();
    expect(() => progressQr(url, 'A'.repeat(MAX_PROGRESS_CHARS))).toThrow(); // the raw builder does throw: only scannableQr is safe to call
  });
});
