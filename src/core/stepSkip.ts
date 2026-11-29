// Step or Skip: two notes on the staff; name the interval between them (2nd to 8th). See it, then
// hear it: the two notes sound AFTER the answer (relative pitch, D3/D4), never as a clue before it.
//
// ANSWER SPACE (D63): the answer is the interval NUMBER, "2" to "8": seven answers, and all seven buttons
// are on screen from the first question (only the items open up, never the buttons), so a guesser is right
// 1 time in 7, and 1 in 5 for a kid who works out which answers the first open items can have. A 3-answer pad was easy to game (#18); step / skip / leap are the words the feedback teaches
// for a 2nd / a 3rd / anything bigger, not the answer.
//
// Items are interval CONCEPTS (clef, direction, size). Every question draws two fresh natural notes
// from the clef's staff, so the same item looks different each time and cannot be memorised.

import { createEngine } from './engine';
import { defineItemSet } from './itemset';
import { type Clef, type Note, diatonic, letterWalk, noteAtPosition } from './music';
import type { SessionMode } from './session';

export type Direction = 'up' | 'down';
export type IntervalSize = 2 | 3 | 4 | 5 | 6 | 7 | 8;
export const SIZES: readonly IntervalSize[] = [2, 3, 4, 5, 6, 7, 8];
/** Every answer the pad offers: always all seven. */
export const STEP_ANSWERS: readonly string[] = SIZES.map(String);

export interface StepItem {
  id: string;
  clef: Clef;
  dir: Direction;
  size: IntervalSize;
}

/**
 * Teaching order, easiest first, the same in both clefs. The first FIVE items are open from the
 * start and have five different answers (D33): a kid who learns which answers the open items can have
 * (2nd to 5th) still guesses 1 in 5, which keeps even that informed guesser at Name It's silver rate (D63). (The engine also avoids asking the same answer twice in a row.)
 */
const TEACHING: readonly (readonly [Direction, IntervalSize])[] = [
  ['up', 2], ['up', 3], ['up', 4], ['up', 5], ['up', 8], ['down', 2], ['down', 3],
  ['down', 4], ['down', 5], ['down', 8], ['up', 6], ['up', 7], ['down', 6], ['down', 7],
];

const idOf = (clef: Clef, dir: Direction, size: number) => `ss:${clef}:${dir}${size}`;
const build = (clef: Clef): StepItem[] => TEACHING.map(([dir, size]) => ({ id: idOf(clef, dir, size), clef, dir, size }));

/** The CANONICAL order (progress-code order), separate from the teaching order above. APPEND-ONLY; pinned by tests/canonical-order.test.ts. */
export const CANONICAL_ORDER: readonly string[] = [
  'ss:treble:up2', 'ss:treble:up3', 'ss:treble:up4', 'ss:treble:down2', 'ss:treble:down3', 'ss:treble:down4', 'ss:treble:up5',
  'ss:treble:down5', 'ss:treble:up8', 'ss:treble:down8', 'ss:treble:up6', 'ss:treble:down6', 'ss:treble:up7', 'ss:treble:down7',
  'ss:bass:up2', 'ss:bass:up3', 'ss:bass:up4', 'ss:bass:down2', 'ss:bass:down3', 'ss:bass:down4', 'ss:bass:up5',
  'ss:bass:down5', 'ss:bass:up8', 'ss:bass:down8', 'ss:bass:up6', 'ss:bass:down6', 'ss:bass:up7', 'ss:bass:down7',
];

export const STEP_SKIP = defineItemSet<StepItem, string>({
  id: 'steps',
  groups: { treble: build('treble'), bass: build('bass') },
  order: CANONICAL_ORDER,
  initialUnlock: 5,
  groupOf: (i) => i.clef,
  answerOf: (i) => String(i.size),
});

export const stepSkipEngine = createEngine(STEP_SKIP);
export const STEP_SKIP_MODE: SessionMode<string> = { engine: stepSkipEngine };
export const stepItem = (id: string): StepItem => STEP_SKIP.get(id);

// ───────────────────────── drawing the two notes ─────────────────────────

/**
 * The staff positions a question may use: the five lines, the spaces between them and the space just
 * above and below. No ledger lines, so the question is about distance, not about ledger notes.
 */
export const DRAW_RANGE = { low: -1, high: 9 } as const;

/** Every (first, second) staff position pair an item can draw. */
export function drawPairs(item: StepItem): [number, number][] {
  const span = item.size - 1;
  const out: [number, number][] = [];
  for (let a = DRAW_RANGE.low; a <= DRAW_RANGE.high; a++) {
    const b = item.dir === 'up' ? a + span : a - span;
    if (b >= DRAW_RANGE.low && b <= DRAW_RANGE.high) out.push([a, b]);
  }
  return out;
}

/** Two natural notes for this item, picked at random from the clef's staff. */
export function drawNotes(item: StepItem, rand: () => number = Math.random): [Note, Note] {
  const pairs = drawPairs(item);
  const [a, b] = pairs[Math.floor(rand() * pairs.length)]!;
  return [noteAtPosition(a, item.clef), noteAtPosition(b, item.clef)];
}

/** The interval size between two notes, counting both ends (C up to E is a 3rd). */
export const sizeBetween = (a: Note, b: Note): number => Math.abs(diatonic(b) - diatonic(a)) + 1;

// ───────────────────────── wording ─────────────────────────

const ORDINAL: Record<number, string> = { 2: '2nd', 3: '3rd', 4: '4th', 5: '5th', 6: '6th', 7: '7th', 8: '8th' };
export const ordinal = (size: number): string => ORDINAL[size] ?? `${size}th`;
const article = (size: number) => (size === 8 ? 'an' : 'a');

/** What a kid calls it: a 2nd is a step, a 3rd is a skip, anything bigger is a leap. */
export const moveWord = (size: number): 'step' | 'skip' | 'leap' => (size === 2 ? 'step' : size === 3 ? 'skip' : 'leap');

export function stepLabel(id: string): string {
  const item = stepItem(id);
  return `${article(item.size)} ${ordinal(item.size)} ${item.dir} (${item.clef} clef)`;
}

/** "E to G: E (F) G, a skip, a 3rd." The letters are only shown after the answer. */
export function walkLine(a: Note, b: Note): string {
  const letters = letterWalk(a, b);
  const size = letters.length;
  const inner = letters.map((l, i) => (i === 0 || i === size - 1 ? l : `(${l})`)).join(' ');
  return `${a.letter} to ${b.letter}: ${inner}, a ${moveWord(size)}, ${article(size)} ${ordinal(size)}.`;
}

/** The counting rule that finds the answer on the staff (lines and spaces), by interval size. */
export function stepHint(size: number): string {
  if (size === 2) return 'A 2nd is a step: from a line to the very next space, or from a space to the very next line.';
  if (size === 3) return 'A 3rd is a skip: from a line to the next line, or from a space to the next space.';
  return `Count every line and space, starting on the first note as 1. ${size === 8 ? 'An 8th (an octave) lands on the same letter again.' : `Landing on ${size} makes a leap.`}`;
}
