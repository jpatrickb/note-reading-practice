// Adaptive learner model (runs entirely in the browser).
//
// Per item we keep an Elo-style recall estimate (a logit) that decays with time, plus a
// "stability" that grows only with *spaced* successful reviews. Item selection aims for ~80%
// predicted success. Rewards come only from changes in mastery (decision D12):
//   silver = recalled reliably and fluently (speed judged against the kid's OWN baseline)
//   gold   = still silver on a later day (retention, not cramming)
//   polish = a gold/silver note that had faded is fresh again (rewards spaced review)
//
// Anti-gaming (decision D10): no speed limits or guess detection. A wrong answer moves the
// estimate more than a right one, so random guessing drives mastery DOWN.
//
// New items unlock as fast as the evidence justifies (the "fast track", see PACING): a kid who
// shows they already know the material flies through it, a kid who is learning keeps the steady
// one-at-a-time pace, and every shortcut needs a run of correct answers, so guessing gains nothing.
//
// The engine is shared by every game mode. A mode supplies an ItemSet (its items, teaching order
// per unlock lane, and the answer for each item: a letter, a key, "step"/"skip"… any string) and
// gets a bound engine from `createEngine(set)`. Each mode keeps its own StudentState, so speed
// baselines and confusions never mix across modes. Answers are graded by `engine.grade` (see
// `session.submit`), never by the mode. The Name It bindings (`newStudent`, `recordAnswer`, …) are
// exported at the bottom for existing callers.

import type { ItemSet, PracticeItem } from './itemset';
import { NAME_IT } from './items';
import type { Letter } from './music';

export type Outcome = 'correct' | 'wrong' | 'idk';
export type Level = 'locked' | 'learning' | 'silver' | 'gold';

export interface ItemState {
  unlocked: boolean;
  /** Recall logit as of `last`. */
  m: number;
  /** Stability in hours: how slowly this item is forgotten. */
  s: number;
  n: number;
  c: number;
  /** Epoch ms of the last answer, 0 = never. */
  last: number;
  /** EMA of correct response times in ms, 0 = none yet. */
  rt: number;
  /** Best level reached: 0 none, 1 silver, 2 gold. Never decreases. */
  best: 0 | 1 | 2;
  /** Day index on which silver was first reached, -1 = not yet. */
  silverDay: number;
}

export interface ErrorRecord {
  itemId: string;
  /** What the kid answered (any mode's answer type, stored as its string). */
  answer: string;
  at: number;
}

export interface StudentState {
  version: 1;
  items: Record<string, ItemState>;
  /** The kid's own typical response time (ms), 0 = unknown. */
  rtBaseline: number;
  /** Confusion matrix: `${itemId}>${answer}` → count (the format is the same for every mode). */
  confusions: Record<string, number>;
  recentErrors: ErrorRecord[];
  /** Day indices with any practice (most recent last, trimmed). */
  practiceDays: number[];
  /** lessonId → epoch ms last shown. */
  lessonsSeen: Record<string, number>;
  /**
   * Unlock lane → correct answers in a row (reset by a miss or "?"). Drives the fast track.
   * Saved with the state, so a run carries over to the next day (a day off doesn't end it; a miss
   * does). Optional (older saves lack it) and not in the progress code.
   */
  runs?: Record<string, number>;
}

export type MasteryEvent =
  | { kind: 'unlocked'; itemId: string }
  | { kind: 'silver'; itemId: string }
  | { kind: 'gold'; itemId: string }
  | { kind: 'polished'; itemId: string };

export const PARAMS = {
  targetP: 0.8,
  initialS: 6,
  maxS: 24 * 180,
  kCorrect: 1.4,
  kWrong: 2.0,
  kIdk: 1.0,
  silverP: 0.85,
  silverMinCorrect: 3,
  fluentRatio: 1.6,
  dustyP: 0.6,
  unlockP: 0.7,
  /** Unlocked notes allowed to still be weak when a new one unlocks: 1 per this many. */
  weakAllowancePer: 8,
  initialUnlock: 3,
  defaultBaseline: 3500,
  rtCap: 20000,
  maxErrors: 20,
  maxPracticeDays: 21,
} as const;

