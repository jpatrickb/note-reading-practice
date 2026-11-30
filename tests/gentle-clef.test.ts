// Both with a gentle start (#137): the pure rule, what it leaves alone, and the simulations that justify
// SOLID_SILVER = 5 and the five opening notes (see src/core/gentleClef.ts).

import { describe, expect, it } from 'vitest';
import { type StudentState, nameEngine } from '../src/core/engine';
import { GENTLE_OPEN, SOLID_SILVER, gentleClefs, joiningClef, openGentleStart } from '../src/core/gentleClef';
import { KEY_TO_STAFF_MODE } from '../src/core/keyToStaff';
import { NOTE_CATCHER_MODE } from '../src/core/noteCatcher';
import { PLACE_IT_MODE } from '../src/core/placeIt';
import { NAME_IT_MODE, type SessionMode } from '../src/core/session';
import { STEP_SKIP_MODE } from '../src/core/stepSkip';
import { DEFAULT_SETTINGS, type KeyValueStore, lanesFor, loadSettings, saveSettings } from '../src/core/storage';
import { melodyEngine } from '../src/core/melodyBoss';
import { wordEngine } from '../src/core/wordDecoder';
import { KIDS, type Strategy, runMilestones } from './gentle-clef-sim';
import { type Policy, simulate } from './sim';

