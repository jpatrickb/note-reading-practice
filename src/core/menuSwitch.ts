// The switch for the home menu (#136, #146): the new menu is the default. `?menu=old` brings the old one
// back (a safety net for this release; it can be removed after v0.1.0) and `?menu=new` returns. The choice
// is remembered on the device under its own key (not in Settings, so it never travels with a progress code
// or a sync), which also keeps it alive in the home-screen app. Only a stored 'old' keeps the old menu:
// nothing stored, 'new', or unreadable storage all get the new one.

import type { KeyValueStore } from './storage';

export const MENU_KEY = 'nrp:v1:menu';

/** What a URL query asks for: 'new', 'old', or null when it says nothing (or something else). */
export function menuFromQuery(search: string): 'new' | 'old' | null {
  const v = new URLSearchParams(search).get('menu');
  return v === 'new' || v === 'old' ? v : null;
}

/** Is the new menu on? Yes, unless the old one was asked for and remembered. Unreadable storage means the new one. */
export function loadMenuOn(store: KeyValueStore): boolean {
  try {
    return store.getItem(MENU_KEY) !== 'old';
  } catch {
    return true;
  }
}

export function saveMenuOn(store: KeyValueStore, on: boolean): void {
  try {
    store.setItem(MENU_KEY, on ? 'new' : 'old');
  } catch {
    // Storage blocked: the switch just lasts for this visit.
  }
}

/** The query string without `menu` (other parameters, like `debug`, stay), and '' when nothing is left. */
export function stripMenuParam(search: string): string {
  const params = new URLSearchParams(search);
  params.delete('menu');
  const rest = params.toString();
  return rest ? `?${rest}` : '';
}

/**
 * Read the switch at start-up: apply `?menu=` if present (and remember it), else use what was
 * remembered. `cleaned` is the query to put back in the address bar (null = nothing to change).
 */
export function resolveMenuSwitch(search: string, store: KeyValueStore): { on: boolean; cleaned: string | null } {
  const asked = menuFromQuery(search);
  if (asked === null) {
    // A `menu` parameter with a junk value is still removed, so the address stays tidy.
    const junk = new URLSearchParams(search).has('menu');
    return { on: loadMenuOn(store), cleaned: junk ? stripMenuParam(search) : null };
  }
  saveMenuOn(store, asked === 'new');
  return { on: asked === 'new', cleaned: stripMenuParam(search) };
}
