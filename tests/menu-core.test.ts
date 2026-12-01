import { describe, expect, it } from 'vitest';
import { CLEF_CHOICES, MENU_CLEF_KEY, choiceOfClefs, clefBlockedReason, clefsOfChoice, loadMenuClef, saveMenuClef } from '../src/core/menuClef';
import { MENU_KEY, loadMenuOn, menuFromQuery, resolveMenuSwitch, saveMenuOn, stripMenuParam } from '../src/core/menuSwitch';
import { nameEngine } from '../src/core/engine';
import { TEACHING_ORDER } from '../src/core/items';
import { snowEngine } from '../src/core/snowman';
import { snowmanMode } from '../src/ui/snowman';
import { wordDecoderMode } from '../src/ui/wordDecoder';
import { DEFAULT_SETTINGS, SETTINGS_KEY, lanesFor, loadSettings, saveSettings, setLanes } from '../src/core/storage';

const memoryStore = () => {
  const data = new Map<string, string>();
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
};
const brokenStore = {
  getItem: (): string | null => {
    throw new Error('blocked');
  },
  setItem: (): void => {
    throw new Error('blocked');
  },
  removeItem: (): void => {},
};

describe('the hidden menu switch', () => {
  it('reads ?menu=new and ?menu=old, and nothing else', () => {
    expect(menuFromQuery('?menu=new')).toBe('new');
    expect(menuFromQuery('?debug&menu=old')).toBe('old');
    expect(menuFromQuery('')).toBeNull();
    expect(menuFromQuery('?menu=maybe')).toBeNull();
    expect(menuFromQuery('?menus=new')).toBeNull();
  });

  it('is on by default (#146): nothing stored, a stored new, or blocked storage', () => {
    expect(loadMenuOn(memoryStore())).toBe(true);
    expect(loadMenuOn(brokenStore)).toBe(true);
    const store = memoryStore();
    saveMenuOn(store, true);
    expect(loadMenuOn(store)).toBe(true);
    expect(resolveMenuSwitch('', memoryStore())).toEqual({ on: true, cleaned: null });
  });

  it('a device that chose the old menu keeps it, and ?menu=new brings the new one back', () => {
    const store = memoryStore();
    store.setItem(MENU_KEY, 'old');
    expect(resolveMenuSwitch('', store)).toEqual({ on: false, cleaned: null });
    expect(resolveMenuSwitch('?menu=new', store)).toEqual({ on: true, cleaned: '' });
    expect(resolveMenuSwitch('', store).on).toBe(true);
    expect(resolveMenuSwitch('?menu=old', store).on).toBe(false);
    store.setItem(MENU_KEY, 'something else');
    expect(loadMenuOn(store)).toBe(true);
  });

  it('?menu=new turns it on and remembers it under its own key', () => {
    const store = memoryStore();
    expect(resolveMenuSwitch('?menu=new', store)).toEqual({ on: true, cleaned: '' });
    expect(store.data.get(MENU_KEY)).toBe('new');
    // A later visit with no query keeps it on (this is what survives the home-screen app).
    expect(resolveMenuSwitch('', store)).toEqual({ on: true, cleaned: null });
  });

  it('?menu=old turns it back off and remembers that', () => {
    const store = memoryStore();
    saveMenuOn(store, true);
    expect(resolveMenuSwitch('?menu=old', store).on).toBe(false);
    expect(loadMenuOn(store)).toBe(false);
    expect(resolveMenuSwitch('', store).on).toBe(false);
  });

  it('strips only the menu parameter, keeping the others', () => {
    expect(stripMenuParam('?menu=new')).toBe('');
    expect(stripMenuParam('?debug&menu=new&x=1')).toBe('?debug=&x=1');
    expect(resolveMenuSwitch('?debug=&menu=new', memoryStore()).cleaned).toBe('?debug=');
  });

  it('tidies a junk value without changing the setting', () => {
    const store = memoryStore();
    saveMenuOn(store, false);
    expect(resolveMenuSwitch('?menu=huh', store)).toEqual({ on: false, cleaned: '' });
  });

  it('never throws on blocked storage', () => {
    expect(() => saveMenuOn(brokenStore, true)).not.toThrow();
    expect(resolveMenuSwitch('?menu=old', brokenStore).on).toBe(false); // lasts for this visit
  });

  it('does not touch the Settings (the switch is not part of a save or a sync)', () => {
    const store = memoryStore();
    resolveMenuSwitch('?menu=new', store);
    expect(store.data.has(SETTINGS_KEY)).toBe(false);
  });
});

