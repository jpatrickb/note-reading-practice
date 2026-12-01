// #154: what a save costs, in milliseconds (not part of CI: absolute times flake on shared runners).
// The counted version (storage reads and writes per save) is in tests/profile-store.test.ts.
// Run: npx vitest run --config tests/measure/vitest.config.ts tests/measure/save-cost.measure.ts
import { it } from 'vitest';
import type { StudentState } from '../../src/core/engine';
import { CORE_MODES } from '../../src/core/modes';
import { ProfileStore } from '../../src/core/profileStore';
import type { KeyValueStore } from '../../src/core/storage';
import { T0, seededRng } from '../helpers';

const NAME = CORE_MODES.find((m) => m.id === 'name')!;

class Mem implements KeyValueStore {
  data = new Map<string, string>();
  getItem = (k: string) => this.data.get(k) ?? null;
  setItem = (k: string, v: string) => void this.data.set(k, v);
  removeItem = (k: string) => void this.data.delete(k);
}

/** A busy Name It profile: every item open, gold, answered many times, with errors and practice days. */
function busy(): StudentState {
  const rng = seededRng(5);
  const st = NAME.engine.newStudent();
  for (const it of Object.values(st.items)) Object.assign(it, { unlocked: true, n: 40, c: 35, best: 2, last: T0, rt: 1500, m: 2, s: 80 });
  for (let i = 0; i < 200; i++) {
    const ids = Object.keys(st.items);
    const id = ids[Math.floor(rng() * ids.length)]!;
    NAME.engine.recordAnswer(st, id, rng() < 0.8 ? 'correct' : 'wrong', NAME.engine.answerOf(id), 1500, T0 + i * 2000);
  }
  return st;
}

it('save cost', () => {
  const store = new Mem();
  const t = new ProfileStore(store, [NAME]);
  const mine = t.load() as unknown as Record<string, StudentState>;
  mine.name = busy();
  t.saveMode(mine.name, NAME, false);
  const N = 2000;
  let t0 = performance.now();
  for (let i = 0; i < N; i++) t.saveMode(mine.name, NAME, false);
  const plain = (performance.now() - t0) / N;
  t0 = performance.now();
  for (let i = 0; i < N; i++) JSON.stringify(mine.name);
  const stringifyOnly = (performance.now() - t0) / N;
  const otherStore = new ProfileStore(store, [NAME]);
  const other = otherStore.load() as unknown as Record<string, StudentState>;
  const M = 300;
  t0 = performance.now();
  for (let i = 0; i < M; i++) {
    otherStore.saveMode(other.name!, NAME, false);
    other.name!.practiceDays.push(i);
    t.saveMode(mine.name, NAME, false);
  }
  const merging = (performance.now() - t0) / M;
  console.info(`save cost: plain ${plain.toFixed(3)} ms (JSON.stringify alone ${stringifyOnly.toFixed(3)} ms), merging ${merging.toFixed(3)} ms (includes the other tab's save)`);
});
