// Letter Math: musical-alphabet fluency with no staff (decision D5). "What comes after G?",
// "Skip up from C", "What's a 5th up from D?". The foundation of intervals and chords.
//
// It reuses the shared adaptive engine: this file only defines the items, the order they unlock
// in (one ladder, easiest first), the correct letter, and the kid-facing wording and hints.

import { createEngine } from './engine';
import { defineItemSet } from './itemset';
import {
  type AnswerName,
  LETTERS,
  type Letter,
  type Note,
  answerName,
  diatonic,
  displayName,
  fromDiatonic,
  midi,
  parseAnswerName,
  parseNote,
  shiftLetter,
  spellings,
} from './music';
import type { SessionMode } from './session';

export type IntervalSize = 2 | 3 | 4 | 5 | 6 | 7 | 8;
export type Rung = 'after' | 'before' | 'skipUp' | 'skipDown' | `up${IntervalSize}` | `down${IntervalSize}` | 'enh';

export interface LetterItem {
  id: string;
  rung: Rung;
  start: Letter;
  /** Letters moved, signed: +1 = next letter up, -2 = skip down, +4 = a 5th up. 0 for 'enh'. */
  steps: number;
  /** 'enh' only: the written spelling is `start` with this accidental (F + sharp = F♯). */
  acc?: 1 | -1;
}

/**
 * The 'enh' rung ("What's another name for C♯?"): the ten black-key spellings, in teaching order: sharps
 * and flats alternate on different letters, as in Name It, then the same five keys under their other
 * names. E♯, F♭, B♯, C♭ and double sharps/flats wait for a later rung: they are rare, they name a WHITE
 * key (so "another name for F" would need a different question), and they would blur the first lesson,
 * which is that every black key has exactly two names.
 */
export const ENHARMONIC_NAMES: readonly AnswerName[] = ['F#', 'Bb', 'C#', 'Eb', 'G#', 'Ab', 'Gb', 'A#', 'Db', 'D#'];

/** The single unlock lane: the whole ladder is one teaching order. */
export const LETTER_GROUP = 'letters';

/**
 * The ladder, easiest first. Hand-written so a teacher can review and edit it. Each rung lists its
 * start letters in teaching order. Rules:
 *  - Each rung covers all 7 answer letters, and the first three items (open from the start) have
 *    three different answers, so one button can't carry early play.
 *  - The wrap-around (G → A going up, A → G going down) comes right after the first three, so it's
 *    learned early but not on the very first question.
 *  - Skips follow the chain C E G B D F A, the letters of stacked thirds (chords!).
 *  - Numbered intervals start with 2nds and 3rds (new names for steps and skips), then octaves,
 *    5ths, 4ths, 6ths, 7ths. Their start letters go around the circle of fifths.
 *
 * Item ids depend on (rung, start) only. This is the teaching order: the progress-code order is
 * CANONICAL_ORDER below.
 */
const CIRCLE = 'CGDAEBF';
export const LADDER: { rung: Rung; starts: string; names?: readonly AnswerName[] }[] = [
  { rung: 'after', starts: 'CEAGDFB' }, // answers D F B A E G C
  { rung: 'before', starts: 'DGBAEFC' }, // answers C F A G D E B
  { rung: 'skipUp', starts: 'CEGBDFA' }, // answers E G B D F A C
  { rung: 'skipDown', starts: 'CAFDBGE' }, // answers A F D B G E C
  ...([2, 3, 8, 5, 4, 6, 7] as IntervalSize[]).flatMap((n) => [
    { rung: `up${n}` as Rung, starts: CIRCLE },
    { rung: `down${n}` as Rung, starts: CIRCLE },
  ]),
  // Last: the whole alphabet and its intervals come first, so a kid reaches it with letters solid, and the
  // first question explains itself (see letterHint). Appended to CANONICAL_ORDER too.
  { rung: 'enh', starts: '', names: ENHARMONIC_NAMES },
];

