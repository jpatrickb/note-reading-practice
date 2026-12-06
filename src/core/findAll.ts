// Find All: "Find all the Gs!" The kid taps every white key with that letter name on the ONE keyboard
// Note Catcher uses (C2 to C6, middle C marked), so the whole piano is one mental map.
//
// One item per letter; the answer is the letter. The kid makes several taps per question, but that is
// the input's business (src/ui/findAll.ts): the engine sees ONE answer, the letter when every key was
// found, or the name of the first wrong key (which feeds the confusion matrix).
//
// Sharps and flats (#36): "Find all the F♯s!" asks for every black key of that pitch. They are appended after the
// naturals and open only when the lane's seven letters are all silver (owner decision on #10); a far-stage one also
// waits for the same sharp or flat to be silver in the near stage. A black key is a real answer only where the kid
// asked for them (blackKeysLive); on a letter question a black tap is a tip, as it always was.

import { type StudentState, createEngine, level } from './engine';
import { defineItemSet } from './itemset';
import { type Accidental, type Letter, type Note, answerName, displayName, midi, parseNote } from './music';
import { CATCHER_RANGE } from './noteCatcher';
import type { SessionMode } from './session';

/** Stage 1 ('near'): only the keys in the two octaves around middle C count. Stage 2 ('far'): the whole keyboard. */
export type Span = 'near' | 'far';

export interface FindItem {
  id: string;
  letter: Letter;
  /** A sharp or flat: the keys to find are the black keys of that pitch. Absent for a white-key letter. */
  acc?: Accidental;
  span: Span;
}

/** Sharps and flats in each stage: Name It's six, alternating, a different letter each time (F♯ B♭ C♯ E♭ G♯ A♭). */
const ACCIDENTALS: readonly string[] = ['F#', 'Bb', 'C#', 'Eb', 'G#', 'Ab'];
const accItem = (span: Span, name: string): FindItem => {
  const n = parseNote(`${name}4`);
  return { id: span === 'near' ? `find:2oct:${name}` : `find:${name}`, letter: n.letter, acc: n.acc, span };
};

/**
 * The stage-1 zone: C3 to B4, 14 white keys, 7 on each side of middle C's octave line (C4 is the first
 * key of the upper octave). Why this and not C3-C5: every letter then has exactly 2 keys (an even,
 * learnable pair: "one in each octave"), the zone is symmetric around the anchor the kid already knows,
 * and it ends on a B so no letter gets a lone third key at the edge.
 */
export const NEAR_ZONE = { low: 'C3', high: 'B4' } as const;

/** Teaching order: the anchors first (C, F: the black-key groups), their neighbors next. First four answers differ (four open at first). */
const TEACHING: readonly Letter[] = ['C', 'F', 'E', 'B', 'D', 'G', 'A'];

export const NEAR_LANE = 'near';
export const FAR_LANE = 'keys';
/** Kept for callers that mean the whole-keyboard lane. */
export const FIND_LANE = FAR_LANE;

/**
 * The CANONICAL order (progress codes); APPEND-ONLY, pinned by tests/find-all.test.ts. The seven
 * whole-keyboard items came first; the gentle two-octave stage was appended after them.
 */
export const CANONICAL_ORDER: readonly string[] = [
  ...TEACHING.map((l) => `find:${l}`),
  ...TEACHING.map((l) => `find:2oct:${l}`),
  // sharps and flats (#36), appended so every earlier index stays put
  ...ACCIDENTALS.map((n) => `find:2oct:${n}`),
  ...ACCIDENTALS.map((n) => `find:${n}`),
];

/** Every white key on the shared keyboard (C2 to C6), as note ids, low to high. */
const WHITES: readonly string[] = (() => {
  const out: string[] = [];
  for (let o = Number(CATCHER_RANGE.low.slice(1)); o <= Number(CATCHER_RANGE.high.slice(1)); o++) {
    for (const l of 'CDEFGAB') out.push(`${l}${o}`);
  }
  return out.slice(0, out.indexOf(CATCHER_RANGE.high) + 1);
})();

