import { describe, expect, it } from 'vitest';
import { type StudentState, dayIndex } from '../src/core/engine';
import { mergeStates } from '../src/core/merge';
import { CORE_MODES, type CoreMode } from '../src/core/modes';
import { GEN_KEY, ProfileStore, assignState } from '../src/core/profileStore';
import { DEFAULT_SETTINGS, type KeyValueStore, type Settings, loadSettings, mergeSettings, refreshSettings, saveSettings, stateKey } from '../src/core/storage';
import { DAY, T0, seededRng } from './helpers';

const NAME = CORE_MODES.find((m) => m.id === 'name')!;
const LETTERS = CORE_MODES.find((m) => m.id === 'letters')!;
const MODES = [NAME, LETTERS];

/** A store that counts what it is asked, and can be made to refuse writes (full) or reads (blocked). */
class MemStore implements KeyValueStore {
  data = new Map<string, string>();
  reads = 0;
  writes = 0;
  full = false;
  blocked = false;
  /** Writes to these keys fail (the rest still work): e.g. no room for a copy kept aside, while the progress itself would fit. */
  failKeys: ((k: string) => boolean) | null = null;
  getItem(k: string): string | null {
    if (this.blocked) throw new Error('blocked');
    this.reads++;
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    if (this.full || this.blocked || this.failKeys?.(k)) throw new Error('quota');
    this.writes++;
    this.data.set(k, v);
  }
  removeItem(k: string): void {
    if (this.blocked) throw new Error('blocked');
    this.data.delete(k);
  }
}

let idCounter = 0;
const nextId = () => `gen${++idCounter}`;

/** One open tab: its own in-memory profile and its own ProfileStore, over the shared storage. */
function openTab(store: KeyValueStore) {
  const ps = new ProfileStore(store, MODES, nextId);
  const profile = ps.load() as unknown as Record<string, StudentState>;
  return { ps, profile, playing: false, gen: 0 };
}
type Tab = ReturnType<typeof openTab>;

/** Answer a few questions of a mode the way a session does (real engine, real unlocks). */
function play(state: StudentState, mode: CoreMode, rng: () => number, now: number, count = 1): void {
  const e = mode.engine;
  for (let i = 0; i < count; i++) {
    const open = Object.keys(state.items).filter((id) => state.items[id]!.unlocked);
    const id = open[Math.floor(rng() * open.length)]!;
    const right = rng() < 0.85;
    const wrong = e.set.items.map((x) => e.answerOf(x.id)).find((a) => a !== e.answerOf(id)) ?? 'X';
    const t = now + i * 2000;
    const res = e.recordAnswer(state, id, right ? 'correct' : 'wrong', right ? e.answerOf(id) : wrong, 900 + rng() * 800, t);
    void res;
    const group = Object.entries(e.set.groups).find(([, items]) => items.some((x) => x.id === id))![0];
    e.maybeUnlock(state, group, t);
  }
}

const level = (s: StudentState, id: string) => ({ u: s.items[id]?.unlocked ?? false, b: s.items[id]?.best ?? 0 });
/** Every item of `small` is at least as far along in `big`: unlocked stays unlocked, best never lower. */
function dominates(big: StudentState, small: StudentState): string | null {
  for (const id of Object.keys(small.items)) {
    const a = level(big, id);
    const b = level(small, id);
    if (a.b < b.b) return `${id}: best ${a.b} < ${b.b}`;
    if (!a.u && b.u) return `${id}: lost its unlock`;
  }
  return null;
}
function join(into: StudentState, from: StudentState): void {
  for (const [id, it] of Object.entries(from.items)) {
    const cur = into.items[id] ?? (into.items[id] = { ...it, unlocked: false, best: 0 });
    cur.unlocked ||= it.unlocked;
    cur.best = Math.max(cur.best, it.best) as 0 | 1 | 2;
  }
}
const snapshotLevels = (s: StudentState): StudentState => {
  const out = { ...s, items: {} as StudentState['items'] };
  for (const [id, it] of Object.entries(s.items)) out.items[id] = { ...it };
  return out;
};
const stored = (store: MemStore, mode: CoreMode): StudentState => JSON.parse(store.data.get(stateKey(mode.engine))!) as StudentState;

describe('saving with other tabs open', () => {
  it('writes plainly when nobody else saved (no parse or merge)', () => {
    const store = new MemStore();
    const t = openTab(store);
    play(t.profile.name!, NAME, seededRng(1), T0, 3);
    expect(t.ps.saveMode(t.profile.name!, NAME, false)).toBe('saved');
    const reads = store.reads;
    play(t.profile.name!, NAME, seededRng(2), T0 + 1000, 2);
    expect(t.ps.saveMode(t.profile.name!, NAME, false)).toBe('saved');
    // Two reads per save (the generation and the key); nothing else.
    expect(store.reads - reads).toBe(2);
    expect(stored(store, NAME).items).toEqual(JSON.parse(JSON.stringify(t.profile.name!.items)));
  });

  it('a stale tab no longer overwrites a tab that saved after it loaded', () => {
    const store = new MemStore();
    const a = openTab(store);
    const b = openTab(store);
    play(a.profile.name!, NAME, seededRng(3), T0, 40);
    a.ps.saveMode(a.profile.name!, NAME, false);
    const afterA = snapshotLevels(stored(store, NAME));
    play(b.profile.name!, NAME, seededRng(4), T0 + DAY, 1);
    expect(b.ps.saveMode(b.profile.name!, NAME, false)).toBe('saved');
    expect(dominates(stored(store, NAME), afterA)).toBeNull();
    // Idle (not mid-session): B took A's progress in as well.
    expect(dominates(b.profile.name!, afterA)).toBeNull();
  });

  it('mid-session (live) the tab keeps its own memory but storage gets both', () => {
    const store = new MemStore();
    const a = openTab(store);
    const b = openTab(store);
    play(a.profile.name!, NAME, seededRng(5), T0, 40);
    a.ps.saveMode(a.profile.name!, NAME, false);
    const afterA = snapshotLevels(stored(store, NAME));
    const mineBefore = JSON.stringify(b.profile.name);
    play(b.profile.name!, NAME, seededRng(6), T0 + DAY, 1);
    const mine = JSON.stringify(b.profile.name);
    expect(mine).not.toBe(mineBefore);
    b.ps.saveMode(b.profile.name!, NAME, true);
    expect(JSON.stringify(b.profile.name)).toBe(mine); // not swapped under the running session
    expect(dominates(stored(store, NAME), afterA)).toBeNull();
    // Keeps merging while the other tab's progress is not in memory yet, then folds in at the next safe moment.
    play(b.profile.name!, NAME, seededRng(7), T0 + DAY + 5000, 1);
    b.ps.saveMode(b.profile.name!, NAME, true);
    expect(dominates(stored(store, NAME), afterA)).toBeNull();
    expect(b.ps.refresh(b.profile)).toBe('merged');
    expect(dominates(b.profile.name!, afterA)).toBeNull();
    expect(b.ps.refresh(b.profile)).toBe('same'); // idempotent
  });

  it('a mode only writes its own key', () => {
    const store = new MemStore();
    const a = openTab(store);
    play(a.profile.letters!, LETTERS, seededRng(8), T0, 5);
    a.ps.saveMode(a.profile.letters!, LETTERS, false);
    expect(store.data.has(stateKey(NAME.engine))).toBe(false);
  });
});

