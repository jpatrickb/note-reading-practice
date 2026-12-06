// Melody Boss core: the item set and rules for "read a phrase, play it on the keyboard" (the playable mode
// is issue #49; this file is data and rules only).
//
// WHAT AN ENGINE ITEM IS: one phrase (clef + notes). The kid's ANSWER is the whole phrase: the keys they
// played, in order, as note ids joined by spaces ('E4 F4 G4'). The shared engine grades the whole answer, so:
//  - there is NO partial credit beyond one slip: a phrase is `correct` only if no "?" was used and at most
//    `allowedMisses(n)` (0 for 3-4 notes, 1 for 5-8) notes were wrong on the first try (see
//    `submission`); more wrong keys make the whole phrase wrong; a "?" (and no excess miss) makes it "idk".
//    The per-note record (`misses`) also feeds hints (a missed note shows the right one).
//  - a guess is hopeless: a masher, or a guesser who knows which phrases are open, gets the one right answer
//    string out of the open phrases at best (`informedSpace`); a guesser tapping keys needs every note
//    (bar one slip) right, about 1 in 15 per note. Guardrail tests pin both.
//  - rewards come only from the shared engine (silver, gold, unlocks); replaying a mastered phrase earns nothing (D12).
//
// AVAILABILITY (the gating hook): a phrase opens only when every pitch in it is a SILVER Name It note in its
// clef (`phraseReadable`), and the mode is offered for a clef once >= SILVER_NEEDED notes are silver there and
// the phrases open from the start are readable (`clefReady`). `canUnlockPhrase(item, nameIt)` is pure: Name It's
// learner model is passed in. The ItemSet's own `canUnlock(item, melodyState)` cannot see Name It, so it reads
// a module-level source, set by the play screen and FAILING CLOSED (no source: nothing opens), exactly like
// Word Decoder. Name It's model is only READ.
//
// REGISTRY: this PR adds no CORE_MODES tag; #49 adds the mode and takes the next unused tag (8 at the time of
// writing; issue text says 11, check the registry then). The CANONICAL_ORDER below is what its section will index by.

import { type StudentState, createEngine, level } from './engine';
import { type ItemSet, defineItemSet } from './itemset';
import { ITEMS } from './items';
import { type Clef, type Note, noteId } from './music';
import { PHRASES, type Phrase, RETIRED_PHRASES } from './phrases';
import type { SessionMode } from './session';
import { pitchesOf } from './tune';

export interface MelodyItem {
  id: string;
  clef: Clef;
  phrase: Phrase;
  /** The notes to play, in order (rests never appear in phrases). */
  pitches: readonly string[];
}

/** Notes (not letters) a clef needs at silver in Name It before Melody Boss is offered for it. */
export const SILVER_NEEDED = 5;
/** Phrases open from the start in each lane: 5 distinct answers (D63). */
export const INITIAL_OPEN = 5;

/**
 * The CANONICAL order of Melody Boss items: progress codes will index by it (once #49 registers the mode).
 * APPEND-ONLY: never reorder or remove (tests/melody-boss.test.ts pins every index). The library order in
 * phrases.ts is the TEACHING order and may change freely; new phrases get appended here.
 */
