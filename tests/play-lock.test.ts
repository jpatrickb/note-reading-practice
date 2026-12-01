import { describe, expect, it } from 'vitest';
import { FakeLocks } from './fakeLocks';
import { EXPIRY_MS, HEARTBEAT_MS, type LockManagerLike, PLAY_KEY, PlayLock, type PlayLockEnv } from '../src/core/playLock';
import type { KeyValueStore } from '../src/core/storage';

class Mem implements KeyValueStore {
  data = new Map<string, string>();
  getItem = (k: string) => this.data.get(k) ?? null;
  setItem = (k: string, v: string) => void this.data.set(k, v);
  removeItem = (k: string) => void this.data.delete(k);
}

/** A clock and timers the test moves by hand. */
function clock() {
  let now = 1_000_000;
  const timers = new Map<number, { fn: () => void; ms: number; next: number }>();
  let id = 0;
  return {
    now: () => now,
    setInterval: (fn: () => void, ms: number) => {
      timers.set(++id, { fn, ms, next: now + ms });
      return id;
    },
    clearInterval: (h: unknown) => void timers.delete(h as number),
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...timers.values()].filter((t) => t.next <= end).sort((a, b) => a.next - b.next)[0];
        if (!due) break;
        now = due.next;
        due.next += due.ms;
        due.fn();
      }
      now = end;
    },
    timers,
  };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('Web Locks', () => {
  function windows() {
    const locks = new FakeLocks();
    const store = new Mem();
    const c = clock();
    const lost: string[] = [];
    const mk = (name: string) => new PlayLock({ locks, store, ...c }, () => void lost.push(name));
    return { a: mk('a'), b: mk('b'), lost, store };
  }

  it('the first window gets it, the second is told it is busy', async () => {
    const { a, b } = windows();
    expect(await a.acquire()).toBe('got');
    expect(a.held).toBe(true);
    expect(a.mechanism).toBe('web-locks');
    expect(await b.acquire()).toBe('busy');
    expect(b.held).toBe(false);
  });

  it('releasing lets the other window have it', async () => {
    const { a, b } = windows();
    await a.acquire();
    a.release();
    await tick();
    expect(a.held).toBe(false);
    expect(await b.acquire()).toBe('got');
  });

  it('taking over tells the first window it lost the lock, once', async () => {
    const { a, b, lost } = windows();
    await a.acquire();
    expect(await b.acquire(true)).toBe('got');
    await tick();
    expect(lost).toEqual(['a']);
    expect(a.held).toBe(false);
    expect(b.held).toBe(true);
    a.release();
    expect(lost).toEqual(['a']);
  });

  it('asking twice while the first ask is on its way is one lock, not a busy answer to ourselves', async () => {
    const { a } = windows();
    const [x, y] = await Promise.all([a.acquire(), a.acquire()]);
    expect([x, y]).toEqual(['got', 'got']);
  });

  it('a browser that refuses locks does not stop play', async () => {
    const refusing: LockManagerLike = { request: () => Promise.reject(new DOMException('no', 'SecurityError')) };
    const c = clock();
    const l = new PlayLock({ locks: refusing, store: new Mem(), ...c }, () => undefined);
    expect(await l.acquire()).toBe('got');
  });
});