/**
 * How fast new items open (the "fast track"). Progress should be as fast as the evidence
 * justifies: a kid who already knows the material flies; a kid who is learning keeps the
 * comfortable one-at-a-time pace; guessing earns nothing (a lucky guess is 1 in 7, so every
 * shortcut needs a run of correct answers first).
 *
 *  1. First-try credit: a correct, fluent answer the very first time an item is seen, during a run
 *     of correct answers, is evidence the kid knew it already. The item jumps to `firstTryP` with
 *     `firstTryS` hours of stability, so it counts as solid after one sighting.
 *  2. Transfer: a newly opened item starts as well-known as the items of the same skill the kid
 *     has already answered (shrunk toward 50/50 by `transferK0` pseudo-items); never lower than a
 *     brand-new item.
 *  3. Cruising: on a run of `cruiseRun` correct answers, an unseen item the model already expects
 *     the kid to know (prior >= unlockP, via transfer) doesn't hold up unlocking, so a whole rung
 *     can open at once ("test out by performance"). One miss ends the run and pauses this.
 *
 * Weak items still block unlocking (decision D34), and never more than `maxWeak` of them.
 */
export interface Pacing {
  /** Recall after first-try credit (0 = off). */
  firstTryP: number;
  /** Stability (hours) after first-try credit. */
  firstTryS: number;
  /** Correct answers in a row needed BEFORE a first try for it to earn credit. */
  firstTryRun: number;
  /** Pseudo-items at 50% mixed into the transfer prior (Infinity = no transfer). */
  transferK0: number;
  /** Correct answers in a row to be cruising (Infinity = never). */
  cruiseRun: number;
  /** An open item must have been answered this many times to count as solid (first-try credit: once). */
  minSeen: number;
  /** Cap on weak open items when unlocking (on top of 1 per `weakAllowancePer`). */
  maxWeak: number;
  /** Most items opened by one answer. */
  maxUnlocks: number;
  /** A correct answer after a break counts at least as much as with no break (see applyAnswer). */
  gapFloor: boolean;
  /**
   * An item that has faded below this (with time, not misses) counts as weak. At unlockP, any
   * fading blocks; at dustyP, only an item that needs a polish does.
   */
  fadeP: number;
  /**
   * When the kid is cruising, brand-new items the model can't vouch for yet (no transfer) are this
   * many times likelier to be asked: they're what holds up the next unlock.
   */
  cruiseNewBoost: number;
  /**
   * Silver needs this many correct answers if the item was never missed and the kid is on a run of
   * at least `cleanRun` correct answers in the lane, counting this one (else silverMinCorrect).
   */
  cleanMinCorrect: number;
  cleanRun: number;
  /**
   * Near the end of a session that has gone (almost) perfectly but earned no silver yet, revisit
   * already-correct items (#147): a fast learner's batch unlock spreads the questions over many items,
   * so none was asked twice, and silver needs repeated evidence (D66). Needs a session accuracy of
   * `REVISIT_ACCURACY` over at least `REVISIT_MIN` answers, which a guesser never reaches.
   */
  revisitNearEnd: boolean;
}

/** A session must be this accurate, over at least REVISIT_MIN answers, before its last questions revisit correct items. */
export const REVISIT_ACCURACY = 0.85;
export const REVISIT_MIN = 10;

export const PACING: Pacing = {
  firstTryP: 0.9,
  firstTryS: 72,
  firstTryRun: 2,
  transferK0: 1.5,
  cruiseRun: 4,
  minSeen: 2,
  maxWeak: 2,
  maxUnlocks: 3,
  gapFloor: true,
  fadeP: PARAMS.dustyP,
  cruiseNewBoost: 12,
  cleanMinCorrect: 2,
  cleanRun: 3,
  revisitNearEnd: true,
};

