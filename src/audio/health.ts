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

/** The silent probe: a source scheduled on a running context must see the clock move within this much real time (ms). */
export const PROBE_MS = 400;
/** A context younger than this (ms) is not probed: a clock may take a moment to start after the context is made. */
export const YOUNG_MS = 1000;
/** The clock must move at least this much (s) during the probe; a healthy one moves about PROBE_MS / 1000. */
export const PROBE_MIN_ADVANCE = 0.02;
/** After a healthy probe, tap-time probes rest this long (ms). A page being shown always probes. */
export const PROBE_EVERY_MS = 5000;
/** A clock found frozen by a probe is still frozen at a later tap if it has not moved over at least this much real time (ms). */
export const SUSPECT_RECHECK_MS = 100;

export interface Probe {
  /** Context state, page visibility and the page-shown stamp when the probe source started and when it was read. */
  state0: string;
  state1: string;
  visible0: boolean;
  visible1: boolean;
  shownAt0: number;
  shownAt1: number;
  wall0: number;
  wall1: number;
  time0: number;
  time1: number;
}

/**
 * 'frozen' only when the probe source ran the whole interval on a context that was running and visible the whole time and
 * the clock did not move. Anything else that is not a clear success is 'unknown' (never a reason to rebuild).
 */
export function probeVerdict(p: Probe): 'frozen' | 'healthy' | 'unknown' {
  if (p.state0 !== 'running' || p.state1 !== 'running' || !p.visible0 || !p.visible1 || p.shownAt0 !== p.shownAt1) return 'unknown';
  if (p.wall1 - p.wall0 < PROBE_MS) return 'unknown';
  return p.time1 - p.time0 >= PROBE_MIN_ADVANCE ? 'healthy' : 'frozen';
}

/** A tap after a frozen probe: still frozen if the clock has not moved since the probe read it. */
export function stillFrozen(at: { time: number; wall: number }, time: number, now: number): boolean {
  return now - at.wall >= SUSPECT_RECHECK_MS && time - at.time < FROZEN_EPS;
}

/** How long a not-running context is given after resume() was asked, with `streak` rebuilds in a row already. */
export function startWait(streak: number, state: string): number {
  // 'interrupted' right after unlock: one quick rebuild per episode (a call usually interrupts again, so then the long wait).
  if (state === 'interrupted' && streak === 0) return PROBE_MS;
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