/** Signed letters moved for a rung. */
export function rungSteps(rung: Rung): number {
  if (rung === 'after') return 1;
  if (rung === 'before') return -1;
  if (rung === 'skipUp') return 2;
  if (rung === 'skipDown') return -2;
  if (rung === 'enh') return 0;
  const size = Number(rung.replace(/\D/g, ''));
  return rung.startsWith('up') ? size - 1 : -(size - 1);
}

/** Interval number for numbered rungs (2–8), or null for after/before/skips. */
export function rungSize(rung: Rung): IntervalSize | null {
  return /^(up|down)\d$/.test(rung) ? (Number(rung.slice(-1)) as IntervalSize) : null;
}

const ORDINALS: Record<IntervalSize, string> = { 2: '2nd', 3: '3rd', 4: '4th', 5: '5th', 6: '6th', 7: '7th', 8: '8th' };
export const ordinal = (n: IntervalSize) => ORDINALS[n];
/** "a 5th", "an 8th". */
const withArticle = (n: IntervalSize) => `${n === 8 ? 'an' : 'a'} ${ORDINALS[n]}`;
const upDown = (item: LetterItem) => (item.steps > 0 ? 'up' : 'down');

/** Short title for a rung (mastery map rows). */
export function rungTitle(rung: Rung): string {
  if (rung === 'after') return 'Next letter up';
  if (rung === 'before') return 'Next letter down';
  if (rung === 'skipUp') return 'Skip up';
  if (rung === 'skipDown') return 'Skip down';
  if (rung === 'enh') return 'Other name';
  return `${ordinal(rungSize(rung)!)} ${rung.startsWith('up') ? 'up' : 'down'}`;
}

/**
 * The CANONICAL order of Letter Math items: progress codes store one record per item by its index
 * here. APPEND-ONLY: never reorder or remove (tests/canonical-order.test.ts pins every index).
 * LADDER above is the teaching order and may be edited freely; new items get appended here.
 */
export const CANONICAL_ORDER: readonly string[] = [
  // after
  'lm:after:C', 'lm:after:E', 'lm:after:A', 'lm:after:G', 'lm:after:D', 'lm:after:F', 'lm:after:B',
  // before
  'lm:before:D', 'lm:before:G', 'lm:before:B', 'lm:before:A', 'lm:before:E', 'lm:before:F', 'lm:before:C',
  // skipUp
  'lm:skipUp:C', 'lm:skipUp:E', 'lm:skipUp:G', 'lm:skipUp:B', 'lm:skipUp:D', 'lm:skipUp:F', 'lm:skipUp:A',
  // skipDown
  'lm:skipDown:C', 'lm:skipDown:A', 'lm:skipDown:F', 'lm:skipDown:D', 'lm:skipDown:B', 'lm:skipDown:G', 'lm:skipDown:E',
  // up2
  'lm:up2:C', 'lm:up2:G', 'lm:up2:D', 'lm:up2:A', 'lm:up2:E', 'lm:up2:B', 'lm:up2:F',
  // down2
  'lm:down2:C', 'lm:down2:G', 'lm:down2:D', 'lm:down2:A', 'lm:down2:E', 'lm:down2:B', 'lm:down2:F',
  // up3
  'lm:up3:C', 'lm:up3:G', 'lm:up3:D', 'lm:up3:A', 'lm:up3:E', 'lm:up3:B', 'lm:up3:F',
  // down3
  'lm:down3:C', 'lm:down3:G', 'lm:down3:D', 'lm:down3:A', 'lm:down3:E', 'lm:down3:B', 'lm:down3:F',
  // up8
  'lm:up8:C', 'lm:up8:G', 'lm:up8:D', 'lm:up8:A', 'lm:up8:E', 'lm:up8:B', 'lm:up8:F',
  // down8
  'lm:down8:C', 'lm:down8:G', 'lm:down8:D', 'lm:down8:A', 'lm:down8:E', 'lm:down8:B', 'lm:down8:F',
  // up5
  'lm:up5:C', 'lm:up5:G', 'lm:up5:D', 'lm:up5:A', 'lm:up5:E', 'lm:up5:B', 'lm:up5:F',
  // down5
  'lm:down5:C', 'lm:down5:G', 'lm:down5:D', 'lm:down5:A', 'lm:down5:E', 'lm:down5:B', 'lm:down5:F',
  // up4
  'lm:up4:C', 'lm:up4:G', 'lm:up4:D', 'lm:up4:A', 'lm:up4:E', 'lm:up4:B', 'lm:up4:F',
  // down4
  'lm:down4:C', 'lm:down4:G', 'lm:down4:D', 'lm:down4:A', 'lm:down4:E', 'lm:down4:B', 'lm:down4:F',
  // up6
  'lm:up6:C', 'lm:up6:G', 'lm:up6:D', 'lm:up6:A', 'lm:up6:E', 'lm:up6:B', 'lm:up6:F',
  // down6
  'lm:down6:C', 'lm:down6:G', 'lm:down6:D', 'lm:down6:A', 'lm:down6:E', 'lm:down6:B', 'lm:down6:F',
  // up7
  'lm:up7:C', 'lm:up7:G', 'lm:up7:D', 'lm:up7:A', 'lm:up7:E', 'lm:up7:B', 'lm:up7:F',
  // down7
  'lm:down7:C', 'lm:down7:G', 'lm:down7:D', 'lm:down7:A', 'lm:down7:E', 'lm:down7:B', 'lm:down7:F',
  // enh (#35)
  'lm:enh:F#', 'lm:enh:Bb', 'lm:enh:C#', 'lm:enh:Eb', 'lm:enh:G#', 'lm:enh:Ab', 'lm:enh:Gb', 'lm:enh:A#', 'lm:enh:Db', 'lm:enh:D#',
];

