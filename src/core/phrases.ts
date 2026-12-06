// The Melody Boss phrase library: short original phrases (3-8 notes) in the tune format (tune.ts).
//
// Every phrase is ORIGINAL (written for this project) and uses only natural notes that Name It teaches in
// its clef, so a kid can only be asked to play notes they have met (gating lives in melodyBoss.ts). A phrase
// carries simple I-IV-V accompaniment chords (autoChords) for the "hear it come alive" reward.
//
// Teaching order: the 5 starters first (see below), then lexicographic on (the latest-taught Name It note the phrase needs, distinct notes, biggest
// leap in staff steps, length). So phrases open as the notes they need do, and within a stage the easiest
// (fewest notes, steps before skips) come first. Authors list rows in any order; the library sorts them
// (stable, so ties keep the author's order). Editing this order is free; the CANONICAL order (progress
// codes) lives in melodyBoss.ts and is append-only.
//
// To add a phrase: append a row below (pitches + durations in the tune text form, bar lines optional), then
// append its id to CANONICAL_ORDER in melodyBoss.ts.

import { TEACHING_ORDER } from './items';
import { type Clef, diatonic, parseNote } from './music';
import { type Tune, autoChords, parseTune, pitchesOf } from './tune';

export interface Phrase extends Tune {
  clef: Clef;
  credit: NonNullable<Tune['credit']>;
}

/** `melody:<clef>:<pitches joined by ->`, e.g. `melody:treble:E4-F4-G4`. The pitches identify a phrase (rhythm may be edited). */
export const phraseId = (clef: Clef, pitches: readonly string[]) => `melody:${clef}:${pitches.join('-')}`;

const ORIGINAL = { source: 'original', license: 'original' } as const;

/** Rows: the melody in the tune text form, without the header. */
/**
 * The STARTERS: the 5 phrases open from the start in each clef. They all begin on the same note and have the
 * same length (and use only the first five Name It notes), so neither the first note nor the length gives the
 * answer away: the kid has to read the rest. They come first, in this order, ahead of the graded rest.
 */
const TREBLE_STARTERS: readonly string[] = ['E4q F4q A4q G4q', 'E4q G4q E4q C4q', 'E4q F4q E4q C4q', 'E4q A4q G4q F4q', 'E4q G4q F4q E4q'];
const BASS_STARTERS: readonly string[] = ['D3q E3q G3q F3q', 'D3q F3q D3q A3q', 'D3q E3q D3q A3q', 'D3q A3q G3q F3q', 'D3q G3q F3q E3q'];

const TREBLE_ROWS: readonly string[] = [
  'E4q F4q G4h',
  'G4q F4q E4h',
  'A4q G4q F4q E4q',
  'F4q G4q A4q G4q',
  'G4q A4q G4q F4q | E4h E4h',
  'C4q E4q G4h',
  'G4q E4q C4h',
  'C4q E4q G4q E4q | C4w',
  'E4q G4q A4q G4q | E4h C4h',
  'G4q A4q B4h',
  'B4q A4q G4h',
  'E4q F4q G4q A4q | B4w',
  'B4q A4q G4q F4q | E4w',
  'C4q D4q E4h',
  'E4q D4q C4h',
  'C4q D4q E4q F4q | G4q F4q E4q D4q',
  'G4q F4q E4q D4q | C4w',
  'G4q A4q B4q C5q | C5w',
  'C5q B4q A4q G4q | F4q E4q D4q C4q',
  'C4q E4q G4q C5q',
  'C5q G4q E4q C4q',
  'C5q D5q C5q B4q | A4h G4h',
  'D5q C5q B4q A4q | G4w',
  'E5q D5q C5q B4q | C5w',
  'G4q C5q E5h',
  'C5q D5q E5q F5q | E5q D5q C5h',
  'E5q F5q G5h',
  'G5q F5q E5q D5q | C5w',
  'C5q E5q G5q E5q | G5h C5h',
  'F5q G5q A5h',
  'A5q G5q F5q E5q | D5h C5h',
];

