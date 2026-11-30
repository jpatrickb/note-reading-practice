// The song library (#51): every song is valid and drawable, and the unlock rule and the "new song" moment.

import { describe, expect, it } from 'vitest';
import { nameEngine } from '../src/core/engine';
import type { StudentState } from '../src/core/engine';
import { TEACHING_ORDER } from '../src/core/items';
import { SONGS, lockedMessage, missingNotes, newlyUnlocked, songById, songUnlocked, unlockedIds } from '../src/core/songs';
import { parseNote } from '../src/core/music';
import { pitchesOf, tuneEvents, validateTune } from '../src/core/tune';

/** A Name It model with these notes (of one clef) at silver. */
function nameWith(clef: 'treble' | 'bass', ids: readonly string[]): StudentState {
  const s = nameEngine.newStudent();
  for (const id of ids) {
    s.items[`name:${clef}:${id}`] = { unlocked: true, m: 2, s: 80, n: 8, c: 8, last: 0, rt: 1500, best: 1, silverDay: 1 };
  }
  return s;
}
const ALL = (clef: 'treble' | 'bass') => nameWith(clef, TEACHING_ORDER[clef]);

describe('the library', () => {
  it('has about 18 songs, in both clefs, with unique ids and titles', () => {
    expect(SONGS.length).toBeGreaterThanOrEqual(16);
    expect(new Set(SONGS.map((s) => s.id)).size).toBe(SONGS.length);
    expect(new Set(SONGS.map((s) => s.title)).size).toBe(SONGS.length);
    expect(SONGS.some((s) => s.clef === 'bass')).toBe(true);
    expect(SONGS.some((s) => s.clef === 'treble')).toBe(true);
  });

  it.each(SONGS.map((s) => [s.id, s] as const))('%s: valid, credited, drawable, natural notes only, no rests or ties', (_id, s) => {
    expect(validateTune(s)).toEqual([]);
    expect(s.credit.license).toBe('public-domain');
    expect(s.credit.source.length).toBeGreaterThan(3);
    expect(s.chords?.length).toBeGreaterThan(0);
    expect(tuneEvents(s, { accompaniment: true }).errors).toEqual([]);
    for (const n of s.notes) {
      expect([1, 2, 4]).toContain(n.beats); // the staff draws quarter, half and whole notes
      expect(n.tie).toBeFalsy();
      expect(n.pitch).not.toBe('R');
      expect(parseNote(n.pitch).acc ?? 0).toBe(0);
    }
    // every pitch is a Name It note of its clef, so the song can unlock
    for (const p of pitchesOf(s)) expect(TEACHING_ORDER[s.clef]).toContain(p);
    expect(songUnlocked(s, ALL(s.clef))).toBe(true);
  });

  it('is listed easiest first: the first song needs only the first few Name It notes', () => {
    expect(new Set(pitchesOf(SONGS[0]!)).size).toBeLessThanOrEqual(3);
  });
});

describe('the unlock rule', () => {
  const buns = songById('hot-cross-buns')!; // C D E, treble
  it('is locked with no Name It progress, and says which notes are needed', () => {
    expect(songUnlocked(buns, undefined)).toBe(false);
    expect(songUnlocked(buns, nameEngine.newStudent())).toBe(false);
    expect(missingNotes(buns, undefined)).toEqual(['C4', 'E4', 'D4']);
    expect(lockedMessage(buns, undefined)).toBe('Learn C, E and D in Name It to unlock');
  });
  it('opens only when every note is silver in the SAME clef', () => {
    expect(songUnlocked(buns, nameWith('treble', ['C4', 'E4']))).toBe(false);
    expect(lockedMessage(buns, nameWith('treble', ['C4', 'E4']))).toBe('Learn D in Name It to unlock');
    expect(songUnlocked(buns, nameWith('bass', ['C4', 'E4', 'D4']))).toBe(false); // wrong clef
    expect(songUnlocked(buns, nameWith('treble', ['C4', 'E4', 'D4']))).toBe(true);
    expect(lockedMessage(buns, nameWith('treble', ['C4', 'E4', 'D4']))).toBe('');
  });
  it('a note that is only learning (not silver) does not count', () => {
    const s = nameWith('treble', ['C4', 'E4', 'D4']);
    s.items['name:treble:D4']!.best = 0;
    expect(songUnlocked(buns, s)).toBe(false);
  });
  it('names the clef for bass songs', () => {
    expect(lockedMessage(songById('twinkle-bass')!, undefined)).toContain('(bass clef)');
  });
});

describe('the new-song moment', () => {
  it('is reported once per song: not again after it is recorded as seen', () => {
    const name = nameWith('treble', ['C4', 'E4', 'D4']);
    const first = newlyUnlocked(name, undefined).map((s) => s.id);
    expect(first).toContain('hot-cross-buns');
    expect(first).toEqual(unlockedIds(name));
    expect(newlyUnlocked(name, first)).toEqual([]);
  });
  it('fires only for songs that open later', () => {
    const seen = unlockedIds(nameWith('treble', ['C4', 'E4', 'D4']));
    const more = nameWith('treble', ['C4', 'E4', 'D4', 'G4']);
    const fresh = newlyUnlocked(more, seen).map((s) => s.id);
    expect(fresh.length).toBeGreaterThan(0);
    expect(fresh.every((id) => !seen.includes(id))).toBe(true);
  });
  it('nothing for a kid with no progress, or when the model is missing', () => {
    expect(newlyUnlocked(undefined, undefined)).toEqual([]);
    expect(newlyUnlocked(nameEngine.newStudent(), [])).toEqual([]);
  });
});
