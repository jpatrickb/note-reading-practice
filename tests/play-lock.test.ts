import { describe, expect, it } from 'vitest';
import { EXPIRY_MS, HEARTBEAT_MS, type LockManagerLike, PLAY_KEY, PlayLock, type PlayLockEnv } from '../src/core/playLock';
import type { KeyValueStore } from '../src/core/storage';

/** A tiny Web Locks: one lock name, ifAvailable and steal, a stolen holder's request rejects like the real thing. */
class FakeLocks implements LockManagerLike {
  private holder: { abort: () => void } | null = null;
  request(_name: string, options: { ifAvailable?: boolean; steal?: boolean }, callback: (lock: unknown) => Promise<void> | void): Promise<unknown> {
    // Like the browser, the callback runs a moment after the request, not inside it.
    return new Promise((resolve, reject) => {
      queueMicrotask(() => {
        if (this.holder && !options.steal) {
          if (options.ifAvailable) void Promise.resolve(callback(null)).then(resolve);
          return;
        }
        this.holder?.abort();
        const me = { abort: () => reject(new DOMException('stolen', 'AbortError')) };
        this.holder = me;
        void Promise.resolve(callback({})).then(() => {
          if (this.holder === me) this.holder = null;
          resolve(undefined);
        });
      });
    });
  }
}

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
