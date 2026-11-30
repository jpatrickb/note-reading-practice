// Turns a Tune (src/core/tune.ts) into what renderStaffSequence draws: every note AND rest as one event, with
// its value, dot, tie, the bar lines and the meter (so eighths and sixteenths beam by the beat). Pure: no DOM.

import { parseNote } from '../core/music';
import type { NoteValue } from '../core/staffLayout';
import { type Tune, barBeats, isRest } from '../core/tune';
import type { SequenceOptions, StaffEvent } from './staffSequence';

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
  events: StaffEvent[];
  options: Required<Pick<SequenceOptions, 'beats' | 'dotted' | 'ties' | 'bars' | 'meter'>> & Pick<SequenceOptions, 'pickup'>;
}

export function tuneStaff(t: Tune): TuneStaff {
  const events: StaffEvent[] = [];
  const beats: NoteValue[] = [];
  const dotted: boolean[] = [];
  const ties: boolean[] = [];
  const bars: number[] = [];
  const bar = barBeats(t.meter);
  let at = 0;
  let end = t.pickup ?? bar;
  t.notes.forEach((n, i) => {
    const shape = shapeOf(n.beats);
    events.push(isRest(n) ? { rest: true } : parseNote(n.pitch));
    beats.push(shape.value);
    dotted.push(shape.dotted);
    ties.push(!!n.tie && !isRest(n));
    at += n.beats;
    if (Math.abs(at - end) < 1e-9) {
      end += bar;
      if (i < t.notes.length - 1) bars.push(i);
    }
  });
  return { events, options: { beats, dotted, ties, bars, meter: t.meter, ...(t.pickup ? { pickup: t.pickup } : {}) } };
}
