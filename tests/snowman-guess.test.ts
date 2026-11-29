// Snowman Chords vs an INFORMED guesser: a kid who has noticed that the answers repeat and guesses among
// the answers they have already seen. Its answer space is the realistic 7 (the root is given), not the
// 49 spellings a pad allows. Name It is the benchmark: Snowman must be no easier to game at the same
// horizon and seeds (the #108 lesson: open several items with distinct answers from the start).

import { describe, expect, it } from 'vitest';
import { NAME_IT_MODE } from '../src/core/session';
import { SNOWMAN, SNOWMAN_MODE } from '../src/core/snowman';
import { type Policy, honestLearner, randomGuesser, simulate } from './sim';

/** Guesses uniformly among the answers it has been shown so far (any item), else among `space`. */
function informedGuesser<A extends string>(space: readonly A[]): Policy<A> {
  const seen: A[] = [];
  const pick = (from: readonly A[], rng: () => number) => from[Math.floor(rng() * from.length)]!;
  return {
    answer(_id, target, _e, _s, rng) {
      const from = seen.length ? seen : space;
      const answer = pick(from, rng);
      if (!seen.includes(target)) seen.push(target);
      return { answer, rtMs: 250 + 100 * rng() };
    },
    pCorrect: () => 1 / Math.max(1, seen.length),
  };
}

const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);
const SESSIONS = 60;

const rate = (mode: typeof SNOWMAN_MODE, groups: string[], space: readonly string[], kind: 'silver' | 'unlocked') =>
  SEEDS.reduce((a, seed) => a + simulate({ mode, groups, policy: informedGuesser(space), sessions: SESSIONS, seed })[kind], 0) / SEEDS.length;

const SEVEN = [...new Set(SNOWMAN.items.map((i) => SNOWMAN.answerOf(i)))];
const LETTERS7 = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];

describe('informed guesser (realistic 7-answer space)', { timeout: 60_000 }, () => {
  const nameSilver = rate(NAME_IT_MODE as never, ['treble'], LETTERS7, 'silver');

  it('the item answers are 7 distinct pairs', () => {
    expect(SEVEN).toHaveLength(7);
  });

  it.each([
    ['spell', ['spell']],
    ['treble', ['treble']],
    ['bass', ['bass']],
    ['all lanes', ['spell', 'treble', 'bass']],
  ] as const)('%s: earns no more silver than the same guesser in Name It', (_n, groups) => {
    const snow = rate(SNOWMAN_MODE, [...groups], SEVEN, 'silver');
    // With 3 open (the default): 0.57 silver per run, the same as Name It today. With 4 open: asserted <= 0.1.
    expect(snow).toBeLessThanOrEqual(nameSilver);
    expect(snow).toBeLessThanOrEqual(0.1);
  });

  it('a uniform 7-answer guesser and the honest learner still behave', () => {
    const g = simulate({ mode: SNOWMAN_MODE, groups: ['treble'], policy: randomGuesser(SEVEN), sessions: SESSIONS, seed: 3 });
    expect(g.silver).toBe(0);
    const h = simulate({ mode: SNOWMAN_MODE, groups: ['spell'], policy: honestLearner({ learnAfter: 2, answerSpace: SEVEN }), sessions: 10, seed: 3 });
    // Honest learner, 10 sessions, spell lane: recall 0.75 and 4 unlocks with 3 open at the start, 0.72 and 3 unlocks with 4 open (5 open dips to 0.69, below the shared 0.7 floor).
    expect(h.silver).toBeGreaterThanOrEqual(5);
    expect(h.unlocked).toBeGreaterThanOrEqual(1);
  });
});
