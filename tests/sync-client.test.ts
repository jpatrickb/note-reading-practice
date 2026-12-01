import { describe, expect, it } from 'vitest';
import { type Profile, decodeProfileSections, encodeProfile } from '../src/core/codec';
import { type StudentState, level } from '../src/core/engine';
import { CORE_MODES } from '../src/core/modes';
import { MAX_FAILURES, MAX_STORED_WAIT_MS, SYNC_KEY, type SyncDeps, joinSync, loadSync, parseRetryAfter, retryDelayMs, startSync, syncRound } from '../src/core/syncClient';
import { generateSyncCode } from '../src/core/syncCode';
import { SYNC_CODE_HEADER } from '../src/core/syncProtocol';
import { BUILD_TIME, type FakeServer, fakeServer, storeProfile } from './syncFake';
import { DAY, T0, seededRng } from './helpers';

const NAME = CORE_MODES.find((m) => m.id === 'name')!;
const CODE = 'plum-tiger-river-kite-42';
const ids = NAME.engine.set.items.map((i) => i.id);

/** A profile where the given Name It items are silver (the rest fresh). */
function profileWith(silver: string[], extra: Partial<StudentState> = {}): Profile {
  const name = NAME.engine.newStudent();
  for (const [k, id] of silver.entries()) {
    name.items[id] = { ...name.items[id]!, unlocked: true, n: 12 + k, c: 11, best: 1, last: T0 - k * DAY, silverDay: 3 + k };
  }
  name.practiceDays = [1, 2];
  Object.assign(name, extra);
  return { name, letters: CORE_MODES.find((m) => m.id === 'letters')!.engine.newStudent() } as unknown as Profile;
}

const silverIds = (p: Profile) => ids.filter((id) => level(p.name.items[id]!) === 'silver' || level(p.name.items[id]!) === 'gold');

/** One device: its own profile, talking to a (shared) server. */
function device(server: FakeServer, profile: Profile, over: Partial<SyncDeps> = {}) {
  const d: { profile: Profile; applied: number; deps: SyncDeps } = {
    profile,
    applied: 0,
    deps: {
      fetch: server.fetch,
      now: () => T0,
      buildTime: BUILD_TIME,
      getProfile: () => d.profile,
      applyProfile: (p: Profile) => {
        d.profile = p;
        d.applied++;
      },
      ...over,
    } as SyncDeps,
  };
  return d;
}

describe('startSync', () => {
  it('stores this device’s progress under a new code, sent in the header and nowhere else', async () => {
    const server = fakeServer();
    const d = device(server, profileWith([ids[0]!, ids[1]!]));
    const out = await startSync(d.deps);
    expect(out.kind).toBe('started');
    const code = (out as { code: string }).code;
    expect(server.records.get(code)?.progress).toBe(encodeProfile(d.profile, T0));
    expect(server.log.map((r) => `${r.method} ${r.url}`)).toEqual(['GET /api/health', 'PUT /api/sync']); // the first asks for the server's time
    expect(server.log[0]!.code).toBeNull(); // the health check carries no sync code
    const req = server.log[1]!;
    expect(req).toMatchObject({ method: 'PUT', url: '/api/sync', code });
    expect(Object.keys(JSON.parse(req.body!)).sort()).toEqual(['baseVersion', 'progress']);
    expect(JSON.parse(req.body!).baseVersion).toBe(0);
    expect(req.body).not.toContain(code);
    expect(req.url).not.toContain(code);
  });

  it('tries another code when one is taken, a few times at most', async () => {
    const server = fakeServer();
    const taken = generateSyncCode(seededRngBytes(5));
    storeProfile(server, taken, profileWith([]), T0);
    const d = device(server, profileWith([ids[0]!]));
    const out = await startSync(d.deps, seededRngBytes(5));
    expect(out.kind).toBe('started');
    expect((out as { code: string }).code).not.toBe(taken);
    expect(server.log.map((r) => r.method)).toEqual(['GET', 'PUT', 'PUT']);

    const full = fakeServer();
    const alwaysTaken = fakeServer();
    alwaysTaken.fetch = (async () => new Response(JSON.stringify({ error: 'conflict' }), { status: 409 })) as typeof fetch;
    expect((await startSync(device(alwaysTaken, profileWith([])).deps)).kind).toBe('failed');
    expect(full.log).toHaveLength(0);
  });

  it('needs the network: offline, nothing starts', async () => {
    const server = fakeServer();
    server.failWith('offline');
    expect((await startSync(device(server, profileWith([])).deps)).kind).toBe('offline');
  });

  it('reports 429 with its wait, and a service that is down', async () => {
    const server = fakeServer();
    server.failWith(429, 1, { 'retry-after': '90' });
    expect(await startSync(device(server, profileWith([])).deps)).toEqual({ kind: 'limited', retryAfterMs: 90_000 });
    server.failWith(503);
    expect((await startSync(device(server, profileWith([])).deps)).kind).toBe('unavailable');
  });
});

