// A sync round that is waiting must never send progress that was replaced in the same window (#175).
// The real ProfileStore, SyncManager and syncRound are wired the way ui/app.ts wires them; only the network is
// faked, and the test holds a request open on purpose, so nothing here depends on timing.

import { describe, expect, it } from 'vitest';
import { type Profile, decodeProfileSections, encodeProfile } from '../src/core/codec';
import { type StudentState, level } from '../src/core/engine';
import { CORE_MODES } from '../src/core/modes';
import { ProfileStore } from '../src/core/profileStore';
import { type KeyValueStore, stateKey } from '../src/core/storage';
import { type SyncDeps, backupProfile, loadSync, saveSync } from '../src/core/syncClient';
import { SyncManager, type Timers } from '../src/core/syncManager';
import { restoreBackup } from '../src/core/syncRestore';
import { BUILD_TIME, fakeServer } from './syncFake';
import { DAY, T0 } from './helpers';

const NAME = CORE_MODES.find((m) => m.id === 'name')!;
const CODE = 'plum-tiger-river-kite-42';
const OTHER = 'amber-fox-lake-moon-17';
const ids = NAME.engine.set.items.map((i) => i.id);

class Mem implements KeyValueStore {
  map = new Map<string, string>();
  getItem = (k: string) => this.map.get(k) ?? null;
  setItem = (k: string, v: string) => void this.map.set(k, v);
  removeItem = (k: string) => void this.map.delete(k);
}

/** Name It progress with the first `n` items silver. */
function nameWith(n: number): StudentState {
  const s = NAME.engine.newStudent();
  for (let k = 0; k < n; k++) s.items[ids[k]!] = { ...s.items[ids[k]!]!, unlocked: true, n: 12 + k, c: 11, best: 1, last: T0 - k * DAY, silverDay: 3 + k };
  s.practiceDays = [1, 2];
  return s;
}
const profileOf = (n: number): Profile => ({ name: nameWith(n) }) as unknown as Profile;
const silver = (p: Profile) => ids.filter((id) => ['silver', 'gold'].includes(level(p.name.items[id]!))).length;
const silverOfCode = (code: string) => silver(decodeProfileSections(code, T0).profile);

const tick = async (n = 30) => {
  for (let i = 0; i < n; i++) await new Promise<void>((r) => setTimeout(r, 0));
};

/** Timers that only fire when the test says so. */
function manualTimers() {
  const pending = new Map<number, () => void>();
  let id = 1;
  const timers: Timers = { set: (fn) => (pending.set(id, fn), id++), clear: (h) => void pending.delete(h as number) };
  return {
    timers,
    get count() {
      return pending.size;
    },
    async fireAll() {
      const fns = [...pending.values()];
      pending.clear();
      for (const f of fns) f();
      await tick();
    },
  };
}

/** A window the way app.ts builds it, on a shared storage. */
function openWindow(store: Mem) {
  let n = 0;
  const ps = new ProfileStore(store, CORE_MODES, () => `gen-${++n}`);
  const server = fakeServer();
  const w = { profile: ps.load(), held: { get: null as Promise<void> | null, put: null as Promise<void> | null }, puts: [] as string[], gets: 0, release: () => {} };
  const real = server.fetch;
  const fetchHeld = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (String(input).endsWith('/api/sync')) {
      if (method === 'GET') {
        w.gets++;
        const h = w.held.get;
        if (h) await h;
      } else {
        w.puts.push(JSON.parse(String(init!.body)).progress);
        const h = w.held.put;
        if (h) await h;
      }
    }
    return real(input, init);
  }) as typeof fetch;
  const syncDeps: SyncDeps = {
    fetch: fetchHeld,
    now: () => T0,
    buildTime: BUILD_TIME,
    getProfile: () => w.profile,
    applyProfile: (p) => {
      w.profile = p;
      ps.saveAll(p as never);
    },
    canApply: () => true,
    isCurrent: () => !ps.isStale(),
    generation: () => ps.generation,
    backup: (p) => backupProfile(store, p, T0),
  };
  const t = manualTimers();
  const manager = new SyncManager({ store, deps: syncDeps, canSync: () => true, timers: t.timers });
  const hold = (which: 'get' | 'put') => {
    w.held[which] = new Promise<void>((r) => (w.release = () => ((w.held[which] = null), r())));
  };
  return { ps, server, w, t, manager, hold };
}

