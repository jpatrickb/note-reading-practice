// Song play-along (#52): the pure state of playing a song note by note, at the kid's own pace.
//
// A reward, not assessment (D10-D14): nothing here touches the learner model, there are no medals, no speed
// scoring and no weekly-goal credit. The only thing remembered is "this song was played clean once" (Settings,
// per device), so the fuller celebration cannot be farmed by replaying.

import { midi, parseNote } from './music';
import { type Song, songStaff } from './songs';
import { pitchesOf } from './tune';

/**
 * A line of the song: the notes the player taps, `from` up to (not including) `to` (indices into the song's taps),
 * and the staff events it covers, `staffFrom` up to `staffTo` (rests included, so the line dims right).
 */
export interface Phrase {
  from: number;
  to: number;
  staffFrom: number;
  staffTo: number;
}

/** Lines hold about this many notes: a bar is never split, so a line may run a little over when a bar needs it. */
export const LINE_NOTES = 8;

/**
 * Splits a song into lines of whole bars to play one at a time: bars are added to a line while it stays within
 * `LINE_NOTES` notes (a bar is never split, so a long bar may push a line a little over). A short last line
 * (under 3 notes) joins the line before it when that stays within 10 notes. The pickup counts as part of the first bar.
 * Notes are counted as the player sees them: a rest or a note tied into is no note to play, and a line is never
 * only rests.
 */
export function phrasesOf(song: Song): Phrase[] {
  const { events, taps, options } = songStaff(song);
  const tapsBefore = (staffIndex: number) => taps.filter((t) => t < staffIndex).length;
  const edges = [0, ...options.bars.map((i) => i + 1), events.length];
  const lines: Phrase[] = [];
  let from = 0;
  const make = (a: number, b: number): Phrase => ({ from: tapsBefore(a), to: tapsBefore(b), staffFrom: a, staffTo: b });
  for (let b = 1; b < edges.length; b++) {
    const end = edges[b]!;
    const next = edges[b + 1];
    // Close the line here when the following bar would take it past the cap.
    if (next === undefined || tapsBefore(next) - tapsBefore(from) > LINE_NOTES) {
      lines.push(make(from, end));
      from = end;
    }
  }
  const last = lines.at(-1)!;
  const prev = lines.at(-2);
  const lastSize = last.to - last.from;
  if (prev && (lastSize === 0 || (lastSize < 3 && last.to - prev.from <= 10))) lines.splice(-2, 2, { from: prev.from, to: last.to, staffFrom: prev.staffFrom, staffTo: last.staffTo });
  return lines;
}

export type Mark = 'right' | 'miss';

export interface SongPlay {
  /** The notes to tap, in order (rests and notes tied into are not here). */
  readonly pitches: readonly string[];
  /** The staff event of each note to tap: where its colour, label and cursor are drawn. */
  readonly staffIndex: readonly number[];
  readonly phrases: readonly Phrase[];
  /** Index of the line being played. */
  readonly phrase: number;
  /** Index of the note being read; equals pitches.length once the song is over. */
  readonly cursor: number;
  /** Per note played so far: 'miss' when a wrong key was tried first. */
  readonly marks: readonly Mark[];
  /** Wrong keys tried in all. */
  readonly misses: number;
}

export const startSongPlay = (song: Song): SongPlay => ({
  pitches: pitchesOf(song),
  staffIndex: songStaff(song).taps,
  phrases: phrasesOf(song),
  phrase: 0,
  cursor: 0,
  marks: [],
  misses: 0,
});

export const isSongOver = (s: SongPlay) => s.cursor >= s.pitches.length;

/** The line is played and another follows: the kid chooses when to go on. */
export const atLineEnd = (s: SongPlay) => !isSongOver(s) && s.cursor >= s.phrases[s.phrase]!.to;

/** No wrong key at all, start to finish. */
export const isClean = (s: SongPlay) => isSongOver(s) && s.misses === 0;

export type TapResult = 'right' | 'wrong' | 'black' | 'ignored';

/**
 * A tap on a key (a note id; black keys are spelled with the sharp). Right: the cursor moves on. Wrong: the cursor
 * WAITS and the note is marked, so the kid finds the right key and continues. A black key on a song of white keys
 * is unclear intent (like Melody Boss): no mark, tap again. No clock anywhere.
 */
export function tapSong(s: SongPlay, key: string): { state: SongPlay; result: TapResult } {
  if (isSongOver(s) || atLineEnd(s)) return { state: s, result: 'ignored' };
  const tapped = parseNote(key);
  if (tapped.acc) return { state: s, result: 'black' };
  const marks = [...s.marks];
  if (midi(tapped) !== midi(parseNote(s.pitches[s.cursor]!))) {
    marks[s.cursor] = 'miss';
    return { state: { ...s, marks, misses: s.misses + 1 }, result: 'wrong' };
  }
  marks[s.cursor] ??= 'right';
  return { state: { ...s, marks, cursor: s.cursor + 1 }, result: 'right' };
}

/** Go on to the next line. */
export const nextLine = (s: SongPlay): SongPlay => (atLineEnd(s) ? { ...s, phrase: s.phrase + 1 } : s);

/** "Line 2 of 4 · note 3 of 8" for the progress line. */
export function progressText(s: SongPlay): string {
  const p = s.phrases[Math.min(s.phrase, s.phrases.length - 1)]!;
  const note = Math.min(s.cursor - p.from + 1, p.to - p.from);
  const line = s.phrases.length > 1 ? `Line ${s.phrase + 1} of ${s.phrases.length} · ` : '';
  return `${line}note ${Math.max(1, note)} of ${p.to - p.from}`;
}

/** Fraction of the whole song played, 0 to 1. */
export const fractionDone = (s: SongPlay) => (s.pitches.length ? s.cursor / s.pitches.length : 0);

/** Records a clean play: `first` only the first time per song, so the big celebration cannot be farmed. */
export function recordClean(played: readonly string[] | undefined, songId: string): { played: string[]; first: boolean } {
  const list = played ?? [];
  return list.includes(songId) ? { played: [...list], first: false } : { played: [...list, songId], first: true };
}
