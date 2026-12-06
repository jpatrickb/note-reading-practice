import { describe, expect, it } from 'vitest';
import type { Profile } from '../src/core/codec';
import { CORE_MODES } from '../src/core/modes';
import { SYNC_KEY, loadSync } from '../src/core/syncClient';
import { type SyncReason, SyncManager, type Timers, ago, describeStatus } from '../src/core/syncManager';
import { BUILD_TIME, type FakeServer, fakeServer, storeProfile } from './syncFake';
import { T0 } from './helpers';
import type { KeyValueStore } from '../src/core/storage';

const CODE = 'plum-tiger-river-kite-42';

class Mem implements KeyValueStore {
  map = new Map<string, string>();
  getItem = (k: string) => this.map.get(k) ?? null;
  setItem = (k: string, v: string) => void this.map.set(k, v);
  removeItem = (k: string) => void this.map.delete(k);
}

/** Timers that only move when the test says so. */
function fakeTimers() {
  let now = 0;
  let nextId = 1;
  const pending = new Map<number, { at: number; fn: () => void }>();
  const timers: Timers = {
    set: (fn, ms) => {
      const id = nextId++;
      pending.set(id, { at: now + ms, fn });
      return id;
    },
    clear: (h) => void pending.delete(h as number),
  };
  return {
    timers,
    get elapsed() {
      return now;
    },
    get waiting() {
      return [...pending.values()].map((p) => p.at - now).sort((a, b) => a - b);
    },
    /** Move time forward, firing what is due, and let the async round finish. */
    async advance(ms: number) {
      now += ms;
      for (const [id, p] of [...pending]) {
        if (p.at <= now) {
          pending.delete(id);
          p.fn();
        }
      }
      await settle();
    },
  };
}
const settle = () => new Promise((r) => setTimeout(r, 10));

function setup(over: { canSync?: () => boolean; server?: FakeServer } = {}) {
  const server = over.server ?? fakeServer();
  const store = new Mem();
  const clock = fakeTimers();
  const profile = { name: CORE_MODES[0]!.engine.newStudent(), letters: CORE_MODES[1]!.engine.newStudent() } as unknown as Profile;
  let playing = false;
  let changed = 0;
  const m = new SyncManager({
    store,
    deps: { fetch: server.fetch, now: () => T0 + clock.elapsed, buildTime: BUILD_TIME, getProfile: () => profile, applyProfile: () => void 0 },
    canSync: over.canSync ?? (() => !playing),
    onChanged: () => changed++,
    timers: clock.timers,
  });
  return {
    m,
    server,
    store,
    clock,
    profile,
    setPlaying: (v: boolean) => (playing = v),
    changed: () => changed,
    request: (r: SyncReason) => m.request(r),
  };
}

