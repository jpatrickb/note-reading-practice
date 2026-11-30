import { describe, expect, it } from 'vitest';
import { type Profile, decodeProfileSections } from '../src/core/codec';
import type { ItemState } from '../src/core/engine';
import { CORE_MODES } from '../src/core/modes';
import { CLOCK_TOLERANCE_MS } from '../src/core/merge';
import { type SyncDeps, syncRound } from '../src/core/syncClient';
import { type FakeServer, fakeServer } from './syncFake';
import { DAY, HOUR, T0 } from './helpers';

// Three devices share one sync code. The server's clock (its Date header) is the only clock they
// share, so it alone decides what counts as "a date in the future". Each device has its own clock.

const NAME = CORE_MODES.find((m) => m.id === 'name')!;
const LETTERS = CORE_MODES.find((m) => m.id === 'letters')!;
const CODE = 'plum-tiger-river-kite-42';
const ids = NAME.engine.set.items.map((i) => i.id);

interface Dev {
  profile: Profile;
  skew: number;
  applied: number;
  deps: SyncDeps;
  mine: string[];
}

/** A device whose clock is `skew` ms off the server's, with silver on its own items, last answered `1 h + k days` ago by ITS clock. */
function device(server: FakeServer, skew: number, mine: string[]): Dev {
  const name = NAME.engine.newStudent();
  for (const [k, id] of mine.entries()) {
    name.items[id] = { ...name.items[id]!, unlocked: true, n: 12 + k, c: 11, best: 1, last: T0 + skew - HOUR - k * DAY, silverDay: 20_000 };
  }
  const d: Dev = {
    skew,
    applied: 0,
    mine,
    profile: { name, letters: LETTERS.engine.newStudent() } as unknown as Profile,
    deps: undefined as unknown as SyncDeps,
  };
  d.deps = {
    fetch: server.fetch,
    now: () => T0 + skew,
    getProfile: () => d.profile,
    applyProfile: (p) => {
      d.profile = p;
      d.applied++;
    },
  };
  return d;
}

const puts = (s: FakeServer) => s.log.filter((r) => r.method === 'PUT').length;
const silver = (p: Profile) => ids.filter((id) => p.name.items[id]!.best > 0).sort();

async function cycle(devs: Dev[]) {
  for (const d of devs) expect(['synced']).toContain((await syncRound(CODE, d.deps)).kind);
}

const SKEWS: [string, number][] = [
  ['24 h ahead', DAY],
  ['24 h behind', -DAY],
  ['7 days ahead', 7 * DAY],
  ['7 days behind', -7 * DAY],
  ['1 year ahead', 365 * DAY],
  ['1 year behind', -365 * DAY],
];

