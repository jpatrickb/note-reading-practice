// "Almost yours" (#136): the real unlocks closest to opening, each with an honest fraction and nothing artificial.

import { describe, expect, it } from 'vitest';
import { type StudentState, nameEngine } from '../src/core/engine';
import { TEACHING_ORDER } from '../src/core/items';
import { clefReady as melodyReady } from '../src/core/melodyBoss';
import { closestUnlocks } from '../src/core/menuUnlocks';
import { SONGS, lockedMessage, missingNames, missingNotes, songById, songUnlocked } from '../src/core/songs';
import { snowEngine } from '../src/core/snowman';
import { clefReady as wordReady } from '../src/core/wordDecoder';

const silver = { unlocked: true, m: 2, s: 80, n: 8, c: 8, last: 0, rt: 1500, best: 1 as const, silverDay: 1 };

function nameWith(clef: 'treble' | 'bass', ids: readonly string[]): StudentState {
  const s = nameEngine.newStudent();
  for (const id of ids) s.items[`name:${clef}:${id}`] = { ...silver };
  return s;
}
const profile = (name: StudentState, snow?: StudentState) => ({ name, ...(snow ? { snow } : {}) });

describe('a new player', () => {
  const list = closestUnlocks(profile(nameEngine.newStudent()));

  it('sees the real next things, at honest zero, never a far-off lane', () => {
    expect(list.map((u) => u.id)).toEqual(expect.arrayContaining(['melody', 'words']));
    expect(list.some((u) => u.id.startsWith('song:'))).toBe(true);
    expect(list.every((u) => u.have === 0)).toBe(true);
    expect(list.some((u) => u.id === 'sharps' || u.id === 'snow')).toBe(false);
    expect(list.length).toBeLessThanOrEqual(3);
  });

  it('names the nearest song by its fewest missing notes, easiest first', () => {
    const song = list.find((u) => u.id.startsWith('song:'))!;
    const id = song.id.slice(5);
    const fewest = Math.min(...SONGS.map((s) => new Set(s.notes.map((n) => n.pitch)).size));
    expect(song.of).toBe(fewest);
    expect(songById(id)).toBeDefined();
    expect(song.need).toMatch(/^learn /);
  });
});

describe('songs', () => {
  it('count the silver notes the song needs: an honest fraction', () => {
    // Hot Cross Buns uses C4, D4, E4 (treble).
    const song = closestUnlocks(profile(nameWith('treble', ['C4', 'E4'])), 10).find((u) => u.id.startsWith('song:'))!;
    expect(song.have / song.of).toBeGreaterThan(0.5);
    expect(song.need).toBe('learn D');
  });

  it('only a song that is still locked is offered', () => {
    const name = nameWith('treble', TEACHING_ORDER.treble);
    for (const u of closestUnlocks(profile(name), 10)) if (u.id.startsWith('song:')) expect(songUnlocked(songById(u.id.slice(5))!, name)).toBe(false);
  });

  it('say which clef when it is a bass song', () => {
    const name = nameWith('treble', TEACHING_ORDER.treble); // treble songs all open
    const song = closestUnlocks(profile(name), 10).find((u) => u.id.startsWith('song:'));
    expect(song?.need).toContain('(bass clef)');
  });
});

