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
// floor (D63).
//
// LATER RUNGS (#163), appended and held back until everything before them is silver (so the original rungs'
// pace is untouched and nothing new dilutes them):
//   stage 1: leaps of three keys (a 4th) and five keys (a 6th), up and down;
//   stage 2: black-key targets, a half step up or down from a white reference (C♯ from C, C♯ from D): from then on a
//            tap on a black key is a real answer on EVERY question (never a "that's a white key" tip, which would
//            now tell which questions have a black answer);
//   stage 3: wider references: the first eight rungs again from E, B (octave 4), G3, D3 and C5.
// The reference still always sounds first and is named and lit (D3).

import { type StudentState, createEngine, level } from './engine';
import { defineItemSet } from './itemset';
import { type Letter, type Note, diatonic, displayName, fromDiatonic, midi, noteId, parseNote } from './music';
import type { SessionMode } from './session';

export type EchoRung =
  | 'stepUp' | 'stepDown' | 'skipUp' | 'skipDown' | 'fifthUp' | 'fifthDown' | 'octaveUp' | 'octaveDown'
  | 'fourthUp' | 'fourthDown' | 'sixthUp' | 'sixthDown'
  | 'halfUp' | 'halfDown';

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
  fourthUp: 3,
  fourthDown: -3,
  sixthUp: 5,
  sixthDown: -5,
  // Black-key rungs are half steps, not white-key counts (see RUNG_SEMITONES); here only so every rung has a direction.
  halfUp: 1,
  halfDown: -1,
};

/** Half steps from the reference, for the black-key rungs (the target is the black key next to the white reference). */
export const RUNG_SEMITONES: Partial<Record<EchoRung, number>> = { halfUp: 1, halfDown: -1 };
export const isBlackRung = (rung: EchoRung): boolean => rung in RUNG_SEMITONES;

/**
 * Teaching order, in ROUNDS: each round asks all 8 offsets (steps, skips, leaps, octaves, up and down),
 * each from a different reference letter, and later rounds rotate the references. The first five open
 * at once (step up, step down, skip up, skip down, fifth up), so the offset alone never gives the
 * answer: with a lit reference a kid still has to hear which of several distances it was. A single open
 * offset would be answerable with no ear at all.
 */
export const RUNGS = ['stepUp', 'stepDown', 'skipUp', 'skipDown', 'fifthUp', 'fifthDown', 'octaveUp', 'octaveDown'] as const satisfies readonly EchoRung[];
export const LATER_RUNGS = ['fourthUp', 'fourthDown', 'sixthUp', 'sixthDown', 'halfUp', 'halfDown'] as const satisfies readonly EchoRung[];
export const REFERENCES = 'CGFDA';

const REFERENCE_OCTAVE = 4;

/** Stage 3 references: E and B in octave 4, then G3 and D3 (low) and C5 (high); the token is the letter, plus the octave unless it is 4. */
export const WIDE_REFERENCES = ['E', 'B', 'G3', 'D3', 'C5'] as const;

/** The CANONICAL order (progress-code order). APPEND-ONLY; pinned by tests/canonical-order.test.ts. */
const ORIGINAL_ORDER: readonly string[] = [
  'echo:stepUp:C', 'echo:stepDown:G', 'echo:skipUp:F', 'echo:skipDown:D', 'echo:fifthUp:A', 'echo:fifthDown:C', 'echo:octaveUp:G', 'echo:octaveDown:F',
  'echo:stepUp:G', 'echo:stepDown:F', 'echo:skipUp:D', 'echo:skipDown:A', 'echo:fifthUp:C', 'echo:fifthDown:G', 'echo:octaveUp:F', 'echo:octaveDown:D',
  'echo:stepUp:F', 'echo:stepDown:D', 'echo:skipUp:A', 'echo:skipDown:C', 'echo:fifthUp:G', 'echo:fifthDown:F', 'echo:octaveUp:D', 'echo:octaveDown:A',
  'echo:stepUp:D', 'echo:stepDown:A', 'echo:skipUp:C', 'echo:skipDown:G', 'echo:fifthUp:F', 'echo:fifthDown:D', 'echo:octaveUp:A', 'echo:octaveDown:C',
  'echo:stepUp:A', 'echo:stepDown:C', 'echo:skipUp:G', 'echo:skipDown:F', 'echo:fifthUp:D', 'echo:fifthDown:A', 'echo:octaveUp:C', 'echo:octaveDown:G',
];

