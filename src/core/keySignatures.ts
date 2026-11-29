// Key Signatures (#50): read the sharps/flats at the start of the staff and name the major key, then read notes
// "inside" that key (F in G major is F♯). It reuses the shared adaptive engine: this file only defines the
// signature geometry, the items, the order they unlock in, the answers, and the kind words and hints.
//
// SIGNATURES ARE SIGNED COUNTS: +3 is three sharps (A major), -2 two flats (B♭ major), 0 none (C major).
// Only up to six accidentals are drawn and asked: the seventh sharp/flat is a different engraving per clef
// (the 7th flat sits on a different line in bass and treble) and C♯/C♭ major are rare; both can wait.
//
// SPELLING (decision for #10's policy): every key is named by the spelling the signature itself implies. Six
// sharps is F♯ and six flats is G♭: they sound the same, but the SIGNATURE is different, so each has exactly one
// right name and a kid who counts correctly can never be "wrong but right". The pad is graded on the written
// spelling (G♭ for six sharps is wrong, with a gentle "same key, different name" explanation).

import { createEngine } from './engine';
import { defineItemSet } from './itemset';
import {
  type Accidental,
  type AnswerName,
  type Clef,
  type Letter,
  type Note,
  answerName,
  displayName,
  midi,
  parseAnswerName,
  parseNote,
  shiftLetter,
  staffPosition,
} from './music';
import type { SessionMode } from './session';

// ───────────────────────── the signature on the staff ─────────────────────────

/** The order sharps are added in (F C G D A E B) and flats (B E A D G C F): a fifth up / down each time. */
export const SHARP_ORDER: readonly Letter[] = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
export const FLAT_ORDER: readonly Letter[] = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];

/** The most accidentals this mode draws or asks (see the note at the top). */
export const MAX_ACCIDENTALS = 6;

/**
 * Where each accidental sits in TREBLE, written as the note whose line or space it marks. These are the
 * standard engraving positions (the zig-zag that keeps the signature inside the staff): sharps F5 C5 G5 D5 A4
 * E5 B4, flats B4 E5 A4 D5 G4 C5. BASS is the same shape two octaves lower: F3 C3 G3 D3 A2 E3 B2 and
 * B2 E3 A2 D3 G2 C3. The 7th flat (F) is left out on purpose (it differs between clefs).
 */
const TREBLE_SHARP_NOTES = ['F5', 'C5', 'G5', 'D5', 'A4', 'E5', 'B4'] as const;
const TREBLE_FLAT_NOTES = ['B4', 'E5', 'A4', 'D5', 'G4', 'C5'] as const;

/** The accidentals of a signature, in the order they are written (left to right), each as the lined/spaced note it marks. */
export function signatureNotes(count: number, clef: Clef): Note[] {
  if (!Number.isInteger(count) || Math.abs(count) > MAX_ACCIDENTALS) throw new Error(`Unsupported key signature: ${count}`);
  const acc: Accidental = count > 0 ? 1 : -1;
  const table = count > 0 ? TREBLE_SHARP_NOTES : TREBLE_FLAT_NOTES;
  return table.slice(0, Math.abs(count)).map((id) => {
    const n = parseNote(id);
    return { ...n, octave: clef === 'treble' ? n.octave : n.octave - 2, acc };
  });
}

/** Staff positions (0 = bottom line, 8 = top line) of a signature's accidentals, left to right. */
export const signaturePositions = (count: number, clef: Clef): number[] => signatureNotes(count, clef).map((n) => staffPosition(n, clef));

// ───────────────────────── the keys ─────────────────────────

export interface MajorKey {
  /** Answer name of the tonic: 'G', 'Bb', 'F#'. */
  name: AnswerName;
  /** Signed accidental count (+ sharps, - flats). */
  count: number;
}

