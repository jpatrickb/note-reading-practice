// #115: Find All's informed guesser over 60 sessions against Name It's, with enough seeds to see the gap.
import { it } from 'vitest';
import { FIND_ALL_MODE } from '../../src/core/findAll';
import { NAME_IT_MODE, type SessionMode } from '../../src/core/session';
import type { StudentState } from '../../src/core/engine';
import { type Policy, simulate } from '../sim';

function informed(mode: SessionMode<string>, groups: string[], seed: number, sessions: number) {
  const { engine } = mode;
  let live: StudentState | null = null;
  const spy: SessionMode<string> = { ...mode, engine: { ...engine, newStudent: () => (live = engine.newStudent()) } };
  const items = engine.set.items.filter((i) => groups.includes(engine.set.groupOf(i)));
  const policy: Policy<string> = {
    answer: (_i, _t, _e, _s, rng) => {
      const open = [...new Set(items.filter((i) => live!.items[i.id]!.unlocked).map((i) => engine.answerOf(i.id)))];
      return { answer: open[Math.floor(rng() * open.length)]!, rtMs: 250 + 100 * rng() };
    },
    pCorrect: () => 0,
  };
  return simulate({ mode: spy, groups, policy, sessions, seed });
}
const n = Number(process.env['SEEDS'] ?? 600);
const rate = (mode: SessionMode<string>, groups: string[], sessions: number) => {
  const xs = Array.from({ length: n }, (_, i) => informed(mode, groups, i + 1, sessions).silver);
  const m = xs.reduce((a, b) => a + b, 0) / n;
  const se = Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1) / n);
  return `${m.toFixed(3)}±${se.toFixed(3)}`;
};
it('guess60', () => {
  for (const s of [10, 30, 60]) {
    console.log(`${s} sessions: name both ${rate(NAME_IT_MODE, ['treble', 'bass'], s)}  find near ${rate(FIND_ALL_MODE, ['near'], s)}`);
  }
});
