// Song play-along (#52): the pure play state, line splitting, and "clean play counts once".

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type KeyValueStore, loadSettings, saveSettings } from '../src/core/storage';
import { SONGS, songById, songStaff } from '../src/core/songs';
import { LINE_NOTES, atLineEnd, isClean, isSongOver, nextLine, phrasesOf, progressText, recordClean, startSongPlay, tapSong } from '../src/core/songPlay';

const song = (id: string) => songById(id)!;

function memoryStore(): KeyValueStore {
  const data = new Map<string, string>();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

/** Plays every note right, going on at line ends. */
function playAll(id: string) {
  let s = startSongPlay(song(id));
  while (!isSongOver(s)) {
    if (atLineEnd(s)) s = nextLine(s);
    s = tapSong(s, s.pitches[s.cursor]!).state;
  }
  return s;
}

describe('lines', () => {
  it.each(SONGS.map((s) => [s.id]))('%s: lines cover every note once, in order, in whole bars', (id) => {
    const s = song(id);
    const lines = phrasesOf(s);
    const { events: notes, options } = songStaff(s);
    const bars = options.bars;
    expect(lines[0]!.from).toBe(0);
    expect(lines.at(-1)!.to).toBe(notes.length);
    lines.forEach((l, i) => {
      expect(l.to).toBeGreaterThan(l.from);
      if (i > 0) expect(l.from).toBe(lines[i - 1]!.to);
    });
    for (const l of lines.slice(0, -1)) expect(bars).toContain(l.to - 1); // every cut falls on a bar line
    // About 8 notes a line; only a bar that needs it, or a joined short tail, goes over.
    const bar = (n: number) => bars.filter((b) => b < n).length;
    for (const l of lines) {
      const size = l.to - l.from;
      if (size > 10) expect(bar(l.to - 1)).toBe(bar(l.from)); // over 10 only when it is one bar
      if (size > LINE_NOTES) expect(size).toBeLessThanOrEqual(10);
    }
    if (notes.length <= LINE_NOTES) expect(lines).toHaveLength(1);
  });

  it('long songs go in lines of about 8 notes, never mid-bar', () => {
    const sizes = (id: string) => phrasesOf(song(id)).map((l) => l.to - l.from);
    expect(sizes('au-clair')).toEqual([6, 5]);
    expect(Math.max(...sizes('twinkle'), ...sizes('frere-jacques'))).toBeLessThanOrEqual(10);
    expect(phrasesOf(song('twinkle')).length).toBeGreaterThanOrEqual(3);
    expect(sizes('frere-jacques').length).toBeGreaterThanOrEqual(2);
  });
});

describe('playing', () => {
  it.each(SONGS.map((s) => [s.id]))('%s: playing every note right is a clean play', (id) => {
    const s = playAll(id);
    expect(isSongOver(s)).toBe(true);
    expect(isClean(s)).toBe(true);
    expect(s.misses).toBe(0);
  });

  it('a wrong key marks the note and the cursor waits; the right key then goes on', () => {
    const s0 = startSongPlay(song('hot-cross-buns')); // E4 first
    const wrong = tapSong(s0, 'C4');
    expect(wrong.result).toBe('wrong');
    expect(wrong.state.cursor).toBe(0);
    expect(wrong.state.marks[0]).toBe('miss');
    const s = tapSong(wrong.state, 'E4').state;
    expect(s.cursor).toBe(1);
    expect(s.marks[0]).toBe('miss'); // stays marked: not a clean play
  });

  it('finishing after a mistake is fine but not clean', () => {
    let s = startSongPlay(song('au-clair'));
    s = tapSong(s, 'D4').state;
    while (!isSongOver(s)) s = tapSong(atLineEnd(s) ? nextLine(s) : s, s.pitches[s.cursor]!).state;
    expect(isSongOver(s)).toBe(true);
    expect(isClean(s)).toBe(false);
  });

  it('a black key is "tap again": no mark, no move', () => {
    const s = startSongPlay(song('hot-cross-buns'));
    const t = tapSong(s, 'F#4');
    expect(t.result).toBe('black');
    expect(t.state).toBe(s);
  });

  it('there is no clock in the state', () => {
    expect(Object.keys(startSongPlay(song('twinkle'))).sort()).toEqual(['cursor', 'marks', 'misses', 'phrase', 'phrases', 'pitches', 'staffIndex']);
  });

  it('a line ends and waits for "next line"; taps are ignored meanwhile', () => {
    let s = startSongPlay(song('hot-cross-buns'));
    const first = s.phrases[0]!;
    while (s.cursor < first.to) s = tapSong(s, s.pitches[s.cursor]!).state;
    expect(atLineEnd(s)).toBe(true);
    expect(tapSong(s, s.pitches[s.cursor]!).result).toBe('ignored');
    expect(progressText(s)).toContain('Line 1 of');
    s = nextLine(s);
    expect(atLineEnd(s)).toBe(false);
    expect(progressText(s)).toContain('Line 2 of');
    expect(tapSong(s, s.pitches[s.cursor]!).result).toBe('right');
  });

  it('the pure state does not mutate its input', () => {
    const s = startSongPlay(song('au-clair'));
    const frozen = JSON.stringify(s);
    tapSong(s, 'D4');
    tapSong(s, 'C4');
    expect(JSON.stringify(s)).toBe(frozen);
  });
});

describe('clean play is remembered once per song', () => {
  it('first clean play counts, replays do not', () => {
    const a = recordClean(undefined, 'twinkle');
    expect(a).toEqual({ played: ['twinkle'], first: true });
    const b = recordClean(a.played, 'twinkle');
    expect(b.first).toBe(false);
    expect(b.played).toEqual(['twinkle']);
    expect(recordClean(b.played, 'au-clair').first).toBe(true);
  });

  it('is stored in Settings (per device) and survives a reload; junk is repaired', () => {
    const store = memoryStore();
    const settings = loadSettings(store);
    settings.songsClean = recordClean(settings.songsClean, 'twinkle').played;
    saveSettings(store, settings);
    expect(loadSettings(store).songsClean).toEqual(['twinkle']);
    store.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble'], muted: false, songsClean: ['a', 3, 'a', null] }));
    expect(loadSettings(store).songsClean).toEqual(['a']);
    store.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble'], muted: false, songsClean: 'x' }));
    expect(loadSettings(store).songsClean).toBeUndefined();
  });

  it('no engine, medals or goals: the play modules never import them', () => {
    for (const f of ['src/core/songPlay.ts', 'src/ui/songPlay.ts']) {
      const src = readFileSync(f, 'utf8');
      expect(src).not.toMatch(/from '(\.\.\/core\/|\.\/)(engine|goals|codec|mode|modes)'/);
    }
  });
});
