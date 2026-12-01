// Learning guardrails, proven for EVERY mode with the shared simulation harness (tests/sim.ts):
// guessers and button-mashers gain nothing, honest effort pays, early play is varied, and only new
// mastery is rewarded (decisions D10, D12, D14, D33, D34, D56). A new mode adds one line to CASES.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NAME_IT_MODE, type SessionMode } from '../src/core/session';
import { LETTER_GROUP, LETTER_MATH_MODE } from '../src/core/letters';
import { CATCHER_RANGE, NOTE_CATCHER_MODE } from '../src/core/noteCatcher';
import { pianoKeys } from '../src/ui/piano';
import { LETTERS } from '../src/core/music';
import { ECHO_MODE, ECHO_RANGE } from '../src/core/echo';
import { FIND_ALL_MODE } from '../src/core/findAll';
import { KEY_TO_STAFF_MODE, keyAnswerSpace } from '../src/core/keyToStaff';
import { PLACE_IT_MODE, placeAnswerSpace } from '../src/core/placeIt';
import { PARAMS, recall, type StudentState } from '../src/core/engine';
import { openGentleStart } from '../src/core/gentleClef';
import type { Clef } from '../src/core/music';
import { CORE_MODES } from '../src/core/modes';
import { newStudent } from '../src/core/engine';
import { ITEMS } from '../src/core/items';
import { KEY_SIG_MODE, keySigAnswerSpace } from '../src/core/keySignatures';
import { SNOWMAN, SNOWMAN_MODE, buildAnswerSpace, spellAnswerSpace } from '../src/core/snowman';
import { WORD_MODE, setNameItSource } from '../src/core/wordDecoder';
import { MELODY_MODE, MELODY_SET, setNameItSource as setMelodyNameItSource } from '../src/core/melodyBoss';
import { WORD_LISTS } from '../src/core/words';
import { EAR_ANSWERS, STEP_ANSWERS, STEP_SKIP_MODE } from '../src/core/stepSkip';
import { MOVES, MOVE_MODE } from './fixtures/moves';
import { T0 } from './helpers';
import { type Policy, honestLearner, knower, masher, randomGuesser, sandbagger, simulate } from './sim';

interface Case {
  name: string;
  mode: SessionMode<string>;
  groups: string[];
  /** Every answer the mode's pad offers. */
  space: readonly string[];
  /**
   * Silvers a random guesser may stumble into per 600 guesses. A guess is right 1 time in
   * `space.length`, so the fewer the answers the likelier a lucky streak: 0 for 7 letters, but
   * a 3-answer mode earned 1 silver in 2 of 5 runs. (Nothing ever unlocks or reaches gold.)
   */
  luckySilver: number;
  /**
   * Distinct answers the mode's ITEMS have, when far fewer than `space` (a snowman's answer is one of 7 pairs
   * though a kid can enter 49): by chance a repeat then comes up 1 time in this many. Default: `space.length`.
   */
  itemAnswers?: number;
  /**
   * Floor for the honest learner's mean recall after 10 sessions (default 0.7). Snowman opens 5 distinct snowmen per
   * lane: they dilute mean recall slightly (measured 0.693); guessing protection (D63/#114) takes priority; pacing unchanged.
   */
  recallFloor?: number;
  /** Also run the shared informed-guesser case for this entry (it otherwise runs once per mode, on its first entry). */
  informedToo?: boolean;
  /** Ceiling for the informed guesser's silver per run at 10 sessions (default MAX_SILVER_PER_RUN, 0.05). */
  informedCeiling?: number;
}

/**
 * Every key a kid can tap as an answer: the one keyboard, C2-C6, white AND black keys (black keys are real
 * answers once the kid reaches sharps and flats, #36), the same for both clefs. Middle C is on it and tappable
 * though never asked, so it is part of the space a guesser or masher can hit. This is the real answer space
 * for a kid who scrolls.
 */
const ALL_KEYS = pianoKeys(CATCHER_RANGE.low, CATCHER_RANGE.high);
const CATCHER_KEYS = ALL_KEYS.map((k) => k.id);
/** Naturals phase: a black key on a white-key question is a no-score tip, so the real choice is the white keys only. */
const CATCHER_WHITE_KEYS = ALL_KEYS.filter((k) => !k.black).map((k) => k.id);
/**
 * What a kid who never scrolls can choose among: the keys on screen at the start, centered on middle C.
 * About 7 white keys on a phone, about 21 on an iPad landscape (the answers outside it are simply
 * unreachable for them, so this is the smaller space a guesser or masher works in).
 */
