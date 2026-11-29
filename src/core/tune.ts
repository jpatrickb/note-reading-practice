// The tune format: a short melody with an optional accompaniment, as typed data plus a one-line text form.
// Shared by Melody Boss phrases (#48/#49), the song library (#51/#52) and the compose sandbox (#53), so
// it stays small: ONE clef, melody only, pitches as spelled note ids ('E4', 'F#4'), durations in beats.
//
// Text form (what authors write and what `formatTune` prints):
//
//   treble 4/4 80 E4q F4q G4h | G4q F4q E4h
//   bass 3/4 90 pickup=1 D3q | E3h. | F3h.
//
//   header:   <clef> <n>/<d> <bpm> [pickup=<beats>]
//   notes:    <pitch><duration>, pitch = A-G + optional # or b + octave (or R for a rest)
//   duration: e = half a beat, q = 1, q. = 1.5, h = 2, h. = 3, w = 4 (beats of a quarter note)
//   '|' bar lines are optional, but when written they must fall exactly where the meter puts them.
//
// Chords (optional) are { root, quality, beats } spans that together cover the whole tune; `autoChords`
// makes a simple I-IV-V accompaniment in C major. `tuneEvents` turns a tune into `NoteEvent`s for
// `Synth.playSequence` (src/audio/sequence.ts) and says which event each tune note became (for `onNote`).

import { type NoteEvent, MAX_BPM, MIN_BPM } from '../audio/sequence';
import { type Clef, type Note, RANGES, diatonic, midi, parseAnswerName, parseNote } from './music';

export const REST = 'R';

export interface TuneNote {
  /** A spelled note id ('E4', 'F#4', 'Bb3'), or 'R' for a rest. */
  pitch: string;
  /** Length in beats (a quarter note = 1). */
  beats: number;
}

export type ChordQuality = 'maj' | 'min';

export interface TuneChord {
  /** Octave-less spelled root: 'C', 'F', 'Bb'. */
  root: string;
  quality: ChordQuality;
  beats: number;
}

/** Where a tune comes from. Only original or public-domain material ships (issue #12). */
export interface TuneCredit {
  /** 'original' (written for this project) or e.g. 'Traditional', 'Beethoven, 1824'. */
  source: string;
  license: 'original' | 'public-domain';
}

export interface Tune {
  id: string;
  title?: string;
  clef: Clef;
  bpm: number;
  /** Time signature [beats per bar, note value]: [4, 4], [3, 4], [6, 8]. */
  meter: readonly [number, number];
  /** Beats in a short first bar (an upbeat), if any. */
  pickup?: number;
  notes: readonly TuneNote[];
  chords?: readonly TuneChord[];
  credit?: TuneCredit;
}

/** Note lengths the format allows (beats), with their text symbols. */
export const DURATION_SYMBOLS: Readonly<Record<string, number>> = { e: 0.5, q: 1, 'q.': 1.5, h: 2, 'h.': 3, w: 4 };
const SYMBOL_OF = new Map(Object.entries(DURATION_SYMBOLS).map(([s, b]) => [b, s]));

export const barBeats = (meter: readonly [number, number]) => (meter[0] * 4) / meter[1];
export const tuneBeats = (t: Pick<Tune, 'notes'>) => t.notes.reduce((a, n) => a + n.beats, 0);
export const isRest = (n: TuneNote) => n.pitch === REST;
/** The pitched notes only (rests dropped), as note ids in order. */
export const pitchesOf = (t: Pick<Tune, 'notes'>): string[] => t.notes.filter((n) => !isRest(n)).map((n) => n.pitch);

/** Start of each note, in beats from the first note. */
export function noteStarts(t: Pick<Tune, 'notes'>): number[] {
  let at = 0;
  return t.notes.map((n) => {
    const start = at;
    at += n.beats;
    return start;
  });
}

// ───────────────────────────── validation ─────────────────────────────

/** Spellings no kid should meet: E#, B#, Fb, Cb (real, but they only confuse) and double accidentals. */
const AWKWARD = new Set(['E#', 'B#', 'Fb', 'Cb']);

/** Why a pitch is not allowed in this clef, or null if it is. */
export function pitchProblem(pitch: string, clef: Clef): string | null {
  let note: Note;
  try {
    note = parseNote(pitch);
  } catch {
    return `"${pitch}" is not a note (use e.g. E4, F#4, Bb3)`;
  }
  const acc = note.acc ?? 0;
  if (acc === 2 || acc === -2) return `"${pitch}": double sharps and flats are not used`;
  if (AWKWARD.has(`${note.letter}${acc === 1 ? '#' : acc === -1 ? 'b' : ''}`)) return `"${pitch}" is an awkward spelling; write it as its natural neighbour`;
  const { low, high } = RANGES[clef];
  if (diatonic(note) < diatonic(low) || diatonic(note) > diatonic(high)) return `"${pitch}" is outside the ${clef} range`;
  return null;
}

