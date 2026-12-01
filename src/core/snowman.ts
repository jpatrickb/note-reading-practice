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
//
// MAJOR AND MINOR (#46), two lanes appended after the natural ones (append-only, same tag 9):
//   `quality` ("Make D major"): the kid spells the two notes above the given root on the letter pad with
//     the sharp/flat modifiers. Answer key: the two names low to high, exact spelling (#10), e.g. D major
//     -> "F#A", C minor -> "EbG". The same key under another spelling ("GbA") is wrong, with a gentle note.
//   `pair` (#122, appended after the hear items, "Make B-flat major and A minor"): TWO chords per answer, four exact names run
//     together ("DFCE"), all or nothing. One chord is a single coin toss per note for a guesser who knows the sign rules, so the
//     fourteen single chords above are the introduction (their guess limit is documented in tests/snowman-quality.test.ts) and
//     the pairs are the guess-proof part of the ladder: sharp and flat roots, diminished and augmented chords, mixed so no one
//     shortcut solves both chords. They open once ten of the fourteen single chords are silver.
//   `hear` ("Which of these chords are major?"): three chords play, each from a NAMED root (relative pitch,
//     D3: the root is given, never asked); the kid marks each major or minor. Answer key: the pattern,
//     e.g. "MmmM". An item is a PATTERN; the roots are drawn fresh every question, so the answer cannot be
//     memorised from the roots, and a bare two-answer choice is a three-chord pattern (6 patterns, D63).
//   Both lanes open only after the seven natural spelling snowmen are silver (`canUnlock`, `snowGroups`).

import { type StudentState, createEngine } from './engine';
import { defineItemSet } from './itemset';
import { type Clef, LETTERS, type Letter, type Note, midi, noteAtPosition, parseNote, shiftLetter, staffPosition } from './music';
import type { SessionMode } from './session';

export type SnowLane = 'spell' | Clef | 'quality' | 'pair' | 'hear';
/** Triad qualities: major and minor first, then diminished and augmented (#122). */
export type Quality = 'major' | 'minor' | 'dim' | 'aug';
export type RootAcc = '#' | 'b';

export interface SnowItem {
  id: string;
  lane: SnowLane;
  /** The given root's letter. Unused in the hear lane (its roots are drawn per question): 'C' there. */
  root: Letter;
  /** quality lane: the root's sharp or flat (B-flat major), absent for a natural root. */
  acc?: RootAcc;
  /** quality lane: what to spell. */
  quality?: Quality;
  /** pair lane: the chords to spell, in order (two). The root, acc and quality above are those of the first. */
  chords?: readonly QualityKey[];
  /** hear lane: the chord qualities in order, 'M' major / 'm' minor ("MmmM"): also the answer. */
  pattern?: string;
}

/** Teaching order: the major-sounding triads first (C, G, F), then A, D, E, B. First three answers differ. */
export const TEACHING: readonly Letter[] = ['C', 'G', 'F', 'A', 'D', 'E', 'B'];
export const LANES: readonly SnowLane[] = ['spell', 'treble', 'bass', 'quality', 'pair', 'hear'];
/** The lanes of a session's usual choice, and the two that open later (#46). */
export const QUALITY_LANES: readonly SnowLane[] = ['quality', 'pair', 'hear'];

/** One quality item: a root (letter and optional sharp or flat) and a triad quality. */
export interface QualityKey {
  root: Letter;
  acc?: RootAcc;
  quality: Quality;
}
const qk = (name: string, quality: Quality): QualityKey => ({ root: name[0] as Letter, ...(name[1] ? { acc: name[1] as RootAcc } : {}), quality });
export const qualityKeyName = (k: { root: Letter; acc?: RootAcc }): string => k.root + (k.acc ?? '');
export const qualityId = (k: QualityKey): string => `snow:quality:${qualityKeyName(k)}:${k.quality}`;

/** The 14 natural-root major and minor items (#46): their ids and canonical positions never change. */
const NATURAL_QUALITY: readonly QualityKey[] = (['C', 'G', 'D', 'F', 'A', 'E', 'B'] as const).flatMap((root) => (['major', 'minor'] as const).map((quality) => qk(root, quality)));
/**
 * Chord PAIRS (#122), appended after the hear items: the later ladder asks two chords at once. Teaching order: the first five are
 * major and minor with the familiar flat roots (B-flat, E-flat), then harder roots, then diminished and augmented last.
 */
