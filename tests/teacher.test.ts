// @vitest-environment jsdom
// The teacher page (#42): roster storage, "new since you last looked", summaries, the polite batch
// client (against a fake server), read-only, and HTML safety. Everything here is made up.
import { beforeEach, describe, expect, it } from 'vitest';
import { newerFormatCode } from '../src/core/codec';
import { MODES } from '../src/ui/modes';
import { MAX_BATCH_CODES, MAX_PROGRESS_CHARS, SYNC_CODE_HEADER, TIGHT_BATCH_CODES, type SyncRecord } from '../src/core/syncProtocol';
import type { KeyValueStore } from '../src/core/storage';
import { type ApiDeps, type Limits, freshLimits, loadBatch, loadLimits, lookupOne } from '../src/teacher/api';
import { itemNames, lastLabel, mergeSeen, newSince, practicedLabel, sortRows, summarize } from '../src/teacher/overview';
import { MAX_NAME_CHARS, MAX_STUDENTS, ROSTER_BACKUP_KEY, ROSTER_KEY, SEEN_KEY, TEACHER_KEYS, TEACHER_PREFIX, addStudent, cleanName, clearEverything, loadRoster, loadSeen, removeStudent, renameStudent, saveRoster } from '../src/teacher/roster';
import { type TeacherOptions, startTeacherPage } from '../src/teacher/main';
import { DAY, HOUR, T0 } from './helpers';
import { BUILD_TIME } from './syncFake';
import { classOf20, codeFor, fakeCode, makeProfile } from './teacherFixtures';
import { decodeProfile, encodeProfile } from '../src/core/codec';
import { dayIndex, daysThisWeek } from '../src/core/engine';

const memory = (): KeyValueStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
};

/** n distinct, well-formed sync codes. */
const manyCodes = (n: number): string[] => Array.from({ length: n }, (_, i) => `plum-tiger-river-${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}-${String(i % 100).padStart(2, '0')}`);

describe('roster storage', () => {
  it('round-trips names and codes', () => {
    const store = memory();
    const { students } = addStudent([], '  Ava   Lee ', fakeCode(1).toUpperCase());
    expect(students[0]!.name).toBe('Ava Lee');
    expect(saveRoster(store, students)).toBe(true);
    expect(loadRoster(store)).toMatchObject({ students: [{ name: 'Ava Lee', code: fakeCode(1) }], dropped: 0, corrupt: false });
  });

  it('starts empty with nothing saved, and when storage throws', () => {
    expect(loadRoster(memory()).students).toEqual([]);
    const broken: KeyValueStore = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
      removeItem: () => undefined,
    };
    expect(loadRoster(broken)).toEqual({ students: [], dropped: 0, corrupt: false, backup: false });
    expect(saveRoster(broken, [])).toBe(false);
  });

  it('keeps a copy of unreadable data and never wipes it', () => {
    for (const bad of ['{not json', '"hello"', '42', '{"students":"x"}']) {
      const store = memory();
      store.setItem(ROSTER_KEY, bad);
      expect(loadRoster(store)).toEqual({ students: [], dropped: 0, corrupt: true, backup: true });
      expect(store.getItem(ROSTER_BACKUP_KEY)).toBe(bad);
      expect(store.getItem(ROSTER_KEY)).toBe(bad); // loading never rewrites it
    }
  });

  it('repairs what it can and drops the rest', () => {
    const store = memory();
    const good = fakeCode(2);
    store.setItem(
      ROSTER_KEY,
      JSON.stringify({
        students: [
          { id: 'a', name: 'Ben', code: good },
          { id: 'a', name: 'Dupe id', code: fakeCode(3) },
          { name: 42, code: fakeCode(4) },
          { name: 'No code' },
          { name: 'Bad code', code: 'hello' },
          { name: 'Same code again', code: good },
          null,
          'x',
          { id: '<img src=x>', name: '<b>Eve</b>', code: fakeCode(5) },
        ],
      }),
    );
    const r = loadRoster(store);
    expect(r.students.map((s) => s.name)).toEqual(['Ben', 'Dupe id', 'Student', '<b>Eve</b>']);
    expect(r.dropped).toBe(5);
    expect(new Set(r.students.map((s) => s.id)).size).toBe(4);
    expect(r.students.every((s) => /^[A-Za-z0-9_-]+$/.test(s.id))).toBe(true);
    expect(store.getItem(ROSTER_BACKUP_KEY)).not.toBeNull();
  });

  it('accepts a bare array, and validates add, rename and remove', () => {
    const store = memory();
    store.setItem(ROSTER_KEY, JSON.stringify([{ name: 'Old', code: fakeCode(6) }]));
    expect(loadRoster(store).students).toHaveLength(1);
    expect(addStudent([], '   ', fakeCode(1)).result).toEqual({ ok: false, reason: 'name' });
    expect(addStudent([], 'A', 'nope').result).toEqual({ ok: false, reason: 'code' });
    const one = addStudent([], 'A', fakeCode(1)).students;
    expect(addStudent(one, 'B', fakeCode(1)).result).toEqual({ ok: false, reason: 'duplicate' });
    expect(renameStudent(one, one[0]!.id, ' Zed ')[0]!.name).toBe('Zed');
    expect(renameStudent(one, one[0]!.id, '  ')[0]!.name).toBe('A');
    expect(removeStudent(one, one[0]!.id)).toEqual([]);
    const full = manyCodes(MAX_STUDENTS).map((code, i) => ({ id: `i${i}`, name: 'n', code }));
    expect(addStudent(full, 'x', fakeCode(1)).result).toEqual({ ok: false, reason: 'full' });
  });

  it('cleans names: length, control characters, direction marks', () => {
    expect(cleanName('a\n\tb‮c')).toBe('a b c');
    expect(cleanName('x'.repeat(100))).toHaveLength(MAX_NAME_CHARS);
    expect(cleanName(5)).toBe('');
  });

  it('reads the seen snapshots defensively', () => {
    const store = memory();
    store.setItem(SEEN_KEY, '{"good":{"name":{"C4":2,"D4":1,"E4":7,"F4":"x"},"__proto__":{"x":1},"bad":3},"bad id!":{},"arr":[]}');
    expect(loadSeen(store)).toEqual({ good: { name: { C4: 2, D4: 1 } } });
    store.setItem(SEEN_KEY, '{oops');
    expect(loadSeen(store)).toEqual({});
  });
});