describe('heartbeat key (where there is no Web Locks)', () => {
  function windows() {
    const store = new Mem();
    const c = clock();
    const lost: string[] = [];
    const mk = (name: string, makeId: () => string) => new PlayLock({ store, ...c, makeId } as PlayLockEnv, () => void lost.push(name));
    return { a: mk('a', () => 'A'), b: mk('b', () => 'B'), lost, store, c };
  }

  it('busy while the other window keeps beating; a window that stopped (crash, frozen) expires', async () => {
    const { a, b, c, store } = windows();
    expect(a.mechanism).toBe('heartbeat');
    expect(await a.acquire()).toBe('got');
    c.advance(HEARTBEAT_MS * 5);
    expect(await b.acquire()).toBe('busy'); // still beating
    // A freezes: its timer stops. After the expiry B may have it.
    c.timers.clear();
    c.advance(EXPIRY_MS + 1);
    expect(JSON.parse(store.data.get(PLAY_KEY)!).id).toBe('A');
    expect(await b.acquire()).toBe('got');
  });

  it('taking over is writing our id; the first window sees it at once (storage event) and loses', async () => {
    const { a, b, lost } = windows();
    await a.acquire();
    expect(await b.acquire(true)).toBe('got');
    a.check(); // what a storage event on the key does
    expect(lost).toEqual(['a']);
    expect(a.held).toBe(false);
  });

  it('or at its next beat when no event arrives', async () => {
    const { a, b, lost, c } = windows();
    await a.acquire();
    await b.acquire(true);
    c.advance(HEARTBEAT_MS + 1);
    expect(lost).toEqual(['a']);
  });

  it('releasing removes only its own key', async () => {
    const { a, b, store } = windows();
    await a.acquire();
    await b.acquire(true);
    a.release();
    expect(JSON.parse(store.data.get(PLAY_KEY)!).id).toBe('B');
    b.release();
    expect(store.data.has(PLAY_KEY)).toBe(false);
  });

  it('blocked storage does not stop play', async () => {
    const blocked: KeyValueStore = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    const c = clock();
    const l = new PlayLock({ store: blocked, ...c }, () => undefined);
    expect(await l.acquire()).toBe('got');
    expect(() => l.release()).not.toThrow();
  });
});

describe('fail open and never against itself', () => {
  it('asking again while held does not ask the browser again', async () => {
    const calls = { n: 0 };
    const inner = new FakeLocks();
    const counting: LockManagerLike = { request: (n, o, cb) => (calls.n++, inner.request(n, o, cb)) };
    const c = clock();
    const l = new PlayLock({ locks: counting, store: new Mem(), ...c }, () => undefined);
    await l.acquire();
    await l.acquire();
    await l.acquire(true);
    expect(calls.n).toBe(1);
  });

  it('a takeover asked for while our own first request is still on its way waits for it: the window never loses to itself', async () => {
    let holder: { abort: () => void } | null = null;
    const slow: LockManagerLike = {
      request: (_n, options, cb) =>
        new Promise((resolve, reject) => {
          setTimeout(() => {
            if (holder && !options.steal) return void Promise.resolve(cb(null)).then(resolve);
            holder?.abort();
            const me = { abort: () => reject(new DOMException('stolen', 'AbortError')) };
            holder = me;
            void Promise.resolve(cb({})).then(() => resolve(undefined));
          }, 30);
        }),
    };
    const lost: string[] = [];
    const l = new PlayLock({ locks: slow, store: new Mem(), now: () => Date.now(), setInterval: (f, m) => setInterval(f, m), clearInterval: (h) => clearInterval(h as never) }, () => void lost.push('lost'));
    const first = l.acquire();
    const second = l.acquire(true);
    const third = l.acquire(true);
    expect(await Promise.all([first, second, third])).toEqual(['got', 'got', 'got']);
    await tick();
    expect(lost).toEqual([]);
    expect(l.held).toBe(true);
  });

  it('a takeover is noticed once; later beats and events do not tell the window again, and a lost holder stops beating', async () => {
    const store = new Mem();
    const c = clock();
    const lost: string[] = [];
    const a = new PlayLock({ store, ...c, makeId: () => 'A' } as PlayLockEnv, () => void lost.push('a'));
    const b = new PlayLock({ store, ...c, makeId: () => 'B' } as PlayLockEnv, () => undefined);
    await a.acquire();
    await b.acquire(true);
    a.check();
    a.check();
    c.advance(HEARTBEAT_MS * 4);
    expect(lost).toEqual(['a']);
    expect(c.timers.size).toBe(1); // only B's beat is left
    expect(JSON.parse(store.data.get(PLAY_KEY)!).id).toBe('B'); // A wrote nothing after losing
  });

  it('a dead window\u2019s old key does not end a session; a live one does', async () => {
    const store = new Mem();
    const c = clock();
    const lost: string[] = [];
    const a = new PlayLock({ store, ...c, makeId: () => 'A' } as PlayLockEnv, () => void lost.push('a'));
    store.setItem(PLAY_KEY, JSON.stringify({ id: 'GONE', at: c.now() - 10 * EXPIRY_MS }));
    expect(await a.acquire()).toBe('got');
    c.advance(HEARTBEAT_MS * 5);
    expect(lost).toEqual([]);
    store.setItem(PLAY_KEY, JSON.stringify({ id: 'GONE', at: c.now() - 10 * EXPIRY_MS })); // a stale key reappearing (a late write)
    c.advance(HEARTBEAT_MS * 2);
    expect(lost).toEqual([]);
    store.setItem(PLAY_KEY, JSON.stringify({ id: 'LIVE', at: c.now() }));
    c.advance(HEARTBEAT_MS + 1);
    expect(lost).toEqual(['a']);
  });

  it('a play key that cannot be written holds nobody out and ends nothing: the session plays on, with no lock', async () => {
    const store = new Mem();
    store.setItem(PLAY_KEY, JSON.stringify({ id: 'OLD', at: 0 }));
    store.setItem = () => {
      throw new Error('full');
    };
    const c = clock();
    const lost: string[] = [];
    const a = new PlayLock({ store, ...c, makeId: () => 'A' } as PlayLockEnv, () => void lost.push('a'));
    expect(await a.acquire()).toBe('got');
    c.advance(HEARTBEAT_MS * 10);
    expect(lost).toEqual([]);
    expect(c.timers.size).toBe(0);
    a.release();
    expect(a.held).toBe(false);
  });
});