const BASS_ROWS: readonly string[] = [
  'D3q E3q F3h',
  'F3q E3q D3h',
  'E3q F3q G3q A3q',
  'A3q G3q F3q E3q',
  'F3q G3q A3q G3q',
  'D3q E3q F3q G3q | A3h G3h',
  'D3q F3q A3h',
  'A3q F3q D3h',
  'D3q E3q F3q E3q | D3w',
  'G3q F3q E3q D3q | E3h D3h',
  'C3q D3q E3h',
  'E3q D3q C3h',
  'C3q D3q E3q F3q | G3w',
  'G3q F3q E3q D3q | C3w',
  'C3q E3q G3h',
  'G3q E3q C3h',
  'B2q C3q D3h',
  'D3q C3q B2h',
  'B2q C3q D3q E3q | F3q E3q D3q C3q',
  'D3q B2q G2h',
  'G2q A2q B2q C3q | D3w',
  'D3q C3q B2q A2q | G2w',
  'E3q G3q C4h',
  'G3q A3q C4h',
  'C4q A3q G3q E3q | C3w',
  'C3q E3q G3q C4q',
  'C4q G3q E3q C3q',
];

/** The rank of the latest-taught Name It note in the phrase (higher = later in Name It's order). */
function stage(clef: Clef, pitches: readonly string[]): number {
  return Math.max(...pitches.map((p) => TEACHING_ORDER[clef].indexOf(p)));
}

/** Biggest jump between consecutive notes, in staff steps (1 = a step, 2 = a skip, 3+ = a leap). */
function biggestLeap(pitches: readonly string[]): number {
  let m = 0;
  for (let i = 1; i < pitches.length; i++) m = Math.max(m, Math.abs(diatonic(parseNote(pitches[i]!)) - diatonic(parseNote(pitches[i - 1]!))));
  return m;
}

/** The difficulty key a phrase is ordered by: compare lexicographically (see the top of this file). */
export function difficulty(p: Pick<Tune, 'clef' | 'notes'>): [stage: number, distinct: number, leap: number, length: number] {
  const pitches = pitchesOf(p);
  return [stage(p.clef, pitches), new Set(pitches).size, biggestLeap(pitches), pitches.length];
}

export function compareDifficulty(a: Pick<Tune, 'clef' | 'notes'>, b: Pick<Tune, 'clef' | 'notes'>): number {
  const [x, y] = [difficulty(a), difficulty(b)];
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return 0;
}

const makePhrase = (clef: Clef, row: string): Phrase => {
  const bare = parseTune('tmp', `${clef} 4/4 80 ${row}`);
  const id = phraseId(clef, pitchesOf(bare));
  const tune = parseTune(id, `${clef} 4/4 80 ${row}`, { credit: ORIGINAL });
  return { ...tune, clef, chords: autoChords(tune), credit: ORIGINAL } as Phrase;
};

function build(clef: Clef, starters: readonly string[], rows: readonly string[]): Phrase[] {
  const make = (row: string) => makePhrase(clef, row);
  return [...starters.map(make), ...rows.map(make).sort(compareDifficulty)];
}

/**
 * RETIRED starters: straight stepwise runs, which a guesser who walks up or down one step at a time hits 1 time
 * in 8. They keep their canonical index (see melodyBoss.ts `retired`) but are never asked.
 */
export const RETIRED_PHRASES: readonly Phrase[] = [makePhrase('treble', 'E4q F4q G4q A4q'), makePhrase('bass', 'D3q E3q F3q G3q')];

/** How many phrases open each lane (the starters). */
export const STARTER_COUNT = 5;

/** The library per clef, in teaching order (easiest first). */
export const PHRASES: Readonly<Record<Clef, readonly Phrase[]>> = {
  treble: build('treble', TREBLE_STARTERS, TREBLE_ROWS),
  bass: build('bass', BASS_STARTERS, BASS_ROWS),
};

export const ALL_PHRASES: readonly Phrase[] = [...PHRASES.treble, ...PHRASES.bass];
