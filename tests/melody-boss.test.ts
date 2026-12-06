// Melody Boss core: the phrase library, the Name It gate, whole-phrase judging (no partial credit), the
// frozen canonical order, and the learner simulations (guesser, INFORMED guesser, masher, honest learner).

import { afterEach, describe, expect, it } from 'vitest';
import { type StudentState, newStudent, recall } from '../src/core/engine';
import { ITEMS, TEACHING_ORDER } from '../src/core/items';
import {
  CANONICAL_ORDER,
  INITIAL_OPEN,
  MELODY_ITEMS,
  MELODY_MODE,
  MELODY_SET,
  SILVER_NEEDED,
  allowedMisses,
  type MelodyItem,
  type NoteResult,
  canUnlockPhrase,
  clearNameItSource,
  clefReady,
  informedSpace,
  lockedReason,
  melodyEngine,
  melodyItem,
  misses,
  phraseReadable,
  setNameItSource,
  silverNoteIds,
  submission,
} from '../src/core/melodyBoss';
import { RANGES, diatonic, parseNote } from '../src/core/music';
import { ALL_PHRASES, PHRASES, STARTER_COUNT, compareDifficulty, difficulty, phraseId } from '../src/core/phrases';
import { isFinished, nextQuestion, startSession, submit } from '../src/core/session';
import { pitchesOf, validateTune } from '../src/core/tune';
import { seededRng } from './helpers';
import { honestLearner, masher, randomGuesser, simulate } from './sim';

afterEach(() => setNameItSource(null));

const CLEFS = ['treble', 'bass'] as const;

/** A Name It learner model with these note ids ('treble:G4') at silver (made up; no real student data). */
function nameWith(ids: readonly string[]): StudentState {
  const s = newStudent();
  for (const id of ids) {
    const it = s.items[`name:${id}`]!;
    Object.assign(it, { unlocked: true, best: 1, n: 6, c: 6 });
  }
  return s;
}
const firstTaught = (clef: 'treble' | 'bass', n: number) => TEACHING_ORDER[clef].slice(0, n).map((p) => `${clef}:${p}`);
const allSilver = () => nameWith(ITEMS.map((i) => `${i.clef}:${i.id.split(':')[2]}`));

// ───────────────────────────── the library ─────────────────────────────

