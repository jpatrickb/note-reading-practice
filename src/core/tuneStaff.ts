// Turns a Tune (src/core/tune.ts) into what renderStaffSequence draws: every note AND rest as one event, with
// its value, dot, tie, the bar lines and the meter (so eighths and sixteenths beam by the beat). Pure: no DOM.

import { parseNote } from './music';
import type { NoteValue } from './staffLayout';
import { type Tune, barBeats, isRest, needsTap } from './tune';
import type { SequenceOptions, StaffEvent } from '../render/staffSequence';

const SHAPES: ReadonlyArray<readonly [number, NoteValue, boolean]> = [
  [0.25, 'sixteenth', false],
  [0.5, 'eighth', false],
  [0.75, 'eighth', true],
  [1, 'quarter', false],
  [1.5, 'quarter', true],
  [2, 'half', false],
  [3, 'half', true],
  [4, 'whole', false],
];

/** The note value and dot that draw a length in beats (the lengths the tune format allows); a quarter if it is none of them. */
export function shapeOf(beats: number): { value: NoteValue; dotted: boolean } {
  const s = SHAPES.find(([b]) => Math.abs(b - beats) < 1e-9);
  return s ? { value: s[1], dotted: s[2] } : { value: 'quarter', dotted: false };
}

export interface TuneStaff {
  /** One event per tune note, rests included (so event index = tune note index). */
  events: StaffEvent[];
  /** The event index of each note that is played by a tap (not a rest, not tied into), in order. */
  taps: number[];
  /** For each event, the index (into `taps`) of the tap that sounds it: a tied-into note belongs to its chain's first note; -1 for a rest. */
  tapOf: number[];
  options: Required<Pick<SequenceOptions, 'beats' | 'dotted' | 'ties' | 'bars' | 'meter'>> & Pick<SequenceOptions, 'pickup'>;
}

export function tuneStaff(t: Tune): TuneStaff {
  const events: StaffEvent[] = [];
  const beats: NoteValue[] = [];
  const dotted: boolean[] = [];
  const ties: boolean[] = [];
  const bars: number[] = [];
  const taps: number[] = [];
  const tapOf: number[] = [];
  const bar = barBeats(t.meter);
  let at = 0;
  let end = t.pickup ?? bar;
  t.notes.forEach((n, i) => {
    const shape = shapeOf(n.beats);
    events.push(isRest(n) ? { rest: true } : parseNote(n.pitch));
    beats.push(shape.value);
    dotted.push(shape.dotted);
    ties.push(!!n.tie && !isRest(n));
    if (needsTap(t, i)) taps.push(i);
    tapOf.push(isRest(n) ? -1 : taps.length - 1);
    at += n.beats;
    if (Math.abs(at - end) < 1e-9) {
      end += bar;
      if (i < t.notes.length - 1) bars.push(i);
    }
  });
  return { events, taps, tapOf, options: { beats, dotted, ties, bars, meter: t.meter, ...(t.pickup ? { pickup: t.pickup } : {}) } };
}
