// One tab plays at a time (#154). A game session (or a placement round) holds this lock for as long as it
// runs, so two windows never run sessions on the same progress at once. A second window that wants to play
// is asked ("You're playing in another window. Play here instead?"), and choosing yes takes the lock over:
// the first window is told it lost it and ends its session calmly. The merge in profileStore.ts stays as the
// safety net for everything the lock cannot stop.
//
// Mechanism: the Web Locks API where there is one (Safari 15.4+, Chrome 69+): the browser drops the lock by
// itself when the tab closes or crashes, and `steal` works even when the holder is frozen in the background.
// Where it is missing (older iPads) a heartbeat key stands in: the holder rewrites `nrp:v1:play` every few
// seconds, a key not refreshed for `EXPIRY_MS` is dead (crash, frozen tab), and taking over is writing our own id
// (the holder sees the id change, on the storage event or at its next beat).

import type { KeyValueStore } from './storage';
import { randomId } from './profileStore';

export const LOCK_NAME = 'nrp:v1:play';
export const PLAY_KEY = 'nrp:v1:play';
export const HEARTBEAT_MS = 3_000;
export const EXPIRY_MS = 10_000;

export type LockResult = 'got' | 'busy';

/** The slice of `navigator.locks` that is used (so tests can supply a fake). */
export interface LockManagerLike {
  request(name: string, options: { ifAvailable?: boolean; steal?: boolean }, callback: (lock: unknown) => Promise<void> | void): Promise<unknown>;
}

export interface PlayLockEnv {
  locks?: LockManagerLike;
  store: KeyValueStore;
  now(): number;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
  makeId?(): string;
}

export class PlayLock {
  held = false;
  private releaseWeb: (() => void) | null = null;
  private beat: unknown = null;
  private inflight: Promise<LockResult> | null = null;
  /** The window let go while a request was still on its way: if it is granted late, it is given straight back. */
  private cancelled = false;
  private readonly id: string;

  constructor(
    private readonly env: PlayLockEnv,
    /** The lock was taken over by another window (or could not be kept): end the session calmly. */
    private readonly onLost: () => void,
  ) {
    this.id = (env.makeId ?? randomId)();
  }

  get mechanism(): 'web-locks' | 'heartbeat' {
    return this.env.locks ? 'web-locks' : 'heartbeat';
  }

  /** Take the lock if nobody holds it (or, with `steal`, even if someone does). */
  acquire(steal = false): Promise<LockResult> {
    if (this.held) return Promise.resolve('got');
    // One request in flight per window: asking again (a double tap) joins it, and a takeover waits for it to finish first,
    // so a window can never take the lock from itself.
    this.cancelled = false; // wanted (again)
    if (this.inflight && !steal) return this.inflight;
    const before: Promise<unknown> = this.inflight ?? Promise.resolve();
    const p: Promise<LockResult> = before.then(() => (this.held ? 'got' : this.env.locks ? this.acquireWeb(this.env.locks, steal) : this.acquireHeartbeat(steal)));
    this.inflight = p;
    void p.then(() => {
      if (this.inflight === p) this.inflight = null;
    });
    return p;
  }

  release(): void {
    if (this.inflight && !this.held) this.cancelled = true;
    if (this.releaseWeb) {
      const done = this.releaseWeb;
      this.releaseWeb = null;
      this.held = false;
      done();
    }
    if (this.beat !== null) {
      this.env.clearInterval(this.beat);
      this.beat = null;
      this.held = false;
      try {
        if (this.readKey()?.id === this.id) this.env.store.removeItem(PLAY_KEY);
      } catch {
        // Nothing to clean up if storage is blocked.
      }
    }
    this.held = false;
  }

  /** Tell the lock a storage event about its key arrived (heartbeat mechanism): did someone take over? */
  check(): void {
    if (this.beat !== null && this.takenBy(this.readKey())) this.lose();
  }

  /** Another window wrote the key and is alive (a key nobody has refreshed for a while is a dead window's, not a takeover). */
  private takenBy(k: { id: string; at: number } | null): boolean {
    return k !== null && k.id !== this.id && this.env.now() - k.at < EXPIRY_MS;
  }

  private lose(): void {
    if (!this.held) return;
    this.held = false;
    if (this.beat !== null) {
      this.env.clearInterval(this.beat);
      this.beat = null;
    }
    this.releaseWeb = null;
    this.onLost();
  }

  // ───────────── Web Locks ─────────────

  private acquireWeb(locks: LockManagerLike, steal: boolean): Promise<LockResult> {
    return new Promise<LockResult>((resolve) => {
      let settled = false;
      const done = (r: LockResult): void => {
        if (!settled) {
          settled = true;
          resolve(r);
        }
      };
      try {
        const request = locks.request(LOCK_NAME, steal ? { steal: true } : { ifAvailable: true }, (lock) => {
          if (!lock) {
            done('busy');
            return;
          }
          if (this.cancelled) {
            // Granted after the child had already left: hold nothing, so no other window is asked about it.
            done('busy');
            return;
          }
          this.held = true;
          done('got');
          return new Promise<void>((release) => {
            this.releaseWeb = release;
          });
        });
        // A lock taken over rejects the holder's request (AbortError); a normal release resolves it.
        request.then(
          () => undefined,
          () => {
            this.releaseWeb = null;
            if (this.held) this.lose();
            else done('got'); // the browser would not give a lock (blocked context): play on, the merge is the safety net
          },
        );
      } catch {
        done('got');
      }
    });
  }

  // ───────────── heartbeat key ─────────────

  private readKey(): { id: string; at: number } | null {
    try {
      const v: unknown = JSON.parse(this.env.store.getItem(PLAY_KEY) ?? 'null');
      return typeof v === 'object' && v !== null && typeof (v as { id?: unknown }).id === 'string' && Number.isFinite((v as { at?: unknown }).at) ? (v as { id: string; at: number }) : null;
    } catch {
      return null;
    }
  }

  private write(): boolean {
    try {
      this.env.store.setItem(PLAY_KEY, JSON.stringify({ id: this.id, at: this.env.now() }));
      return true;
    } catch {
      return false;
    }
  }

  private acquireHeartbeat(steal: boolean): LockResult {
    const other = this.readKey();
    if (!steal && other && other.id !== this.id && this.env.now() - other.at < EXPIRY_MS) return 'busy';
    if (this.cancelled) return 'busy'; // the window already left (start and quit in one task): nothing is held, no key is written
    this.held = true;
    // A key that cannot be written holds nobody out and tells nobody: play on with no lock (the merge is the safety net).
    if (!this.write()) return 'got';
    this.beat = this.env.setInterval(() => {
      if (this.takenBy(this.readKey())) return this.lose();
      this.write();
    }, HEARTBEAT_MS);
    return 'got';
  }
}