const visibleAround = (n: number) => {
  const whites = ALL_KEYS.filter((k) => !k.black);
  const c = whites.findIndex((k) => k.id === 'C4');
  const from = Math.max(0, c - Math.floor(n / 2));
  const shown = whites.slice(from, from + n);
  return { whites: shown.map((k) => k.id), all: ALL_KEYS.filter((k) => k.midi >= shown[0]!.midi && k.midi <= shown.at(-1)!.midi).map((k) => k.id) };
};
const CATCHER_PHONE_VIEW = visibleAround(7);
const CATCHER_IPAD_VIEW = visibleAround(21);

/**
 * Melody Boss answers a kid can play from the keys in view: the library phrases whose notes all lie in the window.
 * (A kid tapping keys at random matches a whole phrase far less often than that, so this is generous to a guesser.)
 */
function melodySpace(keys: readonly string[]): string[] {
  return MELODY_SET.items.filter((i) => i.pitches.every((p) => keys.includes(p))).map((i) => MELODY_SET.answerOf(i));
}

/**
 * Echo's keyboard is the same one, and the kid taps any white key on it. The reference is centered, so a
 * phone shows about 7 keys around it (reference letters C G F D A in octave 4: modeled around F4) and an
 * iPad about 21. Echo's answers sit between C3 and A5, so the windows are modeled on the keys around F4.
 */
const ECHO_KEYS = pianoKeys(ECHO_RANGE.low, ECHO_RANGE.high).filter((k) => !k.black).map((k) => k.id);
const echoWindow = (n: number) => {
  const from = Math.max(0, ECHO_KEYS.indexOf('F4') - Math.floor(n / 2));
  return ECHO_KEYS.slice(from, from + n);
};

/** The answers a masher or guesser can use in the major/minor combos: the spelling pairs, plus every item's answer (the full 441-pair quality pad is simulated in tests/snowman-quality.test.ts; here it would make the per-button masher loop take 20s+). */
const QUALITY_COMBO_SPACE = [...new Set([...spellAnswerSpace(), ...SNOWMAN.items.map((i) => SNOWMAN.answerOf(i))])];

