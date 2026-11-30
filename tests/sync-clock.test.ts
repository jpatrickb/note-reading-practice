import { describe, expect, it } from 'vitest';
import { type Profile, decodeProfile, decodeProfileSections, encodeProfile, mergeImport } from '../src/core/codec';
import { CORE_MODES } from '../src/core/modes';
import { BACKUP_KEY, BUILD_SLACK_MS, MAX_BUILD_AGE_MS, type SyncDeps, backupProfile, plausibleServerDate, startSync, syncRound } from '../src/core/syncClient';
import { BUILD_TIME, type FakeServer, fakeServer, storeProfile } from './syncFake';
import { DAY, HOUR, T0 } from './helpers';

// What the client does when the server's Date header can't be believed: the whole round is dropped.
// Fixtures are made by the real engine (newStudent) and the real codec.

const NAME = CORE_MODES.find((m) => m.id === 'name')!;
const LETTERS = CORE_MODES.find((m) => m.id === 'letters')!;
const CODE = 'plum-tiger-river-kite-42';
const ids = NAME.engine.set.items.map((i) => i.id);

function profileWith(silver: string[], at = T0): Profile {
  const name = NAME.engine.newStudent();
  for (const [k, id] of silver.entries()) {
    name.items[id] = { ...name.items[id]!, unlocked: true, n: 12 + k, c: 11, best: 1, last: at - HOUR - k * DAY, silverDay: 20_000 };
  }
  name.practiceDays = [20_000, 20_001];
  name.rtBaseline = 1500;
  return { name, letters: LETTERS.engine.newStudent() } as unknown as Profile;
}

interface Dev {
  profile: Profile;
  skew: number;
  applied: number;
  backups: Profile[];
  deps: SyncDeps;
}
function device(server: FakeServer, profile: Profile, skew = 0): Dev {
  const d: Dev = { profile, skew, applied: 0, backups: [], deps: undefined as unknown as SyncDeps };
  d.deps = {
    fetch: server.fetch,
    now: () => T0 + d.skew,
    buildTime: BUILD_TIME,
    getProfile: () => d.profile,
    applyProfile: (p) => {
      d.profile = p;
      d.applied++;
    },
    backup: (p) => d.backups.push(p),
  };
  return d;
}
const code = (p: Profile) => encodeProfile(p, T0);
const silver = (p: Profile) => ids.filter((id) => p.name.items[id]!.best > 0).sort();
const puts = (s: FakeServer) => s.log.filter((r) => r.method === 'PUT').length;
const httpDate = (ms: number) => new Date(ms).toUTCString();

const BAD_DATES: [string, string | null][] = [
  ['the epoch (0)', httpDate(0)],
  ['60 days before the commit date', httpDate(BUILD_TIME - 60 * DAY)],
  ['2001', httpDate(Date.UTC(2001, 8, 9))],
  ['the commit date plus 6 years', httpDate(BUILD_TIME + 6 * 365.25 * DAY)],
  ['2099', httpDate(Date.UTC(2099, 0, 1))],
  ['garbage', 'not a date'],
  ['an empty value', ''],
  ['missing', null],
];

