import { describe, expect, it } from 'vitest';
import { type Profile, decodeProfileSections, encodeProfile } from '../src/core/codec';
import { PARAMS, type StudentState, dayIndex as dayOf } from '../src/core/engine';
import { CLOCK_TOLERANCE_MS, clampToNow, mergeItem, mergeProfiles, mergeStates } from '../src/core/merge';
import { CORE_MODES, type CoreMode } from '../src/core/modes';
import { DAY, T0, seededRng } from './helpers';

const NAME = CORE_MODES.find((m) => m.id === 'name')!;
const LETTERS = CORE_MODES.find((m) => m.id === 'letters')!;

/** A learner model with a random history: some items unlocked, some with silver or gold, random counts. */
function randomState(mode: CoreMode, rng: () => number): StudentState {
  const st = mode.engine.newStudent();
  for (const item of mode.engine.set.items) {
    if (rng() < 0.55) continue; // keeps its fresh state
    const it = st.items[item.id]!;
    it.unlocked = rng() < 0.9;
    it.n = Math.floor(rng() * 40);
    it.c = Math.floor(rng() * (it.n + 1));
    it.last = rng() < 0.1 ? 0 : T0 - Math.floor(rng() * 20) * DAY;
    it.best = (rng() < 0.5 ? 0 : rng() < 0.7 ? 1 : 2) as 0 | 1 | 2;
    it.silverDay = it.best > 0 ? Math.floor(rng() * 30) : -1;
    it.m = rng() * 4 - 1;
    it.s = 6 + rng() * 100;
    it.rt = rng() < 0.3 ? 0 : 800 + rng() * 2000;
  }
  st.rtBaseline = rng() < 0.2 ? 0 : 900 + rng() * 1500;
  st.practiceDays = [...new Set(Array.from({ length: Math.floor(rng() * 12) }, () => Math.floor(rng() * 40)))].sort((a, b) => a - b);
  for (let k = 0; k < Math.floor(rng() * 5); k++) st.confusions[`${mode.engine.set.items[k]!.id}>X${Math.floor(rng() * 3)}`] = 1 + Math.floor(rng() * 5);
  for (let k = 0; k < Math.floor(rng() * 8); k++) st.recentErrors.push({ itemId: mode.engine.set.items[k]!.id, answer: 'X', at: T0 - Math.floor(rng() * 1000) * 60_000 });
  st.recentErrors.sort((x, y) => x.at - y.at || (x.itemId < y.itemId ? -1 : x.itemId > y.itemId ? 1 : 0));
  st.lessonsSeen = rng() < 0.5 ? { a: T0 - DAY } : { a: T0, b: T0 - 3 * DAY };
  return st;
}

const randomProfile = (rng: () => number): Profile => ({ name: randomState(NAME, rng), letters: randomState(LETTERS, rng) }) as unknown as Profile;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const SEEDS = Array.from({ length: 60 }, (_, i) => i + 1);