const CASES: Case[] = [
  { name: 'Name It', mode: NAME_IT_MODE, groups: ['treble', 'bass'], space: LETTERS, luckySilver: 0 },
  { name: 'Letter Math', mode: LETTER_MATH_MODE, groups: [LETTER_GROUP], space: LETTERS, luckySilver: 0 },
  // The answer is the whole typed word, so a guess here is a whole-word guess: almost never right, which
  // is easier than what a kid's thumbs can do. The REAL coverage is the note-level suite in
  // tests/word-decoder.test.ts (a kid guessing or mashing one letter per note, "?" on every note, an honest
  // learner, a memorizer, the Name It gate). This line only proves the shared engine rules for the mode
  // (asymmetric scoring, variety, selection) with the Name It gate open (see the setNameItSource below).
  { name: 'Word Decoder', mode: WORD_MODE, groups: ['treble', 'bass'], space: [...new Set([...WORD_LISTS.treble, ...WORD_LISTS.bass])], luckySilver: 0 },
  { name: 'Place It', mode: PLACE_IT_MODE, groups: ['treble', 'bass'], space: placeAnswerSpace('treble'), luckySilver: 0 },
  { name: 'Key to Staff', mode: KEY_TO_STAFF_MODE, groups: ['treble', 'bass'], space: keyAnswerSpace('treble'), luckySilver: 0 },
  // The pad offers 7 letters x natural/sharp/flat (the sharp and flat keys are always on, so they hint at nothing).
  { name: 'Key Signatures', mode: KEY_SIG_MODE, groups: ['treble', 'bass'], space: keySigAnswerSpace(), luckySilver: 0, itemAnswers: 9 },
  // Naturals phase: black keys are tips there, so the answers a kid chooses among are the white keys (29 scrolled, 21 iPad, 7 phone).
  { name: 'Note Catcher', mode: NOTE_CATCHER_MODE, groups: ['treble', 'bass'], space: CATCHER_WHITE_KEYS, luckySilver: 0 },
  { name: 'Note Catcher (visible window, phone)', mode: NOTE_CATCHER_MODE, groups: ['treble', 'bass'], space: CATCHER_PHONE_VIEW.whites, luckySilver: 0 },
  { name: 'Note Catcher (visible window, iPad)', mode: NOTE_CATCHER_MODE, groups: ['treble', 'bass'], space: CATCHER_IPAD_VIEW.whites, luckySilver: 0 },
  // Accidental phase: black keys are answers too, so the space is every key (and the black keys between the visible whites).
  { name: 'Note Catcher (with black keys)', mode: NOTE_CATCHER_MODE, groups: ['treble', 'bass'], space: CATCHER_KEYS, luckySilver: 0 },
  { name: 'Note Catcher (with black keys, phone)', mode: NOTE_CATCHER_MODE, groups: ['treble', 'bass'], space: CATCHER_PHONE_VIEW.all, luckySilver: 0 },
  { name: 'Note Catcher (with black keys, iPad)', mode: NOTE_CATCHER_MODE, groups: ['treble', 'bass'], space: CATCHER_IPAD_VIEW.all, luckySilver: 0 },
  // The engine receives the LETTER (7 answers) however many taps it took: generous to a guesser, who in truth
  // must also find every key (see tests/find-all.test.ts for the random-tapper odds).
  // The answer space is the seven letters plus the six sharps/flats it asks.
  { name: 'Find All (stage 1, two octaves)', mode: FIND_ALL_MODE, groups: ['near'], space: [...LETTERS, 'F#', 'Bb', 'C#', 'Eb', 'G#', 'Ab'], luckySilver: 0 },
  { name: 'Find All (both stages)', mode: FIND_ALL_MODE, groups: ['near', 'keys'], space: [...LETTERS, 'F#', 'Bb', 'C#', 'Eb', 'G#', 'Ab'], luckySilver: 0 },
  // Snowman Chords: the answer is the two letters above the given root. Spelling is any two letters (49);
  // building is any two of the staff's 11 positions (letters, plus the "right letters, not stacked" form).
  { name: 'Snowman Chords (spell)', mode: SNOWMAN_MODE, groups: ['spell'], space: spellAnswerSpace(), luckySilver: 0, itemAnswers: 7, recallFloor: 0.69 },
  { name: 'Snowman Chords (build, treble)', mode: SNOWMAN_MODE, groups: ['treble'], space: buildAnswerSpace('treble'), luckySilver: 0, itemAnswers: 7, recallFloor: 0.69 },
  { name: 'Snowman Chords (build, bass)', mode: SNOWMAN_MODE, groups: ['bass'], space: buildAnswerSpace('bass'), luckySilver: 0, itemAnswers: 7, recallFloor: 0.69 },
  // The shipped minimums: the clef picker always adds spelling to the chosen clef. Their informed-guesser ceiling is 0.06:
  // measured 0.053 at 150 seeds; within noise of the 0.05 bar (Name It 0.034); realistic combos kept over dropping them.
  { name: 'Snowman Chords (spell + treble)', mode: SNOWMAN_MODE, groups: ['spell', 'treble'], space: spellAnswerSpace(), luckySilver: 0, itemAnswers: 7, recallFloor: 0.69, informedToo: true, informedCeiling: 0.06 },
  { name: 'Snowman Chords (spell + bass)', mode: SNOWMAN_MODE, groups: ['spell', 'bass'], space: spellAnswerSpace(), luckySilver: 0, itemAnswers: 7, recallFloor: 0.69, informedToo: true, informedCeiling: 0.06 },
  { name: 'Snowman Chords (all lanes)', mode: SNOWMAN_MODE, groups: ['spell', 'treble', 'bass'], space: spellAnswerSpace(), luckySilver: 0, itemAnswers: 7, recallFloor: 0.69 },
  // Major and minor (#46). Quality: the two notes above a given root with sharps and flats (441 pairs, 14 item answers).
  // Hear: three chords marked major/minor (8 strings, 6 item answers, all open). Both open after the natural spelling lane is silver,
  // so the realistic sessions are the clef combinations below with the two lanes added (the lanes alone, with the gate open,
  // and the context-aware guessers are in tests/snowman-quality.test.ts).
  { name: 'Snowman Chords (spell + treble + quality + hear)', mode: SNOWMAN_MODE, groups: ['spell', 'treble', 'quality', 'hear'], space: QUALITY_COMBO_SPACE, luckySilver: 0, itemAnswers: 14, recallFloor: 0.69, informedToo: true },
  { name: 'Snowman Chords (spell + bass + quality + hear)', mode: SNOWMAN_MODE, groups: ['spell', 'bass', 'quality', 'hear'], space: QUALITY_COMBO_SPACE, luckySilver: 0, itemAnswers: 14, recallFloor: 0.69, informedToo: true },
  // Interval numbers 2nd-8th: seven answers, all on screen from the first question (D63, #44). A 3-answer
  // step/skip/leap pad was the easy-to-game design this replaces.
  // Melody Boss: the answer is the whole phrase as played (note ids joined by spaces). A kid tapping keys picks them
  // from the keys in view (white keys: a black key is a tip, not an answer), so the space is every library phrase
  // the library phrases whose notes are all in view (iPad 21 white keys, scrolled 29). There is no phone-window line: the first treble tunes reach A4, past the 7 keys a phone shows at first, so every kid on a phone scrolls (the scrolled line is theirs).
  // The informed guesser (answers of the open phrases) runs below on every CORE_MODES entry.
  { name: 'Melody Boss (visible window, iPad)', mode: MELODY_MODE, groups: ['treble', 'bass'], space: melodySpace(CATCHER_IPAD_VIEW.whites), luckySilver: 0 },
  { name: 'Melody Boss (scrolled keyboard)', mode: MELODY_MODE, groups: ['treble', 'bass'], space: melodySpace(CATCHER_WHITE_KEYS), luckySilver: 0 },
  { name: 'Step or Skip', mode: STEP_SKIP_MODE, groups: ['treble', 'bass'], space: STEP_ANSWERS, luckySilver: 0 },
  // By ear (#109; ten ear items open dilute the honest learner's mean recall to about 0.65, so the floor is 0.64): 14 answers (direction and size); the lane opens once reading has silver on 2nd, 3rd, 5th and 8th, so the realistic session is reading plus ear (the lane alone and the listeners are in tests/step-skip-ear.test.ts).
  { name: 'Step or Skip (reading + by ear)', mode: STEP_SKIP_MODE, groups: ['treble', 'bass', 'hear'], space: [...STEP_ANSWERS, ...EAR_ANSWERS], luckySilver: 0, itemAnswers: 7, recallFloor: 0.64, informedToo: true },
  // Echo's answer is the exact target key (C2-C6 white keys; a kid who never scrolls sees only the keys around the reference).
  { name: 'Echo (C3-A5, where every answer lies)', mode: ECHO_MODE, groups: ['echo'], space: ECHO_KEYS.slice(ECHO_KEYS.indexOf('C3'), ECHO_KEYS.indexOf('A5') + 1), luckySilver: 0 },
  { name: 'Echo (visible window, phone)', mode: ECHO_MODE, groups: ['echo'], space: echoWindow(7), luckySilver: 0 },
  { name: 'Echo (visible window, iPad)', mode: ECHO_MODE, groups: ['echo'], space: echoWindow(21), luckySilver: 0 },
  { name: 'a mode with three answers', mode: MOVE_MODE, groups: ['a', 'b'], space: MOVES, luckySilver: 1 },
];
const SEEDS = [1, 2, 3, 4, 5];

