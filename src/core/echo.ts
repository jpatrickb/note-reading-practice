// Echo: relative-pitch ear training on the keyboard (D3, D4). The app plays a REFERENCE note (shown and
// named on the keyboard), then a second note; the kid finds the second note relative to the first.
// Never a note from sound alone: every question starts with its reference.
//
// Items are (rung, reference letter), taught in rounds that mix all eight distances (see RUNGS). A rung is a distance in WHITE KEYS from the reference (a step,
// a skip, a fifth, an octave), up or down. The reference is always in octave 4, so every target stays
// on the shared C2–C6 keyboard. The answer is the target key's note id, the same kind of answer as
// Note Catcher, so there are 29 keys to choose from (and several rungs share none of their answers).
//
// There is no "up or down" rung: with two answers a guess is right half the time, below the 5-answer
// floor (D63). Black keys come later (after #36), as appended rungs.

import { createEngine } from './engine';
import { defineItemSet } from './itemset';
import { type Letter, type Note, diatonic, fromDiatonic, noteId, parseNote } from './music';
import type { SessionMode } from './session';

export type EchoRung = 'stepUp' | 'stepDown' | 'skipUp' | 'skipDown' | 'fifthUp' | 'fifthDown' | 'octaveUp' | 'octaveDown';

export interface EchoItem {
  id: string;
  rung: EchoRung;
  /** The reference note: always natural, always in octave 4. */
  reference: Note;
  /** The note to find. */
  target: Note;
}

/** The shared keyboard (the same one Note Catcher uses): the reference and the target always lie on it. */
export const ECHO_RANGE = { low: 'C2', high: 'C6' } as const;

/** White keys from the reference to the target (+ is higher). */
export const RUNG_STEPS: Record<EchoRung, number> = {
  stepUp: 1,
  stepDown: -1,
  skipUp: 2,
  skipDown: -2,
  fifthUp: 4,
  fifthDown: -4,
  octaveUp: 7,
  octaveDown: -7,
};

/**
 * Teaching order, in ROUNDS: each round asks all 8 offsets (steps, skips, leaps, octaves, up and down),
 * each from a different reference letter, and later rounds rotate the references. The first five open
 * at once (step up, step down, skip up, skip down, fifth up), so the offset alone never gives the
 * answer: with a lit reference a kid still has to hear which of several distances it was. A single open
 * offset would be answerable with no ear at all.
 */
export const RUNGS = Object.keys(RUNG_STEPS) as EchoRung[];
export const REFERENCES = 'CGFDA';

const REFERENCE_OCTAVE = 4;

/** The CANONICAL order (progress-code order). APPEND-ONLY; pinned by tests/canonical-order.test.ts. */
export const CANONICAL_ORDER: readonly string[] = [
  'echo:stepUp:C', 'echo:stepDown:G', 'echo:skipUp:F', 'echo:skipDown:D', 'echo:fifthUp:A', 'echo:fifthDown:C', 'echo:octaveUp:G', 'echo:octaveDown:F',
  'echo:stepUp:G', 'echo:stepDown:F', 'echo:skipUp:D', 'echo:skipDown:A', 'echo:fifthUp:C', 'echo:fifthDown:G', 'echo:octaveUp:F', 'echo:octaveDown:D',
  'echo:stepUp:F', 'echo:stepDown:D', 'echo:skipUp:A', 'echo:skipDown:C', 'echo:fifthUp:G', 'echo:fifthDown:F', 'echo:octaveUp:D', 'echo:octaveDown:A',
  'echo:stepUp:D', 'echo:stepDown:A', 'echo:skipUp:C', 'echo:skipDown:G', 'echo:fifthUp:F', 'echo:fifthDown:D', 'echo:octaveUp:A', 'echo:octaveDown:C',
  'echo:stepUp:A', 'echo:stepDown:C', 'echo:skipUp:G', 'echo:skipDown:F', 'echo:fifthUp:D', 'echo:fifthDown:A', 'echo:octaveUp:C', 'echo:octaveDown:G',
];

function makeItem(rung: EchoRung, letter: string): EchoItem {
  const reference: Note = { letter: letter as Letter, octave: REFERENCE_OCTAVE };
  return { id: `echo:${rung}:${letter}`, rung, reference, target: fromDiatonic(diatonic(reference) + RUNG_STEPS[rung]) };
}