describe('mergeStates: the properties devices rely on', () => {
  it('is commutative: merge(a, b) equals merge(b, a)', () => {
    for (const seed of SEEDS) {
      const rng = seededRng(seed);
      const a = randomState(NAME, rng);
      const b = randomState(NAME, rng);
      expect(mergeStates(a, b), `seed ${seed}`).toEqual(mergeStates(b, a));
    }
  });

  it('is idempotent: merging a side in again, or twice, changes nothing', () => {
    for (const seed of SEEDS) {
      const rng = seededRng(seed);
      const a = randomState(NAME, rng);
      const b = randomState(NAME, rng);
      const m = mergeStates(a, b);
      expect(mergeStates(m, b), `seed ${seed}`).toEqual(m);
      expect(mergeStates(a, m), `seed ${seed}`).toEqual(m);
      expect(mergeStates(m, m), `seed ${seed}`).toEqual(m);
      expect(mergeStates(a, a), `seed ${seed}`).toEqual(a);
    }
  });

  it('is associative for the items (ties and the speed baseline are settled pairwise, so not for every field)', () => {
    for (const seed of SEEDS) {
      const rng = seededRng(seed);
      const [a, b, c] = [randomState(NAME, rng), randomState(NAME, rng), randomState(NAME, rng)] as const;
      const left = mergeStates(mergeStates(a, b), c);
      const right = mergeStates(a, mergeStates(b, c));
      expect(left.items, `seed ${seed}`).toEqual(right.items);
      expect(left.confusions).toEqual(right.confusions);
      expect(left.practiceDays).toEqual(right.practiceDays);
    }
  });

  it('never lowers a level, never re-locks an item, and keeps every item', () => {
    for (const seed of SEEDS) {
      const rng = seededRng(seed);
      const a = randomState(NAME, rng);
      const b = randomState(NAME, rng);
      const m = mergeStates(a, b);
      expect(Object.keys(m.items).sort()).toEqual(Object.keys(a.items).sort());
      for (const id in m.items) {
        for (const side of [a, b]) {
          expect(m.items[id]!.best, `${id} seed ${seed}`).toBeGreaterThanOrEqual(side.items[id]!.best);
          if (side.items[id]!.unlocked) expect(m.items[id]!.unlocked).toBe(true);
          if (side.items[id]!.best > 0) expect(m.items[id]!.silverDay).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });

  it('keeps both sides’ new silvers: a note one device mastered and the other did not', () => {
    const a = NAME.engine.newStudent();
    const b = NAME.engine.newStudent();
    const [x, y] = NAME.engine.set.items.slice(0, 2).map((i) => i.id) as [string, string];
    a.items[x] = { ...a.items[x]!, unlocked: true, n: 12, c: 11, best: 1, last: T0, silverDay: 5 };
    b.items[y] = { ...b.items[y]!, unlocked: true, n: 9, c: 8, best: 1, last: T0, silverDay: 6 };
    const m = mergeStates(a, b);
    expect(m.items[x]!.best).toBe(1);
    expect(m.items[y]!.best).toBe(1);
  });

  it('per item, the side with more answers wins, then the later last answer', () => {
    const base = NAME.engine.newStudent().items[NAME.engine.set.items[0]!.id]!;
    const more = { ...base, n: 20, c: 15, m: 1.5, last: T0 - 5 * DAY };
    const fewerLater = { ...base, n: 10, c: 9, m: 3, last: T0 };
    expect(mergeItem(more, fewerLater).m).toBe(1.5);
    const tieLater = { ...more, m: 2.5, last: T0 };
    expect(mergeItem(more, tieLater).m).toBe(2.5);
  });

  it('a level from the side that lost still counts, and so does its earlier silver day', () => {
    const base = NAME.engine.newStudent().items[NAME.engine.set.items[0]!.id]!;
    const winner = { ...base, unlocked: true, n: 30, best: 1 as const, silverDay: 20 };
    const loser = { ...base, unlocked: true, n: 8, best: 2 as const, silverDay: 3 };
    expect(mergeItem(winner, loser)).toMatchObject({ n: 30, best: 2, silverDay: 3 });
  });

  it('unions practice days (newest kept, capped), confusions by their larger count, and recent errors without repeats', () => {
    const rng = seededRng(7);
    const a = randomState(NAME, rng);
    const b = randomState(NAME, rng);
    a.practiceDays = Array.from({ length: 15 }, (_, i) => i);
    b.practiceDays = Array.from({ length: 15 }, (_, i) => i + 10);
    a.confusions = { 'k>X': 4, only_a: 1 };
    b.confusions = { 'k>X': 2, only_b: 3 };
    const err = { itemId: NAME.engine.set.items[0]!.id, answer: 'X', at: T0 };
    a.recentErrors = [err];
    b.recentErrors = [{ ...err }];
    const m = mergeStates(a, b);
    expect(m.practiceDays).toEqual(Array.from({ length: PARAMS.maxPracticeDays }, (_, i) => 4 + i));
    expect(m.confusions).toEqual({ 'k>X': 4, only_a: 1, only_b: 3 });
    expect(m.recentErrors).toHaveLength(1);
  });

  it('takes the speed baseline from the side with more answers, then the later one, and a known one over an unknown one', () => {
    const rng = seededRng(3);
    const a = randomState(NAME, rng);
    const b = randomState(NAME, rng);
    const total = (s: StudentState) => Object.values(s.items).reduce((t, it) => t + it.n, 0);
    const [more, fewer] = total(a) >= total(b) ? [a, b] : [b, a];
    more.rtBaseline = 1000;
    fewer.rtBaseline = 2000;
    expect(mergeStates(a, b).rtBaseline).toBe(1000);
    expect(mergeStates(b, a).rtBaseline).toBe(1000);
    fewer.rtBaseline = 0;
    expect(mergeStates(a, b).rtBaseline).toBe(1000);
    more.rtBaseline = 0;
    fewer.rtBaseline = 2000;
    expect(mergeStates(a, b).rtBaseline).toBe(2000);
  });

  it('the baseline can go down across syncs (no ratchet up)', () => {
    const slow = NAME.engine.newStudent();
    const fast = NAME.engine.newStudent();
    const id = NAME.engine.set.items[0]!.id;
    slow.items[id] = { ...slow.items[id]!, unlocked: true, n: 5, last: T0 - DAY };
    slow.rtBaseline = 3000;
    fast.items[id] = { ...fast.items[id]!, unlocked: true, n: 14, last: T0 };
    fast.rtBaseline = 1200;
    const merged = mergeStates(slow, fast);
    expect(merged.rtBaseline).toBe(1200);
    // The slow device is now the one that holds the merge and keeps going: still not pushed back up.
    expect(mergeStates(merged, slow).rtBaseline).toBe(1200);
    // A later sync where the other device has more answers and a lower baseline moves it down again.
    const faster = { ...fast, rtBaseline: 900, items: { ...fast.items, [id]: { ...fast.items[id]!, n: 15 } } };
    expect(mergeStates(merged, faster).rtBaseline).toBe(900);
  });

  it('does not change its arguments', () => {
    const rng = seededRng(11);
    const a = randomState(NAME, rng);
    const b = randomState(NAME, rng);
    const [a0, b0] = [clone(a), clone(b)];
    mergeStates(a, b);
    expect(a).toEqual(a0);
    expect(b).toEqual(b0);
  });
});

describe('clock skew', () => {
  it('clamps times from the future so a clock set ahead cannot freeze decay or fake a silver day', () => {
    const ahead = NAME.engine.newStudent();
    const id = NAME.engine.set.items[0]!.id;
    ahead.items[id] = { ...ahead.items[id]!, unlocked: true, n: 9, c: 9, last: T0 + 30 * DAY, best: 1, silverDay: dayOf(T0) + 30 };
    ahead.practiceDays = [dayOf(T0) + 30];
    ahead.recentErrors = [{ itemId: id, answer: 'X', at: T0 + 30 * DAY }];
    const clamped = clampToNow(ahead, T0);
    expect(clamped.items[id]!.last).toBe(T0);
    expect(clamped.items[id]!.silverDay).toBe(dayOf(T0));
    expect(clamped.practiceDays).toEqual([dayOf(T0)]);
    expect(clamped.recentErrors[0]!.at).toBe(T0);
    expect(clampToNow(clamped, T0)).toEqual(clamped);
    expect(ahead.items[id]!.last).toBe(T0 + 30 * DAY); // not mutated
  });

  it('leaves ordinary times alone (a little ahead is fine)', () => {
    const st = randomState(NAME, seededRng(5));
    st.items[NAME.engine.set.items[0]!.id]!.last = T0 + 60_000;
    expect(clampToNow(st, T0)).toEqual(st);
  });

  it('a merge with a device whose clock is a month ahead does not carry the future in', () => {
    const NOW = T0;
    const device = randomProfile(seededRng(8));
    const remote = randomProfile(seededRng(9));
    for (const id in remote.name.items) remote.name.items[id]!.last = remote.name.items[id]!.last + 30 * DAY;
    const merged = mergeProfiles(device, decodeProfileSections(encodeProfile(remote, NOW + 30 * DAY), NOW + 30 * DAY), NOW, NOW);
    const unclamped = mergeProfiles(device, decodeProfileSections(encodeProfile(remote, NOW + 30 * DAY), NOW + 30 * DAY), NOW, null);
    expect(Math.max(...Object.values(unclamped.name.items).map((i) => i.last))).toBeGreaterThan(NOW + CLOCK_TOLERANCE_MS); // no server time: not clamped
    for (const id in merged.name.items) expect(merged.name.items[id]!.last).toBeLessThanOrEqual(NOW + CLOCK_TOLERANCE_MS);
  });
});

describe('mergeProfiles: across the progress code', () => {
  const NOW = T0;

  it('merges the modes the other device has progress in, and leaves the rest alone', () => {
    const rng = seededRng(21);
    const device = randomProfile(rng);
    const other = { name: randomState(NAME, rng) } as unknown as Profile; // no Letter Math section in its code
    const decoded = decodeProfileSections(encodeProfile(other, NOW), NOW);
    const merged = mergeProfiles(device, decoded, NOW);
    expect(merged.letters).toBe(device.letters);
    for (const id in merged.name.items) expect(merged.name.items[id]!.best).toBeGreaterThanOrEqual(device.name.items[id]!.best);
  });

  it('is idempotent through the code: pulling and merging what we just pushed changes nothing', () => {
    for (const seed of SEEDS) {
      const rng = seededRng(seed);
      const device = randomProfile(rng);
      const remote = randomProfile(rng);
      const merged = mergeProfiles(device, decodeProfileSections(encodeProfile(remote, NOW), NOW), NOW);
      const code = encodeProfile(merged, NOW);
      // Another device pulls `code`, and this one pulls it again: nothing moves.
      const again = mergeProfiles(merged, decodeProfileSections(code, NOW), NOW);
      expect(encodeProfile(again, NOW), `seed ${seed}`).toBe(code);
    }
  });

  it('two devices that merge each other’s code end up with the same code', () => {
    for (const seed of SEEDS) {
      const rng = seededRng(seed);
      const a = randomProfile(rng);
      const b = randomProfile(rng);
      const aCode = encodeProfile(a, NOW);
      const bCode = encodeProfile(b, NOW);
      const onA = mergeProfiles(a, decodeProfileSections(bCode, NOW), NOW);
      const onB = mergeProfiles(b, decodeProfileSections(aCode, NOW), NOW);
      // Each side kept its own full-precision numbers; the codes (what is stored and compared) agree.
      const settled = encodeProfile(mergeProfiles(onA, decodeProfileSections(encodeProfile(onB, NOW), NOW), NOW), NOW);
      expect(settled, `seed ${seed}`).toBe(encodeProfile(mergeProfiles(onB, decodeProfileSections(encodeProfile(onA, NOW), NOW), NOW), NOW));
    }
  });

  it('never lowers a level on either device', () => {
    for (const seed of SEEDS) {
      const rng = seededRng(seed);
      const device = randomProfile(rng);
      const remote = randomProfile(rng);
      const merged = mergeProfiles(device, decodeProfileSections(encodeProfile(remote, NOW), NOW), NOW);
      for (const mode of [NAME, LETTERS]) {
        for (const id in device[mode.id]!.items) expect(merged[mode.id]!.items[id]!.best, `${id} seed ${seed}`).toBeGreaterThanOrEqual(device[mode.id]!.items[id]!.best);
      }
    }
  });
});
