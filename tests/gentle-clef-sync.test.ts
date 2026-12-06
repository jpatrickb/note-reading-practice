// The gentle clef start and sync (#137): the rule reads progress, and `clefsSeen` is local settings, so a merge
// of a device where bass has joined with a still-gentle one keeps both clefs, whichever side is merged into which.

import { describe, expect, it } from 'vitest';
import { type Profile, decodeProfileSections, encodeProfile } from '../src/core/codec';
import { type StudentState, nameEngine } from '../src/core/engine';
import { gentleClefs } from '../src/core/gentleClef';
import { mergeProfiles } from '../src/core/merge';
import { CORE_MODES } from '../src/core/modes';
import { DEFAULT_SETTINGS, SETTINGS_KEY, type KeyValueStore, loadSettings, saveSettings } from '../src/core/storage';
import { type SyncDeps, syncRound } from '../src/core/syncClient';
import { DAY, T0 } from './helpers';
import { BUILD_TIME, fakeServer, storeProfile } from './syncFake';

const CODE = 'plum-tiger-river-kite-42';
const set = nameEngine.set;
const BOTH = ['treble', 'bass'] as const;

/** A Name It model with `silver` silver notes (answered, medal earned) in the given clef lane. */
function name(lanes: Partial<Record<'treble' | 'bass', number>>): StudentState {
  const s = nameEngine.newStudent();
  for (const [clef, count] of Object.entries(lanes) as ['treble' | 'bass', number][]) {
    set.groups[clef]!.slice(0, count).forEach((item, k) => {
      s.items[item.id] = { ...s.items[item.id]!, unlocked: true, n: 12 + k, c: 11, best: 1, last: T0 - k * DAY, silverDay: 3 + k, m: 3, s: 80, rt: 1500 };
    });
  }
  return s;
}
const profile = (n: StudentState): Profile => ({ name: n, letters: CORE_MODES.find((m) => m.id === 'letters')!.engine.newStudent() }) as unknown as Profile;
const decoded = (p: Profile) => decodeProfileSections(encodeProfile(p, T0), T0);

const joined = () => profile(name({ treble: 6, bass: 2 })); // bass has joined and been played
const gentle = () => profile(name({ treble: 4 })); // treble only, still gentle

describe('merging a joined device with a still-gentle one', () => {
  for (const [label, device, other] of [
    ['joined merged into gentle', gentle(), joined()],
    ['gentle merged into joined', joined(), gentle()],
  ] as const) {
    it(`${label}: both clefs, and they stay in`, () => {
      const merged = mergeProfiles(device, decoded(other), T0);
      expect(gentleClefs(BOTH, set, merged.name)).toEqual(['treble', 'bass']);
      // Merging again, or in the other direction, changes nothing about the clefs.
      const again = mergeProfiles(merged, decoded(device), T0);
      expect(gentleClefs(BOTH, set, again.name)).toEqual(['treble', 'bass']);
    });
  }

  it('a still-gentle device stays gentle when merged with another gentle one', () => {
    const merged = mergeProfiles(gentle(), decoded(profile(name({ treble: 3 }))), T0);
    expect(gentleClefs(BOTH, set, merged.name)).toEqual(['treble']);
  });

  it('a real sync round, in both orders, lands both clefs on both devices', async () => {
    for (const [mine, theirs] of [
      [gentle(), joined()],
      [joined(), gentle()],
    ] as const) {
      const server = fakeServer();
      storeProfile(server, CODE, theirs, T0);
      const d: { profile: Profile } = { profile: mine };
      const deps = { fetch: server.fetch, now: () => T0, buildTime: BUILD_TIME, getProfile: () => d.profile, applyProfile: (p: Profile) => void (d.profile = p) } as SyncDeps;
      expect((await syncRound(CODE, deps)).kind).toBe('synced');
      expect(gentleClefs(BOTH, set, d.profile.name)).toEqual(['treble', 'bass']);
      const stored = decodeProfileSections(server.records.get(CODE)!.progress, T0).profile;
      expect(gentleClefs(BOTH, set, stored.name)).toEqual(['treble', 'bass']);
    }
  });
});

describe('clefsSeen is never touched by sync', () => {
  it('a sync round leaves the settings (and so clefsSeen) as they were', async () => {
    const data = new Map<string, string>();
    const store: KeyValueStore = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
    saveSettings(store, { ...DEFAULT_SETTINGS, clefsSeen: ['name:bass'] });
    const before = data.get(SETTINGS_KEY);
    const server = fakeServer();
    storeProfile(server, CODE, joined(), T0);
    const d: { profile: Profile } = { profile: gentle() };
    const deps = { fetch: server.fetch, now: () => T0, buildTime: BUILD_TIME, getProfile: () => d.profile, applyProfile: (p: Profile) => void (d.profile = p) } as SyncDeps;
    await syncRound(CODE, deps);
    expect(data.get(SETTINGS_KEY)).toBe(before);
    expect(loadSettings(store).clefsSeen).toEqual(['name:bass']);
    // Nothing of the settings is in what the server holds.
    expect(server.records.get(CODE)!.progress).not.toContain('clefsSeen');
  });
});
