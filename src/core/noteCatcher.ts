// Note Catcher: a note on the staff, tap its exact key on the piano (staff → keyboard location).
//
// Items are (clef, note), the same notes and teaching order as Name It but with their own learner
// model (D55). The answer is the exact key, so octave matters: the right letter in the wrong octave is a wrong
// answer, with its own kind explanation.
//
// Sharps and flats (#36) are appended after every natural, alternating like Name It's. The keyboard has no
// spelling (A♯ and B♭ are ONE key), so a black key is graded by pitch. A black key is a real answer once the kid
// has reached accidentals in that clef (see blackKeysLive); before that it is just a tip, never a miss.

import { createEngine } from './engine';
import { ACCIDENTAL_ORDER, TEACHING_ORDER } from './items';
import { defineItemSet } from './itemset';
import { type Clef, type Note, diatonic, displayName, midi, noteId, parseNote, spellings } from './music';
import type { SessionMode } from './session';
import type { StudentState } from './engine';

/** How many recent errors the octave lesson looks at, and the quiet time after showing it. */
const WINDOW = 8;
const COOLDOWN_MS = 30 * 60_000;

export interface CatchItem {
  id: string;
  clef: Clef;
  note: Note;
}

/**
 * The CANONICAL order: progress codes store one record per item by its index here. APPEND-ONLY
 * (tests/canonical-order.test.ts pins it). Same notes as Name It, treble then bass.
 */
export const CANONICAL_ORDER: readonly string[] = [
  // treble
  'catch:treble:G4', 'catch:treble:C4', 'catch:treble:A4', 'catch:treble:F4',
  'catch:treble:E4', 'catch:treble:B4', 'catch:treble:D4', 'catch:treble:C5',
  'catch:treble:D5', 'catch:treble:E5', 'catch:treble:F5', 'catch:treble:G5',
  'catch:treble:A5', 'catch:treble:C6', 'catch:treble:B5', 'catch:treble:A3',
  'catch:treble:B3',
  // bass
  'catch:bass:F3', 'catch:bass:G3', 'catch:bass:E3', 'catch:bass:A3',
  'catch:bass:D3', 'catch:bass:C3', 'catch:bass:B2', 'catch:bass:G2',
  'catch:bass:A2', 'catch:bass:C4', 'catch:bass:B3', 'catch:bass:F2',
  'catch:bass:E2', 'catch:bass:D4', 'catch:bass:E4', 'catch:bass:C2',
  'catch:bass:D2',
  // sharps and flats (#36), appended so every earlier index stays put
  'catch:treble:F#4', 'catch:treble:Bb4', 'catch:treble:C#5', 'catch:treble:Eb5',
  'catch:bass:F#3', 'catch:bass:Bb2', 'catch:bass:C#3', 'catch:bass:Eb3',
];

/**
 * How many of Name It's sharps and flats Note Catcher teaches per clef: the first four (F♯ B♭ C♯ E♭, two sharps and
 * two flats). Why not all six: the progress code has a size budget (2,000 characters), each item costs about 11,
 * and four per clef already put a sharp and a flat on both sides of the keyboard's black-key groups.
 */
const CATCH_ACCIDENTALS = 4;

/** Middle C: the anchor the keyboard always marks, so it is never asked (the marked key would be a free answer). */
export const MIDDLE_C = 'C4';
const isMiddleC = (n: string) => n === MIDDLE_C;

const build = (clef: Clef): CatchItem[] =>
  [...TEACHING_ORDER[clef].filter((n) => !isMiddleC(n)), ...ACCIDENTAL_ORDER[clef].slice(0, CATCH_ACCIDENTALS)].map((n) => ({ id: `catch:${clef}:${n}`, clef, note: parseNote(n) }));

/** The C4 items, retired: they keep their canonical index (saved codes still decode) but are never asked. */
const retiredC4: CatchItem[] = (['treble', 'bass'] as Clef[]).map((clef) => ({ id: `catch:${clef}:${MIDDLE_C}`, clef, note: parseNote(MIDDLE_C) }));