describe('a server date that cannot be believed drops the whole round', () => {
  it.each(BAD_DATES)('%s: nothing merged, saved or sent; then good responses converge', async (_name, bad) => {
    const server = fakeServer();
    server.date = bad;
    storeProfile(server, CODE, profileWith([ids[2]!, ids[3]!]), T0);
    const d = device(server, profileWith([ids[0]!, ids[1]!]));
    const localBefore = JSON.stringify(d.profile);
    const recordBefore = JSON.stringify(server.records.get(CODE));

    expect(await syncRound(CODE, d.deps)).toEqual({ kind: 'clock' });
    expect(JSON.stringify(d.profile)).toBe(localBefore); // byte-identical
    expect(JSON.stringify(server.records.get(CODE))).toBe(recordBefore);
    expect(d.applied).toBe(0);
    expect(d.backups).toHaveLength(0);
    expect(puts(server)).toBe(0);

    // The server comes right: the next round merges and converges.
    server.date = undefined;
    expect(await syncRound(CODE, d.deps)).toEqual({ kind: 'synced', changed: true });
    expect(silver(d.profile)).toEqual([ids[0]!, ids[1]!, ids[2]!, ids[3]!].sort());
    expect(silver(decodeProfile(server.records.get(CODE)!.progress, T0))).toEqual(silver(d.profile));
  });

  it('a date that is missing from the first response only, then good responses', async () => {
    const server = fakeServer();
    server.dateQueue = [null];
    storeProfile(server, CODE, profileWith([ids[2]!]), T0);
    const d = device(server, profileWith([ids[0]!]));
    const before = JSON.stringify(d.profile);
    expect((await syncRound(CODE, d.deps)).kind).toBe('clock');
    expect(JSON.stringify(d.profile)).toBe(before);
    expect((await syncRound(CODE, d.deps)).kind).toBe('synced');
    expect(silver(d.profile)).toEqual([ids[0]!, ids[2]!].sort());
  });

  it('one wrong day-plus date followed by the true one: the second response disagrees, so the round stops', async () => {
    const server = fakeServer();
    server.dateQueue = [httpDate(T0 + DAY + HOUR)]; // first response claims +25 h; the confirmation says the truth
    storeProfile(server, CODE, profileWith([ids[2]!]), T0);
    const d = device(server, profileWith([ids[0]!]));
    const before = JSON.stringify(d.profile);
    const recordBefore = JSON.stringify(server.records.get(CODE));
    expect(await syncRound(CODE, d.deps)).toEqual({ kind: 'clock' });
    expect(server.log.map((r) => r.url)).toEqual(['/api/sync', '/api/health']);
    expect(JSON.stringify(d.profile)).toBe(before);
    expect(JSON.stringify(server.records.get(CODE))).toBe(recordBefore);
    expect((await syncRound(CODE, d.deps)).kind).toBe('synced');
    expect(silver(d.profile)).toEqual([ids[0]!, ids[2]!].sort());
  });

  it('a date within 24 h of this device’s clock is believed without a second request', async () => {
    const server = fakeServer();
    server.time = T0 + 23 * HOUR;
    storeProfile(server, CODE, profileWith([ids[2]!]), T0);
    const d = device(server, profileWith([ids[0]!]));
    expect((await syncRound(CODE, d.deps)).kind).toBe('synced');
    expect(server.log.some((r) => r.url === '/api/health')).toBe(false);
  });

  it('a date more than 24 h away needs the health response to agree within 10 minutes', async () => {
    const server = fakeServer();
    server.time = T0 + 3 * DAY;
    storeProfile(server, CODE, profileWith([ids[2]!]), T0);
    const d = device(server, profileWith([ids[0]!]));
    expect((await syncRound(CODE, d.deps)).kind).toBe('synced'); // both responses say the same: this device's clock is the odd one
    expect(server.log.filter((r) => r.url === '/api/health')).toHaveLength(1);

    for (const second of [httpDate(T0 + 3 * DAY + 11 * 60_000), httpDate(0), 'junk', null]) {
      const s2 = fakeServer();
      s2.time = T0 + 3 * DAY;
      s2.dateQueue = [httpDate(T0 + 3 * DAY), second];
      storeProfile(s2, CODE, profileWith([ids[2]!]), T0);
      const e = device(s2, profileWith([ids[0]!]));
      expect((await syncRound(CODE, e.deps)).kind, String(second)).toBe('clock');
      expect(e.applied).toBe(0);
    }
  });

  it('a confirmation that fails, is refused, or is offline stops the round', async () => {
    for (const how of ['offline', 503] as const) {
      const server = fakeServer();
      server.time = T0 + 3 * DAY;
      const real = server.fetch;
      server.fetch = (async (i: RequestInfo | URL, init?: RequestInit) => {
        if (String(i).endsWith('/api/health')) {
          if (how === 'offline') throw new TypeError('Failed to fetch');
          return new Response('{}', { status: how, headers: { date: httpDate(T0 + 3 * DAY) } });
        }
        return real(i, init);
      }) as typeof fetch;
      const d = device(server, profileWith([ids[0]!]));
      expect((await syncRound(CODE, d.deps)).kind, String(how)).toBe('clock');
      expect(puts(server)).toBe(0);
    }
  });

  it('a record newer than the server’s own date is not believed', async () => {
    const server = fakeServer();
    server.records.set(CODE, { progress: encodeProfile(profileWith([ids[2]!]), T0), version: 5, updatedAt: T0 + HOUR });
    const d = device(server, profileWith([ids[0]!]));
    expect((await syncRound(CODE, d.deps)).kind).toBe('clock');
    expect(d.applied).toBe(0);
  });

  it('sends the health check with no sync code, and a start asks for the time first', async () => {
    const server = fakeServer();
    server.date = httpDate(0);
    const d = device(server, profileWith([ids[0]!]));
    expect((await startSync(d.deps)).kind).toBe('clock');
    expect(server.records.size).toBe(0);
    expect(server.log).toHaveLength(1);
    expect(server.log[0]).toMatchObject({ url: '/api/health', code: null });
  });
});

describe('plausibleServerDate', () => {
  it('needs a date from 30 days before the commit date to 5 years after it, and not before the record it served', () => {
    expect(plausibleServerDate(BUILD_TIME, BUILD_TIME)).toBe(true);
    expect(plausibleServerDate(BUILD_TIME - BUILD_SLACK_MS, BUILD_TIME)).toBe(true); // a build from a slightly older commit
    expect(plausibleServerDate(BUILD_TIME - BUILD_SLACK_MS - 1, BUILD_TIME)).toBe(false);
    expect(plausibleServerDate(BUILD_TIME + MAX_BUILD_AGE_MS, BUILD_TIME)).toBe(true);
    expect(plausibleServerDate(BUILD_TIME + MAX_BUILD_AGE_MS + 1, BUILD_TIME)).toBe(false);
    expect(plausibleServerDate(T0, BUILD_TIME, T0 + 4 * 60_000)).toBe(true);
    expect(plausibleServerDate(T0, BUILD_TIME, T0 + 6 * 60_000)).toBe(false);
    expect(plausibleServerDate(null, BUILD_TIME)).toBe(false);
    expect(plausibleServerDate(Number.NaN, BUILD_TIME)).toBe(false);
  });
});