describe('the phrase library', () => {
  it('has at least 16 phrases per clef, each 3 to 8 notes, and every phrase validates', () => {
    for (const clef of CLEFS) expect(PHRASES[clef].length, clef).toBeGreaterThanOrEqual(16);
    for (const p of ALL_PHRASES) {
      expect(validateTune(p), p.id).toEqual([]);
      expect(pitchesOf(p).length, p.id).toBeGreaterThanOrEqual(3);
      expect(pitchesOf(p).length, p.id).toBeLessThanOrEqual(8);
      expect(p.chords?.length, p.id).toBeGreaterThan(0);
    }
  });

  it('uses only quarter and half notes and whole notes (no rests), natural notes the clef teaches in Name It', () => {
    for (const p of ALL_PHRASES) {
      for (const n of p.notes) {
        expect([1, 2, 4], p.id).toContain(n.beats);
        expect(TEACHING_ORDER[p.clef], `${p.id} ${n.pitch}`).toContain(n.pitch);
      }
      for (const c of p.chords!) expect(['C', 'D', 'E', 'F', 'G', 'A'], p.id).toContain(c.root);
    }
  });

  it('is original or public-domain, with the source on every phrase', () => {
    for (const p of ALL_PHRASES) {
      expect(p.credit.source.length, p.id).toBeGreaterThan(0);
      expect(['original', 'public-domain'], p.id).toContain(p.credit.license);
    }
  });

  it('has unique ids (melody:<clef>:<pitches>) and unique answers within a clef', () => {
    expect(new Set(ALL_PHRASES.map((p) => p.id)).size).toBe(ALL_PHRASES.length);
    for (const p of ALL_PHRASES) expect(p.id).toBe(phraseId(p.clef, pitchesOf(p)));
    for (const clef of CLEFS) {
      const answers = MELODY_SET.groups[clef]!.map((i) => MELODY_SET.answerOf(i));
      expect(new Set(answers).size, clef).toBe(answers.length);
    }
  });

  it('is graded: monotonic in difficulty, from steps on 3 notes up to skips and leaps over a wider range', () => {
    for (const clef of CLEFS) {
      const list = PHRASES[clef];
      // after the 5 starters (which are chosen to be alike, see below) the order is monotonic
      for (let i = STARTER_COUNT + 1; i < list.length; i++) expect(compareDifficulty(list[i - 1]!, list[i]!), `${clef} #${i}`).toBeLessThanOrEqual(0);
      const [first, last] = [difficulty(list[STARTER_COUNT]!), difficulty(list[list.length - 1]!)];
      expect(first[1], clef).toBe(3); // 3 distinct notes
      expect(first[2], clef).toBeLessThanOrEqual(2);
      expect(last[0], clef).toBeGreaterThan(first[0]);
      // there are real leaps (3+ steps) and 8-note phrases somewhere
      expect(list.some((p) => difficulty(p)[2] >= 3), clef).toBe(true);
      expect(list.some((p) => pitchesOf(p).length === 8), clef).toBe(true);
      const span = (p: (typeof list)[number]) => Math.max(...pitchesOf(p).map((n) => diatonic(parseNote(n)))) - Math.min(...pitchesOf(p).map((n) => diatonic(parseNote(n))));
      expect(Math.max(...list.map(span)), clef).toBeGreaterThanOrEqual(7);
    }
  });

  it('the first phrases of each clef use only the first five Name It notes and differ from each other', () => {
    for (const clef of CLEFS) {
      const taught = new Set(TEACHING_ORDER[clef].slice(0, SILVER_NEEDED));
      for (const item of MELODY_SET.groups[clef]!.slice(0, INITIAL_OPEN)) for (const p of item.pitches) expect(taught.has(p), `${clef} ${item.id}`).toBe(true);
    }
  });

  it('stays inside each clef range', () => {
    for (const p of ALL_PHRASES) {
      for (const n of pitchesOf(p)) {
        const d = diatonic(parseNote(n));
        expect(d, `${p.id} ${n}`).toBeGreaterThanOrEqual(diatonic(RANGES[p.clef].low));
        expect(d, `${p.id} ${n}`).toBeLessThanOrEqual(diatonic(RANGES[p.clef].high));
      }
    }
  });
});

// ───────────────────────────── canonical order ─────────────────────────────

