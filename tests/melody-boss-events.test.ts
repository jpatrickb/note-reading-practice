// The full event list of every Melody Boss phrase, checked as MUSIC, not against its own plan:
// the melody is exact, strong-beat melody notes agree with the harmony, the voicing is open and not muddy,
// and nothing doubles or plays that is not meant to.
import { describe, expect, it } from 'vitest';
import { ALL_PHRASES } from '../src/core/phrases';
import { diatonic, midi, parseNote } from '../src/core/music';
import { type Tune, MUDDY_BELOW, autoChords, chordPcs, parseTune, tuneEvents, validateTune } from '../src/core/tune';

const pc = (m: number) => ((m % 12) + 12) % 12;

describe('Melody Boss playback events', () => {
  for (const item of ALL_PHRASES) {
    it(`${item.id}: melody exact; strong beats fit; voicing open; no doubles`, () => {
      const t = item;
      expect(validateTune(t)).toEqual([]);
      const plain = tuneEvents(t).events;
      const full = tuneEvents(t, { accompaniment: true }).events;
      const want = item.notes.filter((n) => n.pitch !== 'R').map((n) => midi(parseNote(n.pitch)));
      expect(full.filter((e) => e.voice === 'melody').map((e) => e.midi)).toEqual(want);
      expect(plain.every((e) => e.voice === 'melody')).toBe(true);
      expect(full.slice(0, plain.length)).toEqual(plain);
      expect(plain).toHaveLength(want.length);

      // nothing doubled: no (midi, beat) twice
      const keys = full.map((e) => `${e.midi}@${e.beat}`);
      expect(new Set(keys).size).toBe(keys.length);

      const lowest = Math.min(...want);
      let at = 0;
      const chordAt = (beat: number) => {
        let s = 0;
        for (const c of t.chords!) {
          if (beat < s + c.beats - 1e-9) return c;
          s += c.beats;
        }
        throw new Error('no chord');
      };
      // strong beats (0 and 2 in 4/4): the melody note is a chord tone or a stepwise (passing/neighbour) note
      let starts = 0;
      t.notes.forEach((n, i) => {
        const beat = starts;
        starts += n.beats;
        if (n.pitch === 'R' || ![0, 2].includes(beat % 4)) return;
        const m = midi(parseNote(n.pitch));
        if (chordPcs(chordAt(beat)).includes(pc(m))) return;
        const step = (j: number) => Math.abs(diatonic(parseNote(t.notes[j]!.pitch)) - diatonic(parseNote(n.pitch))) === 1;
        const passing = i > 0 && i + 1 < t.notes.length && t.notes[i - 1]!.pitch !== 'R' && t.notes[i + 1]!.pitch !== 'R' && step(i - 1) && step(i + 1);
        expect(passing, `${item.id}: strong-beat ${n.pitch} at beat ${beat} clashes with ${chordAt(beat).root}`).toBe(true);
      });

      // accompaniment: each bar's notes are in its chord, bass is below the chord, open when low, in range
      for (const c of t.chords!) {
        const here = full.filter((e) => e.voice !== 'melody' && Math.abs(e.beat - at) < 1e-9);
        const pcs = chordPcs(c);
        const bass = here.filter((e) => e.voice === 'bass');
        expect(bass.length).toBeLessThanOrEqual(1);
        const sorted = here.map((e) => e.midi).sort((a, b) => a - b);
        for (const e of here) {
          expect(pcs.includes(pc(e.midi)), `${item.id} ${c.root}: ${e.midi}`).toBe(true);
          expect(e.beats).toBe(c.beats);
          expect(e.midi, `${item.id}: too low`).toBeGreaterThanOrEqual(Math.max(lowest - 18, 40));
        }
        for (let i = 1; i < sorted.length; i++) {
          if (sorted[i - 1]! < MUDDY_BELOW) expect(sorted[i]! - sorted[i - 1]!, `${item.id}: close notes below C3`).toBeGreaterThanOrEqual(5);
        }
        if (bass.length) expect(bass[0]!.midi).toBe(sorted[0]); // the bass is the lowest note
        at += c.beats;
      }
    });
  }

  it('the phrases use more than one chord overall, and clashing melodies get a fitting chord', () => {
    const multi = ALL_PHRASES.filter((p) => p.chords!.length > 1).length;
    expect(multi).toBeGreaterThan(10);
    const chordsOf = (clef: string, body: string) => autoChords(parseTune('x', `${clef} 4/4 80 ${body}`)).map((c) => c.root + (c.quality === 'min' ? 'm' : ''));
    expect(chordsOf('treble', 'E4q F4q A4q G4q')).not.toEqual(['C']); // A on beat 3 clashes with a lone C
    expect(chordsOf('bass', 'D3q F3q D3q A3q')).toEqual(['Dm']);
  });

  it('keeps a keyed tune in its key, with minor ii/vi available', () => {
    const t: Tune = parseTune('k', 'treble 4/4 80 key=F C4q F4q G4q A4q | Bb4q A4q F4q C4q | F4w');
    const roots = autoChords(t).map((c) => c.root);
    for (const r of roots) expect(['F', 'Bb', 'C', 'D', 'G']).toContain(r);
  });
});
