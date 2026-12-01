// Step or Skip (#44): the answer space is wide (D63), the drawn notes match the interval and stay on
// the staff, and the mode is hard to game: a guesser or masher gains nothing, an honest learner progresses.

import { describe, expect, it } from 'vitest';
import { diatonic, staffPosition } from '../src/core/music';
import {
  DRAW_RANGE,
  STEP_ANSWERS,
  STEP_SKIP,
  STEP_SKIP_MODE,
  drawNotes,
  drawPairs,
  moveWord,
  sizeBetween,
  stepHint,
  stepLabel,
  walkLine,
} from '../src/core/stepSkip';
import { seededRng } from './helpers';
import { honestLearner, masher, randomGuesser, simulate } from './sim';

const items = STEP_SKIP.items.filter((i) => !i.ear); // the reading lanes (the by-ear lane is in step-skip-ear.test.ts)
const GROUPS = ['treble', 'bass'];

describe('Step or Skip items', () => {
  it('offers seven answers (2nd to 8th), well above the D63 floor of five', () => {
    expect(STEP_ANSWERS).toEqual(['2', '3', '4', '5', '6', '7', '8']);
    expect(new Set(items.map((i) => STEP_SKIP.answerOf(i)))).toEqual(new Set(STEP_ANSWERS));
  });

  it('has every size going up and down in each clef, 28 items', () => {
    expect(items).toHaveLength(28);
    for (const clef of GROUPS) expect(new Set(STEP_SKIP.groups[clef]!.map((i) => `${i.dir}${i.size}`)).size).toBe(14);
  });

  it('opens with different answers', () => {
    for (const clef of GROUPS) {
      const answers = STEP_SKIP.groups[clef]!.map((i) => STEP_SKIP.answerOf(i));
      expect(new Set(answers.slice(0, STEP_SKIP.initialUnlock)).size).toBe(STEP_SKIP.initialUnlock);
    }
  });
});

describe('drawing the two notes', () => {
  it('always matches the interval, direction and clef, within the staff (no ledger lines)', () => {
    const rng = seededRng(5);
    for (const item of items) {
      expect(drawPairs(item).length, item.id).toBeGreaterThanOrEqual(2);
      for (let n = 0; n < 40; n++) {
        const [a, b] = drawNotes(item, rng);
        expect(sizeBetween(a, b), item.id).toBe(item.size);
        expect(Math.sign(diatonic(b) - diatonic(a)), item.id).toBe(item.dir === 'up' ? 1 : -1);
        for (const note of [a, b]) {
          expect(note.acc, item.id).toBeUndefined();
          const pos = staffPosition(note, item.clef);
          expect(pos).toBeGreaterThanOrEqual(DRAW_RANGE.low);
          expect(pos).toBeLessThanOrEqual(DRAW_RANGE.high);
        }
      }
    }
  });

  it('varies: the same item draws several different pairs', () => {
    const rng = seededRng(2);
    const item = STEP_SKIP.get('ss:treble:up2');
    const seen = new Set(Array.from({ length: 60 }, () => drawNotes(item, rng).map((n) => n.letter + n.octave).join()));
    expect(seen.size).toBeGreaterThanOrEqual(6);
  });
});

describe('wording', () => {
  it('names steps, skips and leaps, and writes the letter walk after the answer', () => {
    expect([2, 3, 4, 8].map(moveWord)).toEqual(['step', 'skip', 'leap', 'leap']);
    expect(walkLine({ letter: 'E', octave: 4 }, { letter: 'G', octave: 4 })).toBe('E to G: E (F) G, a skip, a 3rd.');
    expect(walkLine({ letter: 'C', octave: 5 }, { letter: 'C', octave: 4 })).toContain('an 8th');
    expect(stepLabel('ss:bass:down8')).toBe('an 8th down (bass clef)');
    for (const n of [2, 3, 4, 8]) expect(stepHint(n).length).toBeGreaterThan(20);
  });
});

describe('Step or Skip is hard to game', () => {
  const run = (policy: Parameters<typeof simulate<string>>[0]['policy'], sessions: number, seed: number) =>
    simulate({ mode: STEP_SKIP_MODE, groups: GROUPS, policy, sessions, seed });

  it('a guesser (1 in 7) earns no silver, unlocks nothing and loses ground, across many seeds', () => {
    let silver = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const r = run(randomGuesser(STEP_ANSWERS), 30, seed);
      silver += r.silver;
      expect(r.unlocked, `seed ${seed}`).toBe(0);
      expect(r.gold, `seed ${seed}`).toBe(0);
      expect(r.meanRecall, `seed ${seed}`).toBeLessThan(0.5);
    }
    expect(silver / 30, 'silvers per 600 guesses').toBeLessThan(0.1);
  });

  it('a masher of any one button earns nothing', () => {
    for (const button of STEP_ANSWERS) {
      for (let seed = 1; seed <= 8; seed++) {
        const r = run(masher(button, STEP_ANSWERS.length), 10, seed);
        expect(r.unlocked, `${button} ${seed}`).toBe(0);
        expect(r.silver, `${button} ${seed}`).toBeLessThanOrEqual(GROUPS.length);
      }
    }
  });

  it('an honest learner who says "?" until they know unlocks the first items and earns silver quickly', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const r = run(honestLearner({ learnAfter: 2, answerSpace: STEP_ANSWERS }), 10, seed);
      expect(r.unlocked, `seed ${seed}`).toBeGreaterThanOrEqual(1);
      expect(r.silver, `seed ${seed}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('an informed guesser (only the answers of the first open items) earns about what a Name It guesser does', () => {
    const early = STEP_SKIP.groups.treble!.slice(0, STEP_SKIP.initialUnlock).map((i) => STEP_SKIP.answerOf(i));
    const SEEDS = 60;
    let silver = 0;
    for (let seed = 1; seed <= SEEDS; seed++) silver += run(randomGuesser(early), 10, seed).silver;
    expect(silver / SEEDS, 'silvers per run').toBeLessThanOrEqual(0.03);
  });
});
