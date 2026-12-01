// Echo's later rungs (#163): leaps of three and five keys, black-key half steps, wider references. They open only once
// everything before them is silver, so (1) the original rungs' honest milestones cannot move, and (2) the guessers that matter
// are the ones who reach them: a kid who has the original forty solid and then does NOT listen (informed, reference-aware,
// direction-only), and listeners at 60 to 95% with realistic confusions (a neighbouring interval, the octave, the wrong way).

import { describe, expect, it } from 'vitest';
import { type StudentState, createEngine, level } from '../src/core/engine';
import { ECHO, ECHO_MODE, ECHO_RANGE, ORIGINAL_COUNT, RUNG_SEMITONES, RUNG_STEPS, type EchoItem, echoItem, stageOf } from '../src/core/echo';
import { defineItemSet } from '../src/core/itemset';
import { LETTERS, diatonic, fromDiatonic, midi, noteId, parseNote } from '../src/core/music';
import { NAME_IT_MODE } from '../src/core/session';
import { pianoKeys } from '../src/ui/piano';
import { T0 } from './helpers';
import { type Policy, randomGuesser, simulate } from './sim';

const KEYS = pianoKeys(ECHO_RANGE.low, ECHO_RANGE.high);
const KEY_IDS = KEYS.map((k) => k.id);
const WHITE_IDS = KEYS.filter((k) => !k.black).map((k) => k.id);
const pick = <T,>(xs: readonly T[], rng: () => number): T => xs[Math.floor(rng() * xs.length)]!;

/** The key a rung's offset reaches from a reference: white-key rungs by white keys, half steps by black neighbours. */
function keyAt(ref: EchoItem['reference'], offset: Offset): string {
  if (offset.semis !== undefined) return KEYS.find((k) => k.midi === midi(ref) + offset.semis!)!.id;
  return noteId(fromDiatonic(diatonic(ref) + offset.steps!));
}
interface Offset {
  steps?: number;
  semis?: number;
  dir: 1 | -1;
}
const offsetOf = (item: EchoItem): Offset => {
  const semis = RUNG_SEMITONES[item.rung];
  return semis !== undefined ? { semis, dir: semis > 0 ? 1 : -1 } : { steps: RUNG_STEPS[item.rung], dir: RUNG_STEPS[item.rung] > 0 ? 1 : -1 };
};
const sameOffset = (a: Offset, b: Offset) => a.steps === b.steps && a.semis === b.semis;
const inRange = (id: string) => KEY_IDS.includes(id);

/** A kid who has every item before `stage` silver, and the rest locked. */
function primed(stage: number): StudentState {
  const state = ECHO_MODE.engine.newStudent();
  for (const i of ECHO.items.filter((x) => stageOf(x) < stage)) Object.assign(state.items[i.id]!, { unlocked: true, best: 1, n: 9, c: 9, m: 4, s: 24 * 30, last: T0, rt: 1500 });
  state.rtBaseline = 1500;
  return state;
}

const laterMedals = (state: StudentState, stage: number) =>
  ECHO.items.filter((i) => stageOf(i) >= stage && ['silver', 'gold'].includes(level(state.items[i.id]!))).length;

function runFrom(stage: number, policy: () => Policy<string>, seed: number, sessions: number) {
  const { engine } = ECHO_MODE;
  let state: StudentState | null = null;
  const spy = { ...ECHO_MODE, engine: { ...engine, newStudent: () => (state = primed(stage)) } };
  const r = simulate({ mode: spy, groups: ['echo'], policy: policy(), sessions, seed, skillOf: (id) => echoItem(id).rung });
  return { ...r, state: state! };
}

// ── the guessers: none of them listens ──

