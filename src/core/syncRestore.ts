// Restore the pre-sync backup (#138). Client sync keeps one rolling copy of this device's progress
// from just before a sync merge (BACKUP_KEY, see syncClient.ts). This reads it strictly and puts it
// back, never losing anything: the current progress becomes the new backup first, so a restore can
// itself be undone. A backup that can't be read is left alone, not deleted, and nothing is changed.

import { type DecodedCode, type Profile, decodeProfileSections, encodeProfile } from './codec';
import { CORE_MODES } from './modes';
import { GEN_KEY, randomId, setAsideUnusable } from './profileStore';
import { type KeyValueStore, loadProfile, stateKey } from './storage';
import { BACKUP_KEY, BUILD_SLACK_MS, SYNC_KEY, loadSync } from './syncClient';

/** A backup bigger than this (characters of stored text) is not read: no real progress code is near it. */
export const MAX_BACKUP_CHARS = 200_000;
/** The backup's date may be this far ahead of this device's clock before it is called doubtful. */
const FUTURE_SLACK_MS = 24 * 3_600_000;

export type GoodBackup = { ok: true; at: number | null; progress: string; decoded: DecodedCode };
export type Backup =
  | GoodBackup
  /** `none`: nothing stored. `big` and `bad`: something is there but can't be used (it is left alone). */
  | { ok: false; reason: 'none' | 'big' | 'bad' };

/** Is a stored time one a real clock could have written (not in the future, not before the build's era)? */
export function plausibleBackupTime(at: unknown, now: number, buildTime: number): at is number {
  return typeof at === 'number' && Number.isFinite(at) && at <= now + FUTURE_SLACK_MS && at >= buildTime - BUILD_SLACK_MS;
}

/** Read the backup strictly. `at` is null when its date is doubtful (the progress itself may still be fine). */
export function readBackup(store: KeyValueStore, now: number, buildTime: number): Backup {
  let raw: string | null;
  try {
    raw = store.getItem(BACKUP_KEY);
  } catch {
    return { ok: false, reason: 'bad' };
  }
  if (raw === null) return { ok: false, reason: 'none' };
  if (raw.length > MAX_BACKUP_CHARS) return { ok: false, reason: 'big' };
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return { ok: false, reason: 'bad' };
    const { at, progress } = v as { at?: unknown; progress?: unknown };
    if (typeof progress !== 'string' || progress.length === 0) return { ok: false, reason: 'bad' };
    const when = plausibleBackupTime(at, now, buildTime) ? at : null;
    const decoded = decodeProfileSections(progress, when ?? now);
    // Part of it written by a newer game: restoring would silently drop that part, so don't.
    if (decoded.unreadable > 0) return { ok: false, reason: 'bad' };
    return { ok: true, at: when, progress, decoded };
  } catch {
    return { ok: false, reason: 'bad' };
  }
}

/**
 * What restoring leaves on this device: exactly the backup (a game it doesn't mention was not started then).
 * That drops play since the sync, which is why the current progress is kept as the new backup first.
 */
export const restoredProfile = (_current: Profile, backup: GoodBackup): Profile => backup.decoded.profile;

const same = (a: Profile, b: Profile, now: number): boolean => encodeProfile(a, now) === encodeProfile(b, now);

/** What the Save screen shows: a backup that would change something, a problem with the stored one, or nothing. */
export type RestoreOffer = { kind: 'offer'; backup: GoodBackup } | { kind: 'problem'; reason: 'big' | 'bad' } | null;

export function restoreOffer(store: KeyValueStore, current: Profile, now: number, buildTime: number): RestoreOffer {
  const b = readBackup(store, now, buildTime);
  if (!b.ok) return b.reason === 'none' ? null : { kind: 'problem', reason: b.reason };
  return same(restoredProfile(current, b), current, now) ? null : { kind: 'offer', backup: b };
}