/** Every major key this mode knows, by signed count. */
export const KEYS: readonly MajorKey[] = [
  { name: 'C', count: 0 },
  { name: 'G', count: 1 },
  { name: 'D', count: 2 },
  { name: 'A', count: 3 },
  { name: 'E', count: 4 },
  { name: 'B', count: 5 },
  { name: 'F#', count: 6 },
  { name: 'F', count: -1 },
  { name: 'Bb', count: -2 },
  { name: 'Eb', count: -3 },
  { name: 'Ab', count: -4 },
  { name: 'Db', count: -5 },
  { name: 'Gb', count: -6 },
];

export const keyOf = (name: string): MajorKey => {
  const k = KEYS.find((x) => x.name === name);
  if (!k) throw new Error(`Unknown key: ${name}`);
  return k;
};

/** "G", "B♭", "F♯": the kid-facing name of a key (or any answer name). */
export function shown(name: string): string {
  const p = parseAnswerName(name);
  return p ? displayName({ letter: p.letter, octave: 4, acc: p.acc }) : name;
}

/** "G major". */
export const keyTitle = (key: MajorKey) => `${shown(key.name)} major`;

/** The letters a signature sharpens or flattens. */
export const alteredLetters = (count: number): Letter[] => (count > 0 ? SHARP_ORDER : FLAT_ORDER).slice(0, Math.abs(count));

/** What the signature does to a letter: +1, -1, or 0. */
export const accidentalFor = (count: number, letter: Letter): Accidental => (alteredLetters(count).includes(letter) ? (count > 0 ? 1 : -1) : 0);

/**
 * The teaching rules, as code: the major key of a signature from the signature alone.
 *  - Sharps: the key is a half step above the LAST sharp (F♯ is last → G).
 *  - Flats: the key is the SECOND-TO-LAST flat (B♭ E♭ → B♭); one flat is F (nothing to count back from).
 * The tests check this against the table above for every key, so the hints can never teach a wrong rule.
 */
export function keyFromRule(count: number): AnswerName {
  if (count === 0) return 'C';
  const altered = alteredLetters(count);
  if (count === -1) return 'F';
  // Sharps: the letter above the last sharp, sharp if the signature sharpens it (the 6th key: last sharp E♯ → F♯).
  const letter = count > 0 ? shiftLetter(altered.at(-1)!, 1) : altered.at(-2)!;
  return answerName(written(letter, 4, accidentalFor(count, letter)));
}

/** A note with the given accidental (a natural carries no `acc` key, as everywhere else). */
const written = (letter: Letter, octave: number, acc: Accidental): Note => (acc ? { letter, octave, acc } : { letter, octave });

// ───────────────────────── items ─────────────────────────

export type KeyRung = 'name' | 'inKey';

export interface KeySigItem {
  id: string;
  clef: Clef;
  rung: KeyRung;
  key: MajorKey;
  /** 'inKey' only: the three notes shown, in order (each written with no accidental of its own). */
  notes?: Note[];
}

/**
 * Teaching order of the 'name' rung: by number of accidentals, with sharps and flats ALTERNATING (all nine are open from
 * the start, see initialUnlock, and all have different answers, so no one button carries early play). C (no accidentals)
 * is an easy, different early win. 5 and 6 accidentals come last.
 */
const NAME_ORDER = ['G', 'F', 'D', 'Bb', 'C', 'A', 'Eb', 'E', 'Ab'] as const;
const NAME_ORDER_LATE = ['B', 'Db', 'F#', 'Gb'] as const;

/**
 * The 'inKey' rung: a signature and THREE notes written with no accidental; spell all three, in order, as they sound in
 * this key ("F♯ C G♯"). One wrong note is a wrong answer. Why three: a kid who can read a note's letter (Name It's skill)
 * has two answers for ONE note (the letter, or the letter with the signature's accidental): a coin flip. Three
 * notes in a row are 1 in 8 for that guesser. Every item mixes notes the signature ALTERS with notes it leaves alone (at
 * least one of each, never all the same kind), so "add the signature's accidental to everything" fails. Notes sit inside
 * the staff (no ledger lines), and some are an octave away from the accidental's own line: a signature covers every octave.
 * An asterisk marks a note the key alters (only for reading this table; the code works it out from the signature).
 */
