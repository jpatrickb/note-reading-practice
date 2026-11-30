// Made-up students for the teacher page tests and screenshots. Nobody real: every name and code is invented.

import { type Profile, encodeProfile } from '../src/core/codec';
import { CORE_MODES } from '../src/core/modes';
import { dayIndex } from '../src/core/engine';
import { loadProfile } from '../src/core/storage';

const HOUR = 3_600_000;

export interface ModeSpec {
  silver?: number;
  gold?: number;
  /** Open but not yet silver. */
  learning?: number;
  /** How many of the silver/gold items have faded (need a polish). */
  faded?: number;
}

export interface ProfileSpec {
  modes: Record<string, ModeSpec>;
  /** Hours before `at` of the last answer. */
  lastAgoHours?: number;
  /** Days (counting back from today, 0 = today) with practice. */
  daysAgo?: number[];
}

const emptyStore = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };

/** A profile with the given number of silver, gold and learning items per mode. Item order is the mode's teaching order. */
export function makeProfile(spec: ProfileSpec, at: number): Profile {
  const profile = loadProfile(emptyStore);
  const today = dayIndex(at);
  const last = at - (spec.lastAgoHours ?? 2) * HOUR;
  for (const m of CORE_MODES) {
    const s = spec.modes[m.id];
    const state = profile[m.id]!;
    // Realistic: the day of the last answer is always a practice day, and nothing is practiced after it.
    const lastDay = dayIndex(last);
    state.practiceDays = [...new Set([...(spec.daysAgo ?? []).map((d) => today - d).filter((d) => d <= lastDay), lastDay])].sort((a, b) => a - b);
    if (!s) continue;
    const ids = m.engine.set.items.map((i) => i.id);
    let at0 = 0;
    const take = (n: number, best: 0 | 1 | 2, fadedFrom: number) => {
      for (let k = 0; k < n && at0 < ids.length; k++, at0++) {
        const it = state.items[ids[at0]!]!;
        const faded = k >= fadedFrom;
        Object.assign(it, { unlocked: true, n: 9, c: 9, m: 2, s: faded ? 6 : 200, rt: 1500, best, silverDay: best ? today - 4 : -1, last: faded ? at - 30 * 24 * HOUR : last });
      }
    };
    const total = (s.silver ?? 0) + (s.gold ?? 0);
    take(s.gold ?? 0, 2, Math.max(0, (s.gold ?? 0) - (s.faded ?? 0)));
    take(s.silver ?? 0, 1, Math.max(0, (s.silver ?? 0) - Math.max(0, (s.faded ?? 0) - (s.gold ?? 0))));
    void total;
    for (let k = 0; k < (s.learning ?? 0) && at0 < ids.length; k++, at0++) Object.assign(state.items[ids[at0]!]!, { unlocked: true, n: 3, c: 2, m: 0.3, s: 30, rt: 2500, last, best: 0 });
    state.rtBaseline = 1800;
  }
  return profile;
}

/** The progress code a device would have synced for it, written as of the server's time `at`. */
export const codeFor = (spec: ProfileSpec, at: number): string => encodeProfile(makeProfile(spec, at), at);

const WORDS = ['plum', 'tiger', 'river', 'kite', 'cloud', 'maple', 'otter', 'amber', 'pebble', 'comet', 'daisy', 'falcon', 'harbor', 'lemon', 'meadow', 'north', 'orbit', 'quill', 'raven', 'sunny'];

/** A made-up sync code, the same for the same `n`. */
export const fakeCode = (n: number): string => `${WORDS[n % 20]}-${WORDS[(n * 7 + 3) % 20]}-${WORDS[(n * 11 + 5) % 20]}-${WORDS[(n * 13 + 1) % 20]}-${String(10 + n).padStart(2, '0')}`;

export const NAMES = [
  'Ava', 'Ben', 'Chloe', 'Dmitri', 'Elena', 'Felix', 'Grace', 'Hugo', 'Iris', 'Jonah',
  'Kira', 'Leo', 'Maya', 'Noah', 'Opal', 'Priya', 'Quinn', 'Rosa', 'Sam', 'Tessa',
];

/** Twenty varied made-up students (some barely started, some far along, one who hasn't practiced in weeks). */
export function classOf20(): { name: string; code: string; spec: ProfileSpec }[] {
  return NAMES.map((name, n) => {
    const far = (n * 5) % 7;
    const spec: ProfileSpec = {
      modes: {
        name: { silver: 2 + far * 2, gold: far > 3 ? far : 0, learning: 2, faded: far > 4 ? 2 : 0 },
        ...(n % 3 !== 0 ? { letters: { silver: 1 + (n % 4), gold: n % 5 === 0 ? 2 : 0, learning: 1 } } : {}),
        ...(n % 4 === 1 ? { place: { silver: 3, learning: 2 } } : {}),
      },
      lastAgoHours: n === 11 ? 24 * 40 : 3 + ((n * 17) % 120),
      daysAgo: n === 11 ? [] : [0, 1, 2, 3, 4, 5, 6].filter((d) => (d * 3 + n) % 4 !== 0).slice(0, 1 + (n % 5)),
    };
    return { name, code: fakeCode(n), spec };
  });
}
