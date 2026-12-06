// What the new home menu may suggest (#136): at most one "Good one to review" and one "Something new".
//
// A suggestion is an outline and a few words, never a reward: following it earns nothing (D12, D14), and
// nothing here reads or writes anything that scores. It only looks at data that already exists (each
// mode's learner model: recall and the time of the last answer), only among games the kid can start now,
// and it is deterministic: the same learner and the same day give the same answer, so the menu never
// flickers between visits. Recall is judged at the START of the local day for that reason (it fades with
// the clock, so judging it "now" would reorder the games minute by minute).

import { type StudentState, dayIndex, isDusty, recall } from './engine';
import { SESSION_LENGTH } from './session';

export interface Suggestable {
  id: string;
  /** Can the kid start it right now (open, and open in the chosen clef)? Only those are ever suggested. */
  playable: boolean;
}

export interface Suggestions {
  /** A game with notes that have faded: a good one to review. */
  review?: string;
  /** A game never tried, or not played for a good while. */
  fresh?: string;
}

/** A game not played for this many days counts as worth trying again. */
export const IDLE_DAYS = 7;
const DAY_MS = 86_400_000;

type Profile = Readonly<Record<string, StudentState | undefined>>;

const answered = (s: StudentState | undefined): number => (s ? Object.values(s.items).reduce((n, it) => n + it.n, 0) : 0);
const lastPlayed = (s: StudentState): number => Math.max(0, ...Object.values(s.items).map((it) => it.last));

/** A first-session player: fewer than one session's worth of answers anywhere. They get "Start here", not suggestions. */
export function isNewPlayer(profile: Profile): boolean {
  return Object.values(profile).reduce((n, s) => n + answered(s), 0) < SESSION_LENGTH;
}

/** Has the kid earned anything yet: at least one note at silver or better, in any game? */
export function hasEarned(profile: Profile): boolean {
  return Object.values(profile).some((s) => s && Object.values(s.items).some((it) => it.best > 0));
}

/** A stable pseudo-random number from the day and a game id, so ties break the same way all day. */
function daily(day: number, id: string): number {
  let h = 2166136261 ^ day;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
}

/** How faded a game's mastered notes are (0 = fresh), and how many have faded enough to need a polish. */
function fading(state: StudentState, at: number): { dusty: number; mean: number } {
  let dusty = 0;
  let sum = 0;
  let n = 0;
  for (const it of Object.values(state.items)) {
    if (it.best === 0) continue;
    n++;
    sum += 1 - recall(it, at);
    if (isDusty(it, at)) dusty++;
  }
  return { dusty, mean: n > 0 ? sum / n : 0 };
}

export function suggest(games: readonly Suggestable[], profile: Profile, now: number): Suggestions {
  if (isNewPlayer(profile)) return {};
  const dayStart = new Date(now).setHours(0, 0, 0, 0);
  const day = dayIndex(now);
  const open = games.filter((g) => g.playable);
  const out: Suggestions = {};

  // Review: the game whose mastered notes have faded most (at least one must have actually faded).
  let best: { id: string; mean: number; tie: number } | null = null;
  for (const g of open) {
    const s = profile[g.id];
    if (!s) continue;
    const f = fading(s, dayStart);
    if (f.dusty === 0) continue;
    const cand = { id: g.id, mean: f.mean, tie: daily(day, g.id) };
    if (!best || cand.mean > best.mean + 1e-9 || (Math.abs(cand.mean - best.mean) <= 1e-9 && cand.tie < best.tie)) best = cand;
  }
  if (best) out.review = best.id;

  // Something new: a game never tried (the day picks which), else the one left alone longest, if that was a while ago.
  const rest = open.filter((g) => g.id !== out.review);
  const never = rest.filter((g) => answered(profile[g.id]) === 0).sort((a, b) => daily(day, a.id) - daily(day, b.id));
  if (never[0]) out.fresh = never[0].id;
  else {
    const idle = rest
      .map((g) => ({ id: g.id, last: lastPlayed(profile[g.id]!) }))
      .filter((g) => dayStart - g.last >= IDLE_DAYS * DAY_MS)
      .sort((a, b) => a.last - b.last || daily(day, a.id) - daily(day, b.id));
    if (idle[0]) out.fresh = idle[0].id;
  }
  return out;
}