function buildItems(): LetterItem[] {
  return LADDER.flatMap(({ rung, starts, names }) =>
    names
      ? names.map((n) => {
          const p = parseAnswerName(n)!;
          return { id: `lm:${rung}:${n}`, rung, start: p.letter, steps: 0, acc: p.acc as 1 | -1 };
        })
      : [...starts].map((s) => ({ id: `lm:${rung}:${s}`, rung, start: s as Letter, steps: rungSteps(rung) })),
  );
}

/** The written note (octave 4): C for 'after C', F♯ for an 'enh' item. */
function startNote(item: LetterItem): Note {
  return parseNote(`${item.start}${item.acc === 1 ? '#' : item.acc === -1 ? 'b' : ''}4`);
}
/** The kid-facing name of the start: `C`, `F♯`. */
export const startName = (item: LetterItem) => displayName(startNote(item));

/** The other black-key spelling of an 'enh' item's key: F♯ → G♭. */
function otherSpelling(item: LetterItem): Note {
  const n = startNote(item);
  return spellings(midi(n)).find((s) => s.acc && s.letter !== n.letter)!;
}

/**
 * The answer, as a bare name: a letter, or for 'enh' the OTHER spelling ('Gb'). Grading is plain equality
 * (the engine default), so on the pad the original spelling is wrong, same key or not.
 */
export function letterAnswer(item: LetterItem): AnswerName {
  return item.rung === 'enh' ? answerName(otherSpelling(item)) : shiftLetter(item.start, item.steps);
}

export const LETTER_MATH = defineItemSet<LetterItem, string>({
  id: 'letters',
  groups: { [LETTER_GROUP]: buildItems() },
  order: CANONICAL_ORDER,
  groupOf: () => LETTER_GROUP,
  answerOf: letterAnswer,
  // Placement uses the plain A–G pad: the enharmonic rung (spelling questions) is reached by the ladder, never placed.
  placeable: (i) => i.rung !== 'enh',
  // Items of a rung predict each other: ace a few and the rest of the rung opens (see PACING).
  skillOf: (i) => i.rung,
  // Owner-tuned pacing (#25): no end-of-session revisit (#147 proposes one; the owner decides).
  pacing: { revisitNearEnd: false },
});