describe('deliberate replacements win', () => {
  it('a stale tab does not write, and takes the stored progress at its next safe moment', () => {
    const store = new MemStore();
    const a = openTab(store);
    const b = openTab(store);
    play(a.profile.name!, NAME, seededRng(9), T0, 60);
    a.ps.saveMode(a.profile.name!, NAME, false);
    b.ps.refresh(b.profile);
    const high = snapshotLevels(b.profile.name!);

    // A loads a code with much less progress.
    const low = NAME.engine.newStudent();
    expect(a.ps.replace({ name: low }, ['name'])).toBe('replaced');
    assignState(a.profile.name!, low);
    expect(store.data.get(GEN_KEY)).toBe('gen1'.replace(/\d+/, String(idCounter)));
    expect(b.ps.isStale()).toBe(true);

    // B (still holding the high progress) plays on: nothing is written, storage keeps the replacement.
    const before = store.data.get(stateKey(NAME.engine));
    play(b.profile.name!, NAME, seededRng(10), T0 + DAY, 2);
    expect(b.ps.saveMode(b.profile.name!, NAME, true)).toBe('stale');
    expect(store.data.get(stateKey(NAME.engine))).toBe(before);

    expect(b.ps.refresh(b.profile)).toBe('replaced');
    expect(dominates(high, b.profile.name!)).toBeNull(); // the replaced one is lower or equal
    expect(JSON.stringify(b.profile.name!.items)).toBe(JSON.stringify(low.items));
    expect(b.ps.isStale()).toBe(false);
    expect(b.ps.saveMode(b.profile.name!, NAME, false)).toBe('saved');
  });

  it('replacing one mode leaves the others as the other tabs saved them', () => {
    const store = new MemStore();
    const a = openTab(store);
    const b = openTab(store);
    play(b.profile.letters!, LETTERS, seededRng(11), T0, 10);
    b.ps.saveMode(b.profile.letters!, LETTERS, false);
    const lettersStored = JSON.stringify(stored(store, LETTERS));
    a.ps.refresh(a.profile);
    expect(a.ps.replace({ name: NAME.engine.newStudent() }, ['name'])).toBe('replaced');
    expect(JSON.stringify(stored(store, LETTERS))).toBe(lettersStored);
  });

  it('a reset empties everything and every other tab follows', () => {
    const store = new MemStore();
    const a = openTab(store);
    const b = openTab(store);
    play(a.profile.name!, NAME, seededRng(12), T0, 20);
    a.ps.saveMode(a.profile.name!, NAME, false);
    expect(a.ps.reset()).toBe('replaced');
    expect(store.data.has(stateKey(NAME.engine))).toBe(false);
    expect(b.ps.refresh(b.profile)).toBe('replaced');
    expect(b.profile.name!.items).toEqual(NAME.engine.newStudent().items);
  });

  it('a stale tab cannot replace (it must refresh first)', () => {
    const store = new MemStore();
    const a = openTab(store);
    const b = openTab(store);
    a.ps.replace({ name: NAME.engine.newStudent() }, ['name']);
    const before = [...store.data.entries()];
    expect(b.ps.replace({ name: NAME.engine.newStudent() }, ['name'])).toBe('stale');
    expect([...store.data.entries()]).toEqual(before);
  });

  it('a replacement that cannot be written changes nothing', () => {
    const store = new MemStore();
    const a = openTab(store);
    play(a.profile.name!, NAME, seededRng(13), T0, 10);
    a.ps.saveMode(a.profile.name!, NAME, false);
    const before = [...store.data.entries()];
    store.full = true;
    expect(a.ps.replace({ name: NAME.engine.newStudent() }, ['name'])).toBe('failed');
    store.full = false;
    expect([...store.data.entries()]).toEqual(before);
    expect(a.ps.isStale()).toBe(false);
  });
});

describe('old, damaged and newer data', () => {
  it('data without a generation is the same generation for every tab', () => {
    const store = new MemStore();
    store.data.set(stateKey(NAME.engine), JSON.stringify(NAME.engine.newStudent()));
    const a = openTab(store);
    const b = openTab(store);
    expect(a.ps.isStale()).toBe(false);
    expect(b.ps.saveMode(b.profile.name!, NAME, false)).toBe('saved');
  });

  it('progress from a newer version of the game is never overwritten', () => {
    const store = new MemStore();
    const a = openTab(store);
    const future = JSON.stringify({ version: 2, items: {}, extra: 'from tomorrow' });
    store.data.set(stateKey(NAME.engine), future);
    expect(a.ps.saveMode(a.profile.name!, NAME, false)).toBe('newer');
    expect(store.data.get(stateKey(NAME.engine))).toBe(future);
  });

  it('unreadable stored text is kept aside before it is overwritten', () => {
    const store = new MemStore();
    const a = openTab(store);
    store.data.set(stateKey(NAME.engine), '{"version":1,"items":{"x"');
    expect(a.ps.saveMode(a.profile.name!, NAME, false)).toBe('saved');
    expect(store.data.get(`${stateKey(NAME.engine)}:unreadable`)).toBe('{"version":1,"items":{"x"');
    expect(stored(store, NAME).version).toBe(1);
  });

  it('a full or blocked storage never throws and keeps progress in memory', () => {
    const store = new MemStore();
    const a = openTab(store);
    play(a.profile.name!, NAME, seededRng(14), T0, 5);
    const mem = JSON.stringify(a.profile.name);
    store.full = true;
    expect(a.ps.saveMode(a.profile.name!, NAME, false)).toBe('failed');
    store.full = false;
    store.blocked = true;
    expect(a.ps.saveMode(a.profile.name!, NAME, false)).toBe('failed');
    expect(a.ps.refresh(a.profile)).toBe('same');
    expect(a.ps.isStale()).toBe(false);
    expect(a.ps.reset()).toBe('failed');
    expect(JSON.stringify(a.profile.name)).toBe(mem);
    store.blocked = false;
    expect(a.ps.saveMode(a.profile.name!, NAME, false)).toBe('saved');
  });
});