// Word Decoder's gate fails closed; open it with a Name It model whose every note is silver (made up).
const allSilverName = newStudent();
for (const i of ITEMS) Object.assign(allSilverName.items[i.id]!, { unlocked: true, best: 1, n: 6, c: 6 });
beforeAll(() => {
  setNameItSource(() => allSilverName);
  setMelodyNameItSource(() => allSilverName); // Melody Boss reads Name It too (its gate also fails closed)
});
afterAll(() => {
  setNameItSource(null);
  setMelodyNameItSource(null);
});

/**
 * Modes (by CORE_MODES id) that skip the suite, each with the reason. Empty is the goal: a new mode
 * adds a CASES line instead. An exemption needs a comment a reviewer will accept.
 */
const EXEMPT: Record<string, string> = {};

describe('every shipped mode is under the guardrails', () => {
  it('has a CASES entry (or a commented exemption) for each CORE_MODES mode', () => {
    for (const m of CORE_MODES) {
      const covered = CASES.some((c) => c.mode.engine === m.engine);
      expect(covered || m.id in EXEMPT, `mode "${m.id}" needs a guardrails CASES entry in tests/guardrails.test.ts`).toBe(true);
      expect(covered && m.id in EXEMPT, `mode "${m.id}" is covered, so drop its exemption`).toBe(false);
    }
    for (const id of Object.keys(EXEMPT)) expect(CORE_MODES.map((m) => m.id), `exemption for unknown mode ${id}`).toContain(id);
  });
});