export const LETTER_ITEMS = LETTER_MATH.items;
export const letterEngine = createEngine(LETTER_MATH);
export const LETTER_MATH_MODE: SessionMode<string> = { engine: letterEngine };

export const isLetterItemId = (id: string) => id.startsWith('lm:');
export const letterItem = (id: string) => LETTER_MATH.get(id);

// ───────────────────────── wording ─────────────────────────

/** The question, split so the start letter can be shown big: `${lead} ${letter}${tail}`. */
export function prompt(item: LetterItem): { lead: string; letter: string; tail: string } {
  const size = rungSize(item.rung);
  const letter: string = startName(item);
  if (item.rung === 'enh') return { lead: "What's another name for", letter, tail: '?' };
  if (item.rung === 'after') return { lead: 'What comes after', letter, tail: '?' };
  if (item.rung === 'before') return { lead: 'What comes before', letter, tail: '?' };
  if (item.rung === 'skipUp') return { lead: 'Skip up from', letter, tail: '. Where do you land?' };
  if (item.rung === 'skipDown') return { lead: 'Skip down from', letter, tail: '. Where do you land?' };
  return { lead: `What's ${withArticle(size!)} ${upDown(item)} from`, letter, tail: '?' };
}

/** Short name for toasts and the summary, e.g. "after G", "a 5th up from D". */
export function letterLabel(id: string): string {
  const item = letterItem(id);
  const size = rungSize(item.rung);
  if (item.rung === 'enh') return `another name for ${startName(item)}`;
  if (item.rung === 'after') return `after ${item.start}`;
  if (item.rung === 'before') return `before ${item.start}`;
  if (item.rung === 'skipUp') return `skip up from ${item.start}`;
  if (item.rung === 'skipDown') return `skip down from ${item.start}`;
  return `${withArticle(size!)} ${upDown(item)} from ${item.start}`;
}

/** The answer as a sentence: "After G comes A." */
export function answerSentence(item: LetterItem): string {
  const ans = letterAnswer(item);
  if (item.rung === 'enh') return `${startName(item)} and ${shown(ans)} are two names for the same key.`;
  if (item.rung === 'after') return `After ${item.start} comes ${ans}.`;
  if (item.rung === 'before') return `Before ${item.start} comes ${ans}.`;
  if (item.rung === 'skipUp' || item.rung === 'skipDown') {
    return `Skip ${item.steps > 0 ? 'up' : 'down'} from ${item.start} and you land on ${ans}.`;
  }
  const phrase = withArticle(rungSize(item.rung)!);
  return `${phrase[0]!.toUpperCase()}${phrase.slice(1)} ${upDown(item)} from ${item.start} is ${ans}.`;
}

/** `D♭` for 'Db', `G` for 'G'. */
export function shown(name: string): string {
  const p = parseAnswerName(name);
  return p ? displayName(parseNote(`${p.letter}${p.acc === 1 ? '#' : p.acc === -1 ? 'b' : ''}4`)) : name;
}

export interface WalkStep {
  letter: Letter;
  /** What to show instead of the bare letter (the spelled name, F♯). */
  label?: string;
  /** Count label for numbered intervals (the start letter is 1). */
  n?: number;
  /** A letter jumped over by a skip. */
  skipped?: boolean;
}

export interface LetterHint {
  /** The letters walked from the start to the answer, inclusive. */
  walk: WalkStep[];
  lines: string[];
}

/** Letters walked from `start`, `steps` letters up (positive) or down, inclusive. */
export function walkLetters(start: Letter, steps: number): Letter[] {
  const dir = steps >= 0 ? 1 : -1;
  return Array.from({ length: Math.abs(steps) + 1 }, (_, i) => shiftLetter(start, i * dir));
}

