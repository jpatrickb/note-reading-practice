// Step or Skip by ear (#109): a named, shown first note, two notes sound, the kid names the interval and its direction.
// Core: items, gate, drawing. Simulations: guessers (that cannot hear) earn nothing; listeners of every ability, with
// realistic confusions (neighbouring intervals), progress as their ears allow.

import { describe, expect, it } from 'vitest';
import type { StudentState } from '../src/core/engine';
import { LETTERS, diatonic, midi } from '../src/core/music';
import type { SessionMode } from '../src/core/session';
import {
  EAR_ANSWERS,
  EAR_SHARE,
  EAR_GATE_SILVER,
  EAR_GATE_SIZES,
  EAR_OPEN,
  SIZES,
  STEP_SKIP,
  STEP_SKIP_MODE,
  drawEarFirst,
  earHint,
  earPhrase,
  earReady,
  earSecond,
  earWalk,
  sizeBetween,
  stepGroups,
  stepItem,
  stepLabel,
  stepSkipEngine,
} from '../src/core/stepSkip';
import { seededRng } from './helpers';
import { type Policy, honestLearner, masher, randomGuesser, simulate } from './sim';

const hear = STEP_SKIP.groups.hear!;
const pick = <T,>(xs: readonly T[], rng: () => number): T => xs[Math.floor(rng() * xs.length)]!;

/** A learner whose reading lane is well along (12 silver, among them 2nd, 3rd, 5th and 8th; made up): the by-ear gate is open. */
function readyState(): StudentState {
  const s = stepSkipEngine.newStudent();
  for (const i of STEP_SKIP.groups.treble!.slice(0, EAR_GATE_SILVER)) Object.assign(s.items[i.id]!, { unlocked: true, best: 1, n: 6, c: 6 });
  return s;
}
const gateOpen: SessionMode<string> = { ...STEP_SKIP_MODE, engine: { ...stepSkipEngine, newStudent: readyState } };
/** The same mode, exposing the learner so a policy can see which items are open. */
function spyMode(): { mode: SessionMode<string>; state: () => StudentState } {
  let current: StudentState | null = null;
  return { mode: { ...STEP_SKIP_MODE, engine: { ...stepSkipEngine, newStudent: () => (current = readyState()) } }, state: () => current! };
}

