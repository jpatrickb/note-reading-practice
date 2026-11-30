// Melody Boss learner simulations that need their own policies: an honest reader who slips now and then
// (long phrases must stay reachable), and guessers that read the first note and the length.

import { afterEach, describe, expect, it } from 'vitest';
import { type StudentState, level, newStudent } from '../src/core/engine';
import { ITEMS } from '../src/core/items';
import { MELODY_MODE, MELODY_SET, type NoteResult, melodyItem, setNameItSource, submission } from '../src/core/melodyBoss';
import { diatonic, fromDiatonic, noteId, parseNote } from '../src/core/music';
import { type Policy, simulate } from './sim';

afterEach(() => setNameItSource(null));

const CLEFS = ['treble', 'bass'] as const;
type ClefName = (typeof CLEFS)[number];
const answersOf = (clef: ClefName) => MELODY_SET.groups[clef]!.map((i) => MELODY_SET.answerOf(i));

/** A Name It learner model with every note at silver (made up). */
function allSilver(): StudentState {
  const s = newStudent();
  for (const i of ITEMS) Object.assign(s.items[i.id]!, { unlocked: true, best: 1, n: 6, c: 6 });
  return s;
}
const openGate = () => {
  const name = allSilver();
  setNameItSource(() => name);
};

/**
 * An honest reader who has met a phrase once, then plays each note right except a `slip` chance per note
 * (a stray black key; the play screen would show the right note). Says "?" before they know it.
 */
function slipper(slip: number, learnAfter = 1): Policy<string> {
  return {
    answer(id, _target, exposures, _s, rng) {
      const item = melodyItem(id);
      if (exposures < learnAfter) return { answer: null, rtMs: 3000 };
      const results: NoteResult[] = item.pitches.map(() => (rng() < slip ? { mark: 'wrong', key: 'F#1' } : { mark: 'right' }));
      return { answer: submission(item, results), rtMs: 700 * item.pitches.length * (0.75 + 0.5 * rng()) };
    },
    pCorrect: (id, exposures) => (exposures < learnAfter ? 0 : (1 - slip) ** melodyItem(id).pitches.length),
  };
}

const silverish = (state: StudentState, id: string) => ['silver', 'gold'].includes(level(state.items[id]!));

describe('an honest learner with a 3% per-note slip rate: long phrases are reachable', () => {
  function lengthTable(slip: number, clef: ClefName) {
    openGate();
    const RUNS = 20;
    const by = new Map<number, { silver: number; total: number }>();
    let unlocked = 0;
    for (let seed = 1; seed <= RUNS; seed++) {
      const r = simulate({ mode: MELODY_MODE, groups: [clef], policy: slipper(slip), sessions: 40, seed });
      for (const item of MELODY_SET.groups[clef]!) {
        if (!r.state.items[item.id]!.unlocked) continue;
        // among the phrases the kid reached (later ones may simply not have come yet)
        const e = by.get(item.pitches.length) ?? { silver: 0, total: 0 };
        e.total++;
        if (silverish(r.state, item.id)) e.silver++;
        by.set(item.pitches.length, e);
        unlocked++;
      }
    }
    const rate = (lens: number[]) => {
      const es = lens.flatMap((l) => (by.has(l) ? [by.get(l)!] : []));
      return es.reduce((a, e) => a + e.silver, 0) / es.reduce((a, e) => a + e.total, 0);
    };
    const table = Object.fromEntries([...by.keys()].sort().map((l) => [l, +(by.get(l)!.silver / by.get(l)!.total).toFixed(2)]));
    return { short: rate([3, 4]), five: rate([5]), long: rate([6, 7, 8]), table, unlocked: unlocked / RUNS, ladder: MELODY_SET.groups[clef]!.length };
  }

  it('reaches silver on 6-8 note phrases about as often as on 3-4 note phrases, and the ladder does not stall', () => {
    for (const clef of CLEFS) {
      const t = lengthTable(0.03, clef);
      console.info(`slip 3% ${clef}: silver fraction by phrase length`, JSON.stringify(t.table), `opened ${t.unlocked.toFixed(1)} of ${t.ladder}`);
      expect(t.long, clef).toBeGreaterThanOrEqual(0.5 * t.short);
      expect(t.five, clef).toBeGreaterThanOrEqual(0.5 * t.short); // 5 notes get their slip too (allowedMisses(5) = 1)
      expect(t.unlocked / t.ladder, clef).toBeGreaterThan(0.85);
    }
  }, 120_000);
});

