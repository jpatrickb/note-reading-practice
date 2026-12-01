// When is an AudioContext demonstrably broken (so the Synth may rebuild it)? Pure decisions, no browser
// objects: the Synth gathers the facts and acts. The bias is strongly towards "fine": a slow iPad, a page
// just shown, a resume still in flight, a hidden tab and headless/CI browsers must never lead to a rebuild.

/** Gestures that count as user activation on iOS (a pointerdown or touchstart does not). */
export const ACTIVATING_GESTURES: readonly string[] = ['pointerup', 'touchend', 'click'];
/** Never two rebuilds closer than this (ms): the pointerup, touchend and click of one tap are one gesture. */
export const SUSPECT_MS = 400;
/** A first start may take this long (ms) after resume() was asked in an activating gesture (or after the page is shown): a slow iPad needs seconds. */
export const START_WAIT_MS = 5000;
/** Each rebuild in a row doubles the wait (a slow device must not have its start-up restarted), up to this (ms). */
export const WAIT_CAP_MS = 30_000;
/** 'interrupted' (a call, Siri) is waited out for this long (ms) before it counts as stuck. */
export const INTERRUPTED_WAIT_MS = 30_000;
/** A sequence is ended by the wall clock only when the audio clock has not moved for this long (ms). */
export const DEAD_CLOCK_MS = 5000;

/** How long a not-running context is given after resume() was asked, with `streak` rebuilds in a row already. */
export function startWait(streak: number, state: string): number {
  const grown = Math.min(WAIT_CAP_MS, START_WAIT_MS * 2 ** streak);
  return state === 'interrupted' ? Math.max(grown, INTERRUPTED_WAIT_MS) : grown;
}
/** A running context whose clock has not moved over this much real time (ms) is frozen. */
export const FROZEN_MS = 1000;
/** The clock must have moved by at least this (s) to count as moving. */
export const FROZEN_EPS = 0.001;
/** Rebuilds in a row (none proven healthy in between) before backing off... */
export const REBUILD_STREAK = 3;
/** ...for this long (ms). */
export const BACKOFF_MS = 30_000;

export function isActivating(gesture: string | undefined): boolean {
  return gesture !== undefined && ACTIVATING_GESTURES.includes(gesture);
}

export interface Facts {
  state: string;
  /** Wall clock (ms, performance.now). */
  now: number;
  visible: boolean;
  /** When the page last became visible (ms), -Infinity if never since load. */
  shownAt: number;
  /** When the context last changed state (ms), -Infinity if never. */
  changedAt: number;
  /** When resume() was asked inside an activating gesture for the current not-running spell; null if not yet. */
  askedAt: number | null;
  /** Rebuilds in a row without the new context being proven healthy. */
  streak: number;
  /** Since when (wall ms) something has been scheduled to sound without a gap, up to now; null when nothing sounds now. Only then does a standing clock mean anything. */
  soundFrom: number | null;
  /** Audio clock now (s), and the last sample (s of audio clock, ms of wall clock) taken while running. */
  time: number;
  sample: { time: number; at: number } | null;
}

/** 'broken' only when the evidence is clear. */
export function diagnose(f: Facts): 'ok' | 'broken' {
  if (f.state === 'closed') return 'broken';
  if (!f.visible) return 'ok';
  if (f.state === 'running') {
    const s = f.sample;
    if (!s || f.time - s.time >= FROZEN_EPS) return 'ok';
    if (f.soundFrom === null || f.soundFrom > s.at) return 'ok'; // idle, never-played and muted stretches prove nothing
    return f.now - Math.max(s.at, f.shownAt) >= FROZEN_MS ? 'broken' : 'ok';
  }
  if (f.askedAt === null) return 'ok'; // nobody has asked it to run yet
  const since = Math.max(f.askedAt, f.shownAt, f.changedAt);
  return f.now - since >= startWait(f.streak, f.state) ? 'broken' : 'ok';
}

/** May a rebuild happen now? At most REBUILD_STREAK in a row, then one every BACKOFF_MS; never two within SUSPECT_MS. */
export function rebuildAllowed(streak: number, lastAt: number, now: number): boolean {
  if (now - lastAt < SUSPECT_MS) return false;
  return streak < REBUILD_STREAK || now - lastAt >= BACKOFF_MS;
}