describe('random interleavings of tabs (real engine)', () => {
  /** Per mode: the most any tab saved since the last replacement (a floor storage must stay above) and the most any tab that
   *  was not stale could have (a ceiling a replaced-away progress must never rise over). */
  type Ledger = { floor: StudentState; ceiling: StudentState };

  function run(seed: number, tabCount: number, steps: number) {
    const rng = seededRng(seed);
    const store = new MemStore();
    const tabs: Tab[] = Array.from({ length: tabCount }, () => openTab(store));
    const ledger: Record<string, Ledger> = {};
    for (const m of MODES) ledger[m.id] = { floor: m.engine.newStudent(), ceiling: m.engine.newStudent() };
    let now = T0;
    let replacements = 0;
    // The model's own idea of staleness, independent of the code under test: every replacement is a new generation.
    let modelGen = 0;
    const refresh = (t: Tab) => {
      t.ps.refresh(t.profile);
      t.gen = modelGen;
    };
    const joinSaved = (t: Tab, id: string, before: StudentState) => {
      if (t.gen !== modelGen) return; // a stale tab's progress belongs to a replaced generation: it may not count
      join(ledger[id]!.floor, before);
      join(ledger[id]!.ceiling, before);
    };

    const check = (what: string) => {
      for (const m of MODES) {
        const raw = store.data.get(stateKey(m.engine));
        if (!raw) continue;
        const s = stored(store, m);
        const lost = dominates(s, ledger[m.id]!.floor);
        expect(lost, `seed ${seed} after ${what}: level lost in ${m.id}`).toBeNull();
        const back = dominates(ledger[m.id]!.ceiling, s);
        expect(back, `seed ${seed} after ${what}: replaced-away progress came back in ${m.id}`).toBeNull();
      }
    };

    for (let step = 0; step < steps; step++) {
      const t = tabs[Math.floor(rng() * tabs.length)]!;
      const mode = MODES[Math.floor(rng() * MODES.length)]!;
      const r = rng();
      now += Math.floor(rng() * 3 * DAY * (rng() < 0.2 ? 1 : 0.01));
      let what: string;
      if (!t.playing && r < 0.3) {
        what = 'start';
        refresh(t);
        t.playing = true;
      } else if (t.playing && r < 0.75) {
        what = 'answer';
        play(t.profile[mode.id]!, mode, rng, now, 1 + Math.floor(rng() * 3));
        const before = snapshotLevels(t.profile[mode.id]!);
        if (t.ps.saveMode(t.profile[mode.id]!, mode, true) === 'saved') joinSaved(t, mode.id, before);
      } else if (t.playing) {
        what = 'end';
        t.playing = false;
        refresh(t);
      } else if (r < 0.5) {
        what = 'idle refresh';
        refresh(t);
      } else if (r < 0.62) {
        what = 'replace';
        refresh(t);
        // A code with its own history: lower or higher than what is stored.
        const incoming = mode.engine.newStudent();
        play(incoming, mode, rng, now, Math.floor(rng() * 60));
        if (t.ps.replace({ [mode.id]: incoming }, [mode.id]) === 'replaced') {
          replacements++;
          t.gen = ++modelGen;
          assignState(t.profile[mode.id]!, incoming);
          ledger[mode.id] = { floor: snapshotLevels(incoming), ceiling: snapshotLevels(incoming) };
        }
      } else if (r < 0.64) {
        what = 'reset';
        if (t.ps.reset() === 'replaced') {
          replacements++;
          t.gen = ++modelGen;
          const fresh = t.ps.load() as unknown as Record<string, StudentState>;
          for (const m of MODES) {
            assignState(t.profile[m.id]!, fresh[m.id]!);
            ledger[m.id] = { floor: m.engine.newStudent(), ceiling: m.engine.newStudent() };
          }
        }
      } else {
        what = 'idle save';
        const before = snapshotLevels(t.profile[mode.id]!);
        if (t.ps.saveMode(t.profile[mode.id]!, mode, false) === 'saved') joinSaved(t, mode.id, before);
      }
      check(`${what} (step ${step})`);
    }
    // Everyone settles on the same thing once all are idle and refreshed.
    for (const t of tabs) {
      t.playing = false;
      refresh(t);
    }
    for (const m of MODES) {
      const raw = store.data.get(stateKey(m.engine));
      if (!raw) continue;
      for (const t of tabs) expect(dominates(t.profile[m.id]!, snapshotLevels(stored(store, m))), `seed ${seed}: a tab is behind storage`).toBeNull();
    }
    return replacements;
  }

  it('two tabs: no level is ever lost and a replacement is never merged away (50 seeds)', () => {
    let replaced = 0;
    for (let seed = 1; seed <= 50; seed++) replaced += run(seed, 2, 80);
    expect(replaced).toBeGreaterThan(25); // the replacements really did happen
  }, 60_000);

  it('three tabs: same (50 seeds)', () => {
    let replaced = 0;
    for (let seed = 1000; seed < 1050; seed++) replaced += run(seed, 3, 90);
    expect(replaced).toBeGreaterThan(25);
  }, 60_000);

  it('is a real test: the old blind overwrite fails the same checks', () => {
    // Two tabs saving with a plain setItem lose the first one's levels.
    const store = new MemStore();
    const a = openTab(store);
    const b = openTab(store);
    play(a.profile.name!, NAME, seededRng(77), T0, 50);
    store.setItem(stateKey(NAME.engine), JSON.stringify(a.profile.name));
    const floor = snapshotLevels(a.profile.name!);
    play(b.profile.name!, NAME, seededRng(78), T0, 2);
    store.setItem(stateKey(NAME.engine), JSON.stringify(b.profile.name));
    expect(dominates(stored(store, NAME), floor)).not.toBeNull();
  });
});