/** Does this walk go past the end of the alphabet (G → A up, or A → G down)? */
function wraps(walk: Letter[], up: boolean): boolean {
  return walk.some((l, i) => i > 0 && (up ? walk[i - 1] === 'G' && l === 'A' : walk[i - 1] === 'A' && l === 'G'));
}

/** Gentle words when an 'enh' answer is just the name the question gave; empty otherwise. */
export function sameNameFeedback(item: LetterItem, answer: string | null): string {
  return item.rung === 'enh' && answer !== null && shown(answer) === startName(item)
    ? `${shown(answer)} is the name I gave you! This one wants the OTHER name for the same key.`
    : '';
}

function enharmonicHint(item: LetterItem): LetterHint {
  const n = startNote(item);
  const o = otherSpelling(item);
  const side = (x: Note) => `the key just ${(x.acc ?? 0) > 0 ? 'above' : 'below'} ${x.letter}`;
  return {
    walk: [
      { letter: n.letter, label: displayName(n) },
      { letter: o.letter, label: displayName(o) },
    ],
    lines: [
      `Every black key has two names. ${displayName(n)} is ${side(n)}. ${displayName(o)} is ${side(o)}. It is the same key!`,
    ],
  };
}

export function letterHint(item: LetterItem): LetterHint {
  if (item.rung === 'enh') return enharmonicHint(item);
  const up = item.steps > 0;
  const letters = walkLetters(item.start, item.steps);
  const ans = letterAnswer(item);
  const wrapLine = up ? 'After G, the alphabet starts over at A.' : 'Before A, the alphabet loops back around to G.';
  const wrapped = wraps(letters, up);
  const size = rungSize(item.rung);

  if (size === null && Math.abs(item.steps) === 1) {
    return {
      walk: letters.map((letter) => ({ letter })),
      lines: [
        wrapped
          ? `The musical alphabet only goes from A to G. ${wrapLine}`
          : `Go ${up ? 'up' : 'back'} one letter in the musical alphabet: A B C D E F G.`,
      ],
    };
  }
  if (size === null) {
    const chain = up ? 'C E G B D F A' : 'A F D B G E C';
    return {
      walk: letters.map((letter, i) => ({ letter, skipped: i === 1 })),
      lines: [
        `A skip jumps over one letter: from ${item.start}, hop over ${letters[1]}, land on ${ans}.`,
        ...(wrapped ? [wrapLine] : []),
        `Skips make a chain: ${chain}.`,
      ],
    };
  }
  const counted = letters.map((l, i) => `${l}(${i + 1})`).join(' ');
  const intro: Partial<Record<IntervalSize, string>> = {
    2: 'A 2nd is the very next letter.',
    3: 'A 3rd is a skip.',
    8: 'An 8th (an octave) lands on the same letter.',
  };
  return {
    walk: letters.map((letter, i) => ({ letter, n: i + 1 })),
    lines: [
      ...(intro[size] ? [intro[size]] : []),
      `Count ${size} letters ${up ? 'up' : 'down'}, starting on ${item.start}: ${counted}.`,
      ...(wrapped ? [wrapLine] : []),
    ],
  };
}

/** Notes to play after answering: the start note, then the answer note (natural notes near middle C). */
export function letterNotes(item: LetterItem): [Note, Note] {
  if (item.rung === 'enh') return [startNote(item), otherSpelling(item)];
  const start: Note = { letter: item.start, octave: 4 };
  return [start, fromDiatonic(diatonic(start) + item.steps)];
}

/** Rungs in ladder order, each with its items by start letter A–G (for the mastery map). */
export function rungRows(): { rung: Rung; items: LetterItem[] }[] {
  const az = [...LETTERS.slice(5), ...LETTERS.slice(0, 5)]; // A B C D E F G
  return LADDER.map(({ rung, names }) => ({
    rung,
    items: names ? names.map((n) => letterItem(`lm:${rung}:${n}`)) : az.map((l) => letterItem(`lm:${rung}:${l}`)),
  }));
}
