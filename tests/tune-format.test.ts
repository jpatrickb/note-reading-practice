// Tune format additions for songs (#51) and compose (#53): 16ths, dotted eighths, ties, key signatures, more
// chord qualities, and "never throws" on malformed data.

import { describe, expect, it } from 'vitest';
import { type Tune, autoChords, chordMidis, formatTune, parseTune, tuneBeats, tuneEvents, validateTune } from '../src/core/tune';

describe('short notes and dotted eighths', () => {
  it('reads and writes 16ths (s) and dotted eighths (e.)', () => {
    const t = parseTune('d', 'treble 4/4 80 G4e. A4s B4q C5h');
    expect(t.notes.map((n) => n.beats)).toEqual([0.75, 0.25, 1, 2]);
    expect(tuneBeats(t)).toBe(4);
    expect(formatTune(t)).toBe('treble 4/4 80 G4e. A4s B4q C5h');
    expect(validateTune(parseTune('s', 'treble 2/4 80 C5s D5s E5s F5s G5q'))).toEqual([]);
  });
});

describe('ties', () => {
  it('a tie joins the same pitch, may cross a bar line, and plays as one long note', () => {
    const t = parseTune('t', 'treble 4/4 90 E4h G4q C5q~ | C5h D4h');
    expect(t.notes[2]).toEqual({ pitch: 'C5', beats: 1, tie: true });
    expect(formatTune(t)).toBe('treble 4/4 90 E4h G4q C5q~ | C5h D4h');
    const { events, noteIndex, errors } = tuneEvents(t);
    expect(errors).toEqual([]);
    expect(events).toHaveLength(4);
    expect(events[2]).toMatchObject({ beat: 3, beats: 3 }); // C5: 1 + 2 beats
    expect(noteIndex).toEqual([0, 1, 2, 2, 3]);
    const chain = parseTune('c', 'treble 4/4 90 C5q~ C5q~ C5h');
    expect(tuneEvents(chain).events).toEqual([expect.objectContaining({ beat: 0, beats: 4 })]);
  });

  it('rejects a tie to a different pitch, to nothing, or on a rest; a note still may not cross a bar line', () => {
    expect(() => parseTune('x', 'treble 4/4 80 C5h~ D5h')).toThrow(/same pitch/);
    expect(() => parseTune('x', 'treble 4/4 80 C5h D5h~')).toThrow(/tied to nothing/);
    expect(() => parseTune('x', 'treble 4/4 80 C5h Rh~ D5w')).toThrow(/rest cannot be tied/);
    expect(() => parseTune('x', 'treble 4/4 80 C5h D5h. E5q')).toThrow(/crosses a bar line \(tie two notes instead\)/);
  });
});

describe('key signatures', () => {
  it('accepts a key and checks spellings against it', () => {
    const g = parseTune('g', 'treble 4/4 100 key=G G4q A4q B4q F#4q | G4w');
    expect(g.key).toBe('G');
    expect(formatTune(g)).toBe('treble 4/4 100 key=G G4q A4q B4q F#4q | G4w');
    expect(() => parseTune('x', 'treble 4/4 100 key=G G4q Gb4q B4h')).toThrow(/written as sharps/);
    expect(() => parseTune('x', 'treble 4/4 100 key=F F4q F#4q A4h')).toThrow(/written as flats/);
    expect(parseTune('f', 'treble 4/4 100 key=F F4q Bb4q C5h').key).toBe('F');
    expect(validateTune({ ...g, key: 'H' })[0]).toMatch(/key must be one of/);
    expect(validateTune({ ...g, key: '__proto__' })[0]).toMatch(/key must be one of/);
  });

  it('autoChords follows the key (I, IV, V of G are G, C, D)', () => {
    const t = parseTune('g', 'treble 4/4 100 key=G G4q B4q D5q B4q | C5q E5q G5q E5q | D5q F#5q A5q F#5q | G4w');
    expect(autoChords(t).map((c) => c.root)).toEqual(['G', 'C', 'D', 'G']);
    expect(validateTune({ ...t, chords: autoChords(t) })).toEqual([]);
  });
});

