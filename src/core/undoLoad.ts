// "Undo the load" (#186). Loading a progress code replaces some modes' progress on this device. Just after it
// does, the replaced modes are kept as one undo copy (local only: never synced, never in a code), so a mistaken
// load of an old code can be put back. One level: a new load replaces the copy; undoing removes it; a reset deletes it.
//
// The copy holds each replaced mode's raw state (the same text the mode is stored as), not a progress code, so
// everything comes back exactly: clean runs, confusions, recent errors, lessons seen.
//
// It is tied to the generation the load created (#154). Any later deliberate replacement (another load, a sync
// restore, a reset, an undo) changes the generation, which makes the copy stale, so a stale copy is never
// offered even if it could not be deleted. It also expires after a week.

import type { Profile } from './codec';
import type { StudentState } from './engine';
import { CORE_MODES } from './modes';
import { GEN_KEY, type ProfileStore, UNDO_KEY } from './profileStore';
import { type KeyValueStore, parseState } from './storage';

export { UNDO_KEY };
export const UNDO_MAX_AGE_MS = 7 * 86_400_000;
/**
 * A copy bigger than this (characters of stored text) is not kept or read. A fully played profile is a few
 * hundred KB of state text at most, so with the progress itself this is two full profiles, well inside the ~5M
 * characters browsers allow; a store that is fuller than that refuses the write and no undo is offered.
 */
export const MAX_UNDO_CHARS = 1_500_000;
const FUTURE_SLACK_MS = 24 * 3_600_000;

export interface UndoCopy {
  /** When the replaced progress was last on this device (the moment of the load). */
  at: number;
  /** The replaced modes' progress as it was. */
  states: Record<string, StudentState>;
}

/**
 * Keep the progress a load just replaced. `before` is the device's profile as it was, `ids` the modes the load
 * replaced, `gen` the generation the load created. Returns false (nothing kept, any older copy removed if possible)
 * when there is nothing to keep, it is too big, or storage refuses: the load itself is not affected.
 */
export function keepUndoCopy(store: KeyValueStore, before: Readonly<Record<string, StudentState | undefined>>, ids: readonly string[], gen: string | null, now: number): boolean {
  try {
    const states: Record<string, string> = {};
    for (const id of ids) {
      const st = before[id];
      const mode = CORE_MODES.find((m) => m.id === id);
      if (st && mode) states[id] = JSON.stringify(st);
    }
    const text = JSON.stringify({ at: now, gen, states });
    if (gen === null || Object.keys(states).length === 0 || text.length > MAX_UNDO_CHARS) {
      store.removeItem(UNDO_KEY);
      return false;
    }
    store.setItem(UNDO_KEY, text);
    if (store.getItem(UNDO_KEY) !== text) throw new Error('not written');
    return true;
  } catch {
    try {
      store.removeItem(UNDO_KEY);
    } catch {
      // A copy that is left is stale by its generation.
    }
    return false;
  }
}

/** The undo copy, if there is a usable one that is current (nothing replaced since), fresh and would change something. */
export function readUndoCopy(store: KeyValueStore, current: Profile, now: number): UndoCopy | null {
  try {
    const raw = store.getItem(UNDO_KEY);
    if (raw === null || raw.length > MAX_UNDO_CHARS) return null;
    const v: unknown = JSON.parse(raw);
    if (typeof v !== 'object' || v === null) return null;
    const { at, gen, states: saved } = v as { at?: unknown; gen?: unknown; states?: unknown };
    if (typeof at !== 'number' || !Number.isFinite(at) || typeof gen !== 'string') return null;
    if (typeof saved !== 'object' || saved === null) return null;
    if (at > now + FUTURE_SLACK_MS || now - at > UNDO_MAX_AGE_MS) return null;
    if (store.getItem(GEN_KEY) !== gen) return null;
    const states: Record<string, StudentState> = {};
    let changes = false;
    for (const [id, text] of Object.entries(saved)) {
      const mode = CORE_MODES.find((m) => m.id === id);
      if (!mode || typeof text !== 'string') return null;
      const parsed = parseState(text, mode.engine);
      if (parsed.kind !== 'ok') return null; // damaged or from a newer game: not used (and left alone)
      states[id] = parsed.state;
      if (JSON.stringify(parsed.state) !== JSON.stringify(current[id])) changes = true;
    }
    if (Object.keys(states).length === 0 || !changes) return null;
    return { at, states };
  } catch {
    return null;
  }
}

export type UndoOutcome = { kind: 'undone'; profile: Profile } | { kind: 'none' } | { kind: 'failed' };

/** Put the copy back as a deliberate replace (new generation: other windows and waiting sync rounds drop what they hold), then forget it. */
export function undoLoad(store: KeyValueStore, ps: ProfileStore, current: Profile, now: number): UndoOutcome {
  const copy = readUndoCopy(store, current, now);
  if (!copy) return { kind: 'none' };
  const ids = Object.keys(copy.states);
  const next = { ...current, ...copy.states } as Profile;
  if (ps.replace(next, ids) !== 'replaced') return { kind: 'failed' };
  try {
    store.removeItem(UNDO_KEY);
  } catch {
    // Stale by its generation now.
  }
  return { kind: 'undone', profile: next };
}