const PAIR_SPECS: readonly (readonly [string, string])[] = [
  ['Bb:major', 'A:minor'],
  ['Eb:major', 'D:minor'],
  ['Bb:minor', 'D:major'],
  ['Eb:minor', 'F:major'],
  ['Eb:major', 'C:minor'],
  ['F#:minor', 'G:major'],
  ['Ab:major', 'E:minor'],
  ['Db:major', 'B:minor'],
  ['C:dim', 'F:major'],
  ['G:aug', 'A:minor'],
  ['D:aug', 'C:minor'],
  ['B:dim', 'E:major'],
];
const parseSpec = (spec: string): QualityKey => qk(spec.split(':')[0]!, spec.split(':')[1] as Quality);
/** The pair items' chords, in teaching order (which is also the canonical order: they are only appended). */
export const PAIRS: readonly (readonly [QualityKey, QualityKey])[] = PAIR_SPECS.map(([a, b]) => [parseSpec(a), parseSpec(b)] as const);
export const pairId = (chords: readonly QualityKey[]): string => `snow:pair:${chords.map((k) => `${qualityKeyName(k)}:${k.quality}`).join('+')}`;
/** The chords of a pair item: A-flat major and E minor. */
export const PAIR_CHORDS = 2;
/** The single chords (of the 14) the kid has silver on before the pairs open: most of the introduction. */
export const PAIR_GATE_SILVER = 10;

/** The quality lane: the fourteen natural-root chords (#46), the introduction. Canonical = teaching order. */
export const QUALITY_CANONICAL: readonly QualityKey[] = NATURAL_QUALITY;
export const QUALITY_TEACHING: readonly QualityKey[] = NATURAL_QUALITY;
/** The root of an item as a name ("Bb"). */
export const rootNameOf = (i: { root: Letter; acc?: RootAcc }): string => qualityKeyName(i);

/**
 * Hear patterns: three chords, major or minor each. All-major and all-minor are never asked (a kid could learn to expect
 * them), so there are six, all open from the start with six different answers. Four chords (all right or nothing) was too
 * demanding: an honest listener at 85% per chord unlocked nothing in 30 sessions.
 */
export const HEAR_LENGTH = 3;
/** Every string a kid can enter on the hear input (8, including the two no item has). */
export const HEAR_ANSWERS: readonly string[] = Array.from({ length: 1 << HEAR_LENGTH }, (_, n) =>
  Array.from({ length: HEAR_LENGTH }, (_, b) => ((n >> (HEAR_LENGTH - 1 - b)) & 1 ? 'M' : 'm')).join(''),
);
export const HEAR_PATTERNS: readonly string[] = ['MMm', 'mMm', 'mmM', 'MmM', 'mMM', 'Mmm'];
/** The roots a hear chord may be built on (all natural: relative pitch is about the interval, never the root). */
export const HEAR_ROOTS: readonly Letter[] = ['C', 'D', 'E', 'F', 'G', 'A'];

/** APPEND-ONLY canonical order (progress codes): the natural lanes, then quality (#46), then hear (#46). */
export const CANONICAL_ORDER: readonly string[] = [
  ...(['spell', 'treble', 'bass'] as const).flatMap((lane) => TEACHING.map((l) => `snow:${lane}:${l}`)),
  ...NATURAL_QUALITY.map(qualityId),
  ...HEAR_PATTERNS.map((p) => `snow:hear:${p}`),
  ...PAIRS.map(pairId),
];

/** The third and fifth above a root: skip a letter twice. */
export function upperLetters(root: Letter): string {
  return shiftLetter(root, 2) + shiftLetter(root, 4);
}
export const triad = (root: Letter): string => root + upperLetters(root);

// ───────────────────────── major and minor ─────────────────────────

const NATURAL_SEMITONES: Record<Letter, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** Semitones above the root of a triad's third and fifth. */
export const TRIAD_SEMITONES: Record<Quality, { third: number; fifth: number }> = {
  major: { third: 4, fifth: 7 },
  minor: { third: 3, fifth: 7 },
  dim: { third: 3, fifth: 6 },
  aug: { third: 4, fifth: 8 },
};
export const QUALITY_WORD_FULL: Record<Quality, string> = { major: 'major', minor: 'minor', dim: 'diminished', aug: 'augmented' };

