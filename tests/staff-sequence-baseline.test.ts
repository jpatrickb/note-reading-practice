// @vitest-environment jsdom
// Snapshot of the staff sequence output for the durations every mode uses today (whole, half, quarter,
// chords, key signatures, answer states, dim, labels). Captured BEFORE the engraving work for #128:
// the new eighth/sixteenth/dot/rest/tie drawing must leave all of this byte-identical.
import { describe, expect, it } from 'vitest';
import { parseNote } from '../src/core/music';
import type { NoteValue } from '../src/core/staffLayout';
import { renderStaffSequence } from '../src/render/staffSequence';

const N = (...ids: string[]) => ids.map(parseNote);
const Q = (n: number): NoteValue[] => Array(n).fill('quarter');

const CASES: Record<string, () => SVGSVGElement> = {
  'word decoder: whole notes with labels and states': () =>
    renderStaffSequence(N('C4', 'A3', 'G4', 'B4'), 'treble', {
      cursor: 1,
      states: ['right', undefined, 'wrong', 'reveal'],
      labels: ['C', undefined, 'G', 'B'],
    }),
  'step or skip: two notes, narrow': () => renderStaffSequence(N('E4', 'G4'), 'treble', { maxWidth: 260 }),
  'bass clef whole notes with ledger lines': () => renderStaffSequence(N('C2', 'E2', 'A3', 'C4', 'D4'), 'bass', {}),
  'treble ledger lines both sides': () => renderStaffSequence(N('A3', 'C4', 'C6', 'A5', 'E4'), 'treble', { beats: Q(5) }),
  'melody boss: stems, bars, spacing': () =>
    renderStaffSequence(N('E4', 'F4', 'G4', 'G4', 'F4', 'E4', 'D4', 'C4'), 'treble', {
      beats: ['quarter', 'quarter', 'half', 'quarter', 'quarter', 'half', 'quarter', 'whole'],
      bars: [2, 5],
      spacing: 1.3,
      maxWidth: 900,
      cursor: 3,
    }),
  'songs: scrolling with minScale and dim': () =>
    renderStaffSequence(N('D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5', 'D5', 'E5', 'F5', 'G5', 'A5'), 'treble', {
      beats: [...Q(8), 'half', 'half', 'half', 'whole'],
      bars: [3, 7, 9],
      minScale: 1.2,
      dim: [true, true, false, false, false, false, false, false, false, false, false, true],
    }),
  'bass stems up and down': () =>
    renderStaffSequence(N('G2', 'B2', 'D3', 'F3', 'A3', 'C4'), 'bass', { beats: ['half', ...Q(5)], bars: [2] }),
  'chords with seconds and accidentals': () =>
    renderStaffSequence([N('C4', 'E4', 'G4'), N('D4', 'E4'), N('F#4', 'A4', 'Cb5'.replace('Cb', 'C'))], 'treble', { beats: ['quarter', 'half', 'quarter'] }),
  'accidentals': () => renderStaffSequence(N('F#4', 'Bb4', 'C#5', 'Eb4'), 'treble', { beats: Q(4) }),
  'key signature': () => renderStaffSequence(N('G4', 'A4', 'B4', 'C5'), 'treble', { beats: Q(4), keySignature: 2 }),
  'key signature slot': () => renderStaffSequence(N('G4', 'A4'), 'treble', { keySignatureSlot: 2 }),
  'compose pieces: tied halves and quarters': () =>
    renderStaffSequence(N('C4', 'C4', 'C4', 'D4'), 'treble', { beats: ['half', 'quarter', 'quarter', 'whole'], bars: [2] }),
};

describe('baseline staff sequence output (whole/half/quarter)', () => {
  it.each(Object.keys(CASES))('%s', (name) => {
    expect(CASES[name]!().outerHTML).toMatchSnapshot();
  });
  it('is stable across two renders', () => {
    const a = CASES['melody boss: stems, bars, spacing']!().outerHTML;
    expect(CASES['melody boss: stems, bars, spacing']!().outerHTML).toBe(a);
  });
});