describe('what each save costs (operations, not time)', () => {
  it('a plain save reads the generation and the key once and writes once; a repeat of the same text writes nothing', () => {
    const store = new MemStore();
    const t = openTab(store);
    play(t.profile.name!, NAME, seededRng(5), T0, 30);
    t.ps.saveMode(t.profile.name!, NAME, false);
    play(t.profile.name!, NAME, seededRng(6), T0 + 1000, 1);
    const [r, w] = [store.reads, store.writes];
    t.ps.saveMode(t.profile.name!, NAME, false);
    expect([store.reads - r, store.writes - w]).toEqual([2, 1]);
    const [r2, w2] = [store.reads, store.writes];
    t.ps.saveMode(t.profile.name!, NAME, false);
    expect([store.reads - r2, store.writes - w2]).toEqual([2, 0]);
  });

  it('a save after another tab wrote costs the same reads and one write (the merge is in memory), then is plain again', () => {
    const store = new MemStore();
    const t = openTab(store);
    const other = openTab(store);
    play(other.profile.name!, NAME, seededRng(7), T0, 5);
    other.ps.saveMode(other.profile.name!, NAME, false);
    play(t.profile.name!, NAME, seededRng(8), T0 + 1000, 1);
    const [r, w] = [store.reads, store.writes];
    t.ps.saveMode(t.profile.name!, NAME, false); // merges
    expect([store.reads - r, store.writes - w]).toEqual([2, 1]);
    const [r2, w2] = [store.reads, store.writes];
    play(t.profile.name!, NAME, seededRng(9), T0 + 2000, 1);
    t.ps.saveMode(t.profile.name!, NAME, false); // nobody wrote since: plain
    expect([store.reads - r2, store.writes - w2]).toEqual([2, 1]);
  });

  it('a save while the other tab keeps writing merges each time but never writes more than once or reads more than twice', () => {
    const store = new MemStore();
    const t = openTab(store);
    const other = openTab(store);
    for (let i = 0; i < 20; i++) {
      play(other.profile.name!, NAME, seededRng(100 + i), T0 + i * 1000, 1);
      other.ps.saveMode(other.profile.name!, NAME, false);
      play(t.profile.name!, NAME, seededRng(200 + i), T0 + i * 1000 + 500, 1);
      const [r, w] = [store.reads, store.writes];
      t.ps.saveMode(t.profile.name!, NAME, true);
      expect(store.reads - r).toBeLessThanOrEqual(2);
      expect(store.writes - w).toBeLessThanOrEqual(1);
    }
  });
});

describe('settings from two tabs', () => {
  const base: Settings = { ...DEFAULT_SETTINGS };

  it('keeps the field each tab changed', () => {
    const stored = { ...base, theme: 'space' as const };
    const mine = { ...base, muted: true };
    expect(mergeSettings(base, mine, stored)).toEqual({ ...base, muted: true, theme: 'space' });
  });

  it('a field changed in both goes to the tab that saves (the later change)', () => {
    const stored = { ...base, theme: 'space' as const };
    const mine = { ...base, theme: 'sunny' as const };
    expect(mergeSettings(base, mine, stored).theme).toBe('sunny');
  });

  it('seen lists only grow and lane choices merge per mode', () => {
    const b: Settings = { ...base, songsSeen: ['a'], lanes: { name: ['treble'] } };
    const stored: Settings = { ...b, songsSeen: ['a', 'b'], lanes: { name: ['treble'], letters: ['bass'] } };
    const mine: Settings = { ...b, songsSeen: ['a', 'c'], lanes: { name: ['bass'] } };
    const out = mergeSettings(b, mine, stored);
    expect(new Set(out.songsSeen)).toEqual(new Set(['a', 'b', 'c']));
    expect(out.lanes).toEqual({ name: ['bass'], letters: ['bass'] });
  });

  it('saveSettings re-reads what is stored, and refreshSettings follows another tab', () => {
    const store = new MemStore();
    const a = loadSettings(store);
    const b = loadSettings(store);
    a.theme = 'space';
    saveSettings(store, a);
    b.muted = true;
    saveSettings(store, b);
    expect(loadSettings(store)).toMatchObject({ theme: 'space', muted: true });
    expect(b.theme).toBe('space'); // the saving tab follows the merge
    expect(refreshSettings(store, a)).toBe(true);
    expect(a.muted).toBe(true);
    expect(refreshSettings(store, a)).toBe(false);
  });

  it('an older player with no saved clef choice keeps their clefs through a save', () => {
    const store = new MemStore();
    store.data.set('nrp:v1:settings', JSON.stringify({ muted: false }));
    const s = loadSettings(store, undefined, { name: { ...NAME.engine.newStudent(), items: { x: { n: 3 } } } } as never);
    expect(s.clefs).toEqual(['treble']);
    s.muted = true;
    saveSettings(store, s);
    expect(loadSettings(store, undefined, { name: { items: { x: { n: 3 } } } } as never).clefs).toEqual(['treble']);
  });

  it('a full storage does not throw', () => {
    const store = new MemStore();
    const s = loadSettings(store);
    store.full = true;
    s.muted = true;
    expect(() => saveSettings(store, s)).not.toThrow();
    expect(s.muted).toBe(true);
  });
});

describe('a missing generation is not a replacement', () => {
  it('storage cleared under an open tab: the tab keeps its progress and saves it back', () => {
    const store = new MemStore();
    const a = openTab(store);
    a.ps.replace({ name: NAME.engine.newStudent() }, ['name']); // this tab now holds a generation
    play(a.profile.name!, NAME, seededRng(21), T0, 30);
    const mem = JSON.stringify(a.profile.name);
    store.data.clear(); // evicted
    expect(a.ps.isStale()).toBe(false);
    expect(a.ps.saveMode(a.profile.name!, NAME, false)).toBe('saved');
    expect(JSON.stringify(stored(store, NAME))).toBe(mem);
    expect(a.ps.refresh(a.profile)).toBe('same');
    expect(JSON.stringify(a.profile.name)).toBe(mem);
  });

  it('an older-generation tab saving into cleared storage never makes the current tab look replaced (51 stays 51)', () => {
    const store = new MemStore();
    const old = openTab(store); // loaded before the load below, so it holds no generation
    const cur = openTab(store);
    cur.ps.replace({ name: NAME.engine.newStudent() }, ['name']);
    play(cur.profile.name!, NAME, seededRng(26), T0, 50);
    cur.ps.saveMode(cur.profile.name!, NAME, false);
    const before = sumAnswers(cur.profile.name!);
    store.data.clear(); // evicted
    play(old.profile.name!, NAME, seededRng(27), T0, 1);
    expect(old.ps.saveMode(old.profile.name!, NAME, false)).toBe('saved');
    expect(store.data.has(GEN_KEY)).toBe(false); // nobody writes an id back
    expect(cur.ps.isStale()).toBe(false);
    expect(cur.ps.saveMode(cur.profile.name!, NAME, false)).toBe('saved');
    expect(cur.ps.refresh(cur.profile)).not.toBe('replaced');
    expect(sumAnswers(cur.profile.name!)).toBeGreaterThanOrEqual(before);
    expect(sumAnswers(stored(store, NAME))).toBeGreaterThanOrEqual(before);
  });

  it('only a present, different id is a replacement (a tab with no id is stale against one)', () => {
    const store = new MemStore();
    const a = openTab(store);
    const b = openTab(store);
    a.ps.replace({ name: NAME.engine.newStudent() }, ['name']);
    expect(b.ps.isStale()).toBe(true);
  });

  it('a refresh with the key gone keeps memory', () => {
    const store = new MemStore();
    const a = openTab(store);
    a.ps.replace({ name: NAME.engine.newStudent() }, ['name']);
    play(a.profile.letters!, LETTERS, seededRng(22), T0, 10);
    a.ps.saveMode(a.profile.letters!, LETTERS, false);
    const mem = JSON.stringify(a.profile.letters);
    store.data.delete(GEN_KEY);
    store.data.delete(stateKey(LETTERS.engine));
    expect(a.ps.refresh(a.profile)).toBe('same');
    expect(JSON.stringify(a.profile.letters)).toBe(mem);
  });
});

