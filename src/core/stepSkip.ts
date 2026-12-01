// Step or Skip: two notes on the staff; name the interval between them (2nd to 8th). See it, then
// hear it: the two notes sound AFTER the answer (relative pitch, D3/D4), never as a clue before it.
//
// ANSWER SPACE (D63): the answer is the interval NUMBER, "2" to "8": seven answers, and all seven buttons
// are on screen from the first question (only the items open up, never the buttons), so a guesser is right
// 1 time in 7, and 1 in 5 for a kid who works out which answers the first open items can have. A 3-answer pad was easy to game (#18); step / skip / leap are the words the feedback teaches
// for a 2nd / a 3rd / anything bigger, not the answer.
//
// BY EAR (#109): a second lane, `hear`. A NAMED, SHOWN first note (always a natural in octave 4: the staff and the
// name give the starting point, relative pitch only, D3/D4), then two notes play, and the kid names the interval
// AND the direction: "an up 5th". Fourteen answers (up or down 2nd to 8th) are always on screen; the second note
// is never shown before the answer, so reading cannot do it, and where the first note sits says nothing (octave 4
// leaves room for every interval both ways). Items open as 2nd, 3rd, 5th, 8th, up and down (well separated); the
// close ones (4th, 6th, 7th) come later. The lane opens once the reading lane has silver on each of those sizes.
//
// Items are interval CONCEPTS (clef, direction, size). Every question draws two fresh natural notes
// from the clef's staff, so the same item looks different each time and cannot be memorised.

import { type StudentState, createEngine } from './engine';
import { defineItemSet } from './itemset';
import { type Clef, LETTERS, type Note, diatonic, fromDiatonic, letterWalk, noteAtPosition } from './music';
import type { SessionMode } from './session';

export type Direction = 'up' | 'down';
export type IntervalSize = 2 | 3 | 4 | 5 | 6 | 7 | 8;
export const SIZES: readonly IntervalSize[] = [2, 3, 4, 5, 6, 7, 8];
/** Every answer the pad offers: always all seven. */
export const STEP_ANSWERS: readonly string[] = SIZES.map(String);

export interface StepItem {
  id: string;
  /** The staff the notes are drawn on ('treble' for the by-ear lane, which draws only the first note). */
  clef: Clef;
  dir: Direction;
  size: IntervalSize;
  /** By-ear lane (#109): name the interval and its direction from sound. */
  ear?: true;
}

/** The by-ear lane's teaching order: well-separated first (2nd, 3rd, 5th, 8th, up and down), then the close ones. */
const EAR_TEACHING: readonly (readonly [Direction, IntervalSize])[] = [
  ['up', 2], ['up', 3], ['up', 5], ['up', 8], ['down', 2], ['down', 3], ['down', 5], ['down', 8],
  ['up', 4], ['down', 4], ['up', 6], ['down', 6], ['up', 7], ['down', 7],
];
/** The by-ear lane opens with these ten (all five sizes both ways: a guesser who hears the way still has five sizes to choose among); the last four come as the engine unlocks them. */
export const EAR_OPEN = 10;
export const earAnswer = (dir: Direction, size: number): string => `${dir}${size}`;
/** Every answer the by-ear pad offers: up and down, 2nd to 8th. */
export const EAR_ANSWERS: readonly string[] = (['up', 'down'] as const).flatMap((d) => SIZES.map((n) => earAnswer(d, n)));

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
const buildEar = (): StepItem[] => EAR_TEACHING.map(([dir, size]) => ({ id: `ss:hear:${dir}${size}`, clef: 'treble' as const, dir, size, ear: true as const }));
const build = (clef: Clef): StepItem[] => TEACHING.map(([dir, size]) => ({ id: idOf(clef, dir, size), clef, dir, size }));

/** The CANONICAL order (progress-code order), separate from the teaching order above. APPEND-ONLY; pinned by tests/canonical-order.test.ts. */
export const CANONICAL_ORDER: readonly string[] = [
  'ss:treble:up2', 'ss:treble:up3', 'ss:treble:up4', 'ss:treble:down2', 'ss:treble:down3', 'ss:treble:down4', 'ss:treble:up5',
  'ss:treble:down5', 'ss:treble:up8', 'ss:treble:down8', 'ss:treble:up6', 'ss:treble:down6', 'ss:treble:up7', 'ss:treble:down7',
  'ss:bass:up2', 'ss:bass:up3', 'ss:bass:up4', 'ss:bass:down2', 'ss:bass:down3', 'ss:bass:down4', 'ss:bass:up5',
  'ss:bass:down5', 'ss:bass:up8', 'ss:bass:down8', 'ss:bass:up6', 'ss:bass:down6', 'ss:bass:up7', 'ss:bass:down7',
  // #109: the by-ear lane, appended
  ...EAR_TEACHING.map(([dir, size]) => `ss:hear:${dir}${size}`),
];

