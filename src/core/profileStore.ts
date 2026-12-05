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

/** The one-level "undo the load" copy (#186, undoLoad.ts). Local only; a reset deletes it. */
export const UNDO_KEY = 'nrp:v1:load-undo';

export function randomId(): string {
  try {
    const bytes = crypto.getRandomValues(new Uint8Array(9));
    return Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('');
  } catch {
    return Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
}

/** How many unusable stored texts are kept aside per key (oldest dropped). */
export const MAX_ASIDE = 3;

/** Keep a copy of stored text that is about to be overwritten but cannot be used (damaged, or from a newer game), best effort, bounded. */
export function keepAside(store: KeyValueStore, key: string, raw: string): boolean {
  try {
    const slots = Array.from({ length: MAX_ASIDE }, (_, i) => `${key}:unreadable${i === 0 ? '' : i + 1}`);
    const held = slots.map((k) => store.getItem(k));
    if (held.includes(raw)) return true;
    for (let i = MAX_ASIDE - 1; i > 0; i--) {
      const older = held[i - 1];
      if (older !== null && older !== undefined) store.setItem(slots[i]!, older);
    }
    store.setItem(slots[0]!, raw);
    return true;
  } catch {
    return false; // no room for a copy: the caller must then leave the text where it is
  }
}

/** Before progress is replaced on purpose: keep aside any mode's stored text this build cannot read. */
export function setAsideUnusable(store: KeyValueStore, modes: readonly CoreMode[] = CORE_MODES): boolean {
  for (const m of modes) {
    try {
      const key = stateKey(m.engine);
      const raw = store.getItem(key);
      if (raw !== null && ['newer', 'bad'].includes(parseState(raw, m.engine).kind) && !keepAside(store, key, raw)) return false;
    } catch {
      return false; // unreadable storage: nothing is replaced
    }
  }
  return true;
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
  /** What this tab's own copy of each mode looked like (as text) when it last read or wrote storage: unchanged since = no local answers to protect. */
  private readonly mine = new Map<string, string>();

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
      const parsed = parseState(raw, m.engine);
      // Only text this build understood counts as "read": anything else is looked at again (and never overwritten) on the first save.
      if (parsed.kind === 'ok' || parsed.kind === 'none') this.seen.set(stateKey(m.engine), raw);
      else this.seen.delete(stateKey(m.engine));
      profile[m.id] = parsed.kind === 'ok' ? parsed.state : m.engine.newStudent();
      this.mine.set(stateKey(m.engine), JSON.stringify(profile[m.id]));
    }
    return profile as Profile;
  }

  /**
   * Was the progress replaced in another tab since this one last loaded or refreshed? Only a generation that is
   * present and different counts. A missing one (storage cleared or evicted under an open tab) is not a replacement:
   * this tab keeps its progress. (It does not write its own id back: with an older id that could make the current
   * tab look stale and cost it newer progress.)
   */
  isStale(): boolean {
    const gen = this.get(GEN_KEY);
    return typeof gen === 'string' && gen !== this.gen;
  }

  /**
   * The generation this tab's progress belongs to. It changes when this tab replaces the progress itself (a load, a
   * restore, a reset) or takes up another tab's replacement, which `isStale` cannot see (it only compares with storage).
   * A sync round remembers it when it reads the progress and gives up if it differs before a send (#175).
   */
  get generation(): string | null {
    return this.gen;
  }

  /** Has anything been saved by another tab since this one last read or wrote (or was the progress replaced)? */
  behind(): boolean {
    if (this.isStale()) return true;
    return this.modes.some((m) => {
      const key = stateKey(m.engine);
      const raw = this.get(key);
      return raw !== undefined && this.seen.has(key) && raw !== this.seen.get(key);
    });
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
    let memText: string; // what this tab's own copy looks like afterwards
    let adopt: StudentState | null = null;
    if (raw === this.seen.get(key)) {
      text = JSON.stringify(state);
      memText = text;
    } else {
      const stored = parseState(raw, mode.engine);
      if (stored.kind === 'newer') return 'newer';
      // Damaged text with no room to keep a copy is not overwritten: the progress stays in memory.
      if (stored.kind === 'bad' && raw !== null && !keepAside(this.store, key, raw)) return 'failed';
      const merged = stored.kind === 'ok' ? mergeStates(state, stored.state) : state;
      text = JSON.stringify(merged);
      if (!live && merged !== state) adopt = merged;
      memText = !live || merged === state ? text : JSON.stringify(state);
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
    this.mine.set(key, memText);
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

  /**
   * Take up what other tabs saved. A newer generation replaces this tab's progress outright (in place, so every
   * reference stays valid); the same generation merges, which never lowers anything. Call only at a safe moment:
   * never while a session runs. No toasts or medals come from this; it only changes numbers.
   */
  refresh(profile: Record<string, StudentState | undefined>): RefreshOutcome {
    const gen = this.get(GEN_KEY);
    if (gen === undefined) return 'same';
    if (typeof gen === 'string' && gen !== this.gen) {
      this.gen = gen;
      for (const m of this.modes) {
        const key = stateKey(m.engine);
        const raw = this.get(key);
        if (raw === undefined) continue;
        const stored = parseState(raw, m.engine);
        // A mode whose stored text cannot be used keeps what this tab holds: never swap good memory for a fresh learner.
        if (stored.kind === 'newer' || stored.kind === 'bad') {
          this.seen.delete(key);
          continue;
        }
        this.seen.set(key, raw);
        const next = stored.kind === 'ok' ? stored.state : m.engine.newStudent();
        const mine = profile[m.id];
        if (mine) assignState(mine, next);
        else profile[m.id] = next;
        this.mine.set(key, JSON.stringify(next));
      }
      return 'replaced';
    }
    let changed = false;
    for (const m of this.modes) {
      const key = stateKey(m.engine);
      const raw = this.get(key);
      if (raw === undefined || raw === this.seen.get(key)) continue;
      const stored = parseState(raw, m.engine);
      const mine = profile[m.id];
      // Text this build cannot use is not "read": the next save looks at it again (and never overwrites it).
      if (stored.kind === 'newer' || stored.kind === 'bad') this.seen.delete(key);
      else this.seen.set(key, raw);
      if (stored.kind !== 'ok') continue;
      if (!mine) {
        profile[m.id] = stored.state;
        this.mine.set(key, JSON.stringify(stored.state));
        changed = true;
      } else {
        const now = JSON.stringify(mine);
        // Always the merge. A tab that has answered nothing since it last read or wrote storage also takes the stored runs
        // as they are, since only real concurrent answers should shorten a run. Nothing else is taken wholesale: storage can
        // hold less than this tab does (an older build overwrote it, a save failed, storage was cleared).
        const next = mergeStates(mine, stored.state);
        if (now === this.mine.get(key) && stored.state.runs) next.runs = { ...stored.state.runs };
        if (JSON.stringify(next) !== now) {
          assignState(mine, next);
          changed = true;
        }
        this.mine.set(key, JSON.stringify(mine));
      }
    }
    return changed ? 'merged' : 'same';
  }

  /** The progress was replaced on purpose by this tab through other code (a restore wrote the keys and the generation): follow it. */
  adoptGeneration(): void {
    this.gen = this.get(GEN_KEY) ?? null;
    for (const m of this.modes) {
      const key = stateKey(m.engine);
      const raw = this.get(key) ?? null;
      if (['ok', 'none'].includes(parseState(raw, m.engine).kind)) this.seen.set(key, raw);
      else this.seen.delete(key);
      this.mine.delete(key); // memory was replaced by code outside this class: unknown, so merged (not adopted) next time
    }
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
    if (!setAsideUnusable(this.store, touched)) return 'failed';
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
    for (const m of touched) {
      this.seen.set(stateKey(m.engine), JSON.stringify(profile[m.id]));
      this.mine.set(stateKey(m.engine), JSON.stringify(profile[m.id]));
    }
    return 'replaced';
  }

  /** Erase all progress on purpose (the adults' reset): every other tab drops what it holds. */
  reset(): 'replaced' | 'failed' {
    const keys = this.modes.map((m) => stateKey(m.engine));
    const gen = this.makeId();
    const before = this.get(GEN_KEY);
    if (!setAsideUnusable(this.store, this.modes)) return 'failed';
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
    try {
      this.store.removeItem(UNDO_KEY); // the replaced progress is not kept on a device that was reset on purpose
    } catch {
      // Stale by its generation anyway: never offered.
    }
    this.gen = gen;
    for (const k of keys) this.seen.set(k, null);
    return 'replaced';
  }
}