function seededRngBytes(seed: number) {
  const rng = seededRng(seed);
  return (n: number) => Uint8Array.from({ length: n }, () => Math.floor(rng() * 256));
}

describe('syncRound', () => {
  it('creates the record when there is none (it expired, or was never stored)', async () => {
    const server = fakeServer();
    const d = device(server, profileWith([ids[0]!]));
    expect(await syncRound(CODE, d.deps)).toEqual({ kind: 'synced', changed: false });
    expect(server.log.map((r) => r.method)).toEqual(['GET', 'PUT']);
    expect(decodeProfileSections(server.records.get(CODE)!.progress, T0).profile.name.items[ids[0]!]!.best).toBe(1);
  });

  it('pulls what another device saved, merges it in, and pushes the union', async () => {
    const server = fakeServer();
    storeProfile(server, CODE, profileWith([ids[2]!, ids[3]!]), T0);
    const d = device(server, profileWith([ids[0]!, ids[1]!]));
    expect(await syncRound(CODE, d.deps)).toEqual({ kind: 'synced', changed: true });
    expect(d.applied).toBe(1);
    expect(silverIds(d.profile).sort()).toEqual([ids[0]!, ids[1]!, ids[2]!, ids[3]!].sort());
    const stored = decodeProfileSections(server.records.get(CODE)!.progress, T0).profile;
    expect(silverIds(stored).sort()).toEqual(silverIds(d.profile).sort());
    expect(server.log.map((r) => r.method)).toEqual(['GET', 'PUT']);
    expect(JSON.parse(server.log[1]!.body!).baseVersion).toBe(500);
  });

  it('writes nothing when both sides already agree, and applies nothing', async () => {
    const server = fakeServer();
    const d = device(server, profileWith([ids[0]!]));
    await syncRound(CODE, d.deps);
    const before = server.records.get(CODE)!.version;
    server.log.length = 0;
    expect(await syncRound(CODE, d.deps)).toEqual({ kind: 'synced', changed: false });
    expect(server.log.map((r) => r.method)).toEqual(['GET']);
    expect(server.records.get(CODE)!.version).toBe(before);
    expect(d.applied).toBe(0);
  });

  it('a device with nothing new only pulls (no write)', async () => {
    const server = fakeServer();
    storeProfile(server, CODE, profileWith([ids[0]!, ids[1]!]), T0);
    const d = device(server, profileWith([]));
    await syncRound(CODE, d.deps);
    expect(silverIds(d.profile)).toEqual([ids[0]!, ids[1]!]);
    server.log.length = 0;
    await syncRound(CODE, d.deps);
    expect(server.log.map((r) => r.method)).toEqual(['GET']);
  });

  it('two devices converge on the same progress and never lower a level', async () => {
    const server = fakeServer();
    const a = device(server, profileWith([ids[0]!, ids[1]!]));
    const b = device(server, profileWith([ids[1]!, ids[2]!]));
    await syncRound(CODE, a.deps);
    await syncRound(CODE, b.deps);
    await syncRound(CODE, a.deps);
    expect(silverIds(a.profile).sort()).toEqual([ids[0]!, ids[1]!, ids[2]!].sort());
    expect(silverIds(b.profile).sort()).toEqual(silverIds(a.profile).sort());
    expect(encodeProfile(a.profile, T0)).toBe(encodeProfile(b.profile, T0));
    expect(server.records.get(CODE)!.progress).toBe(encodeProfile(a.profile, T0));
  });

  describe('409: another device wrote in between', () => {
    it('pulls the current record from the 409, merges, and tries again', async () => {
      const server = fakeServer();
      storeProfile(server, CODE, profileWith([ids[0]!]), T0);
      let rival = 0;
      server.beforePut = (code) => {
        if (rival++ < 2) {
          // A second device saves a new silver, twice, between our pull and our push.
          const cur = server.records.get(code)!;
          const next = decodeProfileSections(cur.progress, T0).profile;
          const id = ids[3 + rival]!;
          next.name.items[id] = { ...next.name.items[id]!, unlocked: true, n: 20, c: 19, best: 1, last: T0, silverDay: 9 };
          server.records.set(code, { ...cur, progress: encodeProfile(next, T0), version: cur.version + 1 });
        }
      };
      const d = device(server, profileWith([ids[1]!]));
      expect(await syncRound(CODE, d.deps)).toEqual({ kind: 'synced', changed: true });
      const puts = server.log.filter((r) => r.method === 'PUT');
      expect(puts).toHaveLength(3); // two conflicts, then it fits
      expect(silverIds(d.profile).sort()).toEqual([ids[0]!, ids[1]!, ids[4]!, ids[5]!].sort());
      expect(decodeProfileSections(server.records.get(CODE)!.progress, T0).profile.name.items[ids[5]!]!.best).toBe(1);
      expect(server.log.filter((r) => r.method === 'GET')).toHaveLength(1); // the 409 carried the record
    });

    it('stops after the bound when it never fits, and says so (nothing hammers the server)', async () => {
      const server = fakeServer();
      storeProfile(server, CODE, profileWith([ids[0]!]), T0);
      let n = 0;
      server.beforePut = (code) => {
        const cur = server.records.get(code)!;
        const next = decodeProfileSections(cur.progress, T0).profile;
        const id = ids[2 + (n++ % 8)]!;
        next.name.items[id] = { ...next.name.items[id]!, unlocked: true, n: 20 + n, c: 19, best: 1, last: T0, silverDay: 9 };
        server.records.set(code, { ...cur, progress: encodeProfile(next, T0), version: cur.version + 1 });
      };
      const d = device(server, profileWith([ids[1]!]), { maxRounds: 4 });
      expect(await syncRound(CODE, d.deps)).toEqual({ kind: 'busy' });
      expect(server.log.filter((r) => r.method === 'PUT')).toHaveLength(4);
      expect(server.log.length).toBeLessThanOrEqual(5);
      // Whatever was merged stays: levels never went down.
      expect(silverIds(d.profile)).toContain(ids[1]!);
    });

    it('a create that finds the code taken pulls it and merges (two devices turning it on at once)', async () => {
      const server = fakeServer();
      const d = device(server, profileWith([ids[0]!]));
      let first = true;
      const real = server.fetch;
      d.deps.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        // The GET says 404, then somebody else creates the record before our PUT lands.
        const res = await real(input, init);
        if (first && init?.method === 'GET') {
          first = false;
          storeProfile(server, CODE, profileWith([ids[4]!]), T0);
        }
        return res;
      }) as typeof fetch;
      expect(await syncRound(CODE, d.deps)).toEqual({ kind: 'synced', changed: true });
      expect(silverIds(d.profile).sort()).toEqual([ids[0]!, ids[4]!].sort());
    });
  });

  describe('429 and other trouble', () => {
    it('reports Retry-After and stops: one request, no immediate retry', async () => {
      const server = fakeServer();
      server.failWith(429, 5, { 'retry-after': '120' });
      const d = device(server, profileWith([ids[0]!]));
      expect(await syncRound(CODE, d.deps)).toEqual({ kind: 'limited', retryAfterMs: 120_000 });
      expect(server.log).toHaveLength(1);
    });

    it('treats a 429 on the push the same way, keeping what was merged', async () => {
      const server = fakeServer();
      storeProfile(server, CODE, profileWith([ids[2]!]), T0);
      const d = device(server, profileWith([ids[0]!]));
      const real = server.fetch;
      d.deps.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
        init?.method === 'PUT' ? new Response('{"error":"rate_limited"}', { status: 429, headers: { 'retry-after': '30' } }) : real(input, init)) as typeof fetch;
      expect(await syncRound(CODE, d.deps)).toEqual({ kind: 'limited', retryAfterMs: 30_000 });
      expect(silverIds(d.profile).sort()).toEqual([ids[0]!, ids[2]!].sort()); // merged locally; the push waits
    });

    it('offline: no change anywhere', async () => {
      const server = fakeServer();
      server.failWith('offline');
      const d = device(server, profileWith([ids[0]!]));
      const before = encodeProfile(d.profile, T0);
      expect(await syncRound(CODE, d.deps)).toEqual({ kind: 'offline' });
      expect(d.applied).toBe(0);
      expect(encodeProfile(d.profile, T0)).toBe(before);
      expect(server.records.size).toBe(0);
    });

    it('a request that never answers times out as offline', async () => {
      const d = device(fakeServer(), profileWith([]), {
        timeoutMs: 20,
        fetch: ((_: RequestInfo | URL, init?: RequestInit) =>
          new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))) as typeof fetch,
      });
      expect(await syncRound(CODE, d.deps)).toEqual({ kind: 'offline' });
    });

    it.each([
      [500, 'unavailable'],
      [503, 'unavailable'],
      [400, 'failed'],
      [403, 'failed'],
      [413, 'too_large'],
    ])('a %i is %s', async (status, kind) => {
      const server = fakeServer();
      server.failWith(status);
      expect((await syncRound(CODE, device(server, profileWith([])).deps)).kind).toBe(kind);
    });

    it('a record this game cannot read is left alone', async () => {
      const server = fakeServer();
      server.records.set(CODE, { progress: 'AAAAAAAAAAAAAAAA', version: 7, updatedAt: T0 });
      const d = device(server, profileWith([ids[0]!]));
      expect((await syncRound(CODE, d.deps)).kind).toBe('failed');
      expect(server.log.every((r) => r.method === 'GET')).toBe(true);
    });

    it('an answer that is not JSON is a failure, not a crash', async () => {
      const d = device(fakeServer(), profileWith([]), { fetch: (async () => new Response('<html>', { status: 200 })) as typeof fetch });
      expect((await syncRound(CODE, d.deps)).kind).toBe('failed');
    });
  });

  describe('never swaps progress under a game', () => {
    it('defers when canApply says a game is on, writes nothing, applies nothing', async () => {
      const server = fakeServer();
      storeProfile(server, CODE, profileWith([ids[2]!]), T0);
      const d = device(server, profileWith([ids[0]!]), { canApply: () => false });
      expect(await syncRound(CODE, d.deps)).toEqual({ kind: 'deferred' });
      expect(d.applied).toBe(0);
      expect(server.log.map((r) => r.method)).toEqual(['GET']);
    });

    it('defers when progress changed while the round was talking to the server', async () => {
      const server = fakeServer();
      storeProfile(server, CODE, profileWith([ids[2]!]), T0);
      const d = device(server, profileWith([ids[0]!]));
      const real = server.fetch;
      d.deps.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const res = await real(input, init);
        d.profile = profileWith([ids[0]!, ids[6]!]); // a game was played meanwhile
        return res;
      }) as typeof fetch;
      expect(await syncRound(CODE, d.deps)).toEqual({ kind: 'deferred' });
      expect(d.applied).toBe(0);
      expect(silverIds(d.profile)).toEqual([ids[0]!, ids[6]!]);
    });

    it('the next round then merges everything', async () => {
      const server = fakeServer();
      storeProfile(server, CODE, profileWith([ids[2]!]), T0);
      const d = device(server, profileWith([ids[0]!]), { canApply: () => false });
      await syncRound(CODE, d.deps);
      d.deps.canApply = () => true;
      expect(await syncRound(CODE, d.deps)).toEqual({ kind: 'synced', changed: true });
      expect(silverIds(d.profile).sort()).toEqual([ids[0]!, ids[2]!].sort());
    });
  });

  describe('progress replaced in another tab (#154)', () => {
    it('a round that finds this tab\u2019s progress is old neither applies nor sends it', async () => {
      const server = fakeServer();
      storeProfile(server, CODE, profileWith([ids[2]!]), T0);
      const d = device(server, profileWith([ids[0]!]), { isCurrent: () => false });
      expect(await syncRound(CODE, d.deps)).toEqual({ kind: 'deferred' });
      expect(d.applied).toBe(0);
      expect(server.log.map((r) => r.method)).toEqual(['GET']);
      expect(silverIds(d.profile)).toEqual([ids[0]!]);
    });

    it('a replacement that lands while the round is on the wire stops the write', async () => {
      const server = fakeServer();
      storeProfile(server, CODE, profileWith([ids[0]!]), T0);
      let current = true;
      const d = device(server, profileWith([ids[0]!, ids[1]!]), { isCurrent: () => current });
      const real = server.fetch;
      d.deps.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const res = await real(input, init);
        current = false;
        return res;
      }) as typeof fetch;
      expect(await syncRound(CODE, d.deps)).toEqual({ kind: 'deferred' });
      expect(server.log.map((r) => r.method)).not.toContain('PUT');
    });

    it('no record yet: a stale tab does not create one with the replaced progress', async () => {
      const server = fakeServer();
      const d = device(server, profileWith([ids[0]!]), { isCurrent: () => false });
      expect(await syncRound(CODE, d.deps)).toEqual({ kind: 'deferred' });
      expect(server.log.map((r) => r.method)).not.toContain('PUT');
    });

    it('turning sync on from a stale tab sends nothing and makes no code', async () => {
      const server = fakeServer();
      const d = device(server, profileWith([ids[0]!]), { isCurrent: () => false });
      expect(await startSync(d.deps)).toEqual({ kind: 'deferred' });
      expect(server.log.map((r) => r.method)).not.toContain('PUT');
      expect(server.records.size).toBe(0);
    });

    it('current progress syncs as before', async () => {
      const server = fakeServer();
      storeProfile(server, CODE, profileWith([ids[2]!]), T0);
      const d = device(server, profileWith([ids[0]!]), { isCurrent: () => true });
      expect(await syncRound(CODE, d.deps)).toEqual({ kind: 'synced', changed: true });
    });
  });

  it('sends only the sync code (header) and the progress code (body); no cookies, referrer or other identifiers', async () => {
    const server = fakeServer();
    storeProfile(server, CODE, profileWith([ids[2]!]), T0);
    const inits: RequestInit[] = [];
    const d = device(server, profileWith([ids[0]!]));
    d.deps.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      inits.push(init!);
      return server.fetch(input, init);
    }) as typeof fetch;
    await syncRound(CODE, d.deps);
    expect(inits.length).toBeGreaterThan(1);
    for (const init of inits) {
      expect(init.credentials).toBe('omit');
      expect(init.referrerPolicy).toBe('no-referrer');
      expect(init.cache).toBe('no-store');
      const names = Object.keys(init.headers as Record<string, string>).map((k) => k.toLowerCase());
      expect(names.every((n) => ['x-sync-code', 'accept', 'content-type'].includes(n))).toBe(true);
      expect((init.headers as Record<string, string>)[SYNC_CODE_HEADER]).toBe(CODE);
    }
    for (const r of server.log) {
      expect(r.url).toBe('/api/sync');
      if (r.body) expect(Object.keys(JSON.parse(r.body)).sort()).toEqual(['baseVersion', 'progress']);
    }
  });
});