const sumAnswers = (s: StudentState) => Object.values(s.items).reduce((t, i) => t + i.n, 0);

describe('newer or damaged stored text is never overwritten', () => {
  it('damaged text with no room for a copy is not overwritten (the progress stays in memory)', () => {
    const store = new MemStore();
    store.data.set(stateKey(NAME.engine), '{"damaged"');
    const a = openTab(store);
    play(a.profile.name!, NAME, seededRng(41), T0, 3);
    store.failKeys = (k) => k.includes(':unreadable'); // the progress would fit, the copy does not
    expect(a.ps.saveMode(a.profile.name!, NAME, false)).toBe('failed');
    store.failKeys = null;
    expect(store.data.get(stateKey(NAME.engine))).toBe('{"damaged"');
    expect(a.ps.saveMode(a.profile.name!, NAME, false)).toBe('saved'); // room again: copied aside, then written
    expect(store.data.get(`${stateKey(NAME.engine)}:unreadable`)).toBe('{"damaged"');
  });

  it('a load or reset over unusable text with no room for a copy changes nothing', () => {
    const store = new MemStore();
    store.data.set(stateKey(NAME.engine), JSON.stringify({ version: 2 }));
    const a = openTab(store);
    store.failKeys = (k) => k.includes(':unreadable');
    expect(a.ps.replace({ name: NAME.engine.newStudent() }, ['name'])).toBe('failed');
    expect(a.ps.reset()).toBe('failed');
    store.failKeys = null;
    expect(store.data.get(stateKey(NAME.engine))).toBe(JSON.stringify({ version: 2 }));
    expect(store.data.has(GEN_KEY)).toBe(false);
  });

  it('a replaced refresh does not mark unusable text as read: the next save still refuses', () => {
    const store = new MemStore();
    const a = openTab(store);
    const b = openTab(store);
    b.ps.replace({ letters: LETTERS.engine.newStudent() }, ['letters']);
    const future = JSON.stringify({ version: 2, items: {} });
    store.data.set(stateKey(NAME.engine), future);
    expect(a.ps.refresh(a.profile)).toBe('replaced');
    expect(a.ps.saveMode(a.profile.name!, NAME, false)).toBe('newer');
    expect(store.data.get(stateKey(NAME.engine))).toBe(future);
  });

  it('a replaced refresh that cannot read a key keeps that mode\u2019s memory (blocked is not empty)', () => {
    const store = new MemStore();
    const a = openTab(store);
    const b = openTab(store);
    play(a.profile.name!, NAME, seededRng(42), T0, 20);
    a.ps.saveMode(a.profile.name!, NAME, false);
    const mem = JSON.stringify(a.profile.name);
    b.ps.refresh(b.profile);
    b.ps.replace({ letters: LETTERS.engine.newStudent() }, ['letters']);
    const get = store.getItem.bind(store);
    store.getItem = (k) => {
      if (k === stateKey(NAME.engine)) throw new Error('blocked');
      return get(k);
    };
    expect(a.ps.refresh(a.profile)).toBe('replaced');
    expect(JSON.stringify(a.profile.name)).toBe(mem);
  });

  it('behind() says when another tab saved, and not after taking it up', () => {
    const store = new MemStore();
    const a = openTab(store);
    const b = openTab(store);
    expect(a.ps.behind()).toBe(false);
    play(b.profile.name!, NAME, seededRng(43), T0, 3);
    b.ps.saveMode(b.profile.name!, NAME, false);
    expect(a.ps.behind()).toBe(true);
    a.ps.refresh(a.profile);
    expect(a.ps.behind()).toBe(false);
    b.ps.replace({ name: NAME.engine.newStudent() }, ['name']);
    expect(a.ps.behind()).toBe(true); // replaced
  });

  const key = stateKey(NAME.engine);
  const future = JSON.stringify({ version: 2, items: {}, from: 'tomorrow' });

  it('seen at load: the first save refuses (newer) and the text stays', () => {
    const store = new MemStore();
    store.data.set(key, future);
    const a = openTab(store);
    play(a.profile.name!, NAME, seededRng(23), T0, 3);
    expect(a.ps.saveMode(a.profile.name!, NAME, false)).toBe('newer');
    expect(store.data.get(key)).toBe(future);
    expect(a.ps.saveAll(a.profile)).toBe('newer');
    expect(store.data.get(key)).toBe(future);
  });

  it('damaged at load: a copy is kept aside before the first save writes', () => {
    const store = new MemStore();
    store.data.set(key, '{"version":1,"items":{"x"');
    const a = openTab(store);
    play(a.profile.name!, NAME, seededRng(24), T0, 3);
    expect(a.ps.saveMode(a.profile.name!, NAME, false)).toBe('saved');
    expect(store.data.get(`${key}:unreadable`)).toBe('{"version":1,"items":{"x"');
  });

  it('newer text arriving later is not overwritten by an idle refresh then a save', () => {
    const store = new MemStore();
    const a = openTab(store);
    a.ps.saveMode(a.profile.name!, NAME, false);
    store.data.set(key, future);
    expect(a.ps.refresh(a.profile)).toBe('same');
    expect(a.ps.saveMode(a.profile.name!, NAME, false)).toBe('newer');
    expect(store.data.get(key)).toBe(future);
  });

  it('a replaced refresh with one damaged mode keeps the good memory for that mode', () => {
    const store = new MemStore();
    const a = openTab(store);
    const b = openTab(store);
    play(b.profile.name!, NAME, seededRng(25), T0, 40);
    b.ps.saveMode(b.profile.name!, NAME, false);
    a.ps.refresh(a.profile);
    const mem = JSON.stringify(a.profile.name);
    b.ps.replace({ letters: LETTERS.engine.newStudent() }, ['letters']);
    store.data.set(key, '{"damaged"');
    expect(a.ps.refresh(a.profile)).toBe('replaced');
    expect(JSON.stringify(a.profile.name)).toBe(mem); // not swapped for a fresh learner
    expect(store.data.get(key)).toBe('{"damaged"'); // and nothing was written by the refresh
  });

  it('only a bounded number of damaged copies is kept, newest first, none twice', () => {
    const store = new MemStore();
    const a = openTab(store);
    for (const n of [1, 2, 3, 4, 4]) {
      store.data.set(key, `{"bad${n}"`);
      a.ps.refresh(a.profile);
      const t = new ProfileStore(store, MODES);
      const p = t.load() as unknown as Record<string, StudentState>;
      t.saveMode(p.name!, NAME, false);
    }
    const kept = ['', '2', '3', '4'].map((s) => store.data.get(`${key}:unreadable${s}`) ?? null);
    expect(kept).toEqual(['{"bad4"', '{"bad3"', '{"bad2"', null]);
  });

  it('a deliberate replacement or reset keeps unusable text aside first', () => {
    const store = new MemStore();
    store.data.set(key, future);
    const a = openTab(store);
    expect(a.ps.replace({ name: NAME.engine.newStudent() }, ['name'])).toBe('replaced');
    expect(store.data.get(`${key}:unreadable`)).toBe(future);
    store.data.set(key, '{"worse"');
    expect(a.ps.reset()).toBe('replaced');
    expect(store.data.get(`${key}:unreadable`)).toBe('{"worse"');
  });
});

