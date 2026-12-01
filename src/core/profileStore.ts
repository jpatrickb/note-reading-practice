// Saving progress when more than one tab of this browser is open (#154).
//
// Each tab keeps its own in-memory profile, and every tab shares one storage. So a save must never be a
// blind overwrite: it re-reads what is stored and merges (the per-mode merge in merge.ts is commutative,
// idempotent and never lowers a level), unless nobody else wrote since this tab last did, which is the
// usual case and costs one string compare.
//
// Deliberate replacements (loading a code, restoring a backup, a reset) are not merged: they must win. They
// change the profile's *generation*, an id stored next to the progress. A tab whose generation is older holds
// progress that was replaced: it never writes (so it cannot bring the old progress back, in storage or through
// a sync round) and takes the stored progress as its own at the next safe moment (`refresh`).
//
// While a session runs (`live`), a save writes the merged result to storage but leaves this tab's memory
// alone, so nothing changes under the running engine; the next `refresh` after the session folds it in.

import { type Profile } from './codec';
import type { StudentState } from './engine';
import { mergeStates } from './merge';
import { CORE_MODES, type CoreMode } from './modes';
import { type KeyValueStore, parseState, stateKey } from './storage';

/** The profile generation (an opaque id) shared by every tab. Missing = nothing was ever replaced. */
export const GEN_KEY = 'nrp:v1:gen';