describe('SyncManager', () => {
  it('is off by default and ignores requests', async () => {
    const t = setup();
    expect(t.m.status).toEqual({ state: 'off' });
    expect(t.m.code).toBeNull();
    t.request('session-end');
    t.request('manual');
    await t.clock.advance(60_000);
    expect(t.server.log).toHaveLength(0);
  });

  it('remembers the code (only the code) and starts synced', () => {
    const t = setup();
    t.m.enable(CODE);
    expect(t.m.code).toBe(CODE);
    expect(t.m.status).toEqual({ state: 'synced', at: T0 });
    expect(Object.keys(JSON.parse(t.store.getItem(SYNC_KEY)!)).sort()).toEqual(['code', 'lastSyncedAt']);
  });

  it('a new manager picks the code up from storage (the next launch)', () => {
    const t = setup();
    t.m.enable(CODE);
    const again = new SyncManager({ store: t.store, deps: { now: () => T0 } as never, canSync: () => true, timers: t.clock.timers });
    expect(again.code).toBe(CODE);
    expect(again.status.state).toBe('synced');
  });

  it('a plain reload does not pull again right after a good round, but does after five minutes', async () => {
    const t = setup();
    t.m.enable(CODE);
    t.request('start');
    await t.clock.advance(5000);
    expect(t.server.log).toHaveLength(0);
    await t.clock.advance(5 * 60_000);
    t.request('start');
    await t.clock.advance(2000);
    expect(t.server.log.filter((r) => r.method === 'GET')).toHaveLength(1);
  });

  it('every trigger checks the shared backoff, read fresh from storage (tabs share it)', async () => {
    const t = setup();
    t.m.enable(CODE);
    // Another tab was told to wait 30 minutes.
    const saved = JSON.parse(t.store.getItem(SYNC_KEY)!);
    t.store.setItem(SYNC_KEY, JSON.stringify({ ...saved, nextAllowedAt: T0 + 30 * 60_000, lastSyncedAt: T0 - 3_600_000 }));
    for (const r of ['start', 'online', 'session-end'] as const) t.request(r);
    await t.clock.advance(60_000);
    expect(t.server.log).toHaveLength(0);
    // Sync now says when to try again instead of sending.
    t.request('manual');
    await settle();
    expect(t.server.log).toHaveLength(0);
    expect(t.m.status).toMatchObject({ state: 'waiting', retryAt: T0 + 30 * 60_000 });
    expect(describeStatus(t.m.status, T0 + 60_000)).toContain('Try again in 29 minutes');
    // A fresh manager (a reload, or another tab) also waits.
    const again = new SyncManager({ store: t.store, deps: { fetch: t.server.fetch, now: () => T0 + t.clock.elapsed, buildTime: BUILD_TIME } as never, canSync: () => true, timers: t.clock.timers });
    again.request('session-end');
    again.request('manual');
    await t.clock.advance(60_000);
    expect(t.server.log).toHaveLength(0);
    // After it, one round.
    await t.clock.advance(30 * 60_000);
    expect(t.server.log.filter((r) => r.method === 'GET').length).toBeGreaterThan(0);
  });

  it('persists the backoff: Retry-After survives a reload, and failures keep growing the wait', async () => {
    const t = setup();
    t.m.enable(CODE);
    t.server.failWith(429, 1, { 'retry-after': '1800' });
    t.request('session-end');
    await t.clock.advance(1500);
    expect(JSON.parse(t.store.getItem(SYNC_KEY)!)).toMatchObject({ nextAllowedAt: T0 + 1500 + 1_800_000, failures: 1 });
    const reloaded = new SyncManager({ store: t.store, deps: { fetch: t.server.fetch, now: () => T0 + t.clock.elapsed, buildTime: BUILD_TIME } as never, canSync: () => true, timers: t.clock.timers });
    expect(reloaded.status).toMatchObject({ state: 'waiting' });
    reloaded.request('start');
    reloaded.request('online');
    await t.clock.advance(60_000);
    expect(t.server.log).toHaveLength(1);
  });

  it('a start request waits a moment (debounced), then syncs once', async () => {
    const t = setup();
    t.m.enable(CODE);
    t.request('session-end');
    t.request('session-end');
    t.request('session-end');
    await t.clock.advance(1000);
    expect(t.server.log).toHaveLength(0);
    await t.clock.advance(1000);
    expect(t.server.log.filter((r) => r.method === 'GET')).toHaveLength(1);
    expect(t.m.status.state).toBe('synced');
    expect(t.clock.waiting).toEqual([]);
  });

  it('never starts during a game; it waits for resume()', async () => {
    const t = setup();
    t.m.enable(CODE);
    t.setPlaying(true);
    t.request('session-end');
    await t.clock.advance(5000);
    expect(t.server.log).toHaveLength(0);
    t.m.resume();
    await t.clock.advance(5000);
    expect(t.server.log).toHaveLength(0); // still playing: resume() alone does not start it
    t.setPlaying(false);
    t.m.resume();
    await t.clock.advance(2000);
    expect(t.server.log.length).toBeGreaterThan(0);
    expect(t.m.status.state).toBe('synced');
  });

  it('manual runs now; two at once make one round', async () => {
    const t = setup();
    t.m.enable(CODE);
    t.request('manual');
    t.request('manual');
    await settle();
    expect(t.server.log.filter((r) => r.method === 'GET')).toHaveLength(1);
  });

  describe('offline and retry', () => {
    it('waits with a growing delay, never gives up, and syncs when it can', async () => {
      const t = setup();
      t.m.enable(CODE);
      t.server.failWith('offline', 3);
      t.request('session-end');
      await t.clock.advance(1500);
      expect(t.m.status).toMatchObject({ state: 'waiting', why: 'offline' });
      expect(t.clock.waiting).toEqual([30_000]);
      await t.clock.advance(30_000);
      expect(t.clock.waiting).toEqual([60_000]);
      await t.clock.advance(60_000);
      expect(t.clock.waiting).toEqual([120_000]);
      expect(t.server.log).toHaveLength(3);
      await t.clock.advance(120_000);
      expect(t.m.status.state).toBe('synced');
      expect(t.clock.waiting).toEqual([]);
    });

    it('the browser coming back online tries as soon as the backoff allows', async () => {
      const t = setup();
      t.m.enable(CODE);
      t.server.failWith('offline', 1);
      t.request('session-end');
      await t.clock.advance(1500);
      expect(t.m.status.state).toBe('waiting');
      t.request('online'); // the 30 s wait after the failure still applies
      await t.clock.advance(1000);
      expect(t.server.log).toHaveLength(1);
      await t.clock.advance(29_000);
      expect(t.m.status.state).toBe('synced');
    });

    it('a retry that comes due during a game waits for the game', async () => {
      const t = setup();
      t.m.enable(CODE);
      t.server.failWith('offline', 1);
      t.request('session-end');
      await t.clock.advance(1500);
      t.setPlaying(true);
      await t.clock.advance(30_000);
      expect(t.server.log).toHaveLength(1);
      t.setPlaying(false);
      t.m.resume();
      await t.clock.advance(2000);
      expect(t.m.status.state).toBe('synced');
    });

    it('keeps the time of the last good sync while waiting', async () => {
      const t = setup();
      t.m.enable(CODE);
      t.server.failWith('offline', 1);
      t.request('session-end');
      await t.clock.advance(1500);
      expect(t.m.status).toMatchObject({ state: 'waiting', why: 'offline', at: T0 });
    });
  });

  describe('429', () => {
    it('waits at least Retry-After, even when that is longer than the usual backoff', async () => {
      const t = setup();
      t.m.enable(CODE);
      t.server.failWith(429, 1, { 'retry-after': '600' });
      t.request('session-end');
      await t.clock.advance(1500);
      expect(t.m.status).toMatchObject({ state: 'waiting' });
      expect(t.clock.waiting).toEqual([600_000]);
      await t.clock.advance(599_000);
      expect(t.server.log).toHaveLength(1); // not hammered
      await t.clock.advance(1000);
      expect(t.m.status.state).toBe('synced');
    });

    it('a request for a round while waiting does not shorten the wait', async () => {
      const t = setup();
      t.m.enable(CODE);
      t.server.failWith(429, 1, { 'retry-after': '600' });
      t.request('session-end');
      await t.clock.advance(1500);
      t.request('session-end');
      t.request('session-end');
      expect(t.clock.waiting).toEqual([600_000]);
    });
  });

  it('a problem that retrying will not fix is tried only at the longest wait', async () => {
    const t = setup();
    t.m.enable(CODE);
    t.server.failWith(400, 1);
    t.request('session-end');
    await t.clock.advance(1500);
    expect(t.m.status).toMatchObject({ state: 'waiting', why: 'problem' });
    expect(t.clock.waiting).toEqual([900_000]);
  });

  it('says when a round changed this device’s progress', async () => {
    const t = setup();
    t.m.enable(CODE);
    storeProfile(t.server, CODE, { name: (() => {
      const s = CORE_MODES[0]!.engine.newStudent();
      const id = CORE_MODES[0]!.engine.set.items[4]!.id;
      s.items[id] = { ...s.items[id]!, unlocked: true, n: 12, c: 11, best: 1, last: T0, silverDay: 3 };
      return s;
    })() } as unknown as Profile, T0);
    // The fake profile's applyProfile is a no-op, so the next round sees the same difference; only the first matters here.
    t.request('manual');
    await settle();
    expect(t.changed()).toBe(1);
  });

  describe('turning it off', () => {
    it('forgets the code, stops timers, and a round in flight is ignored', async () => {
      const t = setup();
      t.m.enable(CODE);
      t.server.failWith('offline', 1);
      t.request('session-end');
      await t.clock.advance(1500);
      expect(t.clock.waiting.length).toBe(1);
      t.m.disable();
      expect(t.m.status).toEqual({ state: 'off' });
      expect(t.m.code).toBeNull();
      expect(t.store.getItem(SYNC_KEY)).toBeNull();
      expect(t.clock.waiting).toEqual([]);
      await t.clock.advance(3_600_000);
      expect(t.server.log).toHaveLength(1);

      t.m.enable(CODE);
      t.request('manual');
      t.m.disable(); // while the round runs
      await settle();
      expect(t.m.status).toEqual({ state: 'off' });
      expect(loadSync(t.store)).toBeNull();
    });

    it('leaves the stored record on the server alone', async () => {
      const t = setup();
      t.m.enable(CODE);
      t.request('manual');
      await settle();
      const rec = t.server.records.get(CODE);
      t.m.disable();
      expect(t.server.records.get(CODE)).toBe(rec);
    });
  });

  it('keeps listeners informed, and stops when they unsubscribe', async () => {
    const t = setup();
    const seen: string[] = [];
    const off = t.m.subscribe((s) => seen.push(s.state));
    t.m.enable(CODE);
    t.request('manual');
    await settle();
    expect(seen).toEqual(['synced', 'syncing', 'synced']);
    off();
    t.m.disable();
    expect(seen).toHaveLength(3);
  });
});