describe('what a replacement leaves behind (mutation checks)', () => {
  it('the tab that replaced is current afterwards and saves normally', () => {
    const store = new MemStore();
    const a = openTab(store);
    a.ps.replace({ name: NAME.engine.newStudent() }, ['name']);
    expect(a.ps.isStale()).toBe(false);
    play(a.profile.name!, NAME, seededRng(31), T0, 3);
    expect(a.ps.saveMode(a.profile.name!, NAME, false)).toBe('saved');
  });

  it('a failed generation write rolls the progress it already wrote back', () => {
    const store = new MemStore();
    const a = openTab(store);
    play(a.profile.name!, NAME, seededRng(32), T0, 10);
    a.ps.saveMode(a.profile.name!, NAME, false);
    const before = store.data.get(stateKey(NAME.engine));
    const set = store.setItem.bind(store);
    store.setItem = (k, v) => {
      if (k === GEN_KEY) throw new Error('quota');
      set(k, v);
    };
    expect(a.ps.replace({ name: NAME.engine.newStudent() }, ['name'])).toBe('failed');
    expect(store.data.get(stateKey(NAME.engine))).toBe(before);
    expect(a.ps.isStale()).toBe(false);
  });

  it('a restore that wrote the keys and generation itself is followed by adoptGeneration', () => {
    const store = new MemStore();
    const a = openTab(store);
    store.data.set(stateKey(NAME.engine), JSON.stringify(NAME.engine.newStudent()));
    store.data.set(GEN_KEY, 'from-restore');
    expect(a.ps.isStale()).toBe(true);
    a.ps.adoptGeneration();
    expect(a.ps.isStale()).toBe(false);
    expect(a.ps.saveMode(a.profile.name!, NAME, false)).toBe('saved');
  });
});

describe('settings mutation checks', () => {
  const lane = (c: 'treble' | 'bass') => [c];
  it('a lane choice this tab did not change takes what is stored', () => {
    const b: Settings = { ...DEFAULT_SETTINGS, lanes: { name: lane('treble'), letters: lane('treble') } };
    const mine: Settings = structuredClone(b);
    const stored: Settings = { ...b, lanes: { name: lane('treble'), letters: lane('bass') } };
    expect(mergeSettings(b, mine, stored).lanes).toEqual({ name: ['treble'], letters: ['bass'] });
  });

  it('after taking up another tab, a later save does not undo a change that came after', () => {
    const store = new MemStore();
    const a = loadSettings(store);
    const b = loadSettings(store);
    const c = loadSettings(store);
    b.theme = 'space';
    saveSettings(store, b);
    refreshSettings(store, a); // a now follows 'space'
    c.theme = 'sunny';
    saveSettings(store, c);
    a.muted = true;
    saveSettings(store, a);
    expect(loadSettings(store).theme).toBe('sunny');
    expect(loadSettings(store).muted).toBe(true);
  });

  it('missing or damaged stored settings: this tab’s settings are written back whole', () => {
    for (const bad of [null, '{"theme":', '[]', '3']) {
      const store = new MemStore();
      if (bad !== null) store.data.set('nrp:v1:settings', bad);
      const s = loadSettings(store);
      s.theme = 'space';
      s.calm = true;
      s.lanes = { name: ['bass'] };
      s.clefs = ['bass'];
      store.data.delete('nrp:v1:settings');
      if (bad !== null) store.data.set('nrp:v1:settings', bad);
      s.muted = true;
      saveSettings(store, s);
      expect(loadSettings(store)).toMatchObject({ theme: 'space', calm: true, lanes: { name: ['bass'] }, clefs: ['bass'], muted: true });
    }
  });
});

describe('runs and unknown fields through a merge', () => {
  it('a miss ends a run: for a lane both sides know the smaller run wins (a miss on either side), whatever the clocks say', () => {
    const a = NAME.engine.newStudent();
    const b = NAME.engine.newStudent();
    const [id] = Object.keys(a.items);
    a.items[id!]!.last = T0;
    b.items[id!]!.last = T0 + 5000;
    a.runs = { treble: 9, bass: 4 };
    b.runs = { treble: 0 }; // answered later, and missed
    const m = mergeStates(a, b);
    expect(m.runs).toEqual({ treble: 0, bass: 4 });
    expect(mergeStates(b, a).runs).toEqual(m.runs); // symmetric
    // The side with the miss has the EARLIER clock (it runs behind): it still wins.
    const early = NAME.engine.newStudent();
    early.items[id!]!.last = T0 - 99_999_999;
    early.runs = { treble: 0 };
    expect(mergeStates(a, early).runs).toEqual({ treble: 0, bass: 4 });
  });

  it('runs merge per lane, not per mode: a miss in treble is not undone by bass answers on the other side', () => {
    const a = NAME.engine.newStudent();
    const b = NAME.engine.newStudent();
    const [id] = Object.keys(a.items);
    a.runs = { treble: 0, bass: 2 };
    b.runs = { treble: 5, bass: 6 };
    b.items[id!]!.last = T0 + 999; // B answered later overall
    expect(mergeStates(a, b).runs).toEqual({ treble: 0, bass: 2 });
    expect(mergeStates(mergeStates(a, b), a).runs).toEqual({ treble: 0, bass: 2 }); // idempotent
  });

  it('unknown top-level fields survive a merge, the same whichever side is first', () => {
    const a = { ...NAME.engine.newStudent(), future: { x: 1 } } as StudentState;
    const b = { ...NAME.engine.newStudent(), future: { x: 2 } } as StudentState;
    expect(JSON.stringify((mergeStates(a, b) as unknown as { future: unknown }).future)).toBe(JSON.stringify((mergeStates(b, a) as unknown as { future: unknown }).future));
  });

  it('unknown top-level fields survive an ordinary merge', () => {
    const a = { ...NAME.engine.newStudent(), future: { x: 1 } } as StudentState;
    const b = NAME.engine.newStudent();
    expect((mergeStates(a, b) as unknown as { future: unknown }).future).toEqual({ x: 1 });
    expect((mergeStates(b, a) as unknown as { future: unknown }).future).toEqual({ x: 1 });
  });
});