describe('joinSync (a code someone typed)', () => {
  it('does not create a record for a code that does not exist (a typo must not store anything)', async () => {
    const server = fakeServer();
    const d = device(server, profileWith([ids[0]!]));
    expect(await joinSync(CODE, d.deps)).toEqual({ kind: 'not_found' });
    expect(server.log.map((r) => r.method)).toEqual(['GET']);
    expect(server.records.size).toBe(0);
  });

  it('pulls, merges both ways and pushes, so both devices end with everything', async () => {
    const server = fakeServer();
    storeProfile(server, CODE, profileWith([ids[2]!, ids[3]!]), T0);
    const d = device(server, profileWith([ids[0]!]));
    expect(await joinSync(CODE, d.deps)).toEqual({ kind: 'synced', changed: true });
    expect(silverIds(d.profile).sort()).toEqual([ids[0]!, ids[2]!, ids[3]!].sort());
    expect(silverIds(decodeProfileSections(server.records.get(CODE)!.progress, T0).profile).sort()).toEqual([ids[0]!, ids[2]!, ids[3]!].sort());
  });

  it('offline: does not join', async () => {
    const server = fakeServer();
    server.failWith('offline');
    expect((await joinSync(CODE, device(server, profileWith([])).deps)).kind).toBe('offline');
  });
});

