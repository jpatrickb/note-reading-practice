// Fairness measurements (#141, #147, #115): guesser rates, perfect-learner sessions with no silver, and honest
// learners' milestones, per mode and clef choice. SLOW (minutes): not part of CI.
//
//   MODES=name,place npx vitest run --config tests/measure/vitest.config.ts tests/measure/fairness.measure.ts
//   OUT=/path/out.json   where the rows go (one JSON object per mode id)
//
// Rows with `+5` open five notes of a fresh single-clef lane first (`openGentleStart`, the candidate fix of #141).

import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { PACING, PARAMS, type StudentState, createEngine, newStudent } from '../../src/core/engine';
import { ECHO_MODE } from '../../src/core/echo';
import { FIND_ALL_MODE } from '../../src/core/findAll';
import { openGentleStart } from '../../src/core/gentleClef';
import { ITEMS } from '../../src/core/items';
import { KEY_SIG_MODE } from '../../src/core/keySignatures';
import { KEY_TO_STAFF_MODE } from '../../src/core/keyToStaff';
import { LETTER_GROUP, LETTER_MATH_MODE } from '../../src/core/letters';
import { MELODY_MODE, setNameItSource as setMelodyNameItSource } from '../../src/core/melodyBoss';
import { NOTE_CATCHER_MODE } from '../../src/core/noteCatcher';
import { PLACE_IT_MODE } from '../../src/core/placeIt';
import { NAME_IT_MODE, type SessionMode } from '../../src/core/session';
import { SNOWMAN_MODE } from '../../src/core/snowman';
import { STEP_SKIP_MODE } from '../../src/core/stepSkip';
import { WORD_MODE, setNameItSource } from '../../src/core/wordDecoder';
import { type Policy, honestLearner, knower, simulate } from '../sim';

interface Cfg {
  mode: string;
  label: string;
  sm: SessionMode<string>;
  groups: string[];
  /** Open the first five notes of this (fresh) lane first. */
  open5?: boolean;
}

const lane = (mode: string, sm: SessionMode<string>, groups: string[], label: string, open5?: boolean): Cfg => ({ mode, sm, groups, label, open5 });
const clefRows = (mode: string, sm: SessionMode<string>, five: boolean, extra: string[] = []): Cfg[] => {
  const rows: Cfg[] = [];
  for (const c of ['treble', 'bass']) {
    rows.push(lane(mode, sm, [...extra, c], `${c}`));
    if (five) rows.push(lane(mode, sm, [...extra, c], `${c} +5`, true));
  }
  return rows;
};

const CONFIGS: Cfg[] = [
  ...clefRows('name', NAME_IT_MODE, true),
  ...clefRows('place', PLACE_IT_MODE, true),
  ...clefRows('catch', NOTE_CATCHER_MODE, true),
  ...clefRows('k2s', KEY_TO_STAFF_MODE, true),
  ...clefRows('words', WORD_MODE, true),
  ...clefRows('steps', STEP_SKIP_MODE, false),
  ...clefRows('keysig', KEY_SIG_MODE, false),
  ...clefRows('melody', MELODY_MODE, false),
  ...clefRows('snow', SNOWMAN_MODE, false, ['spell']),
  lane('letters', LETTER_MATH_MODE, [LETTER_GROUP], 'letters'),
  lane('find', FIND_ALL_MODE, ['near'], 'near'),
  lane('echo', ECHO_MODE, ['echo'], 'echo'),
];

// RV=on|off forces the end-of-session revisit (#147) on or off for every mode (default: as shipped).
const RV = process.env['RV'];
if (RV) {
  for (const c of CONFIGS) {
    const set = c.sm.engine.set;
    c.sm = { ...c.sm, engine: createEngine(set, { ...PACING, ...set.pacing, revisitNearEnd: RV === 'on' }) };
  }
}

const allSilverName = newStudent();
for (const i of ITEMS) Object.assign(allSilverName.items[i.id]!, { unlocked: true, best: 1, n: 6, c: 6 });

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const se = (xs: number[]) => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / Math.max(1, xs.length - 1) / xs.length);
};
const stat = (xs: number[]) => ({ m: +mean(xs).toFixed(3), se: +se(xs).toFixed(3) });

const num = (name: string, d: number) => Number(process.env[name] ?? d);
const G10 = num('G10', 400);
const G60 = num('G60', 100);
const PSEEDS = num('PSEEDS', 1000);
const KSEEDS = num('KSEEDS', 60);
const KSESSIONS = 40;

function groupsFor(cfg: Cfg) {
  return (state: StudentState) => {
    if (cfg.open5) openGentleStart(cfg.sm.engine.set, state, cfg.groups.at(-1) as 'treble' | 'bass');
    return cfg.groups;
  };
}
const answersOf = (sm: SessionMode<string>) => [...new Set(sm.engine.set.items.map((i) => sm.engine.answerOf(i.id)))];

