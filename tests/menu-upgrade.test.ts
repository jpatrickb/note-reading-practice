// Promoting the new menu to the default (#146): what an existing player first sees on the clef switch.
// The rule is "nobody loses a clef they use". The old per-game choices are never touched (so ?menu=old is exactly as it was).

import { describe, expect, it } from 'vitest';
import { nameEngine } from '../src/core/engine';
import { hasEarned } from '../src/core/menuSuggest';
import { inferMenuClef, loadMenuClef, saveMenuClef } from '../src/core/menuClef';
import { SETTINGS_KEY, hasSavedClefs, lanesFor, loadSettings } from '../src/core/storage';
import type { Profile } from '../src/core/codec';

const memoryStore = () => {
  const data = new Map<string, string>();
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
};
const item = { unlocked: true, m: 2, s: 6, n: 8, c: 8, last: 1, rt: 1500, best: 1 as const, silverDay: 1 };

/** A Name It profile with progress in the listed clefs (an answered note each). */
function progress(...clefs: ('treble' | 'bass')[]): Profile {
  const name = nameEngine.newStudent();
  for (const c of clefs) name.items[`name:${c}:C4`] = { ...item };
  return { name } as unknown as Profile;
}
const empty = (): Profile => progress();

/** What a device with these stored settings and this progress shows first on the new menu. */
function firstSees(settingsJson: object | null, profile: Profile): string {
  const store = memoryStore();
  if (settingsJson) store.setItem(SETTINGS_KEY, JSON.stringify(settingsJson));
  const settings = loadSettings(store, undefined, profile);
  return loadMenuClef(store, inferMenuClef(settings, profile, hasSavedClefs(store)));
}

describe('what an existing player first sees on the new menu', () => {
  it('a brand-new player: Both (the gentle start decides what is really played)', () => {
    expect(firstSees(null, empty())).toBe('both');
  });

  it('treble only', () => {
    expect(firstSees({ clefs: ['treble'], muted: false, lanes: { name: ['treble'] } }, progress('treble'))).toBe('treble');
    expect(firstSees({ clefs: ['treble'], muted: false }, progress('treble'))).toBe('treble');
  });

  it('bass only is never dropped into treble', () => {
    expect(firstSees({ clefs: ['bass'], muted: false, lanes: { name: ['bass'] } }, progress('bass'))).toBe('bass');
    expect(firstSees({ clefs: ['bass'], muted: false }, progress('bass'))).toBe('bass'); // from before modes had lanes
    expect(firstSees({ clefs: ['bass'], muted: false }, empty())).toBe('bass'); // chose it, has not answered yet
  });

  it('a saved Both stays Both even if only treble has been played (the gentle start needs it)', () => {
    expect(firstSees({ clefs: ['treble', 'bass'], muted: false }, progress('treble'))).toBe('both');
  });

  it('both', () => {
    expect(firstSees({ clefs: ['treble', 'bass'], muted: false, lanes: { name: ['treble', 'bass'] } }, progress('treble', 'bass'))).toBe('both');
  });

  it('mixed per game keeps every clef in use: bass in one game and treble in another is Both', () => {
    // The old "last chosen anywhere" was treble here, which would have taken bass away from Name It.
    const mixed = { clefs: ['treble'], muted: false, lanes: { name: ['bass'], place: ['treble'] } };
    expect(firstSees(mixed, progress('bass'))).toBe('both');
    // Every game on bass and the last choice bass: stays bass.
    expect(firstSees({ clefs: ['bass'], muted: false, lanes: { name: ['bass'], place: ['bass'] } }, empty())).toBe('bass');
  });

  it('no settings at all but progress (cleared settings, a restored device): the clefs played', () => {
    expect(firstSees(null, progress('bass'))).toBe('bass');
    expect(firstSees(null, progress('treble'))).toBe('treble');
    expect(firstSees(null, progress('treble', 'bass'))).toBe('both');
  });

  it('an imported or synced progress code counts: its clefs are on the switch, whatever this device had', () => {
    // A device that was treble-only imports a code from a child who reads bass.
    expect(firstSees({ clefs: ['treble'], muted: false }, progress('treble', 'bass'))).toBe('both');
    expect(firstSees(null, progress('bass'))).toBe('bass');
  });

  it('once the child touches the switch, that choice wins and is remembered', () => {
    const store = memoryStore();
    const settings = loadSettings(store, undefined, progress('bass'));
    expect(loadMenuClef(store, inferMenuClef(settings, progress('bass'), false))).toBe('bass');
    saveMenuClef(store, 'treble');
    expect(loadMenuClef(store, inferMenuClef(settings, progress('bass'), false))).toBe('treble');
  });

  it('reading what to show never changes the old per-game choices', () => {
    const store = memoryStore();
    store.setItem(SETTINGS_KEY, JSON.stringify({ clefs: ['treble'], muted: false, lanes: { name: ['bass'], place: ['treble'] } }));
    const settings = loadSettings(store, undefined, progress('bass'));
    const before = JSON.stringify(settings);
    inferMenuClef(settings, progress('bass'), true);
    expect(JSON.stringify(settings)).toBe(before);
    expect(lanesFor(settings, 'name')).toEqual(['bass']);
  });
});

describe('"Almost yours" is only said once something is earned', () => {
  it('nothing earned: no', () => {
    expect(hasEarned(empty())).toBe(false);
    const p = empty();
    p['name']!.items['name:treble:G4'] = { ...item, best: 0 };
    expect(hasEarned(p)).toBe(false);
  });
  it('one silver note anywhere: yes', () => {
    expect(hasEarned(progress('treble'))).toBe(true);
  });
});