/** The rungs of stage 1, in rounds: each round asks all four, from rotating references. */
const STAGE1 = ['fourthUp', 'fourthDown', 'sixthUp', 'sixthDown'] as const;
/** Stage 2: half steps from a white key that has a black key there (up: C D F G A; down: D G A). */
const STAGE2: readonly string[] = [
  'echo:halfUp:C', 'echo:halfDown:D', 'echo:halfUp:D', 'echo:halfDown:G', 'echo:halfUp:F', 'echo:halfDown:A', 'echo:halfUp:G', 'echo:halfUp:A',
];
const stage1 = (): string[] => Array.from({ length: 5 }, (_, r) => STAGE1.map((rung, k) => `echo:${rung}:${REFERENCES[(k + r) % 5]}`)).flat();
const stage3 = (): string[] => WIDE_REFERENCES.flatMap((_, r) => RUNGS.map((rung, k) => `echo:${rung}:${WIDE_REFERENCES[(k + r) % WIDE_REFERENCES.length]}`));
/** Items 0..39 are the original ones; then stage 1 (20), stage 2 (8) and stage 3 (40), appended in that order (#163). */
export const ORIGINAL_COUNT = ORIGINAL_ORDER.length;
export const CANONICAL_ORDER: readonly string[] = [...ORIGINAL_ORDER, ...stage1(), ...STAGE2, ...stage3()];

function makeItem(rung: EchoRung, token: string): EchoItem {
  const reference: Note = { letter: token[0] as Letter, octave: token.length > 1 ? Number(token.slice(1)) : REFERENCE_OCTAVE };
  const semitones = RUNG_SEMITONES[rung];
  const target: Note =
    semitones === undefined ? fromDiatonic(diatonic(reference) + RUNG_STEPS[rung]) : semitones > 0 ? { ...reference, acc: 1 } : { ...fromDiatonic(diatonic(reference) - 1), acc: 1 };
  return { id: `echo:${rung}:${token}`, rung, reference, target };
}

/** The stage an item belongs to (0 = the original forty). */
const STAGE_OF = new Map<string, number>(CANONICAL_ORDER.map((id, i) => [id, i < ORIGINAL_COUNT ? 0 : i < ORIGINAL_COUNT + 20 ? 1 : i < ORIGINAL_COUNT + 28 ? 2 : 3]));
export const stageOf = (i: EchoItem): number => STAGE_OF.get(i.id)!;
export const isBlackItem = (i: EchoItem): boolean => !!i.target.acc;

/** Every item of an earlier stage is silver or gold: a later stage opens only then. */
function earlierSolid(state: StudentState, stage: number): boolean {
  return ECHO.items.every((i) => stageOf(i) >= stage || ['silver', 'gold'].includes(level(state.items[i.id]!)));
}

/** Can a black key be an answer right now? Once any black-key target is open, a tap on a black key is a real answer on every question. */
export const blackKeysOpen = (state: StudentState): boolean => ECHO.items.some((i) => isBlackItem(i) && !!state.items[i.id]?.unlocked);

export const ECHO = defineItemSet<EchoItem, string>({
  id: 'echo',
  // One lane, taught in rounds of all eight offsets (see RUNGS).
  groups: { echo: CANONICAL_ORDER.map((id) => makeItem(id.split(':')[1] as EchoRung, id.split(':')[2]!)) },
  initialUnlock: 5,
  order: CANONICAL_ORDER,
  groupOf: () => 'echo',
  // The exact key, octave included: 'D4'.
  answerOf: (i) => noteId(i.target),
  canUnlock: (i, state) => earlierSolid(state, stageOf(i)),
  // Items of a rung are one skill across references: hearing "a step up" from C helps from G.
  skillOf: (i) => i.rung,
});

export const echoEngine = createEngine(ECHO);
export const echoItem = (id: string): EchoItem => ECHO.get(id);
export const ECHO_MODE: SessionMode<string> = { engine: echoEngine };

// ───────────────────────── the play plan ─────────────────────────