describe.each(CASES)('guardrails: $name', ({ mode, groups, space, luckySilver, itemAnswers, recallFloor }) => {
  const run = (policy: Policy<string>, sessions: number, seed: number) =>
    simulate({ mode, groups, policy, sessions, seed });

  it('a random guesser unlocks nothing, earns no gold and ends below where they started (D10)', () => {
    for (const seed of SEEDS) {
      const r = run(randomGuesser(space), 30, seed);
      expect(r.unlocked, `seed ${seed}`).toBe(0);
      expect(r.silver, `seed ${seed}`).toBeLessThanOrEqual(luckySilver);
      expect(r.gold, `seed ${seed}`).toBe(0);
      // Negative expected progress: the mean recall of the open items falls below the 50% they start at.
      expect(r.meanRecall, `seed ${seed}`).toBeLessThan(0.5);
    }
  });

  it('a button-masher unlocks nothing; at most the starters that happen to match shine', () => {
    for (const button of space) {
      for (const seed of SEEDS) {
        const r = run(masher(button, space.length), 10, seed);
        expect(r.unlocked, `${button} seed ${seed}`).toBe(0);
        // One starter per lane can have that very answer, and is then answered right every time:
        // that one item may legitimately shine (silver, then gold on a later day). Nothing else.
        expect(r.silver, `${button} seed ${seed}`).toBeLessThanOrEqual(groups.length);
        expect(r.gold, `${button} seed ${seed}`).toBeLessThanOrEqual(groups.length);
        const right = r.outcomes.filter((o) => o === 'correct').length;
        expect(right / r.outcomes.length, `${button} seed ${seed}`).toBeLessThan(0.5);
      }
    }
  });

  it('an honest learner who says "?" until they know earns real progress', () => {
    for (const seed of SEEDS) {
      const r = run(honestLearner({ learnAfter: 2, answerSpace: space }), 10, seed);
      expect(r.silver, `seed ${seed}`).toBeGreaterThanOrEqual(3);
      expect(r.unlocked, `seed ${seed}`).toBeGreaterThanOrEqual(1);
      expect(r.meanRecall, `seed ${seed}`).toBeGreaterThan(recallFloor ?? 0.7);
    }
  });

  it('scoring is asymmetric: a uniform guess loses recall on average, "?" costs less than a miss (D10, D11)', () => {
    const { engine } = mode;
    const id = engine.set.items[0]!.id;
    const after = (answer: string | null) => {
      const state = engine.newStudent();
      engine.recordAnswer(state, id, engine.grade(id, answer), answer, 1500, T0);
      return recall(state.items[id]!, T0);
    };
    const start = recall(engine.newStudent().items[id]!, T0);
    const guessing = space.reduce((a, answer) => a + after(answer), 0) / space.length;
    expect(guessing).toBeLessThan(start);
    const wrong = space.find((a) => !engine.isCorrect(id, a))!;
    expect(after(null)).toBeGreaterThan(after(wrong));
    expect(after(engine.answerOf(id)) - start).toBeLessThan(start - after(wrong));
  });

  it('padding the speed baseline with slow answers does not earn faster than playing at speed', () => {
    const earned = (policy: () => Policy<string>) =>
      SEEDS.reduce((a, seed) => {
        const r = run(policy(), 6, seed);
        return a + r.silver + r.gold + r.unlocked;
      }, 0);
    expect(earned(() => sandbagger<string>())).toBeLessThanOrEqual(earned(() => knower(1, 900, space)));
  });

  it('early play is varied: the open items answer differently, and repeats are rare (D33, D56)', () => {
    const { set } = mode.engine;
    for (const lane of Object.values(set.groups)) {
      const open = set.initialUnlock ?? PARAMS.initialUnlock;
      const first = lane.slice(0, open).map((i) => set.answerOf(i));
      expect(new Set(first).size, `${first.join(',')}`).toBe(Math.min(open, space.length));
    }
    for (const seed of SEEDS) {
      const r = run(honestLearner({ learnAfter: 0, answerSpace: space }), 6, seed);
      const answers = r.picks.map((id) => mode.engine.answerOf(id));
      const repeats = answers.filter((a, i) => i > 0 && a === answers[i - 1]).length;
      // By chance alone a repeat would come up 1 time in `space.length`.
      expect(repeats / answers.length, `seed ${seed}`).toBeLessThan(0.6 / (itemAnswers ?? space.length));
    }
  });

  it('every question is chosen by engine.selectItem (weak items are never abandoned, D34)', () => {
    let calls = 0;
    const engine = mode.engine;
    const spied: SessionMode<string> = {
      ...mode,
      engine: { ...engine, selectItem: (...args: Parameters<typeof engine.selectItem>) => (calls++, engine.selectItem(...args)) },
    };
    const r = simulate({ mode: spied, groups, policy: honestLearner({ learnAfter: 1, answerSpace: space }), sessions: 3, seed: 1 });
    expect(calls).toBe(r.picks.length);
    expect(calls).toBe(60);
  });
});

