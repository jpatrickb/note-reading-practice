// The song library (#51): short public-domain songs in OUR OWN simple arrangements, unlocked by mastery.
//
// A song opens when every note of it is a SILVER Name It note in its clef (the same rule that opens a Melody
// Boss phrase: `canUnlockPhrase`, src/core/melodyBoss.ts). Songs are a reward, not practice: they add no
// engine items, no learner-model updates and no progress-code section (D10-D14: rewards only for new mastery).
// Which unlocks the kid has already been told about lives in Settings (`songsSeen`), per device.
//
// AUTHORING RULES (a test enforces them): the tune format of src/core/tune.ts, plus what the staff can draw
// today (whole, half and quarter notes: no rests, ties or dotted values), only natural notes (Name It teaches
// sharps and flats later, so a song with one could never open), and `credit` with a source and the public-domain
// licence. No lyrics in v1 (owner decision on #12). Songs are listed easiest first (see `byDifficulty`).
// Only melodies that are public domain (traditional, or by composers long dead and published before 1930) go
// in, and every arrangement here is our own: a melody plus `autoChords`, simplified to quarter and half notes.

import { TEACHING_ORDER } from './items';
import { type StudentState } from './engine';
import { type MelodyItem, canUnlockPhrase, silverNoteIds } from './melodyBoss';
import { type Clef, type Note, parseNote } from './music';
import type { NoteValue } from './staffLayout';
import { type Tune, autoChords, barBeats, parseTune, pitchesOf, tuneEvents } from './tune';

export interface Song extends Tune {
  title: string;
  clef: Clef;
  credit: NonNullable<Tune['credit']>;
}

/** [id, title, credit source, header + notes]. Bar lines are written so a slip is easy to see in review. */
type Row = readonly [string, string, string, string];