describe('the by-ear items', () => {
  it('fourteen items, up and down 2nd to 8th, appended after the reading lanes', () => {
    expect(hear).toHaveLength(14);
    expect(new Set(hear.map((i) => `${i.dir}${i.size}`)).size).toBe(14);
    expect(STEP_SKIP.items).toHaveLength(42);
    expect(STEP_SKIP.items.slice(28).map((i) => i.id)).toEqual(hear.map((i) => i.id));
    expect(hear.every((i) => i.ear)).toBe(true);
  });

  it('every answer names the direction and the size (14 answers on the pad), each item has its own', () => {
    expect(EAR_ANSWERS).toHaveLength(14);
    expect(new Set(hear.map((i) => STEP_SKIP.answerOf(i)))).toEqual(new Set(EAR_ANSWERS));
    expect(STEP_SKIP.answerOf(stepItem('ss:hear:down5'))).toBe('down5');
  });

  it('opens ten items first: the well-separated 2nd, 3rd, 5th and 8th both ways, then the 4th both ways (D104: at least five answers open)', () => {
    expect(EAR_OPEN).toBe(10);
    const open = hear.slice(0, EAR_OPEN);
    expect(new Set(open.map((i) => i.size))).toEqual(new Set([...EAR_GATE_SIZES, 4]));
    expect(new Set(open.map((i) => i.dir))).toEqual(new Set(['up', 'down']));
    expect(new Set(open.map((i) => STEP_SKIP.answerOf(i))).size).toBe(10);
    // The first eight are the well-separated ones; the closest sizes (6th, 7th) come later.
    expect(new Set(hear.slice(0, 8).map((i) => i.size))).toEqual(new Set(EAR_GATE_SIZES));
    expect(hear.slice(EAR_OPEN).map((i) => i.size).sort()).toEqual([6, 6, 7, 7]);
    const fresh = stepSkipEngine.newStudent();
    expect(hear.filter((i) => fresh.items[i.id]!.unlocked)).toHaveLength(10);
    expect(hear.slice(0, 5).map((i) => STEP_SKIP.answerOf(i))).toHaveLength(5);
  });

  it('is gated on reading silver (12 items, among them 2nd, 3rd, 5th and 8th); nobody is placed into it; labels read well', () => {
    const fresh = stepSkipEngine.newStudent();
    expect(earReady(fresh)).toBe(false);
    expect(stepGroups(['treble'], fresh)).toEqual(['treble']);
    expect(stepGroups(['treble'])).toEqual(['treble']);
    expect(stepGroups(['treble', 'bass'], readyState())).toEqual(['treble', 'bass', 'hear']);
    const almost = readyState();
    almost.items['ss:treble:up8']!.best = 0;
    expect(earReady(almost)).toBe(false);
    // Silver on the same size in the OTHER clef or direction counts: the gate is about knowing the size.
    almost.items['ss:bass:down8']!.best = 1;
    expect(earReady(almost)).toBe(true);
    // The sizes alone are not enough: reading must be well along (12 silver), so the ear never slows it.
    const few = stepSkipEngine.newStudent();
    for (const id of ['ss:treble:up2', 'ss:treble:up3', 'ss:treble:up5', 'ss:treble:up8']) few.items[id]!.best = 1;
    expect(earReady(few)).toBe(false);
    expect(EAR_GATE_SILVER).toBe(12);
    // The six later items open only through canUnlock.
    expect(STEP_SKIP.canUnlock!(hear[8]!, fresh)).toBe(false);
    expect(STEP_SKIP.canUnlock!(hear[8]!, readyState())).toBe(true);
    expect(STEP_SKIP.canUnlock!(STEP_SKIP.groups.treble![5]!, fresh)).toBe(true);
    for (const i of hear) expect(STEP_SKIP.placeable!(i)).toBe(false);
    expect(STEP_SKIP.placeable!(STEP_SKIP.groups.treble![0]!)).toBe(true);
    expect(stepLabel('ss:hear:up5')).toBe('a 5th up by ear');
  });

  it('words: the answer reads "a 5th up" and the walk lists the letters; every size has a plain description', () => {
    expect(earPhrase('up5')).toBe('a 5th up');
    expect(earPhrase('down8')).toBe('an 8th down');
    expect(earPhrase('down2')).toBe('a 2nd down');
    expect(earPhrase('5')).toBeNull();
    const item = stepItem('ss:hear:up5');
    const first = { letter: 'C', octave: 4 } as const;
    expect(earWalk(item, first, earSecond(item, first))).toBe('C up to G: C (D) (E) (F) G, a 5th up.');
    for (const n of SIZES) expect(earHint(n)).toMatch(new RegExp(`^An? ${n === 2 ? '2nd' : n === 3 ? '3rd' : n === 8 ? '8th' : `${n}th`}`));
  });
});

describe('drawing the notes', () => {
  it('the first note is a natural in octave 4, the second is exactly the interval away, up or down, and both are audible', () => {
    const rng = seededRng(3);
    for (const item of hear) {
      for (let n = 0; n < 60; n++) {
        const first = drawEarFirst(rng);
        const second = earSecond(item, first);
        expect(first.octave).toBe(4);
        expect(first.acc).toBeUndefined();
        expect(second.acc).toBeUndefined();
        expect(sizeBetween(first, second), item.id).toBe(item.size);
        expect(Math.sign(diatonic(second) - diatonic(first)), item.id).toBe(item.dir === 'up' ? 1 : -1);
        expect(midi(second)).toBeGreaterThanOrEqual(midi({ letter: 'C', octave: 3 }));
        expect(midi(second)).toBeLessThanOrEqual(midi({ letter: 'B', octave: 5 }));
      }
    }
  });

  it('where the first note sits says nothing: every letter comes up for every item, evenly (no direction or size leak)', () => {
    const rng = seededRng(11);
    for (const item of hear) {
      const counts = new Map<string, number>();
      for (let n = 0; n < 700; n++) {
        const letter = drawEarFirst(rng).letter;
        counts.set(letter, (counts.get(letter) ?? 0) + 1);
      }
      expect(counts.size, item.id).toBe(LETTERS.length);
      for (const c of counts.values()) expect(c / 700, item.id).toBeGreaterThan(0.08);
    }
  });
});

