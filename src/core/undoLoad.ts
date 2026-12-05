// "Undo the load" (#186). Loading a progress code replaces some modes' progress on this device. Just after it
// does, the replaced modes are kept as one undo copy (local only: never synced, never in a code), so a mistaken
// load of an old code can be put back. One level: a new load replaces the copy; undoing removes it.
//
// The copy is tied to the generation the load created (#154). Any later deliberate replacement (another load, a
// sync restore, a reset, an undo) changes the generation, which makes the copy stale, so a stale copy is never
// offered even if it could not be deleted. It also expires after a week.

import { type DecodedCode, type Profile, decodeProfileSections, encodeProfile, mergeImport } from './codec';
import type { StudentState } from './engine';
import { GEN_KEY, type ProfileStore } from './profileStore';
import type { KeyValueStore } from './storage';

export const UNDO_KEY = 'nrp:v1:load-undo';
export const UNDO_MAX_AGE_MS = 7 * 86_400_000;
/** A bigger stored copy is not read (no real progress is near it). */
export const MAX_UNDO_CHARS = 200_000;
const FUTURE_SLACK_MS = 24 * 3_600_000;

export interface UndoCopy {
  /** When the replaced progress was last on this device (the moment of the load). */
  at: number;
  decoded: DecodedCode;
}

/**
 * Keep the progress a load just replaced. `before` is the device's profile as it was, `ids` the modes the load
 * replaced, `gen` the generation the load created. Returns false (nothing kept, any older copy removed if possible)
 * when there is nothing to keep or storage refuses: the load itself is not affected.
 */
export function keepUndoCopy(store: KeyValueStore, before: Readonly<Record<string, StudentState | undefined>>, ids: readonly string[], gen: string | null, now: number): boolean {
  try {
    const kept: Record<string, StudentState | undefined> = {};
    for (const id of ids) kept[id] = before[id];
    const progress = encodeProfile(kept, now);
    const decoded = decodeProfileSections(progress, now);
    if (gen === null || decoded.present.length === 0) {
      store.removeItem(UNDO_KEY);
      return false;
    }
    store.setItem(UNDO_KEY, JSON.stringify({ at: now, gen, progress }));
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
    const { at, gen, progress } = v as { at?: unknown; gen?: unknown; progress?: unknown };
    if (typeof at !== 'number' || !Number.isFinite(at) || typeof gen !== 'string' || typeof progress !== 'string') return null;
    if (at > now + FUTURE_SLACK_MS || now - at > UNDO_MAX_AGE_MS) return null;
    if (store.getItem(GEN_KEY) !== gen) return null;
    const decoded = decodeProfileSections(progress, now);
    if (decoded.unreadable > 0 || decoded.present.length === 0) return null;
    if (encodeProfile(mergeImport(current, decoded), now) === encodeProfile(current, now)) return null;
    return { at, decoded };
  } catch {
    return null;
  }
}

export type UndoOutcome = { kind: 'undone'; profile: Profile } | { kind: 'none' } | { kind: 'failed' };

/** Put the copy back as a deliberate replace (new generation: other windows and waiting sync rounds drop what they hold), then forget it. */
export function undoLoad(store: KeyValueStore, ps: ProfileStore, current: Profile, now: number): UndoOutcome {
  const copy = readUndoCopy(store, current, now);
  if (!copy) return { kind: 'none' };
  const next = mergeImport(current, copy.decoded);
  if (ps.replace(next, copy.decoded.present) !== 'replaced') return { kind: 'failed' };
  try {
    store.removeItem(UNDO_KEY);
  } catch {
    // Stale by its generation now.
  }
  return { kind: 'undone', profile: next };
}