const ROWS: readonly Row[] = [
  ['hot-cross-buns', 'Hot Cross Buns', 'Traditional, 18th century', 'treble 4/4 88 E4q D4q C4h | E4q D4q C4h | C4q C4q C4q C4q | D4q D4q D4q D4q | E4q D4q C4h'],
  ['mary-lamb', 'Mary Had a Little Lamb', 'Traditional, 1830', 'treble 4/4 100 E4q D4q C4q D4q | E4q E4q E4h | D4q D4q D4h | E4q G4q G4h | E4q D4q C4q D4q | E4q E4q E4q E4q | D4q D4q E4q D4q | C4w'],
  ['au-clair', 'Au Clair de la Lune', 'Traditional, 18th century', 'treble 4/4 90 C4q C4q C4q D4q | E4h D4h | C4q E4q D4q D4q | C4w'],
  ['twinkle', 'Twinkle, Twinkle, Little Star', 'Traditional, 1761', 'treble 4/4 96 C4q C4q G4q G4q | A4q A4q G4h | F4q F4q E4q E4q | D4q D4q C4h | G4q G4q F4q F4q | E4q E4q D4h | G4q G4q F4q F4q | E4q E4q D4h | C4q C4q G4q G4q | A4q A4q G4h | F4q F4q E4q E4q | D4q D4q C4h'],
  ['lightly-row', 'Lightly Row', 'Traditional German folk song', 'treble 4/4 100 G4q E4q E4h | F4q D4q D4h | C4q D4q E4q F4q | G4q G4q G4h | G4q E4q E4h | F4q D4q D4h | C4q E4q G4q G4q | E4w'],
  ['ode-to-joy', 'Ode to Joy', 'Beethoven, 1824', 'treble 4/4 96 E4q E4q F4q G4q | G4q F4q E4q D4q | C4q C4q D4q E4q | E4q D4q D4h | E4q E4q F4q G4q | G4q F4q E4q D4q | C4q C4q D4q E4q | D4q C4q C4h'],
  ['london-bridge', 'London Bridge', 'Traditional, 1744', 'treble 4/4 100 G4q A4q G4q F4q | E4q F4q G4h | D4q E4q F4h | E4q F4q G4h | G4q A4q G4q F4q | E4q F4q G4h | D4h G4h | E4q C4q C4h'],
  ['jingle-bells', 'Jingle Bells', 'Pierpont, 1857', 'treble 4/4 112 E4q E4q E4h | E4q E4q E4h | E4q G4q C4q D4q | E4w | F4q F4q F4q F4q | F4q E4q E4q E4q | E4q D4q D4q E4q | D4h G4h'],
  ['saints', 'When the Saints Go Marching In', 'Traditional spiritual, c. 1896', 'treble 4/4 104 pickup=3 C4q E4q F4q | G4w | C4q E4q F4q G4q | G4q E4q C4q E4q | D4w | C4q E4q F4q G4q | E4q C4q D4q C4q | C4w'],
  ['susanna', 'Oh! Susanna', 'Foster, 1848', 'treble 4/4 108 C4q D4q E4q G4q | G4q A4q G4q E4q | C4q D4q E4q E4q | D4q C4q D4h | C4q D4q E4q G4q | G4q A4q G4q E4q | C4q D4q E4q E4q | D4q D4q C4h'],
  ['old-macdonald', 'Old MacDonald Had a Farm', 'Traditional, early 1900s', 'treble 4/4 108 G4q G4q G4q D4q | E4q E4q D4h | B4q B4q A4q A4q | G4w | G4q G4q G4q D4q | E4q E4q D4h | B4q B4q A4q A4q | G4w'],
  ['yankee-doodle', 'Yankee Doodle', 'Traditional, c. 1755', 'treble 4/4 112 C5q C5q D5q E5q | C5q E5q D5q G4q | C5q C5q D5q E5q | C5h B4h | C5q C5q D5q E5q | F5q E5q D5q C5q | B4q G4q A4q B4q | C5h C5h'],
  ['amazing-grace', 'Amazing Grace', 'Traditional, 1835', 'treble 3/4 84 pickup=1 G4q | C5h E5q | E5h D5q | C5h A4q | G4h G4q | C5h E5q | E5h G5q | G5q E5q C5q | C5h'],
  ['minuet', 'Minuet (after Petzold, in C)', 'Petzold, c. 1725', 'treble 3/4 100 G4q C4q D4q | E4q F4q G4q | G4q C4q C4q | A4q F4q G4q | A4q B4q C5q | C5q C4q C4q'],
  ['twinkle-bass', 'Twinkle, Twinkle (low)', 'Traditional, 1761', 'bass 4/4 96 C3q C3q G3q G3q | A3q A3q G3h | F3q F3q E3q E3q | D3q D3q C3h | G3q G3q F3q F3q | E3q E3q D3h | G3q G3q F3q F3q | E3q E3q D3h | C3q C3q G3q G3q | A3q A3q G3h | F3q F3q E3q E3q | D3q D3q C3h'],
  ['au-clair-bass', 'Au Clair de la Lune (low)', 'Traditional, 18th century', 'bass 4/4 90 C3q C3q C3q D3q | E3h D3h | C3q E3q D3q D3q | C3w'],
  ['frere-jacques', 'Frère Jacques', 'Traditional, 1780', 'bass 4/4 100 C3q D3q E3q C3q | C3q D3q E3q C3q | E3q F3q G3h | E3q F3q G3h | G3q A3q G3q F3q | E3h C3h | G3q A3q G3q F3q | E3h C3h | C3q G2q C3h | C3q G2q C3h'],
  ['ode-to-joy-bass', 'Ode to Joy (low)', 'Beethoven, 1824', 'bass 4/4 96 E3q E3q F3q G3q | G3q F3q E3q D3q | C3q C3q D3q E3q | E3q D3q D3h | E3q E3q F3q G3q | G3q F3q E3q D3q | C3q C3q D3q E3q | D3q C3q C3h'],
];

const TREBLE_RANK = new Map(TEACHING_ORDER.treble.map((n, i) => [n, i]));
const BASS_RANK = new Map(TEACHING_ORDER.bass.map((n, i) => [n, i]));

/** How far down the Name It teaching order a song reaches: the last note it needs to have learned. */
function reach(clef: Clef, pitches: readonly string[]): number {
  const rank = clef === 'treble' ? TREBLE_RANK : BASS_RANK;
  return Math.max(...pitches.map((p) => rank.get(p) ?? 99));
}

function build(): Song[] {
  const songs = ROWS.map(([id, title, source, text]) => {
    const tune = parseTune(id, text, { title, credit: { source, license: 'public-domain' } });
    return { ...tune, title, clef: tune.clef, chords: autoChords(tune), credit: { source, license: 'public-domain' } } as Song;
  });
  // Easiest first, treble then bass: by the last Name It note needed, then by the number of distinct notes, then the written order.
  return songs
    .map((s, i) => ({ s, i, reach: reach(s.clef, pitchesOf(s)), size: new Set(pitchesOf(s)).size }))
    .sort((a, b) => Number(a.s.clef === 'bass') - Number(b.s.clef === 'bass') || a.reach - b.reach || a.size - b.size || a.i - b.i)
    .map((x) => x.s);
}

