import { describe, expect, it } from 'vitest';
import { type Profile, decodeProfile, encodeProfile, mergeImport } from '../src/core/codec';
import { CORE_MODES } from '../src/core/modes';
import { GEN_KEY, ProfileStore } from '../src/core/profileStore';
import { type KeyValueStore, loadProfile, saveProfile } from '../src/core/storage';
import { SYNC_KEY } from '../src/core/syncClient';
import { UNDO_KEY, UNDO_MAX_AGE_MS, keepUndoCopy, readUndoCopy, undoLoad } from '../src/core/undoLoad';
import { GOLDEN_CODES } from './fixtures/codes';

class Mem implements KeyValueStore {
  map = new Map<string, string>();
  full = false;
  getItem = (k: string) => this.map.get(k) ?? null;
  setItem = (k: string, v: string) => {
    if (this.full) throw new DOMException('full', 'QuotaExceededError');
    this.map.set(k, v);
  };
  removeItem = (k: string) => void this.map.delete(k);
}

const g = GOLDEN_CODES.v3Played!;
const NOW = g.decodeAt;
const played = decodeProfile(g.code, NOW);
const empty = loadProfile(new Mem());
const code = (p: Profile) => encodeProfile(p, NOW);
const nameMode = CORE_MODES.find((m) => m.id === 'name')!;

/** A device holding `played`, then a load of a fresh-learner code for Name It, done the way app.ts does it. */
function loaded(store = new Mem()) {
  saveProfile(store, played);
  let i = 0;
  const ps = new ProfileStore(store, undefined, () => `gen${++i}`);
  const before = ps.load();
  const ids = ['name'];
  const next = mergeImport(before, { profile: empty, present: ids, unreadable: 0 });
  expect(ps.replace(next, ids)).toBe('replaced');
  const kept = keepUndoCopy(store, before, ids, ps.generation, NOW);
  return { store, ps, before, next, kept };
}

describe('undo the load (#186)', () => {
  it('keeps what the load replaced and offers it', () => {
    const { store, next, kept } = loaded();
    expect(kept).toBe(true);
    const c = readUndoCopy(store, next, NOW + 1000);
    expect(c?.decoded.present).toEqual(['name']);
    expect(code(c!.decoded.profile)).toBe(code({ ...empty, name: played.name }));
  });

  it('puts back what was there, with a new generation, and forgets the copy (one level)', () => {
    const { store, ps, next } = loaded();
    const gen = store.getItem(GEN_KEY);
    const out = undoLoad(store, ps, next, NOW + 1000);
    expect(out.kind).toBe('undone');
    if (out.kind !== 'undone') return;
    expect(code(out.profile)).toBe(code(played));
    expect(code(loadProfile(store))).toBe(code(played));
    expect(store.getItem(GEN_KEY)).not.toBe(gen);
    expect(ps.generation).toBe(store.getItem(GEN_KEY));
    expect(store.getItem(UNDO_KEY)).toBeNull();
    expect(undoLoad(store, ps, out.profile, NOW + 2000).kind).toBe('none');
  });

  it('another window holding the loaded progress drops it after the undo', () => {
    const { store, ps, next } = loaded();
    const other = new ProfileStore(store);
    const mine = other.load();
    undoLoad(store, ps, next, NOW + 1000);
    expect(other.isStale()).toBe(true);
    expect(other.saveMode(mine.name, nameMode, false)).toBe('stale');
    expect(code(loadProfile(store))).toBe(code(played));
  });

  it('a later replacement (another load, a restore, a reset) makes the copy stale', () => {
    const { store, next } = loaded();
    store.setItem(GEN_KEY, 'someone-else');
    expect(readUndoCopy(store, next, NOW + 1000)).toBeNull();
  });

  it('expires after 7 days; a copy dated before the load clock or far ahead is not used', () => {
    const { store, next } = loaded();
    expect(readUndoCopy(store, next, NOW + UNDO_MAX_AGE_MS - 1000)).not.toBeNull();
    expect(readUndoCopy(store, next, NOW + UNDO_MAX_AGE_MS + 1000)).toBeNull();
    expect(readUndoCopy(store, next, NOW - 3 * 86_400_000)).toBeNull();
  });

  it('is local only: its own key, the sync settings are untouched', () => {
    const store = new Mem();
    store.setItem(SYNC_KEY, 'sync-settings');
    const { next } = loaded(store);
    expect(store.getItem(SYNC_KEY)).toBe('sync-settings');
    expect([...store.map.keys()].filter((k) => k.includes('undo'))).toEqual([UNDO_KEY]);
    expect(code(next)).not.toContain(UNDO_KEY);
  });

  it('sync on: undo is a replace and leaves the sync code alone; sync off works the same', () => {
    for (const syncOn of [true, false]) {
      const store = new Mem();
      if (syncOn) store.setItem(SYNC_KEY, '{"code":"plum-tiger-river-kite-42"}');
      const { ps, next } = loaded(store);
      expect(undoLoad(store, ps, next, NOW + 1000).kind).toBe('undone');
      expect(store.getItem(SYNC_KEY) !== null).toBe(syncOn);
    }
  });

  it('nothing is offered when undoing would change nothing', () => {
    const store = new Mem();
    saveProfile(store, played);
    const ps = new ProfileStore(store);
    const before = ps.load();
    ps.replace(before, ['name']);
    expect(keepUndoCopy(store, before, ['name'], ps.generation, NOW)).toBe(true);
    expect(readUndoCopy(store, before, NOW)).toBeNull();
  });

  it('full storage: no copy, an older copy is removed, nothing throws', () => {
    const store = new Mem();
    store.setItem(UNDO_KEY, '{"old":true}');
    saveProfile(store, played);
    store.full = true;
    expect(keepUndoCopy(store, played, ['name'], 'g', NOW)).toBe(false);
    store.full = false;
    expect(store.getItem(UNDO_KEY)).toBeNull();
  });

  it('blocked storage: keeping and reading do not throw and offer nothing', () => {
    const blocked: KeyValueStore = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(keepUndoCopy(blocked, played, ['name'], 'g', NOW)).toBe(false);
    expect(readUndoCopy(blocked, played, NOW)).toBeNull();
  });

  it('a damaged copy is not offered', () => {
    const { store, next } = loaded();
    store.setItem(UNDO_KEY, 'not json');
    expect(readUndoCopy(store, next, NOW)).toBeNull();
    store.setItem(UNDO_KEY, JSON.stringify({ at: NOW, gen: store.getItem(GEN_KEY), progress: '!!!' }));
    expect(readUndoCopy(store, next, NOW)).toBeNull();
  });

  it('a failed undo write changes nothing and keeps the copy', () => {
    const { store, ps, next } = loaded();
    store.full = true;
    expect(undoLoad(store, ps, next, NOW + 1000).kind).toBe('failed');
    store.full = false;
    expect(readUndoCopy(store, next, NOW + 1000)).not.toBeNull();
  });
});