export const ECHO = defineItemSet<EchoItem, string>({
  id: 'echo',
  // One lane, taught in rounds of all eight offsets (see RUNGS).
  groups: { echo: CANONICAL_ORDER.map((id) => makeItem(id.split(':')[1] as EchoRung, id.split(':')[2]!)) },
  initialUnlock: 5,
  order: CANONICAL_ORDER,
  groupOf: () => 'echo',
  // The exact key, octave included: 'D4'.
  answerOf: (i) => noteId(i.target),
  // Items of a rung are one skill across references: hearing "a step up" from C helps from G.
  skillOf: (i) => i.rung,
});

export const echoEngine = createEngine(ECHO);
export const echoItem = (id: string): EchoItem => ECHO.get(id);
export const ECHO_MODE: SessionMode<string> = { engine: echoEngine };

// ───────────────────────── the play plan ─────────────────────────

/** One sounding note of a question. `role` says what it is, so a test (or the UI) can check the order. */
export interface PlanNote {
  role: 'reference' | 'target';
  note: Note;
  /** Start and length, in beats. */
  beat: number;
  beats: number;
}

/** The pause between the two notes, in beats (the reference rings, then a short silence). */
export const PAIR_GAP_BEATS = 0.5;
const REF_BEATS = 1.2;
const TARGET_BEATS = 1.6;
export const ECHO_BPM = 80;

/**
 * What a question plays: always the reference first, then the second note. Every sound of a question
 * (the ask, "hear it again", the replay after an answer) is this plan, so no second note ever sounds
 * without its reference (D3). `lead` delays the pair, e.g. to let a tapped key ring first.
 */
export function playPlan(item: EchoItem, lead = 0): PlanNote[] {
  return [
    { role: 'reference', note: item.reference, beat: lead, beats: REF_BEATS },
    { role: 'target', note: item.target, beat: lead + REF_BEATS + PAIR_GAP_BEATS, beats: TARGET_BEATS },
  ];
}

// ───────────────────────── wrong answers ─────────────────────────

/** White keys from the reference to a note (+ is higher). */
export const keysFrom = (reference: Note, note: Note): number => diatonic(note) - diatonic(reference);

const COUNT = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven'];
const keys = (n: number) => `${COUNT[n] ?? n} key${n === 1 ? '' : 's'}`;

/** How a distance reads to a kid: "a step", "a skip", "a leap of five keys", "an octave". */
export function distanceWords(steps: number): string {
  const n = Math.abs(steps);
  if (n === 1) return 'a step';
  if (n === 2) return 'a skip';
  if (n === 7) return 'an octave';
  return `a leap of ${keys(n)}`;
}

/** "a step up from C": where the second note was. */
export function foundWords(item: EchoItem): string {
  const s = RUNG_STEPS[item.rung];
  return `${distanceWords(s)} ${s > 0 ? 'up' : 'down'} from ${item.reference.letter}`;
}

/** "2 keys too high", "1 key too low" for a tapped key, counted in white keys from the right one. */
export function offByWords(item: EchoItem, answer: string): string {
  const d = diatonic(parseNote(answer)) - diatonic(item.target);
  const n = Math.abs(d);
  return `${n} white key${n === 1 ? '' : 's'} too ${d > 0 ? 'high' : 'low'}`;
}

/** Shown (not scored) when a black key is tapped: Echo's keys are the white ones for now. */
export const BLACK_KEY_TIP = 'The second note is a white key. Try a white one!';

/** The kind explanation of a wrong answer. */
export function missText(item: EchoItem, answer: string): string {
  const target = noteId(item.target);
  const given = parseNote(answer);
  const ref = item.reference;
  const goes = RUNG_STEPS[item.rung] > 0 ? 'higher' : 'lower';
  const wrongWay = Math.sign(keysFrom(ref, given)) !== Math.sign(RUNG_STEPS[item.rung]);
  const where = wrongWay
    ? `The second note was ${goes} than the ${ref.letter}: ${goes === 'higher' ? 'higher sounds are to the right' : 'lower sounds are to the left'} on the piano.`
    : '';
  return `That key was ${offByWords(item, answer)}. The second note was ${foundWords(item)}: the ${target.replace(/\d/, '')} key. ${where}`.trim();
}

export const echoLabel = (id: string): string => {
  const item = echoItem(id);
  return `${foundWords(item)} (${noteId(item.target)})`;
};