export type RestoreOutcome =
  | { kind: 'restored'; profile: Profile; syncWasOn: boolean }
  | { kind: 'unreadable' }
  /** A write failed or did not read back: everything was put back as it was. */
  | { kind: 'failed' }
  /** A write failed and putting things back failed too: the progress in memory is the old one; free space and try again. */
  | { kind: 'stuck' }
  | { kind: 'same' };

export interface RestoreHooks {
  /** Turn sync off on this device (the code is forgotten). */
  syncOff(): void;
  /** Sync's settings were put back in storage: re-read them. */
  syncReload(): void;
  /** A new profile generation id (tests pass their own). */
  newId?(): string;
  /** The restored progress is saved and read back: use it. */
  commit(p: Profile): void;
}

/**
 * Put the backup back, all or nothing. Every key this touches is snapshotted first. The steps: the current
 * progress becomes the new backup, sync goes off, the restored progress is written (strictly: a failed write
 * is seen, unlike saveProfile), then everything is read back and compared. On any failure or mismatch all of
 * it is rolled back (progress, backup, sync's on/off state). If the rollback itself can't write, `stuck`: the
 * caller keeps its in-memory progress and asks for space.
 */
export function restoreBackup(store: KeyValueStore, current: Profile, now: number, buildTime: number, hooks: RestoreHooks): RestoreOutcome {
  const b = readBackup(store, now, buildTime);
  if (!b.ok) return { kind: 'unreadable' };
  const after = restoredProfile(current, b);
  if (same(after, current, now)) return { kind: 'same' };

  const keys = [BACKUP_KEY, SYNC_KEY, GEN_KEY, ...CORE_MODES.map((m) => stateKey(m.engine))];
  let snapshot: [string, string | null][];
  try {
    snapshot = keys.map((k) => [k, store.getItem(k)]);
  } catch {
    return { kind: 'unreadable' };
  }
  const syncWasOn = loadSync(store, now) !== null;
  const gen = (hooks.newId ?? randomId)();
  if (!setAsideUnusable(store, CORE_MODES)) return { kind: 'failed' }; // progress this build cannot read is kept aside before it is replaced; no room for a copy = nothing is replaced
  const newBackup = JSON.stringify({ at: now, progress: encodeProfile(current, now) });

  const rollback = (): boolean => {
    try {
      for (const [k, v] of snapshot) {
        if (store.getItem(k) === v) continue;
        if (v === null) store.removeItem(k);
        else store.setItem(k, v);
      }
      return snapshot.every(([k, v]) => store.getItem(k) === v);
    } catch {
      return false;
    }
  };

  try {
    store.setItem(BACKUP_KEY, newBackup);
    hooks.syncOff();
    for (const m of CORE_MODES) {
      const st = after[m.id];
      if (st) store.setItem(stateKey(m.engine), JSON.stringify(st));
    }
    // A restore replaces on purpose (#154): a new generation makes every other tab drop what it holds, so none can merge the progress it replaced back in.
    store.setItem(GEN_KEY, gen);
    const ok =
      store.getItem(BACKUP_KEY) === newBackup &&
      store.getItem(SYNC_KEY) === null &&
      store.getItem(GEN_KEY) === gen &&
      encodeProfile(loadProfile(store), now) === encodeProfile(after, now);
    if (!ok) throw new Error('read back differs');
  } catch {
    const back = rollback();
    hooks.syncReload();
    return { kind: back ? 'failed' : 'stuck' };
  }
  hooks.commit(after);
  return { kind: 'restored', profile: after, syncWasOn };
}

/** Say when the backup was made, carefully: a date we can't trust is not shown as fact. */
export function describeBackupTime(at: number | null, now: number, ago: (then: number, now: number) => string): string {
  if (at === null) return 'Its date is unclear, because this device’s clock was off when it was made.';
  const day = new Date(at).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
  return `It was made ${ago(at, now)} (${day}).`;
}