/** The note `letterSteps` letters above `root` ("Bb", "F#" or a letter), `semitones` above it: the exact spelling ("F#", "Bb", "E"). */
export function spellAbove(root: string, letterSteps: number, semitones: number): string {
  const rootLetter = root[0] as Letter;
  const rootSemis = NATURAL_SEMITONES[rootLetter] + (root[1] === '#' ? 1 : root[1] === 'b' ? -1 : 0);
  const letter = shiftLetter(rootLetter, letterSteps);
  const natural = (((NATURAL_SEMITONES[letter] - rootSemis) % 12) + 12) % 12;
  const acc = semitones - natural;
  if (acc < -1 || acc > 1) throw new Error(`${root} + ${semitones} needs a double accidental`);
  return letter + (acc === 1 ? '#' : acc === -1 ? 'b' : '');
}

/** "B♭ major" for a chord key. */
export const chordWords = (k: QualityKey): string => `${prettyName(qualityKeyName(k))} ${QUALITY_WORD_FULL[k.quality]}`;

/** The two notes above a root ("Bb" or a letter), low to high, exactly spelled: D major -> ['F#', 'A'], C minor -> ['Eb', 'G']. */
export const upperNames = (root: string, quality: Quality): [string, string] => [
  spellAbove(root, 2, TRIAD_SEMITONES[quality].third),
  spellAbove(root, 4, TRIAD_SEMITONES[quality].fifth),
];

/** The quality lane's answer key: the two names run together ("F#A", "EbG"). */
export const qualityAnswer = (root: string, quality: Quality): string => upperNames(root, quality).join('');