describe('a device clock that is corrected', () => {
  it('after a week wrong, devices keep converging, no level drops, and steady state writes nothing', async () => {
    const server = fakeServer();
    const a = device(server, profileWith([ids[0]!, ids[1]!]));
    const b = device(server, profileWith([ids[2]!, ids[3]!]));
    const s = device(server, profileWith([ids[4]!, ids[5]!], T0 + 7 * DAY), 7 * DAY);
    const all = [0, 1, 2, 3, 4, 5].map((i) => ids[i]!).sort();
    const cycle = async () => {
      for (const d of [a, s, b]) expect((await syncRound(CODE, d.deps)).kind).toBe('synced');
    };
    for (let i = 0; i < 3; i++) await cycle();
    expect(silver(s.profile)).toEqual(all);
    s.skew = 0; // the family fixes the clock
    for (let i = 0; i < 3; i++) await cycle();
    for (const d of [a, b, s]) expect(silver(d.profile)).toEqual(all);
    for (const d of [a, b, s]) for (const id of all) expect(d.profile.name.items[id]!.best).toBeGreaterThanOrEqual(1);
    const writes = puts(server);
    for (let i = 0; i < 3; i++) await cycle();
    expect(puts(server)).toBe(writes);
    // Nothing is dated in the future, by any device, now that the clock is right.
    for (const d of [a, b, s]) for (const id of ids) expect(d.profile.name.items[id]!.last).toBeLessThanOrEqual(T0 + 6 * HOUR);
  });
});

describe('manual import and the QR round trip after a synced round', () => {
  it.each([0, 7 * DAY, -7 * DAY])('on a device %i ms off, the progress code and its import match, and sync stays quiet', async (skew) => {
    const server = fakeServer();
    const other = device(server, profileWith([ids[2]!, ids[3]!]));
    const d = device(server, profileWith([ids[0]!, ids[1]!], T0 + skew), skew);
    for (const x of [other, d, other, d]) await syncRound(CODE, x.deps);
    const localNow = T0 + skew;

    // The Save screen's code (written as of this device's clock) loads back, here and on a fresh device.
    const manual = encodeProfile(d.profile, localNow);
    const loaded = decodeProfileSections(manual, localNow);
    const fresh = { name: NAME.engine.newStudent(), letters: LETTERS.engine.newStudent() } as unknown as Profile;
    const imported = mergeImport(fresh, loaded);
    expect(silver(imported)).toEqual(silver(d.profile));
    for (const id of ids) {
      expect(imported.name.items[id]!.best).toBe(d.profile.name.items[id]!.best);
      expect(imported.name.items[id]!.unlocked).toBe(d.profile.name.items[id]!.unlocked);
    }
    // Importing it onto the same device changes no level, and the next sync is a quiet pull.
    d.profile = mergeImport(d.profile, loaded);
    const writes = puts(server);
    for (const x of [d, other, d]) expect((await syncRound(CODE, x.deps)).kind).toBe('synced');
    expect(puts(server) - writes).toBeLessThanOrEqual(1);
    const settled = puts(server);
    for (const x of [d, other, d, other]) await syncRound(CODE, x.deps);
    expect(puts(server)).toBe(settled);
    expect(silver(d.profile)).toEqual([ids[0]!, ids[1]!, ids[2]!, ids[3]!].sort());
  });
});

describe('backup before a merge', () => {
  it('hands over this device’s progress just before a merge replaces it, and not when nothing changes', async () => {
    const server = fakeServer();
    storeProfile(server, CODE, profileWith([ids[2]!]), T0);
    const d = device(server, profileWith([ids[0]!]));
    const before = code(d.profile);
    await syncRound(CODE, d.deps);
    expect(d.backups).toHaveLength(1);
    expect(code(d.backups[0]!)).toBe(before);
    await syncRound(CODE, d.deps);
    expect(d.backups).toHaveLength(1);
  });

  it('keeps one rolling copy in its own key, as a progress code that decodes', () => {
    const map = new Map<string, string>();
    const store = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
    backupProfile(store, profileWith([ids[0]!]), T0);
    backupProfile(store, profileWith([ids[0]!, ids[1]!]), T0 + 5);
    expect(map.size).toBe(1);
    const saved = JSON.parse(map.get(BACKUP_KEY)!) as { at: number; progress: string };
    expect(saved.at).toBe(T0 + 5);
    expect(silver(decodeProfile(saved.progress, T0))).toEqual([ids[0]!, ids[1]!].sort());
    const full = { getItem: () => null, setItem: () => { throw new Error('quota'); }, removeItem: () => undefined };
    expect(() => backupProfile(full, profileWith([]), T0)).not.toThrow();
  });
});
