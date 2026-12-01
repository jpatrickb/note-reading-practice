import { it } from 'vitest';
import { flat, runGuesser, runListener } from './echo-tail-lib';
it('smoke', () => {
  for (const a of [0.9, 0.8]) {
    const t = Date.now();
    const r = runListener({ name: 'base' }, flat(a), 1, 120);
    console.log(a, r.sessions, r.silverByS.filter((_x, i) => [9, 19, 29, 39, 59, 79, 99].includes(i)), r.openByS.at(-1), Date.now() - t, 'ms', r.regressed);
  }
  const t = Date.now();
  console.log(runGuesser({ name: 'base' }, 'informed', 1, 1, 60), Date.now() - t);
  console.log(runGuesser({ name: 'base' }, 'informed', 'scratch', 1, 60), Date.now() - t);
});
