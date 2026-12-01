// Local persistence. v0 uses localStorage; the interface lets us swap in IndexedDB later.
// Each game mode keeps its own learner model under its own key (`nrp:v1:state[:<mode id>]`; Name It
// keeps the original, unsuffixed key so progress saved before there were modes still loads).

import type { Profile } from './codec';
import { type Engine, type StudentState, nameEngine } from './engine';
import { CORE_MODES, type CoreMode } from './modes';
import type { Clef } from './music';
import { type ThemeId, isThemeId } from './themes';

const STATE_KEY = 'nrp:v1:state';
export const SETTINGS_KEY = 'nrp:v1:settings';

/** A game mode's id (`CoreMode.id`): 'name', 'letters', ... */
export type ModeId = string;

export const DEFAULT_MODE: ModeId = 'name';

export interface Settings {
  /**
   * The clefs last chosen. Name It's own choice (from before modes had their own) and the default
   * for any other mode that has clef lanes; see `lanesFor`.
   */
  clefs: Clef[];
  muted: boolean;
  /** Game mode chosen on the home screen; absent (or no longer a known mode) = Name It. */
  mode?: ModeId;
  /** Per-mode lane choice (clefs), by mode id; a mode without an entry uses `clefs`. */
  lanes?: Record<ModeId, Clef[]>;
  /** Visual theme; missing = the default theme. */
  theme?: ThemeId;
  /** Calm mode: no ambient motion, small celebrations. Missing = off (the OS reduced-motion setting also turns it on). */
  calm?: boolean;
  /** Ids of the songs whose "new song unlocked" moment has already been shown (see src/core/songs.ts), so it fires once. */
  songsSeen?: string[];
  /** `<mode id>:<clef>` for each "clef notes are joining in" message already shown (#137), so it appears once per clef per mode. */
  clefsSeen?: string[];
  /** Ids of the songs played start to finish with no wrong key at least once (the first-time celebration, #52). Per device. */
  songsClean?: string[];
}

/** New players choose Both, which starts gently: one clef first (see gentleClef.ts). */
export const DEFAULT_SETTINGS: Settings = { clefs: ['treble', 'bass'], muted: false };

/** What each loaded `Settings` object looked like when it was last read from or written to storage: the base of its three-way merge (`saveSettings`). */
const settingsBase = new WeakMap<Settings, Settings>();

/** The default before Both (#137): kept for a player who has progress but never saved a clef choice. */
const LEGACY_CLEFS: readonly Clef[] = ['treble'];

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Name It keeps the original key so existing progress loads unchanged. */
export function stateKey(engine: Engine): string {
  return engine.set.id === 'name' ? STATE_KEY : `${STATE_KEY}:${engine.set.id}`;
}