/** Is this key (white or black) inside the stage-1 zone, C3 up to B4? */
const inZone = (k: string) => midi(parseNote(k)) >= midi(parseNote(NEAR_ZONE.low)) && midi(parseNote(k)) <= midi(parseNote(NEAR_ZONE.high));

/** Is this key inside the stage-1 zone? */
export const isNearKey = inZone;

/** Every black key on the shared keyboard, as sharp-spelled note ids ('C#2'), low to high (the piano names them so). */
const BLACKS: readonly string[] = WHITES.filter((k) => 'CDFGA'.includes(k[0]!) && k !== CATCHER_RANGE.high).map((k) => `${k[0]}#${k.slice(1)}`);

/** The keys to find for a letter, low to high: whole keyboard ("G2".."G5") or just the zone ("G3", "G4"). */
export const targetsOf = (letter: Letter, span: Span = 'far'): string[] =>
  WHITES.filter((k) => k[0] === letter && (span === 'far' || inZone(k)));

/** The keys to find for an item: its white keys, or every black key of its pitch (F♯ and G♭ are the same keys). */
export function keysOf(item: Pick<FindItem, 'letter' | 'acc' | 'span'>): string[] {
  if (!item.acc) return targetsOf(item.letter, item.span);
  const want = midi({ letter: item.letter, octave: 4, acc: item.acc }) % 12;
  return BLACKS.filter((k) => midi(parseNote(k)) % 12 === want && (item.span === 'far' || inZone(k)));
}

/** The item's name for the kid: "G", "F♯", "B♭". */
export const nameOf = (item: Pick<FindItem, 'letter' | 'acc'>) => displayName({ letter: item.letter, octave: 4, acc: item.acc });

export const FIND_ALL = defineItemSet<FindItem, string>({
  id: 'find',
  groups: {
    [NEAR_LANE]: [...TEACHING.map((letter) => ({ id: `find:2oct:${letter}`, letter, span: 'near' as const })), ...ACCIDENTALS.map((n) => accItem('near', n))],
    [FAR_LANE]: [...TEACHING.map((letter) => ({ id: `find:${letter}`, letter, span: 'far' as const })), ...ACCIDENTALS.map((n) => accItem('far', n))],
  },
  order: CANONICAL_ORDER,
  groupOf: (i) => (i.span === 'near' ? NEAR_LANE : FAR_LANE),
  answerOf: (i) => answerName({ letter: i.letter, octave: 4, acc: i.acc }),
  // Sharps and flats open when the lane's seven letters are silver; a far one also waits for the same one near.
  canUnlock: (i, state) => !i.acc || accidentalsOpen(state, i),
  // A question takes as many taps as it has keys: the speed baseline is per key, so C (five keys) is not "slow".
  rtUnits: (i) => keysOf(i).length,
  // Four letters open at first (distinct answers C F E B) and first-try credit after a run of 3: an informed guesser
  // (open answers only) earned silver 0.2 per run with three open; this brings it to the Name It rate. Honest pacing is unchanged.
  initialUnlock: 4,
  pacing: { firstTryRun: 3 },
});

const silver = (state: StudentState, id: string) => (state.items[id]?.best ?? 0) >= 1;

/** Are the lane's seven letters all silver, and (far stage) is the same sharp or flat silver near? */
function accidentalsOpen(state: StudentState, item: FindItem): boolean {
  if (!lane(item).every((i) => i.acc || silver(state, i.id))) return false;
  return item.span === 'near' || silver(state, `find:2oct:${answerName({ letter: item.letter, octave: 4, acc: item.acc })}`);
}
const lane = (item: FindItem): readonly FindItem[] => FIND_ALL.groups[item.span === 'near' ? NEAR_LANE : FAR_LANE]!;

/**
 * Is a black key a real answer for this question? Only for a sharp or flat question. On a letter question a black
 * tap is a no-score tip: the plain letter says the keys are white, so it tells nothing, and black keys sit over the
 * tops of the white keys, so a slip is likely (and a miss here would end the question).
 */
