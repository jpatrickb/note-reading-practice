// Snowman Chords: stack three notes (all on lines or all on spaces) and spell a triad's letters.
// "Skip a letter, skip a letter": C, E, G. Natural roots only; major and minor are a later mode.
//
// Items: the 7 root-position triads in three lanes. `spell` (no staff: the root is given, the kid
// enters the two letters above it), and `treble` / `bass` (build: the root ball is drawn, the kid
// places the two balls above it with the staff input).
//
// ANSWER KEY (same in every lane): the two letters ABOVE the root, low to high, e.g. G -> "BD".
// The root is given in every question, so the kid's real answer is those two letters. Build answers
// are derived from the positions the kid placed; the right letters in the wrong octave (not stacked
// on the next lines or spaces) grade wrong through a trailing "~".

import { createEngine } from './engine';
import { defineItemSet } from './itemset';
import { type Clef, LETTERS, type Letter, type Note, noteAtPosition, shiftLetter, staffPosition } from './music';
import type { SessionMode } from './session';

export type SnowLane = 'spell' | Clef;

export interface SnowItem {
  id: string;
  lane: SnowLane;
  root: Letter;
}

/** Teaching order: the major-sounding triads first (C, G, F), then A, D, E, B. First three answers differ. */
export const TEACHING: readonly Letter[] = ['C', 'G', 'F', 'A', 'D', 'E', 'B'];
export const LANES: readonly SnowLane[] = ['spell', 'treble', 'bass'];

/** APPEND-ONLY canonical order (progress codes). */
export const CANONICAL_ORDER: readonly string[] = LANES.flatMap((lane) => TEACHING.map((l) => `snow:${lane}:${l}`));

/** The third and fifth above a root: skip a letter twice. */
export function upperLetters(root: Letter): string {
  return shiftLetter(root, 2) + shiftLetter(root, 4);
}
export const triad = (root: Letter): string => root + upperLetters(root);

export const SNOWMAN = defineItemSet<SnowItem, string>({
  id: 'snow',
  groups: Object.fromEntries(LANES.map((lane) => [lane, TEACHING.map((root) => ({ id: `snow:${lane}:${root}`, lane, root }))])),
  order: CANONICAL_ORDER,
  groupOf: (i) => i.lane,
  // Five distinct opening snowmen per lane: an informed guesser is right 1 time in 5 (4 failed the shared informed-guesser bar; see recallFloor in tests/guardrails.test.ts).
  initialUnlock: 5,
  answerOf: (i) => upperLetters(i.root),
  pacing: { firstTryRun: 1 },
});

export const snowEngine = createEngine(SNOWMAN);
export const SNOWMAN_MODE: SessionMode<string> = { engine: snowEngine };
export const snowItem = (id: string): SnowItem => SNOWMAN.get(id);

/** Lanes a session practices: spelling always, plus the chosen clefs' staves. */
export function snowGroups(clefs: readonly Clef[]): string[] {
  return ['spell', ...clefs];
}

// ───────────────────────── the staff ─────────────────────────

/** Bass roots: G, A, B in octave 2, the rest in octave 3 (positions 0..6). Treble: all octave 4 (-2..4). */
export function rootNote(clef: Clef, root: Letter): Note {
  if (clef === 'treble') return { letter: root, octave: 4 };
  return { letter: root, octave: 'GAB'.includes(root) ? 2 : 3 };
}
export const rootPos = (clef: Clef, root: Letter): number => staffPosition(rootNote(clef, root), clef);

/** The staff range offered (the same for every question of a clef, so it leaks nothing). */
export const STAFF_RANGE: Record<Clef, { low: number; high: number }> = {
  treble: { low: -2, high: 8 },
  bass: { low: 0, high: 10 },
};

/** The two positions the kid should place: the next two lines (or spaces) up. */
export const targetPositions = (clef: Clef, root: Letter): [number, number] => [rootPos(clef, root) + 2, rootPos(clef, root) + 4];

/** The three notes of the snowman as drawn (root, third, fifth). */
export const snowmanNotes = (clef: Clef, root: Letter): Note[] => [0, 2, 4].map((o) => noteAtPosition(rootPos(clef, root) + o, clef));

/** The answer string for what a kid placed (positions, any order). */
export function buildAnswer(item: SnowItem, positions: readonly number[]): string {
  if (item.lane === 'spell') throw new Error('Spell items are answered with letters');
  const clef = item.lane;
  const sorted = [...positions].sort((a, b) => a - b);
  const letters = sorted.map((p) => noteAtPosition(p, clef).letter).join('');
  const want = targetPositions(clef, item.root);
  const stacked = sorted.length === 2 && sorted.every((p, i) => p === want[i]);
  return letters === upperLetters(item.root) && !stacked ? `${letters}~` : letters;
}

/** Every answer a kid can produce, for the guardrail simulations. */
export function spellAnswerSpace(): string[] {
  return LETTERS.flatMap((a) => LETTERS.map((b) => a + b));
}
export function buildAnswerSpace(clef: Clef): string[] {
  const { low, high } = STAFF_RANGE[clef];
  const out = new Set<string>();
  for (let a = low; a <= high; a++) {
    for (let b = a + 1; b <= high; b++) {
      const s = noteAtPosition(a, clef).letter + noteAtPosition(b, clef).letter;
      out.add(s);
      if (LETTERS.some((r) => upperLetters(r) === s)) out.add(`${s}~`);
    }
  }
  return [...out];
}

// ───────────────────────── wording ─────────────────────────

/** "G (A) B (C) D": the letter walk, skipped letters in brackets. */
export function letterWalk(root: Letter): string {
  const l = (n: number) => shiftLetter(root, n);
  return `${l(0)} (${l(1)}) ${l(2)} (${l(3)}) ${l(4)}`;
}

export const skipHint = (root: Letter): string => `Skip a letter, skip a letter: ${root} → ${shiftLetter(root, 2)} → ${shiftLetter(root, 4)}.`;

/** What the kid's attempt was, in words. */
export function attemptWords(item: SnowItem, answer: string | null): string {
  if (answer === null) return '';
  if (answer.endsWith('~')) return 'Those are the right letters, but a snowman stacks on the very next lines (or spaces) up.';
  const said = [item.root, ...answer].join('-');
  return item.lane === 'spell' ? `You spelled ${said}.` : `That makes ${said}.`;
}

export function snowLabel(id: string): string {
  const i = snowItem(id);
  return `${i.root} snowman${i.lane === 'spell' ? ' (spelling)' : ` (${i.lane} clef)`}`;
}
