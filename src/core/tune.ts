// The tune format: a short melody with an optional accompaniment, as typed data plus a one-line text form.
// Shared by Melody Boss phrases (#48/#49), the song library (#51/#52) and the compose sandbox (#53), so
// it stays small: ONE clef, melody only, pitches as spelled note ids ('E4', 'F#4'), durations in beats.
//
// Text form (what authors write and what `formatTune` prints):
//
//   treble 4/4 80 E4q F4q G4h | G4q F4q E4h
//   treble 4/4 96 key=G pickup=1 D4q | G4q. A4e B4q G4q | B4h~ B4q Rq
//   bass 3/4 90 pickup=1 D3q | E3h. | F3h.
//
//   header:   <clef> <n>/<d> <bpm> [key=<K>] [pickup=<beats>]
//   notes:    <pitch><duration>[~], pitch = A-G + optional # or b + octave (or R for a rest)
//   duration: s = 16th (1/4 beat), e = 8th (1/2), e. = dotted 8th (3/4), q = 1, q. = 1.5, h = 2, h. = 3, w = 4
//             (beats count quarter notes, whatever the meter's bottom number)
//   '~'       ties the note to the NEXT one (same pitch; may cross a bar line). It plays as one long note.
//   '|'       bar lines are optional, but when written they must fall exactly where the meter puts them.
//
// KEY SIGNATURE (optional `key`, major keys C G D A E F Bb Eb Ab Db): pitches are always ABSOLUTE spellings
// (an F# in G major is written 'F#4'), so the key never changes what a pitch means. It is checked against the
// spelling: black keys in a sharp key must be sharps, in a flat key flats. The renderer decides what to engrave.
//
// Chords (optional) are { root, quality: maj|min|dim|dom7, beats } spans that together cover the whole tune;
// `autoChords` makes a simple I-IV-V accompaniment in the tune's key. `tuneEvents` turns a tune into
// `NoteEvent`s for `Synth.playSequence` (src/audio/sequence.ts) and says which event each tune note became.
//
// NEVER THROWS: `validateTune` and `tuneEvents` return problems for any malformed shape (saved or imported
// data). Only `parseTune` / `formatTune` / `assertTune` throw a TuneError, by design.
//
// TODO (not yet needed): triplets; per-note ornaments; lyrics (no lyrics in v1, see issue #12).

import { type NoteEvent, MAX_BPM, MIN_BPM } from '../audio/sequence';
import { type Clef, type Note, RANGES, diatonic, midi, parseNote } from './music';

export const REST = 'R';

export interface TuneNote {
  /** A spelled note id ('E4', 'F#4', 'Bb3'), or 'R' for a rest. */
  pitch: string;
  /** Length in beats (a quarter note = 1). */
  beats: number;
  /** Tied to the next note (which must have the same pitch); plays as one note. May cross a bar line. */
  tie?: boolean;
}

export type ChordQuality = 'maj' | 'min' | 'dim' | 'dom7';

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
  /** Major key signature, if any (see KEYS). Absent = C major. */
  key?: string;
  /** Beats in a short first bar (an upbeat), if any. */
  pickup?: number;
  notes: readonly TuneNote[];
  chords?: readonly TuneChord[];
  credit?: TuneCredit;
}

/** Note lengths the format allows (beats), with their text symbols. */
export const DURATION_SYMBOLS: Readonly<Record<string, number>> = { s: 0.25, e: 0.5, 'e.': 0.75, q: 1, 'q.': 1.5, h: 2, 'h.': 3, w: 4 };
const SYMBOL_OF = new Map(Object.entries(DURATION_SYMBOLS).map(([s, b]) => [b, s]));