export function randomId(): string {
  try {
    const bytes = crypto.getRandomValues(new Uint8Array(9));
    return Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('');
  } catch {
    return Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
}

/** Every key that holds progress state or its generation (what a `storage` event must be about to matter). */
export const progressKeys = (modes: readonly CoreMode[] = CORE_MODES): string[] => [GEN_KEY, ...modes.map((m) => stateKey(m.engine))];

export type SaveOutcome =
  | 'saved'
  /** The progress was replaced elsewhere (this tab's generation is old): nothing was written. */
  | 'stale'
  /** Storage holds progress from a newer version of the game: it is left alone. */
  | 'newer'
  /** Storage refused the write (full, blocked): the progress is still in memory. */
  | 'failed';

export type RefreshOutcome = 'same' | 'merged' | 'replaced';

/** Make `target` hold exactly `source` (the same object stays, so everything that holds it sees the new numbers). */
export function assignState(target: StudentState, source: StudentState): void {
  for (const k of Object.keys(target)) delete (target as unknown as Record<string, unknown>)[k];
  Object.assign(target, source);
}

export class ProfileStore {
  /** The generation this tab's progress belongs to. */
  private gen: string | null = null;
  /** The text each key held when this tab last wrote or read it: unchanged since = nobody else wrote, no merge needed. */
  private readonly seen = new Map<string, string | null>();

  constructor(
    private readonly store: KeyValueStore,
    private readonly modes: readonly CoreMode[] = CORE_MODES,
    private readonly makeId: () => string = randomId,
  ) {}

  private get(key: string): string | null | undefined {
    try {
      return this.store.getItem(key);
    } catch {
      return undefined; // unreadable: callers fail closed
    }
  }

  /** Read every mode (a fresh learner where there is none) and remember what was read. */
  load(): Profile {
    this.gen = this.get(GEN_KEY) ?? null;
    const profile: Record<string, StudentState> = {};
    for (const m of this.modes) {
      const raw = this.get(stateKey(m.engine)) ?? null;
      this.seen.set(stateKey(m.engine), raw);
      const parsed = parseState(raw, m.engine);
      profile[m.id] = parsed.kind === 'ok' ? parsed.state : m.engine.newStudent();
    }
    return profile as Profile;
  }

  /** Was the progress replaced in another tab since this one last loaded or refreshed? */
  isStale(): boolean {
    const gen = this.get(GEN_KEY);
    return gen !== undefined && gen !== this.gen;
  }

  /**
   * Save one mode. Unchanged storage since our last write: plain write. Otherwise another tab wrote: merge
   * what it saved into `state`'s result first. `live` = a session is running on this state: it is not touched
   * (the merged result goes to storage only).
   */
  saveMode(state: StudentState, mode: CoreMode, live: boolean): SaveOutcome {
    if (this.isStale()) return 'stale';
    const key = stateKey(mode.engine);
    const raw = this.get(key);
    if (raw === undefined) return 'failed';
    let text: string;
    let adopt: StudentState | null = null;
    if (raw === this.seen.get(key)) {
      text = JSON.stringify(state);
    } else {
      const stored = parseState(raw, mode.engine);
      if (stored.kind === 'newer') return 'newer';
      if (stored.kind === 'bad' && raw !== null) this.keepDamaged(key, raw);
      const merged = stored.kind === 'ok' ? mergeStates(state, stored.state) : state;
      text = JSON.stringify(merged);
      if (!live && merged !== state) adopt = merged;
    }
    try {
      if (text !== raw) this.store.setItem(key, text);
    } catch {
      return 'failed';
    }
    if (adopt) assignState(state, adopt);
    // Only when this tab's memory holds everything stored can the next save skip the merge.
    if (!live || raw === this.seen.get(key)) this.seen.set(key, text);
    else this.seen.delete(key);
    return 'saved';
  }

  /** Save every mode in the profile (sync applies a whole merged profile at once). */
  saveAll(profile: Readonly<Record<string, StudentState | undefined>>, live = false): SaveOutcome {
    let out: SaveOutcome = 'saved';
    for (const m of this.modes) {
      const state = profile[m.id];
      if (!state) continue;
      const r = this.saveMode(state, m, live);
      if (r !== 'saved') out = r;
    }
    return out;
  }

  /** A stored text that cannot be read is about to be overwritten: keep one copy, best effort. */
  private keepDamaged(key: string, raw: string): void {
    try {
      this.store.setItem(`${key}:unreadable`, raw);
    } catch {
      // Storage is full; the unreadable text goes, as it would have before.
    }
  }

  /**
   * Take up what other tabs saved. A newer generation replaces this tab's progress outright (in place, so every
   * reference stays valid); the same generation merges, which never lowers anything. Call only at a safe moment:
   * never while a session runs. No toasts or medals come from this; it only changes numbers.
   */
  refresh(profile: Record<string, StudentState | undefined>): RefreshOutcome {
    const gen = this.get(GEN_KEY);
    if (gen === undefined) return 'same';
    if (gen !== this.gen) {
      const fresh = this.load();
      for (const m of this.modes) {
        const mine = profile[m.id];
        if (mine) assignState(mine, fresh[m.id]!);
        else profile[m.id] = fresh[m.id]!;
      }
      return 'replaced';
    }
    let changed = false;
    for (const m of this.modes) {
      const key = stateKey(m.engine);
      const raw = this.get(key);
      if (raw === undefined || raw === this.seen.get(key)) continue;
      this.seen.set(key, raw);
      const stored = parseState(raw, m.engine);
      const mine = profile[m.id];
      if (stored.kind !== 'ok') continue;
      if (!mine) {
        profile[m.id] = stored.state;
        changed = true;
      } else {
        const merged = mergeStates(mine, stored.state);
        if (JSON.stringify(merged) !== JSON.stringify(mine)) {
          assignState(mine, merged);
          changed = true;
        }
      }
    }
    return changed ? 'merged' : 'same';
  }

  /** The progress was replaced on purpose by this tab through other code (a restore wrote the keys and the generation): follow it. */
  adoptGeneration(): void {
    this.gen = this.get(GEN_KEY) ?? null;
    for (const m of this.modes) this.seen.set(stateKey(m.engine), this.get(stateKey(m.engine)) ?? null);
  }

  /**
   * A deliberate replacement of some modes' progress (loading a code): those modes are written as given, not merged,
   * and a new generation tells every other tab to drop what it holds. All or nothing: a failed write is rolled back.
   * Fails (nothing written) if this tab is itself stale; refresh first.
   */
  replace(profile: Readonly<Record<string, StudentState | undefined>>, ids: readonly string[]): 'replaced' | 'stale' | 'failed' {
    if (this.isStale()) return 'stale';
    const touched = this.modes.filter((m) => ids.includes(m.id) && profile[m.id]);
    const keys = [GEN_KEY, ...touched.map((m) => stateKey(m.engine))];
    const before = keys.map((k) => [k, this.get(k)] as const);
    if (before.some(([, v]) => v === undefined)) return 'failed';
    const gen = this.makeId();
    try {
      for (const m of touched) this.store.setItem(stateKey(m.engine), JSON.stringify(profile[m.id]));
      this.store.setItem(GEN_KEY, gen);
      if (this.get(GEN_KEY) !== gen) throw new Error('not written');
    } catch {
      try {
        for (const [k, v] of before) {
          if (v === null) this.store.removeItem(k);
          else if (v !== undefined) this.store.setItem(k, v);
        }
      } catch {
        // Nothing more can be done; the progress in memory is intact.
      }
      return 'failed';
    }
    this.gen = gen;
    for (const m of touched) this.seen.set(stateKey(m.engine), JSON.stringify(profile[m.id]));
    return 'replaced';
  }

  /** Erase all progress on purpose (the adults' reset): every other tab drops what it holds. */
  reset(): 'replaced' | 'failed' {
    const keys = this.modes.map((m) => stateKey(m.engine));
    const gen = this.makeId();
    const before = this.get(GEN_KEY);
    try {
      this.store.setItem(GEN_KEY, gen); // first: if this fails, nothing was erased
      for (const k of keys) this.store.removeItem(k);
    } catch {
      try {
        if (before === null) this.store.removeItem(GEN_KEY);
        else if (before !== undefined) this.store.setItem(GEN_KEY, before);
      } catch {
        // Nothing more can be done.
      }
      return 'failed';
    }
    this.gen = gen;
    for (const k of keys) this.seen.set(k, null);
    return 'replaced';
  }
}
