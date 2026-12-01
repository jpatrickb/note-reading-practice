// Snowman Chords: major and minor (#46). Core spelling, the two new lanes, the gate, and the guesser simulations
// with the gate OPEN (the shared guardrails file proves the combinations with the natural lanes).
import { describe, expect, it } from 'vitest';
import type { StudentState } from '../src/core/engine';
import { NAME_IT_MODE, type SessionMode } from '../src/core/session';
import { LETTERS } from '../src/core/music';
import {
  CANONICAL_ORDER,
  HEAR_ANSWERS,
  HEAR_LENGTH,
  HEAR_PATTERNS,
  HEAR_ROOTS,
  QUALITY_CANONICAL,
  SNOWMAN,
  SNOWMAN_MODE,
  answerMidis,
  chordMidis,
  chordNotes,
  hearRoots,
  rootNameOf,
  patternQualities,
  prettyName,
  qualityAnswer,
  qualityAnswerSpace,
  snowEngine,
  snowGroups,
  snowItem,
  snowLabel,
  spellAbove,
  spellingSolid,
  splitNames,
  upperNames,
} from '../src/core/snowman';
import { seededRng } from './helpers';
import { type Policy, honestLearner, knower, masher, randomGuesser, simulate } from './sim';

/** A learner whose seven natural spelling snowmen are all silver (made up): the gate is open. */
function solidState(): StudentState {
  const s = snowEngine.newStudent();
  for (const i of SNOWMAN.groups.spell!) Object.assign(s.items[i.id]!, { unlocked: true, best: 1, n: 6, c: 6 });
  return s;
}
const gateOpen: SessionMode<string> = { ...SNOWMAN_MODE, engine: { ...snowEngine, newStudent: solidState } };

describe('spelling major and minor triads', () => {
  it('spells every natural root exactly (#10): sharps for major thirds, flats for minor thirds, only where the key needs them', () => {
    const want: Record<string, string> = {
      'C major': 'EG',
      'C minor': 'EbG',
      'D major': 'F#A',
      'D minor': 'FA',
      'E major': 'G#B',
      'E minor': 'GB',
      'F major': 'AC',
      'F minor': 'AbC',
      'G major': 'BD',
      'G minor': 'BbD',
      'A major': 'C#E',
      'A minor': 'CE',
      'B major': 'D#F#',
      'B minor': 'DF#',
    };
    for (const root of LETTERS) {
      for (const quality of ['major', 'minor'] as const) expect(qualityAnswer(root, quality), `${root} ${quality}`).toBe(want[`${root} ${quality}`]);
    }
    expect(upperNames('D', 'major')).toEqual(['F#', 'A']);
    expect(upperNames('C', 'minor')).toEqual(['Eb', 'G']);
    expect(spellAbove('B', 4, 7)).toBe('F#');
  });

  it('the minor third is one key below the major third, the top note does not move (the hint)', () => {
    for (const root of LETTERS) {
      const major = chordMidis(root, 'major');
      const minor = chordMidis(root, 'minor');
      expect(minor[0]).toBe(major[0]);
      expect(minor[1]).toBe(major[1]! - 1);
      expect(minor[2]).toBe(major[2]);
      expect(major[1]! - major[0]!).toBe(4);
      expect(major[2]! - major[0]!).toBe(7);
    }
  });

  it('every spelling sits on the letters skip-a-letter gives, so one letter cannot be spelled two ways', () => {
    for (const q of QUALITY_CANONICAL) {
      const [a, b] = upperNames(rootNameOf(q), q.quality);
      expect(a[0]! + b[0]!, `${rootNameOf(q)} ${q.quality}`).toBe(
        LETTERS[(LETTERS.indexOf(q.root) + 2) % 7]! + LETTERS[(LETTERS.indexOf(q.root) + 4) % 7]!,
      );
    }
  });

  it('names split, show with real symbols, and sound above the root', () => {
    expect(splitNames('F#A')).toEqual(['F#', 'A']);
    expect(splitNames('BbD')).toEqual(['Bb', 'D']);
    expect(splitNames('F')).toBeNull();
    expect(splitNames('F#')).toBeNull();
    expect(prettyName('F#')).toBe('F♯');
    expect(prettyName('Bb')).toBe('B♭');
    expect(prettyName('B')).toBe('B');
    // The root sits in octave 4 and the upper notes wrap into octave 5 past B (G major: G4 B4 D5).
    expect(chordNotes('G', 'major').map((n) => `${n.letter}${n.octave}`)).toEqual(['G4', 'B4', 'D5']);
    expect(answerMidis('D', 'F#A')).toEqual(chordMidis('D', 'major'));
    expect(answerMidis('D', 'nonsense')).toBeNull();
    // The kid's enharmonic spelling is the same keys: Gb sounds like F#.
    expect(answerMidis('D', 'GbA')).toEqual(chordMidis('D', 'major'));
  });
});