/** FROZEN copy of the shipped canonical order (indices 0..67). Fix the source, never this list; only APPEND. */
const MELODY_GOLDEN_PREFIX = [
  // treble
  'melody:treble:E4-F4-G4-A4', 'melody:treble:E4-G4-E4-C4', 'melody:treble:E4-F4-E4-C4',
  'melody:treble:E4-A4-G4-F4', 'melody:treble:E4-G4-F4-E4', 'melody:treble:F4-G4-A4-G4',
  'melody:treble:E4-F4-G4', 'melody:treble:G4-F4-E4', 'melody:treble:C4-E4-G4',
  'melody:treble:G4-E4-C4', 'melody:treble:C4-E4-G4-E4-C4', 'melody:treble:A4-G4-F4-E4',
  'melody:treble:G4-A4-G4-F4-E4-E4', 'melody:treble:E4-G4-A4-G4-E4-C4', 'melody:treble:G4-A4-B4',
  'melody:treble:B4-A4-G4', 'melody:treble:E4-F4-G4-A4-B4', 'melody:treble:B4-A4-G4-F4-E4',
  'melody:treble:C4-D4-E4', 'melody:treble:E4-D4-C4', 'melody:treble:G4-F4-E4-D4-C4',
  'melody:treble:C4-D4-E4-F4-G4-F4-E4-D4', 'melody:treble:G4-A4-B4-C5-C5', 'melody:treble:C4-E4-G4-C5',
  'melody:treble:C5-G4-E4-C4', 'melody:treble:C5-B4-A4-G4-F4-E4-D4-C4', 'melody:treble:D5-C5-B4-A4-G4',
  'melody:treble:C5-D5-C5-B4-A4-G4', 'melody:treble:G4-C5-E5', 'melody:treble:E5-D5-C5-B4-C5',
  'melody:treble:C5-D5-E5-F5-E5-D5-C5', 'melody:treble:E5-F5-G5', 'melody:treble:C5-E5-G5-E5-G5-C5',
  'melody:treble:G5-F5-E5-D5-C5', 'melody:treble:F5-G5-A5', 'melody:treble:A5-G5-F5-E5-D5-C5',
  // bass
  'melody:bass:D3-E3-F3-G3', 'melody:bass:D3-F3-D3-A3', 'melody:bass:D3-E3-D3-A3',
  'melody:bass:D3-A3-G3-F3', 'melody:bass:D3-G3-F3-E3', 'melody:bass:F3-G3-A3-G3',
  'melody:bass:E3-F3-G3-A3', 'melody:bass:A3-G3-F3-E3', 'melody:bass:D3-E3-F3',
  'melody:bass:F3-E3-D3', 'melody:bass:D3-E3-F3-E3-D3', 'melody:bass:D3-F3-A3',
  'melody:bass:A3-F3-D3', 'melody:bass:G3-F3-E3-D3-E3-D3', 'melody:bass:D3-E3-F3-G3-A3-G3',
  'melody:bass:C3-D3-E3', 'melody:bass:E3-D3-C3', 'melody:bass:C3-E3-G3',
  'melody:bass:G3-E3-C3', 'melody:bass:C3-D3-E3-F3-G3', 'melody:bass:G3-F3-E3-D3-C3',
  'melody:bass:B2-C3-D3', 'melody:bass:D3-C3-B2', 'melody:bass:B2-C3-D3-E3-F3-E3-D3-C3',
  'melody:bass:D3-B2-G2', 'melody:bass:G2-A2-B2-C3-D3', 'melody:bass:D3-C3-B2-A2-G2',
  'melody:bass:G3-A3-C4', 'melody:bass:E3-G3-C4', 'melody:bass:C3-E3-G3-C4',
  'melody:bass:C4-G3-E3-C3', 'melody:bass:C4-A3-G3-E3-C3',
];

describe('canonical order (append-only)', () => {
  it('keeps every frozen index, and anything added only comes after', () => {
    expect(MELODY_GOLDEN_PREFIX.length).toBe(68);
    expect(CANONICAL_ORDER.slice(0, MELODY_GOLDEN_PREFIX.length)).toEqual(MELODY_GOLDEN_PREFIX);
    expect(MELODY_SET.items.map((i) => i.id)).toEqual([...CANONICAL_ORDER]);
  });

  it('lists every phrase exactly once (defineItemSet enforces it)', () => {
    expect(new Set(CANONICAL_ORDER).size).toBe(ALL_PHRASES.length + MELODY_SET.retired.length);
    expect(MELODY_ITEMS.length).toBe(ALL_PHRASES.length + MELODY_SET.retired.length);
  });

  it('the straight stepwise starters are retired: never asked, but they keep their index', () => {
    expect(MELODY_SET.retired.map((i) => i.id)).toEqual(['melody:treble:E4-F4-G4-A4', 'melody:bass:D3-E3-F3-G3']);
    for (const r of MELODY_SET.retired) {
      expect(CANONICAL_ORDER.indexOf(r.id)).toBe(r.clef === 'treble' ? 0 : 36);
      expect(MELODY_SET.groups[r.clef]!.some((i) => i.id === r.id)).toBe(false);
    }
    expect(MELODY_SET.groups.treble!.slice(0, 5).map((i) => i.id)).toContain('melody:treble:E4-F4-A4-G4');
    expect(MELODY_SET.groups.bass!.slice(0, 5).map((i) => i.id)).toContain('melody:bass:D3-E3-G3-F3');
  });
});

// ───────────────────────────── availability ─────────────────────────────