// ───────────────────────── guessers who cannot hear ─────────────────────────

const SESSIONS = 10;
const SEEDS = 100;
const BAR = 0.05;
/** A guesser who really hears the direction (a 1-in-5 guess at the size): measured 0.00 to 0.06, so held to 0.09. */
const DIRECTION_ONLY_CEILING = 0.09;

/** Silver and unlocks per run for a policy made from the learner's state (so it can see which items are open). */
function rates(groups: string[], policyOf: (state: () => StudentState) => Policy<string>, sessions = SESSIONS, seeds = SEEDS) {
  let silver = 0;
  let unlocked = 0;
  let gold = 0;
  for (let seed = 1; seed <= seeds; seed++) {
    const { mode, state } = spyMode();
    const r = simulate({ mode, groups, policy: policyOf(state), sessions, seed });
    silver += r.silver;
    unlocked += r.unlocked;
    gold += r.gold;
  }
  return { silver: silver / seeds, unlocked: unlocked / seeds, gold: gold / seeds };
}

const openAnswers = (state: StudentState) => [...new Set(hear.filter((i) => state.items[i.id]!.unlocked).map((i) => STEP_SKIP.answerOf(i)))];
const informed = (state: () => StudentState): Policy<string> => ({
  answer: (_i, _t, _e, _s, rng) => ({ answer: pick(openAnswers(state()), rng), rtMs: 250 + 100 * rng() }),
  pCorrect: () => 0,
});
/** Hears which way it went (an easy thing to hear) but not how far: guesses the size among `sizesOf`. */
const directionOnly =
  (which: 'open' | 'all'): ((state: () => StudentState) => Policy<string>) =>
  (state) => ({
    answer: (id, _t, _e, _s, rng) => {
      const item = stepItem(id);
      const sizes = which === 'all' ? [...SIZES] : [...new Set(hear.filter((i) => state().items[i.id]!.unlocked).map((i) => i.size))];
      return { answer: `${item.dir}${pick(sizes, rng)}`, rtMs: 300 };
    },
    pCorrect: () => 0,
  });
/** Hears the way and whether it was near (2nd, 3rd) or far, but cannot tell neighbours apart: a coin toss within near or far. */
const nearFar =
  (state: () => StudentState): Policy<string> => ({
    answer: (id, _t, _e, _s, rng) => {
      const item = stepItem(id);
      const sizes = [...new Set(hear.filter((i) => state().items[i.id]!.unlocked).map((i) => i.size))].filter((s) => (s <= 3) === (item.size <= 3));
      return { answer: `${item.dir}${pick(sizes, rng)}`, rtMs: 300 };
    },
    pCorrect: () => 0,
  });

const LANE_SETS: string[][] = [['hear'], ['treble', 'hear'], ['bass', 'hear'], ['treble', 'bass', 'hear']];