describe('the #122 chords: sharp and flat roots, diminished and augmented', () => {
  it('spells every new item exactly, with at most one accidental per note (no double sharps or flats)', () => {
    const want: Record<string, string> = {
      'Bb major': 'DF',
      'Bb minor': 'DbF',
      'Eb major': 'GBb',
      'Eb minor': 'GbBb',
      'F# major': 'A#C#',
      'F# minor': 'AC#',
      'Ab major': 'CEb',
      'Db major': 'FAb',
      'C# minor': 'EG#',
      'G# minor': 'BD#',
      'C dim': 'EbGb',
      'D dim': 'FAb',
      'E dim': 'GBb',
      'G dim': 'BbDb',
      'A dim': 'CEb',
      'B dim': 'DF',
      'C aug': 'EG#',
      'D aug': 'F#A#',
      'F aug': 'AC#',
      'G aug': 'BD#',
    };
    for (const [key, answer] of Object.entries(want)) {
      const item = SNOWMAN.groups.quality!.find((i) => snowLabel(i.id).replace(/♯/g, '#').replace(/♭/g, 'b') === key.replace('dim', 'diminished').replace('aug', 'augmented'));
      expect(item, key).toBeTruthy();
      expect(SNOWMAN.answerOf(item!), key).toBe(answer);
    }
    expect(Object.keys(want)).toHaveLength(20);
  });

  it('only seven pairs share an answer (same two notes above different roots, as B diminished and B-flat major), always far apart in the lane', () => {
    const seen = new Map<string, number>();
    const lane = SNOWMAN.groups.quality!;
    lane.forEach((i, n) => {
      const a = SNOWMAN.answerOf(i);
      if (seen.has(a)) {
        const j = lane[seen.get(a)!]!;
        expect([i.quality, j.quality].filter((q) => q === 'dim' || q === 'aug')).toHaveLength(1);
        expect(rootNameOf(i)).not.toBe(rootNameOf(j));
        expect(n - seen.get(a)!, `${i.id} and ${j.id}`).toBeGreaterThanOrEqual(5);
      }
      seen.set(a, n);
    });
    expect(seen.size).toBe(lane.length - 7);
    // The first fourteen (and the five that open) are all different.
    expect(new Set(lane.slice(0, 14).map((i) => SNOWMAN.answerOf(i))).size).toBe(14);
  });

  it('the chords sound right: semitones above the root are 4/7, 3/7, 3/6, 4/8, from every root', () => {
    for (const i of SNOWMAN.groups.quality!) {
      const midis = chordMidis(rootNameOf(i), i.quality!);
      const sizes = { major: [4, 7], minor: [3, 7], dim: [3, 6], aug: [4, 8] }[i.quality!];
      expect([midis[1]! - midis[0]!, midis[2]! - midis[0]!], i.id).toEqual(sizes);
      expect(midis[2]! - midis[0]!, i.id).toBeLessThan(12);
    }
  });

  it('the lane opens with the same five as before, and an old item keeps its place and answer', () => {
    expect(SNOWMAN.groups.quality!.slice(0, 14).map((i) => i.id)).toEqual(CANONICAL_ORDER.slice(21, 35));
    expect(SNOWMAN.groups.quality!.slice(0, 5).map((i) => SNOWMAN.answerOf(i))).toEqual(['EG', 'EbG', 'BD', 'BbD', 'F#A']);
  });

  it('the new items come in gently: sharp and flat roots first, diminished and augmented after', () => {
    const order = SNOWMAN.groups.quality!.slice(14).map((i) => i.quality);
    const firstFancy = order.findIndex((q) => q === 'dim' || q === 'aug');
    expect(order.slice(0, firstFancy).every((q) => q === 'major' || q === 'minor')).toBe(true);
    expect(SNOWMAN.groups.quality!.slice(14, 14 + firstFancy).every((i) => i.acc)).toBe(true);
  });
});