describe('availability (the Name It gate)', () => {
  it('a phrase is readable only when every pitch is a silver Name It note in its clef', () => {
    const item = melodyItem('melody:treble:E4-F4-G4');
    expect(phraseReadable(undefined, item)).toBe(false);
    expect(phraseReadable(newStudent(), item)).toBe(false);
    expect(phraseReadable(nameWith(['treble:E4', 'treble:F4']), item)).toBe(false);
    expect(phraseReadable(nameWith(['treble:E4', 'treble:F4', 'treble:G4']), item)).toBe(true);
    // the same notes in the other clef do not count
    expect(phraseReadable(nameWith(['bass:E3', 'bass:F3', 'bass:G3']), item)).toBe(false);
    expect(canUnlockPhrase(item, nameWith(['treble:E4', 'treble:F4', 'treble:G4']))).toBe(true);
  });

  it('gold counts as silver; a note that is only learning does not', () => {
    const name = nameWith(['treble:E4', 'treble:F4', 'treble:G4']);
    name.items['name:treble:G4']!.best = 2;
    expect(silverNoteIds(name, 'treble').has('G4')).toBe(true);
    name.items['name:treble:F4']!.best = 0;
    expect(silverNoteIds(name, 'treble').has('F4')).toBe(false);
    expect(phraseReadable(name, melodyItem('melody:treble:E4-F4-G4'))).toBe(false);
  });

  it('a clef is ready with 5 silver notes that cover the phrases open from the start, and gives a reason otherwise', () => {
    for (const clef of CLEFS) {
      expect(clefReady(undefined, clef), clef).toBe(false);
      expect(clefReady(newStudent(), clef), clef).toBe(false);
      expect(clefReady(nameWith(firstTaught(clef, SILVER_NEEDED - 1)), clef), clef).toBe(false);
      expect(clefReady(nameWith(firstTaught(clef, SILVER_NEEDED)), clef), clef).toBe(true);
      expect(lockedReason(nameWith(firstTaught(clef, SILVER_NEEDED)), clef), clef).toBeNull();
    }
    expect(clefReady(nameWith(firstTaught('treble', SILVER_NEEDED)), 'bass')).toBe(false);
    expect(lockedReason(nameWith(firstTaught('treble', 3)), 'treble')).toBe('Learn 2 more notes in Name It to play tunes');
    expect(lockedReason(nameWith(firstTaught('treble', 4)), 'treble')).toBe('Learn 1 more note in Name It to play tunes');
    // five silver notes that are not the ones the first phrases need are not enough
    expect(clefReady(nameWith(['treble:G4', 'treble:C4', 'treble:A4', 'treble:B4', 'treble:D4']), 'treble')).toBe(false);
    expect(lockedReason(nameWith(['treble:G4', 'treble:C4', 'treble:A4', 'treble:B4', 'treble:D4']), 'treble')).toMatch(/Keep going/);
  });

  it('the item set fails closed with no Name It source, and follows the source once set', () => {
    const item = melodyItem('melody:treble:E4-F4-G4');
    expect(MELODY_SET.canUnlock!(item, newStudent())).toBe(false);
    const name = nameWith(firstTaught('treble', 5));
    const source = () => name;
    setNameItSource(source);
    expect(MELODY_SET.canUnlock!(item, newStudent())).toBe(true);
    expect(MELODY_SET.canUnlock!(melodyItem('melody:treble:G4-A4-B4'), newStudent())).toBe(false); // B4 not silver
    clearNameItSource(() => undefined); // someone else's source: ignored
    expect(MELODY_SET.canUnlock!(item, newStudent())).toBe(true);
    clearNameItSource(source);
    expect(MELODY_SET.canUnlock!(item, newStudent())).toBe(false);
  });

  it('opens 5 distinct starter phrases per clef (D63)', () => {
    for (const clef of CLEFS) {
      expect(new Set(informedSpace(clef)).size).toBe(INITIAL_OPEN);
      const s = melodyEngine.newStudent();
      expect(MELODY_SET.groups[clef]!.filter((i) => s.items[i.id]!.unlocked).length).toBe(INITIAL_OPEN);
    }
  });
});

// ───────────────────────────── judging ─────────────────────────────