describe('chord qualities', () => {
  it('knows maj, min, dim and dom7', () => {
    expect(chordMidis({ root: 'C', quality: 'dim', beats: 1 }, 'treble')).toEqual([48, 51, 54]);
    expect(chordMidis({ root: 'G', quality: 'dom7', beats: 1 }, 'treble')).toEqual([55, 59, 62, 65]);
    const t = parseTune('c', 'treble 4/4 80 C5w');
    for (const quality of ['maj', 'min', 'dim', 'dom7'] as const) expect(validateTune({ ...t, chords: [{ root: 'D', quality, beats: 4 }] })).toEqual([]);
    expect(validateTune({ ...t, chords: [{ root: 'D', quality: 'sus4' as never, beats: 4 }] })[0]).toMatch(/quality must be/);
    // a 4-note chord plays 4 chord events plus the bass
    expect(tuneEvents({ ...t, chords: [{ root: 'G', quality: 'dom7', beats: 4 }] }, { accompaniment: true }).events).toHaveLength(1 + 4 + 1);
  });
});

describe('never throws on malformed data', () => {
  const good: Tune = { id: 't', clef: 'treble', bpm: 80, meter: [4, 4], notes: [{ pitch: 'E4', beats: 2 }, { pitch: 'G4', beats: 2 }] };
  const bad: unknown[] = [
    null,
    undefined,
    42,
    'tune',
    [],
    {},
    { ...good, meter: undefined },
    { ...good, meter: [4] },
    { ...good, meter: 'x' },
    { ...good, notes: undefined },
    { ...good, notes: null },
    { ...good, notes: 'E4' },
    { ...good, notes: [null] },
    { ...good, notes: [{}] },
    { ...good, notes: [{ pitch: 5, beats: 4 }] },
    { ...good, notes: [{ pitch: 'E4', beats: 'long' }] },
    { ...good, notes: [{ pitch: 'Z9', beats: 4 }] },
    { ...good, notes: [{ pitch: 'E4', beats: NaN }] },
    { ...good, notes: [{ pitch: 'E4', beats: Infinity }] },
    { ...good, bpm: 'fast' },
    { ...good, clef: 'alto' },
    { ...good, key: 7 },
    { ...good, pickup: 'x' },
    { ...good, chords: 'C' },
    { ...good, chords: [null] },
    { ...good, chords: [{ root: 'H', quality: 'maj', beats: 4 }] },
    { ...good, chords: [{ root: 'C', quality: 'maj', beats: 'x' }] },
    { ...good, credit: 'me' },
    { ...good, notes: [{ pitch: 'E4', beats: 4, tie: 'yes' }] },
  ];

  it('validateTune, tuneEvents and autoChords return problems instead of throwing', () => {
    for (const [i, t] of bad.entries()) {
      expect(() => validateTune(t as Tune), `validate #${i}`).not.toThrow();
      expect(validateTune(t as Tune).length, `problems #${i}`).toBeGreaterThan(0);
      expect(() => tuneEvents(t as Tune, { accompaniment: true }), `events #${i}`).not.toThrow();
      const r = tuneEvents(t as Tune, { accompaniment: true });
      expect(r.events, `events #${i}`).toEqual([]);
      expect(r.errors.length, `errors #${i}`).toBeGreaterThan(0);
      expect(() => autoChords(t as Tune), `chords #${i}`).not.toThrow();
      expect(autoChords(t as Tune), `chords #${i}`).toEqual([]);
    }
  });

  it('survives random garbage fields', () => {
    const junk: unknown[] = [null, undefined, NaN, -1, 0, 1e9, '', 'x', 'C#9', [], {}, [[]], true];
    const fields = ['id', 'clef', 'bpm', 'meter', 'key', 'pickup', 'notes', 'chords', 'credit'];
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let n = 0; n < 400; n++) {
      const t: Record<string, unknown> = { ...good };
      for (const f of fields) if (next() < 0.25) t[f] = junk[Math.floor(next() * junk.length)];
      expect(() => validateTune(t as unknown as Tune)).not.toThrow();
      expect(() => tuneEvents(t as unknown as Tune, { accompaniment: true })).not.toThrow();
    }
  });

  it('good tunes still come through clean', () => {
    expect(validateTune(good)).toEqual([]);
    expect(tuneEvents(good).errors).toEqual([]);
    expect(Object.hasOwn(tuneEvents(good), 'noteIndex')).toBe(true);
  });
});
