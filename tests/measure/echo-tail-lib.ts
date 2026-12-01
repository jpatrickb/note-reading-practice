// #171: shared harness for measuring Echo's slow tail (the last of the original 40 questions). Nothing here changes src/:
// every "option" is an engine built with the real createEngine over the real Echo items, plus a small wrapper or a
// temporary PARAMS override (restored after each run), so the numbers are the engine's own, not a re-implementation.
import { type Engine, PARAMS, type Pacing, type StudentState, createEngine, level } from '../../src/core/engine';
import { CANONICAL_ORDER, ECHO, ECHO_RANGE, type EchoItem, ORIGINAL_COUNT, RUNG_SEMITONES, RUNG_STEPS, echoItem, stageOf } from '../../src/core/echo';
import { defineItemSet } from '../../src/core/itemset';
import { diatonic, fromDiatonic, midi, noteId, parseNote } from '../../src/core/music';
import { SESSION_LENGTH, type SessionMode, isFinished, nextQuestion, startSession, submit } from '../../src/core/session';
import { pianoKeys } from '../../src/ui/piano';
import { HOUR, T0, seededRng } from '../helpers';

type Rng = () => number;
const KEYS = pianoKeys(ECHO_RANGE.low, ECHO_RANGE.high);
const KEY_IDS = KEYS.map((k) => k.id);
const pick = <T,>(xs: readonly T[], rng: Rng): T => xs[Math.floor(rng() * xs.length)]!;
const solid = (state: StudentState, id: string) => ['silver', 'gold'].includes(level(state.items[id]!));

// ───────────────────────── variants (the options) ─────────────────────────

export interface Variant {
  name: string;
  /** Temporary overrides of PARAMS (restored after the run). */
  params?: Record<string, number>;
  pacing?: Partial<Pacing>;
  /** Use only the first N canonical items (scaling experiment). */
  itemCount?: number;
  initialUnlock?: number;
  /** Later stages open when this many of the original 40 are silver (and every earlier LATER stage is). Default: all 40. */
  originalsGate?: number;
  /** A miss moves the learner model only this fraction of what it does now (m: the recall estimate, s: stability); keepRun leaves the run of correct answers alone. */
  missEase?: { m: number; s: number; keepRun?: boolean; /** only for an item that already has this many correct answers */ after?: number };
  /** Session mix: this share of questions come from the open items that are NOT yet silver (when there are at least 3). */
  focusShare?: number;
  /** Rung credit: with this many silver siblings of the same rung, an item needs only 2 correct and recall >= 0.80 for silver. */
  rungCredit?: { siblings: number; minCorrect: number; p: number };
  /** Questions per session / hours between sessions. */
  sessionLength?: number;
  gapHours?: number;
  /** Extra scaffolding after a miss (policy side only: the engine is untouched). `gain`: how much of the gap to 98% accuracy on that rung one scaffolded miss closes; `seconds`: extra time per miss. */
  scaffold?: { gain: number; seconds: number };
}

/** Original items 32..39 (canonical): the last round, the ones option (b) does not wait for. */
export const LAST_ORIGINALS = CANONICAL_ORDER.slice(32, ORIGINAL_COUNT);