/** A guesser who sees the staff: it knows the first note and the length, and picks any phrase that matches. */
const firstNoteAndLength = (clef: ClefName): Policy<string> => ({
  answer: (_id, target, _e, _s, rng) => {
    const parts = target.split(' ');
    const same = answersOf(clef).filter((a) => a.startsWith(`${parts[0]} `) && a.split(' ').length === parts.length);
    return { answer: same[Math.floor(rng() * same.length)]!, rtMs: 300 + 100 * rng() };
  },
  pCorrect: () => 0.2,
});

/** A guesser who knows the first note and the length and walks up or down one step at a time. */
const stepwiseFromFirst = (): Policy<string> => ({
  answer: (_id, target, _e, _s, rng) => {
    const parts = target.split(' ');
    const out = [parts[0]!];
    let d = diatonic(parseNote(parts[0]!));
    for (let i = 1; i < parts.length; i++) {
      d += rng() < 0.5 ? 1 : -1;
      out.push(noteId(fromDiatonic(d)));
    }
    return { answer: out.join(' '), rtMs: 300 + 100 * rng() };
  },
  pCorrect: () => 0.1,
});

describe('guessers that read the first note and the length earn nothing', () => {
  const rate = (policy: () => Policy<string>, clef: ClefName, sessions = 30) => {
    openGate();
    const RUNS = 60;
    let silver = 0;
    let gold = 0;
    let unlocked = 0;
    for (let seed = 1; seed <= RUNS; seed++) {
      const r = simulate({ mode: MELODY_MODE, groups: [clef], policy: policy(), sessions, seed });
      silver += r.silver;
      gold += r.gold;
      unlocked += r.unlocked;
    }
    return { silver: silver / RUNS, gold: gold / RUNS, unlocked: unlocked / RUNS };
  };

  it.each(CLEFS)('a guesser that matches first note and length is held to the informed-guesser bar (%s)', (clef) => {
    const r = rate(() => firstNoteAndLength(clef), clef);
    console.info(`first-note+length guesser ${clef}`, JSON.stringify(r));
    expect(r.silver).toBeLessThanOrEqual(0.03);
    expect(r.gold).toBeLessThanOrEqual(0.03);
    expect(r.unlocked).toBeLessThanOrEqual(0.03);
  }, 120_000);

  it.each(CLEFS)('a stepwise-up-or-down guesser from the first note is held to it too (%s)', (clef) => {
    const r = rate(() => stepwiseFromFirst(), clef);
    console.info(`stepwise guesser ${clef}`, JSON.stringify(r));
    expect(r.silver).toBeLessThanOrEqual(0.03);
    expect(r.gold).toBeLessThanOrEqual(0.03);
    expect(r.unlocked).toBeLessThanOrEqual(0.03);
  }, 120_000);

  it.each(CLEFS)('the stepwise guesser over 10 sessions stays at the informed-guesser bar, with the one-slip rule (%s)', (clef) => {
    const r = rate(() => stepwiseFromFirst(), clef, 10);
    console.info(`stepwise guesser, 10 sessions ${clef}`, JSON.stringify(r));
    expect(r.silver).toBeLessThanOrEqual(0.05);
    expect(r.gold).toBeLessThanOrEqual(0.05);
    expect(r.unlocked).toBeLessThanOrEqual(0.03);
  }, 120_000);
});