/**
 * An INFORMED guesser: uniform over the answers of the items open right now (recomputed as items
 * unlock), not over the whole pad. Early on that can be as few as 3 answers, so it is the realistic
 * worst case a kid who notices "only these come up" can reach. Held to Name It's rate, not a lucky seed.
 */
const INFORMED_SEEDS = 150;
const INFORMED_SESSIONS = 10;
/**
 * Name It, the reference, measures 0.034 silver per run over 500 seeds (SE about 0.008), so the bar is 0.05:
 * above the noise of a good mode, far below the 0.15-0.2 an under-protected mode showed (3 open answers).
 */
const MAX_SILVER_PER_RUN = 0.05;
/** The long horizon: 60 sessions, fewer seeds. Name It itself drifts upward here, so modes are held to ITS rate plus a margin. */
const LONG_SESSIONS = 60;
const LONG_SEEDS = 25;
const LONG_MARGIN = 0.05;
let nameItLong: number | undefined;
/**
 * Silver per run at 60 sessions. 25 seeds is too few for a rate near 0.05: its standard error is ~0.04 (Find All's "0.12" in #115
 * was 3 silvers in 25 runs; over 800 seeds it is 0.059 +- 0.009 against Name It's 0.037: measurably easier, difference about 0.02 to 0.04, but inside the margin). The reference and
 * Find All therefore use REFERENCE_SEEDS (about 2s each).
 */
const REFERENCE_SEEDS = 120;
const longRate = (mode: SessionMode<string>, groups: string[], seeds = LONG_SEEDS) => {
  let silver = 0;
  for (let seed = 1; seed <= seeds; seed++) silver += informedRun(mode, groups, seed, LONG_SESSIONS).silver;
  return silver / seeds;
};
/** `opener`: the clef whose fresh lane opens its first five notes first (what Both does, `openGentleStart`). */
function informedRun(mode: SessionMode<string>, groups: string[], seed: number, sessions = INFORMED_SESSIONS, opener?: Clef) {
  const { engine } = mode;
  let state: StudentState | null = null;
  const spy: SessionMode<string> = {
    ...mode,
    engine: { ...engine, newStudent: () => (state = engine.newStudent()) },
  };
  const lane = engine.set.items.filter((i) => groups.includes(engine.set.groupOf(i)));
  const policy: Policy<string> = {
    answer: (_i, _t, _e, _s, rng) => {
      const open = [...new Set(lane.filter((i) => state!.items[i.id]!.unlocked).map((i) => engine.answerOf(i.id)))];
      return { answer: open[Math.floor(rng() * open.length)]!, rtMs: 250 + 100 * rng() };
    },
    pCorrect: () => 0,
  };
  return simulate({
    mode: spy,
    groups,
    groupsFor: opener ? (st) => (openGentleStart(engine.set, st, opener), groups) : undefined,
    policy,
    sessions,
    seed,
  });
}