describe('status wording', () => {
  it('says how long ago, calmly', () => {
    expect(ago(T0, T0 + 20_000)).toBe('just now');
    expect(ago(T0, T0 + 60_000)).toBe('1 minute ago');
    expect(ago(T0, T0 + 5 * 60_000)).toBe('5 minutes ago');
    expect(ago(T0, T0 + 3 * 3_600_000)).toBe('3 hours ago');
    expect(ago(T0, T0 + 5 * 86_400_000)).toBe('5 days ago');
    expect(ago(T0 + 10, T0)).toBe('just now');
  });

  it('never alarms, and always says progress is safe when a round fails', () => {
    expect(describeStatus({ state: 'off' }, T0)).toBe('');
    expect(describeStatus({ state: 'synced', at: T0 }, T0)).toBe('Synced ✓ just now');
    expect(describeStatus({ state: 'syncing' }, T0)).toBe('Syncing…');
    expect(describeStatus({ state: 'waiting', why: 'offline' }, T0)).toMatch(/Offline.*safe on this device.*sync/);
    expect(describeStatus({ state: 'waiting', why: 'busy' }, T0)).toMatch(/safe on this device/);
    expect(describeStatus({ state: 'waiting', why: 'problem' }, T0)).toMatch(/safe on this device/);
    expect(describeStatus({ state: 'idle' }, T0)).toMatch(/Not synced yet/);
  });

  describe('two tabs on one device (#138)', () => {
    /** A second manager (another tab) on the same storage and server. */
    function secondTab(t: ReturnType<typeof setup>) {
      return new SyncManager({
        store: t.store,
        deps: { fetch: t.server.fetch, now: () => T0 + t.clock.elapsed, buildTime: BUILD_TIME, getProfile: () => t.profile, applyProfile: () => void 0 },
        canSync: () => true,
        timers: t.clock.timers,
      });
    }

    it('turning sync off in one tab stops a round the other had waiting', async () => {
      const t = setup();
      t.m.enable(CODE);
      const b = secondTab(t);
      expect(b.status.state).toBe('synced');
      b.request('session-end'); // a round is scheduled in tab B
      t.m.disable(); // tab A (a restore) turns sync off
      b.reload(); // the storage event
      expect(b.status).toEqual({ state: 'off' });
      await t.clock.advance(60_000);
      expect(t.server.log).toHaveLength(0);
    });

    it('even without the event, a scheduled round re-reads the settings and sends nothing', async () => {
      const t = setup();
      t.m.enable(CODE);
      const b = secondTab(t);
      b.request('session-end');
      t.m.disable();
      await t.clock.advance(60_000);
      expect(t.server.log).toHaveLength(0);
      b.request('manual');
      await t.clock.advance(60_000);
      expect(t.server.log).toHaveLength(0);
    });

    it('turning sync on in another tab is followed too', () => {
      const t = setup();
      const b = secondTab(t);
      expect(b.status.state).toBe('off');
      t.m.enable(CODE);
      b.reload();
      expect(b.status.state).toBe('synced');
    });
  });
});