const IN_KEY: Record<Clef, readonly (readonly [key: string, notes: string])[]> = {
  treble: [
    ['G', 'B4 F5 D5'],
    ['F', 'D5 B4 G4'],
    ['D', 'E5 C5 F4'],
    ['Bb', 'G4 E5 C5'],
    ['A', 'F5 B4 G4'],
    ['Eb', 'A4 F4 B4'],
    ['E', 'D5 G4 B4'],
    ['Ab', 'E4 C5 D5'],
  ],
  bass: [
    ['G', 'B2 F3 D3'],
    ['F', 'D3 B2 G2'],
    ['D', 'E3 C3 F3'],
    ['Bb', 'G3 E3 C3'],
    ['A', 'F3 B2 G2'],
    ['Eb', 'A2 F3 B2'],
    ['E', 'D3 G3 B2'],
    ['Ab', 'E3 C3 D3'],
  ],
};

const nameItem = (clef: Clef, key: string): KeySigItem => ({ id: `ks:${clef}:${key}`, clef, rung: 'name', key: keyOf(key) });
const inKeyItem = (clef: Clef, key: string, notes: string): KeySigItem => ({
  id: `ks:${clef}:in:${key}`,
  clef,
  rung: 'inKey',
  key: keyOf(key),
  notes: notes.split(' ').map(parseNote),
});

/** A clef's teaching lane: the nine easy keys, then spelling notes in them, then the keys with 5 and 6 accidentals. */
function lane(clef: Clef): KeySigItem[] {
  return [
    ...NAME_ORDER.map((k) => nameItem(clef, k)),
    ...IN_KEY[clef].map(([key, notes]) => inKeyItem(clef, key, notes)),
    ...NAME_ORDER_LATE.map((k) => nameItem(clef, k)),
  ];
}

/**
 * The CANONICAL order (progress-code order). APPEND-ONLY; pinned by tests/canonical-order.test.ts. The teaching
 * order above may change; this list may only grow at the end.
 */
export const CANONICAL_ORDER: readonly string[] = [
  // treble: name rung
  'ks:treble:G', 'ks:treble:F', 'ks:treble:D', 'ks:treble:Bb', 'ks:treble:C', 'ks:treble:A', 'ks:treble:Eb', 'ks:treble:E', 'ks:treble:Ab',
  // treble: three notes in the key
  'ks:treble:in:G', 'ks:treble:in:F', 'ks:treble:in:D', 'ks:treble:in:Bb', 'ks:treble:in:A', 'ks:treble:in:Eb', 'ks:treble:in:E', 'ks:treble:in:Ab',
  // treble: five and six accidentals
  'ks:treble:B', 'ks:treble:Db', 'ks:treble:F#', 'ks:treble:Gb',
  // bass
  'ks:bass:G', 'ks:bass:F', 'ks:bass:D', 'ks:bass:Bb', 'ks:bass:C', 'ks:bass:A', 'ks:bass:Eb', 'ks:bass:E', 'ks:bass:Ab',
  'ks:bass:in:G', 'ks:bass:in:F', 'ks:bass:in:D', 'ks:bass:in:Bb', 'ks:bass:in:A', 'ks:bass:in:Eb', 'ks:bass:in:E', 'ks:bass:in:Ab',
  'ks:bass:B', 'ks:bass:Db', 'ks:bass:F#', 'ks:bass:Gb',
];

/** One shown note with the signature applied, as an answer name: F with one sharp is 'F#'. */
export const noteAnswer = (item: KeySigItem, n: Note): AnswerName => answerName(written(n.letter, n.octave, accidentalFor(item.key.count, n.letter)));

