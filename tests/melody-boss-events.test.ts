// The full event list of every Melody Boss phrase: melody exact, accompaniment in its chord and in a sane range.
import { describe, expect, it } from 'vitest';
import { MELODY_ITEMS } from '../src/core/melodyBoss';
import { midi, parseNote } from '../src/core/music';
import { type Tune, autoChords, chordMidis, tuneEvents } from '../src/core/tune';

const withChords = (t: Tune): Tune => ({ ...t, chords: autoChords(t) });

describe('Melody Boss playback events', () => {
  for (const clef of ['treble', 'bass'] as const) {
    const items = MELODY_ITEMS.filter((i) => i.phrase.clef === clef);
    it(`has ${clef} phrases`, () => expect(items.length).toBeGreaterThan(5));
    for (const item of items) {
      it(`${item.id}: melody exact, accompaniment in its chord and in range`, () => {
        const t = withChords(item.phrase);
        const plain = tuneEvents(t).events;
        const full = tuneEvents(t, { accompaniment: true }).events;
        const want = item.pitches.map((p) => midi(parseNote(p)));
        expect(full.filter((e) => e.voice === 'melody').map((e) => e.midi)).toEqual(want);
        expect(plain.every((e) => e.voice === 'melody')).toBe(true);
        expect(full.slice(0, plain.length)).toEqual(plain);
        const lowest = Math.min(...want);
        let at = 0;
        let accomp = 0;
        for (const c of t.chords!) {
          const inBar = full.filter((e) => e.voice !== 'melody' && Math.abs(e.beat - at) < 1e-9);
          const chord = chordMidis(c, t.clef, lowest);
          const pcs = new Set(chord.map((m) => m % 12));
          expect(inBar.length).toBe(chord.length + 1);
          expect(inBar.filter((e) => e.voice === 'bass')).toHaveLength(1);
          for (const e of inBar) {
            expect(pcs.has(e.midi % 12), `${item.id} ${c.root}: ${e.midi}`).toBe(true);
            expect(e.beats).toBe(c.beats);
            expect(e.midi, `${item.id}: too low`).toBeGreaterThanOrEqual(Math.max(lowest - 18, 36));
          }
          accomp += inBar.length;
          at += c.beats;
        }
        expect(full.length).toBe(plain.length + accomp); // nothing plays that is not in the plan
      });
    }
  }

  it('a D chord (V of G) puts the bass on D3, not the old rumbling D2', () => {
    const t: Tune = { id: 'x', clef: 'treble', bpm: 80, meter: [4, 4], key: 'G', notes: [{ pitch: 'A3', beats: 4 }], chords: [{ root: 'D', quality: 'maj', beats: 4 }] };
    expect(tuneEvents(t, { accompaniment: true }).events.find((e) => e.voice === 'bass')!.midi).toBe(50);
  });
});