export const blackKeysLive = (item: FindItem): boolean => !!item.acc;

/**
 * Which lanes a session practices: the gentle two-octave stage until every one of its letters is silver
 * or better, then both (the near letters stay in rotation, so they keep getting polished).
 */
export function findGroups(state: StudentState | undefined): string[] {
  // The seven letters decide (not the sharps and flats, which open once they are silver).
  const done = !!state && (FIND_ALL.groups[NEAR_LANE] ?? []).every((i) => i.acc || ['silver', 'gold'].includes(level(state.items[i.id]!)));
  return done ? [NEAR_LANE, FAR_LANE] : [NEAR_LANE];
}

export const findEngine = createEngine(FIND_ALL);
export const findItem = (id: string) => FIND_ALL.get(id);

/**
 * The one answer the engine receives for a finished question: the item's letter when every key was
 * found, otherwise the letter of the first wrong key (never the item's own, so it grades wrong).
 */
export const answerFor = (item: FindItem, wrongKey: string | null): string =>
  wrongKey === null ? findEngine.answerOf(item.id) : answerName(parseNote(wrongKey));

/** "Find all the Gs!" / "Find all the F♯s!" */
export const promptText = (item: FindItem) => `Find all the ${nameOf(item)}s!`;

/** A key (an answer name like 'G#') for the kid after the answer: "F", "G♯ (also called A♭)". */
export const keyNameOf = (name: string): string => {
  const n: Note = parseNote(`${name}4`);
  return n.acc ? `${displayName(n)} (also called ${displayName({ letter: LETTER_AFTER[n.letter], octave: n.octave, acc: -1 })})` : n.letter;
};
const LETTER_AFTER: Record<Letter, Letter> = { C: 'D', D: 'E', E: 'F', F: 'G', G: 'A', A: 'B', B: 'C' };

/** The black-key landmark that places each letter, using only guide letters taught before it. */
const LANDMARK: Record<Letter, string> = {
  C: 'C is just to the left of each group of two black keys.',
  F: 'F is just to the left of each group of three black keys.',
  E: 'E is just to the right of each group of two black keys.',
  B: 'B is just to the right of each group of three black keys.',
  D: 'D is in the middle of each group of two black keys, just right of C.',
  G: 'G sits inside each group of three black keys, between the first and second black key, just right of F.',
  A: 'A sits inside each group of three black keys, between the second and third black key, just right of G.',
};
export const landmarkFor = (letter: Letter) => LANDMARK[letter];

/** The black-key landmark for a sharp or flat, by its groups: the first / middle / last black key of the two or three. */
const BLACK_LANDMARK: Record<string, string> = {
  'F#': 'F♯ is the first black key in each group of three, just right of F.',
  Bb: 'B♭ is the last black key in each group of three, just left of B.',
  'C#': 'C♯ is the first black key in each group of two, just right of C.',
  Eb: 'E♭ is the second black key in each group of two, just left of E.',
  'G#': 'G♯ is the middle black key in each group of three, just right of G.',
  Ab: 'A♭ is the middle black key in each group of three, just left of A.',
};
/** The hint for an item, white-key or black-key. */
export const landmarkOf = (item: FindItem): string => (item.acc ? BLACK_LANDMARK[answerName({ letter: item.letter, octave: 4, acc: item.acc })]! : LANDMARK[item.letter]);
/** For a sharp or flat: the other name of the same key. */
export const sameKeyLine = (item: FindItem): string | null => {
  if (!item.acc) return null;
  const other = displayName(item.acc > 0 ? { letter: LETTER_AFTER[item.letter], octave: 4, acc: -1 } : { letter: LETTER_BEFORE[item.letter], octave: 4, acc: 1 });
  return `${nameOf(item)} and ${other} are the same keys: one key, two names.`;
};
const LETTER_BEFORE: Record<Letter, Letter> = { C: 'B', D: 'C', E: 'D', F: 'E', G: 'F', A: 'G', B: 'A' };

export const FIND_ALL_MODE: SessionMode<string> = { engine: findEngine };