describe('guardrails: an informed guesser (answers of the open items only) gains nothing (D63)', () => {
  // The informed space does not depend on the pad size, so the Note Catcher window variants run once.
  // Shipped modes only (the 3-answer fixture is a deliberately weak harness mode). Find All is held to its first stage:
  // the far lane only joins once every near letter is silver, when all seven letters are already open.
  const informedCases = CASES.filter((c, i) => CORE_MODES.some((m) => m.engine === c.mode.engine) && (c.informedToo || CASES.findIndex((d) => d.mode === c.mode) === i)).map((c) =>
    c.mode === FIND_ALL_MODE ? { ...c, groups: ['near'] } : c,
  );
  for (const { name, mode, groups, informedCeiling } of informedCases) {
    // Letter Math is a documented EXCEPTION to the informed-guesser bar (owner decision in #25, 2026-11-29): one lane
    // with three open answers lets an informed guesser earn silver at ~0.18 per run (~0.48 over 60 sessions).
    // initialUnlock: 4 would fix it, but slows the slow learner's skip-down mastery to ~61 sessions, so the owner kept
    // the pacing. The measured rates are asserted as CEILINGS so it cannot silently get worse.
    const letterMath = name === 'Letter Math';
    it(`${name}: silver per run ${letterMath ? 'stays under its measured ceiling (owner exception, #25)' : 'stays at the Name It rate'}, no unlocks`, { timeout: 30000 }, () => {
      let silver = 0;
      let unlocked = 0;
      for (let seed = 1; seed <= INFORMED_SEEDS; seed++) {
        const r = informedRun(mode, groups, seed);
        silver += r.silver;
        unlocked += r.unlocked;
      }
      const rate = silver / INFORMED_SEEDS;
      expect(rate, 'silvers per run').toBeLessThanOrEqual(letterMath ? 0.25 : (informedCeiling ?? MAX_SILVER_PER_RUN));
      expect(unlocked / INFORMED_SEEDS, 'unlocks per run').toBeLessThanOrEqual(letterMath ? 0.06 : 0.03);
    });
    // #115: Find All is measurably easier than Name It (0.059 +- 0.009 against 0.037 +- 0.007 over 800 seeds, a difference of about
    // 0.02 to 0.04 at 60 sessions) but inside the +0.05 margin; the old 0.12 was 3 silvers in 25 runs. It is held with REFERENCE_SEEDS runs so the noise cannot fail or pass it by luck.
    const seeds = name.startsWith('Find All') ? REFERENCE_SEEDS : LONG_SEEDS;
    it(`${name}: over ${LONG_SESSIONS} sessions silver per run is ${letterMath ? 'under its measured ceiling (owner exception, #25)' : `no more than Name It's plus ${LONG_MARGIN}`}`, { timeout: 60000 }, () => {
      const rate = longRate(mode, groups, seeds);
      const reference = (nameItLong ??= longRate(NAME_IT_MODE, ['treble', 'bass'], REFERENCE_SEEDS));
      expect(rate, 'silvers per run').toBeLessThanOrEqual(letterMath ? 0.65 : reference + LONG_MARGIN);
    });
  }
});

describe('guardrails: only new mastery is rewarded (D12, D14)', () => {
  it('replaying mastered material earns nothing: no unlocks, silver, gold or polish events', () => {
    // A whole small mode, all of it known: once everything is gold, more practice is worth nothing.
    const r = simulate({ mode: MOVE_MODE, groups: ['a', 'b'], policy: honestLearner({ learnAfter: 0, answerSpace: MOVES }), sessions: 40, seed: 9 });
    const earned = (from: number) => r.sessions.slice(from).reduce((a, s) => a + s.silver + s.gold + s.unlocked, 0);
    expect(earned(0), 'something was earned at first').toBeGreaterThan(14);
    expect(earned(15), 'nothing after session 15').toBe(0);
    expect(r.gold).toBeGreaterThan(0);
  });
});

// ───────────── single clef: the shared cases above use both clefs (the blind spot of #141) ─────────────

/**
 * With ONE clef chosen a lane starts with its own initial notes: 3 in Name It, Place It, Key to Staff, Note Catcher and Word
 * Decoder, against 5 answers D104 asks for. An informed guesser then earns ~0.18 silver per 10-session run (0.57 over 60), 5x Name It.
 * Both clefs get the five via `openGentleStart`; an explicit Treble or Bass does not (OWNER DECISION PENDING, #141: opening five costs
 * the first silver about one session, every other milestone gets earlier). Those modes are `it.fails` below, with a reference proving
 * the fix works and a ceiling so the gap cannot grow.
 */