export const STEP_SKIP = defineItemSet<StepItem, string>({
  id: 'steps',
  groups: { treble: build('treble'), bass: build('bass'), hear: buildEar() },
  order: CANONICAL_ORDER,
  initialUnlock: 5,
  laneInitialUnlock: { hear: EAR_OPEN },
  groupOf: (i) => (i.ear ? 'hear' : i.clef),
  answerOf: (i) => (i.ear ? earAnswer(i.dir, i.size) : String(i.size)),
  // The by-ear lane (the six later items too) needs the reading lane's silver on 2nd, 3rd, 5th and 8th; nobody is placed into it.
  canUnlock: (i, state) => !i.ear || earReady(state),
  placeable: (i) => !i.ear,
});

/** The sizes the by-ear lane needs named well in reading first. */
export const EAR_GATE_SIZES: readonly IntervalSize[] = [2, 3, 5, 8];
/** ... and at least this many reading items silver in all (about a clef's worth: the ear joins once reading is well along, so it never slows it). */
export const EAR_GATE_SILVER = 12;
/** True once the reading lane (either clef, either direction) has a silver item for each of the gate sizes and 12 silver items in all. */
export function earReady(state: StudentState): boolean {
  const reading = STEP_SKIP.items.filter((i) => !i.ear);
  const silver = (i: { id: string }) => (state.items[i.id]?.best ?? 0) >= 1;
  return EAR_GATE_SIZES.every((size) => reading.some((i) => i.size === size && silver(i))) && reading.filter(silver).length >= EAR_GATE_SILVER;
}

/** The lanes a session practices: the chosen clefs, plus the by-ear lane once the reading lane is solid. */
export const stepGroups = (clefs: readonly Clef[], state?: StudentState): string[] => [...clefs, ...(state && earReady(state) ? ['hear'] : [])];

const baseEngine = createEngine(STEP_SKIP);

/** At most about a third of a session's questions come from the by-ear lane when reading lanes are practiced too. */
export const EAR_SHARE = 1 / 3;
const isEarId = (id: string): boolean => id.startsWith('ss:hear:');
/**
 * The engine with the by-ear share capped: ear work is a treat among the reading practice, not the whole session (a kid who
 * listens well should still be reading well). Everything else is the base engine.
 */
export const stepSkipEngine: typeof baseEngine = {
  ...baseEngine,
  selectItem(state, groups, now, rng, recent = [], mode) {
    const ear = recent.filter((r) => isEarId(r.itemId)).length;
    const mixed = groups.includes('hear') && groups.some((g) => g !== 'hear');
    const capped = mixed && ear + 1 > Math.ceil((recent.length + 1) * EAR_SHARE);
    return baseEngine.selectItem(state, capped ? groups.filter((g) => g !== 'hear') : groups, now, rng, recent, mode);
  },
};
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

/** The first note of a by-ear question: a natural in octave 4, any letter (so its place never hints at direction or size). */
export function drawEarFirst(rand: () => number = Math.random): Note {
  return { letter: LETTERS[Math.floor(rand() * LETTERS.length)]!, octave: 4 };
}
/** The second note of a by-ear question: the item's interval above or below the first. */
export function earSecond(item: StepItem, first: Note): Note {
  return fromDiatonic(diatonic(first) + (item.dir === 'up' ? item.size - 1 : 1 - item.size));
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
  if (item.ear) return `${article(item.size)} ${ordinal(item.size)} ${item.dir} by ear`;
  return `${article(item.size)} ${ordinal(item.size)} ${item.dir} (${item.clef} clef)`;
}

/** What each by-ear answer sounds like, in plain words (shown after the answer, never before). */
export function earHint(size: number): string {
  if (size === 2) return 'A 2nd is a tiny step: the second note is right next door.';
  if (size === 3) return 'A 3rd is a small skip: more than a step, still close.';
  if (size === 4) return 'A 4th is a medium leap: bigger than a skip, smaller than a 5th.';
  if (size === 5) return 'A 5th is a big, open leap.';
  if (size === 6) return 'A 6th is a wide leap, a little smaller than an 8th.';
  if (size === 7) return 'A 7th is a huge leap, one step short of an 8th.';
  return 'An 8th lands on the same note name again, higher or lower: it sounds like the same note.';
}

/** "an up 5th" for a by-ear answer ("up5"); null when it is not one. */
export function earPhrase(answer: string): string | null {
  const m = /^(up|down)([2-8])$/.exec(answer);
  return m ? `${article(Number(m[2]))} ${m[1]} ${ordinal(Number(m[2]))}`.replace(/^(an?) (up|down) (\S+)$/, (_s, art, d, o) => `${art} ${o} ${d}`) : null;
}

/** After the answer: "C up to G: C (D) (E) (F) G, a 5th up." */
export function earWalk(item: StepItem, a: Note, b: Note): string {
  const letters = letterWalk(a, b);
  const inner = letters.map((l, i) => (i === 0 || i === letters.length - 1 ? l : `(${l})`)).join(' ');
  return `${a.letter} ${item.dir} to ${b.letter}: ${inner}, ${article(item.size)} ${ordinal(item.size)} ${item.dir}.`;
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