export function buildEngine(v: Variant): Engine<EchoItem, string> {
  const N = v.itemCount ?? CANONICAL_ORDER.length;
  const items = ECHO.items.slice(0, N);
  const originals = items.filter((i) => stageOf(i) === 0);
  const canUnlock = (item: EchoItem, state: StudentState): boolean => {
    const stage = stageOf(item);
    if (stage === 0) return true;
    if (v.originalsGate === undefined) return items.every((j) => stageOf(j) >= stage || solid(state, j.id));
    return originals.filter((j) => solid(state, j.id)).length >= v.originalsGate && items.every((j) => stageOf(j) === 0 || stageOf(j) >= stage || solid(state, j.id));
  };
  const set = defineItemSet<EchoItem, string>({
    id: 'echo',
    groups: { echo: items },
    order: items.map((i) => i.id),
    initialUnlock: v.initialUnlock ?? ECHO.initialUnlock,
    groupOf: () => 'echo',
    answerOf: (i) => noteId(i.target),
    canUnlock,
    skillOf: (i) => i.rung,
    pacing: v.pacing,
  });
  const base = createEngine(set);
  const engine: Engine<EchoItem, string> = { ...base };
  const unlockMore = (state: StudentState, now: number, events: { kind: string; itemId: string }[]) => {
    for (let k = 0; k < 3; k++) {
      const u = base.maybeUnlock(state, 'echo', now);
      if (!u) break;
      events.push({ kind: 'unlocked', itemId: u });
    }
  };
  if (v.missEase || v.rungCredit) {
    engine.recordAnswer = (state, itemId, outcome, answer, rtMs, now) => {
      const it = state.items[itemId]!;
      const before = { m: it.m, s: it.s, best: it.best, c: it.c };
      const runBefore = state.runs?.echo ?? 0;
      const res = base.recordAnswer(state, itemId, outcome, answer, rtMs, now);
      if (outcome === 'wrong' && v.missEase && before.c >= (v.missEase.after ?? 0)) {
        it.m = before.m + (it.m - before.m) * v.missEase.m;
        it.s = before.s + (it.s - before.s) * v.missEase.s;
        if (v.missEase.keepRun) state.runs = { ...state.runs, echo: runBefore };
        unlockMore(state, now, res.events);
      }
      if (outcome === 'correct' && v.rungCredit && before.best === 0 && it.best === 0) {
        const rc = v.rungCredit;
        const sibs = items.filter((j) => j.id !== itemId && j.rung === echoItem(itemId).rung && state.items[j.id]!.best > 0).length;
        const baseline = state.rtBaseline || 3500;
        if (sibs >= rc.siblings && it.c >= rc.minCorrect && 1 / (1 + Math.exp(-it.m)) >= rc.p && it.rt > 0 && it.rt <= PARAMS.fluentRatio * baseline) {
          it.best = 1;
          it.silverDay = Math.floor(now / 86_400_000);
          res.events.push({ kind: 'silver', itemId });
        }
      }
      return res;
    };
  }
  if (v.focusShare !== undefined) {
    engine.selectItem = (state, groups, now, rng, recent, mode) => {
      const open = items.filter((i) => state.items[i.id]!.unlocked);
      const learning = open.filter((i) => state.items[i.id]!.best === 0);
      if (mode === 'normal' || mode === undefined) {
        if (learning.length >= 3 && rng() < v.focusShare!) {
          const view = new Proxy(state.items, {
            get: (t, k) => (typeof k === 'string' && t[k] && t[k]!.best > 0 ? { ...t[k]!, unlocked: false } : t[k as string]),
          });
          return base.selectItem({ ...state, items: view }, groups, now, rng, recent, mode);
        }
      }
      return base.selectItem(state, groups, now, rng, recent, mode);
    };
  }
  return engine;
}

/** Run `fn` with the variant's PARAMS overrides in force. */
export function withParams<T>(v: Variant, fn: () => T): T {
  const p = PARAMS as unknown as Record<string, number>;
  const saved: Record<string, number> = {};
  for (const [k, x] of Object.entries(v.params ?? {})) {
    saved[k] = p[k]!;
    p[k] = x;
  }
  try {
    return fn();
  } finally {
    for (const [k, x] of Object.entries(saved)) p[k] = x;
  }
}

// ───────────────────────── listeners ─────────────────────────

export interface ListenerSpec {
  label: string;
  /** Accuracy on this (1-based) session number. */
  acc: (session: number) => number;
  /** Spread of difficulty across rungs: rung offsets (in accuracy) times this. */
  spread?: number;
}
export const flat = (a: number): ListenerSpec => ({ label: `${Math.round(a * 100)}%`, acc: () => a });
export const ramp = (a0: number, a1: number, over = 30): ListenerSpec => ({ label: `${Math.round(a0 * 100)}->${Math.round(a1 * 100)}`, acc: (s) => a0 + (a1 - a0) * Math.min(1, (s - 1) / over) });
/** A fixed zero-mean pattern: steps easiest, falling intervals and the fifth hardest (a guess, see the report's caveats). */
const RUNG_OFFSET: Record<string, number> = { stepUp: 0.06, stepDown: 0.04, skipUp: 0.02, skipDown: 0, fifthUp: -0.03, fifthDown: -0.06, octaveUp: 0.04, octaveDown: -0.07 };

interface Offset {
  steps?: number;
  semis?: number;
  dir: 1 | -1;
}
const offsetOf = (item: EchoItem): Offset => {
  const semis = RUNG_SEMITONES[item.rung];
  return semis !== undefined ? { semis, dir: semis > 0 ? 1 : -1 } : { steps: RUNG_STEPS[item.rung], dir: RUNG_STEPS[item.rung] > 0 ? 1 : -1 };
};
function keyAt(ref: EchoItem['reference'], o: Offset): string {
  if (o.semis !== undefined) return KEYS.find((k) => k.midi === midi(ref) + o.semis!)?.id ?? '';
  return noteId(fromDiatonic(diatonic(ref) + o.steps!));
}