function memoryStore(): KeyValueStore {
  const data = new Map<string, string>();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

const BOTH = ['treble', 'bass'] as const;
const set = nameEngine.set;

/** A Name It-shaped model with `n` answers and `silver` silver notes in a clef. */
function withProgress(state: StudentState, clef: 'treble' | 'bass', answered: number, silver = 0): StudentState {
  set.groups[clef]!.slice(0, answered).forEach((item, i) => {
    state.items[item.id]!.n = 3;
    if (i < silver) state.items[item.id]!.best = 1;
  });
  return state;
}

describe('the rule', () => {
  it('a fresh Both starts with treble alone', () => {
    expect(gentleClefs(BOTH, set, nameEngine.newStudent())).toEqual(['treble']);
    expect(gentleClefs(BOTH, set, undefined)).toEqual(['treble']);
  });
  it('an explicit Treble or Bass is used at once, whatever the progress', () => {
    expect(gentleClefs(['bass'], set, nameEngine.newStudent())).toEqual(['bass']);
    expect(gentleClefs(['treble'], set, withProgress(nameEngine.newStudent(), 'bass', 6, 6))).toEqual(['treble']);
  });
  it('one clef with progress stays alone until it has SOLID_SILVER silver notes, then the other joins', () => {
    expect(SOLID_SILVER).toBe(5);
    expect(gentleClefs(BOTH, set, withProgress(nameEngine.newStudent(), 'treble', 4, 4))).toEqual(['treble']);
    expect(gentleClefs(BOTH, set, withProgress(nameEngine.newStudent(), 'treble', 6, 5))).toEqual(['treble', 'bass']);
  });
  it('a student who started with Bass gets treble the same way', () => {
    expect(gentleClefs(BOTH, set, withProgress(nameEngine.newStudent(), 'bass', 3, 1))).toEqual(['bass']);
    expect(gentleClefs(BOTH, set, withProgress(nameEngine.newStudent(), 'bass', 6, 5))).toEqual(['treble', 'bass']);
  });
  it('progress in both clefs gets both at once', () => {
    const s = withProgress(withProgress(nameEngine.newStudent(), 'treble', 1), 'bass', 1);
    expect(gentleClefs(BOTH, set, s)).toEqual(['treble', 'bass']);
  });
  it('never regresses: once the second clef has an answer, both stay in (medals are `best`, which never fades)', () => {
    const s = withProgress(withProgress(nameEngine.newStudent(), 'treble', 6, 5), 'bass', 1);
    for (const it of Object.values(s.items)) it.m = -3; // forgotten: the rule reads answers and medals ever earned
    expect(gentleClefs(BOTH, set, s)).toEqual(['treble', 'bass']);
  });
  it('Name It can open the second clef early, or start a bass reader on bass', () => {
    const name = withProgress(nameEngine.newStudent(), 'bass', 6, SOLID_SILVER);
    const fresh = nameEngine.newStudent();
    expect(gentleClefs(BOTH, set, fresh, name)).toEqual(['bass']);
    expect(gentleClefs(BOTH, set, withProgress(nameEngine.newStudent(), 'treble', 1), name)).toEqual(['treble', 'bass']);
    const both = withProgress(structuredClone(name), 'treble', 6, SOLID_SILVER);
    expect(gentleClefs(BOTH, set, fresh, both)).toEqual(['treble', 'bass']);
  });
  it('a mode without treble and bass lanes is returned as chosen', () => {
    const echoLike = { ...set, groups: { echo: set.groups['treble']! } };
    expect(gentleClefs(BOTH, echoLike, undefined)).toEqual(['treble', 'bass']);
  });
  it('names the clef that is joining, once, and only on a real join', () => {
    expect(joiningClef(BOTH, set, nameEngine.newStudent())).toBeNull();
    expect(joiningClef(BOTH, set, withProgress(nameEngine.newStudent(), 'treble', 3, 3))).toBeNull();
    expect(joiningClef(BOTH, set, withProgress(nameEngine.newStudent(), 'treble', 6, 5))).toBe('bass');
    expect(joiningClef(BOTH, set, withProgress(withProgress(nameEngine.newStudent(), 'treble', 6, 5), 'bass', 1))).toBeNull();
    expect(joiningClef(['treble'], set, withProgress(nameEngine.newStudent(), 'treble', 6, 5))).toBeNull();
  });
});

describe('opening five', () => {
  it('opens the first five notes of a fresh lane, once, and leaves progress and gated modes alone', () => {
    const s = nameEngine.newStudent();
    expect(set.groups['treble']!.filter((i) => s.items[i.id]!.unlocked)).toHaveLength(3);
    openGentleStart(set, s, 'treble');
    expect(set.groups['treble']!.filter((i) => s.items[i.id]!.unlocked)).toHaveLength(GENTLE_OPEN);
    expect(set.groups['bass']!.filter((i) => s.items[i.id]!.unlocked)).toHaveLength(3);
    const played = withProgress(nameEngine.newStudent(), 'bass', 1);
    openGentleStart(set, played, 'bass');
    expect(set.groups['bass']!.filter((i) => played.items[i.id]!.unlocked)).toHaveLength(3);
    for (const engine of [wordEngine, melodyEngine]) {
      const g = engine.newStudent();
      const before = JSON.stringify(g);
      openGentleStart(engine.set, g, 'treble');
      expect(JSON.stringify(g), `${engine.set.id} items wait for Name It`).toBe(before);
    }
  });
});

describe('settings', () => {
  it('a new profile defaults to Both', () => {
    expect(DEFAULT_SETTINGS.clefs).toEqual(['treble', 'bass']);
    expect(loadSettings(memoryStore()).clefs).toEqual(['treble', 'bass']);
    expect(lanesFor(loadSettings(memoryStore()), 'name')).toEqual(['treble', 'bass']);
  });
  it('stored choices are kept, per mode too', () => {
    const store = memoryStore();
    saveSettings(store, { clefs: ['treble'], muted: false, lanes: { steps: ['bass'] } });
    const s = loadSettings(store);
    expect(s.clefs).toEqual(['treble']);
    expect(lanesFor(s, 'name')).toEqual(['treble']);
    expect(lanesFor(s, 'steps')).toEqual(['bass']);
  });
  it('remembers which joining messages were shown, and repairs a bad record', () => {
    const store = memoryStore();
    saveSettings(store, { ...DEFAULT_SETTINGS, clefsSeen: ['name:bass'] });
    expect(loadSettings(store).clefsSeen).toEqual(['name:bass']);
    store.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble'], muted: false, clefsSeen: ['name:bass', 'name:bass', 7, null] }));
    expect(loadSettings(store).clefsSeen).toEqual(['name:bass']);
    store.setItem('nrp:v1:settings', JSON.stringify({ clefs: ['treble'], muted: false, clefsSeen: 'bass' }));
    expect(loadSettings(store).clefsSeen).toBeUndefined();
  });
  it('someone who has played but never saved a clef choice keeps treble (what they had)', () => {
    const played = { name: withProgress(nameEngine.newStudent(), 'treble', 2) };
    expect(loadSettings(memoryStore(), undefined, played as never).clefs).toEqual(['treble']);
    expect(loadSettings(memoryStore(), undefined, { name: nameEngine.newStudent() } as never).clefs).toEqual(['treble', 'bass']);
    const store = memoryStore();
    store.setItem('nrp:v1:settings', JSON.stringify({ muted: true }));
    expect(loadSettings(store, undefined, played as never)).toMatchObject({ clefs: ['treble'], muted: true });
  });
});

// ───────────────────────────── simulations ─────────────────────────────

const SEEDS = 20;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const table = (mode: SessionMode<string>, strategy: Strategy, kid: Policy<string>) => {
  const ms = Array.from({ length: SEEDS }, (_, i) => runMilestones(mode, strategy, kid, i + 1));
  return {
    first: mean(ms.map((m) => m.firstSilver)),
    five: mean(ms.map((m) => m.fiveSilver)),
    bassJoins: mean(ms.map((m) => m.bassJoins)),
    bassSilver: mean(ms.map((m) => m.bassSilver)),
    recall: mean(ms.map((m) => m.recallAtJoin)),
  };
};

describe('honest learners: the gentle start costs the treble milestones nothing', () => {
  for (const [name, mode] of [['Name It', NAME_IT_MODE], ['Place It', PLACE_IT_MODE], ['Step or Skip', STEP_SKIP_MODE]] as const) {
    for (const [kid, policy] of Object.entries(KIDS)) {
      it(`${name}, ${kid} learner`, { timeout: 60000 }, () => {
        const treble = table(mode, 'treble-only', policy);
        const gentle = table(mode, 'gentle', policy);
        const both = table(mode, 'both', policy);
        // Five treble silvers: never later than treble alone, and always earlier than both at once.
        expect(gentle.five).toBeLessThanOrEqual(treble.five + 0.01);
        expect(gentle.five).toBeLessThan(both.five);
        // The first silver may take up to one session longer: five open notes share the questions (the price of D104's five answers).
        expect(gentle.first).toBeLessThanOrEqual(treble.first + 1);
        // Bass is not neglected: it joins within a few sessions and has its first silver soon after.
        expect(gentle.bassJoins).toBeLessThanOrEqual(7);
        expect(gentle.bassSilver).toBeLessThanOrEqual(10);
        // The treble notes are still remembered when bass joins.
        expect(gentle.recall).toBeGreaterThan(0.7);
      });
    }
  }
});

describe('guardrails (D104, D174) hold for the gentle start', () => {
  const CASES: [string, SessionMode<string>][] = [
    ['Name It', NAME_IT_MODE],
    ['Place It', PLACE_IT_MODE],
    ['Key to Staff', KEY_TO_STAFF_MODE],
    ['Note Catcher', NOTE_CATCHER_MODE],
    ['Step or Skip', STEP_SKIP_MODE],
  ];
  /** An informed guesser under the gentle rule: random among the answers of the notes open in the clefs being practiced. */
  function gentleGuesser(mode: SessionMode<string>, seed: number, sessions: number, strategy: Strategy) {
    const { engine } = mode;
    let live: StudentState | null = null;
    let active: string[] = [];
    const spy: SessionMode<string> = { ...mode, engine: { ...engine, newStudent: () => (live = engine.newStudent()) } };
    const policy: Policy<string> = {
      answer: (_i, _t, _e, _s, rng) => {
        const open = [...new Set(engine.set.items.filter((i) => active.includes(engine.set.groupOf(i)) && live!.items[i.id]!.unlocked).map((i) => engine.answerOf(i.id)))];
        return { answer: open[Math.floor(rng() * open.length)]!, rtMs: 250 + 100 * rng() };
      },
      pCorrect: () => 0,
    };
    return simulate({
      mode: spy,
      groups: [...BOTH],
      groupsFor: (state) => {
        const clefs = strategy === 'gentle' ? gentleClefs(BOTH, engine.set, state) : [...BOTH];
        if (strategy === 'gentle' && clefs.length === 1) openGentleStart(engine.set, state, clefs[0]!);
        return (active = clefs);
      },
      policy,
      sessions,
      seed,
    });
  }
  const rate = (mode: SessionMode<string>, sessions: number, seeds: number, strategy: Strategy = 'gentle') => {
    let silver = 0;
    let unlocked = 0;
    for (let seed = 1; seed <= seeds; seed++) {
      const r = gentleGuesser(mode, seed, sessions, strategy);
      silver += r.silver;
      unlocked += r.unlocked;
    }
    return { silver: silver / seeds, unlocked: unlocked / seeds };
  };

  for (const [name, mode] of CASES) {
    it(`${name}: an informed guesser earns about nothing in 10 sessions`, { timeout: 60000 }, () => {
      const r = rate(mode, 10, 30);
      expect(r.silver).toBeLessThanOrEqual(0.05);
      expect(r.unlocked).toBeLessThanOrEqual(0.03);
    });
    it(`${name}: over 60 sessions no more than Name It with both clefs, plus 0.05`, { timeout: 120000 }, () => {
      const reference = rate(NAME_IT_MODE, 60, 25, 'both').silver;
      expect(rate(mode, 60, 25).silver).toBeLessThanOrEqual(reference + 0.05);
    });
  }
  it('without the five opening notes treble alone is easy to guess (why they are there)', { timeout: 60000 }, () => {
    let silver = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const { engine } = NAME_IT_MODE;
      let live: StudentState | null = null;
      const spy: SessionMode<string> = { ...NAME_IT_MODE, engine: { ...engine, newStudent: () => (live = engine.newStudent()) } };
      const policy: Policy<string> = {
        answer: (_i, _t, _e, _s, rng) => {
          const open = [...new Set(engine.set.groups['treble']!.filter((i) => live!.items[i.id]!.unlocked).map((i) => engine.answerOf(i.id)))];
          return { answer: open[Math.floor(rng() * open.length)]!, rtMs: 300 };
        },
        pCorrect: () => 0,
      };
      silver += simulate({ mode: spy, groups: ['treble'], policy, sessions: 10, seed }).silver;
    }
    expect(silver / 30).toBeGreaterThan(0.1);
  });
});