export const CANONICAL_ORDER: readonly string[] = [
  // treble
  'melody:treble:E4-F4-G4-A4', 'melody:treble:E4-G4-E4-C4', 'melody:treble:E4-F4-E4-C4',
  'melody:treble:E4-A4-G4-F4', 'melody:treble:E4-G4-F4-E4', 'melody:treble:F4-G4-A4-G4',
  'melody:treble:E4-F4-G4', 'melody:treble:G4-F4-E4', 'melody:treble:C4-E4-G4',
  'melody:treble:G4-E4-C4', 'melody:treble:C4-E4-G4-E4-C4', 'melody:treble:A4-G4-F4-E4',
  'melody:treble:G4-A4-G4-F4-E4-E4', 'melody:treble:E4-G4-A4-G4-E4-C4', 'melody:treble:G4-A4-B4',
  'melody:treble:B4-A4-G4', 'melody:treble:E4-F4-G4-A4-B4', 'melody:treble:B4-A4-G4-F4-E4',
  'melody:treble:C4-D4-E4', 'melody:treble:E4-D4-C4', 'melody:treble:G4-F4-E4-D4-C4',
  'melody:treble:C4-D4-E4-F4-G4-F4-E4-D4', 'melody:treble:G4-A4-B4-C5-C5', 'melody:treble:C4-E4-G4-C5',
  'melody:treble:C5-G4-E4-C4', 'melody:treble:C5-B4-A4-G4-F4-E4-D4-C4', 'melody:treble:D5-C5-B4-A4-G4',
  'melody:treble:C5-D5-C5-B4-A4-G4', 'melody:treble:G4-C5-E5', 'melody:treble:E5-D5-C5-B4-C5',
  'melody:treble:C5-D5-E5-F5-E5-D5-C5', 'melody:treble:E5-F5-G5', 'melody:treble:C5-E5-G5-E5-G5-C5',
  'melody:treble:G5-F5-E5-D5-C5', 'melody:treble:F5-G5-A5', 'melody:treble:A5-G5-F5-E5-D5-C5',
  // bass
  'melody:bass:D3-E3-F3-G3', 'melody:bass:D3-F3-D3-A3', 'melody:bass:D3-E3-D3-A3',
  'melody:bass:D3-A3-G3-F3', 'melody:bass:D3-G3-F3-E3', 'melody:bass:F3-G3-A3-G3',
  'melody:bass:E3-F3-G3-A3', 'melody:bass:A3-G3-F3-E3', 'melody:bass:D3-E3-F3',
  'melody:bass:F3-E3-D3', 'melody:bass:D3-E3-F3-E3-D3', 'melody:bass:D3-F3-A3',
  'melody:bass:A3-F3-D3', 'melody:bass:G3-F3-E3-D3-E3-D3', 'melody:bass:D3-E3-F3-G3-A3-G3',
  'melody:bass:C3-D3-E3', 'melody:bass:E3-D3-C3', 'melody:bass:C3-E3-G3',
  'melody:bass:G3-E3-C3', 'melody:bass:C3-D3-E3-F3-G3', 'melody:bass:G3-F3-E3-D3-C3',
  'melody:bass:B2-C3-D3', 'melody:bass:D3-C3-B2', 'melody:bass:B2-C3-D3-E3-F3-E3-D3-C3',
  'melody:bass:D3-B2-G2', 'melody:bass:G2-A2-B2-C3-D3', 'melody:bass:D3-C3-B2-A2-G2',
  'melody:bass:G3-A3-C4', 'melody:bass:E3-G3-C4', 'melody:bass:C3-E3-G3-C4',
  'melody:bass:C4-G3-E3-C3', 'melody:bass:C4-A3-G3-E3-C3',
  // appended: the two new starters that replaced the straight stepwise runs (those two are retired, keeping their index)
  'melody:treble:E4-F4-A4-G4', 'melody:bass:D3-E3-G3-F3',
];

const items = (clef: Clef): MelodyItem[] => PHRASES[clef].map((phrase) => ({ id: phrase.id, clef, phrase, pitches: pitchesOf(phrase) }));

// ───────────────────── what the kid has learned in Name It (read only) ─────────────────────

let nameItSource: (() => StudentState | undefined) | null = null;
/** Where Melody Boss reads the Name It learner model from; the play screen sets it. */
export function setNameItSource(source: (() => StudentState | undefined) | null): void {
  nameItSource = source;
}
/** Clear the source, but only if it is still `source` (a newer screen may have set its own). */
export function clearNameItSource(source: () => StudentState | undefined): void {
  if (nameItSource === source) nameItSource = null;
}

/** The Name It notes of a clef at silver or better, as note ids. */
export function silverNoteIds(name: StudentState | undefined, clef: Clef): Set<string> {
  const out = new Set<string>();
  if (!name) return out;
  for (const i of ITEMS) {
    const it = name.items[i.id];
    if (i.clef === clef && !i.note.acc && it && ['silver', 'gold'].includes(level(it))) out.add(noteId(i.note as Note));
  }
  return out;
}

/** Is every pitch of the phrase a silver Name It note in its clef? (Pure; fails closed on no evidence.) */
export function phraseReadable(name: StudentState | undefined, item: MelodyItem): boolean {
  const have = silverNoteIds(name, item.clef);
  return item.pitches.every((p) => have.has(p));
}

/** The gating hook: may this phrase open, given the kid's Name It model? Pure and testable. */
export const canUnlockPhrase = (item: MelodyItem, name: StudentState | undefined): boolean => phraseReadable(name, item);

/**
 * Is Melody Boss offered for this clef? >= SILVER_NEEDED silver notes AND the phrases open from the start are
 * readable from them, so no phrase is ever shown with a note the kid has not earned.
 */
export function clefReady(name: StudentState | undefined, clef: Clef): boolean {
  return silverNoteIds(name, clef).size >= SILVER_NEEDED && MELODY_SET.groups[clef]!.slice(0, INITIAL_OPEN).every((i) => phraseReadable(name, i));
}