describe('the new menu clef switch', () => {
  it('maps a choice to clefs and back', () => {
    expect(clefsOfChoice('treble')).toEqual(['treble']);
    expect(clefsOfChoice('bass')).toEqual(['bass']);
    expect(clefsOfChoice('both')).toEqual(['treble', 'bass']);
    for (const c of CLEF_CHOICES) expect(choiceOfClefs(clefsOfChoice(c))).toBe(c);
  });

  it('follows the app default (Both, #137) until the switch is used', () => {
    expect(choiceOfClefs(DEFAULT_SETTINGS.clefs)).toBe('both');
    expect(loadMenuClef(memoryStore(), choiceOfClefs(loadSettings(memoryStore()).clefs))).toBe('both');
  });

  it('uses the fallback until chosen, then remembers the choice under its own key', () => {
    const store = memoryStore();
    expect(loadMenuClef(store, 'treble')).toBe('treble');
    expect(loadMenuClef(store, 'both')).toBe('both');
    saveMenuClef(store, 'bass');
    expect(loadMenuClef(store, 'treble')).toBe('bass');
    expect(store.data.get(MENU_CLEF_KEY)).toBe('bass');
  });

  it('ignores a junk value and survives blocked storage', () => {
    const store = memoryStore();
    store.setItem(MENU_CLEF_KEY, 'sideways');
    expect(loadMenuClef(store, 'both')).toBe('both');
    expect(loadMenuClef(brokenStore, 'bass')).toBe('bass');
    expect(() => saveMenuClef(brokenStore, 'both')).not.toThrow();
  });

  it('leaves the per-mode choices exactly as they were, so the old menu loses nothing', () => {
    const store = memoryStore();
    const settings = loadSettings(store);
    setLanes(settings, 'name', ['bass']);
    setLanes(settings, 'place', ['treble', 'bass']);
    saveSettings(store, settings);
    const before = store.data.get(SETTINGS_KEY);
    saveMenuClef(store, 'treble');
    expect(store.data.get(SETTINGS_KEY)).toBe(before);
    const after = loadSettings(store);
    expect(lanesFor(after, 'name')).toEqual(['bass']);
    expect(lanesFor(after, 'place')).toEqual(['treble', 'bass']);
  });

  it('says kindly when a game is not open in the chosen clef', () => {
    expect(clefBlockedReason(['treble'], ['treble'])).toBeNull();
    expect(clefBlockedReason(['treble', 'bass'], ['bass'])).toBeNull(); // Both plays what is open
    expect(clefBlockedReason(['bass'], ['treble'])).toBe('Not open in Bass yet. Try Treble!');
    expect(clefBlockedReason(['treble'], ['bass'])).toBe('Not open in Treble yet. Try Bass!');
    expect(clefBlockedReason(['treble', 'bass'], [])).toBe('Not open in Treble or Bass yet.');
  });
});

describe('Bass chosen on the new menu starts the clef-based games correctly', () => {
  const silver = { unlocked: true, m: 2, s: 80, n: 8, c: 8, last: 0, rt: 1500, best: 1 as const, silverDay: 1 };
  const name = nameEngine.newStudent();
  for (const id of TEACHING_ORDER.bass.slice(0, 9)) name.items[`name:bass:${id}`] = { ...silver };
  const profile = { name, letters: nameEngine.newStudent(), snow: snowEngine.newStudent() } as never;

  it('Word Decoder plays its bass lane, and is not open in treble', () => {
    expect(wordDecoderMode.availability(profile).ok).toBe(true);
    expect(wordDecoderMode.clefOpen(profile, 'bass')).toBe(true);
    expect(wordDecoderMode.clefOpen(profile, 'treble')).toBe(false);
    expect(wordDecoderMode.groups(['bass'], profile)).toEqual(['bass']);
  });

  it('Snowman plays spelling plus the bass staff', () => {
    expect(snowmanMode.availability(profile).ok).toBe(true);
    expect(snowmanMode.clefOpen(profile, 'bass')).toBe(true);
    expect(snowmanMode.groups(['bass'], profile)).toEqual(['spell', 'bass']);
  });
});