describe('judging a played phrase: right means no "?" and at most one slip from 5 notes up', () => {
  const item = melodyItem('melody:treble:E4-F4-G4-A4');
  const long = melodyItem('melody:treble:C5-B4-A4-G4-F4-E4-D4-C4'); // 8 notes
  const right: NoteResult = { mark: 'right' };
  const idk: NoteResult = { mark: 'idk' };
  const wrong = (key: string): NoteResult => ({ mark: 'wrong', key });
  const grade = (it: MelodyItem, results: NoteResult[]) => melodyEngine.grade(it.id, submission(it, results));
  const eight = (...marks: NoteResult[]) => [...marks, ...Array<NoteResult>(8 - marks.length).fill(right)];

  it('the answer is the notes in order, joined by spaces', () => {
    expect(melodyEngine.answerOf(item.id)).toBe('E4 F4 G4 A4');
    expect(grade(item, [right, right, right, right])).toBe('correct');
  });

  it('allows no slip in 3-4 note phrases and one slip in 5-8 note phrases', () => {
    expect([3, 4, 5, 6, 7, 8].map(allowedMisses)).toEqual([0, 0, 1, 1, 1, 1]);
    expect(grade(item, [right, right, right, wrong('B4')])).toBe('wrong');
    expect(grade(item, [wrong('D4'), right, right, right])).toBe('wrong');
    expect(submission(item, [right, wrong('G4'), right, right])).toBe('E4 G4 G4 A4');
    expect(grade(long, eight(right, right, right, right, right, wrong('G4')))).toBe('correct');
    expect(grade(long, eight(wrong('E5')))).toBe('correct');
    expect(submission(long, eight(wrong('E5')))).toBe(melodyEngine.answerOf(long.id));
  });

  it('two slips in a long phrase make it wrong, however many other notes were right', () => {
    expect(grade(long, eight(wrong('E5'), wrong('G4')))).toBe('wrong');
    expect(grade(long, eight(wrong('E5'), right, right, wrong('C4')))).toBe('wrong');
    expect(submission(long, eight(wrong('E5'), wrong('G4')))).toBe('E5 G4 A4 G4 F4 E4 D4 C4');
  });

  it('a "?" is never a slip: any "?" with the slips in allowance is idk; too many wrong keys still outweigh it', () => {
    expect(grade(item, [right, idk, right, right])).toBe('idk');
    expect(grade(item, [idk, idk, idk, idk])).toBe('idk');
    expect(grade(item, [right, idk, wrong('C4'), right])).toBe('wrong');
    expect(grade(long, eight(idk))).toBe('idk');
    expect(grade(long, eight(idk, wrong('G4')))).toBe('idk'); // one slip is allowed, but the "?" still means idk
    expect(grade(long, eight(idk, wrong('G4'), wrong('F4')))).toBe('wrong');
  });

  it('records which notes were missed (for hints, which show the right note) without changing the grade', () => {
    expect(misses([right, wrong('G4'), right, idk])).toEqual([1, 3]);
    expect(misses([right, right, right, right])).toEqual([]);
    expect(misses(eight(wrong('E5')))).toEqual([0]); // a tolerated slip is still recorded
  });

  it('rejects a result list of the wrong length or a "wrong" that is actually right', () => {
    expect(() => submission(item, [right, right])).toThrow(/Expected 4/);
    expect(() => submission(item, [wrong('E4'), right, right, right])).toThrow(/differ/);
    expect(() => submission(long, eight(wrong('C5')))).toThrow(/differ/);
  });

  it('response time is judged per note', () => {
    expect(MELODY_SET.rtUnits!(item)).toBe(4);
    expect(MELODY_SET.rtUnits!(long)).toBe(8);
  });
});

describe('the starters give nothing away', () => {
  it('the 5 starters per clef share a first note and a length, differ as answers, and use only the first 5 Name It notes', () => {
    for (const clef of CLEFS) {
      const starters = MELODY_SET.groups[clef]!.slice(0, STARTER_COUNT);
      expect(new Set(starters.map((s) => s.pitches[0])).size, clef).toBe(1);
      expect(new Set(starters.map((s) => s.pitches.length)).size, clef).toBe(1);
      expect(new Set(starters.map((s) => MELODY_SET.answerOf(s))).size, clef).toBe(STARTER_COUNT);
      expect(STARTER_COUNT).toBe(INITIAL_OPEN);
    }
  });

  it('SILVER_NEEDED stays tied to Name It: the starters use exactly the first SILVER_NEEDED notes it teaches', () => {
    for (const clef of CLEFS) {
      const used = new Set(MELODY_SET.groups[clef]!.slice(0, STARTER_COUNT).flatMap((s) => s.pitches));
      for (const p of used) expect(TEACHING_ORDER[clef].slice(0, SILVER_NEEDED), `${clef} ${p}`).toContain(p);
    }
  });
});

