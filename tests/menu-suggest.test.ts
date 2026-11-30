// What the new home menu may suggest (#136): at most one review and one new game, only among games that are open,
// the same all day, based on data that already exists, and nothing that scores (no reward hooks).

import { describe, expect, it } from 'vitest';
import { type StudentState, nameEngine } from '../src/core/engine';
import { echoEngine } from '../src/core/echo';
import { letterEngine } from '../src/core/letters';
import { IDLE_DAYS, isNewPlayer, suggest } from '../src/core/menuSuggest';
import { placeEngine } from '../src/core/placeIt';
import { DAY, HOUR, T0 } from './helpers';

const item = (over: Partial<StudentState['items'][string]>) => ({ unlocked: true, m: 2, s: 6, n: 8, c: 8, last: T0, rt: 1500, best: 1 as const, silverDay: 1, ...over });

/** A learner model with `count` answered items; `last` = when, `faded`: mastered long ago so recall has dropped. */
function played(engine: { newStudent(): StudentState }, ids: readonly string[], over: Partial<StudentState['items'][string]> = {}): StudentState {
  const s = engine.newStudent();
  for (const id of ids) s.items[id] = item(over);
  return s;
}
const NAME = ['name:treble:G4', 'name:treble:C4', 'name:treble:A4', 'name:treble:F4'];
const LETTERS = Object.keys(letterEngine.newStudent().items).slice(0, 3);
const PLACE = Object.keys(placeEngine.newStudent().items).slice(0, 3);
const ECHO = Object.keys(echoEngine.newStudent().items).slice(0, 3);

/** Mastered a month ago and not seen since: recall has faded. */
const FADED = { last: T0 - 30 * DAY, m: 1.5, s: 6 };
/** Answered a moment ago. */
const FRESH = { last: T0 - HOUR };

const games = (...ids: string[]) => ids.map((id) => ({ id, playable: true }));

describe('a new player', () => {
  it('gets no suggestions (they get "Start here" instead)', () => {
    const profile = { name: nameEngine.newStudent(), letters: letterEngine.newStudent() };
    expect(isNewPlayer(profile)).toBe(true);
    expect(suggest(games('name', 'letters'), profile, T0)).toEqual({});
  });

  it('is new until about a session of answers has been given, in any game', () => {
    const some = { name: played(nameEngine, NAME.slice(0, 2), { n: 5 }) }; // 10 answers
    expect(isNewPlayer(some)).toBe(true);
    const more = { name: played(nameEngine, NAME, { n: 8 }) }; // 32 answers
    expect(isNewPlayer(more)).toBe(false);
  });
});

describe('Good one to review', () => {
  it('is the open game whose mastered notes have faded most', () => {
    const profile = {
      name: played(nameEngine, NAME, FRESH),
      letters: played(letterEngine, LETTERS, { ...FADED, n: 12 }),
      place: played(placeEngine, PLACE, { ...FADED, m: 0.5, n: 12 }),
    };
    const s = suggest(games('name', 'letters', 'place'), profile, T0);
    expect(s.review).toBe('place'); // faded the most
  });

  it('needs a note that has actually faded: nothing to review when all is fresh', () => {
    const profile = { name: played(nameEngine, NAME, FRESH), letters: played(letterEngine, LETTERS, FRESH) };
    expect(suggest(games('name', 'letters'), profile, T0).review).toBeUndefined();
  });

  it('never suggests a game that is not open', () => {
    const profile = { name: played(nameEngine, NAME, FRESH), letters: played(letterEngine, LETTERS, FADED) };
    const s = suggest([{ id: 'name', playable: true }, { id: 'letters', playable: false }], profile, T0);
    expect(s.review).toBeUndefined();
  });

  it('ignores notes that were never mastered (recall of a new note is not a review)', () => {
    const profile = { name: played(nameEngine, NAME, FRESH), letters: played(letterEngine, LETTERS, { ...FADED, best: 0 }) };
    expect(suggest(games('name', 'letters'), profile, T0).review).toBeUndefined();
  });
});