describe('an idle window takes the stored state as it is (runs only fall for real concurrent answers)', () => {
  /** A device whose saved Name It has a short run, opened in two windows. */
  function twoWindows() {
    const store = new MemStore();
    const start = NAME.engine.newStudent();
    start.runs = { treble: 1, bass: 0 };
    store.data.set(stateKey(NAME.engine), JSON.stringify(start));
    return { store, idle: openTab(store), busy: openTab(store) };
  }

  it('an idle window gets the other window\u2019s runs, not the smaller old ones', () => {
    const { store, idle, busy } = twoWindows();
    play(busy.profile.name!, NAME, seededRng(51), T0, 60);
    busy.profile.name!.runs = { treble: 9, bass: 7 };
    busy.ps.saveMode(busy.profile.name!, NAME, false);
    expect(idle.ps.refresh(idle.profile)).toBe('merged');
    expect(idle.profile.name!.runs).toEqual({ treble: 9, bass: 7 });
    expect(JSON.parse(JSON.stringify(idle.profile.name!.items))).toEqual(JSON.parse(JSON.stringify(stored(store, NAME).items)));
  });

  it('a window that answered since it last read keeps the conservative rule (the smaller run)', () => {
    const { idle, busy } = twoWindows();
    play(busy.profile.name!, NAME, seededRng(52), T0, 30);
    busy.profile.name!.runs = { treble: 9, bass: 7 };
    busy.ps.saveMode(busy.profile.name!, NAME, false);
    play(idle.profile.name!, NAME, seededRng(53), T0 + 5000, 1); // it answered, then looks at storage
    idle.profile.name!.runs = { treble: 1, bass: 0 };
    idle.ps.refresh(idle.profile);
    expect(idle.profile.name!.runs).toEqual({ treble: 1, bass: 0 });
  });

  it('nothing is lowered by adopting: a level this window holds that storage lacks stays', () => {
    const { store, idle } = twoWindows();
    const id = Object.keys(idle.profile.name!.items)[0]!;
    idle.profile.name!.items[id]!.best = 2;
    idle.ps.saveMode(idle.profile.name!, NAME, false); // its own last write: nothing since
    const lowered = stored(store, NAME);
    lowered.items[id]!.best = 0; // an older build then wrote storage without that level
    store.data.set(stateKey(NAME.engine), JSON.stringify(lowered));
    idle.ps.refresh(idle.profile);
    expect(idle.profile.name!.items[id]!.best).toBe(2);
  });

  it('windows taking turns each start from the run the last one left', () => {
    const store = new MemStore();
    const tabs = [openTab(store), openTab(store), openTab(store)];
    let prev: Record<string, number> | undefined;
    for (let day = 0; day < 6; day++) {
      const t = tabs[day % 3]!;
      t.ps.refresh(t.profile); // the window being used starts from the newest
      if (prev) expect(t.profile.name!.runs, `day ${day}`).toEqual(prev);
      play(t.profile.name!, NAME, seededRng(60 + day), T0 + day * DAY, 5);
      t.profile.name!.runs = { treble: day + 3 };
      t.ps.saveMode(t.profile.name!, NAME, false);
      prev = { treble: day + 3 };
    }
  });
});