/** The listener of #168: "?" the first time a sound comes, then right with accuracy `acc`; a miss is 45% a neighbouring interval, 20% the octave, 20% the wrong way, the rest any key. */
export function makeListener(spec: ListenerSpec, scaffold?: { gain: number }) {
  const bonus = new Map<string, number>();
  const accOf = (id: string, session: number) => {
    const item = echoItem(id);
    const a = spec.acc(session) + (spec.spread ?? 0) * (RUNG_OFFSET[item.rung] ?? 0);
    const b = bonus.get(item.rung) ?? 0;
    return Math.min(0.98, Math.max(0.05, a + (0.98 - Math.min(0.98, a)) * b));
  };
  return {
    answer(id: string, target: string, exposures: number, rng: Rng, session: number): { answer: string | null; rtMs: number } {
      if (exposures === 0) return { answer: null, rtMs: 3000 * (0.75 + 0.5 * rng()) };
      const item = echoItem(id);
      if (rng() < accOf(id, session)) return { answer: target, rtMs: 1500 * (0.75 + 0.5 * rng()) };
      if (scaffold) bonus.set(item.rung, 1 - (1 - (bonus.get(item.rung) ?? 0)) * (1 - scaffold.gain));
      const t = parseNote(target);
      const r = rng();
      const options: string[] = [];
      const o = offsetOf(item);
      if (r < 0.45) {
        const near = o.semis !== undefined ? [{ semis: o.semis * 2, dir: o.dir }, { steps: o.dir, dir: o.dir }] : [{ steps: o.steps! + o.dir, dir: o.dir }, { steps: o.steps! - o.dir, dir: o.dir }];
        for (const n of near) options.push(keyAt(item.reference, n as Offset));
      } else if (r < 0.65) {
        for (const d of [-7, 7]) options.push(noteId(fromDiatonic(diatonic(t) + d)));
      } else if (r < 0.85) {
        options.push(keyAt(item.reference, o.semis !== undefined ? { semis: -o.semis, dir: (-o.dir) as 1 | -1 } : { steps: -o.steps!, dir: (-o.dir) as 1 | -1 }));
      }
      const ok = options.filter((k) => KEY_IDS.includes(k) && k !== target);
      return { answer: ok.length ? pick(ok, rng) : pick(KEY_IDS.filter((k) => k !== target), rng), rtMs: 1800 * (0.75 + 0.5 * rng()) };
    },
  };
}

// ───────────────────────── one honest run ─────────────────────────

export interface RunMetrics {
  /** Original items silver or gold at the end of each session (index 0 = after session 1). */
  silverByS: number[];
  /** Original items open at the end of each session. */
  openByS: number[];
  /** Later (appended) items open / silver at the end of each session. */
  laterOpenByS: number[];
  laterSilverByS: number[];
  /** Per session: questions asked on stuck items (not silver, 3+ misses so far), on already-silver items, on items never asked before. */
  stuckQ: number[];
  silverQ: number[];
  newQ: number[];
  /** Per session: events (silver, gold, polished, unlocked). */
  silverEv: number[];
  goldEv: number[];
  polishEv: number[];
  unlockEv: number[];
  /** Simulated seconds spent per session. */
  secs: number[];
  /** Per original item: session it opened, session it went silver (0 = never), questions asked, misses. */
  perItem: { id: string; opened: number; silver: number; q: number; miss: number }[];
  /** The session of the last first-ever sighting of an original item (0 = none). */
  lastNewSighting: number;
  /** Did any medal or open item ever go backwards? */
  regressed: boolean;
  sessions: number;
  /** The learner model at the end (for the "existing players" check). */
  state: StudentState;
}