describe('Something new', () => {
  const base = () => ({ name: played(nameEngine, NAME, FRESH) });

  it('is an open game never tried', () => {
    const s = suggest(games('name', 'letters', 'place'), base(), T0);
    expect(['letters', 'place']).toContain(s.fresh);
  });

  it('is never the game being suggested for review, nor a game that is not open', () => {
    const profile = { name: played(nameEngine, NAME, FADED), letters: played(letterEngine, LETTERS, FRESH) };
    const s = suggest([{ id: 'name', playable: true }, { id: 'letters', playable: true }, { id: 'place', playable: false }], profile, T0);
    expect(s.review).toBe('name');
    expect(s.fresh).toBeUndefined(); // letters was played today; place is not open; name is the review
  });

  it('falls back to the game left alone longest, once it has been a good while', () => {
    const old = T0 - (IDLE_DAYS + 3) * DAY;
    const older = T0 - (IDLE_DAYS + 20) * DAY;
    const profile = {
      name: played(nameEngine, NAME, FRESH),
      letters: played(letterEngine, LETTERS, { last: old, m: 6, s: 5000 }),
      place: played(placeEngine, PLACE, { last: older, m: 6, s: 5000 }),
      echo: played(echoEngine, ECHO, FRESH),
    };
    expect(suggest(games('name', 'letters', 'place', 'echo'), profile, T0).fresh).toBe('place');
  });

  it('stays quiet when every game was played recently', () => {
    const profile = { name: played(nameEngine, NAME, FRESH), letters: played(letterEngine, LETTERS, FRESH) };
    expect(suggest(games('name', 'letters'), profile, T0).fresh).toBeUndefined();
  });

  it('suggests at most one of each', () => {
    const s = suggest(games('name', 'letters', 'place', 'echo'), { name: played(nameEngine, NAME, FADED), letters: played(letterEngine, LETTERS, FADED) }, T0);
    expect(Object.keys(s).length).toBeLessThanOrEqual(2);
    expect(typeof (s.review ?? '')).toBe('string');
    expect(typeof (s.fresh ?? '')).toBe('string');
  });
});

describe('it does not flicker', () => {
  const profile = {
    name: played(nameEngine, NAME, FRESH),
    letters: played(letterEngine, LETTERS, FADED),
    place: played(placeEngine, PLACE, FRESH),
    echo: played(echoEngine, ECHO, FRESH),
  };
  const all = games('name', 'letters', 'place', 'echo');
  const noon = (d: number) => T0 + d * DAY;

  it('gives the same answer all day, however often the menu is drawn', () => {
    const morning = new Date(2026, 10, 24, 6).getTime();
    const evening = new Date(2026, 10, 24, 22).getTime();
    expect(suggest(all, profile, morning)).toEqual(suggest(all, profile, evening));
  });

  it('is deterministic for the same learner and day (no randomness)', () => {
    expect(suggest(all, profile, T0)).toEqual(suggest(all, profile, T0));
  });

  it('can pick a different never-tried game on a different day', () => {
    // A tie between never-tried games is broken by the day, so over a week more than one comes up.
    const quiet = { name: played(nameEngine, NAME, FRESH) };
    const picks = new Set(Array.from({ length: 14 }, (_, d) => suggest(games('name', 'letters', 'place', 'echo'), quiet, noon(d)).fresh));
    expect(picks.size).toBeGreaterThan(1);
  });
});

describe('no reward hooks', () => {
  it('only reads learner models: it returns plain ids and changes nothing', () => {
    const profile = { name: played(nameEngine, NAME, FADED), letters: played(letterEngine, LETTERS, FRESH) };
    const before = JSON.stringify(profile);
    const s = suggest(games('name', 'letters'), profile, T0);
    expect(JSON.stringify(profile)).toBe(before);
    expect(Object.values(s).every((v) => typeof v === 'string')).toBe(true);
  });
});