/** A pair's answer key: each chord's two names, run together (B-flat major then A minor: "DF" + "CE" = "DFCE"). */
export const pairAnswer = (chords: readonly QualityKey[]): string => chords.map((k) => qualityAnswer(qualityKeyName(k), k.quality)).join('');
/** Split a pair answer into its names (null when it is not exactly 2 x chords names). */
export function splitPairNames(answer: string, chords = PAIR_CHORDS): string[] | null {
  const names = answer.match(/[A-G][#b]?/g);
  return names && names.join('') === answer && names.length === chords * 2 ? names : null;
}

/** Split an answer key back into its two names (null when it is not two names). */
export function splitNames(answer: string): [string, string] | null {
  const m = /^([A-G][#b]?)([A-G][#b]?)$/.exec(answer);
  return m ? [m[1]!, m[2]!] : null;
}

/** A name ("F#", "Bb") shown with real symbols: F♯, B♭. */
export const prettyName = (name: string): string => name.replace('#', '♯').replace(/(?<=[A-G])b/, '♭');

/** One note above a root, in the root's octave or the next (the letter wraps past B). */
const above = (root: string, name: string, octave: number): Note => parseNote(`${name}${octave + (LETTERS.indexOf(name[0] as Letter) < LETTERS.indexOf(root[0] as Letter) ? 1 : 0)}`);

/** The chord as notes, root first: C minor -> C4 E♭4 G4. */
export function chordNotes(root: string, quality: Quality, octave = 4): Note[] {
  return [parseNote(`${root}${octave}`), ...upperNames(root, quality).map((n) => above(root, n, octave))];
}
export const chordMidis = (root: string, quality: Quality, octave = 4): number[] => chordNotes(root, quality, octave).map(midi);

/** What a kid's entered answer ("F#A") sounds like above the root; null if it is not two names. */
export function answerMidis(root: string, answer: string, octave = 4): number[] | null {
  const names = splitNames(answer);
  return names ? [midi(parseNote(`${root}${octave}`)), ...names.map((n) => midi(above(root, n, octave)))] : null;
}

/** Three distinct roots for one hear question (fresh every time, so the roots never give the answer away). */
export function hearRoots(rng: () => number = Math.random): Letter[] {
  const pool = [...HEAR_ROOTS];
  const out: Letter[] = [];
  while (out.length < HEAR_LENGTH) out.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]!);
  return out;
}

/** The chord qualities a hear answer spells ("MmmM" -> major, minor, minor, major). */
export const patternQualities = (pattern: string): Quality[] => [...pattern].map((c) => (c === 'M' ? 'major' : 'minor'));

export const SNOWMAN = defineItemSet<SnowItem, string>({
  id: 'snow',
  groups: {
    ...Object.fromEntries((['spell', 'treble', 'bass'] as const).map((lane) => [lane, TEACHING.map((root) => ({ id: `snow:${lane}:${root}`, lane, root }))])),
    quality: QUALITY_TEACHING.map((q) => ({ id: qualityId(q), lane: 'quality' as const, root: q.root, ...(q.acc ? { acc: q.acc } : {}), quality: q.quality })),
    hear: HEAR_PATTERNS.map((pattern) => ({ id: `snow:hear:${pattern}`, lane: 'hear' as const, root: 'C' as const, pattern })),
    pair: PAIRS.map((chords) => ({ id: pairId(chords), lane: 'pair' as const, root: chords[0].root, ...(chords[0].acc ? { acc: chords[0].acc } : {}), quality: chords[0].quality, chords })),
  },
  order: CANONICAL_ORDER,
  groupOf: (i) => i.lane,
  // Five distinct opening snowmen per lane: an informed guesser is right 1 time in 5 (4 failed the shared informed-guesser bar; see recallFloor in tests/guardrails.test.ts).
  initialUnlock: 5,
  // The hear lane has six items with six different answers: all open at the start.
  laneInitialUnlock: { hear: HEAR_PATTERNS.length },
  answerOf: (i) => (i.pattern ? i.pattern : i.chords ? pairAnswer(i.chords) : i.quality ? qualityAnswer(rootNameOf(i), i.quality) : upperLetters(i.root)),
  canUnlock: (i, state) => (i.lane === 'pair' ? pairsReady(state) : !QUALITY_LANES.includes(i.lane) || spellingSolid(state)),
  // Placement tests the natural lanes only: nobody is placed past major and minor.
  placeable: (i) => !QUALITY_LANES.includes(i.lane),
  pacing: { firstTryRun: 1 },
});

/** The quality lanes open once all seven natural spelling snowmen are silver (the spelling skill they build on). */
export function spellingSolid(state: StudentState): boolean {
  return SNOWMAN.groups.spell!.every((i) => (state.items[i.id]?.best ?? 0) >= 1);
}

/** The pairs open once the natural single chords are well along: ten of the fourteen silver (and the spelling gate). */
export function pairsReady(state: StudentState): boolean {
  return spellingSolid(state) && SNOWMAN.groups.quality!.filter((i) => (state.items[i.id]?.best ?? 0) >= 1).length >= PAIR_GATE_SILVER;
}

export const snowEngine = createEngine(SNOWMAN);
export const SNOWMAN_MODE: SessionMode<string> = { engine: snowEngine };
export const snowItem = (id: string): SnowItem => SNOWMAN.get(id);

/**
 * Lanes a session practices: spelling always, plus the chosen clefs' staves, plus major and minor (spell it, hear it)
 * once the seven natural spelling snowmen are silver. Without the learner's state (a lane list for a map), no extras.
 */
export function snowGroups(clefs: readonly Clef[], state?: StudentState): string[] {
  return ['spell', ...clefs, ...(state && spellingSolid(state) ? ['quality', 'hear'] : []), ...(state && pairsReady(state) ? ['pair'] : [])];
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
  if (item.lane !== 'treble' && item.lane !== 'bass') throw new Error('Only build items are answered on the staff');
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
/** Every answer the quality pad can produce: any two names with a natural, sharp or flat (21 x 21). */
export function qualityAnswerSpace(): string[] {
  const names = LETTERS.flatMap((l) => ['', '#', 'b'].map((a) => l + a));
  return names.flatMap((a) => names.map((b) => a + b));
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
  if (i.pattern) return `Hear it: ${[...i.pattern].map((c) => (c === 'M' ? 'major' : 'minor')).join(', ')}`;
  if (i.chords) return i.chords.map(chordWords).join(' and ');
  if (i.quality) return `${prettyName(rootNameOf(i))} ${QUALITY_WORD_FULL[i.quality]}`;
  return `${i.root} snowman${i.lane === 'spell' ? ' (spelling)' : ` (${i.lane} clef)`}`;
}
