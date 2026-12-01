// When sync runs (#41). It runs at app start, when a session ends, when the network comes back and
// when someone asks; never during a game, and never more than one at a time. A failed round is
// retried later with a growing wait (and at least the server's Retry-After). Nothing here blocks
// play: callers fire `request()` and forget it.

import { MAX_STORED_WAIT_MS, type SyncDeps, type SyncOutcome, type SyncSettings, clearSync, loadSync, retryDelayMs, saveSync, syncRound } from './syncClient';
import type { KeyValueStore } from './storage';

export type SyncStatus =
  | { state: 'off' }
  /** On, but no round has finished on this device yet. */
  | { state: 'idle' }
  | { state: 'syncing' }
  | { state: 'synced'; at: number }
  /** The last round didn't finish (offline, server busy, ...); another is scheduled. `at` is the last good one. */
  | { state: 'waiting'; why: 'offline' | 'busy' | 'problem' | 'toolarge'; at?: number; /** No request before this (epoch ms). */ retryAt?: number };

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
    case 'waiting': {
      if (s.why === 'toolarge') return 'You have played so much that your progress is now too big to save online. Nothing is lost: it is all safe on this device. Saving online will start again after an update to the app.';
      if (s.why === 'offline') return 'Offline. Your progress is safe on this device, and it will sync when you are back online.';
      const mins = s.retryAt && s.retryAt > now ? Math.ceil((s.retryAt - now) / 60_000) : 0;
      return `Couldn’t sync right now. Your progress is safe on this device. ${mins > 0 ? `Try again in ${mins} minute${mins === 1 ? '' : 's'}.` : 'It will try again soon.'}`;
    }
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

/** A plain reload does not pull again when a round finished this recently. */
export const RECENT_SYNC_MS = 5 * 60_000;

export class SyncManager {
  private status_: SyncStatus;
  private listeners = new Set<(s: SyncStatus) => void>();
  private timer: unknown = null;
  private running = false;
  /** A round was asked for while one ran, or during a game. */
  private pending = false;
  private readonly timers: Timers;

  constructor(private readonly o: SyncManagerOptions) {
    this.timers = o.timers ?? realTimers;
    this.status_ = this.statusOf(loadSync(o.store, o.deps.now()));
  }

  private statusOf(saved: SyncSettings | null): SyncStatus {
    if (!saved) return { state: 'off' };
    if (saved.tooLarge) return { state: 'waiting', why: 'toolarge', at: saved.lastSyncedAt, retryAt: saved.nextAllowedAt };
    return this.waitMs(saved) > 0
      ? { state: 'waiting', why: 'busy', at: saved.lastSyncedAt, retryAt: saved.nextAllowedAt }
      : saved.lastSyncedAt
        ? { state: 'synced', at: saved.lastSyncedAt }
        : { state: 'idle' };
  }

  /**
   * The sync settings changed in storage behind this manager's back (another tab turned sync off, or a restore
   * put them back): follow them. Off stops everything waiting here, so this tab can never run a round for a
   * code the family has turned off elsewhere. (A round already on the wire is checked when it ends and
   * before it applies anything, see `run` and the app's `canApply`.)
   */
  reload(): void {
    const saved = loadSync(this.o.store, this.o.deps.now());
    if (!saved) {
      this.cancel();
      this.pending = false;
      if (this.status_.state !== 'off') this.set({ state: 'off' });
    } else if (this.status_.state === 'off') this.set(this.statusOf(saved));
  }

  get status(): SyncStatus {
    return this.status_;
  }

  /** The code (a secret: show it on the Save screen, never log it), or null when sync is off. */
  get code(): string | null {
    return loadSync(this.o.store, this.o.deps.now())?.code ?? null;
  }