describe('by ear: guessers that cannot hear earn nothing', () => {
  for (const groups of LANE_SETS) {
    const name = groups.join('+');
    it(`${name}: an informed guesser (answers of the open items) stays at the bar and earns no unlocks`, { timeout: 60000 }, () => {
      const r = rates(groups, informed);
      expect(r.silver, 'silver per run').toBeLessThanOrEqual(BAR);
      expect(r.unlocked, 'unlocks per run').toBeLessThanOrEqual(0.03);
      expect(r.gold).toBe(0);
    });

    it(`${name}: a guesser who hears the direction and guesses the size (among the open sizes, or all seven) stays at the bar`, { timeout: 60000 }, () => {
      for (const which of ['open', 'all'] as const) {
        const r = rates(groups, directionOnly(which));
        // Measured 0.00 to 0.06 per run over these lane sets (SE about 0.02): hearing the direction is real, partial ear knowledge.
        expect(r.silver, `${which} sizes`).toBeLessThanOrEqual(DIRECTION_ONLY_CEILING);
        expect(r.unlocked).toBeLessThanOrEqual(0.03);
      }
    });
  }

  it('over 60 sessions an informed guesser still earns about nothing (Name It plus 0.05 is the bar; this lane is at most 0.05)', { timeout: 120000 }, () => {
    const r = rates(['treble', 'bass', 'hear'], informed, 60, 25);
    expect(r.silver).toBeLessThanOrEqual(BAR);
  });

  it('a random guesser unlocks nothing and falls below 50% recall; a one-button masher unlocks nothing (always "up 8th" included)', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const r = simulate({ mode: gateOpen, groups: ['hear'], policy: randomGuesser(EAR_ANSWERS), sessions: 30, seed });
      expect(r.unlocked).toBe(0);
      expect(r.gold).toBe(0);
      expect(r.silver).toBeLessThanOrEqual(0);
      expect(r.meanRecall).toBeLessThan(0.5);
    }
    for (const button of EAR_ANSWERS) {
      for (let seed = 1; seed <= 3; seed++) {
        const r = simulate({ mode: gateOpen, groups: ['hear'], policy: masher(button, EAR_ANSWERS.length), sessions: 10, seed });
        expect(r.unlocked).toBe(0);
        // The one item whose answer it is may legitimately shine; nothing else.
        expect(r.silver, button).toBeLessThanOrEqual(1);
        const right = r.outcomes.filter((o) => o === 'correct').length;
        expect(right / r.outcomes.length, button).toBeLessThan(0.3);
      }
    }
  });

  it('"always the biggest" or "always the same direction" is no shortcut: the answers are spread evenly over the open items', () => {
    const r = simulate({ mode: gateOpen, groups: ['hear'], policy: honestLearner({ learnAfter: 0, answerSpace: EAR_ANSWERS }), sessions: 10, seed: 4 });
    const items = r.picks.map((id) => stepItem(id));
    const up = items.filter((i) => i.dir === 'up').length / items.length;
    expect(up).toBeGreaterThan(0.35);
    expect(up).toBeLessThan(0.65);
    for (const size of EAR_GATE_SIZES) expect(items.filter((i) => i.size === size).length / items.length, `size ${size}`).toBeGreaterThan(0.1);
    // The same answer twice in a row stays rare.
    const answers = r.picks.map((id) => stepSkipEngine.answerOf(id));
    expect(answers.filter((a, i) => i > 0 && a === answers[i - 1]).length / answers.length).toBeLessThan(0.1);
  });
});

describe('by ear: honest partial hearing (reported, not hidden)', () => {
  /**
   * RESIDUAL. A listener who hears the direction and whether it was near (2nd, 3rd) or far (5th, 8th) but cannot yet tell the
   * neighbours apart is guessing among a few answers. That IS genuine (contour) ear skill, and it earns some silver: measured per
   * run (100 seeds) 0.91 at 10 sessions and 1.88 at 40 (of 14 items; no unlocks). Ten items open (the 4th included) cut it from
   * 1.57 / 3.59 with eight. The ceilings are asserted so a regression shows.
   */
  it('hears direction and near/far only: stays under its measured ceiling', { timeout: 120000 }, () => {
    expect(rates(['hear'], nearFar).silver).toBeLessThanOrEqual(1.2);
    expect(rates(['hear'], nearFar, 40).silver).toBeLessThanOrEqual(2.4);
    expect(rates(['hear'], nearFar).unlocked).toBeLessThanOrEqual(0.1);
  });
});

// ───────────────────────── listeners with real ears ─────────────────────────

/**
 * A listener right with probability `accuracy`. When wrong, mostly a NEIGHBOURING interval (one size off, same direction: 70%),
 * sometimes two off (20%), and now and then the wrong direction with the right size (10%) - not a uniform pick.
 */
