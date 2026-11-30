// The tune format: parsing, validation (clef range, spellings, bars), accompaniment and playback events.

import { describe, expect, it } from 'vitest';
import {
  type Tune,
  TuneError,
  autoChords,
  barBeats,
  voiceChord,
  formatTune,
  noteStarts,
  parseTune,
  pitchProblem,
  tuneBeats,
  tuneEvents,
  validateTune,
} from '../src/core/tune';

const ode = 'treble 4/4 96 E4q E4q F4q G4q | G4q F4q E4q D4q | C4q C4q D4q E4q | E4q. D4e D4h';

describe('parseTune / formatTune', () => {
  it('reads the text form: header, notes, durations, optional bar lines', () => {
    const t = parseTune('ode', ode, { title: 'Ode to Joy', credit: { source: 'Beethoven', license: 'public-domain' } });
    expect(t).toMatchObject({ id: 'ode', clef: 'treble', bpm: 96, meter: [4, 4], title: 'Ode to Joy' });
    expect(t.notes[12]).toEqual({ pitch: 'E4', beats: 1.5 });
    expect(t.notes[13]).toEqual({ pitch: 'D4', beats: 0.5 });
    expect(tuneBeats(t)).toBe(16);
    expect(parseTune('x', 'treble 4/4 80 E4q F4q G4h').notes).toHaveLength(3);
  });

  it('round-trips through formatTune, with bar lines', () => {
    const t = parseTune('ode', ode);
    expect(formatTune(t)).toBe(ode);
    expect(parseTune('ode', formatTune(t)).notes).toEqual(t.notes);
  });

  it('supports 3/4, accidentals, rests and a pickup bar', () => {
    const t = parseTune('p', 'treble 3/4 90 pickup=1 D4q | G4h. | F#4q Rq A4q | G4h.');
    expect(t.pickup).toBe(1);
    expect(barBeats(t.meter)).toBe(3);
    expect(noteStarts(t)).toEqual([0, 1, 4, 5, 6, 7]);
    expect(formatTune(t)).toBe('treble 3/4 90 pickup=1 D4q | G4h. | F#4q Rq A4q | G4h.');
    expect(parseTune('b', 'treble 6/8 80 E4q. F4q. | G4h.').meter).toEqual([6, 8]);
  });

  it('a pickup tune may end a pickup short', () => {
    expect(validateTune(parseTune('c', 'treble 4/4 100 pickup=1 G4q | C5h C5q C5q | B4q A4h.'))).toEqual([]);
  });

  it('rejects bad text with a clear TuneError', () => {
    expect(() => parseTune('x', 'alto 4/4 80 E4q')).toThrow(TuneError);
    expect(() => parseTune('x', 'treble 4/4 80 E4x F4q')).toThrow(/cannot read "E4x"/);
    expect(() => parseTune('x', 'treble 4/4 80 E4q F4q | G4h')).toThrow(/bar line is in the wrong place/);
    expect(() => parseTune('x', 'treble 4/4 80 | E4w')).toThrow(/bar line/);
    expect(() => parseTune('x', 'treble 4/4 80 E4q F4q G4q')).toThrow(/end at the end of a bar/);
  });
});

