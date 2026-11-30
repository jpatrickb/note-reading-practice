// The play-flow state machine of Melody Boss (pure; the screen is src/ui/melodyBoss.ts): the kid taps the
// phrase note by note. The cursor moves on EVERY tap, right or wrong, so the kid always finishes the phrase;
// the engine grades the whole thing once, with `submission` (melodyBoss.ts).

import { type MelodyItem, type NoteResult, misses, submission } from './melodyBoss';
import { midi, parseNote } from './music';

export interface PlayState {
  readonly pitches: readonly string[];
  /** Index of the note being read; equals pitches.length once the phrase is over. */
  readonly cursor: number;
  /** One result per note played so far (the first try at each note: there is no retry). */
  readonly results: readonly NoteResult[];
  /** "?" was used: the rest of the phrase is shown, not played. */
  readonly idk: boolean;
}

export const startPlay = (item: Pick<MelodyItem, 'pitches'>): PlayState => ({ pitches: item.pitches, cursor: 0, results: [], idk: false });

export const isOver = (s: PlayState) => s.cursor >= s.pitches.length;

/** A tap on a key (a note id; black keys are spelled with the sharp). Right or wrong, the cursor moves on. */
export function tap(s: PlayState, key: string): PlayState {
  if (isOver(s)) return s;
  const right = midi(parseNote(key)) === midi(parseNote(s.pitches[s.cursor]!));
  const result: NoteResult = right ? { mark: 'right' } : { mark: 'wrong', key };
  return { ...s, cursor: s.cursor + 1, results: [...s.results, result] };
}

/** "?": the notes not yet played are marked "I don't know" and the phrase is over. Notes already played stay. */
export function giveUp(s: PlayState): PlayState {
  if (isOver(s)) return s;
  const rest: NoteResult[] = s.pitches.slice(s.cursor).map(() => ({ mark: 'idk' }));
  return { ...s, cursor: s.pitches.length, results: [...s.results, ...rest], idk: true };
}

/** What to submit to the engine for a finished phrase (see `submission`). */
export function answerOf(item: MelodyItem, s: PlayState): string | null {
  if (!isOver(s)) throw new Error('The phrase is not finished');
  return submission(item, s.results);
}

/** Indices of the notes to show the right answer for (wrong or "?"): what the feedback explains. */
export const missedNotes = (s: PlayState): number[] => misses(s.results);