describe('summaries and "new since you last looked"', () => {
  const at = T0;
  const spec = { modes: { name: { silver: 3, gold: 2, learning: 2, faded: 1 }, letters: { silver: 1 } }, lastAgoHours: 5, daysAgo: [0, 1, 3] };

  it('counts medals per mode, days this week, last practiced and polish', () => {
    const s = summarize(codeFor(spec, at), MODES, at, at);
    if (typeof s === 'string') throw new Error(s);
    expect(s.gold).toBe(2);
    expect(s.silver).toBe(4);
    expect(s.modes.map((m) => [m.id, m.silver, m.gold])).toEqual([
      ['name', 3, 2],
      ['letters', 1, 0],
    ]);
    expect(s.last.kind).toBe('at');
    expect(s.polish).toBeGreaterThanOrEqual(1);
    // T0 is a Tuesday: practice today, yesterday and 3 days ago, so two of those are this week.
    expect(s.daysThisWeek).toBe(2);
    expect(s.goal).toBe(4);
  });

  it('shows dates as unknown, not wrong, without a believable server time', () => {
    const s = summarize(codeFor(spec, at), MODES, null, at);
    if (typeof s === 'string') throw new Error(s);
    expect(s.last).toEqual({ kind: 'unknown' });
    expect(s.daysThisWeek).toBeNull();
    expect(s.polish).toBeNull();
    expect(s.silver + s.gold).toBe(6); // medals do not depend on any date
    expect(lastLabel(s.last, at)).toBe('Unknown');
  });

  it('says "not yet" for a student who has not practiced', () => {
    const none = summarize(codeFor({ modes: {} }, at), MODES, at, at);
    if (typeof none === 'string') throw new Error(none);
    expect(lastLabel(none.last, at)).toBe('Not yet');
    expect(none.modes).toEqual([]);
  });

  it('fails closed on hostile or unreadable progress', () => {
    for (const bad of ['', 'x', '<script>alert(1)</script>', 'AAAA', 'A'.repeat(MAX_PROGRESS_CHARS + 1), null, 7, { a: 1 }]) expect(summarize(bad, MODES, at, at)).toBe('broken');
    expect(summarize(newerFormatCode(), MODES, at, at)).toBe('newer');
    const real = codeFor(spec, at);
    expect(summarize(real.slice(0, -6), MODES, at, at)).toBe('broken');
  });

  it('diffs two decoded profiles: only levels reached since the last look', () => {
    const before = summarize(codeFor({ modes: { name: { silver: 2 } } }, at), MODES, at, at);
    const after = summarize(codeFor({ modes: { name: { silver: 3, gold: 1 }, letters: { silver: 1 } } }, at), MODES, at, at);
    if (typeof before === 'string' || typeof after === 'string') throw new Error('unreadable');
    expect(newSince(undefined, after.snapshot, MODES)).toEqual([]); // no earlier look: that is the baseline
    expect(newSince(before.snapshot, before.snapshot, MODES)).toEqual([]);
    const news = newSince(before.snapshot, after.snapshot, MODES);
    expect(news.length).toBeGreaterThanOrEqual(3);
    expect(news.some((n) => n.modeId === 'letters' && n.level === 'silver')).toBe(true);
    expect(news.some((n) => n.modeId === 'name' && n.level === 'gold')).toBe(true);
    expect(news.every((n) => n.label.length > 0 && n.modeTitle.length > 0)).toBe(true);
    // Once seen, it is not new again; merging keeps the higher level, so an older copy never makes things "new" twice.
    const seenNow = mergeSeen(before.snapshot, after.snapshot);
    expect(newSince(seenNow, after.snapshot, MODES)).toEqual([]);
    expect(mergeSeen(seenNow, before.snapshot)).toEqual(seenNow);
    expect(newSince(seenNow, before.snapshot, MODES)).toEqual([]);
  });

  it('shows the same days-this-week as the kids\' home screen for the same profile, and agrees with last practiced', () => {
    for (const day of [0, 1, 2, 3, 5, 6]) {
      const when = T0 + day * DAY; // every weekday, including week boundaries
      for (const kid of classOf20()) {
        const code = codeFor(kid.spec, when);
        const home = daysThisWeek(Object.values(decodeProfile(code, when)), when); // app.ts: daysThisWeek(Object.values(profile), now)
        const s = summarize(code, MODES, when, when);
        if (typeof s === 'string') throw new Error(s);
        expect(s.daysThisWeek).toBe(home);
        // Practiced today (by the last answer) means at least one day this week.
        if (s.last.kind === 'at' && practicedLabel(s.last.at, when) === 'Today') expect(s.daysThisWeek).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('names items apart: low D and high D, and the mode first outside Name It', () => {
    const name = MODES.find((m) => m.id === 'name')!;
    const labels = itemNames(name);
    expect(labels.get('name:treble:D4')).toBe('low D (treble clef)');
    expect(labels.get('name:treble:D5')).toBe('high D (treble clef)');
    for (const m of MODES) {
      const all = [...itemNames(m).values()];
      expect(new Set(all).size, m.id).toBe(all.length); // no two items read the same
      if (m.id !== 'name') expect(all.every((l) => l.startsWith(`${m.title}: `))).toBe(true);
    }
  });

  it('labels days calmly', () => {
    expect(practicedLabel(at - HOUR, at)).toBe('Today');
    expect(practicedLabel(at - DAY, at)).toBe('Yesterday');
    expect(practicedLabel(at - 5 * DAY, at)).toBe('5 days ago');
    expect(practicedLabel(at - 30 * DAY, at)).toBe('4 weeks ago');
    expect(practicedLabel(at - 200 * DAY, at)).toBe('7 months ago');
  });

  it('sorts by name or by last practiced, never by score', () => {
    type Last = { kind: 'at'; at: number } | { kind: 'unknown' } | { kind: 'never' };
    const mk = (name: string, last?: Last) => ({ student: { id: name, name, code: '' }, last });
    const rows = [mk('zoe', { kind: 'at', at: 5 }), mk('Adam', { kind: 'at', at: 9 }), mk('bo'), mk('Cy', { kind: 'unknown' }), mk('Di', { kind: 'at', at: 1 })];
    expect(sortRows(rows, 'name').map((r) => r.student.name)).toEqual(['Adam', 'bo', 'Cy', 'Di', 'zoe']);
    expect(sortRows(rows, 'last').map((r) => r.student.name)).toEqual(['Di', 'zoe', 'Adam', 'bo', 'Cy']);
  });
});

// ───────────── the polite batch client ─────────────

interface Call {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: string | null;
}

/** A fake of POST /api/sync/batch and GET /api/sync, with a switch for the server's tight mode and a miss count. */
function fakeApi(records: Map<string, SyncRecord>, now: () => number) {
  const calls: Call[] = [];
  const state = { tight: false, limitNext: 0, retryAfter: 60, offline: false, date: null as string | null, misses: 0, dateQueue: [] as string[] };
  const api = {
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = Object.fromEntries(new Headers(init?.headers).entries());
      calls.push({ method: init?.method ?? 'GET', path: String(input), headers, body: typeof init?.body === 'string' ? init.body : null });
      if (state.offline) throw new TypeError('Failed to fetch');
      const date = state.dateQueue.shift() ?? state.date ?? new Date(now()).toUTCString();
      const json = (status: number, body: unknown, extra: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', date, ...extra } });
      if (state.limitNext > 0) {
        state.limitNext--;
        return json(429, { error: 'rate_limited' }, { 'retry-after': String(state.retryAfter) });
      }
      if (String(input).endsWith('/api/health')) return json(200, { ok: true });
      if (String(input).endsWith('/api/sync/batch')) {
        const codes = (JSON.parse(String(init?.body)) as { codes: string[] }).codes;
        // The server reserves the whole batch against the miss budget.
        if (state.tight && codes.length > TIGHT_BATCH_CODES - state.misses) return json(429, { error: 'rate_limited' }, { 'retry-after': String(state.retryAfter) });
        const recs = codes.map((c) => records.get(c) ?? null);
        state.misses += recs.filter((r) => !r).length;
        return json(200, { records: recs });
      }
      const code = headers[SYNC_CODE_HEADER.toLowerCase()];
      const rec = code ? records.get(code) : undefined;
      return rec ? json(200, rec) : json(404, { error: 'not_found' });
    }) as typeof fetch,
    calls,
    state,
  };
  return api;
}

const batchSizes = (calls: Call[]) => calls.filter((c) => c.method === 'POST').map((c) => (JSON.parse(c.body!) as { codes: string[] }).codes.length);

describe('batch client', () => {
  let clock = T0;
  const now = () => clock;
  let store: ReturnType<typeof memory>;
  let records: Map<string, SyncRecord>;
  let api: ReturnType<typeof fakeApi>;
  let limits: Limits;
  const deps = (): ApiDeps => ({ fetch: api.fetch, now, store, buildTime: BUILD_TIME });
  const rec = (n: number): SyncRecord => ({ progress: codeFor({ modes: { name: { silver: n } } }, T0), version: n, updatedAt: T0 - HOUR });

  beforeEach(() => {
    clock = T0;
    store = memory();
    records = new Map();
    api = fakeApi(records, now);
    limits = freshLimits();
  });

  it('asks for the codes in one batch and returns records by code, null for unknown', async () => {
    const cs = [fakeCode(1), fakeCode(2), fakeCode(3)];
    records.set(cs[0]!, rec(1));
    records.set(cs[2]!, rec(3));
    const r = await loadBatch(cs, deps(), limits);
    expect(api.calls).toHaveLength(1);
    expect(JSON.parse(api.calls[0]!.body!)).toEqual({ codes: cs });
    expect(r.found.get(cs[0]!)!.version).toBe(1);
    expect(r.found.get(cs[1]!)).toBeNull();
    expect(r.stopped).toBeNull();
    expect(r.pending).toEqual([]);
    expect(r.serverTime).toBe(Math.floor(T0 / 1000) * 1000);
  });

  it('splits more than 60 codes into batches of 60', async () => {
    await loadBatch(manyCodes(130), deps(), limits);
    expect(batchSizes(api.calls)).toEqual([MAX_BATCH_CODES, MAX_BATCH_CODES, 10]);
  });

  it('never writes: only GET and POST /batch, codes only in the header or body, never a URL', async () => {
    records.set(fakeCode(1), rec(1));
    await loadBatch([fakeCode(1), fakeCode(2)], deps(), limits);
    await lookupOne(fakeCode(1), deps(), limits);
    await lookupOne(fakeCode(9), deps(), limits); // unknown: validating must not create it
    expect(records.size).toBe(1);
    expect(api.calls.length).toBeGreaterThanOrEqual(3);
    for (const c of api.calls) {
      expect(['GET', 'POST']).toContain(c.method);
      expect(c.path).not.toContain(fakeCode(1));
      expect(c.path).not.toMatch(/[?#]/);
      if (c.method === 'POST') expect(c.path).toBe('/api/sync/batch');
    }
  });

  it('after a 429 stops, honors Retry-After (also after a reload), then goes tight', async () => {
    const cs = manyCodes(25);
    cs.forEach((c) => records.set(c, rec(1)));
    api.state.limitNext = 1;
    api.state.retryAfter = 90;
    const first = await loadBatch(cs, deps(), limits);
    expect(first.stopped).toEqual({ kind: 'limited', retryAt: T0 + 90_000 });
    expect(first.pending).toHaveLength(25);
    expect(api.calls).toHaveLength(1);
    clock = T0 + 30_000; // too early: nothing is sent...
    expect((await loadBatch(cs, deps(), limits)).stopped?.kind).toBe('limited');
    expect(api.calls).toHaveLength(1);
    expect((await loadBatch(cs, deps(), loadLimits(store, clock))).stopped?.kind).toBe('limited'); // ...even after a reload
    expect(api.calls).toHaveLength(1);
    clock = T0 + 91_000; // after the wait: tight chunks
    await loadBatch(cs, deps(), loadLimits(store, clock));
    expect(batchSizes(api.calls.slice(1))).toEqual([10, 10, 5]);
  });

  it('shrinks a tight chunk by the misses already seen this hour, and relaxes after the hour', async () => {
    limits.tightUntil = T0 + HOUR;
    limits.misses = [T0 - 1000, T0 - 2000, T0 - 3000];
    await loadBatch(manyCodes(12), deps(), limits);
    // 10 - 3 misses = 7 first; those 7 unknown codes add 7 misses, so the next chunk is the floor of one.
    expect(batchSizes(api.calls).slice(0, 2)).toEqual([7, 1]);
    clock = T0 + 2 * HOUR; // the misses and tight mode have aged out
    api.calls.length = 0;
    await loadBatch(manyCodes(12), deps(), loadLimits(store, clock));
    expect(batchSizes(api.calls)).toEqual([12]);
  });

  it('a 429 even in tight mode shrinks the next chunk by the misses seen', async () => {
    limits.tightUntil = T0 + HOUR;
    limits.misses = [T0 - 10, T0 - 20, T0 - 30, T0 - 40];
    api.state.limitNext = 1;
    await loadBatch([fakeCode(1)], deps(), limits);
    expect(limits.chunk).toBe(TIGHT_BATCH_CODES - 4);
    expect(limits.nextAllowedAt).toBe(T0 + 60_000);
  });

  it('keeps what it got when a later chunk is refused', async () => {
    const cs = manyCodes(70);
    cs.forEach((c, i) => records.set(c, rec(i % 5)));
    const inner = api.fetch;
    let n = 0;
    api.fetch = (async (...a: Parameters<typeof fetch>) => (++n === 2 ? new Response('{}', { status: 429, headers: { 'retry-after': '5', date: new Date(T0).toUTCString() } }) : inner(...a))) as typeof fetch;
    const r = await loadBatch(cs, deps(), limits);
    expect(r.found.size).toBe(MAX_BATCH_CODES);
    expect(r.pending).toHaveLength(10);
    expect(r.stopped).toEqual({ kind: 'limited', retryAt: T0 + 5000 });
  });

  it('reports offline, unavailable and garbage answers', async () => {
    api.state.offline = true;
    expect((await loadBatch([fakeCode(1)], deps(), limits)).stopped).toEqual({ kind: 'offline' });
    api.state.offline = false;
    api.fetch = (async () => new Response('{}', { status: 503 })) as typeof fetch;
    expect((await loadBatch([fakeCode(1)], deps(), limits)).stopped).toEqual({ kind: 'unavailable' });
    for (const body of ['{"records":[]}', '{"records":[1]}', '{"records":[{"progress":5}]}', 'not json', '{"records":"x"}']) {
      api.fetch = (async () => new Response(body, { status: 200 })) as typeof fetch;
      expect((await loadBatch([fakeCode(1)], deps(), limits)).stopped).toEqual({ kind: 'failed' });
    }
  });

  it('does not believe an implausible server date', async () => {
    records.set(fakeCode(1), rec(1));
    api.state.date = new Date(Date.UTC(2001, 0, 1)).toUTCString();
    expect((await loadBatch([fakeCode(1)], deps(), limits)).serverTime).toBeNull();
    api.state.date = new Date(Date.UTC(2090, 0, 1)).toUTCString();
    expect((await loadBatch([fakeCode(1)], deps(), limits)).serverTime).toBeNull();
    api.state.date = new Date(T0 - 3 * DAY).toUTCString(); // older than the newest record it served
    records.set(fakeCode(1), { ...rec(1), updatedAt: T0 });
    expect((await loadBatch([fakeCode(1)], deps(), limits)).serverTime).toBeNull();
  });

  it('when the server and this device disagree by over a day, a second answer must agree', async () => {
    records.set(fakeCode(1), rec(1));
    clock = T0 + 5 * DAY; // this device's clock is far off
    api.state.date = new Date(T0).toUTCString();
    expect((await loadBatch([fakeCode(1)], deps(), limits)).serverTime).toBe(Math.floor(T0 / 1000) * 1000);
    expect(api.calls.map((c) => c.path)).toEqual(['/api/sync/batch', '/api/health']);
    api.state.date = null;
    api.state.dateQueue = [new Date(T0).toUTCString(), new Date(T0 + 3 * DAY).toUTCString()]; // the second answer disagrees
    expect((await loadBatch([fakeCode(1)], deps(), limits)).serverTime).toBeNull();
    const inner = api.fetch;
    api.state.dateQueue = [];
    api.state.date = new Date(T0).toUTCString();
    api.fetch = ((i: RequestInfo | URL, init?: RequestInit) => (String(i).endsWith('health') ? Promise.resolve(new Response('{}', { status: 500 })) : inner(i, init))) as typeof fetch;
    expect((await loadBatch([fakeCode(1)], deps(), limits)).serverTime).toBeNull();
  });

  it('lookupOne maps every answer to something the page can say', async () => {
    records.set(fakeCode(1), rec(1));
    expect((await lookupOne(fakeCode(1), deps(), limits)).kind).toBe('found');
    expect(api.calls[0]!.headers[SYNC_CODE_HEADER.toLowerCase()]).toBe(fakeCode(1));
    expect((await lookupOne(fakeCode(2), deps(), limits)).kind).toBe('unknown');
    api.state.limitNext = 1;
    expect((await lookupOne(fakeCode(1), deps(), limits)).kind).toBe('limited');
    const sent = api.calls.length;
    expect((await lookupOne(fakeCode(1), deps(), limits)).kind).toBe('limited'); // waits, sends nothing
    expect(api.calls).toHaveLength(sent);
    clock += 61_000;
    api.state.offline = true;
    expect((await lookupOne(fakeCode(1), deps(), limits)).kind).toBe('offline');
    api.state.offline = false;
    api.fetch = (async () => new Response('{}', { status: 500 })) as typeof fetch;
    expect((await lookupOne(fakeCode(1), deps(), limits)).kind).toBe('unavailable');
    api.fetch = (async () => new Response('{"x":1}', { status: 200 })) as typeof fetch;
    expect((await lookupOne(fakeCode(1), deps(), limits)).kind).toBe('failed');
  });

  it('reads saved limits defensively', () => {
    store.setItem('nrp:teacher:v1:limits', JSON.stringify({ nextAllowedAt: T0 + 10 * HOUR, tightUntil: 'x', chunk: 99, misses: [T0 - 5 * HOUR, T0 - 1, 'a', T0 + HOUR] }));
    const l = loadLimits(store, T0);
    expect(l.nextAllowedAt).toBe(T0 + HOUR);
    expect(l.tightUntil).toBe(0);
    expect(l.chunk).toBe(TIGHT_BATCH_CODES);
    expect(l.misses).toEqual([T0 - 1]);
    store.setItem('nrp:teacher:v1:limits', 'garbage');
    expect(loadLimits(store, T0)).toEqual(freshLimits());
  });
});

// ───────────── the page itself: HTML safety and "not found" ─────────────

describe('the page', () => {
  it('removes everything from this device in two steps', async () => {
    const store = memory();
    saveRoster(store, [{ id: 'a', name: 'Ava', code: fakeCode(1) }]);
    store.setItem(SEEN_KEY, '{"a":{}}');
    const { host } = start(store, new Map([[fakeCode(1), { progress: codeFor({ modes: { name: { silver: 1 } } }, T0), version: 1, updatedAt: T0 }]]));
    await settle();
    expect(host.textContent).toContain('shared or borrowed computer');
    host.querySelector<HTMLButtonElement>('[data-testid="wipe"]')!.click();
    expect(store.getItem(ROSTER_KEY)).not.toBeNull(); // the first tap deletes nothing
    host.querySelector<HTMLButtonElement>('[data-testid="wipe-confirm"]')!.click();
    expect([ROSTER_KEY, SEEN_KEY, ROSTER_BACKUP_KEY].map((k) => store.getItem(k))).toEqual([null, null, null]);
    expect(host.querySelector('[data-testid="empty"]')).not.toBeNull();
    expect(host.textContent).not.toContain('Ava');
    host.remove();
    clearEverything({ getItem: () => null, setItem: () => undefined, removeItem: () => { throw new Error('blocked'); } });
  });

  const settle = () => new Promise((r) => setTimeout(r, 30));
  const start = (store: ReturnType<typeof memory>, recs: Map<string, SyncRecord>) => {
    const api = fakeApi(recs, () => T0);
    const host = document.createElement('div');
    document.body.append(host);
    startTeacherPage({ host, store: store as unknown as Storage, fetch: api.fetch, now: () => T0, buildTime: BUILD_TIME });
    return { api, host };
  };

  it('shows hostile names and progress as plain text, never as HTML', async () => {
    const store = memory();
    const evil = '<img src=x onerror=pwned=1><script>';
    saveRoster(store, [
      { id: 'a', name: evil, code: fakeCode(1) },
      { id: 'b', name: 'Bad data', code: fakeCode(2) },
    ]);
    const { host } = start(
      store,
      new Map<string, SyncRecord>([
        [fakeCode(1), { progress: codeFor({ modes: { name: { silver: 1 } } }, T0), version: 1, updatedAt: T0 }],
        [fakeCode(2), { progress: '<svg onload=alert(1)>', version: 1, updatedAt: T0 }],
      ]),
    );
    await settle();
    expect(host.querySelector('img, script, svg')).toBeNull();
    expect(host.textContent).toContain(evil);
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();
    expect(host.textContent).toContain('could not be read');
    host.remove();
  });

  it('does not ask again for a code the server did not know, until asked', async () => {
    const store = memory();
    saveRoster(store, [
      { id: 'a', name: 'Known', code: fakeCode(1) },
      { id: 'b', name: 'Typo', code: fakeCode(2) },
    ]);
    const { api, host } = start(store, new Map<string, SyncRecord>([[fakeCode(1), { progress: codeFor({ modes: { name: { silver: 1 } } }, T0), version: 1, updatedAt: T0 }]]));
    await settle();
    expect(host.querySelector('[data-state="notfound"]')).not.toBeNull();
    host.querySelector<HTMLButtonElement>('[data-testid="refresh"]')!.click();
    await settle();
    const sent = api.calls.filter((c) => c.method === 'POST').map((c) => (JSON.parse(c.body!) as { codes: string[] }).codes);
    expect(sent).toEqual([[fakeCode(1), fakeCode(2)], [fakeCode(1)]]);
    host.querySelector<HTMLButtonElement>('[data-testid="look-again"]')!.click();
    await settle();
    expect(api.calls.filter((c) => c.method === 'POST').at(-1)!.body).toBe(JSON.stringify({ codes: [fakeCode(2)] }));
    expect(api.calls.every((c) => c.method === 'GET' || c.method === 'POST')).toBe(true);
    host.remove();
  });

  it('"Got it" and only "Got it" marks new medals as seen; a refresh does not', async () => {
    const store = memory();
    saveRoster(store, [{ id: 'a', name: 'Ava', code: fakeCode(1) }]);
    const recs = new Map<string, SyncRecord>([[fakeCode(1), { progress: codeFor({ modes: { name: { silver: 2 } } }, T0), version: 1, updatedAt: T0 }]]);
    const { host } = start(store, recs);
    await settle();
    expect(host.querySelector('[data-testid="got-it"]')).toBeNull(); // the first look is the baseline
    recs.set(fakeCode(1), { progress: codeFor({ modes: { name: { silver: 4, gold: 1 } } }, T0), version: 2, updatedAt: T0 });
    host.querySelector<HTMLButtonElement>('[data-testid="refresh"]')!.click();
    await settle();
    expect(host.querySelector('[data-testid="new"]')).not.toBeNull();
    host.querySelector<HTMLButtonElement>('[data-testid="refresh"]')!.click();
    await settle();
    expect(host.querySelector('[data-testid="new"]')).not.toBeNull(); // still new after another background refresh
    host.querySelector<HTMLButtonElement>('[data-testid="got-it"]')!.click();
    expect(host.querySelector('[data-testid="new"]')).toBeNull();
    expect(Object.keys(JSON.parse(store.getItem(SEEN_KEY)!) as object)).toEqual(['a']);
    host.remove();
  });
});

// ───────────── shared computers, a kept copy of an unreadable list, two tabs, days and time zones ─────────────

describe('forgetting, recovering, and several tabs', () => {
  const settle = () => new Promise((r) => setTimeout(r, 30));
  const rec = (n = 1): SyncRecord => ({ progress: codeFor({ modes: { name: { silver: n } } }, T0), version: n, updatedAt: T0 });
  const tab = (store: Storage | ReturnType<typeof memory>, recs: Map<string, SyncRecord>, win?: TeacherOptions['win']) => {
    const api = fakeApi(recs, () => T0);
    const host = document.createElement('div');
    document.body.append(host);
    startTeacherPage({ host, store: store as Storage, fetch: api.fetch, now: () => T0, buildTime: BUILD_TIME, win });
    return { api, host };
  };
  const type = async (host: HTMLElement, name: string, code: string) => {
    (host.querySelector('[data-testid="student-name"]') as HTMLInputElement).value = name;
    (host.querySelector('[data-testid="student-code"]') as HTMLInputElement).value = code;
    host.querySelector<HTMLButtonElement>('[data-testid="add-student"]')!.click();
    await settle();
  };
  const teacherKeys = () => Object.keys(localStorage).filter((k) => k.startsWith(TEACHER_PREFIX));

  beforeEach(() => localStorage.clear());

  it('"Remove everyone and forget this device" leaves no nrp:teacher: key, and every key the page writes is in TEACHER_KEYS', async () => {
    localStorage.setItem(ROSTER_KEY, '{broken'); // makes the unreadable-list copy
    const recs = new Map([[fakeCode(1), rec()]]);
    const { host } = tab(localStorage, recs);
    await settle();
    await type(host, 'Ava', fakeCode(1));
    host.querySelector<HTMLButtonElement>('[data-testid="refresh"]')!.click();
    await settle();
    const used = teacherKeys();
    expect(used.length).toBeGreaterThanOrEqual(4); // roster, copy, seen, limits
    for (const k of used) expect(TEACHER_KEYS).toContain(k);
    localStorage.setItem(`${TEACHER_PREFIX}v9:future`, 'x'); // a key some later version adds
    host.querySelector<HTMLButtonElement>('[data-testid="wipe"]')!.click();
    expect(teacherKeys().length).toBeGreaterThan(0); // the first tap deletes nothing
    host.querySelector<HTMLButtonElement>('[data-testid="wipe-confirm"]')!.click();
    expect(teacherKeys()).toEqual([]);
    expect(host.textContent).toContain('remove the list when you are done');
    expect(host.textContent).not.toContain('Ava');
    host.remove();
  });

  it('offers to recover or delete the kept copy, and says what could not be read', async () => {
    localStorage.setItem(ROSTER_KEY, JSON.stringify({ students: [{ name: 'Ava', code: fakeCode(1) }, { name: 'No code' }, { name: 'Bad', code: 'x' }] }));
    const first = tab(localStorage, new Map([[fakeCode(1), rec()]]));
    await settle();
    expect(first.host.querySelector('[data-testid="backup"]')!.textContent).toContain('2 saved entries could not be read');
    first.host.remove();
    // A list that no longer parses: recover what looks like a code, then the copy goes.
    localStorage.clear();
    localStorage.setItem(ROSTER_KEY, `{"students":[{"name":"Ben","code":"${fakeCode(2)}"},`);
    const { host } = tab(localStorage, new Map([[fakeCode(2), rec()]]));
    await settle();
    expect(host.querySelector('[data-testid="backup"]')!.textContent).toContain('could not be read, so it started empty');
    expect(localStorage.getItem('nrp:teacher:v1:roster-unreadable')).not.toBeNull();
    host.querySelector<HTMLButtonElement>('[data-testid="recover"]')!.click();
    await settle();
    expect(host.querySelectorAll('[data-testid="student-row"]')).toHaveLength(1);
    expect(host.querySelector('[data-testid="backup-message"]')!.textContent).toContain('Recovered 1');
    expect(localStorage.getItem('nrp:teacher:v1:roster-unreadable')).toBeNull();
    host.remove();
    // Delete without recovering.
    localStorage.clear();
    localStorage.setItem(ROSTER_KEY, 'nope');
    const again = tab(localStorage, new Map());
    await settle();
    again.host.querySelector<HTMLButtonElement>('[data-testid="delete-backup"]')!.click();
    expect(localStorage.getItem('nrp:teacher:v1:roster-unreadable')).toBeNull();
    expect(again.host.querySelector('[data-testid="backup"]')!.textContent).toContain('deleted');
    again.host.remove();
  });

  it('two tabs adding students keep both (merged by code), and a storage event brings the other tab\'s in', async () => {
    const recs = new Map([[fakeCode(1), rec()], [fakeCode(2), rec()]]);
    let fire: ((ev: Event) => void) | undefined;
    const a = tab(localStorage, recs, { addEventListener: (_t: string, fn: unknown) => void (fire = fn as (ev: Event) => void) });
    const b = tab(localStorage, recs, { addEventListener: () => undefined });
    await settle();
    await type(a.host, 'Ava', fakeCode(1));
    await type(b.host, 'Ben', fakeCode(2)); // b never saw Ava
    const saved = loadRoster(localStorage);
    expect(saved.students.map((x) => x.name).sort()).toEqual(['Ava', 'Ben']);
    // Tab A hears about it.
    expect(a.host.querySelectorAll('[data-testid="student-row"]')).toHaveLength(1);
    fire!(new StorageEvent('storage', { key: ROSTER_KEY, storageArea: localStorage }));
    await settle();
    expect(a.host.querySelectorAll('[data-testid="student-row"]')).toHaveLength(2);
    // An unrelated key is ignored.
    const calls = a.api.calls.length;
    fire!(new StorageEvent('storage', { key: 'something-else', storageArea: localStorage }));
    expect(a.api.calls.length).toBe(calls);
    // Removing in one tab is not undone by the other tab's next save.
    b.host.querySelector<HTMLButtonElement>('[data-testid="edit"]')!.click();
    b.host.querySelector<HTMLButtonElement>('[data-testid="remove"]')!.click();
    b.host.querySelector<HTMLButtonElement>('[data-testid="remove-confirm"]')!.click();
    expect(loadRoster(localStorage).students).toHaveLength(1);
    a.host.remove();
    b.host.remove();
  });

  it('last practiced uses the recorded practice day, so it agrees with the days this week', () => {
    // The last answer (a timestamp) is today by this computer's clock, but the student's device recorded the
    // day before (another time zone): the label follows the recorded day, as the week count does.
    const profile = makeProfile({ modes: { name: { silver: 2 } }, lastAgoHours: 1 }, T0);
    for (const state of Object.values(profile)) state.practiceDays = [dayIndex(T0) - 1];
    const s = summarize(encodeProfile(profile, T0), MODES, T0, T0);
    if (typeof s === 'string') throw new Error(s);
    expect(lastLabel(s.last, T0)).toBe('Yesterday');
    expect(s.daysThisWeek).toBe(dayIndex(T0) - 1 >= dayIndex(T0) - ((dayIndex(T0) + 3) % 7) ? 1 : 0);
  });
});