/** Everything wrong with a tune (empty = valid). Never throws. */
export function validateTune(t: Tune): string[] {
  const out: string[] = [];
  if (!t.id) out.push('missing id');
  if (t.clef !== 'treble' && t.clef !== 'bass') out.push(`unknown clef "${String(t.clef)}"`);
  if (!Number.isFinite(t.bpm) || t.bpm < MIN_BPM || t.bpm > MAX_BPM) out.push(`bpm must be ${MIN_BPM}-${MAX_BPM}`);
  const [n, d] = t.meter;
  if (!Number.isInteger(n) || n < 1 || n > 12 || ![2, 4, 8].includes(d)) return [...out, 'meter must be n/2, n/4 or n/8 with n from 1 to 12'];
  const bar = barBeats(t.meter);
  if (t.notes.length === 0) return [...out, 'a tune needs at least one note'];
  if (t.pickup !== undefined && !(t.pickup > 0 && t.pickup < bar)) out.push('pickup must be shorter than a bar');

  for (const [i, note] of t.notes.entries()) {
    if (!SYMBOL_OF.has(note.beats)) out.push(`note ${i + 1}: ${note.beats} beats is not a length the format uses`);
    if (note.pitch !== REST) {
      const p = pitchProblem(note.pitch, t.clef);
      if (p) out.push(`note ${i + 1}: ${p}`);
    }
  }
  if (t.notes.every(isRest)) out.push('a tune needs at least one pitched note');

  // Bars: no note may cross a bar line, and the tune ends on one (a pickup tune may end a pickup short).
  let at = 0;
  let barEnd = t.pickup ?? bar;
  let crossed = false;
  for (const [i, note] of t.notes.entries()) {
    at += note.beats;
    if (at > barEnd + 1e-9) {
      out.push(`note ${i + 1} crosses a bar line`);
      crossed = true;
      break;
    }
    if (Math.abs(at - barEnd) < 1e-9) barEnd += bar;
  }
  if (!crossed) {
    const lastBar = barEnd - bar; // where the last completed bar ended
    const shortFinal = t.pickup !== undefined && Math.abs(at - (lastBar + (bar - t.pickup))) < 1e-9 && at > lastBar;
    if (Math.abs(at - lastBar) > 1e-9 && !shortFinal) out.push('the tune must end at the end of a bar');
  }

  if (t.chords) {
    let sum = 0;
    for (const [i, c] of t.chords.entries()) {
      if (!/^[A-G](#|b)?$/.test(c.root)) out.push(`chord ${i + 1}: "${c.root}" is not a root`);
      if (c.quality !== 'maj' && c.quality !== 'min') out.push(`chord ${i + 1}: unknown quality`);
      if (!(c.beats > 0)) out.push(`chord ${i + 1}: beats must be positive`);
      sum += c.beats;
    }
    if (Math.abs(sum - tuneBeats(t)) > 1e-9) out.push('chords must cover exactly the length of the melody');
  }
  if (t.credit && !['original', 'public-domain'].includes(t.credit.license)) out.push('unknown license');
  return out;
}

export class TuneError extends Error {}

/** Throws a TuneError listing the problems, or returns the tune. */
export function assertTune(t: Tune): Tune {
  const problems = validateTune(t);
  if (problems.length) throw new TuneError(`Tune ${t.id || '(no id)'}: ${problems.join('; ')}`);
  return t;
}

// ───────────────────────────── text form ─────────────────────────────

/** Parse the one-line text form (see the top of this file). Throws TuneError on any syntax or validity problem. */
export function parseTune(id: string, text: string, extra: Partial<Pick<Tune, 'title' | 'chords' | 'credit'>> = {}): Tune {
  const tokens = text.trim().split(/\s+/);
  const [clef, meterText, bpmText] = tokens;
  const m = /^(\d+)\/(\d+)$/.exec(meterText ?? '');
  if ((clef !== 'treble' && clef !== 'bass') || !m || !/^\d+$/.test(bpmText ?? '')) {
    throw new TuneError(`Tune ${id}: header must be "<treble|bass> <n>/<d> <bpm>"`);
  }
  const meter: [number, number] = [Number(m[1]), Number(m[2])];
  let i = 3;
  let pickup: number | undefined;
  const pm = /^pickup=(\d+(?:\.\d+)?)$/.exec(tokens[i] ?? '');
  if (pm) {
    pickup = Number(pm[1]);
    i++;
  }
  const notes: TuneNote[] = [];
  const barsAt: number[] = []; // number of notes before each written bar line
  for (; i < tokens.length; i++) {
    const tok = tokens[i]!;
    if (tok === '|') {
      barsAt.push(notes.length);
      continue;
    }
    const nm = /^(R|[A-G](?:#|b)?-?\d)(e|q\.?|h\.?|w)$/.exec(tok);
    if (!nm) throw new TuneError(`Tune ${id}: cannot read "${tok}" (expected e.g. E4q, F#4h., Re)`);
    notes.push({ pitch: nm[1]!, beats: DURATION_SYMBOLS[nm[2]!]! });
  }
  const tune: Tune = { id, clef, bpm: Number(bpmText), meter, ...(pickup !== undefined ? { pickup } : {}), notes, ...extra };
  assertTune(tune);
  // Written bar lines must be exactly where the meter puts them.
  const starts = noteStarts(tune);
  const bar = barBeats(meter);
  let expectEnd = pickup ?? bar;
  for (const count of barsAt) {
    const at = count < notes.length ? starts[count]! : tuneBeats(tune);
    if (count === 0 || Math.abs(at - expectEnd) > 1e-9) throw new TuneError(`Tune ${id}: a bar line is in the wrong place (beat ${at}, the bar ends at ${expectEnd})`);
    expectEnd += bar;
  }
  return tune;
}

/** The text form of a tune, with bar lines. `parseTune(t.id, formatTune(t))` gives the melody back. */
export function formatTune(t: Tune): string {
  assertTune(t);
  const bar = barBeats(t.meter);
  const head = [t.clef, `${t.meter[0]}/${t.meter[1]}`, String(t.bpm), ...(t.pickup !== undefined ? [`pickup=${t.pickup}`] : [])];
  const body: string[] = [];
  let at = 0;
  let barEnd = t.pickup ?? bar;
  for (const n of t.notes) {
    body.push(`${n.pitch}${SYMBOL_OF.get(n.beats)}`);
    at += n.beats;
    if (Math.abs(at - barEnd) < 1e-9) {
      barEnd += bar;
      body.push('|');
    }
  }
  if (body[body.length - 1] === '|') body.pop();
  return [...head, ...body].join(' ');
}

// ───────────────────────────── accompaniment ─────────────────────────────

const TRIADS: readonly { root: string; pcs: readonly number[] }[] = [
  { root: 'C', pcs: [0, 4, 7] }, // I
  { root: 'F', pcs: [5, 9, 0] }, // IV
  { root: 'G', pcs: [7, 11, 2] }, // V
];

/**
 * A simple I-IV-V accompaniment in C major, one chord per bar: the triad that fits the most melody
 * (weighted by beats; ties prefer I, then V, then IV). The first and last bar are always I.
 */
export function autoChords(t: Tune): TuneChord[] {
  const bar = barBeats(t.meter);
  const total = tuneBeats(t);
  const bounds: number[] = [0];
  for (let e = t.pickup ?? bar; e < total - 1e-9; e += bar) bounds.push(e);
  bounds.push(total);
  const starts = noteStarts(t);
  const out: TuneChord[] = [];
  for (let b = 0; b + 1 < bounds.length; b++) {
    const from = bounds[b]!;
    const to = bounds[b + 1]!;
    const fit = TRIADS.map(() => 0);
    t.notes.forEach((n, i) => {
      if (isRest(n)) return;
      const overlap = Math.min(to, starts[i]! + n.beats) - Math.max(from, starts[i]!);
      if (overlap <= 0) return;
      const pc = ((midi(parseNote(n.pitch)) % 12) + 12) % 12;
      TRIADS.forEach((tr, k) => {
        if (tr.pcs.includes(pc)) fit[k]! += overlap;
      });
    });
    let best = 0;
    for (const k of [2, 1]) if (fit[k]! > fit[best]! + 1e-9) best = k;
    if (b === 0 || b === bounds.length - 2) best = 0;
    out.push({ root: TRIADS[best]!.root, quality: 'maj', beats: to - from });
  }
  return out;
}

/** MIDI numbers of a chord's triad, voiced below the melody's usual range for the clef. */
export function chordMidis(c: TuneChord, clef: Clef): number[] {
  const p = parseAnswerName(c.root)!;
  const rootMidi = midi({ letter: p.letter, octave: clef === 'treble' ? 3 : 2, acc: p.acc });
  return [0, c.quality === 'maj' ? 4 : 3, 7].map((i) => rootMidi + i);
}

export interface TuneEvents {
  events: NoteEvent[];
  /** For each tune note, its index in `events` (the `i` that `onNote` reports), or -1 for a rest. */
  noteIndex: number[];
}

/**
 * Events for `Synth.playSequence`: the melody first (so melody events keep the tune's order), then the
 * accompaniment (chord triads plus a bass root) when asked and the tune has chords.
 */
export function tuneEvents(t: Tune, opts: { accompaniment?: boolean } = {}): TuneEvents {
  const events: NoteEvent[] = [];
  const noteIndex: number[] = [];
  const starts = noteStarts(t);
  t.notes.forEach((n, i) => {
    if (isRest(n)) {
      noteIndex.push(-1);
      return;
    }
    noteIndex.push(events.length);
    events.push({ midi: midi(parseNote(n.pitch)), beat: starts[i]!, beats: n.beats, voice: 'melody', vel: 0.9 });
  });
  if (opts.accompaniment && t.chords) {
    let at = 0;
    for (const c of t.chords) {
      const m = chordMidis(c, t.clef);
      for (const x of m) events.push({ midi: x, beat: at, beats: c.beats, voice: 'chord', vel: 0.45 });
      events.push({ midi: m[0]! - 12, beat: at, beats: c.beats, voice: 'bass', vel: 0.6 });
      at += c.beats;
    }
  }
  return { events, noteIndex };
}
