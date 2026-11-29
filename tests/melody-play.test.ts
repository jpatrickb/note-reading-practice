// The Melody Boss play-flow state machine: cursor, no retries, "?" and the outcome the engine gets.

import { describe, expect, it } from 'vitest';
import { allowedMisses, answerString, melodyItem } from '../src/core/melodyBoss';
import { answerOf, giveUp, isOver, missedNotes, startPlay, tap } from '../src/core/melodyPlay';

const short = melodyItem('melody:treble:E4-F4-G4-A4'); // 4 notes: no slip allowed
const long = melodyItem('melody:treble:G4-A4-G4-F4-E4-E4'); // 6 notes: one slip allowed (from 5 notes up)

const playAll = (item: typeof short, keys: string[]) => keys.reduce((s, k) => tap(s, k), startPlay(item));

describe('Melody Boss play flow', () => {
  it('starts on the first note and moves on every tap, right or wrong', () => {
    let s = startPlay(short);
    expect(s.cursor).toBe(0);
    s = tap(s, 'E4');
    expect(s.cursor).toBe(1);
    s = tap(s, 'C4'); // wrong: the cursor still moves on, so the kid finishes the phrase
    expect(s.cursor).toBe(2);
    expect(s.results.map((r) => r.mark)).toEqual(['right', 'wrong']);
    expect(isOver(s)).toBe(false);
  });

  it('a clean phrase submits its answer; taps after the end change nothing', () => {
    const s = playAll(short, [...short.pitches]);
    expect(isOver(s)).toBe(true);
    expect(answerOf(short, s)).toBe(answerString(short.pitches));
    expect(tap(s, 'C4')).toBe(s);
    expect(missedNotes(s)).toEqual([]);
  });

  it('a key on the same pitch counts, however it is spelled', () => {
    const s = playAll(short, ['E4', 'F4', 'G4', 'A4']);
    expect(s.results.every((r) => r.mark === 'right')).toBe(true);
  });

  it('one wrong key fails a short phrase (no slips below 6 notes), and records the keys as played', () => {
    expect(allowedMisses(4)).toBe(0);
    const s = playAll(short, ['E4', 'C4', 'G4', 'A4']);
    expect(answerOf(short, s)).toBe('E4 C4 G4 A4');
    expect(missedNotes(s)).toEqual([1]);
  });

  it('a long phrase allows one slip, but not two', () => {
    expect(allowedMisses(5)).toBe(1);
    expect(allowedMisses(6)).toBe(1);
    const one = playAll(long, ['G4', 'C4', ...long.pitches.slice(2)]);
    expect(answerOf(long, one)).toBe(answerString(long.pitches));
    expect(missedNotes(one)).toEqual([1]); // still shown, so the kid sees the right note
    const two = playAll(long, ['C4', 'C4', ...long.pitches.slice(2)]);
    expect(answerOf(long, two)).not.toBe(answerString(long.pitches));
  });

  it('"?" ends the phrase: the notes not played are marked, played ones stay, the answer is "I don\'t know"', () => {
    let s = tap(startPlay(short), 'E4');
    s = giveUp(s);
    expect(isOver(s)).toBe(true);
    expect(s.idk).toBe(true);
    expect(s.results.map((r) => r.mark)).toEqual(['right', 'idk', 'idk', 'idk']);
    expect(answerOf(short, s)).toBeNull();
    expect(missedNotes(s)).toEqual([1, 2, 3]);
    expect(giveUp(s)).toBe(s);
  });

  it('"?" after too many wrong keys is still a miss, not "I don\'t know"', () => {
    const s = giveUp(tap(startPlay(short), 'C4'));
    expect(answerOf(short, s)).toBe('C4 F4 G4 A4');
  });

  it('refuses to grade an unfinished phrase', () => {
    expect(() => answerOf(short, startPlay(short))).toThrow();
  });
});