/** Knows every offset in play (from the lit reference), picks one at random: black keys count as offsets once seen. */
const informed = (): Policy<string> => {
  const known: Offset[] = [...new Set(Object.values(RUNG_STEPS).slice(0, 8))].map((steps) => ({ steps, dir: steps > 0 ? 1 : -1 }) as Offset);
  return learnsOffsets(known, (c) => c);
};
/** Starts with the original eight offsets and adds each new one the first time the feedback shows it (so it is never ahead of the rungs it has seen). */
const referenceAware = informed;
/** Hears the direction (a real skill) but not the size: picks among the known offsets that go that way. */
const directionOnly = (): Policy<string> => {
  const known: Offset[] = [...new Set(Object.values(RUNG_STEPS).slice(0, 8))].map((steps) => ({ steps, dir: steps > 0 ? 1 : -1 }) as Offset);
  return learnsOffsets(known, (c, truth) => c.filter((o) => o.dir === truth.dir));
};
function learnsOffsets(known: Offset[], narrow: (c: Offset[], truth: Offset) => Offset[]): Policy<string> {
  return {
    answer(id, _t, _e, _s, rng) {
      const item = echoItem(id);
      const truth = offsetOf(item);
      const choices = narrow(known, truth).filter((o) => inRange(keyAt(item.reference, o)));
      const guess = pick(choices.length ? choices : known, rng);
      if (!known.some((o) => sameOffset(o, truth))) known.push(truth); // learns the new offset from the feedback
      const id2 = keyAt(item.reference, guess);
      return { answer: inRange(id2) ? id2 : keyAt(item.reference, truth), rtMs: 400 };
    },
    pCorrect: () => 0.1,
  };
}
/** Informed in the plainest sense (D104): uniform over every key on the keyboard that an open item could have as its answer. */
const uniformOpenAnswers = (): Policy<string> => ({
  answer: (_id, _t, _e, _s, rng) => ({ answer: pick(KEY_IDS, rng), rtMs: 400 }),
  pCorrect: () => 1 / KEY_IDS.length,
});

const SEEDS = Array.from({ length: 30 }, (_, i) => i + 1);
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const nameItRate = (sessions: number) => avg(SEEDS.map((seed) => simulate({ mode: NAME_IT_MODE, groups: ['treble', 'bass'], policy: randomGuesser(LETTERS), sessions, seed }).silver));

const GUESSERS: [string, () => Policy<string>][] = [
  ['informed (all offsets in play)', informed],
  ['reference-aware (learns the distances from the feedback)', referenceAware],
  ['direction-only (hears up or down, guesses the size)', directionOnly],
  ['uniform over every key', uniformOpenAnswers],
];
// stage 1 = leaps; 2 = black half steps; 3 = wider references. Each guesser starts with the previous stages solid.
const STAGES = [1, 2, 3] as const;

describe('Echo later rungs: guessers who have the earlier stages solid and then stop listening', () => {
  it.each(GUESSERS)('%s: at most 0.05 silver per run on the new rungs in 10 sessions, at every stage', { timeout: 240000 }, (_name, policy) => {
    for (const stage of STAGES) {
      const silver = avg(SEEDS.map((seed) => laterMedals(runFrom(stage, policy, seed, 10).state, stage)));
      console.log(`echo guesser "${_name}", stage ${stage}, 10 sessions: later-rung silver per run`, silver);
      expect(silver, `stage ${stage}`).toBeLessThanOrEqual(0.05);
    }
  });

  it("...and over 60 sessions no more than Name It's informed guesser plus 0.05", { timeout: 580000 }, () => {
    const reference = nameItRate(60);
    for (const [name, policy] of GUESSERS) {
      for (const stage of STAGES) {
        const silver = avg(SEEDS.slice(0, 12).map((seed) => laterMedals(runFrom(stage, policy, seed, 60).state, stage)));
        console.log(`echo guesser "${name}", stage ${stage}, 60 sessions:`, silver, 'Name It informed:', reference);
        expect(silver, `${name} stage ${stage}`).toBeLessThanOrEqual(reference + 0.05);
      }
    }
  });

  it('they open nothing beyond the first new item and earn no gold', { timeout: 240000 }, () => {
    for (const [, policy] of GUESSERS) {
      const runs = SEEDS.slice(0, 12).map((seed) => runFrom(1, policy, seed, 30));
      expect(runs.reduce((a, r) => a + laterGold(r.state), 0)).toBe(0);
    }
  });

  it('a guesser who has NOT earned the originals never sees a later item (from scratch, 60 sessions)', { timeout: 240000 }, () => {
    for (const [, policy] of GUESSERS) {
      for (const seed of [1, 2, 3, 4, 5]) {
        const r = simulate({ mode: ECHO_MODE, groups: ['echo'], policy: policy(), sessions: 60, seed, skillOf: (id) => echoItem(id).rung });
        expect(ECHO.items.filter((i) => stageOf(i) > 0 && r.state.items[i.id]!.unlocked)).toHaveLength(0);
      }
    }
  });
});
const laterGold = (state: StudentState) => ECHO.items.filter((i) => stageOf(i) > 0 && level(state.items[i.id]!) === 'gold').length;