type Win = ReturnType<typeof openWindow>;

/** Every way this window replaces its own progress on purpose. `low` is the replacement. */
const replacers: Record<string, (win: Win, store: Mem, low: Profile) => void> = {
  'load a code (import)': (win, _s, low) => {
    expect(win.ps.replace(low as never, ['name'])).toBe('replaced');
    win.w.profile = low;
  },
  reset: (win) => {
    expect(win.ps.reset()).toBe('replaced');
    win.w.profile = win.ps.load();
  },
  'restore the sync backup': (win, store, low) => {
    backupProfile(store, low, T0);
    const out = restoreBackup(store, win.w.profile, T0, BUILD_TIME, {
      syncOff: () => win.manager.disable(),
      syncReload: () => win.manager.reload(),
      commit: (p) => {
        win.w.profile = p;
        win.ps.adoptGeneration();
      },
    });
    expect(out.kind).toBe('restored');
  },
  'sync code changed (off, then on with another code)': (win) => {
    win.manager.disable();
    win.manager.enable(OTHER);
  },
};

const GET = 'GET (record exists)';
const GET404 = 'GET (no record yet)';
const P409 = 'PUT answered 409 (conflict retry)';
const TIMER = 'a timer (launch / session end / backoff)';
const points = [GET, GET404, P409, TIMER] as const;

async function scenario(point: (typeof points)[number], replace: string) {
  const store = new Mem();
  store.setItem(stateKey(NAME.engine), JSON.stringify(nameWith(4))); // the old, higher progress: 4 silver
  const win = openWindow(store);
  saveSync(store, { code: CODE });
  const low = profileOf(1);
  if (point !== GET404) win.server.records.set(CODE, { progress: encodeProfile(low, T0), version: 100, updatedAt: T0 });
  if (point === P409) {
    // The record moves on while our PUT is on the wire: the round gets a 409 and would go around again.
    win.server.beforePut = (code) => {
      win.server.beforePut = undefined;
      win.server.records.set(code, { progress: encodeProfile(profileOf(2), T0), version: 200, updatedAt: T0 });
    };
    win.hold('put');
  } else if (point !== TIMER) win.hold('get');

  win.manager.request(point === TIMER ? 'session-end' : 'manual');
  await tick();
  const putsBefore = win.w.puts.length;
  if (point === TIMER) expect(win.t.count).toBe(1);
  else expect(point === P409 ? putsBefore : win.w.gets).toBe(1); // the round is waiting

  replacers[replace]!(win, store, low);

  if (point === TIMER) await win.t.fireAll();
  else win.w.release();
  await tick();
  await win.t.fireAll(); // a fresh round, if one was scheduled
  await tick();
  return { win, putsBefore };
}

