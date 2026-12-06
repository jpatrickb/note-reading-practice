// What happens around the play lock when a session starts (#154). The one rule: the lock must never stop a child
// from playing. It fails open. A window starts playing at once (the lock is requested as the screen opens); only a
// clear "busy" answer turns into the question "Play here instead?", and answering yes starts the session here after
// at most `graceMs`, whatever the browser did with the takeover (granted, refused, failed, never answered). The merge
// in profileStore.ts is the safety net for the rare case where two windows then both play.

import type { PlayLock } from './playLock';

export interface GateHooks {
  /** Another window is playing: show the choice. `takeOver` is yes, `decline` is no. */
  ask(takeOver: () => void, decline: () => void): void;
  /** Start the session here (after a takeover, or a takeover that did not answer in time). */
  start(): void;
  /** Leave the play screen (another window is playing and nothing has started here yet). */
  leave(): void;
}

export interface GateTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** How long a lock request may take before play goes on without it. */
export const GRACE_MS = 1000;

export class PlayGate {
  /** This start has gone ahead without the lock (it failed, was slow, or was taken over by choice): never ask again for it. */
  private waived = false;
  private asking = false;
  private taking = false;
  /** Bumped on every enter and exit, so an answer that arrives for an older start is ignored. */
  private epoch = 0;

  constructor(
    private readonly lock: PlayLock,
    private readonly timers: GateTimers,
    private readonly hooks: GateHooks,
    private readonly graceMs = GRACE_MS,
  ) {}

  /** A play screen opened (the session has begun). */
  enter(): void {
    if (this.waived || this.lock.held) return;
    // A second start while the question is open (a script, a screen reader reaching behind the modal): never two games, and
    // never a play screen left standing without the lock after "Not now".
    // (After the screen being opened has finished opening: leaving from inside its own opening would be overwritten by it.)
    if (this.asking || this.taking) return void Promise.resolve().then(() => this.hooks.leave());
    const epoch = this.epoch;
    let settled = false;
    const timer = this.timers.setTimeout(() => {
      if (settled) return;
      settled = true;
      if (epoch === this.epoch) this.waived = true; // no answer in time: play on
    }, this.graceMs);
    const done = (r: 'got' | 'busy' | 'error'): void => {
      if (settled || epoch !== this.epoch) return;
      settled = true;
      this.timers.clearTimeout(timer);
      if (r === 'busy') this.ask();
      else if (r === 'error') this.waived = true;
    };
    this.lock.acquire().then(done, () => done('error'));
  }

  /** The play screens closed: the lock is let go and the next start begins fresh. */
  exit(): void {
    this.epoch++;
    this.waived = false;
    this.lock.release();
  }

  private ask(): void {
    this.asking = true;
    this.hooks.leave();
    this.hooks.ask(
      () => this.takeOver(),
      () => (this.asking = false),
    );
  }

  private takeOver(): void {
    if (!this.asking || this.taking) return; // a second tap on yes is the same yes
    this.taking = true;
    let finished = false;
    const finish = (): void => {
      if (finished) return;
      finished = true;
      this.timers.clearTimeout(timer);
      this.asking = false;
      this.taking = false;
      this.waived = true; // whatever the takeover did, this start goes ahead and is not asked about again
      this.hooks.start();
    };
    const timer = this.timers.setTimeout(finish, this.graceMs);
    this.lock.acquire(true).then(finish, finish);
  }
}
