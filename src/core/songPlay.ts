// Song play-along (#52): the pure state of playing a song note by note, at the kid's own pace.
//
// A reward, not assessment (D10-D14): nothing here touches the learner model, there are no medals, no speed
// scoring and no weekly-goal credit. The only thing remembered is "this song was played clean once" (Settings,
// per device), so the fuller celebration cannot be farmed by replaying.

import { midi, parseNote } from './music';
import { type Song, songStaff } from './songs';

/** A line of the song: tune notes `from` up to (not including) `to`. */
export interface Phrase {
  from: number;
  to: number;
}

/**
 * Splits a song into lines of whole bars to play one at a time. A song of up to 4 bars is one line; longer ones
 * go 2 bars at a time (4 when the song is over 8 bars), and a lonely last bar joins the line before it. The
 * pickup counts as part of the first bar.
 */
export function phrasesOf(song: Song): Phrase[] {
  const { notes, bars } = songStaff(song);
  const edges = [0, ...bars.map((i) => i + 1), notes.length];
  const barCount = edges.length - 1;
  if (barCount <= 4) return [{ from: 0, to: notes.length }];
  const per = barCount > 8 ? 4 : 2;
  const cuts: number[] = [];
  for (let b = per; b < barCount; b += per) cuts.push(b);
  if (barCount - cuts[cuts.length - 1]! < 2) cuts.pop(); // no line of a single bar
  const at = [0, ...cuts.map((b) => edges[b]!), notes.length];
  return at.slice(0, -1).map((from, i) => ({ from, to: at[i + 1]! }));
}

export type Mark = 'right' | 'miss';

export interface SongPlay {
  readonly pitches: readonly string[];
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
  pitches: song.notes.map((n) => n.pitch),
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