export const NOTE_CATCHER = defineItemSet<CatchItem, string>({
  id: 'catch',
  groups: { treble: build('treble'), bass: build('bass') },
  retired: retiredC4,
  order: CANONICAL_ORDER,
  groupOf: (i) => i.clef,
  // The exact key: 'G4', 'Bb4'. Octave matters. The keyboard names a black key by its sharp ('A#4'), so a
  // black answer is right when it is the same KEY (pitch), whichever way the staff spells it.
  answerOf: (i) => noteId(i.note),
  isCorrect: (i, answer) => /^[A-G](##|#|bb|b)?\d$/.test(answer) && midi(parseNote(answer)) === midi(i.note),
  // Sharps and flats open only when every natural of the clef is silver (owner decision on #10).
  canUnlock: (i, state) => !i.note.acc || naturalsSolid(state, i.clef),
  // Placement tests the naturals only: a kid is never placed onto black keys.
  placeable: (i) => !i.note.acc,
  // First-try credit after 1 right answer in a row (PARAMS' default is 2), the same as Name It: each
  // note is its own fact, and with ~28 keys a guesser is very unlikely to string one together.
  pacing: { firstTryRun: 1 },
});

/** Are the clef's natural notes all silver or better? (Sharps and flats open then.) */
export function naturalsSolid(state: StudentState, clef: Clef): boolean {
  return NOTE_CATCHER.groups[clef]!.every((i) => i.note.acc || (state.items[i.id]?.best ?? 0) >= 1);
}

/**
 * Is a black key a real answer for this question? Yes for a sharp or flat question, and for a natural one
 * once the kid has reached accidentals in the clef (every natural silver). Why: until then black keys are
 * new to the game and a tap is a curiosity, so it only gets a tip; after, a black key for a white-key
 * question is a real confusion (the kid knows black keys are in play), and if it never counted it would be a
 * free "not this one" probe. Reads the learner's state; no globals.
 */
export function blackKeysLive(item: CatchItem, state: StudentState): boolean {
  return !!item.note.acc || naturalsSolid(state, item.clef);
}

export const catcherEngine = createEngine(NOTE_CATCHER);
export const catchItem = (id: string) => NOTE_CATCHER.get(id);

/**
 * The ONE keyboard both clefs share: the lowest bass note to the highest treble note, white key to
 * white key. A clef changes only the staff, never the keys, so treble and bass read as one piano.
 */
export const CATCHER_RANGE = { low: 'C2', high: 'C6' } as const;

// ───────────────────────── wrong answers ─────────────────────────

export type Miss =
  /** The right key family in another octave; `octaves` is signed (+1 = one octave too high). */
  | { kind: 'octave'; octaves: number }
  /** A black key for a white-key question. */
  | { kind: 'black' }
  /** The plain white key of an accidental's letter (the sharp or flat was ignored). */
  | { kind: 'natural'; note: Note }
  | { kind: 'other'; note: Note };

/** Why an answer is wrong. */
export function classifyMiss(item: { note: Note }, answer: string): Miss {
  const note = parseNote(answer);
  const diff = midi(note) - midi(item.note);
  if (diff !== 0 && diff % 12 === 0) return { kind: 'octave', octaves: diff / 12 };
  if (item.note.acc) {
    if (!note.acc && note.letter === item.note.letter && note.octave === item.note.octave) return { kind: 'natural', note };
    return { kind: 'other', note };
  }
  if (note.acc) return { kind: 'black' };
  return { kind: 'other', note };
}

/** Where to find a key, counted from middle C: "just above middle C", "4 white keys below middle C". */
export function whereIs(note: Note): string {
  if (note.acc) return `the black key just ${note.acc > 0 ? 'right' : 'left'} of the ${note.letter} that is ${whereIs({ letter: note.letter, octave: note.octave })}`;
  const d = diatonic(note) - diatonic({ letter: 'C', octave: 4 });
  if (d === 0) return 'middle C';
  const n = Math.abs(d);
  return `${n} white key${n > 1 ? 's' : ''} ${d > 0 ? 'above' : 'below'} middle C`;
}

const COUNT = ['', 'one', 'two', 'three', 'four'];

/** "one octave too high" / "two octaves too low": the one wording of an octave miss (Note Catcher, Key to Staff). */
export function octaveWords(octaves: number): string {
  const n = Math.abs(octaves);
  return `${COUNT[n] ?? n} octave${n > 1 ? 's' : ''} too ${octaves > 0 ? 'high' : 'low'}`;
}

/** A black key's two names, no octave: "G♯ (also called A♭)". A white key is just its letter. */
export function keyNames(note: Note): string {
  const [a, b] = spellings(midi(note)).filter((n) => n.acc);
  return a && b ? `${displayName(a)} (also called ${displayName(b)})` : displayName(note);
}

/** For a sharp or flat: the other name of the same key ("B♭ and A♯ are the same key: one key, two names."); null for a natural. */
export function sameKeyNote(note: Note): string | null {
  if (!note.acc) return null;
  const other = spellings(midi(note)).find((n) => n.acc && n.acc !== note.acc);
  return other ? `${displayName(note)} and ${displayName(other)} are the same key: one key, two names.` : null;
}

/** The kid-facing reason a wrong answer was wrong, e.g. "That's the right letter, but one octave too high." */
export function missText(item: CatchItem, answer: string): string {
  const miss = classifyMiss(item, answer);
  const letter = item.note.letter;
  const name = displayName(item.note);
  const spot = `This ${name} is ${whereIs(item.note)}.`;
  if (miss.kind === 'octave') {
    return `That's the right ${item.note.acc ? 'black key' : 'letter'}, but ${octaveWords(miss.octaves)}. ${spot}`;
  }
  if (miss.kind === 'black') return `That's a black key. This note is a white key: ${letter}. ${spot}`;
  if (miss.kind === 'natural') {
    return `That's ${letter}, the white key. Look left of the note: the ${item.note.acc! > 0 ? '♯ raises' : '♭ lowers'} it to a black key. This note is ${name}. ${spot}`;
  }
  return `That's ${keyNames(miss.note)}. This note is ${name}. ${spot} ${sameKeyNote(item.note) ?? ''}`.trim();
}

// ───────────────────────── diagnose ─────────────────────────

/** Right letter, wrong octave, ≥ 3 of the last 8 errors: suggest finding middle C first. */
export function diagnoseCatcher(state: StudentState, now: number): string | null {
  const errors = state.recentErrors.slice(-WINDOW).filter((e) => e.itemId.startsWith('catch:'));
  const octaveMisses = errors.filter((e) => classifyMiss(catchItem(e.itemId), e.answer).kind === 'octave');
  if (octaveMisses.length < 3) return diagnoseAccidental(state, now);
  const seen = state.lessonsSeen.octave ?? 0;
  if (now - seen < COOLDOWN_MS) return null;
  state.lessonsSeen.octave = now;
  return 'octave';
}

/** The sharp or flat ignored (the white key of its letter), at least 3 of the last 8 errors: look left of the note. */
function diagnoseAccidental(state: StudentState, now: number): string | null {
  const errors = state.recentErrors.slice(-WINDOW).filter((e) => e.itemId.startsWith('catch:'));
  if (errors.filter((e) => classifyMiss(catchItem(e.itemId), e.answer).kind === 'natural').length < 3) return null;
  if (now - (state.lessonsSeen.accidental ?? 0) < COOLDOWN_MS) return null;
  state.lessonsSeen.accidental = now;
  return 'accidental';
}

/** Note Catcher's own mini-lessons (Name It's live in diagnose.ts). */
export const CATCHER_LESSONS = {
  octave: {
    title: 'Right letter, different key!',
    body: [
      'You found the right letter, but in a different octave. The piano repeats the same letters again and again.',
      'Find middle C first: it sits just left of the two black keys in the middle of the piano, and on its own little line on the staff.',
      'Then count up or down from middle C, one white key at a time, until you reach your note.',
    ],
  },
  accidental: {
    title: 'Look left of the note!',
    body: [
      'Some notes have a little sign just to their left. A sharp ♯ raises the note to the very next key up, and a flat ♭ lowers it to the very next key down.',
      'Those next keys are usually the black keys. Two black keys sit in one group, three in the other.',
      'So when you see ♯ or ♭, find the plain white key first, then move to the black key right next to it.',
    ],
  },
} as const;

export const NOTE_CATCHER_MODE: SessionMode<string> = { engine: catcherEngine, diagnose: diagnoseCatcher, lessons: CATCHER_LESSONS };

/**
 * Shown (not scored) when a black key is tapped before the kid has reached sharps and flats in this clef: this
 * note is a white key, so just try again. Once black keys are live (blackKeysLive) a black tap is a real answer.
 */
export const BLACK_KEY_TIP = "That's a black key. This note is a white key. Try again!";