/** The names of an 'inKey' item's notes, in order: ['F#', 'C', 'G#']. */
export const inKeyAnswers = (item: KeySigItem): AnswerName[] => item.notes!.map((n) => noteAnswer(item, n));

/** The answer: the key's name ('name'), or the three notes as they sound in the key, space-separated ('inKey'): 'F# C G#'. */
export function keySigAnswer(item: KeySigItem): string {
  return item.rung === 'name' ? item.key.name : inKeyAnswers(item).join(' ');
}

export const KEY_SIGNATURES = defineItemSet<KeySigItem, string>({
  id: 'keysig',
  groups: { treble: lane('treble'), bass: lane('bass') },
  order: CANONICAL_ORDER,
  groupOf: (i) => i.clef,
  answerOf: keySigAnswer,
  // All nine easy keys open from the start (not the usual three), each with a different answer. A kid can see the
  // KIND of signature (sharps, flats or none), so a guesser who reads only that picks among the open keys of that kind:
  // with five open that is 2 keys (G or D, F or B♭) and earned 1.2 medals per 10 sessions; with nine it is 4 and earns
  // 0.06, at Name It's rate. (Seven: 0.27.) Counting the accidentals still decides which one, which is the skill.
  initialUnlock: 9,
  // Naming a key and applying it to a note are different skills; items within a rung transfer a little.
  skillOf: (i) => `${i.clef}:${i.rung}`,
});

export const KEY_SIG_ITEMS = KEY_SIGNATURES.items;
export const keySigEngine = createEngine(KEY_SIGNATURES);
export const KEY_SIG_MODE: SessionMode<string> = { engine: keySigEngine };
export const isKeySigItemId = (id: string) => id.startsWith('ks:');
export const keySigItem = (id: string): KeySigItem => KEY_SIGNATURES.get(id);

/**
 * What a kid can answer with. A name question takes one of the 21 names the pad builds (the seven letters, each natural, ♯
 * or ♭; the ♯/♭ keys are always on, so their presence hints at nothing). A note-spelling question takes three of them in
 * order: 9,261 strings, far too many to enumerate, so this lists the 21 names plus every real spelling answer.
 */