/** One sounding note of a question. `role` says what it is, so a test (or the UI) can check the order. */
export interface PlanNote {
  role: 'reference' | 'target' | 'yours';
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

// ───────────────────────── the replay after a miss (#171, shortened after owner feedback) ─────────────────────────

/** Replay notes ring a little shorter than the question's (the question's 1.6-beat tail made the replay feel slow on the iPad). */
export const REPLAY_TARGET_BEATS = 1.2;
/** Silence between the two pairs of the comparison (beats, at the question's tempo ECHO_BPM). */
export const COMPARE_PAUSE_BEATS = 0.8;
/** Beats the tapped key rings alone before the automatic replay starts (the UI's lead). */
export const TAPPED_KEY_LEAD_BEATS = 1;

/**
 * Automatically after a WRONG answer: just the reference and the right note, at the question's own tempo (ECHO_BPM)
 * and gap. `lead` (beats) lets the tapped key ring first. Never changes scoring.
 */
export function missPlan(item: EchoItem, lead = 0): PlanNote[] {
  return [
    { role: 'reference', note: item.reference, beat: lead, beats: REF_BEATS },
    { role: 'target', note: item.target, beat: lead + REF_BEATS + PAIR_GAP_BEATS, beats: REPLAY_TARGET_BEATS },
  ];
}

/**
 * "Hear it again" after a wrong answer: the reference and the right note, a short pause, then the reference and the
 * child's own note, so both intervals are heard side by side. At ECHO_BPM, the question's tempo.
 */
export function comparePlan(item: EchoItem, answer: Note, lead = 0): PlanNote[] {
  const second = lead + REF_BEATS + PAIR_GAP_BEATS + REPLAY_TARGET_BEATS + COMPARE_PAUSE_BEATS;
  return [
    ...missPlan(item, lead),
    { role: 'reference', note: item.reference, beat: second, beats: REF_BEATS },
    { role: 'yours', note: answer, beat: second + REF_BEATS + PAIR_GAP_BEATS, beats: REPLAY_TARGET_BEATS },
  ];
}

/** Seconds from the start of a plan's timeline (the tap, when it has a lead) to the end of its last note. */
export const planSeconds = (plan: PlanNote[]): number => {
  const last = plan[plan.length - 1]!;
  return ((last.beat + last.beats) * 60) / ECHO_BPM;
};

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
  return `${isBlackRung(item.rung) ? 'a half step' : distanceWords(s)} ${s > 0 ? 'up' : 'down'} from ${item.reference.letter}`;
}

/** The target's name as a kid reads it: "D", or "C♯" for a black key (no octave). */
export const targetName = (item: EchoItem): string => displayName(item.target);

/** "2 keys too high", "1 key too low" for a tapped key, counted in white keys from the right one. */
export function offByWords(item: EchoItem, answer: string): string {
  const given = parseNote(answer);
  // With a black key on either side, white keys are the wrong unit: count half steps.
  if (given.acc || item.target.acc) {
    const h = midiOf(given) - midiOf(item.target);
    const m = Math.abs(h);
    return `${m} half step${m === 1 ? '' : 's'} too ${h > 0 ? 'high' : 'low'}`;
  }
  const d = diatonic(given) - diatonic(item.target);
  const n = Math.abs(d);
  return `${n} white key${n === 1 ? '' : 's'} too ${d > 0 ? 'high' : 'low'}`;
}
const midiOf = (n: Note): number => midi(n);

/** Shown (not scored) when a black key is tapped before any black-key target is open (then every black key is a real answer, see blackKeysOpen). */
/** Shown on the first tap of a black key once black keys are answers: a black key answers on its second tap, so a tap meant for the white key beside it costs nothing. */
export const BLACK_KEY_CONFIRM = 'Tap the black key again to answer.';
export const BLACK_KEY_TIP = 'The second note is a white key. Try a white one!';

/** The kind explanation of a wrong answer. */
export function missText(item: EchoItem, answer: string): string {
  const given = parseNote(answer);
  const ref = item.reference;
  const goes = RUNG_STEPS[item.rung] > 0 ? 'higher' : 'lower';
  const wrongWay = Math.sign(midi(given) - midi(ref)) !== Math.sign(RUNG_STEPS[item.rung]);
  const where = wrongWay
    ? `The second note was ${goes} than the ${ref.letter}: ${goes === 'higher' ? 'higher sounds are to the right' : 'lower sounds are to the left'} on the piano.`
    : '';
  return `That key was ${offByWords(item, answer)}. The second note was ${foundWords(item)}: the ${targetName(item)} key. ${where}`.trim();
}

export const echoLabel = (id: string): string => {
  const item = echoItem(id);
  return `${foundWords(item)} (${noteId(item.target)})`;
};