describe('song wording', () => {
  it('names as many notes as are missing, saying low and high when a letter is needed twice', () => {
    const minuet = songById('minuet')!; // uses both C4 and C5
    const names = missingNames(minuet, undefined);
    expect(names.length).toBe(missingNotes(minuet, undefined).length);
    expect(names).toContain('low C');
    expect(names).toContain('high C');
    expect(lockedMessage(minuet, undefined)).toContain('low C');
  });

  it('is the same words in the library and on the menu', () => {
    const name = nameWith('treble', ['C4', 'E4']);
    const u = closestUnlocks(profile(name), 10).find((x) => x.id === 'song:hot-cross-buns')!;
    expect(lockedMessage(songById('hot-cross-buns')!, name)).toBe(`Learn D in Name It to unlock`);
    expect(u.need).toBe('learn D');
  });

  it('offers the song with the FEWEST notes missing, even when another has a higher fraction', () => {
    // Everything but a single note of a long song, versus a short song that needs more notes.
    const name = nameWith('treble', ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4']); // minuet needs only high C
    const u = closestUnlocks(profile(name), 10).find((x) => x.id.startsWith('song:'))!;
    const fewest = Math.min(...SONGS.filter((s) => !songUnlocked(s, name)).map((s) => missingNotes(s, name).length));
    expect(u.of - u.have).toBe(fewest);
  });
});

describe('Melody Boss and Word Decoder', () => {
  it('show how many more silver notes, counting up as notes are learned', () => {
    const none = closestUnlocks(profile(nameEngine.newStudent()), 10).find((u) => u.id === 'melody')!;
    expect(none).toMatchObject({ have: 0, title: 'Melody Boss' });
    const three = closestUnlocks(profile(nameWith('treble', ['G4', 'C4', 'A4'])), 10).find((u) => u.id === 'melody')!;
    expect(three.have).toBeGreaterThan(none.have);
    expect(three.need).toBe(`${three.of - three.have} more silver notes`);
  });

  it('uses the clef that is closest', () => {
    const bass = closestUnlocks(profile(nameWith('bass', ['F3', 'G3', 'E3', 'A3'])), 10).find((u) => u.id === 'words')!;
    expect(bass.have).toBeGreaterThanOrEqual(4);
  });

  it('disappear once the game is open (and agree with the game own rule)', () => {
    const name = nameWith('treble', TEACHING_ORDER.treble.slice(0, 9));
    const ids = closestUnlocks(profile(name), 10).map((u) => u.id);
    expect(ids.includes('melody')).toBe(!(melodyReady(name, 'treble') || melodyReady(name, 'bass')));
    expect(ids.includes('words')).toBe(!(wordReady(name, 'treble') || wordReady(name, 'bass')));
    const full = nameWith('treble', TEACHING_ORDER.treble);
    expect(closestUnlocks(profile(full), 10).map((u) => u.id)).not.toContain('melody');
    expect(closestUnlocks(profile(full), 10).map((u) => u.id)).not.toContain('words');
  });
});

describe('sharps and flats in Name It', () => {
  it('count the natural notes already silver, and open when they are all', () => {
    const half = nameWith('treble', TEACHING_ORDER.treble.slice(0, 9));
    const u = closestUnlocks(profile(half), 10).find((x) => x.id === 'sharps')!;
    expect(u).toMatchObject({ have: 9, of: TEACHING_ORDER.treble.length, title: 'Sharps and flats' });
    const all = nameWith('treble', TEACHING_ORDER.treble);
    expect(closestUnlocks(profile(all), 10).some((x) => x.id === 'sharps')).toBe(false);
  });
});

describe("Snowman's major and minor lanes", () => {
  it('count the spelling snowmen already silver; nothing before the kid has started', () => {
    expect(closestUnlocks(profile(nameEngine.newStudent(), snowEngine.newStudent()), 10).some((u) => u.id === 'snow')).toBe(false);
    const snow = snowEngine.newStudent();
    for (const root of ['C', 'G', 'F']) snow.items[`snow:spell:${root}`] = { ...silver };
    const u = closestUnlocks(profile(nameEngine.newStudent(), snow), 10).find((x) => x.id === 'snow')!;
    expect(u).toMatchObject({ have: 3, of: 7, need: '4 more silver snowmen' });
  });
});

describe('the list', () => {
  const name = nameWith('treble', TEACHING_ORDER.treble.slice(0, 9));

  it('is closest first, at most three, with every fraction in range', () => {
    const list = closestUnlocks(profile(name));
    expect(list.length).toBeLessThanOrEqual(3);
    const fractions = list.map((u) => u.have / u.of);
    expect(fractions).toEqual([...fractions].sort((a, b) => b - a));
    for (const u of list) {
      expect(u.have).toBeGreaterThanOrEqual(0);
      expect(u.have).toBeLessThan(u.of); // never shows a finished unlock
    }
  });

  it('is pure: the same learner gives the same list and nothing is changed', () => {
    const before = JSON.stringify(name);
    expect(closestUnlocks(profile(name))).toEqual(closestUnlocks(profile(name)));
    expect(JSON.stringify(name)).toBe(before);
  });

  it('is empty-safe: a missing learner model does not crash', () => {
    expect(() => closestUnlocks({})).not.toThrow();
  });
});