describe.each(SKEWS)('three devices, one %s', (_label, skew) => {
  const setup = () => {
    const server = fakeServer();
    server.time = T0;
    const a = device(server, 0, [ids[0]!, ids[1]!]);
    const b = device(server, 0, [ids[2]!, ids[3]!]);
    const s = device(server, skew, [ids[4]!, ids[5]!]);
    return { server, a, b, s, devs: [a, s, b] };
  };

  it('converges on the same content', async () => {
    const { a, b, s, devs } = setup();
    await cycle(devs);
    await cycle(devs);
    await cycle(devs);
    const all = [ids[0]!, ids[1]!, ids[2]!, ids[3]!, ids[4]!, ids[5]!].sort();
    for (const d of [a, b, s]) expect(silver(d.profile)).toEqual(all);
  });

  it('writes nothing in steady state (no play): no ping-pong', async () => {
    const { server, devs } = setup();
    for (let i = 0; i < 4; i++) await cycle(devs);
    const before = puts(server);
    const version = server.records.get(CODE)!.version;
    for (let i = 0; i < 5; i++) await cycle(devs);
    expect(puts(server)).toBe(before);
    expect(server.records.get(CODE)!.version).toBe(version);
  });

  it('never alters a correct device’s genuine dates, and nothing it holds is dated after the server’s time + 6 h', async () => {
    const { server, a, b, s, devs } = setup();
    const own = (d: Dev) => Object.fromEntries(d.mine.map((id) => [id, d.profile.name.items[id]!.last]));
    const [a0, b0] = [own(a), own(b)];
    for (let i = 0; i < 4; i++) await cycle(devs);
    expect(own(a)).toEqual(a0);
    expect(own(b)).toEqual(b0);
    // The stored record, read at the server's time, has nothing from the future.
    const stored = decodeProfileSections(server.records.get(CODE)!.progress, T0).profile;
    for (const id of ids) expect((stored.name.items[id] as ItemState).last).toBeLessThanOrEqual(T0 + CLOCK_TOLERANCE_MS);
    for (const d of [a, b]) for (const id of ids) expect(d.profile.name.items[id]!.last).toBeLessThanOrEqual(T0 + CLOCK_TOLERANCE_MS);
    void s;
  });

  it('a play session on the skewed device costs at most one corrective write', async () => {
    const { server, devs, s } = setup();
    for (let i = 0; i < 4; i++) await cycle(devs);
    // The kid plays on the skewed device: new answers, dated by its clock.
    const id = ids[4]!;
    s.profile = { ...s.profile, name: { ...s.profile.name, items: { ...s.profile.name.items, [id]: { ...s.profile.name.items[id]!, n: 40, c: 38, last: T0 + skew } } } } as Profile;
    const before = puts(server);
    await syncRound(CODE, s.deps);
    expect(puts(server) - before).toBeLessThanOrEqual(1);
    const mid = puts(server);
    for (let i = 0; i < 3; i++) await cycle(devs);
    expect(puts(server) - mid).toBeLessThanOrEqual(1); // the other devices may take it in, but nothing bounces
    const settled = puts(server);
    for (let i = 0; i < 3; i++) await cycle(devs);
    expect(puts(server)).toBe(settled);
  });
});

describe('server time', () => {
  it('a fast-clock device’s future dates are pulled back to the server’s time', async () => {
    const server = fakeServer();
    server.time = T0;
    const s = device(server, 365 * DAY, [ids[0]!, ids[1]!]);
    expect(s.profile.name.items[ids[0]!]!.last).toBeGreaterThan(T0 + CLOCK_TOLERANCE_MS);
    await syncRound(CODE, s.deps);
    await syncRound(CODE, s.deps);
    // Created record, then a pull: its own dates are clamped locally once it has merged with the server's copy.
    const other = device(server, 0, [ids[2]!]);
    await syncRound(CODE, other.deps);
    await syncRound(CODE, s.deps);
    for (const id of [ids[0]!, ids[1]!]) expect(s.profile.name.items[id]!.last).toBeLessThanOrEqual(T0 + CLOCK_TOLERANCE_MS);
  });

  it('without a usable server time nothing is clamped (and the local clock is never used)', async () => {
    for (const time of [null, Number.NaN]) {
      const server = fakeServer();
      server.time = null;
      const far = device(server, 365 * DAY, [ids[0]!]);
      const other = device(server, 0, [ids[2]!]);
      await syncRound(CODE, far.deps);
      const before = far.profile.name.items[ids[0]!]!.last;
      await syncRound(CODE, other.deps);
      await syncRound(CODE, far.deps);
      expect(far.profile.name.items[ids[0]!]!.last).toBe(before);
      void time;
    }
  });

  it('an unparsable Date header counts as unknown', async () => {
    const server = fakeServer();
    const real = server.fetch;
    server.fetch = (async (i: RequestInfo | URL, init?: RequestInit) => {
      const res = await real(i, init);
      const headers = new Headers(res.headers);
      headers.set('date', 'not a date');
      return new Response(await res.text(), { status: res.status, headers });
    }) as typeof fetch;
    const far = device(server, 365 * DAY, [ids[0]!]);
    const other = device(server, 0, [ids[2]!]);
    far.deps.fetch = server.fetch;
    other.deps.fetch = server.fetch;
    await syncRound(CODE, far.deps);
    const before = far.profile.name.items[ids[0]!]!.last;
    await syncRound(CODE, other.deps);
    await syncRound(CODE, far.deps);
    expect(far.profile.name.items[ids[0]!]!.last).toBe(before);
  });
});