function informed(cfg: Cfg, seed: number, sessions: number) {
  const { engine } = cfg.sm;
  let live: StudentState | null = null;
  const spy: SessionMode<string> = { ...cfg.sm, engine: { ...engine, newStudent: () => (live = engine.newStudent()) } };
  const items = engine.set.items.filter((i) => cfg.groups.includes(engine.set.groupOf(i)));
  const policy: Policy<string> = {
    answer: (_i, _t, _e, _s, rng) => {
      const open = [...new Set(items.filter((i) => live!.items[i.id]!.unlocked).map((i) => engine.answerOf(i.id)))];
      return { answer: open[Math.floor(rng() * open.length)]!, rtMs: 250 + 100 * rng() };
    },
    pCorrect: () => 0,
  };
  return simulate({ mode: spy, groups: cfg.groups, groupsFor: groupsFor(cfg), policy, sessions, seed });
}

function perfect(cfg: Cfg, p: number, seed: number) {
  const sessions = 3;
  const policy = knower<string>(p, 800, answersOf(cfg.sm));
  const items = cfg.sm.engine.set.items.filter((i) => cfg.groups.includes(cfg.sm.engine.set.groupOf(i)));
  // Sessions that started with an open item still without silver (the only ones that can fairly be asked to earn one).
  const eligible = [true];
  const r = simulate({
    mode: cfg.sm,
    groups: cfg.groups,
    groupsFor: groupsFor(cfg),
    policy,
    sessions,
    seed,
    onSession: (state) => eligible.push(items.some((i) => state.items[i.id]!.unlocked && state.items[i.id]!.best === 0)),
  });
  return { ...r, eligible };
}

const KIDS: Record<string, Policy<string>> = {};

function milestones(cfg: Cfg, learnAfter: number, seed: number) {
  const { engine } = cfg.sm;
  const items = engine.set.items.filter((i) => cfg.groups.includes(engine.set.groupOf(i)));
  const out = { first: Infinity, five: Infinity, all: Infinity, s10: 0, s30: 0, o10: 0, o30: 0 };
  simulate({
    mode: cfg.sm,
    groups: cfg.groups,
    groupsFor: groupsFor(cfg),
    policy: honestLearner({ learnAfter, answerSpace: answersOf(cfg.sm) }),
    sessions: KSESSIONS,
    seed,
    onSession: (state, n) => {
      const silver = items.filter((i) => state.items[i.id]!.best > 0).length;
      const open = items.filter((i) => state.items[i.id]!.unlocked).length;
      if (silver >= 1) out.first = Math.min(out.first, n);
      if (silver >= 5) out.five = Math.min(out.five, n);
      if (open === items.length) out.all = Math.min(out.all, n);
      if (n === 10) Object.assign(out, { s10: silver, o10: open });
      if (n === 30) Object.assign(out, { s30: silver, o30: open });
    },
  });
  return out;
}

it('measure', () => {
  void KIDS;
  void PARAMS;
  setNameItSource(() => allSilverName);
  setMelodyNameItSource(() => allSilverName);
  const only = process.env['MODES']?.split(',');
  const rows: Record<string, unknown>[] = [];
  for (const cfg of CONFIGS.filter((c) => !only || only.includes(c.mode))) {
    const t0 = Date.now();
    const g10 = Array.from({ length: G10 }, (_, i) => informed(cfg, i + 1, 10));
    const g60 = Array.from({ length: G60 }, (_, i) => informed(cfg, i + 1, 60));
    const row: Record<string, unknown> = {
      mode: cfg.mode,
      label: cfg.label,
      g10: stat(g10.map((r) => r.silver)),
      g60: stat(g60.map((r) => r.silver)),
    };
    for (const [name, p] of [['perfect', 1], ['p90', 0.9]] as const) {
      const runs = Array.from({ length: PSEEDS }, (_, i) => perfect(cfg, p, i + 1));
      // share of runs whose session k earned no silver / nothing at all
      row[name] = [0, 1, 2].map((k) => {
        const el = runs.filter((r) => r.eligible[k]);
        return {
          eligible: +(el.length / runs.length).toFixed(3),
          noSilver: +(el.filter((r) => r.sessions[k]!.silver === 0).length / Math.max(1, el.length)).toFixed(4),
          nothing: +(el.filter((r) => r.sessions[k]!.silver + r.sessions[k]!.unlocked + r.sessions[k]!.gold === 0).length / Math.max(1, el.length)).toFixed(4),
        };
      });
    }
    for (const [kid, learnAfter] of [['fast', 1], ['two', 2], ['slow', 4]] as const) {
      const ms = Array.from({ length: KSEEDS }, (_, i) => milestones(cfg, learnAfter, i + 1));
      const cap = (x: number) => Math.min(x, KSESSIONS + 1);
      row[kid] = {
        first: stat(ms.map((m) => cap(m.first))),
        five: stat(ms.map((m) => cap(m.five))),
        all: stat(ms.map((m) => cap(m.all))),
        allReached: +(ms.filter((m) => m.all <= KSESSIONS).length / ms.length).toFixed(2),
        s10: stat(ms.map((m) => m.s10)),
        s30: stat(ms.map((m) => m.s30)),
        o10: stat(ms.map((m) => m.o10)),
        o30: stat(ms.map((m) => m.o30)),
      };
    }
    rows.push(row);
    console.log(`${cfg.mode} ${cfg.label}: ${(Date.now() - t0) / 1000}s`);
  }
  if (process.env['OUT']) writeFileSync(process.env['OUT'], JSON.stringify(rows, null, 1));
});