/** The original pacing (one item at a time, each seen twice). Kept for comparisons in tests. */
export const STRICT_PACING: Pacing = {
  firstTryP: 0,
  firstTryS: 0,
  firstTryRun: Infinity,
  transferK0: Infinity,
  cruiseRun: Infinity,
  minSeen: 2,
  maxWeak: Infinity,
  maxUnlocks: 1,
  gapFloor: false,
  fadeP: PARAMS.unlockP,
  cruiseNewBoost: 1,
  cleanMinCorrect: 3,
  cleanRun: Infinity,
  revisitNearEnd: false,
};

const HOUR = 3_600_000;

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const logit = (p: number) => {
  const q = Math.min(0.999, Math.max(0.001, p));
  return Math.log(q / (1 - q));
};
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Local calendar day index (days since epoch in the device's timezone). */
export function dayIndex(now: number): number {
  return Math.floor((now - new Date(now).getTimezoneOffset() * 60_000) / 86_400_000);
}

function freshItem(): ItemState {
  return { unlocked: false, m: 0, s: PARAMS.initialS, n: 0, c: 0, last: 0, rt: 0, best: 0, silverDay: -1 };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const YEAR_MS = 366 * 86_400_000;

/**
 * A saved item with every field present, well-typed and in range. A field that is missing or the
 * wrong type takes the fresh value; one that is a number but out of range is clamped, so corrupted
 * data can never take away a medal (`best` 3 is gold, not none) or poison the model with an
 * absurd value. Healthy values are never touched.
 */
function repairItem(saved: unknown, fresh: ItemState): ItemState {
  if (!isObject(saved)) return fresh;
  const item = saved as Record<string, unknown>;
  for (const key of Object.keys(fresh) as (keyof ItemState)[]) {
    const v = item[key];
    const ok = key === 'unlocked' ? typeof v === 'boolean' : isNumber(v);
    if (!ok) item[key] = fresh[key];
  }
  const it = item as unknown as ItemState;
  it.m = clamp(it.m, -6, 6);
  it.s = clamp(it.s, 1, PARAMS.maxS);
  it.n = Math.max(0, it.n);
  it.c = clamp(it.c, 0, it.n);
  it.rt = Math.max(0, it.rt);
  it.last = clamp(it.last, 0, Date.now() + YEAR_MS);
  it.best = clamp(Math.round(it.best), 0, 2) as 0 | 1 | 2;
  it.silverDay = Math.max(-1, it.silverDay);
  return it;
}

/** Keep the entries of a record that satisfy `ok`, in place; a non-record becomes empty. */
function repairRecord<T>(saved: unknown, ok: (v: unknown) => v is T): Record<string, T> {
  if (!isObject(saved)) return {};
  for (const key of Object.keys(saved)) if (!ok(saved[key])) delete saved[key];
  return saved as Record<string, T>;
}

/**
 * Make a saved state safe to play (issue #72): every top-level field and every item field exists
 * with the right type, taking the fresh learner's value for anything missing or malformed (an older
 * build, a partial write, a hand edit). Fields that are fine are left exactly as they are, so a
 * healthy state is unchanged. Mutates and returns `state`.
 */
function repairState(state: StudentState, fresh: StudentState, items: readonly PracticeItem[]): StudentState {
  const s = state as unknown as Record<string, unknown>;
  s.version = 1;
  if (!isObject(s.items)) s.items = {};
  const saved = s.items as Record<string, unknown>;
  const known = new Set(items.map((i) => i.id));
  for (const { id } of items) saved[id] = repairItem(saved[id], fresh.items[id]!);
  if (!isNumber(s.rtBaseline) || s.rtBaseline < 0) s.rtBaseline = fresh.rtBaseline;
  s.confusions = repairRecord(s.confusions, isNumber);
  s.lessonsSeen = repairRecord(s.lessonsSeen, isNumber);
  s.practiceDays = Array.isArray(s.practiceDays) ? s.practiceDays.filter(isNumber).slice(-PARAMS.maxPracticeDays) : [];
  s.recentErrors = Array.isArray(s.recentErrors)
    ? s.recentErrors.filter((e): e is ErrorRecord => isObject(e) && typeof e.itemId === 'string' && known.has(e.itemId) && typeof e.answer === 'string' && isNumber(e.at)).slice(-PARAMS.maxErrors)
    : [];
  // `runs` is optional (older saves lack it): keep what is sound, drop what is not.
  if (s.runs !== undefined) s.runs = repairRecord(s.runs, isNumber);
  return state;
}

export function recall(it: ItemState, now: number): number {
  if (it.last === 0) return sigmoid(it.m);
  const elapsedH = Math.max(0, now - it.last) / HOUR;
  return sigmoid(it.m - Math.log2(1 + elapsedH / it.s));
}

function baseline(state: StudentState): number {
  return state.rtBaseline || PARAMS.defaultBaseline;
}

/** 1 for a fluent answer; slower than the kid's own norm counts a bit less (never below 0.6). */
export function fluency(rtMs: number, baselineMs: number): number {
  const ratio = rtMs / baselineMs;
  if (ratio <= PARAMS.fluentRatio) return 1;
  return Math.max(0.6, 1 - (ratio - PARAMS.fluentRatio) * 0.15);
}

function meetsSilver(it: ItemState, state: StudentState, pacing: Pacing, run: number): boolean {
  // Never missed, during a run, counts as reliable sooner: `cleanMinCorrect` answers will do.
  const clean = it.c === it.n && run >= pacing.cleanRun;
  const minCorrect = clean ? Math.min(pacing.cleanMinCorrect, PARAMS.silverMinCorrect) : PARAMS.silverMinCorrect;
  return (
    sigmoid(it.m) >= PARAMS.silverP &&
    it.c >= minCorrect &&
    it.rt > 0 &&
    it.rt <= PARAMS.fluentRatio * baseline(state)
  );
}

/** An answer without its input-style prefix ('pad:Db' -> 'Db'); anything else is returned as it is. */
export const stripStyle = (answer: string): string => answer.replace(/^(?:pad|keys):/, '');

export function level(it: ItemState): Level {
  if (!it.unlocked) return 'locked';
  return it.best === 2 ? 'gold' : it.best === 1 ? 'silver' : 'learning';
}

/** A mastered note that has faded and could use a polish. */
export function isDusty(it: ItemState, now: number): boolean {
  return it.best > 0 && recall(it, now) < PARAMS.dustyP;
}

export interface AnswerResult {
  correct: boolean;
  events: MasteryEvent[];
}

/** Update one item's learner model for an answer and return any reward events (no unlocking). */
function applyAnswer(
  state: StudentState,
  itemId: string,
  outcome: Outcome,
  answer: string | null,
  rtMs: number,
  now: number,
  pacing: Pacing,
  /** Correct answers in a row in this lane, counting this answer. */
  run: number,
): MasteryEvent[] {
  const it = state.items[itemId];
  if (!it) throw new Error(`Unknown item: ${itemId}`);
  const events: MasteryEvent[] = [];
  const wasDusty = isDusty(it, now);
  const p = recall(it, now);
  const rt = Math.min(Math.max(rtMs, 0), PARAMS.rtCap);
  const elapsedH = it.last === 0 ? 0 : Math.max(0, now - it.last) / HOUR;
  const today = dayIndex(now);

  if (outcome === 'correct') {
    const y = fluency(rt, baseline(state));
    let m = logit(p) + PARAMS.kCorrect * (y - p);
    // Remembering after a break never counts for less than answering with no break at all.
    if (pacing.gapFloor && it.last > 0) m = Math.max(m, it.m + PARAMS.kCorrect * (y - sigmoid(it.m)));
    it.m = clamp(m, -6, 6);
    // Stability grows in proportion to how spaced the review was: cramming barely helps.
    it.s = Math.min(PARAMS.maxS, it.s * (1 + 1.2 * Math.min(1, elapsedH / it.s)));
    it.c++;
    it.rt = it.rt === 0 ? rt : it.rt * 0.7 + rt * 0.3;
    state.rtBaseline = state.rtBaseline === 0 ? rt : state.rtBaseline * 0.9 + rt * 0.1;
  } else {
    const k = outcome === 'wrong' ? PARAMS.kWrong : PARAMS.kIdk;
    it.m = clamp(logit(p) - k * p, -6, 6);
    it.s = Math.max(2, it.s * (outcome === 'wrong' ? 0.6 : 0.8));
    if (outcome === 'wrong' && answer) {
      // Records keep the answer itself ('A', not 'pad:A' or 'keys:A'): the input style is not part of the
      // mistake, and it keeps keys and saves consistent with those from before the accidental inputs.
      const said = stripStyle(answer);
      const key = `${itemId}>${said}`;
      state.confusions[key] = (state.confusions[key] ?? 0) + 1;
      state.recentErrors.push({ itemId, answer: said, at: now });
      if (state.recentErrors.length > PARAMS.maxErrors) state.recentErrors.shift();
    }
  }
  it.n++;
  it.last = now;
  if (state.practiceDays.at(-1) !== today) {
    state.practiceDays.push(today);
    if (state.practiceDays.length > PARAMS.maxPracticeDays) state.practiceDays.shift();
  }

  if (outcome === 'correct' && meetsSilver(it, state, pacing, run)) {
    if (it.best === 0) {
      it.best = 1;
      it.silverDay = today;
      events.push({ kind: 'silver', itemId });
    } else if (it.best === 1 && today > it.silverDay) {
      it.best = 2;
      events.push({ kind: 'gold', itemId });
    }
  }
  if (wasDusty && !isDusty(it, now) && !events.some((e) => e.kind === 'gold')) {
    events.push({ kind: 'polished', itemId });
  }
  return events;
}

export type Rng = () => number;

export interface RecentAnswer {
  itemId: string;
  correct: boolean;
}

/**
 * The adaptive engine bound to one mode's item set. `A` is the mode's answer type; a bare `Engine`
 * is an engine of any mode (what lists of modes and the codec hold), and `createEngine` infers the
 * exact type (Letter for Name It and Letter Math).
 */
export interface Engine<I extends PracticeItem = PracticeItem, A extends string = string> {
  readonly set: ItemSet<I, A>;
  /** A brand-new learner: the first few items of each lane are open. */
  newStudent(): StudentState;
  /** Fill in any items missing from an older saved state. */
  normalize(state: StudentState): StudentState;
  /** The answer an item is taught with (also its answer key for the "not twice in a row" rule). */
  answerOf(itemId: string): A;
  /** Is `answer` right for this item? (More than one answer can be valid; see ItemSet.isCorrect.) */
  isCorrect(itemId: string, answer: A): boolean;
  /** Grade an answer (null = "?"): `isCorrect`, which defaults to `answer === answerOf`. */
  grade(itemId: string, answer: A | null): Outcome;
  /**
   * Update the learner model. `outcome` must come from `grade` (which `session.submit` calls): modes
   * never decide or pass an outcome themselves, so every mode is scored the same way.
   */
  recordAnswer(
    state: StudentState,
    itemId: string,
    outcome: Outcome,
    answer: A | null,
    rtMs: number,
    now: number,
  ): AnswerResult;
  /**
   * placement.ts ONLY (modes must use `session.submit`). Throws unless the item has never been
   * answered: placement never repeats an item, and repeated calls would pre-train an item so the
   * next real answer earned silver at once. Record an answer given in the placement round: the item's learner model,
   * speed baseline and confusions update as for any answer, but it is evidence about where the kid
   * is, not play. It never earns silver, gold or polish (decision D12), never touches the lane's
   * run of correct answers, and never unlocks or earns first-try credit: the fast track starts
   * from zero after placement, so nothing is counted twice.
   */
  recordPlacementAnswer(state: StudentState, itemId: string, outcome: Outcome, answer: A | null, rtMs: number, now: number): void;
  maybeUnlock(state: StudentState, group: string, now: number): string | null;
  selectItem(
    state: StudentState,
    groups: readonly string[],
    now: number,
    rng: Rng,
    recent?: RecentAnswer[],
    mode?: 'normal' | 'finish' | 'revisit',
  ): string;
}

export function createEngine<I extends PracticeItem, A extends string = Letter>(
  set: ItemSet<I, A>,
  pacing: Pacing = { ...PACING, ...set.pacing },
): Engine<I, A> {
  const initialUnlock = set.initialUnlock ?? PARAMS.initialUnlock;
  const answerOf = (itemId: string) => set.answerOf(set.get(itemId));
  const isCorrect = (itemId: string, answer: A) => {
    const item = set.get(itemId);
    return set.isCorrect ? set.isCorrect(item, answer) : answer === set.answerOf(item);
  };
  const grade = (itemId: string, answer: A | null): Outcome =>
    answer === null ? 'idk' : isCorrect(itemId, answer) ? 'correct' : 'wrong';
  const retired = new Set(set.retired.map((i) => i.id));
  const skillOf = (item: I) => set.skillOf?.(item) ?? item.id;

  function newStudent(): StudentState {
    const items: Record<string, ItemState> = {};
    for (const item of set.items) items[item.id] = freshItem();
    for (const [name, lane] of Object.entries(set.groups)) {
      for (const item of lane.slice(0, set.laneInitialUnlock?.[name] ?? initialUnlock)) items[item.id]!.unlocked = true;
    }
    return { version: 1, items, rtBaseline: 0, confusions: {}, recentErrors: [], practiceDays: [], lessonsSeen: {} };
  }

  function normalize(state: StudentState): StudentState {
    return repairState(state, newStudent(), set.items);
  }

  /**
   * Transfer: how well the kid is expected to know `item` before seeing it, from the items of the
   * same skill they have answered, shrunk toward 50/50.
   */
  function transferPrior(state: StudentState, item: I, now: number): number {
    const skill = skillOf(item);
    const seen = set.items.filter((i) => i !== item && skillOf(i) === skill && state.items[i.id]!.n > 0);
    // A sibling the kid had to drill (misses along the way) predicts less than one known cold.
    const sum = seen.reduce((a, i) => {
      const it = state.items[i.id]!;
      return a + Math.min(recall(it, now), it.c / it.n);
    }, 0);
    return (sum + 0.5 * pacing.transferK0) / (seen.length + pacing.transferK0);
  }

  /**
   * Unlock the next item in a lane once the items already open are solid: each answered at least
   * `minSeen` times with recall >= unlockP. Larger sets may carry 1 weak item per
   * `weakAllowancePer` (at most `maxWeak`), so one stubborn item can't block progress forever, but
   * weak items never pile up (decision D34). While cruising, an unseen item the model already
   * expects the kid to know doesn't count as weak (see PACING).
   */
  function maybeUnlock(state: StudentState, group: string, now: number): string | null {
    const items = set.groups[group] ?? [];
    const open = items.filter((i) => state.items[i.id]!.unlocked);
    const next = items.find((i) => !state.items[i.id]!.unlocked);
    if (!next || set.canUnlock?.(next, state) === false) return null;
    const cruising = (state.runs?.[group] ?? 0) >= pacing.cruiseRun;
    const weak = open.filter((i) => {
      const it = state.items[i.id]!;
      if (sigmoid(it.m) < PARAMS.unlockP || recall(it, now) < pacing.fadeP) return true;
      // An item that earned first-try credit is solid after one answer (it.s only reaches
      // firstTryS after a single answer through that credit).
      const credited = it.n === 1 && it.c === 1 && pacing.firstTryS > 0 && it.s >= pacing.firstTryS;
      return it.n < pacing.minSeen && !credited && !(it.n === 0 && cruising);
    });
    if (weak.length > Math.min(pacing.maxWeak, Math.floor(open.length / PARAMS.weakAllowancePer))) return null;
    // A bundle (ItemSet.bundleOf) opens whole: its adjacent siblings open with it.
    const bundle = set.bundleOf?.(next);
    const opening = [next];
    if (bundle !== undefined) {
      for (let k = items.indexOf(next) + 1; k < items.length && set.bundleOf!(items[k]!) === bundle; k++) opening.push(items[k]!);
    }
    for (const o of opening) {
      const oi = state.items[o.id]!;
      oi.unlocked = true;
      if (oi.n === 0 && Number.isFinite(pacing.transferK0)) {
        oi.m = Math.max(oi.m, logit(transferPrior(state, o, now)));
      }
    }
    return next.id;
  }

  function recordAnswer(
    state: StudentState,
    itemId: string,
    outcome: Outcome,
    answer: A | null,
    rtMs: number,
    now: number,
  ): AnswerResult {
    rtMs /= Math.max(1, set.rtUnits?.(set.get(itemId)) ?? 1);
    const group = set.groupOf(set.get(itemId));
    const it = state.items[itemId];
    const runBefore = state.runs?.[group] ?? 0;
    const firstTry = it?.n === 0;
    const fluent = fluency(Math.min(Math.max(rtMs, 0), PARAMS.rtCap), baseline(state)) === 1;
    const run = outcome === 'correct' ? runBefore + 1 : 0;
    const events = applyAnswer(state, itemId, outcome, answer, rtMs, now, pacing, run);
    state.runs = { ...state.runs, [group]: run };
    // First-try credit: known before we ever asked (see PACING).
    if (firstTry && outcome === 'correct' && fluent && runBefore >= pacing.firstTryRun) {
      it!.m = Math.max(it!.m, logit(pacing.firstTryP));
      it!.s = Math.max(it!.s, pacing.firstTryS);
    }
    for (let k = 0; k < pacing.maxUnlocks; k++) {
      const unlocked = maybeUnlock(state, group, now);
      if (!unlocked) break;
      events.push({ kind: 'unlocked', itemId: unlocked });
    }
    return { correct: outcome === 'correct', events };
  }

  function recordPlacementAnswer(
    state: StudentState,
    itemId: string,
    outcome: Outcome,
    answer: A | null,
    rtMs: number,
    now: number,
  ): void {
    const it = state.items[itemId];
    if (!it) throw new Error(`Unknown item: ${itemId}`);
    if (it.n !== 0) throw new Error('recordPlacementAnswer is for the first sighting of an item (placement only)');
    const { best, silverDay } = it;
    // run 0: no "clean" early silver; the rest of the model update is the normal one.
    applyAnswer(state, itemId, outcome, answer, rtMs, now, pacing, 0);
    it.best = best;
    it.silverDay = silverDay;
  }

  /**
   * Choose the next item (decision D34).
   *
   * 'normal': weight each item by how much it NEEDS practice (1 - recall), with a floor so known
   * items still come back for review, and a bonus for brand-new and faded items. Weak items are
   * never abandoned. A controller keeps the kid's actual success near the target: on a rough patch
   * it leans on items they know; when they're cruising it leans on harder ones. Repeating the
   * previous answer is discouraged so one button can't carry a streak. With several lanes
   * (e.g. both clefs), attention is split by lane first (weaker lane gets more), so a lane with
   * fewer unlocked items isn't crowded out.
   *
   * 'finish': easy wins so the session ends on a success (peak-end rule).
   *
   * 'revisit': 'finish', but among the open items that have never been missed, are not yet silver and
   * have been answered at least once (one more correct answer can earn the silver); with none, plain
   * 'finish'. Session.ts asks for it only near the end of a near-perfect session with no silver yet, and
   * only when `pacing.revisitNearEnd` is on (else it is 'finish').
   */
  function selectItem(
    state: StudentState,
    groups: readonly string[],
    now: number,
    rng: Rng,
    recent: RecentAnswer[] = [],
    mode: 'normal' | 'finish' | 'revisit' = 'normal',
  ): string {
    if (mode === 'revisit' && !pacing.revisitNearEnd) mode = 'finish';
    const open = () => set.items.filter((i) => !retired.has(i.id) && groups.includes(set.groupOf(i)) && state.items[i.id]!.unlocked);
    let candidates = open();
    if (candidates.length === 0 && set.retired.some((i) => groups.includes(set.groupOf(i)) && state.items[i.id]!.unlocked)) {
      // A malformed or old save can have only retired items open (nothing else is a bug, below): re-open the first live item of each lane.
      for (const g of groups) {
        const first = (set.groups[g] ?? [])[0];
        if (first) state.items[first.id]!.unlocked = true;
      }
      candidates = open();
    }
    if (candidates.length === 0) throw new Error('No unlocked items for these groups');
    if (mode === 'revisit') {
      const due = candidates.filter((i) => {
        const it = state.items[i.id]!;
        return it.best === 0 && it.n > 0 && it.c === it.n;
      });
      // Fresh evidence only: never the item just asked.
      const fresh = due.filter((i) => i.id !== recent.at(-1)?.itemId);
      if (fresh.length > 0) candidates = fresh;
      mode = 'finish';
    }
    const avoid = recent.slice(-2).map((r) => r.itemId);
    if (candidates.length > avoid.length + 1) candidates = candidates.filter((i) => !avoid.includes(i.id));

    const window = recent.slice(-6);
    const accuracy = window.length >= 3 ? window.filter((r) => r.correct).length / window.length : PARAMS.targetP;
    const prevAnswer = recent.length ? answerOf(recent.at(-1)!.itemId) : null;

    const scored = candidates.map((i) => {
      const it = state.items[i.id]!;
      const p = recall(it, now);
      let w: number;
      if (mode === 'finish') {
        w = p ** 4 + 0.01;
      } else {
        w = 0.12 + (1 - p);
        if (it.n === 0) w += 0.5;
        if (isDusty(it, now)) w += 0.3;
        if (accuracy < PARAMS.targetP - 0.15) w *= 0.2 + p;
        else if (accuracy > PARAMS.targetP + 0.1) {
          // Cruising: lean on harder items, above all new ones nothing vouches for yet.
          w *= 0.2 + (1 - p);
          if (it.n === 0 && p < PARAMS.unlockP) w *= pacing.cruiseNewBoost;
        }
      }
      if (set.answerOf(i) === prevAnswer) w *= 0.15;
      return { id: i.id, group: set.groupOf(i), p, w };
    });

    // With several lanes, split attention by lane first so the lane with more unlocked items
    // doesn't crowd out the other; the weaker lane gets the bigger share.
    if (mode === 'normal' && groups.length > 1) {
      for (const group of groups) {
        const mine = scored.filter((x) => x.group === group);
        if (mine.length === 0) continue;
        const sum = mine.reduce((a, x) => a + x.w, 0);
        const need = mine.reduce((a, x) => a + (1 - x.p), 0) / mine.length;
        for (const x of mine) x.w = (x.w / sum) * (0.3 + need);
      }
    }
    const total = scored.reduce((a, b) => a + b.w, 0);
    let r = rng() * total;
    for (const s of scored) {
      r -= s.w;
      if (r <= 0) return s.id;
    }
    return scored.at(-1)!.id;
  }

  return { set, newStudent, normalize, answerOf, isCorrect, grade, recordAnswer, recordPlacementAnswer, maybeUnlock, selectItem };
}

/** Days practiced in the current Monday-start week, across one or more modes' learner models. */
export function daysThisWeek(states: StudentState | readonly StudentState[], now: number): number {
  const today = dayIndex(now);
  // Day 0 (1970-01-01) was a Thursday; shift so weeks start on Monday.
  const weekStart = today - ((today + 3) % 7);
  const days = new Set((Array.isArray(states) ? states : [states]).flatMap((s: StudentState) => s.practiceDays));
  return [...days].filter((d) => d >= weekStart && d <= today).length;
}

export const WEEKLY_GOAL = 4;

// ───────────── Name It bindings (the original mode; kept for existing callers) ─────────────

export const nameEngine = createEngine(NAME_IT);
export const { newStudent, normalize, recordAnswer, maybeUnlock, selectItem } = nameEngine;
