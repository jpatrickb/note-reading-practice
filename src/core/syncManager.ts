// When sync runs (#41). It runs at app start, when a session ends, when the network comes back and
// when someone asks; never during a game, and never more than one at a time. A failed round is
// retried later with a growing wait (and at least the server's Retry-After). Nothing here blocks
// play: callers fire `request()` and forget it.

import { type SyncDeps, type SyncOutcome, clearSync, loadSync, retryDelayMs, saveSync, syncRound } from './syncClient';
import type { KeyValueStore } from './storage';

export type SyncStatus =
  | { state: 'off' }
  /** On, but no round has finished on this device yet. */
  | { state: 'idle' }
  | { state: 'syncing' }
  | { state: 'synced'; at: number }
  /** The last round didn't finish (offline, server busy, ...); another is scheduled. `at` is the last good one. */
  | { state: 'waiting'; why: 'offline' | 'busy' | 'problem'; at?: number };

/** "just now", "5 minutes ago", "2 hours ago", "3 days ago". */
export function ago(then: number, now: number): string {
  const mins = Math.floor(Math.max(0, now - then) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  return `${Math.floor(hours / 24)} days ago`;
}

/** The small status line: calm wording, no alarm. */
export function describeStatus(s: SyncStatus, now: number): string {
  switch (s.state) {
    case 'off':
      return '';
    case 'idle':
      return 'Not synced yet.';
    case 'syncing':
      return 'Syncing…';
    case 'synced':
      return `Synced ✓ ${ago(s.at, now)}`;
    case 'waiting':
      return s.why === 'offline'
        ? 'Offline. Your progress is safe on this device, and it will sync when you are back online.'
        : 'Couldn’t sync right now. Your progress is safe on this device. It will try again soon.';
  }
}

export type SyncReason = 'start' | 'session-end' | 'online' | 'manual' | 'retry';

export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface SyncManagerOptions {
  store: KeyValueStore;
  deps: SyncDeps;
  /** False during a game: nothing starts until it is true again (call `resume()`). */
  canSync(): boolean;
  /** After a round that changed this device's progress. */
  onChanged?(): void;
  timers?: Timers;
  /** Wait before a start or session-end round, so a burst of requests is one round (default 1.5 s). */
  debounceMs?: number;
}

const realTimers: Timers = {
  set: (fn, ms) => globalThis.setTimeout(fn, ms),
  clear: (h) => globalThis.clearTimeout(h as number),
};

export class SyncManager {
  private status_: SyncStatus;
  private listeners = new Set<(s: SyncStatus) => void>();
  private timer: unknown = null;
  private running = false;
  /** A round was asked for while one ran, or during a game. */
  private pending = false;
  private failures = 0;
  private readonly timers: Timers;

  constructor(private readonly o: SyncManagerOptions) {
    this.timers = o.timers ?? realTimers;
    const saved = loadSync(o.store);
    this.status_ = !saved ? { state: 'off' } : saved.lastSyncedAt ? { state: 'synced', at: saved.lastSyncedAt } : { state: 'idle' };
  }

  get status(): SyncStatus {
    return this.status_;
  }

  /** The code (a secret: show it on the Save screen, never log it), or null when sync is off. */
  get code(): string | null {
    return loadSync(this.o.store)?.code ?? null;
  }

  subscribe(fn: (s: SyncStatus) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(s: SyncStatus): void {
    this.status_ = s;
    for (const fn of this.listeners) fn(s);
  }

  /** Remember a code that already works (just created, or just joined) and mark it synced now. */
  enable(code: string): void {
    this.cancel();
    this.failures = 0;
    const at = this.o.deps.now();
    saveSync(this.o.store, { code, lastSyncedAt: at });
    this.set({ state: 'synced', at });
  }

  /** Forget the code on this device. Local progress stays; the code keeps working on other devices. */
  disable(): void {
    this.cancel();
    this.pending = false;
    this.failures = 0;
    clearSync(this.o.store);
    this.set({ state: 'off' });
  }

  private cancel(): void {
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
  }

  /** Ask for a round. Quick requests collapse into one; 'manual' runs now. Safe to call anytime. */
  request(reason: SyncReason): void {
    if (!this.code) return;
    if (reason === 'manual') {
      this.cancel();
      void this.run();
      return;
    }
    this.pending = true;
    // A retry that is already waiting keeps its (longer) delay, unless the network just came back.
    if (this.timer !== null && reason !== 'online') return;
    this.schedule(reason === 'online' ? 0 : (this.o.debounceMs ?? 1500));
  }

  /** The game ended (or a screen that is not a game opened): run what was waiting for it. */
  resume(): void {
    if (this.pending && this.timer === null && !this.running) this.schedule(this.o.debounceMs ?? 1500);
  }

  private schedule(ms: number): void {
    this.cancel();
    this.timer = this.timers.set(() => {
      this.timer = null;
      void this.run();
    }, ms);
  }

  private async run(): Promise<void> {
    const saved = loadSync(this.o.store);
    if (!saved) return;
    if (this.running || !this.o.canSync()) {
      this.pending = true; // resume() picks it up
      return;
    }
    this.running = true;
    this.pending = false;
    const before = this.status_;
    this.set({ state: 'syncing' });
    let outcome: SyncOutcome;
    try {
      outcome = await syncRound(saved.code, this.o.deps);
    } catch {
      outcome = { kind: 'failed' };
    } finally {
      this.running = false;
    }
    // Sync was turned off, or switched to another code, while the round ran.
    if (loadSync(this.o.store)?.code !== saved.code) return;
    this.finish(outcome, before);
  }

  private finish(outcome: SyncOutcome, before: SyncStatus): void {
    const lastAt = before.state === 'synced' ? before.at : before.state === 'waiting' ? before.at : undefined;
    switch (outcome.kind) {
      case 'synced': {
        this.failures = 0;
        const at = this.o.deps.now();
        saveSync(this.o.store, { code: this.code!, lastSyncedAt: at });
        this.set({ state: 'synced', at });
        if (outcome.changed) this.o.onChanged?.();
        if (this.pending) this.schedule(this.o.debounceMs ?? 1500);
        return;
      }
      case 'deferred':
        // Progress changed under the round, or a game started: nothing was lost; go again once it is quiet.
        this.set({ state: 'waiting', why: 'busy', at: lastAt });
        this.pending = true;
        if (this.o.canSync()) this.schedule(this.o.debounceMs ?? 1500);
        return;
      case 'limited':
        this.failures++;
        this.set({ state: 'waiting', why: 'busy', at: lastAt });
        this.retryIn(Math.max(outcome.retryAfterMs, retryDelayMs(this.failures)));
        return;
      case 'offline':
        this.failures++;
        this.set({ state: 'waiting', why: 'offline', at: lastAt });
        this.retryIn(retryDelayMs(this.failures));
        return;
      case 'unavailable':
      case 'busy':
        this.failures++;
        this.set({ state: 'waiting', why: 'busy', at: lastAt });
        this.retryIn(retryDelayMs(this.failures));
        return;
      default:
        // not_found / failed: retrying soon won't help; try again only at the longest wait.
        this.failures = Math.max(this.failures + 1, 6);
        this.set({ state: 'waiting', why: 'problem', at: lastAt });
        this.retryIn(retryDelayMs(this.failures));
    }
  }

  private retryIn(ms: number): void {
    this.pending = true;
    this.schedule(ms);
  }
}