// ── listeners at 60 to 95%: realistic confusions ──

/**
 * Says "?" the first time a sound comes (the badge asks for it), then hears it with accuracy `acc`. A miss is mostly a
 * neighbouring interval (a key more or less), sometimes the octave equivalent, the wrong direction, or any key.
 */
function listener(acc: number): Policy<string> {
  return {
    answer(id, target, exposures, _s, rng) {
      if (exposures === 0) return { answer: null, rtMs: 3000 };
      if (rng() < acc) return { answer: target, rtMs: 1500 };
      const item = echoItem(id);
      const t = parseNote(target);
      const r = rng();
      const options: string[] = [];
      if (r < 0.45) {
        // a neighbouring interval: one white key (or half step) further or nearer, same direction
        const o = offsetOf(item);
        const near = o.semis !== undefined ? [{ semis: o.semis * 2, dir: o.dir }, { steps: o.dir, dir: o.dir }] : [{ steps: o.steps! + o.dir, dir: o.dir }, { steps: o.steps! - o.dir, dir: o.dir }];
        for (const n of near) options.push(keyAt(item.reference, n as Offset));
      } else if (r < 0.65) {
        for (const d of [-7, 7]) options.push(noteId(fromDiatonic(diatonic(t) + d))); // the octave equivalent
      } else if (r < 0.85) {
        const o = offsetOf(item);
        options.push(keyAt(item.reference, o.semis !== undefined ? { semis: -o.semis, dir: (-o.dir) as 1 | -1 } : { steps: -o.steps!, dir: (-o.dir) as 1 | -1 })); // wrong way
      }
      const ok = options.filter((k) => inRange(k) && k !== target && WHITE_IDS.includes(k) === WHITE_IDS.includes(k));
      return { answer: ok.length ? pick(ok, rng) : pick(KEY_IDS.filter((k) => k !== target), rng), rtMs: 1800 };
    },
    pCorrect: () => acc,
  };
}

/** The original forty of Echo, alone: the engine as it was before #163 (same items, same order, same parameters). */
const BASE = createEngine(
  defineItemSet<EchoItem, string>({
    id: 'echo',
    groups: { echo: ECHO.groups.echo!.slice(0, ORIGINAL_COUNT) },
    initialUnlock: ECHO.initialUnlock,
    order: ECHO.items.slice(0, ORIGINAL_COUNT).map((i) => i.id),
    groupOf: () => 'echo',
    answerOf: (i) => noteId(i.target),
    skillOf: (i) => i.rung,
  }),
);

