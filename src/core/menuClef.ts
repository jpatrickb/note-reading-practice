// The new menu's one clef switch (#136): Treble / Bass / Both for every clef-based game.
//
// It is stored under its OWN key, so the per-mode choices in Settings (`lanes`) stay exactly as they
// were and switching back to the old menu loses nothing. Until a child touches the switch there is no
// stored choice, and what they first see is worked out by `inferMenuClef` (below) from what they already
// did, so that nobody who practised a clef is started without it. The gentle start for a brand-new player
// is #137's (gentleClef.ts).

import type { Clef } from './music';
import type { Profile } from './codec';
import type { KeyValueStore, Settings } from './storage';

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

/** The clefs a learner has actually answered in, read from item ids like `name:bass:C4` (any mode whose ids name a clef). */
export function practisedClefs(profile: Readonly<Record<string, { items: Record<string, { n: number }> } | undefined>>): Set<Clef> {
  const out = new Set<Clef>();
  for (const s of Object.values(profile)) {
    if (!s) continue;
    for (const [id, it] of Object.entries(s.items)) {
      if (it.n <= 0) continue;
      const parts = id.split(':');
      if (parts.includes('treble')) out.add('treble');
      if (parts.includes('bass')) out.add('bass');
    }
  }
  return out;
}

/**
 * What the new menu's clef switch shows before a child has ever touched it (nothing is stored then).
 * The rule is "nobody loses a clef they use": the union of every clef they chose for any game (the old
 * menu's per-game `lanes`), the clef choice they saved (`savedClefs`: the old menu's last choice, or the
 * both a new player saved), and every clef they have answered in (so an imported or synced code counts
 * too). Only when there is none of these (a brand-new player, or a default filled in on load), the
 * `clefs` setting decides: Both for a new player. The old per-game choices are never touched, so
 * `?menu=old` shows them as they were.
 */
export function inferMenuClef(settings: Pick<Settings, 'clefs' | 'lanes'>, profile: Profile, savedClefs: boolean): ClefChoice {
  const used = new Set<Clef>(practisedClefs(profile as never));
  for (const clefs of Object.values(settings.lanes ?? {})) for (const c of clefs) used.add(c);
  if (savedClefs) for (const c of settings.clefs) used.add(c);
  if (used.size === 0) for (const c of settings.clefs) used.add(c);
  return choiceOfClefs((['treble', 'bass'] as Clef[]).filter((c) => used.has(c)));
}
