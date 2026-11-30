// The new menu's one clef switch (#136): Treble / Bass / Both for every clef-based game.
//
// It is stored under its OWN key, so the per-mode choices in Settings (`lanes`) stay exactly as they
// were and switching back to the old menu loses nothing. What a player starts with when nothing has
// been chosen yet is `fallback` (today: the clefs last chosen anywhere); the default and the gentle
// start are #137's to decide.

import type { Clef } from './music';
import type { KeyValueStore } from './storage';

export type ClefChoice = 'treble' | 'bass' | 'both';
export const CLEF_CHOICES: readonly ClefChoice[] = ['treble', 'bass', 'both'];

export const MENU_CLEF_KEY = 'nrp:v1:menu-clef';

export const clefsOfChoice = (c: ClefChoice): Clef[] => (c === 'both' ? ['treble', 'bass'] : [c]);
export const choiceOfClefs = (clefs: readonly Clef[]): ClefChoice => (clefs.length === 2 ? 'both' : clefs[0] === 'bass' ? 'bass' : 'treble');

export function loadMenuClef(store: KeyValueStore, fallback: ClefChoice): ClefChoice {
  try {
    const v = store.getItem(MENU_CLEF_KEY);
    return CLEF_CHOICES.find((c) => c === v) ?? fallback;
  } catch {
    return fallback;
  }
}

export function saveMenuClef(store: KeyValueStore, choice: ClefChoice): void {
  try {
    store.setItem(MENU_CLEF_KEY, choice);
  } catch {
    // Storage blocked: the choice lasts for this visit.
  }
}

/** "Not open in Treble yet": null when a chosen clef is open, else a kind sentence naming where it is. */
export function clefBlockedReason(chosen: readonly Clef[], open: readonly Clef[]): string | null {
  if (chosen.some((c) => open.includes(c))) return null;
  const name = (c: Clef) => (c === 'treble' ? 'Treble' : 'Bass');
  const where = chosen.length === 2 ? 'Treble or Bass' : name(chosen[0]!);
  const other = open.length === 0 ? '' : ` Try ${open.length === 2 ? 'Treble or Bass' : name(open[0]!)}!`;
  return `Not open in ${where} yet.${other}`;
}