describe('progress replaced in the same window while a sync round waits (#175)', () => {
  for (const point of points) {
    for (const how of Object.keys(replacers)) {
      it(`${point} x ${how}: nothing older than the replacement is sent`, async () => {
        const { win, putsBefore } = await scenario(point, how);
        // The one PUT already on the wire at the 409 point cannot be recalled; everything after the replacement must be new.
        const after = win.w.puts.slice(putsBefore);
        for (const sent of after) expect(silverOfCode(sent)).toBeLessThanOrEqual(2);
        if (point !== P409) {
          expect(win.w.puts.filter((p) => silverOfCode(p) >= 4)).toEqual([]);
          const rec = win.server.records.get(CODE) ?? win.server.records.get(OTHER);
          if (rec) expect(silverOfCode(rec.progress)).toBeLessThanOrEqual(1);
        }
      });
    }
  }

  it('a window that replaced nothing still sends its own progress', async () => {
    const store = new Mem();
    store.setItem(stateKey(NAME.engine), JSON.stringify(nameWith(4)));
    const win = openWindow(store);
    saveSync(store, { code: CODE });
    win.server.records.set(CODE, { progress: encodeProfile(profileOf(1), T0), version: 100, updatedAt: T0 });
    win.manager.request('manual');
    await tick();
    expect(win.w.puts.map(silverOfCode)).toEqual([4]);
  });

  it('normal play while a round waits is merged and sent, not dropped (#154)', async () => {
    const store = new Mem();
    store.setItem(stateKey(NAME.engine), JSON.stringify(nameWith(2)));
    const win = openWindow(store);
    saveSync(store, { code: CODE });
    win.server.records.set(CODE, { progress: encodeProfile(profileOf(1), T0), version: 100, updatedAt: T0 });
    win.hold('get');
    win.manager.request('manual');
    await tick();
    // The kid answers (same generation): nothing is replaced, so the round carries on.
    win.w.profile = profileOf(3);
    win.ps.saveAll(win.w.profile as never);
    win.w.release();
    await tick();
    await win.t.fireAll();
    await tick();
    // Same generation: the round is not stopped, and the answer stays on this device (a later round carries it).
    expect(win.w.puts.length).toBeGreaterThan(0);
    expect(silver(win.w.profile)).toBe(3);
    expect(silverOfCode(encodeProfile(win.ps.load(), T0))).toBe(3);
  });

  it('a PUT already on the wire cannot be recalled: the round ends deferred, not synced, and a fresh round is scheduled', async () => {
    const store = new Mem();
    store.setItem(stateKey(NAME.engine), JSON.stringify(nameWith(4)));
    const win = openWindow(store);
    saveSync(store, { code: CODE });
    win.server.records.set(CODE, { progress: encodeProfile(profileOf(1), T0), version: 100, updatedAt: T0 });
    win.hold('put');
    win.manager.request('manual');
    await tick();
    expect(win.w.puts.map(silverOfCode)).toEqual([4]); // on the wire
    replacers['load a code (import)']!(win, store, profileOf(1));
    win.w.release();
    await tick();
    expect(win.manager.status.state).toBe('waiting'); // not "synced": the replaced progress has not been synced
    expect(win.t.count).toBe(1); // a fresh round is scheduled
    expect(loadSync(store)?.lastSyncedAt).toBeUndefined();
  });
  it('a record that is ahead is not merged into progress that was replaced meanwhile', async () => {
    const store = new Mem();
    store.setItem(stateKey(NAME.engine), JSON.stringify(nameWith(2)));
    const win = openWindow(store);
    saveSync(store, { code: CODE });
    win.server.records.set(CODE, { progress: encodeProfile(profileOf(4), T0), version: 100, updatedAt: T0 });
    win.hold('get');
    win.manager.request('manual');
    await tick();
    replacers['load a code (import)']!(win, store, profileOf(1));
    win.w.release();
    await tick();
    // The first round held 2 silver and would have applied 4 over the replacement; it applied nothing and sent nothing.
    expect(win.w.puts).toEqual([]);
    expect(silver(win.w.profile)).toBe(1);
    expect(silverOfCode(encodeProfile(win.ps.load(), T0))).toBe(1);
  });

  it('a first write (no record yet) that was on the wire during a replacement ends deferred, not synced', async () => {
    const store = new Mem();
    store.setItem(stateKey(NAME.engine), JSON.stringify(nameWith(4)));
    const win = openWindow(store);
    saveSync(store, { code: CODE });
    win.hold('put');
    win.manager.request('manual');
    await tick();
    expect(win.w.puts.map(silverOfCode)).toEqual([4]);
    replacers['load a code (import)']!(win, store, profileOf(1));
    win.w.release();
    await tick();
    expect(win.manager.status.state).toBe('waiting');
    expect(win.t.count).toBe(1);
  });
});