export function keySigAnswerSpace(): string[] {
  const names = (['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const).flatMap((l) => [l, `${l}#`, `${l}b`]);
  const spellings = KEY_SIGNATURES.items.filter((i) => i.rung === 'inKey').map(keySigAnswer);
  return [...names, ...new Set(spellings)];
}

// ───────────────────────── wording ─────────────────────────

/** Short name for toasts and the summary: "G major", "notes in G major". */
export function keySigLabel(id: string): string {
  const item = keySigItem(id);
  const clef = item.clef === 'treble' ? 'treble clef' : 'bass clef';
  return item.rung === 'name' ? `${keyTitle(item.key)} (${clef})` : `notes in ${keyTitle(item.key)} (${clef})`;
}

export const sharpsOrFlats = (count: number): string =>
  count === 0 ? 'no sharps or flats' : `${Math.abs(count)} ${count > 0 ? 'sharp' : 'flat'}${Math.abs(count) === 1 ? '' : 's'}`;

/** The question, no clues in it. */
export const keySigPrompt = (item: KeySigItem) => (item.rung === 'name' ? 'Which major key is this?' : 'Spell these notes, in this key.');

/** The same key under another spelling? (F♯ for G♭.) */
const sameKey = (a: string, b: string) => {
  const pa = parseAnswerName(a);
  const pb = parseAnswerName(b);
  return !!pa && !!pb && midi({ letter: pa.letter, octave: 4, acc: pa.acc }) % 12 === midi({ letter: pb.letter, octave: 4, acc: pb.acc }) % 12;
};

/** The kind sentence after a wrong answer (or null): the same key under another name, or a missing/unneeded accidental. */
export function keySigMistake(item: KeySigItem, answer: string | null): string | null {
  if (answer === null) return null;
  const target = keySigAnswer(item);
  if (answer === target) return null;
  if (item.rung === 'name') {
    return parseAnswerName(answer) && sameKey(answer, target)
      ? `${shown(answer)} and ${shown(target)} are the same piano key. This signature has ${sharpsOrFlats(item.key.count)}, so we call it ${shown(target)}.`
      : null;
  }
  // The first note that is wrong, named kindly (the right letter with the wrong accidental is the common slip).
  const want = inKeyAnswers(item);
  const got = answer.split(' ');
  const i = want.findIndex((w, k) => got[k] !== w);
  const given = parseAnswerName(got[i] ?? '');
  const t = parseAnswerName(want[i]!)!;
  const which = `Note ${i + 1}`;
  if (!given) return null;
  if (sameKey(got[i]!, want[i]!) && given.letter !== t.letter) {
    return `${which}: ${shown(got[i]!)} and ${shown(want[i]!)} are the same piano key. In ${keyTitle(item.key)} this one is spelled ${shown(want[i]!)}.`;
  }
  if (given.letter === t.letter) {
    return t.acc === 0
      ? `${which}: the signature does not change ${t.letter}, so it stays ${t.letter}.`
      : `${which}: the signature puts a ${t.acc > 0 ? 'sharp' : 'flat'} on every ${t.letter}, in every octave, so it is ${shown(want[i]!)}.`;
  }
  return null;
}

export interface KeyHint {
  lines: string[];
}

/** The teaching rules, shown only AFTER an answer. */
export function keySigHint(item: KeySigItem): KeyHint {
  const { count } = item.key;
  const key = keyTitle(item.key);
  const altered = alteredLetters(count);
  const names = altered.map((l) => `${l}${count > 0 ? '♯' : '♭'}`);
  if (item.rung === 'inKey') {
    const walk = item.notes!.map((n) => {
      const out = noteAnswer(item, n);
      return accidentalFor(count, n.letter) === 0 ? `${n.letter} stays ${n.letter}` : `${n.letter} becomes ${shown(out)}`;
    });
    return {
      lines: [
        count === 0
          ? 'C major has no sharps or flats, so every note keeps its plain name.'
          : `${key} has ${sharpsOrFlats(count)}: ${names.join(' ')}. Every ${altered.join(', ')} is ${count > 0 ? 'sharp' : 'flat'}, in every octave.`,
        `Your notes: ${walk.join(', ')}.`,
      ],
    };
  }
  if (count === 0) return { lines: ['No sharps and no flats: C major, all white keys.'] };
  if (count > 0) {
    const last = altered.at(-1)!;
    const lastName = `${last}♯`;
    return {
      lines: [
        `${sharpsOrFlats(count)}: ${names.join(' ')}.`,
        `Sharps: the last sharp is ${lastName}. The key is one half step up from it: ${shown(item.key.name)}.`,
      ],
    };
  }
  return {
    lines: [
      `${sharpsOrFlats(count)}: ${names.join(' ')}.`,
      count === -1
        ? 'One flat is always F major. Learn that one by heart.'
        : `Flats: the second-to-last flat is the key's name. Here that is ${shown(item.key.name)}.`,
    ],
  };
}

/** The tonic triad as MIDI numbers (root, third, fifth), heard by ear only: relative pitch, never named (D3, D4). */
export function tonicTriad(key: MajorKey): [number, number, number] {
  const p = parseAnswerName(key.name)!;
  const root = midi({ letter: p.letter, octave: 4, acc: p.acc });
  return [root, root + 4, root + 7];
}

/** The pitches (MIDI) an 'inKey' item's answer sounds at, in order: the shown notes with the signature applied. */
export const soundingMidis = (item: KeySigItem): number[] => item.notes!.map((n) => midi(written(n.letter, n.octave, accidentalFor(item.key.count, n.letter))));