describe('items: order, answers, balance', () => {
  it('appends 14 quality items and 6 hear items after the 21 natural ones, then 20 more quality items (append-only, tag 9)', () => {
    expect(CANONICAL_ORDER).toHaveLength(61);
    expect(CANONICAL_ORDER.slice(0, 21)).toEqual(
      (['spell', 'treble', 'bass'] as const).flatMap((lane) => ['C', 'G', 'F', 'A', 'D', 'E', 'B'].map((l) => `snow:${lane}:${l}`)),
    );
    expect(CANONICAL_ORDER[21]).toBe('snow:quality:C:major');
    expect(CANONICAL_ORDER[34]).toBe('snow:quality:B:minor');
    expect(CANONICAL_ORDER[35]).toBe(`snow:hear:${HEAR_PATTERNS[0]}`);
    expect(CANONICAL_ORDER[40]).toBe(`snow:hear:${HEAR_PATTERNS.at(-1)}`);
    // #122: the new chords follow the hear items, so every id and position of an older progress code stays put.
    expect(CANONICAL_ORDER[41]).toBe('snow:quality:Bb:major');
    expect(CANONICAL_ORDER.at(-1)).toBe('snow:quality:G:aug');
    expect(SNOWMAN.items.map((i) => i.id).sort()).toEqual([...CANONICAL_ORDER].sort());
  });

  it('each new lane has all-different answers and five different ones open first (D63, D33); the six hear items all open', () => {
    for (const [lane, n, distinct] of [['quality', 34, 27], ['hear', 6, 6]] as const) {
      const items = SNOWMAN.groups[lane]!;
      expect(items).toHaveLength(n);
      expect(new Set(items.map((i) => SNOWMAN.answerOf(i))).size).toBe(distinct);
      expect(new Set(items.slice(0, 5).map((i) => SNOWMAN.answerOf(i))).size).toBe(5);
    }
  });

  it('the opening quality items mix spellings with and without accidentals, so "it always has one" is no shortcut', () => {
    const first = SNOWMAN.groups.quality!.slice(0, 5).map((i) => SNOWMAN.answerOf(i));
    expect(first).toEqual(['EG', 'EbG', 'BD', 'BbD', 'F#A']);
    expect(first.filter((a) => /[#b]/.test(a)).length).toBeGreaterThanOrEqual(2);
    expect(first.filter((a) => !/[#b]/.test(a)).length).toBeGreaterThanOrEqual(2);
  });

  it('hear patterns: the six mixed three-chord patterns, never all-major or all-minor, all open at the start', () => {
    expect(HEAR_ANSWERS).toHaveLength(8);
    expect(HEAR_PATTERNS).toHaveLength(6);
    expect(new Set(HEAR_PATTERNS).size).toBe(6);
    expect(HEAR_PATTERNS).not.toContain('MMM');
    expect(HEAR_PATTERNS).not.toContain('mmm');
    expect(patternQualities('MmM')).toEqual(['major', 'minor', 'major']);
    // Three majors-of-two and three minors-of-two: what is asked stays even.
    expect(HEAR_PATTERNS.filter((p) => [...p].filter((c) => c === 'M').length === 2)).toHaveLength(3);
    const fresh = snowEngine.newStudent();
    for (const i of SNOWMAN.groups.hear!) expect(fresh.items[i.id]!.unlocked, i.id).toBe(true);
    expect(SNOWMAN.groups.quality!.filter((i) => fresh.items[i.id]!.unlocked)).toHaveLength(5);
  });

  it('neither answer is more than 60% of the chords in a session (the spec), over many seeds', () => {
    let worst = 0.5;
    for (let seed = 1; seed <= 40; seed++) {
      const r = simulate({ mode: gateOpen, groups: ['hear'], policy: honestLearner({ learnAfter: 1, answerSpace: HEAR_ANSWERS }), sessions: 6, seed });
      const perSession = r.picks.length / r.sessions.length;
      for (let s = 0; s < r.sessions.length; s++) {
        const chords = r.picks.slice(s * perSession, (s + 1) * perSession).flatMap((id) => [...snowItem(id).pattern!]);
        const major = chords.filter((c) => c === 'M').length / chords.length;
        worst = Math.max(worst, major, 1 - major);
      }
    }
    expect(worst).toBeLessThanOrEqual(0.6);
  });

  it('hear roots: three different natural roots, fresh each time, never perfect pitch (the answer does not depend on them)', () => {
    const rng = seededRng(7);
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const roots = hearRoots(rng);
      expect(roots).toHaveLength(HEAR_LENGTH);
      expect(new Set(roots).size).toBe(HEAR_LENGTH);
      for (const r of roots) expect(HEAR_ROOTS).toContain(r);
      seen.add(roots.join(''));
    }
    expect(seen.size).toBeGreaterThan(20);
    // Every root can be major or minor: the chord's quality is the interval above ITS OWN root.
    for (const r of HEAR_ROOTS) expect(chordMidis(r, 'major')[1]! - chordMidis(r, 'minor')[1]!).toBe(1);
  });

  it('labels the new items for the progress screens', () => {
    expect(snowLabel('snow:quality:D:major')).toBe('D major');
    expect(snowLabel('snow:hear:MmM')).toBe('Hear it: major, minor, major');
  });
});

describe('the gate (canUnlock) and lanes', () => {
  it('the major/minor lanes join a session only once the seven natural spelling snowmen are silver', () => {
    const fresh = snowEngine.newStudent();
    expect(spellingSolid(fresh)).toBe(false);
    expect(snowGroups(['treble'], fresh)).toEqual(['spell', 'treble']);
    expect(snowGroups(['treble'])).toEqual(['spell', 'treble']);
    expect(snowGroups(['treble'], solidState())).toEqual(['spell', 'treble', 'quality', 'hear']);
    const almost = solidState();
    almost.items['snow:spell:B']!.best = 0;
    expect(spellingSolid(almost)).toBe(false);
  });

  it('beyond the first five, an item opens only through canUnlock, which reads the spelling state', () => {
    const item = SNOWMAN.groups.quality![5]!;
    expect(SNOWMAN.canUnlock!(item, snowEngine.newStudent())).toBe(false);
    expect(SNOWMAN.canUnlock!(item, solidState())).toBe(true);
    expect(SNOWMAN.canUnlock!(SNOWMAN.groups.treble![5]!, snowEngine.newStudent())).toBe(true);
    // Closed gate: even a kid with the five open items solid never gets the sixth.
    const s = snowEngine.newStudent();
    for (const i of SNOWMAN.groups.quality!.slice(0, 5)) Object.assign(s.items[i.id]!, { best: 1, n: 6, c: 6, m: 5, s: 5, last: 0 });
    expect(snowEngine.maybeUnlock(s, 'quality', 0)).toBeNull();
  });

  it('placement never places a kid past major and minor', () => {
    expect(SNOWMAN.placeable!(SNOWMAN.groups.quality![0]!)).toBe(false);
    expect(SNOWMAN.placeable!(SNOWMAN.groups.hear![0]!)).toBe(false);
    expect(SNOWMAN.placeable!(SNOWMAN.groups.spell![0]!)).toBe(true);
  });

  it('answers grade exactly: the same key under another spelling is wrong; ? is I do not know', () => {
    const d = snowItem('snow:quality:D:major');
    expect(snowEngine.grade(d.id, 'F#A')).toBe('correct');
    expect(snowEngine.grade(d.id, 'GbA')).toBe('wrong');
    expect(snowEngine.grade(d.id, 'FA')).toBe('wrong');
    expect(snowEngine.grade(d.id, null)).toBe('idk');
    expect(snowEngine.grade('snow:hear:MmM', 'MmM')).toBe('correct');
    expect(snowEngine.grade('snow:hear:MmM', 'mMm')).toBe('wrong');
  });
});

// ───────────────────────── simulations with the gate open ─────────────────────────

const SESSIONS = 10;
const SEEDS = 150;
const MAX_SILVER_PER_RUN = 0.05;
const LONG_SESSIONS = 60;
const LONG_SEEDS = 25;

function rate(groups: string[], policy: () => Policy<string>, sessions: number, seeds: number, mode = gateOpen) {
  let silver = 0;
  let unlocked = 0;
  let gold = 0;
  for (let seed = 1; seed <= seeds; seed++) {
    const r = simulate({ mode, groups, policy: policy(), sessions, seed });
    silver += r.silver;
    unlocked += r.unlocked;
    gold += r.gold;
  }
  return { silver: silver / seeds, unlocked: unlocked / seeds, gold: gold / seeds };
}

/** A mode whose fresh learner is exposed to the policy (the shared harness does not hand policies the state). */
function spyMode(): { mode: SessionMode<string>; state: () => StudentState } {
  let current: StudentState | null = null;
  const mode: SessionMode<string> = { ...SNOWMAN_MODE, engine: { ...snowEngine, newStudent: () => (current = solidState()) } };
  return { mode, state: () => current! };
}

function informedRate(groups: string[], sessions: number, seeds: number) {
  let silver = 0;
  let unlocked = 0;
  for (let seed = 1; seed <= seeds; seed++) {
    const { mode, state } = spyMode();
    const lane = SNOWMAN.items.filter((i) => groups.includes(SNOWMAN.groupOf(i)));
    const policy: Policy<string> = {
      answer: (_i, _t, _e, _s, rng) => {
        const open = [...new Set(lane.filter((i) => state().items[i.id]!.unlocked).map((i) => SNOWMAN.answerOf(i)))];
        return { answer: open[Math.floor(rng() * open.length)]!, rtMs: 250 + 100 * rng() };
      },
      pCorrect: () => 0,
    };
    const r = simulate({ mode, groups, policy, sessions, seed });
    silver += r.silver;
    unlocked += r.unlocked;
  }
  return { silver: silver / seeds, unlocked: unlocked / seeds };
}

/** Name It, the reference, under the same informed guesser (its open notes' letters): the long-run bar is its rate plus 0.05. */
function nameItLong(): number {
  let silver = 0;
  for (let seed = 1; seed <= LONG_SEEDS; seed++) {
    let st: StudentState | null = null;
    const mode: SessionMode<string> = { ...NAME_IT_MODE, engine: { ...NAME_IT_MODE.engine, newStudent: () => (st = NAME_IT_MODE.engine.newStudent()) } };
    const lane = mode.engine.set.items;
    const policy: Policy<string> = {
      answer: (_i, _t, _e, _s, rng) => {
        const open = [...new Set(lane.filter((i) => st!.items[i.id]!.unlocked).map((i) => mode.engine.answerOf(i.id)))];
        return { answer: open[Math.floor(rng() * open.length)]!, rtMs: 250 + 100 * rng() };
      },
      pCorrect: () => 0,
    };
    silver += simulate({ mode, groups: ['treble', 'bass'], policy, sessions: LONG_SESSIONS, seed }).silver;
  }
  return silver / LONG_SEEDS;
}

const LANE_SETS: string[][] = [['quality'], ['hear'], ['quality', 'hear'], ['spell', 'treble', 'quality', 'hear'], ['spell', 'bass', 'quality', 'hear'], ['spell', 'treble', 'bass', 'quality', 'hear']];

describe('with the gate open: guessers and mashers earn nothing', () => {
  for (const groups of LANE_SETS) {
    const name = groups.join('+');
    it(`${name}: an informed guesser (answers of the open items) stays at Name It's rate at 10 sessions, and earns no unlocks`, { timeout: 60000 }, () => {
      const r = informedRate(groups, SESSIONS, SEEDS);
      expect(r.silver, 'silver per run').toBeLessThanOrEqual(MAX_SILVER_PER_RUN);
      expect(r.unlocked, 'unlocks per run').toBeLessThanOrEqual(0.03);
    });
  }

  it('over 60 sessions an informed guesser earns no more silver than Name It plus 0.05, in every lane set', { timeout: 120000 }, () => {
    const reference = nameItLong();
    for (const groups of LANE_SETS) {
      expect(informedRate(groups, LONG_SESSIONS, LONG_SEEDS).silver, groups.join('+')).toBeLessThanOrEqual(reference + 0.05);
    }
  });

  it('a random guesser unlocks nothing and falls below 50% recall; a one-button masher unlocks nothing', () => {
    for (const [groups, space] of [
      [['quality'], qualityAnswerSpace()],
      [['hear'], HEAR_ANSWERS],
    ] as const) {
      for (let seed = 1; seed <= 5; seed++) {
        const r = simulate({ mode: gateOpen, groups: [...groups], policy: randomGuesser(space), sessions: 30, seed });
        expect(r.unlocked).toBe(0);
        expect(r.gold).toBe(0);
        expect(r.silver).toBeLessThanOrEqual(0);
        expect(r.meanRecall).toBeLessThan(0.5);
      }
      for (const button of space.length > 100 ? ['EG', 'F#A', 'EbG'] : space) {
        for (let seed = 1; seed <= 3; seed++) {
          const r = simulate({ mode: gateOpen, groups: [...groups], policy: masher(button, space.length), sessions: 10, seed });
          expect(r.unlocked).toBe(0);
          expect(r.silver).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('every question comes from the open items, and the same answer twice in a row stays rare', () => {
    for (const lane of ['quality', 'hear']) {
      const answers = SNOWMAN.groups[lane]!.map((i) => SNOWMAN.answerOf(i));
      let repeats = 0;
      let total = 0;
      for (let seed = 1; seed <= 5; seed++) {
        const r = simulate({ mode: gateOpen, groups: [lane], policy: honestLearner({ learnAfter: 0, answerSpace: answers }), sessions: 6, seed });
        const given = r.picks.map((id) => snowEngine.answerOf(id));
        repeats += given.filter((a, i) => i > 0 && a === given[i - 1]).length;
        total += given.length;
      }
      expect(repeats / total, lane).toBeLessThan(0.6 / answers.length + 0.02);
    }
  });
});

describe('with the gate open: context-aware guessers (they see the given root, or the roots)', () => {
  /**
   * QUALITY. The prompt names the root and the quality ("Make D major"), so a guesser knows both letters from "skip a
   * letter" and only the sharps and flats are a guess. `know` is how much of the pattern they have:
   *   letters  nothing: each note is natural, sharp or flat (1 in 9)
   *   third3   the third is 1 of 3, the fifth is natural four times in five
   *   signs    major and augmented thirds are never flat, minor and diminished thirds never sharp; fifth mostly natural
   *   signs+   as signs, and a diminished fifth is never sharp, an augmented fifth never flat
   *   root     as signs+, and a major or minor fifth carries its root's accidental (E-flat major: B-flat): a kid who
   *            knows perfect fifths and guesses only the third's one remaining coin toss
   * Non-quality items are answered with nothing useful (these guessers only know chords).
   */
  type Know = 'letters' | 'third3' | 'signs' | 'signs+' | 'root';
  const qualityGuesser =
    (know: Know): (() => Policy<string>) =>
    () => ({
      answer: (id, _t, _e, _s, rng) => {
        const item = snowItem(id);
        if (!item.quality) return { answer: 'ZZ', rtMs: 300 };
        const q = item.quality;
        const root = rootNameOf(item);
        const [third, fifth] = upperNames(root, q);
        const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rng() * xs.length)]!;
        const rootAcc = root[1] ?? '';
        const thirdSign = q === 'major' || q === 'aug' ? ['', '#'] : ['', 'b'];
        const mostlyNatural = () => (rng() < 0.8 ? '' : pick(['#', 'b']));
        const fifthSign = () => (q === 'dim' ? pick(['', 'b']) : q === 'aug' ? pick(['', '#']) : null);
        let a: string;
        let b: string;
        if (know === 'letters') {
          a = pick(['', '#', 'b']);
          b = pick(['', '#', 'b']);
        } else if (know === 'third3') {
          a = pick(['', '#', 'b']);
          b = mostlyNatural();
        } else if (know === 'signs') {
          a = pick(thirdSign);
          b = mostlyNatural();
        } else if (know === 'signs+') {
          a = pick(thirdSign);
          b = fifthSign() ?? mostlyNatural();
        } else {
          a = pick(thirdSign);
          b = fifthSign() ?? rootAcc;
        }
        return { answer: third[0]! + a + fifth[0]! + b, rtMs: 250 + 100 * rng() };
      },
      pCorrect: () => 0,
    });

  /** HEAR. The roots are random and say nothing; a guesser who knows the answer is mixed picks one of the six patterns. */
  const hearGuesser: () => Policy<string> = () => ({
    answer: (_id, _t, _e, _s, rng) => {
      const balanced = HEAR_PATTERNS;
      return { answer: balanced[Math.floor(rng() * balanced.length)]!, rtMs: 250 + 100 * rng() };
    },
    pCorrect: () => 0,
  });

  it('who knows the letters but not the sharps and flats (1 in 9 per question) earns nothing', { timeout: 60000 }, () => {
    for (const groups of [['quality'], ['quality', 'hear'], ['spell', 'treble', 'quality', 'hear']]) {
      const r = rate(groups, qualityGuesser('letters'), SESSIONS, SEEDS);
      expect(r.silver, groups.join('+')).toBeLessThanOrEqual(MAX_SILVER_PER_RUN);
      expect(r.unlocked).toBeLessThanOrEqual(0.03);
    }
  });

  /**
   * KNOWN LIMIT (#122, reported in the PR for an owner decision, like Letter Math's exception in #25). Once the root AND the
   * quality are on screen, only the accidentals are unknown. A guesser who knows the SIGN rules (major never flat, minor
   * never sharp) has one coin toss left per note, so any question with one chord is right 1 time in 2 for the best-informed
   * guesser, whatever the roots and qualities are: adding sharp and flat roots and diminished/augmented chords (the
   * appended items) cannot lower that, only move it between guessers. Measured silver per run at 10 sessions (150 seeds),
   * lane alone / with spell, treble and hear:
   *   letters only        0.00 / 0.01    (the bar is 0.05)
   *   third is 1 of 3     0.05 / 0.03
   *   sign rules          0.50 / 0.25    HONEST PARTIAL KNOWLEDGE: they know major and minor; the coin toss is which key
   *   + dim/aug fifths    0.50 / 0.25
   *   + fifth follows root 1.48 / 0.69   knows perfect fifths too; only the third's accidental is a guess
   * These ceilings are asserted so a regression shows; they are not the 0.05 bar. Closing them needs 2+ chords per question.
   */
  it('who knows the third has three candidates (1 in 3) stays at the bar', { timeout: 60000 }, () => {
    for (const [groups, ceiling] of [[['quality'], 0.08], [['spell', 'treble', 'quality', 'hear'], MAX_SILVER_PER_RUN]] as const) {
      const r = rate([...groups], qualityGuesser('third3'), SESSIONS, SEEDS);
      expect(r.silver, groups.join('+')).toBeLessThanOrEqual(ceiling);
      expect(r.unlocked).toBeLessThanOrEqual(0.03);
    }
  });

  it('who knows the sign rules (known limit, 0.5 and 0.25 silver per run) stays under its measured ceiling', { timeout: 60000 }, () => {
    for (const know of ['signs', 'signs+'] as const) {
      for (const [groups, ceiling] of [[['quality'], 0.65], [['spell', 'treble', 'quality', 'hear'], 0.35]] as const) {
        const r = rate([...groups], qualityGuesser(know), SESSIONS, SEEDS);
        expect(r.silver, `${know} ${groups.join('+')}`).toBeLessThanOrEqual(ceiling);
        expect(r.unlocked).toBeLessThanOrEqual(0.1);
      }
    }
  });

  it('who also knows the fifth follows the root (known limit, 1.5 and 0.7 silver per run) stays under its measured ceiling', { timeout: 60000 }, () => {
    for (const [groups, ceiling] of [[['quality'], 1.9], [['spell', 'treble', 'quality', 'hear'], 0.95]] as const) {
      const r = rate([...groups], qualityGuesser('root'), SESSIONS, SEEDS);
      expect(r.silver, groups.join('+')).toBeLessThanOrEqual(ceiling);
      expect(r.unlocked).toBeLessThanOrEqual(0.2);
    }
  });

  it('hear: a guesser who knows no pattern is all-major or all-minor (1 in 6) stays at the bar', { timeout: 60000 }, () => {
    for (const groups of [['hear'], ['quality', 'hear'], ['spell', 'bass', 'quality', 'hear']]) {
      const r = rate(groups, hearGuesser, SESSIONS, SEEDS);
      expect(r.silver, groups.join('+')).toBeLessThanOrEqual(MAX_SILVER_PER_RUN);
      expect(r.unlocked).toBeLessThanOrEqual(0.03);
    }
  });
});

describe('with the gate open: an honest learner', () => {
  const honest = (groups: string[], space: readonly string[], seed: number) =>
    simulate({ mode: gateOpen, groups, policy: honestLearner({ learnAfter: 2, answerSpace: space }), sessions: 10, seed });

  it('unlocks the rest of each lane, earns silver, and keeps what they learned (recall floor 0.69 like the natural lanes)', () => {
    for (const [groups, space] of [
      [['quality'], qualityAnswerSpace()],
      [['hear'], HEAR_ANSWERS],
    ] as const) {
      for (let seed = 1; seed <= 5; seed++) {
        const r = honest([...groups], space, seed);
        expect(r.silver, `${groups} seed ${seed}`).toBeGreaterThanOrEqual(3);
        // The hear lane opens whole (six items), so only the quality lane has more to unlock.
        if (groups[0] === 'quality') expect(r.unlocked, `${groups} seed ${seed}`).toBeGreaterThanOrEqual(1);
        expect(r.meanRecall, `${groups} seed ${seed}`).toBeGreaterThan(0.69);
      }
    }
  });
});

describe('with the gate open: an honest listener who is right on each chord with probability p', () => {
  // A question is right only when all three chords are (p cubed); a miss is a wrong pattern, not a "?". Measured (20 seeds):
  // silver of 6 at 10/30 sessions: p 0.97 6/6, 0.92 5.9/6, 0.85 4.0/5.7. The old four-chord pattern (p^4) unlocked nothing at p = 0.85 in 30 sessions.
  const table = (p: number, sessions: number) => {
    let silver = 0;
    let gold = 0;
    let recallSum = 0;
    const seeds = 20;
    for (let seed = 1; seed <= seeds; seed++) {
      const r = simulate({ mode: gateOpen, groups: ['hear'], policy: knower(p ** HEAR_LENGTH, 2500, HEAR_ANSWERS), sessions, seed });
      silver += r.silver;
      gold += r.gold;
      recallSum += r.meanRecall;
    }
    return { silver: silver / seeds, gold: gold / seeds, recall: recallSum / seeds };
  };

  it('earns silver at 0.97 and 0.92 per chord, and still makes meaningful progress at 0.85', () => {
    const rows = [0.97, 0.92, 0.85].map((p) => ({ p, ten: table(p, 10), thirty: table(p, 30) }));
    expect(rows[0]!.ten.silver).toBeGreaterThanOrEqual(5); // measured 6
    expect(rows[1]!.thirty.silver).toBeGreaterThanOrEqual(5); // measured 6
    expect(rows[2]!.thirty.silver).toBeGreaterThanOrEqual(4); // measured 5.65 of 6 (gold 4.6)
  });
});