/** The reason to show when a clef is not ready: how many more silver notes, or null if ready. */
export function lockedReason(name: StudentState | undefined, clef: Clef): string | null {
  if (clefReady(name, clef)) return null;
  const have = silverNoteIds(name, clef).size;
  return have < SILVER_NEEDED ? `Learn ${SILVER_NEEDED - have} more note${SILVER_NEEDED - have === 1 ? '' : 's'} in Name It to play tunes` : 'Keep going in Name It to open the first tunes';
}

// ───────────────────────────── the item set ─────────────────────────────

/** The answer to a phrase: its notes in order, joined by spaces. */
export const answerString = (pitches: readonly string[]) => pitches.join(' ');

export const MELODY_SET: ItemSet<MelodyItem, string> = defineItemSet<MelodyItem, string>({
  id: 'melody',
  groups: { treble: items('treble'), bass: items('bass') },
  // The stepwise starters keep their canonical index (saved codes still decode) but are never asked.
  retired: RETIRED_PHRASES.map((phrase) => ({ id: phrase.id, clef: phrase.clef, phrase, pitches: pitchesOf(phrase) })),
  order: CANONICAL_ORDER,
  initialUnlock: INITIAL_OPEN,
  groupOf: (i) => i.clef,
  answerOf: (i) => answerString(i.pitches),
  // Fails CLOSED: with no Name It source set, no phrase opens.
  canUnlock: (item) => nameItSource !== null && canUnlockPhrase(item, nameItSource()),
  // Response time is judged per note, so a long phrase is not "slow" next to a short one.
  rtUnits: (i) => i.pitches.length,
});

export const melodyItem = (id: string) => MELODY_SET.get(id);
export const MELODY_ITEMS = MELODY_SET.items;
export const melodyEngine = createEngine(MELODY_SET);
export const MELODY_MODE: SessionMode<string> = { engine: melodyEngine };

/** The answers of the phrases open at the start of a lane: what an INFORMED guesser chooses among. */
export const informedSpace = (clef: Clef): string[] => MELODY_SET.groups[clef]!.slice(0, INITIAL_OPEN).map((i) => MELODY_SET.answerOf(i));

// ───────────────────────────── judging a played phrase ─────────────────────────────

/** How the kid answered one note of a phrase (their FIRST try at it): right, wrong (with the key), or "?". */
export type NoteResult = { mark: 'right' } | { mark: 'wrong'; key: string } | { mark: 'idk' };

/**
 * How many notes of a phrase may be missed (first try, each wrong key) and still count as right: one slip is
 * allowed from 5 notes up (0 for 3-4 notes, 1 for 5-8). Why: an honest reader who slips on 3%
 * of notes would get an 8-note phrase fully right only 78% of the time, below silver's bar, and the ladder
 * would stall. Never applies to a "?", which is "I don't know", not a slip.
 */
export const allowedMisses = (noteCount: number) => (noteCount >= 5 ? 1 : 0);

/**
 * What the play screen submits for a finished phrase (the engine does the grading):
 *  - the phrase's answer if no "?" was used and the wrong keys number at most `allowedMisses` (a slip still
 *    shows the right note in feedback; the reward stays earned: the phrase was read right);
 *  - otherwise, if any wrong key is over the allowance: the keys as played, which never equal the answer
 *    (a miss outweighs a "?");
 *  - otherwise null ("I don't know") when a "?" was used.
 * The reward is still earned, not given: a guesser cannot get a phrase right (see the guardrail tests).
 */
export function submission(item: MelodyItem, results: readonly NoteResult[]): string | null {
  if (results.length !== item.pitches.length) throw new Error(`Expected ${item.pitches.length} note results, got ${results.length}`);
  const wrongs = results.filter((r) => r.mark === 'wrong').length;
  if (wrongs > allowedMisses(item.pitches.length)) {
    const played = results.map((r, i) => (r.mark === 'wrong' ? r.key : item.pitches[i]!));
    if (played.every((k, i) => k === item.pitches[i])) throw new Error('A wrong note must differ from the right one');
    return answerString(played);
  }
  for (const [i, r] of results.entries()) if (r.mark === 'wrong' && r.key === item.pitches[i]) throw new Error('A wrong note must differ from the right one');
  return results.some((r) => r.mark === 'idk') ? null : answerString(item.pitches);
}

/** Indices of the notes missed (wrong or "?") the first time: what the hints are for. Never earns anything. */
export const misses = (results: readonly NoteResult[]): number[] => results.flatMap((r, i) => (r.mark === 'right' ? [] : [i]));
