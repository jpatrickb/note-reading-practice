// @vitest-environment jsdom
// Songs, play-along and Melody Boss with a made-up tune that uses everything the staff can now draw: a pickup,
// eighths, sixteenths, dotted notes, rests and a tie. Rests and tied-into notes need no tap; the cursor, colours,
// dimming and lines all follow the staff events (one per tune note).
import { describe, expect, it, vi } from 'vitest';
import type { Synth } from '../src/audio/synth';
import type { MelodyItem } from '../src/core/melodyBoss';
import { startPlay, tap } from '../src/core/melodyPlay';
import { type Song, noteOfEvent, songStaff } from '../src/core/songs';
import { atLineEnd, isClean, isSongOver, nextLine, phrasesOf, progressText, startSongPlay, tapSong } from '../src/core/songPlay';
import { beamGroups } from '../src/core/staffLayout';
import { pitchesOf, parseTune } from '../src/core/tune';
import { renderStaffSequence, mountStaffSequence } from '../src/render/staffSequence';
import { createPlayAlong } from '../src/ui/songPlay';
import { staffOf } from '../src/ui/melodyBoss';

// staff events: 0 D4e | 1 G4q. 2 A4e 3 B4q 4 Rq | 5 B4h~ 6 B4q(tied) 7 C5e 8 D5e | 9 E5e. 10 D5s 11 C5e. 12 B4s 13 G4h | 14 C5w
const TEXT = 'treble 4/4 100 pickup=0.5 D4e | G4q. A4e B4q Rq | B4h~ B4q C5e D5e | E5e. D5s C5e. B4s G4h | C5w';
const song = { ...parseTune('made-up', TEXT), title: 'Made up', credit: { source: 'Original', license: 'original' } } as unknown as Song;
const TAPS = [0, 1, 2, 3, 5, 7, 8, 9, 10, 11, 12, 13, 14];

describe('a tune with a pickup, eighths, dots, a rest and a tie', () => {
  it('draws one event per tune note and knows which ones are tapped', () => {
    const s = songStaff(song);
    expect(s.events).toHaveLength(15);
    expect(s.events[4]).toEqual({ rest: true });
    expect(s.taps).toEqual(TAPS);
    expect(s.tapOf[4]).toBe(-1); // the rest
    expect(s.tapOf[6]).toBe(s.tapOf[5]); // the tied-into note belongs to the note that sounds it
    expect(s.options.bars).toEqual([0, 4, 8, 13]);
    expect(s.options.pickup).toBe(0.5);
    expect(s.options.ties[5]).toBe(true);
    expect(s.options.dotted.filter(Boolean)).toHaveLength(3);
  });

  it('the notes to play leave out the rest and the tied-into note', () => {
    expect(pitchesOf(song)).toEqual(['D4', 'G4', 'A4', 'B4', 'B4', 'C5', 'D5', 'E5', 'D5', 'C5', 'B4', 'G4', 'C5']);
    expect(startSongPlay(song).staffIndex).toEqual(TAPS);
  });

  it('the staff draws beams by the beat, with the pickup counted', () => {
    const { events, options } = songStaff(song);
    const svg = renderStaffSequence(events, 'treble', options);
    const beamed = (i: number) => svg.querySelector(`g[data-index="${i}"] polygon.staff-seq__beam`) !== null;
    expect(beamed(0)).toBe(false); // the pickup eighth stands alone
    expect([7, 8].map(beamed)).toEqual([true, true]); // C5e D5e share beat 4
    expect([9, 10, 11, 12].map(beamed)).toEqual([true, true, true, true]); // dotted eighth + sixteenth, twice
    expect(svg.querySelectorAll('path.staff-seq__tie')).toHaveLength(1);
    expect(svg.querySelector('g[data-index="4"]')!.hasAttribute('data-rest')).toBe(true);
  });

  it('lines are whole bars of played notes; none is only rests; they cover every tap once', () => {
    const lines = phrasesOf(song);
    expect(lines[0]!.from).toBe(0);
    expect(lines.at(-1)!.to).toBe(TAPS.length);
    expect(lines[0]!.staffFrom).toBe(0);
    expect(lines.at(-1)!.staffTo).toBe(15);
    lines.forEach((l, i) => {
      expect(l.to).toBeGreaterThan(l.from);
      if (i > 0) {
        expect(l.from).toBe(lines[i - 1]!.to);
        expect(l.staffFrom).toBe(lines[i - 1]!.staffTo);
      }
    });
    for (const l of lines.slice(0, -1)) expect(songStaff(song).options.bars).toContain(l.staffTo - 1);
  });

  it('playing every note is a clean play, with no tap for the rest or the tie', () => {
    let s = startSongPlay(song);
    let taps = 0;
    while (!isSongOver(s)) {
      if (atLineEnd(s)) s = nextLine(s);
      const t = tapSong(s, s.pitches[s.cursor]!);
      expect(t.result).toBe('right');
      s = t.state;
      taps++;
    }
    expect(taps).toBe(13);
    expect(isClean(s)).toBe(true);
    expect(progressText(startSongPlay(song))).toMatch(/note 1 of /);
  });

  it('playback events tie the chain into one long note and the cursor maps to the first tune note', () => {
    const at = noteOfEvent(song, false);
    // melody events: 0 D4, 1 G4., 2 A4, 3 B4, 4 B4 (tied chain of 3 beats), 5 C5 ...
    expect(at.get(4)).toBe(5);
    expect(at.get(5)).toBe(7);
    expect([...at.values()]).not.toContain(4); // the rest never takes the cursor
    expect([...at.values()]).not.toContain(6); // nor does the note tied into
  });

  it('3/8 beams all three eighths together', () => {
    expect(beamGroups(Array(3).fill({ value: 'eighth' }), [3, 8])).toEqual([[0, 1, 2]]);
    expect(beamGroups(Array(6).fill({ value: 'eighth' }), [3, 8])).toEqual([[0, 1, 2], [3, 4, 5]]);
  });
});

