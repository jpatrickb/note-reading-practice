import { describe, expect, it } from 'vitest';
import { nameEngine } from '../src/core/engine';
import { CORE_MODES } from '../src/core/modes';
import { ProfileStore } from '../src/core/profileStore';
import { NAME_IT_MODE, isFinished, nextQuestion, startSession, submit } from '../src/core/session';
import type { KeyValueStore } from '../src/core/storage';
import { DAY, T0, seededRng } from './helpers';

// Several tabs must not make guessing pay (D104, D174). An informed guesser (random among the answers of the notes open in
// either clef) plays 10 days. Reviewer's finding on the merge alone: 4 tabs running sessions at the same moment earned about 4x
// the silver of one tab (0.099 vs 0.025 per run, 6 sigma), because each session walks on from its own copy and `best` is OR'd.
// With the play lock the tabs take turns (a second window takes over and starts from what the first saved), so the numbers
// should be those of one tab. Same questions per day in every condition: `tabs` sessions of 20 answers.

const NAME = CORE_MODES.find((m) => m.id === 'name')!;
const BOTH = ['treble', 'bass'];
const SEEDS = Number(process.env.TAB_SEEDS ?? 25);

class Mem implements KeyValueStore {
  data = new Map<string, string>();
  getItem = (k: string) => this.data.get(k) ?? null;
  setItem = (k: string, v: string) => void this.data.set(k, v);
  removeItem = (k: string) => void this.data.delete(k);
}

type Condition = 'one tab' | 'tabs at the same time (merge only)' | 'tabs take turns (play lock)';

/** Silver earned per run over 10 days. */
function silverPerRun(cond: Condition, tabs: number, seed: number): number {
  const rng = seededRng(seed);
  const store = new Mem();
  const open = Array.from({ length: cond === 'one tab' ? 1 : tabs }, () => {
    const ps = new ProfileStore(store, [NAME]);
    return { ps, profile: ps.load() as unknown as Record<string, ReturnType<typeof nameEngine.newStudent>> };
  });
  let silver = 0;
  const guess = (state: ReturnType<typeof nameEngine.newStudent>) => {
    const answers = [...new Set(nameEngine.set.items.filter((i) => BOTH.includes(nameEngine.set.groupOf(i)) && state.items[i.id]!.unlocked).map((i) => nameEngine.answerOf(i.id)))];
    return answers[Math.floor(rng() * answers.length)]!;
  };
  for (let day = 0; day < 10; day++) {
    let now = T0 + day * DAY;
    // A tab whose session is running: its own question stream.
    const runs = Array.from({ length: tabs }, (_, k) => {
      const t = open[cond === 'one tab' ? 0 : k]!;
      return { t, session: null as ReturnType<typeof startSession> | null };
    });
    const step = (r: (typeof runs)[number]) => {
      const state = r.t.profile.name!;
      const q = nextQuestion(r.session!, state, now, rng);
      now += 300 + Math.floor(rng() * 100);
      const res = submit(r.session!, state, guess(state), now);
      silver += res.events.filter((e) => e.kind === 'silver').length;
      now += res.outcome === 'correct' ? 800 : 4000;
      r.t.ps.saveMode(state, NAME, true);
      void q;
    };
    const begin = (r: (typeof runs)[number]) => {
      r.t.ps.refresh(r.t.profile); // a session starts from the newest progress
      r.session = startSession(BOTH, 20, NAME_IT_MODE);
    };
    if (cond === 'tabs at the same time (merge only)') {
      for (const r of runs) begin(r);
      while (runs.some((r) => !isFinished(r.session!))) for (const r of runs) if (!isFinished(r.session!)) step(r);
      for (const r of runs) r.t.ps.refresh(r.t.profile);
    } else {
      for (const r of runs) {
        begin(r);
        while (!isFinished(r.session!)) step(r);
        r.t.ps.refresh(r.t.profile); // the session ended: the next window takes over from what was saved
      }
    }
  }
  return silver;
}

function mean(cond: Condition, tabs: number): number {
  let total = 0;
  for (let seed = 1; seed <= SEEDS; seed++) total += silverPerRun(cond, tabs, seed);
  return total / SEEDS;
}

describe('an informed guesser gains nothing from extra tabs', () => {
  for (const tabs of [2, 4]) {
    it(`${tabs} tabs taking turns are within noise of one tab (${SEEDS} seeds)`, { timeout: 240_000 }, () => {
      const one = mean('one tab', tabs);
      const turns = mean('tabs take turns (play lock)', tabs);
      const together = mean('tabs at the same time (merge only)', tabs);
      console.info(`${tabs} tabs, silver per run: one tab ${one.toFixed(3)}, taking turns ${turns.toFixed(3)}, at the same time (merge only, no lock) ${together.toFixed(3)}`);
      // Taking turns is the same play as one tab (same seeds, same questions): the difference is zero up to noise.
      expect(Math.abs(turns - one)).toBeLessThanOrEqual(0.04);
    });
  }
});
