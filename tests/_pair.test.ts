import { it } from 'vitest';
import type { StudentState } from '../src/core/engine';
import type { SessionMode } from '../src/core/session';
import { SNOWMAN, SNOWMAN_MODE, qualityKeyName, snowEngine, snowItem, upperNames } from '../src/core/snowman';
import { type Policy, simulate } from './sim';

function readyState(): StudentState {
  const s = snowEngine.newStudent();
  for (const i of SNOWMAN.groups.spell!) Object.assign(s.items[i.id]!, { unlocked: true, best: 1, n: 6, c: 6 });
  for (const i of SNOWMAN.groups.quality!.slice(0, 6)) Object.assign(s.items[i.id]!, { unlocked: true, best: 1, n: 6, c: 6 });
  return s;
}
const pick = <T,>(xs: readonly T[], rng: () => number): T => xs[Math.floor(rng() * xs.length)]!;

function guesser(know: string): Policy<string> {
  return {
    answer(id, _t, _e, _s, rng) {
      const item = snowItem(id);
      if (!item.chords) return { answer: 'ZZ', rtMs: 300 };
      let out = '';
      for (const k of item.chords) {
        const q = k.quality;
        const root = qualityKeyName(k);
        const [third, fifth] = upperNames(root, q);
        const rootAcc = root[1] ?? '';
        const thirdSign = q === 'major' || q === 'aug' ? ['', '#'] : ['', 'b'];
        const mostly = () => (rng() < 0.8 ? '' : pick(['#', 'b'], rng));
        const fifthSign = () => (q === 'dim' ? pick(['', 'b'], rng) : q === 'aug' ? pick(['', '#'], rng) : null);
        let a: string;
        let b: string;
        if (know === 'letters') [a, b] = [pick(['', '#', 'b'], rng), pick(['', '#', 'b'], rng)];
        else if (know === 'third3') [a, b] = [pick(['', '#', 'b'], rng), mostly()];
        else if (know === 'signs') [a, b] = [pick(thirdSign, rng), mostly()];
        else if (know === 'signs+') [a, b] = [pick(thirdSign, rng), fifthSign() ?? mostly()];
        else if (know === 'root') [a, b] = [pick(thirdSign, rng), fifthSign() ?? rootAcc];
        else [a, b] = [pick(thirdSign, rng), fifth.slice(1)]; // fifths: knows the fifth exactly
        out += third[0]! + a + fifth[0]! + b;
      }
      return { answer: out, rtMs: 250 + 100 * rng() };
    },
    pCorrect: () => 0,
  };
}
const chordRight = (p: number): Policy<string> => ({
  answer(id, target, _e, _s, rng) {
    const item = snowItem(id);
    if (!item.chords) return { answer: target, rtMs: 3000 };
    const names = target.match(/[A-G][#b]?/g)!;
    const out = names.map((n, i) => (i % 2 === 0 && rng() >= p ? (rng() < 0.5 ? 'X' : 'Y') : n));
    // one slip per chord: spoil the first note of that chord
    return { answer: out.join(''), rtMs: 3000 * (0.75 + 0.5 * rng()) };
  },
  pCorrect: () => p,
});

it('pairs', { timeout: 600000 }, () => {
  const out: string[] = [];
  const gate: SessionMode<string> = { ...SNOWMAN_MODE, engine: { ...snowEngine, newStudent: readyState } };
  for (const sessions of [10]) {
    const row: string[] = [];
    for (const know of ['letters', 'third3', 'signs', 'signs+', 'root', 'fifths']) {
      let silver = 0;
      let unl = 0;
      for (let seed = 1; seed <= 500; seed++) {
        const r = simulate({ mode: gate, groups: (process.env.LANESET ?? 'pair').split(','), policy: guesser(know), sessions, seed });
        silver += r.silver;
        unl += r.unlocked;
      }
      row.push(`${know} ${(silver / 500).toFixed(3)}/${(unl / 500).toFixed(2)}`);
    }
    out.push(`s${sessions}: ${row.join(' | ')}`);
  }
  for (const p of []) {
    let silver = 0;
    let unl = 0;
    let rec = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const r = simulate({ mode: gate, groups: ['pair'], policy: chordRight(p), sessions: 20, seed });
      silver += r.silver;
      unl += r.unlocked;
      rec += r.meanRecall;
    }
    out.push(`honest per chord ${p}, 20 sessions: silver ${(silver / 30).toFixed(1)} of 12, unlocked ${(unl / 30).toFixed(1)}, recall ${(rec / 30).toFixed(2)}`);
  }
  console.log(`\n@@${out.join('\n@@')}`);
});