describe('validateTune', () => {
  const base: Tune = { id: 't', clef: 'treble', bpm: 80, meter: [4, 4], notes: [{ pitch: 'E4', beats: 2 }, { pitch: 'G4', beats: 2 }] };

  it('accepts a good tune and reports problems without throwing', () => {
    expect(validateTune(base)).toEqual([]);
    expect(validateTune({ ...base, id: '' })).toContain('missing id');
    expect(validateTune({ ...base, bpm: 5 })[0]).toMatch(/bpm/);
    expect(validateTune({ ...base, meter: [4, 3] })[0]).toMatch(/meter/);
    expect(validateTune({ ...base, notes: [] })).toContain('a tune needs at least one note');
    expect(validateTune({ ...base, notes: [{ pitch: 'R', beats: 4 }] })).toContain('a tune needs at least one pitched note');
    expect(validateTune({ ...base, pickup: 4 })).toContain('pickup must be shorter than a bar');
  });

  it('keeps notes inside the clef range', () => {
    expect(pitchProblem('A3', 'treble')).toBeNull();
    expect(pitchProblem('C6', 'treble')).toBeNull();
    expect(pitchProblem('G3', 'treble')).toMatch(/outside the treble range/);
    expect(pitchProblem('D6', 'treble')).toMatch(/outside/);
    expect(pitchProblem('C2', 'bass')).toBeNull();
    expect(pitchProblem('E4', 'bass')).toBeNull();
    expect(pitchProblem('F4', 'bass')).toMatch(/outside the bass range/);
  });

  it('rejects impossible and awkward spellings', () => {
    for (const bad of ['H4', 'E', '4E', 'C###4', 'e4', 'E 4']) expect(pitchProblem(bad, 'treble'), bad).toMatch(/not a note/);
    for (const bad of ['F##4', 'Bbb4']) expect(pitchProblem(bad, 'treble'), bad).toMatch(/double/);
    for (const bad of ['E#4', 'B#4', 'Fb4', 'Cb5']) expect(pitchProblem(bad, 'treble'), bad).toMatch(/awkward/);
    for (const ok of ['F#4', 'Bb4', 'C#5', 'Eb5']) expect(pitchProblem(ok, 'treble'), ok).toBeNull();
  });

  it('checks durations and bars: no note across a bar line, the tune ends on one', () => {
    expect(validateTune({ ...base, notes: [{ pitch: 'E4', beats: 0.3 }, { pitch: 'G4', beats: 3.7 }] })[0]).toMatch(/0.3 beats/);
    expect(validateTune({ ...base, notes: [{ pitch: 'E4', beats: 3 }, { pitch: 'G4', beats: 2 }, { pitch: 'A4', beats: 3 }] })).toContain('note 2 crosses a bar line (tie two notes instead)');
    expect(validateTune({ ...base, notes: [{ pitch: 'E4', beats: 3 }] })).toContain('the tune must end at the end of a bar');
  });

  it('checks chords cover the melody exactly, with real roots', () => {
    const chords = [{ root: 'C', quality: 'maj' as const, beats: 4 }];
    expect(validateTune({ ...base, chords })).toEqual([]);
    expect(validateTune({ ...base, chords: [{ ...chords[0]!, beats: 3 }] })).toContain('chords must cover exactly the length of the melody');
    expect(validateTune({ ...base, chords: [{ ...chords[0]!, root: 'H' }] })[0]).toMatch(/not a root/);
    expect(validateTune({ ...base, credit: { source: 'x', license: 'copyright' as never } })).toContain('credit needs a source and a license of original or public-domain');
  });
});

describe('accompaniment and playback events', () => {
  it('autoChords: I/IV/V/ii/vi per half bar that fits the melody; strong-beat clashes avoided', () => {
    const t = parseTune('ode', ode);
    const chords = autoChords(t);
    expect(chords.reduce((a, c) => a + c.beats, 0)).toBe(16);
    expect(chords[0]!.root).toBe('C');
    expect(chords.at(-1)!.root).toBe('G'); // Ode ends on D (not in I), so on the V that holds it
    expect(validateTune({ ...t, chords })).toEqual([]);
    const names = (s: string) => autoChords(parseTune('x', s)).map((c) => c.root + (c.quality === 'min' ? 'm' : ''));
    expect(names('treble 4/4 80 E4q F4q A4q G4q')).toEqual(['C', 'F']); // A on beat 3 is not a C tone
    expect(names('bass 4/4 80 D3q F3q D3q A3q')).toEqual(['Dm']);
    expect(names('treble 4/4 80 E4w | F4q A4q C5q A4q | E4w')).toContain('F');
  });

  it('autoChords covers a pickup tune exactly', () => {
    const t = parseTune('p', 'treble 3/4 90 pickup=1 D4q | G4h. | G4h.');
    expect(autoChords(t).reduce((a, c) => a + c.beats, 0)).toBe(7);
  });

  it('voiceChord: bass below an open chord, a fifth apart, nothing under E2, nothing close below C3', () => {
    const v = voiceChord({ root: 'C', quality: 'maj', beats: 4 }, 64);
    expect(v).toEqual({ bass: 48, upper: [52, 55] });
    const d = voiceChord({ root: 'D', quality: 'min', beats: 4 }, 50); // bass clef: the root D2 would rumble; use the fifth
    expect(d.bass).toBe(45);
    expect(d.bass).toBeGreaterThanOrEqual(40);
  });

  it('tuneEvents: melody first in order, rests skipped, accompaniment on request', () => {
    const t = parseTune('r', 'treble 4/4 80 E4q Rq G4h');
    const withChords = { ...t, chords: autoChords(t) };
    const plain = tuneEvents(withChords);
    expect(plain.events.map((e) => [e.midi, e.beat, e.beats, e.voice])).toEqual([[64, 0, 1, 'melody'], [67, 2, 2, 'melody']]);
    expect(plain.noteIndex).toEqual([0, -1, 1]);
    const full = tuneEvents(withChords, { accompaniment: true });
    expect(full.events.slice(0, 2)).toEqual(plain.events);
    expect(full.events.filter((e) => e.voice === 'chord')).toHaveLength(2);
    expect(full.events.filter((e) => e.voice === 'bass')).toHaveLength(1);
    expect(tuneEvents(t, { accompaniment: true }).events).toHaveLength(2); // no chords, nothing extra
  });
});