function listener(accuracy: number): Policy<string> {
  return {
    answer(id, target, _e, _s, rng) {
      const jitter = 0.75 + 0.5 * rng();
      if (rng() < accuracy) return { answer: target, rtMs: 3000 * jitter };
      const item = stepItem(id);
      const r = rng();
      let size: number = item.size;
      let dir = item.dir;
      if (r < 0.7) size += rng() < 0.5 ? -1 : 1;
      else if (r < 0.9) size += rng() < 0.5 ? -2 : 2;
      else dir = dir === 'up' ? 'down' : 'up';
      if (size < 2 || size > 8) size = item.size <= 4 ? item.size + 1 : item.size - 1;
      return { answer: `${dir}${size}`, rtMs: 3500 * jitter };
    },
    pCorrect: () => accuracy,
  };
}

describe('by ear: listeners at 60, 75, 85 and 95% (neighbour confusions) with the gate open', () => {
  // Measured per run over 40 seeds (14 items; "unl" = the six later items): 10 sessions / 40 sessions
  //   60%: silver 3.8 / 7.0, unlocks 0 / 0, recall 0.37    (hears a little: some intervals, never the close ones)
  //   75%: silver 8.7 / 13.4, unlocks 2.9 / 5.6, recall 0.65
  //   85%: silver 13.3 / 14.0, unlocks 6.0 / 6.0, recall 0.81
  //   95%: silver 14.0 / 14.0, unlocks 6.0 / 6.0, recall 0.92
  const table = (accuracy: number, sessions: number) => {
    let silver = 0;
    let unlocked = 0;
    let recall = 0;
    const seeds = 40;
    for (let seed = 1; seed <= seeds; seed++) {
      const r = simulate({ mode: gateOpen, groups: ['hear'], policy: listener(accuracy), sessions, seed });
      silver += r.silver;
      unlocked += r.unlocked;
      recall += r.meanRecall;
    }
    return { silver: silver / seeds, unlocked: unlocked / seeds, recall: recall / seeds };
  };

  it('95% and 85% earn nearly everything in 10 sessions, 75% most of it, 60% some', { timeout: 120000 }, () => {
    expect(table(0.95, 10).silver).toBeGreaterThanOrEqual(12);
    expect(table(0.95, 10).unlocked).toBeGreaterThanOrEqual(3);
    expect(table(0.85, 10).silver).toBeGreaterThanOrEqual(11);
    expect(table(0.85, 10).unlocked).toBeGreaterThanOrEqual(3);
    expect(table(0.75, 10).silver).toBeGreaterThanOrEqual(6);
    expect(table(0.75, 10).unlocked).toBeGreaterThanOrEqual(1);
    expect(table(0.6, 10).silver).toBeGreaterThanOrEqual(2);
  });

  it('at 40 sessions even the 75% listener has earned everything, and the 60% listener is well on the way', { timeout: 120000 }, () => {
    expect(table(0.75, 40).silver).toBeGreaterThanOrEqual(12);
    expect(table(0.6, 40).silver).toBeGreaterThanOrEqual(5);
  });

  it('keeps what they learned: recall stays high for good ears', { timeout: 120000 }, () => {
    expect(table(0.95, 10).recall).toBeGreaterThan(0.85);
    expect(table(0.85, 10).recall).toBeGreaterThan(0.75);
  });
});

describe('by ear: an honest learner who says "?" until they know', () => {
  it('earns real progress and unlocks the close intervals', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const r = simulate({ mode: gateOpen, groups: ['hear'], policy: honestLearner({ learnAfter: 2, answerSpace: EAR_ANSWERS }), sessions: 10, seed });
      expect(r.silver, `seed ${seed}`).toBeGreaterThanOrEqual(3);
      expect(r.unlocked, `seed ${seed}`).toBeGreaterThanOrEqual(1);
      expect(r.meanRecall, `seed ${seed}`).toBeGreaterThan(0.69);
    }
  });
});

// ───────────────────────── by ear mixed with reading ─────────────────────────

