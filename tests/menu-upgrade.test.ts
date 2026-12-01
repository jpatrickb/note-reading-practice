// Promoting the new menu to the default (#146): what an existing player first sees on the clef switch.
// The rule is "nobody loses a clef they use". The old per-game choices are never touched (so ?menu=old is exactly as it was).

import { describe, expect, it } from 'vitest';
import { nameEngine } from '../src/core/engine';
import { hasEarned } from '../src/core/menuSuggest';
import { type ClefChoice, clefsOfChoice, inferMenuClef, loadMenuClef, saveMenuClef } from '../src/core/menuClef';
import { gentleClefs } from '../src/core/gentleClef';
import { SETTINGS_KEY, lanesFor, loadSettings, saveSettings, setLanes } from '../src/core/storage';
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
  return loadMenuClef(store, inferMenuClef(settings, profile));
}

/** What the game then plays under that choice (the gentle start), for Name It. */
const plays = (choice: string, profile: Profile) => gentleClefs(clefsOfChoice(choice as ClefChoice), nameEngine.set, profile['name'], profile['name']);

/** One visit of the app: load settings the way the app does, show the switch, then save settings (any save writes the defaults back). */
function visit(store: ReturnType<typeof memoryStore>, profile: Profile): string {
  const settings = loadSettings(store, undefined, profile);
  const shown = loadMenuClef(store, inferMenuClef(settings, profile));
  saveSettings(store, settings);
  return shown;
}

describe('what an existing player first sees on the new menu', () => {
  it('a brand-new player: Both (the gentle start decides what is really played)', () => {
    expect(firstSees(null, empty())).toBe('both');
  });

  it('REGRESSION: a new child answers treble from the gentle start and reloads: still Both, so bass can join', () => {
    const store = memoryStore();
    expect(visit(store, empty())).toBe('both');
    const day = 86_400_000;
    for (let reload = 0; reload < 4; reload++) {
      // each reload comes after more treble answers (and a day later), and every visit saves settings (mute, theme, songs seen...)
      const profile = progress('treble');
      profile['name']!.items['name:treble:C4']!.n += reload;
      profile['name']!.items['name:treble:C4']!.last += reload * day;
      expect(visit(store, profile)).toBe('both');
    }
    // and from Both the gentle start adds bass once treble is solid
    const solid = progress('treble');
    for (const id of ['E4', 'D4', 'F4', 'G4']) solid['name']!.items[`name:treble:${id}`] = { ...item };
    expect(plays('both', progress('treble'))).toEqual(['treble']);
    expect(plays('both', solid)).toEqual(['treble', 'bass']);
  });

  it('treble progress with no saved choice, and treble progress that arrives by import or sync: Both', () => {
    expect(firstSees(null, progress('treble'))).toBe('both');
    const store = memoryStore();
    visit(store, empty());
    expect(visit(store, progress('treble'))).toBe('both'); // an import replaced the progress under the same settings
  });

  it('a lanes-less Treble is only a default or an old build\'s: Both, and the gentle start still begins in treble', () => {
    expect(firstSees({ clefs: ['treble'], muted: false }, progress('treble'))).toBe('both');
    expect(plays('both', progress('treble'))).toEqual(['treble']);
  });

  it('treble chosen on the old menu (a lanes entry) stays Treble', () => {
    expect(firstSees({ clefs: ['treble'], muted: false, lanes: { name: ['treble'] } }, progress('treble'))).toBe('treble');
  });

  it('bass only is never dropped into treble', () => {
    expect(firstSees({ clefs: ['bass'], muted: false, lanes: { name: ['bass'] } }, progress('bass'))).toBe('bass');
    expect(firstSees({ clefs: ['bass'], muted: false }, progress('bass'))).toBe('bass'); // from before modes had lanes: Bass can never be a default
    expect(firstSees({ clefs: ['bass'], muted: false }, empty())).toBe('bass');
  });

  it('bass progress with no saved choice shows Both but the game still starts on bass (gentle start)', () => {
    expect(firstSees(null, progress('bass'))).toBe('both');
    expect(plays('both', progress('bass'))).toEqual(['bass']);
    // and it stays that way across reloads
    const store = memoryStore();
    expect(visit(store, progress('bass'))).toBe('both');
    expect(visit(store, progress('bass'))).toBe('both');
  });

  it('a saved Both stays Both', () => {
    expect(firstSees({ clefs: ['treble', 'bass'], muted: false }, progress('treble'))).toBe('both');
    expect(firstSees({ clefs: ['treble', 'bass'], muted: false, lanes: { name: ['treble', 'bass'] } }, progress('treble', 'bass'))).toBe('both');
  });

  it('mixed per game keeps every clef in use: bass in one game and treble in another is Both', () => {
    const mixed = { clefs: ['treble'], muted: false, lanes: { name: ['bass'], place: ['treble'] } };
    expect(firstSees(mixed, progress('bass'))).toBe('both');
    expect(firstSees({ clefs: ['bass'], muted: false, lanes: { name: ['bass'], place: ['bass'] } }, empty())).toBe('bass');
  });

  it('a chosen Bass plus imported treble progress keeps both clefs', () => {
    expect(firstSees({ clefs: ['bass'], muted: false, lanes: { name: ['bass'] } }, progress('treble', 'bass'))).toBe('both');
  });

  it('once the child touches the switch, that choice wins and is remembered', () => {
    const store = memoryStore();
    const settings = loadSettings(store, undefined, progress('bass'));
    saveMenuClef(store, 'treble');
    expect(loadMenuClef(store, inferMenuClef(settings, progress('bass')))).toBe('treble');
  });

  it('reading what to show never changes the old per-game choices', () => {
    const store = memoryStore();
    store.setItem(SETTINGS_KEY, JSON.stringify({ clefs: ['treble'], muted: false, lanes: { name: ['bass'], place: ['treble'] } }));
    const settings = loadSettings(store, undefined, progress('bass'));
    const before = JSON.stringify(settings);
    inferMenuClef(settings, progress('bass'));
    expect(JSON.stringify(settings)).toBe(before);
    expect(lanesFor(settings, 'name')).toEqual(['bass']);
  });
});