  subscribe(fn: (s: SyncStatus) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(s: SyncStatus): void {
    this.status_ = s;
    for (const fn of this.listeners) fn(s);
  }

  /** Milliseconds until a request is allowed. Read fresh from storage each time, so tabs share one backoff. */
  private waitMs(saved: SyncSettings): number {
    return Math.max(0, (saved.nextAllowedAt ?? 0) - this.o.deps.now());
  }

  /** Remember a code that already works (just created, or just joined) and mark it synced now. */
  enable(code: string): void {
    this.cancel();
    const at = this.o.deps.now();
    saveSync(this.o.store, { code, lastSyncedAt: at });
    this.set({ state: 'synced', at });
  }

  /** Forget the code on this device. Local progress stays; the code keeps working on other devices. */
  disable(): void {
    this.cancel();
    this.pending = false;
    clearSync(this.o.store);
    this.set({ state: 'off' });
  }

  private cancel(): void {
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
  }

  /**
   * Ask for a round. Quick requests collapse into one. Every request first checks the shared backoff
   * (a 429's Retry-After, or the wait after a failure): nothing is sent before it ends, from any tab.
   * 'manual' (Sync now) sends now if allowed, and otherwise says when to try again.
   */
  request(reason: SyncReason): void {
    const saved = loadSync(this.o.store, this.o.deps.now());
    if (!saved) return;
    const wait = this.waitMs(saved);
    if (reason === 'manual') {
      if (wait > 0) {
        this.set(this.statusOf(saved));
        return;
      }
      this.cancel();
      void this.run();
      return;
    }
    // A plain reload does not pull again right after a good round.
    if (reason === 'start' && saved.lastSyncedAt !== undefined && this.o.deps.now() - saved.lastSyncedAt < RECENT_SYNC_MS) return;
    this.pending = true;
    // A retry that is already waiting keeps its time, unless the network just came back.
    if (this.timer !== null && reason !== 'online') return;
    this.schedule(Math.max(wait, reason === 'online' ? 0 : (this.o.debounceMs ?? 1500)));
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
    const saved = loadSync(this.o.store, this.o.deps.now());
    if (!saved) return;
    if (this.running || !this.o.canSync()) {
      this.pending = true; // resume() picks it up
      return;
    }
    // Another tab may have been told to wait since this was scheduled.
    const wait = this.waitMs(saved);
    if (wait > 0) {
      this.pending = true;
      this.set({ state: 'waiting', why: 'busy', at: saved.lastSyncedAt, retryAt: saved.nextAllowedAt });
      this.schedule(wait);
      return;
    }
    this.running = true;
    this.pending = false;
    const before = this.status_;
    this.set({ state: 'syncing' });
    let outcome: SyncOutcome;
    try {
      // Besides the app's own check, this round is only current while sync is still on for the code it started with:
      // turned off, or switched to another code, nothing more is sent to the old one.
      const base = this.o.deps;
      const deps: SyncDeps = { ...base, isCurrent: () => (base.isCurrent?.() ?? true) && loadSync(this.o.store, this.o.deps.now())?.code === saved.code };
      outcome = await syncRound(saved.code, deps);
    } catch {
      outcome = { kind: 'failed' };
    } finally {
      this.running = false;
    }
    // Sync was turned off, or switched to another code, while the round ran.
    if (loadSync(this.o.store, this.o.deps.now())?.code !== saved.code) return;
    this.finish(outcome, before);
  }

  private finish(outcome: SyncOutcome, before: SyncStatus): void {
    const lastAt = before.state === 'synced' ? before.at : before.state === 'waiting' ? before.at : undefined;
    const now = this.o.deps.now();
    const saved = loadSync(this.o.store, this.o.deps.now())!;
    const fail = (why: 'offline' | 'busy' | 'problem', min: number, extraWait = 0): void => {
      const failures = Math.max((saved.failures ?? 0) + 1, min);
      const wait = Math.max(extraWait, retryDelayMs(failures));
      saveSync(this.o.store, { ...saved, nextAllowedAt: now + wait, failures });
      this.set({ state: 'waiting', why, at: lastAt, retryAt: now + wait });
      this.pending = true;
      this.schedule(wait);
    };
    switch (outcome.kind) {
      case 'synced': {
        saveSync(this.o.store, { code: saved.code, lastSyncedAt: now });
        this.set({ state: 'synced', at: now });
        if (outcome.changed) this.o.onChanged?.();
        if (this.pending) this.schedule(this.o.debounceMs ?? 1500);
        return;
      }
      case 'deferred':
        // Progress changed under the round, or a game started: nothing was lost and nothing failed; go again once it is quiet.
        this.set({ state: 'waiting', why: 'busy', at: lastAt });
        this.pending = true;
        if (this.o.canSync()) this.schedule(this.o.debounceMs ?? 1500);
        return;
      case 'too_large': {
        // Retrying cannot help until the app is updated, so no timer: the next session end or app start may try
        // once, but never more than once an hour (the wait is stored, so every tab honors it).
        saveSync(this.o.store, { ...saved, nextAllowedAt: now + MAX_STORED_WAIT_MS, tooLarge: true });
        this.set({ state: 'waiting', why: 'toolarge', at: lastAt, retryAt: now + MAX_STORED_WAIT_MS });
        this.pending = false;
        if (outcome.changed) this.o.onChanged?.();
        return;
      }
      case 'limited':
        return fail('busy', 1, outcome.retryAfterMs);
      case 'offline':
        return fail('offline', 1);
      case 'unavailable':
      case 'busy':
        return fail('busy', 1);
      default:
        // clock / not_found / failed: retrying soon won't help; try again only at the longest wait.
        return fail('problem', 6);
    }
  }
}