/** Major keys: the tonic, whether it is spelled with sharps or flats, and its I, IV and V roots. */
export const KEYS: Readonly<Record<string, { sharps: boolean; flats: boolean; chords: readonly [string, string, string] }>> = {
  C: { sharps: true, flats: true, chords: ['C', 'F', 'G'] },
  G: { sharps: true, flats: false, chords: ['G', 'C', 'D'] },
  D: { sharps: true, flats: false, chords: ['D', 'G', 'A'] },
  A: { sharps: true, flats: false, chords: ['A', 'D', 'E'] },
  E: { sharps: true, flats: false, chords: ['E', 'A', 'B'] },
  F: { sharps: false, flats: true, chords: ['F', 'Bb', 'C'] },
  Bb: { sharps: false, flats: true, chords: ['Bb', 'Eb', 'F'] },
  Eb: { sharps: false, flats: true, chords: ['Eb', 'Ab', 'Bb'] },
  Ab: { sharps: false, flats: true, chords: ['Ab', 'Db', 'Eb'] },
  Db: { sharps: false, flats: true, chords: ['Db', 'Gb', 'Ab'] },
};

/** Semitones above the root for each chord quality. */
const CHORD_INTERVALS: Readonly<Record<ChordQuality, readonly number[]>> = {
  maj: [0, 4, 7],
  min: [0, 3, 7],
  dim: [0, 3, 6],
  dom7: [0, 4, 7, 10],
};

export const barBeats = (meter: readonly [number, number]) => (meter[0] * 4) / meter[1];
export const tuneBeats = (t: Pick<Tune, 'notes'>) => t.notes.reduce((a, n) => a + n.beats, 0);
export const isRest = (n: TuneNote) => n.pitch === REST;
/** Whether a note is played by a tap: not a rest, and not tied into from the note before it (that one sounds on). */
export const needsTap = (t: Pick<Tune, 'notes'>, i: number) => !isRest(t.notes[i]!) && !(i > 0 && t.notes[i - 1]!.tie);
/** The notes a player plays, as note ids in order: rests and notes tied into by the one before are not tapped. */
export const pitchesOf = (t: Pick<Tune, 'notes'>): string[] => t.notes.filter((_, i) => needsTap(t, i)).map((n) => n.pitch);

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