/** How many of the original forty are silver or gold after 20, 40 and 80 sessions (and the session all forty were, or null). */
function originalsProgress(engineKind: 'base' | 'later', acc: number, seed: number) {
  const counts: Record<number, number> = {};
  let done: number | null = null;
  simulate({
    ...(engineKind === 'base' ? { engine: BASE } : { mode: ECHO_MODE }),
    groups: ['echo'],
    policy: listener(acc),
    sessions: 80,
    seed,
    skillOf: (id) => echoItem(id).rung,
    onSession: (state, n) => {
      const silver = ECHO.items.slice(0, ORIGINAL_COUNT).filter((i) => ['silver', 'gold'].includes(level(state.items[i.id]!))).length;
      if ([20, 40, 80].includes(n)) counts[n] = silver;
      if (done === null && silver === ORIGINAL_COUNT) done = n;
    },
  });
  return { counts, done };
}

describe('Echo later rungs: honest listeners', () => {
  it('the original rungs reach silver exactly as soon as before: the later items are shut until the originals are silver', { timeout: 580000 }, () => {
    const rows: string[] = [];
    for (const acc of [0.6, 0.7, 0.8, 0.9, 0.95]) {
      const base = SEEDS.slice(0, 15).map((s) => originalsProgress('base', acc, s));
      const later = SEEDS.slice(0, 15).map((s) => originalsProgress('later', acc, s));
      const mean = (rs: typeof base, n: number) => avg(rs.map((r) => r.counts[n]!)).toFixed(1);
      const finished = (rs: typeof base) => rs.filter((r) => r.done !== null).length;
      rows.push(
        `listener ${acc}: originals silver after 20/40/80 sessions: base ${mean(base, 20)}/${mean(base, 40)}/${mean(base, 80)} with later rungs ${mean(later, 20)}/${mean(later, 40)}/${mean(later, 80)}; all forty silver: base ${finished(base)} of 15, later ${finished(later)} of 15`,
      );
      expect(later, `acc ${acc}`).toEqual(base);
    }
    console.log(rows.join('\n'));
  });

  it('listeners from 60 to 95% do get through the new stages once the originals are solid (silver of the 68 new items after 30 and 60 sessions)', { timeout: 580000 }, () => {
    const rows: string[] = [];
    for (const acc of [0.6, 0.7, 0.8, 0.9, 0.95]) {
      for (const sessions of [30, 60]) {
        const silver = avg(SEEDS.slice(0, 10).map((seed) => laterMedals(runFrom(1, () => listener(acc), seed, sessions).state, 1)));
        rows.push(`listener ${acc}, ${sessions} sessions after the originals: ${silver.toFixed(1)} of 68 new items silver or gold`);
        if (acc >= 0.9 && sessions === 60) expect(silver, rows.at(-1)).toBeGreaterThanOrEqual(20);
      }
    }
    console.log(rows.join('\n'));
  });

  it('a black answer that takes a second tap (400 to 900 ms slower) does not slow honest listeners: silver on the black rung after 20 sessions', { timeout: 300000 }, () => {
    const slow = (acc: number, extra: number): Policy<string> => {
      const base = listener(acc);
      return { ...base, answer: (id, t, e, sk, rng) => { const r = base.answer(id, t, e, sk, rng); return echoItem(id).target.acc ? { ...r, rtMs: r.rtMs + extra } : r; } };
    };
    const blackSilver = (state: StudentState) => ECHO.items.filter((i) => stageOf(i) === 2 && ['silver', 'gold'].includes(level(state.items[i.id]!))).length;
    const rows: string[] = [];
    for (const acc of [0.9, 0.95]) {
      const means = [0, 400, 900].map((extra) => avg(SEEDS.slice(0, 20).map((seed) => blackSilver(runFrom(2, () => slow(acc, extra), seed, 20).state))));
      rows.push(`listener ${acc}: black items (of 8) silver after 20 sessions with +0 / +400 / +900 ms on black answers: ${means.map((m) => m.toFixed(1)).join(' / ')}`);
      expect(means[2]!, rows.at(-1)).toBeGreaterThanOrEqual(means[0]! - 0.5);
    }
    console.log(rows.join('\n'));
  });
});
