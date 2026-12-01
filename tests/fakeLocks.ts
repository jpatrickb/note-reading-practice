import type { LockManagerLike } from '../src/core/playLock';

/** A tiny Web Locks: one lock name, ifAvailable and steal, a stolen holder's request rejects like the real thing. */
export class FakeLocks implements LockManagerLike {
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