export function runListener(v: Variant, spec: ListenerSpec, seed: number, maxSessions: number, stop: 'originals' | 'never' = 'originals', startState?: StudentState): RunMetrics {
  return withParams(v, () => {
    const engine = buildEngine(v);
    const mode: SessionMode<string> = { engine };
    const rng = seededRng(seed);
    const state = startState ?? engine.newStudent();
    const L = makeListener(spec, v.scaffold);
    const exposures = new Map<string, number>();
    const originals = ECHO.items.slice(0, Math.min(v.itemCount ?? 999, ORIGINAL_COUNT));
    const later = ECHO.items.filter((i) => stageOf(i) > 0 && state.items[i.id] !== undefined);
    const per = new Map(originals.map((i) => [i.id, { id: i.id, opened: state.items[i.id]!.unlocked ? 1 : 0, silver: solid(state, i.id) ? 1 : 0, q: 0, miss: 0 }]));
    const m: RunMetrics = { silverByS: [], openByS: [], laterOpenByS: [], laterSilverByS: [], stuckQ: [], silverQ: [], newQ: [], silverEv: [], goldEv: [], polishEv: [], unlockEv: [], secs: [], perItem: [], lastNewSighting: 0, regressed: false, sessions: 0, state };
    let now = T0;
    for (const [id, it] of Object.entries(state.items)) if (it.n > 0) exposures.set(id, it.n);
    let prevMedals = ECHO.items.filter((i) => state.items[i.id] && state.items[i.id]!.best > 0).length;
    let prevOpen = ECHO.items.filter((i) => state.items[i.id]?.unlocked).length;
    for (let n = 1; n <= maxSessions; n++) {
      const session = startSession(['echo'], v.sessionLength ?? SESSION_LENGTH, mode);
      let stuck = 0, silverQ = 0, newQ = 0, secs = 0;
      const t0 = now;
      while (!isFinished(session)) {
        const q = nextQuestion(session, state, now, rng);
        const it = state.items[q.itemId]!;
        const orig = per.get(q.itemId);
        if (it.best === 0 && it.n - it.c >= 3) stuck++;
        if (it.best > 0) silverQ++;
        if (it.n === 0) {
          newQ++;
          if (orig) m.lastNewSighting = n;
        }
        const { answer, rtMs } = L.answer(q.itemId, engine.answerOf(q.itemId), exposures.get(q.itemId) ?? 0, rng, n);
        exposures.set(q.itemId, (exposures.get(q.itemId) ?? 0) + 1);
        now += Math.round(rtMs);
        const res = submit(session, state, answer, now);
        if (orig) {
          orig.q++;
          if (res.outcome !== 'correct') orig.miss++;
        }
        now += res.outcome === 'correct' ? 800 : 4000 + (v.scaffold && res.outcome !== 'correct' ? v.scaffold.seconds * 1000 : 0);
      }
      secs = (now - t0) / 1000;
      const ev = (k: string) => session.events.filter((e) => e.kind === k).length;
      for (const i of originals) {
        const p = per.get(i.id)!;
        if (!p.opened && state.items[i.id]!.unlocked) p.opened = n;
        if (!p.silver && solid(state, i.id)) p.silver = n;
      }
      const medals = ECHO.items.filter((i) => state.items[i.id] && state.items[i.id]!.best > 0).length;
      const open = ECHO.items.filter((i) => state.items[i.id]?.unlocked).length;
      if (medals < prevMedals || open < prevOpen) m.regressed = true;
      prevMedals = medals;
      prevOpen = open;
      m.silverByS.push(originals.filter((i) => solid(state, i.id)).length);
      m.openByS.push(originals.filter((i) => state.items[i.id]!.unlocked).length);
      m.laterOpenByS.push(later.filter((i) => state.items[i.id]!.unlocked).length);
      m.laterSilverByS.push(later.filter((i) => solid(state, i.id)).length);
      m.stuckQ.push(stuck);
      m.silverQ.push(silverQ);
      m.newQ.push(newQ);
      m.silverEv.push(ev('silver'));
      m.goldEv.push(ev('gold'));
      m.polishEv.push(ev('polished'));
      m.unlockEv.push(ev('unlocked'));
      m.secs.push(secs);
      m.sessions = n;
      now += (v.gapHours ?? 24) * HOUR;
      if (stop === 'originals' && m.silverByS.at(-1) === originals.length) break;
    }
    m.perItem = [...per.values()];
    return m;
  });
}

// ───────────────────────── guessers (the same four as tests/echo-later.test.ts) ─────────────────────────

