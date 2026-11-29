// Echo guessers that ignore the sound (#47 review). The reference is lit and named and every rung is a
// fixed distance from it, so a kid who has read a few feedbacks knows the few distances in play. The
// engine must still give such a guesser (almost) nothing: the first offsets open mix directions and
// sizes, so hearing is what tells them apart.

import { describe, expect, it } from 'vitest';
import { ECHO, ECHO_MODE, RUNG_STEPS, echoItem } from '../src/core/echo';
import { NAME_IT_MODE } from '../src/core/session';
import { LETTERS, fromDiatonic, diatonic, noteId } from '../src/core/music';
import { type Policy, honestLearner, randomGuesser, simulate } from './sim';

const answerAt = (id: string, offset: number) => noteId(fromDiatonic(diatonic(echoItem(id).reference) + offset));
const ALL_OFFSETS = [...new Set(Object.values(RUNG_STEPS))];
const pick = <T,>(xs: readonly T[], rng: () => number): T => xs[Math.floor(rng() * xs.length)]!;

/** Knows all eight distances from the start and picks one at random from the lit reference. */
export const informedGuesser = (): Policy<string> => ({
  answer: (id, _t, _e, _s, rng) => ({ answer: answerAt(id, pick(ALL_OFFSETS, rng)), rtMs: 400 }),
  pCorrect: () => 1 / ALL_OFFSETS.length,
});

/** Learns the distances in play from the feedback they have seen so far, and picks among those from the reference. */
export const referenceAwareGuesser = (): Policy<string> => {
  const known = new Set<number>();
  return {
    answer(id, _t, _e, _s, rng) {
      const offset = RUNG_STEPS[echoItem(id).rung];
      const guess = known.size > 0 ? pick([...known], rng) : pick(ALL_OFFSETS, rng);
      known.add(offset);
      return { answer: answerAt(id, guess), rtMs: 400 };
    },
    pCorrect: () => 1 / Math.max(1, known.size),
  };
};

const SEEDS = Array.from({ length: 30 }, (_, i) => i + 1);
const silverPerRun = (run: (seed: number) => { silver: number }) => SEEDS.reduce((a, s) => a + run(s).silver, 0) / SEEDS.length;
const echoRun = (policy: () => Policy<string>, sessions: number) => (seed: number) => simulate({ mode: ECHO_MODE, groups: ['echo'], policy: policy(), sessions, seed });
const nameItRun = (sessions: number) => (seed: number) => simulate({ mode: NAME_IT_MODE, groups: ['treble', 'bass'], policy: randomGuesser(LETTERS), sessions, seed });

describe('Echo: guessers that ignore the sound', () => {
  it('opens at least five different distances from the first question, mixed in direction and size', () => {
    const open = ECHO.groups.echo!.slice(0, ECHO.initialUnlock);
    const offsets = open.map((i) => RUNG_STEPS[i.rung]);
    expect(new Set(offsets).size).toBeGreaterThanOrEqual(5);
    expect(offsets.some((o) => o > 0) && offsets.some((o) => o < 0)).toBe(true);
    expect(new Set(offsets.map(Math.abs)).size).toBeGreaterThanOrEqual(3);
  });

  it.each([
    ['reference-aware', referenceAwareGuesser],
    ['informed (all eight distances)', informedGuesser],
  ])('a %s guesser earns at most 0.03 silver per run in 10 sessions, and no more than Name It + 0.05 in 60', (_name, policy) => {
    expect(silverPerRun(echoRun(policy, 10))).toBeLessThanOrEqual(0.03);
    expect(silverPerRun(echoRun(policy, 60))).toBeLessThanOrEqual(silverPerRun(nameItRun(60)) + 0.05);
  });

  it('they unlock almost nothing and earn no gold', () => {
    for (const policy of [referenceAwareGuesser, informedGuesser]) {
      const runs = SEEDS.map((s) => echoRun(policy, 60)(s));
      expect(runs.reduce((a, r) => a + r.gold, 0)).toBe(0);
      expect(runs.reduce((a, r) => a + r.unlocked, 0) / runs.length).toBeLessThanOrEqual(0.2);
    }
  });

  it('an honest learner who says "?" until they know still progresses', () => {
    const space = ECHO.items.map((i) => noteId(i.target));
    for (const seed of [1, 2, 3]) {
      const r = simulate({ mode: ECHO_MODE, groups: ['echo'], policy: honestLearner({ learnAfter: 2, answerSpace: space }), sessions: 10, seed });
      expect(r.silver, `seed ${seed}`).toBeGreaterThanOrEqual(8); // measured 10-12 in 10 sessions (before the redesign: 10-12 too)
      expect(r.unlocked, `seed ${seed}`).toBeGreaterThanOrEqual(8);
    }
  });
});