/** Why a pitch is not allowed in this clef (and key), or null if it is. Never throws. */
export function pitchProblem(pitch: unknown, clef: Clef, key?: string): string | null {
  if (typeof pitch !== 'string') return 'a pitch must be text like "E4"';
  let note: Note;
  try {
    note = parseNote(pitch);
  } catch {
    return `"${pitch}" is not a note (use e.g. E4, F#4, Bb3)`;
  }
  const acc = note.acc ?? 0;
  if (acc === 2 || acc === -2) return `"${pitch}": double sharps and flats are not used`;
  if (AWKWARD.has(`${note.letter}${acc === 1 ? '#' : acc === -1 ? 'b' : ''}`)) return `"${pitch}" is an awkward spelling; write it as its natural neighbour`;
  const k = key === undefined ? undefined : KEYS[key];
  if (k && acc === 1 && !k.sharps) return `"${pitch}": in ${key} major black keys are written as flats`;
  if (k && acc === -1 && !k.flats) return `"${pitch}": in ${key} major black keys are written as sharps`;
  const range = RANGES[clef];
  if (!range) return `unknown clef "${String(clef)}"`;
  if (diatonic(note) < diatonic(range.low) || diatonic(note) > diatonic(range.high)) return `"${pitch}" is outside the ${clef} range`;
  return null;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** Everything wrong with a tune (empty = valid). NEVER throws, whatever shape it is given. */
export function validateTune(tune: Tune): string[] {
  const out: string[] = [];
  if (!isObj(tune)) return ['a tune must be an object'];
  const t = tune as unknown as Record<string, unknown>;
  if (typeof t.id !== 'string' || !t.id) out.push('missing id');
  if (t.clef !== 'treble' && t.clef !== 'bass') out.push(`unknown clef "${String(t.clef)}"`);
  if (!isNum(t.bpm) || t.bpm < MIN_BPM || t.bpm > MAX_BPM) out.push(`bpm must be ${MIN_BPM}-${MAX_BPM}`);
  if (t.key !== undefined && !(typeof t.key === 'string' && Object.hasOwn(KEYS, t.key))) out.push(`key must be one of ${Object.keys(KEYS).join(' ')}`);
  const meter = t.meter;
  if (!Array.isArray(meter) || meter.length !== 2 || !Number.isInteger(meter[0]) || !Number.isInteger(meter[1]) || meter[0] < 1 || meter[0] > 12 || ![2, 4, 8].includes(meter[1])) {
    return [...out, 'meter must be n/2, n/4 or n/8 with n from 1 to 12'];
  }
  const m = meter as [number, number];
  const bar = barBeats(m);
  if (!Array.isArray(t.notes) || t.notes.length === 0) return [...out, 'a tune needs at least one note'];
  const notes = t.notes as unknown[];
  if (t.pickup !== undefined && !(isNum(t.pickup) && t.pickup > 0 && t.pickup < bar)) out.push('pickup must be shorter than a bar');

  const clef = t.clef as Clef;
  const key = typeof t.key === 'string' ? t.key : undefined;
  let shapeOk = true;
  for (const [i, raw] of notes.entries()) {
    if (!isObj(raw) || typeof raw.pitch !== 'string' || !isNum(raw.beats)) {
      out.push(`note ${i + 1}: must be { pitch, beats }`);
      shapeOk = false;
      continue;
    }
    if (!SYMBOL_OF.has(raw.beats)) out.push(`note ${i + 1}: ${raw.beats} beats is not a length the format uses`);
    if (raw.pitch !== REST) {
      const p = pitchProblem(raw.pitch, clef, key);
      if (p) out.push(`note ${i + 1}: ${p}`);
    }
    if (raw.tie !== undefined && typeof raw.tie !== 'boolean') out.push(`note ${i + 1}: tie must be true or false`);
  }
  if (!shapeOk) return out;
  const ns = notes as TuneNote[];
  if (ns.every(isRest)) out.push('a tune needs at least one pitched note');

  // Ties join the same pitch to the next note.
  for (const [i, n] of ns.entries()) {
    if (!n.tie) continue;
    if (isRest(n)) out.push(`note ${i + 1}: a rest cannot be tied`);
    else if (i + 1 >= ns.length) out.push(`note ${i + 1}: tied to nothing`);
    else if (ns[i + 1]!.pitch !== n.pitch) out.push(`note ${i + 1}: a tie joins the same pitch (${n.pitch} to ${ns[i + 1]!.pitch})`);
  }

  // Bars: no note may cross a bar line (use a tie), and the tune ends on one (a pickup tune may end a pickup short).
  const pickup = isNum(t.pickup) ? t.pickup : undefined;
  let at = 0;
  let barEnd = pickup ?? bar;
  let crossed = false;
  for (const [i, note] of ns.entries()) {
    at += note.beats;
    if (at > barEnd + 1e-9) {
      out.push(`note ${i + 1} crosses a bar line (tie two notes instead)`);
      crossed = true;
      break;
    }
    if (Math.abs(at - barEnd) < 1e-9) barEnd += bar;
  }
  if (!crossed) {
    const lastBar = barEnd - bar; // where the last completed bar ended
    const shortFinal = pickup !== undefined && Math.abs(at - (lastBar + (bar - pickup))) < 1e-9 && at > lastBar;
    if (Math.abs(at - lastBar) > 1e-9 && !shortFinal) out.push('the tune must end at the end of a bar');
  }

  if (t.chords !== undefined) {
    if (!Array.isArray(t.chords)) out.push('chords must be a list');
    else {
      let sum = 0;
      for (const [i, c] of (t.chords as unknown[]).entries()) {
        if (!isObj(c)) {
          out.push(`chord ${i + 1}: must be { root, quality, beats }`);
          continue;
        }
        if (typeof c.root !== 'string' || !/^[A-G](#|b)?$/.test(c.root)) out.push(`chord ${i + 1}: "${String(c.root)}" is not a root`);
        if (typeof c.quality !== 'string' || !Object.hasOwn(CHORD_INTERVALS, c.quality)) out.push(`chord ${i + 1}: quality must be maj, min, dim or dom7`);
        if (!isNum(c.beats) || !(c.beats > 0)) out.push(`chord ${i + 1}: beats must be positive`);
        else sum += c.beats;
      }
      if (Math.abs(sum - tuneBeats({ notes: ns })) > 1e-9) out.push('chords must cover exactly the length of the melody');
    }
  }
  if (t.credit !== undefined && !(isObj(t.credit) && typeof t.credit.source === 'string' && ['original', 'public-domain'].includes(String(t.credit.license)))) {
    out.push('credit needs a source and a license of original or public-domain');
  }
  return out;
}

export class TuneError extends Error {}

/** Throws a TuneError listing the problems, or returns the tune. */
export function assertTune(t: Tune): Tune {
  const problems = validateTune(t);
  if (problems.length) throw new TuneError(`Tune ${(isObj(t) && typeof t.id === 'string' && t.id) || '(no id)'}: ${problems.join('; ')}`);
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
  let key: string | undefined;
  let pickup: number | undefined;
  for (; i < tokens.length; i++) {
    const km = /^key=(\w+)$/.exec(tokens[i]!);
    const pm = /^pickup=(\d+(?:\.\d+)?)$/.exec(tokens[i]!);
    if (km) key = km[1];
    else if (pm) pickup = Number(pm[1]);
    else break;
  }
  const notes: TuneNote[] = [];
  const barsAt: number[] = []; // number of notes before each written bar line
  for (; i < tokens.length; i++) {
    const tok = tokens[i]!;
    if (tok === '|') {
      barsAt.push(notes.length);
      continue;
    }
    const nm = /^(R|[A-G](?:#|b)?-?\d)(s|e\.?|q\.?|h\.?|w)(~?)$/.exec(tok);
    if (!nm) throw new TuneError(`Tune ${id}: cannot read "${tok}" (expected e.g. E4q, F#4h., D4e.~, Rs)`);
    notes.push({ pitch: nm[1]!, beats: DURATION_SYMBOLS[nm[2]!]!, ...(nm[3] ? { tie: true } : {}) });
  }
  const tune: Tune = { id, clef, bpm: Number(bpmText), meter, ...(key !== undefined ? { key } : {}), ...(pickup !== undefined ? { pickup } : {}), notes, ...extra };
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
  const head = [t.clef, `${t.meter[0]}/${t.meter[1]}`, String(t.bpm), ...(t.key !== undefined ? [`key=${t.key}`] : []), ...(t.pickup !== undefined ? [`pickup=${t.pickup}`] : [])];
  const body: string[] = [];
  let at = 0;
  let barEnd = t.pickup ?? bar;
  for (const n of t.notes) {
    body.push(`${n.pitch}${SYMBOL_OF.get(n.beats)}${n.tie ? '~' : ''}`);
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

const pcOf = (m: number) => ((m % 12) + 12) % 12;
const rootPc = (root: string) => pcOf(midi(parseNote(`${root}4`)));
const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

/** Pitch classes of a chord (root first). */
export const chordPcs = (c: Pick<TuneChord, 'root' | 'quality'>): number[] => CHORD_INTERVALS[c.quality].map((i) => (rootPc(c.root) + i) % 12);

/** Beats within a bar where a chord tone should sound (the strong beats). */
function strongBeats(meter: readonly [number, number]): number[] {
  const bar = barBeats(meter);
  if (bar === 4) return [0, 2];
  if (meter[1] === 8 && bar === 3) return [0, 1.5];
  return [0];
}

/**
 * A simple accompaniment in the tune's key (C major if none) from I, IV, V and the minor ii and vi. One chord per
 * half bar in 4/4 (per bar otherwise; a pickup bar is one chord), merged when the same chord repeats. A chord is
 * scored by how much melody it holds (notes starting on a strong beat count triple; a strong-beat note that is NOT
 * a chord tone is penalised), with a small lean to I and a small cost for changing chord. The tune ends on I when
 * its last note belongs to I, otherwise on whatever fits. A malformed tune gets no chords.
 */
export function autoChords(t: Tune): TuneChord[] {
  if (validateTune(t).length) return [];
  const key = KEYS[t.key ?? 'C']!;
  const tonic = rootPc(key.chords[0]);
  const names = key.flats && !key.sharps ? FLAT_NAMES : SHARP_NAMES;
  const [one, four, five] = key.chords;
  const spec: { chord: Pick<TuneChord, 'root' | 'quality'>; lean: number }[] = [
    { chord: { root: one, quality: 'maj' }, lean: 0.6 },
    { chord: { root: five, quality: 'maj' }, lean: 0.2 },
    { chord: { root: four, quality: 'maj' }, lean: 0.1 },
    { chord: { root: names[(tonic + 9) % 12]!, quality: 'min' }, lean: 0 },
    { chord: { root: names[(tonic + 2) % 12]!, quality: 'min' }, lean: -0.1 },
  ];
  const cands = spec.map((c) => ({ ...c, pcs: chordPcs(c.chord) }));
  const bar = barBeats(t.meter);
  const total = tuneBeats(t);
  const barBounds: number[] = [0];
  for (let e = t.pickup ?? bar; e < total - 1e-9; e += bar) barBounds.push(e);
  barBounds.push(total);
  const bounds: number[] = [0];
  for (let b = 0; b + 1 < barBounds.length; b++) {
    const from = barBounds[b]!;
    const to = barBounds[b + 1]!;
    if (bar === 4 && to - from === 4) bounds.push(from + 2);
    bounds.push(to);
  }
  const starts = noteStarts(t);
  const shift = t.pickup !== undefined ? t.pickup - bar : 0; // where a full bar would have started
  const strong = strongBeats(t.meter);
  const isStrong = (beat: number) => strong.some((s) => Math.abs((((beat - shift) % bar) + bar) % bar - s) < 1e-9);
  const lastNote = [...t.notes].reverse().find((n) => !isRest(n))!;
  const lastPc = pcOf(midi(parseNote(lastNote.pitch)));
  const picks: number[] = [];
  for (let b = 0; b + 1 < bounds.length; b++) {
    const from = bounds[b]!;
    const to = bounds[b + 1]!;
    const scores = cands.map((c, k) => {
      let sc = c.lean + (b === 0 && k === 0 ? 0.5 : 0) - (b > 0 && picks[b - 1] !== k ? 0.4 : 0);
      t.notes.forEach((n, i) => {
        if (isRest(n)) return;
        const ov = Math.min(to, starts[i]! + n.beats) - Math.max(from, starts[i]!);
        if (ov <= 1e-9) return;
        const onsetStrong = starts[i]! >= from - 1e-9 && starts[i]! < to - 1e-9 && isStrong(starts[i]!);
        const inChord = c.pcs.includes(pcOf(midi(parseNote(n.pitch))));
        sc += inChord ? ov * (onsetStrong ? 3 : 1) : onsetStrong ? -2 * Math.min(ov, 1) : -0.2 * ov;
      });
      return sc;
    });
    let best = 0;
    scores.forEach((sc, k) => {
      if (sc > scores[best]! + 1e-9) best = k;
    });
    // End on I when the last note is in it, unless a strong-beat note in this last stretch clashes with I.
    const clashesI = t.notes.some((n, i) => !isRest(n) && starts[i]! >= from - 1e-9 && starts[i]! < to - 1e-9 && isStrong(starts[i]!) && !cands[0]!.pcs.includes(pcOf(midi(parseNote(n.pitch)))));
    if (b === bounds.length - 2 && cands[0]!.pcs.includes(lastPc) && !clashesI) best = 0;
    picks.push(best);
  }
  const out: TuneChord[] = [];
  picks.forEach((k, b) => {
    const beats = bounds[b + 1]! - bounds[b]!;
    const prev = out[out.length - 1];
    const c = cands[k]!.chord;
    if (prev && prev.root === c.root && prev.quality === c.quality) prev.beats += beats;
    else out.push({ root: c.root, quality: c.quality, beats });
  });
  return out;
}

/** A chord as played under a melody: a bass note and the upper notes, as MIDI numbers. */
export interface Voicing {
  bass: number;
  upper: number[];
}

/** Below this (C3), chord notes must be at least a perfect 4th apart: close thirds rumble on small speakers. */
export const MUDDY_BELOW = 48;
/** The lowest bass note (E2): lower is a rumble on an iPad speaker. */
export const BASS_FLOOR = 40;

/**
 * Open voicing under a melody whose lowest note is `lowestMelody`: the bass is the root (or the fifth when the
 * root would land on or above the melody), within 1.5 octaves under the melody and never below E2; the upper
 * notes (fifth, third, plus the seventh for dom7) climb from the bass, each at least a perfect 4th above the one
 * before while below C3. The bass never shares a pitch with an upper note.
 */
export function voiceChord(c: TuneChord, lowestMelody: number): Voicing {
  const pcs = chordPcs(c);
  const lo = Math.max(BASS_FLOOR, lowestMelody - 18);
  const up = (pc: number, from: number) => from + ((((pc - from) % 12) + 12) % 12);
  let bass = up(pcs[0]!, lo);
  if (bass >= lowestMelody) {
    const f = up(pcs[2]!, lo);
    bass = f < lowestMelody ? f : bass - 12 >= BASS_FLOOR ? bass - 12 : bass;
  }
  const upperPcs = c.quality === 'dom7' ? [pcs[2]!, pcs[1]!, pcs[3]!] : [pcs[2]!, pcs[1]!];
  // Sit the upper notes just under the melody; where that is not above the bass, go above the bass instead.
  const ceiling = lowestMelody - 2;
  const down = (pc: number) => ceiling - ((((ceiling - pc) % 12) + 12) % 12);
  const placed = upperPcs.map((pc) => (down(pc) >= bass + 3 ? down(pc) : up(pc, bass + 3))).sort((x, y) => x - y);
  const upper: number[] = [];
  let cur = bass;
  for (const m of placed) {
    if (m - cur < (cur < MUDDY_BELOW ? 5 : 3)) continue; // low and close: leave the note out
    upper.push(m);
    cur = m;
  }
  return { bass, upper };
}

export interface TuneEvents {
  events: NoteEvent[];
  /**
   * For each tune note, its index in `events` (the `i` that `onNote` reports), or -1 for a rest. A note tied
   * to the one before it shares that note's event (it is not played again).
   */
  noteIndex: number[];
  /** Why no events were made (the tune's validation problems); empty when fine. */
  errors: string[];
}

/**
 * Events for `Synth.playSequence`: the melody first (so melody events keep the tune's order), then the
 * accompaniment (chord notes plus a bass root) when asked and the tune has chords. A tied chain is ONE long
 * event. A malformed tune gives `errors` and no events (never throws).
 */
export function tuneEvents(t: Tune, opts: { accompaniment?: boolean } = {}): TuneEvents {
  const errors = validateTune(t);
  if (errors.length) return { events: [], noteIndex: [], errors };
  const events: NoteEvent[] = [];
  const noteIndex: number[] = [];
  const starts = noteStarts(t);
  let tiedInto = -1; // event index of a chain that the previous note tied into
  t.notes.forEach((n, i) => {
    if (isRest(n)) {
      noteIndex.push(-1);
      return;
    }
    if (tiedInto >= 0) {
      events[tiedInto]!.beats += n.beats;
      noteIndex.push(tiedInto);
    } else {
      noteIndex.push(events.length);
      events.push({ midi: midi(parseNote(n.pitch)), beat: starts[i]!, beats: n.beats, voice: 'melody', vel: 0.9 });
    }
    tiedInto = n.tie ? noteIndex[i]! : -1;
  });
  if (opts.accompaniment && t.chords) {
    let at = 0;
    const melody = events.filter((e) => e.voice === 'melody');
    const lowest = Math.min(...melody.map((e) => e.midi));
    for (const c of t.chords) {
      const v = voiceChord(c, lowest);
      // A note the melody starts on that very beat is not sounded twice (the melody already supplies it).
      const free = (m: number) => !melody.some((e) => e.midi === m && Math.abs(e.beat - at) < 1e-9);
      for (const x of v.upper) if (free(x)) events.push({ midi: x, beat: at, beats: c.beats, voice: 'chord', vel: 0.45 });
      if (free(v.bass)) events.push({ midi: v.bass, beat: at, beats: c.beats, voice: 'bass', vel: 0.6 });
      at += c.beats;
    }
  }
  return { events, noteIndex, errors: [] };
}
