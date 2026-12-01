import { describe, expect, it } from 'vitest';
import { nameEngine } from '../src/core/engine';
import { CORE_MODES } from '../src/core/modes';
import { PlayLock } from '../src/core/playLock';
import { ProfileStore } from '../src/core/profileStore';
import { NAME_IT_MODE, isFinished, nextQuestion, startSession, submit } from '../src/core/session';
import type { KeyValueStore } from '../src/core/storage';
import { FakeLocks } from './fakeLocks';
import { DAY, T0, seededRng } from './helpers';

// Several tabs must not make guessing pay (D104, D174). An informed guesser (random among the answers of the notes open in
// either clef) plays 10 days. Reviewer's finding on the merge alone: 4 tabs running sessions at the same moment earned about 4x
// the silver of one tab, because each session walks on from its own copy and `best` is OR'd. With the play lock the windows take
// turns: a window that wants to play takes the lock over and the one that had it ends its session where it stands. Same questions
// per day in every condition (`tabs` sessions of up to 20 answers), and the same cut points: about half the sessions are taken
// over part-way (the control, one tab, quits at the same points), so a lock that failed to end the old session shows up.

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
async function silverPerRun(cond: Condition, tabs: number, seed: number, honest = false): Promise<number> {
  const rng = seededRng(seed);
  const cutRng = seededRng(seed * 7919 + 1);
  const store = new Mem();
  const locks = new FakeLocks();
  type Tab = { ps: ProfileStore; profile: Record<string, ReturnType<typeof nameEngine.newStudent>>; lock: PlayLock; lost: boolean };
  const open: Tab[] = Array.from({ length: cond === 'one tab' ? 1 : tabs }, () => {
    const ps = new ProfileStore(store, [NAME]);
    const tab: Tab = { ps, profile: ps.load() as unknown as Tab['profile'], lock: null as never, lost: false };
    tab.lock = new PlayLock({ locks, store, now: () => 0, setInterval: () => 0, clearInterval: () => undefined }, () => (tab.lost = true));
    return tab;
  });
  let silver = 0;
  const guess = (state: Tab['profile'][string], id?: string): string => {
    // An honest, fast child: right 95% of the time, otherwise a wrong answer.
    if (honest && id) {
      const right = nameEngine.answerOf(id);
      if (rng() < 0.95) return right;
      const others = [...new Set(nameEngine.set.items.map((i) => nameEngine.answerOf(i.id)))].filter((a) => a !== right);
      return others[Math.floor(rng() * others.length)]!;
    }
    const answers = [...new Set(nameEngine.set.items.filter((i) => BOTH.includes(nameEngine.set.groupOf(i)) && state.items[i.id]!.unlocked).map((i) => nameEngine.answerOf(i.id)))];
    return answers[Math.floor(rng() * answers.length)]!;
  };
  for (let day = 0; day < 10; day++) {
    let now = T0 + day * DAY;
    // Where each session of the day is taken over (null = it runs to the end), the same in every condition.
    const cuts = Array.from({ length: tabs }, () => (cutRng() < 0.5 ? 5 + Math.floor(cutRng() * 11) : null));
    const step = (t: Tab, session: ReturnType<typeof startSession>) => {
      const state = t.profile.name!;
      const q = nextQuestion(session, state, now, rng);
      now += honest ? 900 : 300 + Math.floor(rng() * 100);
      const res = submit(session, state, guess(state, q.itemId), now);
      silver += res.events.filter((e) => e.kind === 'silver').length;
      now += res.outcome === 'correct' ? 800 : 4000;
      t.ps.saveMode(state, NAME, true);
    };
    if (cond === 'tabs at the same time (merge only)') {
      const runs = open.map((t) => {
        t.ps.refresh(t.profile);
        return { t, session: startSession(BOTH, 20, NAME_IT_MODE) };
      });
      while (runs.some((r) => !isFinished(r.session))) for (const r of runs) if (!isFinished(r.session)) step(r.t, r.session);
      for (const r of runs) r.t.ps.refresh(r.t.profile);
      continue;
    }
    for (let k = 0; k < tabs; k++) {
      const t = open[cond === 'one tab' ? 0 : k]!;
      t.lost = false;
      if (cond === 'tabs take turns (play lock)') {
        // The window starts: it asks for the lock, and a busy answer is "Play here instead" (a takeover).
        if ((await t.lock.acquire()) === 'busy') await t.lock.acquire(true);
        expect(t.lock.held).toBe(true);
      }
      t.ps.refresh(t.profile); // a session starts from the newest progress
      const session = startSession(BOTH, 20, NAME_IT_MODE);
      let asked = 0;
      while (!isFinished(session)) {
        if (cuts[k] !== null && asked === cuts[k]) {
          if (cond === 'tabs take turns (play lock)') {
            // The next window starts and takes the lock over: this one is told and ends its session where it stands.
            const next = open[(k + 1) % tabs]!;
            if (next !== t) await next.lock.acquire(true);
            expect(t.lost).toBe(true);
          }
          break; // the control quits at the same point
        }
        if (t.lost) break; // taken over by a window that is not in this experiment's plan: also ends here
        step(t, session);
        asked++;
      }
      if (cond === 'tabs take turns (play lock)') t.lock.release();
      t.ps.refresh(t.profile); // the session ended: the next window takes over from what was saved
    }
  }
  return silver;
}

async function mean(cond: Condition, tabs: number, honest = false): Promise<number> {
  let total = 0;
  for (let seed = 1; seed <= SEEDS; seed++) total += await silverPerRun(cond, tabs, seed, honest);
  return total / SEEDS;
}

describe('an informed guesser gains nothing from extra tabs', () => {
  for (const tabs of [2, 4]) {
    it(`${tabs} windows taking turns through the play lock are within noise of one tab (${SEEDS} seeds)`, { timeout: 300_000 }, async () => {
      const one = await mean('one tab', tabs);
      const turns = await mean('tabs take turns (play lock)', tabs);
      const together = await mean('tabs at the same time (merge only)', tabs);
      console.info(`${tabs} tabs, silver per run: one tab ${one.toFixed(3)}, taking turns ${turns.toFixed(3)}, at the same time (merge only, no lock) ${together.toFixed(3)}`);
      // Taking turns is the same play as one tab (same seeds, same questions, same cut points): the difference is zero up to noise.
      expect(Math.abs(turns - one)).toBeLessThanOrEqual(0.04);
    });
  }
});

// The other side of the same coin: windows that take turns must not cost an honest, fast child anything either (an idle
// window used to keep an old, shorter run of right answers and pull the saved run down to it, slowing the fast track).
describe('an honest child loses nothing to extra windows', () => {
  for (const tabs of [2, 4]) {
    it(`${tabs} windows taking turns earn what one tab earns (${SEEDS} seeds)`, { timeout: 300_000 }, async () => {
      const one = await mean('one tab', tabs, true);
      const turns = await mean('tabs take turns (play lock)', tabs, true);
      console.info(`${tabs} tabs, honest child, silver per run: one tab ${one.toFixed(2)}, taking turns ${turns.toFixed(2)}`);
      expect(turns).toBeGreaterThanOrEqual(one - 0.25);
    });
  }
});