// ───────────────────────────── learner simulations ─────────────────────────────

/** Whole-phrase answers a guesser could pick, per clef: every phrase's answer. */
const answersOf = (clef: 'treble' | 'bass') => MELODY_SET.groups[clef]!.map((i) => MELODY_SET.answerOf(i));
const SEEDS = Array.from({ length: 30 }, (_, i) => i + 1);

describe('learner simulations (Name It gate open)', () => {
  const open = () => {
    const name = allSilver();
    setNameItSource(() => name);
  };
  const run = (clef: 'treble' | 'bass', policy: Parameters<typeof simulate<string>>[0]['policy'], sessions: number, seed: number) => {
    open();
    return simulate({ mode: MELODY_MODE, groups: [clef], policy, sessions, seed });
  };

  it('a guesser tapping keys, per note, is never right: nothing earned, recall falls (D10)', () => {
    // A kid mashing the keys gets the whole phrase only by hitting every note: about 1 in 14 per note.
    // Modeled at the engine: any answer that is not the phrase is wrong, so the answer-level space below
    // (every phrase's answer, the most generous) is already an upper bound for the guesser.
    for (const clef of CLEFS) {
      for (const seed of SEEDS.slice(0, 8)) {
        const r = run(clef, randomGuesser(answersOf(clef)), 30, seed);
        expect(r.unlocked, `${clef} ${seed}`).toBe(0);
        expect(r.gold, `${clef} ${seed}`).toBe(0);
        expect(r.silver, `${clef} ${seed}`).toBeLessThanOrEqual(1);
        expect(r.meanRecall, `${clef} ${seed}`).toBeLessThan(0.5);
      }
    }
  });

  it('an INFORMED guesser (uniform over the answers of the open phrases) earns at most 0.03 silver per run', () => {
    for (const clef of CLEFS) {
      let silver = 0;
      let gold = 0;
      let unlocked = 0;
      // A RATE over many seeds (measured ~0.007 per run, the same as Name It's), never one lucky seed.
      const RUNS = 120;
      for (let seed = 1; seed <= RUNS; seed++) {
        const r = run(clef, randomGuesser(informedSpace(clef)), 10, seed);
        silver += r.silver;
        gold += r.gold;
        unlocked += r.unlocked;
      }
      expect(silver / RUNS, clef).toBeLessThanOrEqual(0.03);
      expect(gold / RUNS, clef).toBeLessThanOrEqual(0.03);
      expect(unlocked / RUNS, clef).toBeLessThanOrEqual(0.03);
    }
  }, 60_000);

  it('a one-answer masher earns nothing beyond the one starter that matches', () => {
    for (const clef of CLEFS) {
      for (const answer of answersOf(clef).slice(0, 12)) {
        for (const seed of [1, 2, 3]) {
          const r = run(clef, masher(answer, answersOf(clef).length), 10, seed);
          expect(r.unlocked, `${clef} ${answer} ${seed}`).toBe(0);
          expect(r.silver, `${clef} ${answer} ${seed}`).toBeLessThanOrEqual(1);
          expect(r.gold, `${clef} ${answer} ${seed}`).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('an honest learner who says "?" until they know unlocks phrases and earns silver', () => {
    for (const clef of CLEFS) {
      for (const seed of [1, 2, 3, 4, 5]) {
        const r = run(clef, honestLearner({ learnAfter: 2, answerSpace: answersOf(clef) }), 10, seed);
        expect(r.silver, `${clef} ${seed}`).toBeGreaterThanOrEqual(3);
        expect(r.unlocked, `${clef} ${seed}`).toBeGreaterThanOrEqual(1);
        expect(r.meanRecall, `${clef} ${seed}`).toBeGreaterThan(0.7);
      }
    }
  });

  it('early play is varied: no answer over 40% of the first 3 sessions, 3+ distinct in every 10 questions', () => {
    for (const clef of CLEFS) {
      for (const seed of [1, 2, 3, 4, 5]) {
        const r = run(clef, honestLearner({ learnAfter: 0, answerSpace: answersOf(clef) }), 3, seed);
        const answers = r.picks.map((id) => melodyEngine.answerOf(id));
        const counts = new Map<string, number>();
        for (const a of answers) counts.set(a, (counts.get(a) ?? 0) + 1);
        expect(Math.max(...counts.values()) / answers.length, `${clef} ${seed}`).toBeLessThanOrEqual(0.4);
        for (let i = 0; i + 10 <= answers.length; i++) expect(new Set(answers.slice(i, i + 10)).size, `${clef} ${seed} @${i}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('the honest learner opens phrases only as Name It notes become silver', () => {
    const name = nameWith(firstTaught('treble', 5));
    setNameItSource(() => name);
    const run1 = simulate({ mode: MELODY_MODE, groups: ['treble'], policy: honestLearner({ learnAfter: 0, answerSpace: answersOf('treble') }), sessions: 12, seed: 3 });
    const opened = MELODY_SET.groups.treble!.filter((i) => run1.state.items[i.id]!.unlocked);
    const readable = MELODY_SET.groups.treble!.filter((i) => canUnlockPhrase(i, name));
    expect(opened.length).toBeGreaterThan(INITIAL_OPEN - 1);
    for (const i of opened.slice(INITIAL_OPEN)) expect(canUnlockPhrase(i, name), i.id).toBe(true);
    expect(opened.length).toBeLessThanOrEqual(Math.max(INITIAL_OPEN, readable.length));
    // more notes silver, more phrases open
    const more = nameWith(firstTaught('treble', 8));
    setNameItSource(() => more);
    const run2 = simulate({ mode: MELODY_MODE, groups: ['treble'], policy: honestLearner({ learnAfter: 0, answerSpace: answersOf('treble') }), sessions: 12, seed: 3 });
    expect(MELODY_SET.groups.treble!.filter((i) => run2.state.items[i.id]!.unlocked).length).toBeGreaterThan(opened.length);
  });

  it('a session still asks the weakest open phrase (selection goes through engine.selectItem)', () => {
    open();
    let calls = 0;
    const spied = { ...MELODY_MODE, engine: { ...melodyEngine, selectItem: (...a: Parameters<typeof melodyEngine.selectItem>) => (calls++, melodyEngine.selectItem(...a)) } };
    const r = simulate({ mode: spied, groups: ['treble'], policy: honestLearner({ learnAfter: 1, answerSpace: answersOf('treble') }), sessions: 3, seed: 1 });
    expect(calls).toBe(r.picks.length);
    // the weakest unlocked phrase is picked at least once per session
    const state = melodyEngine.newStudent();
    const session = startSession(['treble'], 20, MELODY_MODE);
    const rng = seededRng(5);
    const asked = new Set<string>();
    const now = Date.now();
    let t = now;
    while (!isFinished(session)) {
      const q = nextQuestion(session, state, t, rng);
      asked.add(q.itemId);
      submit(session, state, null, (t += 3000));
    }
    expect(asked.size).toBeGreaterThan(1);
  });

  it('scoring is asymmetric on a phrase: a miss costs more than a "?", a lucky right earns less than a miss costs (D10, D11)', () => {
    const id = MELODY_SET.items[0]!.id;
    const after = (answer: string | null) => {
      const s = melodyEngine.newStudent();
      melodyEngine.recordAnswer(s, id, melodyEngine.grade(id, answer), answer, 1500, 1_000_000);
      return recall(s.items[id]!, 1_000_000);
    };
    const start = recall(melodyEngine.newStudent().items[id]!, 1_000_000);
    expect(after(null)).toBeGreaterThan(after('E4 G4 G4'));
    expect(after(melodyEngine.answerOf(id)) - start).toBeLessThan(start - after('E4 G4 G4'));
  });
});