// The reviewer's ten probes of an idle window (#154): it always merges, and only the runs come from storage. Whatever happened to
// storage (an older build overwrote it, it was cleared, a save failed, a sync round was never stored, writes crossed), the
// answers this window holds are still there afterwards, and nothing raises a level.
describe('an idle window never loses answers it holds (the ten probes)', () => {
  const KEY = stateKey(NAME.engine);

  /** A window that has answered `n` questions and saved them: idle (nothing since it last wrote). */
  function windowWith(store: MemStore, n: number, seed: number) {
    const w = openTab(store);
    play(w.profile.name!, NAME, seededRng(seed), T0, n);
    expect(w.ps.saveMode(w.profile.name!, NAME, false)).toBe('saved');
    return w;
  }
  /** A save by another window (a few answers each time). */
  const otherSaves = (store: MemStore, times: number, seed: number) => {
    const o = openTab(store);
    for (let i = 0; i < times; i++) {
      play(o.profile.name!, NAME, seededRng(seed + i), T0 + i * 1000, 1);
      o.ps.saveMode(o.profile.name!, NAME, false);
    }
    return o;
  };
  /** After one refresh and a save: how many answers this window and storage hold. */
  const settle = (w: ReturnType<typeof openTab>, store: MemStore) => {
    w.ps.refresh(w.profile);
    otherSaves(store, 1, 990); // another window saves again, and this one looks again (the second refresh is the risky one)
    w.ps.refresh(w.profile);
    expect(w.ps.saveMode(w.profile.name!, NAME, false)).toBe('saved');
    return [sumAnswers(w.profile.name!), sumAnswers(stored(store, NAME))] as const;
  };

  it('1. an older cached build overwrites storage with less', () => {
    const store = new MemStore();
    const w = windowWith(store, 30, 71);
    const held = sumAnswers(w.profile.name!);
    const old = NAME.engine.newStudent();
    play(old, NAME, seededRng(72), T0, 1);
    store.data.set(KEY, JSON.stringify(old));
    const [mem, disk] = settle(w, store);
    expect(mem).toBeGreaterThanOrEqual(held);
    expect(disk).toBeGreaterThanOrEqual(held);
  });

  it('2. storage cleared, a new page plays one answer, the event seen', () => {
    const store = new MemStore();
    const w = windowWith(store, 30, 73);
    const held = sumAnswers(w.profile.name!);
    store.data.clear();
    const fresh = openTab(store);
    play(fresh.profile.name!, NAME, seededRng(74), T0, 1);
    fresh.ps.saveMode(fresh.profile.name!, NAME, false);
    const [mem, disk] = settle(w, store); // the storage event arrived: refresh, then its next save
    expect(mem).toBeGreaterThanOrEqual(held);
    expect(disk).toBeGreaterThanOrEqual(held);
  });

  it('3. the same, the event missed (its next save finds the other page\u2019s text)', () => {
    const store = new MemStore();
    const w = windowWith(store, 30, 75);
    const held = sumAnswers(w.profile.name!);
    store.data.clear();
    const fresh = openTab(store);
    play(fresh.profile.name!, NAME, seededRng(76), T0, 1);
    fresh.ps.saveMode(fresh.profile.name!, NAME, false);
    expect(w.ps.saveMode(w.profile.name!, NAME, false)).toBe('saved');
    expect(sumAnswers(stored(store, NAME))).toBeGreaterThanOrEqual(held);
  });

  it('4. a save failed (full), room again, another window saves twice', () => {
    const store = new MemStore();
    const w = openTab(store);
    play(w.profile.name!, NAME, seededRng(77), T0, 30);
    store.full = true;
    expect(w.ps.saveMode(w.profile.name!, NAME, false)).toBe('failed');
    store.full = false;
    const held = sumAnswers(w.profile.name!);
    otherSaves(store, 2, 780);
    const [mem, disk] = settle(w, store);
    expect(mem).toBeGreaterThanOrEqual(held);
    expect(disk).toBeGreaterThanOrEqual(held);
  });

  it('5. a sync round was applied in memory but could not be stored, another window saves twice', () => {
    const store = new MemStore();
    const w = openTab(store);
    const merged = NAME.engine.newStudent();
    play(merged, NAME, seededRng(79), T0, 25); // what the round brought together
    store.full = true;
    assignState(w.profile.name!, merged);
    expect(w.ps.saveAll(w.profile)).not.toBe('saved');
    store.full = false;
    const held = sumAnswers(w.profile.name!);
    otherSaves(store, 2, 790);
    const [mem, disk] = settle(w, store);
    expect(mem).toBeGreaterThanOrEqual(held);
    expect(disk).toBeGreaterThanOrEqual(held);
  });

  it('6. the 51 to 6 probe with the current window idle: everything cleared, an older window saves', () => {
    const store = new MemStore();
    const old = openTab(store);
    const cur = openTab(store);
    cur.ps.replace({ name: NAME.engine.newStudent() }, ['name']);
    play(cur.profile.name!, NAME, seededRng(81), T0, 50);
    cur.ps.saveMode(cur.profile.name!, NAME, false);
    const held = sumAnswers(cur.profile.name!);
    store.data.clear();
    play(old.profile.name!, NAME, seededRng(82), T0, 1);
    old.ps.saveMode(old.profile.name!, NAME, false);
    const [mem, disk] = settle(cur, store);
    expect(mem).toBeGreaterThanOrEqual(held);
    expect(disk).toBeGreaterThanOrEqual(held);
  });

  it('7. two windows\u2019 writes crossing', () => {
    const store = new MemStore();
    const a = openTab(store);
    const b = openTab(store);
    for (let i = 0; i < 10; i++) {
      play(a.profile.name!, NAME, seededRng(830 + i), T0 + i * 1000, 1);
      play(b.profile.name!, NAME, seededRng(840 + i), T0 + i * 1000 + 500, 1);
      a.ps.saveMode(a.profile.name!, NAME, i % 2 === 0); // live and not, as a session and an idle window would
      b.ps.saveMode(b.profile.name!, NAME, i % 3 === 0);
    }
    const [heldA, heldB] = [sumAnswers(a.profile.name!), sumAnswers(b.profile.name!)];
    const [memA, diskA] = settle(a, store);
    const [memB, diskB] = settle(b, store);
    expect(memA).toBeGreaterThanOrEqual(heldA);
    expect(memB).toBeGreaterThanOrEqual(heldB);
    expect(Math.min(diskA, diskB)).toBeGreaterThanOrEqual(Math.max(heldA, heldB) - 0);
  });

  it('8. an older build writes beside an idle window; the window answers once more', () => {
    const store = new MemStore();
    const w = windowWith(store, 6, 85);
    const old = NAME.engine.newStudent();
    play(old, NAME, seededRng(86), T0, 1);
    store.data.set(KEY, JSON.stringify(old)); // the older build played one answer and overwrote
    play(w.profile.name!, NAME, seededRng(87), T0 + 5000, 1);
    const held = sumAnswers(w.profile.name!);
    expect(w.ps.saveMode(w.profile.name!, NAME, false)).toBe('saved');
    expect(sumAnswers(stored(store, NAME))).toBeGreaterThanOrEqual(held);
  });

  it('9. storage cleared under an idle window, which then answers once more', () => {
    const store = new MemStore();
    const w = windowWith(store, 6, 88);
    store.data.clear();
    w.ps.refresh(w.profile);
    play(w.profile.name!, NAME, seededRng(89), T0 + 5000, 1);
    const held = sumAnswers(w.profile.name!);
    expect(w.ps.saveMode(w.profile.name!, NAME, false)).toBe('saved');
    expect(held).toBeGreaterThanOrEqual(7);
    expect(sumAnswers(stored(store, NAME))).toBeGreaterThanOrEqual(held);
  });

  it('10. a kept silver does not take storage\u2019s "no silver day yet": the next right answer the same day is not gold', () => {
    const store = new MemStore();
    const w = openTab(store);
    const id = Object.keys(w.profile.name!.items)[0]!;
    const it = w.profile.name!.items[id]!;
    Object.assign(it, { unlocked: true, n: 12, c: 12, best: 1, silverDay: dayIndex(T0), last: T0, m: 3, s: 80, rt: 1200 });
    w.profile.name!.rtBaseline = 1500;
    w.ps.saveMode(w.profile.name!, NAME, false);
    const lowered = stored(store, NAME);
    Object.assign(lowered.items[id]!, { best: 0, silverDay: -1 }); // an older build overwrote it without the silver
    store.data.set(KEY, JSON.stringify(lowered));
    w.ps.refresh(w.profile);
    expect(w.profile.name!.items[id]!.best).toBe(1);
    expect(w.profile.name!.items[id]!.silverDay).toBe(dayIndex(T0));
    const res = NAME.engine.recordAnswer(w.profile.name!, id, 'correct', NAME.engine.answerOf(id), 800, T0 + 60_000);
    expect(res.events.some((e) => e.kind === 'gold')).toBe(false);
  });
});