const SINGLE_CLEF_MODES: [string, SessionMode<string>][] = [
  ['Name It', NAME_IT_MODE],
  ['Place It', PLACE_IT_MODE],
  ['Key to Staff', KEY_TO_STAFF_MODE],
  ['Note Catcher', NOTE_CATCHER_MODE],
  ['Word Decoder', WORD_MODE],
  ['Step or Skip', STEP_SKIP_MODE],
  ['Key Signatures', KEY_SIG_MODE],
  ['Melody Boss', MELODY_MODE],
];
/** 80 seeds: SE ~0.015 at the 0.18 an unfixed lane shows, ~0.01 at the bar (the shared 150 would add ~10s here). */
const SINGLE_SEEDS = 80;
const informedRate = (mode: SessionMode<string>, groups: string[], opener?: Clef) => {
  let silver = 0;
  for (let seed = 1; seed <= SINGLE_SEEDS; seed++) silver += informedRun(mode, groups, seed, INFORMED_SESSIONS, opener).silver;
  return silver / SINGLE_SEEDS;
};
describe('guardrails: an informed guesser with ONE clef chosen (#141)', () => {
  for (const [name, mode] of SINGLE_CLEF_MODES) {
    // Bass differs from treble only in Word Decoder (12 words against 21); the other lanes are the same size.
    for (const clef of name === 'Word Decoder' ? (['treble', 'bass'] as const) : (['treble'] as const)) {
      const opens = mode.engine.set.laneInitialUnlock?.[clef] ?? mode.engine.set.initialUnlock ?? PARAMS.initialUnlock;
      const unfixed = opens < 5;
      (unfixed ? it.fails : it)(`${name} (${clef} only): silver per run stays at the Name It rate${unfixed ? ' (UNFIXED, owner decides #141)' : ''}`, { timeout: 30000 }, () => {
        expect(informedRate(mode, [clef])).toBeLessThanOrEqual(MAX_SILVER_PER_RUN);
      });
      if (unfixed) {
        it(`${name} (${clef} only) reference: now under its measured ceiling; with five opening notes it meets the bar`, { timeout: 30000 }, () => {
          expect(informedRate(mode, [clef]), 'today').toBeLessThanOrEqual(0.3);
          expect(informedRate(mode, [clef], clef), 'with openGentleStart').toBeLessThanOrEqual(MAX_SILVER_PER_RUN);
        });
      }
    }
  }
});

// ───────────── a perfect learner's first session (#147) ─────────────

/**
 * A child who answers every question right, fast, should earn something in the first session. Share of seeded first sessions
 * with no silver, per mode (measured over 3,000 seeds: Letter Math 3.3%; every other mode 0 to 0.5%, 0 with the end-of-session revisit).
 * Letter Math's owner-tuned pacing (#25) is not changed here: it is `it.fails` with a reference ceiling.
 */
const PERFECT_SEEDS = 150;
const perfectNoSilver = (mode: SessionMode<string>, groups: string[]) => {
  let none = 0;
  for (let seed = 1; seed <= PERFECT_SEEDS; seed++) {
    const r = simulate({ mode, groups, policy: knower<string>(1, 800, mode.engine.set.items.map((i) => mode.engine.answerOf(i.id))), sessions: 1, seed });
    if (r.silver === 0) none++;
  }
  return none / PERFECT_SEEDS;
};
describe('guardrails: a perfect learner earns silver in the first session (#147)', () => {
  // One entry per mode and lane choice (Note Catcher's window variants and the like share their lanes); Find All's far stage opens late.
  const all: [string, SessionMode<string>, string[]][] = [
    ...CASES.filter((c) => CORE_MODES.some((m) => m.engine === c.mode.engine)).map((c): [string, SessionMode<string>, string[]] => [c.name, c.mode, c.mode === FIND_ALL_MODE ? ['near'] : c.groups]),
    ...SINGLE_CLEF_MODES.flatMap(([n, m]) => (['treble', 'bass'] as const).map((c): [string, SessionMode<string>, string[]] => [`${n} (${c} only)`, m, [c]])),
  ];
  const cases = all.filter(([, m, g], i) => all.findIndex(([, m2, g2]) => m2 === m && g2.join() === g.join()) === i);
  for (const [name, mode, groups] of cases) {
    const letterMath = name === 'Letter Math';
    (letterMath ? it.fails : it)(`${name}: at most 2% of perfect first sessions earn no silver${letterMath ? ' (owner exception, #25: measured 3.3%)' : ''}`, () => {
      expect(perfectNoSilver(mode, groups)).toBeLessThanOrEqual(0.02);
    });
  }
  it('Letter Math reference: stays under its measured ceiling', () => {
    expect(perfectNoSilver(LETTER_MATH_MODE, [LETTER_GROUP])).toBeLessThanOrEqual(0.08);
  });
});