export type Guesser = (id: string, rng: Rng) => string;
const ORIGINAL_OFFSETS = [...new Set(Object.values(RUNG_STEPS).slice(0, 8))];
export function makeGuesser(kind: 'informed' | 'reference-aware' | 'direction-only' | 'uniform'): Guesser {
  if (kind === 'uniform') return (_id, rng) => pick(KEY_IDS, rng);
  const known: Offset[] = ORIGINAL_OFFSETS.map((steps) => ({ steps, dir: steps > 0 ? 1 : -1 }) as Offset);
  const same = (a: Offset, b: Offset) => a.steps === b.steps && a.semis === b.semis;
  return (id, rng) => {
    const item = echoItem(id);
    const truth = offsetOf(item);
    const narrowed = kind === 'direction-only' ? known.filter((o) => o.dir === truth.dir) : known;
    const choices = narrowed.filter((o) => KEY_IDS.includes(keyAt(item.reference, o)));
    const guess = pick(choices.length ? choices : known, rng);
    if (!known.some((o) => same(o, truth))) known.push(truth);
    const k = keyAt(item.reference, guess);
    return KEY_IDS.includes(k) ? k : keyAt(item.reference, truth);
  };
}

/** A kid with every item of an earlier stage silver (except `unprimed`), nothing else open yet. */
export function primed(engine: Engine<EchoItem, string>, stage: number, unprimed: readonly string[] = []): StudentState {
  const state = engine.newStudent();
  for (const i of engine.set.items.filter((x) => stageOf(x) < stage && !unprimed.includes(x.id))) {
    Object.assign(state.items[i.id]!, { unlocked: true, best: 1, n: 9, c: 9, m: 4, s: 24 * 30, last: T0, rt: 1500 });
  }
  state.rtBaseline = 1500;
  return state;
}

export interface GuessResult {
  /** Silver or gold on items that were not primed, per run. */
  silver: number;
  gold: number;
  unlocked: number;
}
export function runGuesser(v: Variant, kind: Parameters<typeof makeGuesser>[0], stage: number | 'scratch', seed: number, sessions: number): GuessResult {
  return withParams(v, () => {
    const engine = buildEngine(v);
    const unprimed = v.originalsGate !== undefined && stage !== 'scratch' ? CANONICAL_ORDER.slice(v.originalsGate, ORIGINAL_COUNT) : [];
    const state = stage === 'scratch' ? engine.newStudent() : primed(engine, stage, unprimed);
    const before = new Set(engine.set.items.filter((i) => state.items[i.id]!.best > 0).map((i) => i.id));
    const openBefore = engine.set.items.filter((i) => state.items[i.id]!.unlocked).length;
    const G = makeGuesser(kind);
    const rng = seededRng(seed);
    const mode: SessionMode<string> = { engine };
    let now = T0;
    for (let n = 1; n <= sessions; n++) {
      const session = startSession(['echo'], SESSION_LENGTH, mode);
      while (!isFinished(session)) {
        const q = nextQuestion(session, state, now, rng);
        now += 400;
        submit(session, state, G(q.itemId, rng), now);
        now += 800;
      }
      now += 24 * HOUR;
    }
    const newly = engine.set.items.filter((i) => state.items[i.id]!.best > 0 && !before.has(i.id));
    return { silver: newly.length, gold: engine.set.items.filter((i) => state.items[i.id]!.best === 2 && !before.has(i.id)).length, unlocked: engine.set.items.filter((i) => state.items[i.id]!.unlocked).length - openBefore };
  });
}

// ───────────────────────── statistics ─────────────────────────

export const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
export const sd = (xs: number[]) => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / Math.max(1, xs.length - 1));
};
export const se = (xs: number[]) => sd(xs) / Math.sqrt(xs.length);
export const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  const i = q * (s.length - 1);
  const lo = Math.floor(i), hi = Math.ceil(i);
  const v = s[lo]! === s[hi]! ? s[lo]! : s[lo]! + (s[hi]! - s[lo]!) * (i - lo);
  return v;
};
/** Median with a bootstrap 95% interval; Infinity (never reached) is handled as a very large number, shown as ">cap". */
export function medianCI(xs: number[], cap: number, resamples = 600): string {
  const fmt = (v: number) => (v > cap ? `>${cap}` : v.toFixed(0));
  const med = quantile(xs, 0.5);
  const r = seededRng(12345);
  const meds: number[] = [];
  for (let b = 0; b < resamples; b++) meds.push(quantile(xs.map(() => xs[Math.floor(r() * xs.length)]!), 0.5));
  return `${fmt(med)} [${fmt(quantile(meds, 0.025))}-${fmt(quantile(meds, 0.975))}]`;
}
/** First session (1-based) on which `series` reaches `k`; Infinity if never within the run. */
export const firstReach = (series: number[], k: number) => {
  const i = series.findIndex((x) => x >= k);
  return i < 0 ? Infinity : i + 1;
};
export const pm = (xs: number[], d = 1) => `${mean(xs).toFixed(d)}±${se(xs).toFixed(d)}`;