/** A reading learner (knows an item after two sightings, "?" before) who also has an ear of accuracy `acc` (null: says "?" to every ear question). */
const readerWithEar = (acc: number | null): Policy<string> => {
  const ear = acc === null ? null : listener(acc);
  return {
    answer(id, target, exposures, skillExposures, rng) {
      if (!stepItem(id).ear) return exposures >= 2 ? { answer: target, rtMs: 2000 * (0.75 + 0.5 * rng()) } : { answer: null, rtMs: 4000 * (0.75 + 0.5 * rng()) };
      return ear ? ear.answer(id, target, exposures, skillExposures, rng) : { answer: null, rtMs: 3000 };
    },
    pCorrect: () => 1,
  };
};

describe('by ear mixed with reading: a capped share, and reading is not slowed', () => {
  const run = (acc: number | null, withEar: boolean, sessions: number, seeds = 30) => {
    let reading = 0;
    let ear = 0;
    let share = 0;
    let worstSession = 0;
    for (let seed = 1; seed <= seeds; seed++) {
      const r = simulate({
        mode: STEP_SKIP_MODE,
        groups: ['treble', 'hear'],
        groupsFor: (st: StudentState) => (withEar ? stepGroups(['treble'], st) : ['treble']),
        policy: readerWithEar(acc),
        sessions,
        seed,
      });
      reading += STEP_SKIP.items.filter((i) => !i.ear && r.state.items[i.id]!.best >= 1).length;
      ear += STEP_SKIP.items.filter((i) => i.ear && r.state.items[i.id]!.best >= 1).length;
      share += r.picks.filter((id) => id.startsWith('ss:hear')).length / r.picks.length;
      const per = r.picks.length / r.sessions.length;
      for (let n = 0; n < r.sessions.length; n++) worstSession = Math.max(worstSession, r.picks.slice(n * per, (n + 1) * per).filter((id) => id.startsWith('ss:hear')).length / per);
    }
    return { reading: reading / seeds, ear: ear / seeds, share: share / seeds, worstSession };
  };

  // Measured per run (40 seeds), reading silver of 14 / ear silver of 14 / ear share of questions:
  //                  10 sessions           30 sessions            60 sessions
  //   reading only   12.57 / 0 / 0         14.0 / 0 / 0           14.0 / 0 / 0
  //   ear 60%        12.45 / 0.0 / 0.01    14.0 / 2.5 / 0.21      14.0 / 4.8 / 0.26
  //   ear 75%        12.47 / 0.0 / 0.01    14.0 / 7.2 / 0.22      14.0 / 12.2 / 0.27
  //   ear 85%        12.45 / 0.1 / 0.01    14.0 / 12.3 / 0.22     14.0 / 13.9 / 0.27
  //   ear 95%        12.47 / 0.1 / 0.01    14.0 / 14.0 / 0.22     14.0 / 14.0 / 0.28
  // The ear joins once reading is well along (12 silver), so it does not slow reading: at 10 sessions reading silver is within
  // noise of reading-only. With the gate at the sizes alone it cost 3 of 12.6 (the ear took a quarter of the questions early).
  it('reading silver at 10 sessions is within noise of reading-only for every ear (60 to 95%)', { timeout: 180000 }, () => {
    const base = run(null, false, 10).reading;
    for (const acc of [0.6, 0.75, 0.85, 0.95]) expect(Math.abs(run(acc, true, 10).reading - base), `ear ${acc}`).toBeLessThanOrEqual(0.6);
  });

  it('the ear lane is about a third of a session at most when mixed with reading, in every session', { timeout: 180000 }, () => {
    for (const acc of [0.75, 0.95]) {
      const r = run(acc, true, 30);
      expect(r.share, `ear ${acc}`).toBeLessThanOrEqual(EAR_SHARE + 0.02);
      expect(r.worstSession, `ear ${acc}`).toBeLessThanOrEqual(0.4);
    }
  });

  it('listeners still earn the ear lane in time: 85% in 30 sessions, 75% in 60', { timeout: 180000 }, () => {
    expect(run(0.85, true, 30).ear).toBeGreaterThanOrEqual(11);
    expect(run(0.75, true, 60).ear).toBeGreaterThanOrEqual(11);
    expect(run(0.6, true, 60).ear).toBeGreaterThanOrEqual(3);
  });
});