describe('play-along draws the made-up tune', () => {
  const synth = { note: vi.fn(), muted: false, stopAll: vi.fn(), fadeOut: vi.fn(), playSequence: vi.fn(() => ({ stop: vi.fn(), done: Promise.resolve() })), unlock: vi.fn() } as unknown as Synth;
  const press = (id: string) => document.querySelector<HTMLButtonElement>(`.piano__key[data-note="${id}"]`)!.click();

  it('puts the cursor on staff events, skips the rest and the tie, colours the tied note, dims other lines', () => {
    const { events, options } = songStaff(song);
    const staff = mountStaffSequence(events, 'treble', options);
    document.body.append(staff.el);
    const pa = createPlayAlong({ song, synth, staff, onClean: () => true, onExit: () => {} });
    document.body.append(pa.el);
    const cursor = () => staff.svg.querySelector('.staff-seq__group--cursor')?.getAttribute('data-index');
    const state = (i: number) => [...staff.svg.querySelector(`g[data-index="${i}"]`)!.classList].find((c) => /^staff-seq__group--(idle|right|wrong|reveal)$/.test(c))?.replace('staff-seq__group--', '');
    expect(cursor()).toBe('0');
    const lines = phrasesOf(song);
    expect(staff.svg.querySelector('g[data-index="14"]')!.classList.contains('staff-seq__group--dim')).toBe(lines.length > 1);
    // Play up to just before the tied note.
    ['D4', 'G4', 'A4', 'B4'].forEach((id, k) => {
      if (document.querySelector('[data-testid=play-next]:not([hidden])')) document.querySelector<HTMLButtonElement>('[data-testid=play-next]')!.click();
      press(id);
      expect(['right']).toContain(state(k));
    });
    if (document.querySelector('[data-testid=play-next]:not([hidden])')) document.querySelector<HTMLButtonElement>('[data-testid=play-next]')!.click();
    // The cursor jumps over the rest (event 4) to the tie's first note (event 5).
    expect(cursor()).toBe('5');
    expect(state(4)).toBe('idle');
    press('B4');
    // The tied-into note (event 6) is coloured with its chain; the cursor moves to event 7.
    expect(state(5)).toBe('right');
    expect(state(6)).toBe('right');
    expect(cursor()).toBe('7');
    pa.dispose();
    staff.el.remove();
    pa.el.remove();
  });
});

describe('Melody Boss draws and counts the made-up tune', () => {
  const item: MelodyItem = { id: 'melody:treble:made-up', clef: 'treble', phrase: song, pitches: pitchesOf(song) };

  it('staffOf draws every note and rest and says which events are tapped', () => {
    const st = staffOf(item);
    expect(st.events).toHaveLength(15);
    expect(st.beats[0]).toBe('eighth');
    expect(st.taps).toEqual(TAPS);
    expect(st.options.meter).toEqual([4, 4]);
    expect(st.minWidth).toBeGreaterThan(0);
    expect(st.spacing).toBeGreaterThanOrEqual(1);
  });

  it('the phrase has 13 notes to play: a rest and a tied note take no tap', () => {
    let s = startPlay(item);
    for (const p of item.pitches) s = tap(s, p);
    expect(s.cursor).toBe(13);
    expect(s.results.every((r) => r.mark === 'right')).toBe(true);
  });
});
