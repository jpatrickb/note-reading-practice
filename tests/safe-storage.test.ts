import { describe, expect, it } from 'vitest';
import { MemoryStore, resolveLocalStore } from '../src/core/safeStorage';
import { ProfileStore } from '../src/core/profileStore';
import { loadSettings, saveSettings } from '../src/core/storage';

const blocked = () => ({
  get localStorage(): Storage {
    throw new DOMException('denied', 'SecurityError');
  },
});

describe('MemoryStore', () => {
  it('stores, reads, overwrites and removes', () => {
    const m = new MemoryStore();
    expect(m.getItem('a')).toBeNull();
    m.setItem('a', '1');
    m.setItem('a', '2');
    expect(m.getItem('a')).toBe('2');
    m.removeItem('a');
    expect(m.getItem('a')).toBeNull();
  });
});

describe('resolveLocalStore', () => {
  it('returns the real storage, untouched, when it works', () => {
    const real = new MemoryStore() as unknown as Storage;
    const r = resolveLocalStore({ localStorage: real });
    expect(r.persistent).toBe(true);
    expect(r.store).toBe(real);
  });
  it('falls back to memory when reaching storage throws', () => {
    const r = resolveLocalStore(blocked());
    expect(r.persistent).toBe(false);
    r.store.setItem('k', 'v');
    expect(r.store.getItem('k')).toBe('v');
  });
  it('falls back to memory when storage is null', () => {
    expect(resolveLocalStore({ localStorage: null as unknown as Storage }).persistent).toBe(false);
  });
  it('keeps settings and progress working on the fallback (merge, generation)', () => {
    const { store } = resolveLocalStore(blocked());
    const settings = loadSettings(store);
    settings.muted = true;
    saveSettings(store, settings);
    expect(loadSettings(store).muted).toBe(true);
    const ps = new ProfileStore(store);
    const profile = ps.load();
    expect(ps.saveAll(profile)).toBe('saved');
    expect(ps.isStale()).toBe(false);
  });
});

describe('storage that is full', () => {
  const full = Object.assign(new MemoryStore(), {
    setItem() {
      throw new DOMException('full', 'QuotaExceededError');
    },
  });
  it('settings keep their value in memory and nothing throws', () => {
    const s = loadSettings(full);
    s.muted = true;
    expect(() => saveSettings(full, s)).not.toThrow();
    expect(s.muted).toBe(true);
  });
  it('progress reports failed, and keeps the state in memory', () => {
    const ps = new ProfileStore(full);
    const profile = ps.load();
    expect(ps.saveAll(profile)).toBe('failed');
    expect(ps.replace(profile, Object.keys(profile))).toBe('failed');
    expect(ps.reset()).toBe('failed');
  });
});