describe('every writer of clefs: only the old menu\'s clef buttons make a choice', () => {
  // src/core/storage.ts:170 loadSettings fills `clefs` with a default; :244 saveSettings writes the whole object back.
  // src/core/storage.ts:273 setLanes (called only from src/ui/app.ts:676, the old menu's Treble/Bass/Both buttons) is the one real choice.
  const profile = () => progress('treble');
  const cases: [string, (s: ReturnType<typeof loadSettings>) => void][] = [
    ['muting (app.ts muteButton)', (s) => void (s.muted = true)],
    ['a theme (theme screen)', (s) => void (s.theme = 'space')],
    ['calm mode', (s) => void (s.calm = true)],
    ['choosing a game on the old menu (mode)', (s) => void (s.mode = 'letters')],
    ['a song told once (songsSeen)', (s) => void (s.songsSeen = ['twinkle'])],
    ['a clean song (songsClean)', (s) => void (s.songsClean = ['twinkle'])],
    ['a clef joining message (clefsSeen)', (s) => void (s.clefsSeen = ['name:bass'])],
  ];
  for (const [name, change] of cases) {
    it(`${name} saves a default clef but the menu still shows Both`, () => {
      const store = memoryStore();
      const settings = loadSettings(store, undefined, profile()); // played: the default filled in is Treble
      change(settings);
      saveSettings(store, settings);
      expect(JSON.parse(store.getItem(SETTINGS_KEY)!).clefs).toEqual(['treble']); // the default really is written back
      expect(visit(store, profile())).toBe('both');
    });
  }

  it('the old menu\'s clef button is a real choice and narrows the switch', () => {
    const store = memoryStore();
    const settings = loadSettings(store, undefined, empty());
    setLanes(settings, 'name', ['bass']);
    saveSettings(store, settings);
    expect(visit(store, empty())).toBe('bass');
  });

  it('a progress code, sync or import never writes settings (it replaces progress only)', () => {
    const store = memoryStore();
    visit(store, empty());
    const before = store.getItem(SETTINGS_KEY);
    visit(store, progress('treble', 'bass'));
    expect(JSON.parse(store.getItem(SETTINGS_KEY)!).clefs).toEqual(JSON.parse(before!).clefs);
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