describe('waits', () => {
  it('reads Retry-After as seconds or a date, capped at an hour, with a minute for anything odd', () => {
    expect(parseRetryAfter('120', T0)).toBe(120_000);
    expect(parseRetryAfter('0', T0)).toBe(1000);
    expect(parseRetryAfter('999999', T0)).toBe(3_600_000);
    expect(parseRetryAfter(new Date(T0 + 45_000).toUTCString(), T0)).toBe(45_000);
    expect(parseRetryAfter(null, T0)).toBe(60_000);
    expect(parseRetryAfter('soon', T0)).toBe(60_000);
    expect(parseRetryAfter('', T0)).toBe(60_000);
  });

  it('backs off 30 s, 1 min, 2 min ... up to 15 min', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 20].map(retryDelayMs)).toEqual([30_000, 60_000, 120_000, 240_000, 480_000, 900_000, 900_000, 900_000]);
    expect(retryDelayMs(0)).toBe(30_000);
  });
});

describe('the stored backoff is capped when it is loaded', () => {
  const store = (raw: string) => ({ getItem: () => raw, setItem: () => undefined, removeItem: () => undefined });
  const saved = (extra: object) => JSON.stringify({ code: CODE, ...extra });

  it('ignores values that are not finite, not numbers or negative', () => {
    for (const bad of ['null', '"soon"', '-5', '-1e300', '[1]', '{}', 'true']) {
      const got = loadSync(store(`{"code":"${CODE}","nextAllowedAt":${bad},"failures":${bad}}`), T0);
      expect(got, bad).toEqual({ code: CODE });
    }
    expect(loadSync(store(`{"code":"${CODE}","nextAllowedAt":1e999,"failures":1e999}`), T0)).toEqual({ code: CODE });
  });

  it('clamps a huge wait to one hour from now, and failures to a sane maximum', () => {
    const got = loadSync(store(saved({ nextAllowedAt: 9e15, failures: 9e15 })), T0)!;
    expect(got.nextAllowedAt).toBe(T0 + MAX_STORED_WAIT_MS);
    expect(got.failures).toBe(MAX_FAILURES);
  });

  it('a clock that jumped back cannot block sync for more than an hour', () => {
    const got = loadSync(store(saved({ nextAllowedAt: T0 + 400 * DAY })), T0 - 365 * DAY)!;
    expect(got.nextAllowedAt! - (T0 - 365 * DAY)).toBeLessThanOrEqual(3_600_000);
  });

  it('keeps ordinary values and survives garbage JSON', () => {
    expect(loadSync(store(saved({ nextAllowedAt: T0 + 1000, failures: 3 })), T0)).toEqual({ code: CODE, nextAllowedAt: T0 + 1000, failures: 3 });
    for (const raw of ['{', '{"code":"x","nextAllowedAt":NaN}', 'garbage', '[]', 'null', '{"code":""}', '{"code":5}', '']) expect(loadSync(store(raw), T0)).toBeNull();
    void SYNC_KEY;
  });
});