export const SONGS: readonly Song[] = build();
export const songById = (id: string): Song | undefined => SONGS.find((s) => s.id === id);

/** The distinct notes of a song, in staff order for its clef's teaching order. */
export function songNotes(song: Song): string[] {
  return [...new Set(pitchesOf(song))];
}

/** A song as the Melody Boss gating hook sees it (the same rule: every pitch silver in Name It, in the song's clef). */
const asItem = (song: Song): MelodyItem => ({ id: song.id, clef: song.clef, phrase: song, pitches: pitchesOf(song) });

export const songUnlocked = (song: Song, name: StudentState | undefined): boolean => canUnlockPhrase(asItem(song), name);

/** Notes the kid still has to master in Name It to open the song (empty when it is open). */
export function missingNotes(song: Song, name: StudentState | undefined): string[] {
  const have = silverNoteIds(name, song.clef);
  const rank = song.clef === 'treble' ? TREBLE_RANK : BASS_RANK;
  return songNotes(song)
    .filter((p) => !have.has(p))
    .sort((a, b) => (rank.get(a) ?? 99) - (rank.get(b) ?? 99));
}

/**
 * The notes still to learn, as a kid says them: by letter, and "low C" / "high C" (or "C3") when the song needs the
 * same letter in more than one octave, so the number of names is always the number of notes missing.
 */
export function missingNames(song: Song, name: StudentState | undefined): string[] {
  const miss = missingNotes(song, name);
  const byLetter = new Map<string, string[]>();
  for (const id of miss) byLetter.set(id[0]!, [...(byLetter.get(id[0]!) ?? []), id]);
  return miss.map((id) => {
    const same = [...byLetter.get(id[0]!)!].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
    if (same.length === 1) return id[0]!;
    if (same.length === 2) return `${same[0] === id ? 'low' : 'high'} ${id[0]}`;
    return id;
  });
}

/** "C, D and E", "low C, high C and G". */
export function nameList(names: readonly string[]): string {
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** "Learn G and A in Name It to unlock" (one convention for the library and the menu). */
export function lockedMessage(song: Song, name: StudentState | undefined): string {
  const names = missingNames(song, name);
  if (names.length === 0) return '';
  const clef = song.clef === 'bass' ? ' (bass clef)' : '';
  return `Learn ${nameList(names)}${clef} in Name It to unlock`;
}

/** Ids of the songs open now. */
export const unlockedIds = (name: StudentState | undefined): string[] => SONGS.filter((s) => songUnlocked(s, name)).map((s) => s.id);

/**
 * The songs that are open and that the kid has not yet been told about (`seen`: Settings.songsSeen). Pure; the
 * caller records them as seen so the "new song" moment fires exactly once per song.
 */
export function newlyUnlocked(name: StudentState | undefined, seen: readonly string[] | undefined): Song[] {
  const told = new Set(seen ?? []);
  return SONGS.filter((s) => !told.has(s.id) && songUnlocked(s, name));
}

// ───────────────────────────── drawing a song (shared by listening, #51, and play-along, #52) ─────────────────────────────

/** What the staff needs to draw a song: one note per tune note (songs have no rests or ties), and where the bar lines fall. */
export function songStaff(song: Song): { notes: Note[]; beats: NoteValue[]; bars: number[] } {
  const notes = song.notes.map((n) => parseNote(n.pitch));
  const beats = song.notes.map((n): NoteValue => (n.beats >= 4 ? 'whole' : n.beats >= 2 ? 'half' : 'quarter'));
  const bar = barBeats(song.meter);
  const bars: number[] = [];
  let at = 0;
  let barEnd = song.pickup ?? bar;
  song.notes.forEach((n, i) => {
    at += n.beats;
    if (Math.abs(at - barEnd) < 1e-9) {
      if (i < song.notes.length - 1) bars.push(i);
      barEnd += bar;
    }
  });
  return { notes, beats, bars };
}

/** The tune note (staff index) that each playback event starts, for moving the cursor from `onNote(eventIndex)`. */
export function noteOfEvent(song: Song, accompaniment = false): Map<number, number> {
  const { noteIndex } = tuneEvents(song, { accompaniment });
  const out = new Map<number, number>();
  noteIndex.forEach((ev, note) => {
    if (ev >= 0 && !out.has(ev)) out.set(ev, note);
  });
  return out;
}