describe('a lock granted after the window already left', () => {
  /** A lock that takes `ms` to grant. */
  function slowLocks(ms: number): LockManagerLike & { held: boolean } {
    const state = { held: false };
    return Object.assign(state, {
      request: (_n: string, options: { ifAvailable?: boolean; steal?: boolean }, cb: (lock: unknown) => Promise<void> | void) =>
        new Promise<unknown>((resolve) => {
          setTimeout(() => {
            if (state.held && !options.steal) return void Promise.resolve(cb(null)).then(resolve);
            state.held = true;
            void Promise.resolve(cb({})).then(() => {
              state.held = false;
              resolve(undefined);
            });
          }, ms);
        }),
    });
  }

  it('is given straight back, so another window is not asked about it', async () => {
    const locks = slowLocks(40);
    const a = new PlayLock({ locks, store: new Mem(), ...clock() }, () => undefined);
    const b = new PlayLock({ locks, store: new Mem(), ...clock() }, () => undefined);
    const asking = a.acquire();
    a.release(); // the child quit before the grant arrived
    await asking;
    await new Promise((r) => setTimeout(r, 20));
    expect(a.held).toBe(false);
    expect(await b.acquire()).toBe('got'); // not busy
  });

  it('but a start that asks again before the grant keeps it', async () => {
    const locks = slowLocks(40);
    const a = new PlayLock({ locks, store: new Mem(), ...clock() }, () => undefined);
    const first = a.acquire();
    a.release();
    const again = a.acquire(); // started again before the grant: wanted
    expect(await Promise.all([first, again])).toEqual(['got', 'got']);
    expect(a.held).toBe(true);
  });
});

describe('a start and a quit in the same task (heartbeat)', () => {
  it('holds nothing and writes no key', async () => {
    const store = new Mem();
    const c = clock();
    const l = new PlayLock({ store, ...c, makeId: () => 'A' } as PlayLockEnv, () => undefined);
    const asking = l.acquire();
    l.release(); // quit in the same task
    await asking;
    expect(l.held).toBe(false);
    expect(store.data.has(PLAY_KEY)).toBe(false);
    expect(c.timers.size).toBe(0);
    const other = new PlayLock({ store, ...c, makeId: () => 'B' } as PlayLockEnv, () => undefined);
    expect(await other.acquire()).toBe('got'); // not busy
  });
});
