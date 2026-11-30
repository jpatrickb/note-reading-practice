// Simulation helpers for the gentle clef start (#137): a kid practicing a mode under one of three clef
// strategies, with the milestones the issue asks about. Shared by tests/gentle-clef.test.ts.

import { type Engine, type StudentState, recall } from '../src/core/engine';
import { gentleClefs, openGentleStart } from '../src/core/gentleClef';
import type { Clef } from '../src/core/music';
import { type SessionMode } from '../src/core/session';
import { type Policy, honestLearner, simulate } from './sim';

export type Strategy = 'gentle' | 'treble-only' | 'both';

export interface Milestones {
  /** Sessions (1-based) to the first / fifth treble silver; Infinity if not reached. */
  firstSilver: number;
  fiveSilver: number;
  /** Session by whose end bass has its first silver. */
  bassSilver: number;
  /** Session in which bass first appears in the questions (Infinity: never). */
  bassJoins: number;
  /** Mean recall of the open treble notes at the end of the last session before bass joined (NaN: n/a). */
  recallAtJoin: number;
  /** Total silver in both clefs at the end. */
  silver: number;
}

const silverIn = (engine: Engine, state: StudentState, clef: Clef) => (engine.set.groups[clef] ?? []).filter((i) => state.items[i.id]!.best > 0).length;

/** The learners: honest kids who know a note after seeing it `learnAfter` times. */
export const KIDS = {
  fast: honestLearner({ learnAfter: 1 }),
  'two-exposure': honestLearner({ learnAfter: 2 }),
  slow: honestLearner({ learnAfter: 4 }),
} satisfies Record<string, Policy<string>>;

export function runMilestones(mode: SessionMode<string>, strategy: Strategy, policy: Policy<string>, seed: number, sessions = 40): Milestones {
  const { engine } = mode;
  const set = engine.set;
  const m: Milestones = { firstSilver: Infinity, fiveSilver: Infinity, bassSilver: Infinity, bassJoins: Infinity, recallAtJoin: NaN, silver: 0 };
  let lastNow = 0;
  const groupsFor = (state: StudentState, n: number): string[] => {
    if (strategy === 'treble-only') return ['treble'];
    if (strategy === 'both') return ['treble', 'bass'];
    const clefs = gentleClefs(['treble', 'bass'], set, state);
    if (clefs.length === 1) openGentleStart(set, state, clefs[0]!);
    if (clefs.includes('bass') && m.bassJoins === Infinity) {
      m.bassJoins = n;
      const open = set.groups['treble']!.filter((i) => state.items[i.id]!.unlocked);
      m.recallAtJoin = open.reduce((a, i) => a + recall(state.items[i.id]!, lastNow), 0) / Math.max(1, open.length);
    }
    return clefs;
  };
  const r = simulate({
    mode,
    groups: ['treble', 'bass'],
    groupsFor,
    policy,
    sessions,
    seed,
    onSession: (state, n, now) => {
      lastNow = now;
      const t = silverIn(engine, state, 'treble');
      if (t >= 1) m.firstSilver = Math.min(m.firstSilver, n);
      if (t >= 5) m.fiveSilver = Math.min(m.fiveSilver, n);
      if (silverIn(engine, state, 'bass') >= 1) m.bassSilver = Math.min(m.bassSilver, n);
    },
  });
  m.silver = r.silver;
  return m;
}