function readJson<T>(store: KeyValueStore, key: string): T | null {
  try {
    const raw = store.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** What a stored learner model text is: usable (repaired so it can never crash the game, see `Engine.normalize`), absent, written by a newer game, or damaged. */
export type StoredState = { kind: 'ok'; state: StudentState } | { kind: 'none' } | { kind: 'newer' } | { kind: 'bad' };

export function parseState(raw: string | null, engine: Engine): StoredState {
  if (!raw) return { kind: 'none' };
  let saved: StudentState;
  try {
    saved = JSON.parse(raw) as StudentState;
  } catch {
    return { kind: 'bad' };
  }
  if (typeof saved !== 'object' || saved === null) return { kind: 'bad' };
  if (typeof saved.version === 'number' && saved.version > 1) return { kind: 'newer' };
  // Version 1 (a save with no version but real items is a partial write of version 1).
  const usable = saved.version === 1 || (saved.version === undefined && typeof saved.items === 'object' && saved.items !== null);
  if (!usable) return { kind: 'bad' };
  try {
    return { kind: 'ok', state: engine.normalize(saved) };
  } catch {
    return { kind: 'bad' };
  }
}

/** A saved learner model, repaired so it can never crash the game (see `Engine.normalize`); fresh if there is none or it is unusable. */
export function loadState(store: KeyValueStore, engine: Engine = nameEngine): StudentState {
  let raw: string | null = null;
  try {
    raw = store.getItem(stateKey(engine));
  } catch {
    // Blocked storage: a fresh learner.
  }
  const parsed = parseState(raw, engine);
  return parsed.kind === 'ok' ? parsed.state : engine.newStudent();
}

export function saveState(store: KeyValueStore, state: StudentState, engine: Engine = nameEngine): void {
  try {
    store.setItem(stateKey(engine), JSON.stringify(state));
  } catch {
    // Storage full or blocked (private mode): keep playing; progress just won't persist.
  }
}

export function clearState(store: KeyValueStore, engine: Engine = nameEngine): void {
  store.removeItem(stateKey(engine));
}

// ───────────────────────────── the whole profile (every mode) ─────────────────────────────

/** Every mode's learner model, loaded (or fresh). */
export function loadProfile(store: KeyValueStore, modes: readonly CoreMode[] = CORE_MODES): Profile {
  const profile: Record<string, StudentState> = {};
  for (const m of modes) profile[m.id] = loadState(store, m.engine);
  return profile as Profile;
}

/** Save every mode in the profile (or only the listed ones). */
export function saveProfile(
  store: KeyValueStore,
  profile: Readonly<Record<string, StudentState | undefined>>,
  modes: readonly CoreMode[] = CORE_MODES,
): void {
  for (const m of modes) {
    const state = profile[m.id];
    if (state) saveState(store, state, m.engine);
  }
}

export function clearProfile(store: KeyValueStore, modes: readonly CoreMode[] = CORE_MODES): void {
  for (const m of modes) clearState(store, m.engine);
}

// ───────────────────────────── settings ─────────────────────────────

const CLEFS: readonly Clef[] = ['treble', 'bass'];

/** Valid clefs in canonical order, or null if there are none. */
function cleanClefs(value: unknown): Clef[] | null {
  if (!Array.isArray(value)) return null;
  const clefs = CLEFS.filter((c) => value.includes(c));
  return clefs.length > 0 ? clefs : null;
}

/** Did this device ever save a clef choice (rather than `Settings.clefs` being a default filled in on load)? */
export function hasSavedClefs(store: KeyValueStore): boolean {
  const saved = readJson<Record<string, unknown>>(store, SETTINGS_KEY);
  return typeof saved === 'object' && saved !== null && !Array.isArray(saved) && cleanClefs(saved.clefs) !== null;
}

/**
 * Saved settings, repaired: a missing or malformed field takes its default, and a saved mode that is
 * not a known one (an old build's, or one this build no longer has) falls back to Name It.
 */
export function loadSettings(store: KeyValueStore, modes: readonly CoreMode[] = CORE_MODES, profile?: Profile): Settings {
  const saved = readJson<Record<string, unknown>>(store, SETTINGS_KEY);
  const raw = typeof saved === 'object' && saved !== null && !Array.isArray(saved) ? saved : {};
  const settings = { ...DEFAULT_SETTINGS, ...raw } as Settings;
  // No saved clef choice: a new player gets Both; someone who has already played keeps what they had (treble).
  const played = !!profile && Object.values(profile).some((s) => s && Object.values(s.items).some((it) => it.n > 0));
  settings.clefs = cleanClefs(raw.clefs) ?? [...(played ? LEGACY_CLEFS : DEFAULT_SETTINGS.clefs)];
  if (typeof settings.muted !== 'boolean') settings.muted = DEFAULT_SETTINGS.muted;
  if (typeof settings.mode !== 'string' || !modes.some((m) => m.id === settings.mode)) delete settings.mode;
  if (!isThemeId(settings.theme)) delete settings.theme; // e.g. a theme that was removed
  if (typeof settings.calm !== 'boolean') delete settings.calm;
  if (Array.isArray(raw.songsSeen)) settings.songsSeen = [...new Set(raw.songsSeen.filter((x): x is string => typeof x === 'string'))];
  else delete settings.songsSeen;
  if (Array.isArray(raw.clefsSeen)) settings.clefsSeen = [...new Set(raw.clefsSeen.filter((x): x is string => typeof x === 'string'))];
  else delete settings.clefsSeen;
  if (Array.isArray(raw.songsClean)) settings.songsClean = [...new Set(raw.songsClean.filter((x): x is string => typeof x === 'string'))];
  else delete settings.songsClean;
  const lanes: Record<ModeId, Clef[]> = {};
  if (typeof raw.lanes === 'object' && raw.lanes !== null && !Array.isArray(raw.lanes)) {
    for (const [id, value] of Object.entries(raw.lanes)) {
      const clefs = cleanClefs(value);
      if (clefs) lanes[id] = clefs;
    }
  }
  if (Object.keys(lanes).length > 0) settings.lanes = lanes;
  else delete settings.lanes;
  settingsBase.set(settings, structuredClone(settings));
  return settings;
}

const SET_FIELDS = ['songsSeen', 'clefsSeen', 'songsClean'] as const;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Settings from two tabs. `base` is what this tab last saw in storage, `mine` is this tab's now, `stored` is in storage
 * now. A field this tab changed is this tab's; any other field is whatever is stored (so another tab's change survives).
 * "Seen" lists only grow (union), and lane choices merge per game mode.
 */
export function mergeSettings(base: Settings, mine: Settings, stored: Settings): Settings {
  const out: Record<string, unknown> = { ...stored };
  const b = base as unknown as Record<string, unknown>;
  const m = mine as unknown as Record<string, unknown>;
  for (const k of new Set([...Object.keys(m), ...Object.keys(b)])) {
    if ((SET_FIELDS as readonly string[]).includes(k) || k === 'lanes' || same(m[k], b[k])) continue;
    if (m[k] === undefined) delete out[k];
    else out[k] = m[k];
  }
  for (const k of SET_FIELDS) {
    const union = [...new Set([...(stored[k] ?? []), ...(mine[k] ?? [])])];
    if (union.length > 0) out[k] = union;
    else delete out[k];
  }
  const lanes: Record<ModeId, Clef[]> = { ...stored.lanes };
  for (const id of Object.keys(mine.lanes ?? {})) if (!same(mine.lanes?.[id], base.lanes?.[id])) lanes[id] = mine.lanes![id]!;
  if (Object.keys(lanes).length > 0) out.lanes = lanes;
  else delete out.lanes;
  return out as unknown as Settings;
}

/** What is stored now; a stored file with no clef choice (an older player's) keeps this tab's rather than taking the new-player default. */
function storedSettings(store: KeyValueStore, mine: Settings): Settings {
  const saved = readJson<unknown>(store, SETTINGS_KEY);
  // Nothing readable stored (missing or damaged): this tab's settings are the settings, as they were before tabs were merged.
  if (typeof saved !== 'object' || saved === null || Array.isArray(saved)) return structuredClone(mine);
  const stored = loadSettings(store);
  if (!cleanClefs((saved as { clefs?: unknown }).clefs)) stored.clefs = mine.clefs;
  return stored;
}

/** Make `target` hold exactly `source`'s fields (the same object stays, so the app keeps its reference). */
function assignInPlace(target: Settings, source: Settings): void {
  for (const k of Object.keys(target)) delete (target as unknown as Record<string, unknown>)[k];
  Object.assign(target, source);
}

/**
 * Save settings without undoing another tab's change: what is stored now is read first, and only the fields this
 * tab changed since it last read or saved them go over it. `settings` is updated to the merged result.
 * (A settings object that did not come from `loadSettings` counts as all changed, so it is written as it is.)
 */
export function saveSettings(store: KeyValueStore, settings: Settings): void {
  try {
    const base = settingsBase.get(settings) ?? ({} as Settings);
    const merged = mergeSettings(base, settings, storedSettings(store, settings));
    const text = JSON.stringify(merged);
    if (store.getItem(SETTINGS_KEY) !== text) store.setItem(SETTINGS_KEY, text);
    assignInPlace(settings, merged);
    settingsBase.set(settings, structuredClone(merged));
  } catch {
    // Ignore; see saveState.
  }
}

/** Take up what another tab saved: this tab's settings become the stored ones. Returns whether anything changed. */
export function refreshSettings(store: KeyValueStore, settings: Settings): boolean {
  const stored = storedSettings(store, settings);
  const merged = mergeSettings(settingsBase.get(settings) ?? ({} as Settings), settings, stored);
  const changed = !same(merged, settings);
  if (changed) assignInPlace(settings, merged);
  settingsBase.set(settings, structuredClone(stored));
  return changed;
}

/** The clefs chosen for a mode: its own choice, else the clefs last chosen anywhere. */
export function lanesFor(settings: Settings, modeId: ModeId): Clef[] {
  return cleanClefs(settings.lanes?.[modeId]) ?? cleanClefs(settings.clefs) ?? [...DEFAULT_SETTINGS.clefs];
}

/** Remember a mode's clef choice (and make it the default for modes that have none yet). */
export function setLanes(settings: Settings, modeId: ModeId, clefs: readonly Clef[]): void {
  const clean = cleanClefs(clefs) ?? [...DEFAULT_SETTINGS.clefs];
  settings.lanes = { ...settings.lanes, [modeId]: clean };
  settings.clefs = clean;
}

/** Ask the browser not to evict our data (matters on iPad Safari; see design §6). */
export async function requestPersistence(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
