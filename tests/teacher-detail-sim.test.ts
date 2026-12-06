// "Still tricky" and the detail's numbers, checked against the real engine (#43): simulated kids play Name It,
// the state goes through the progress code (which caps answer counts at 15 and rounds every field), and the
// teacher's view is compared with what the child's own screens show. Made-up kids only.
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { encodeProfile } from '../src/core/codec';
import { type StudentState, daysThisWeek, isDusty, level, nameEngine } from '../src/core/engine';
import { MODES } from '../src/ui/modes';
import { type Detail, TRICKY_MIN_ATTEMPTS, detailOf, stillTricky, weekCounts } from '../src/teacher/detail';
import { HOUR } from './helpers';
import { type Policy, honestLearner, knower, learner, simulate } from './sim';
import { makeProfile } from './teacherFixtures';

const nameMode = MODES.find((m) => m.id === 'name')!;

/** Right `p` of the time on every note, otherwise a wrong answer (never "?"). */
const fixed = (p: number): Policy<string> => ({
  answer: (_id, target, _e, _s, rng) => ({ answer: rng() < p ? target : target === 'C' ? 'D' : 'C', rtMs: 2500 * (0.75 + 0.5 * rng()) }),
  pCorrect: () => p,
});

const play = (policy: Policy<string>, sessions: number, seed: number): StudentState => simulate({ engine: nameEngine as never, groups: ['treble', 'bass'], policy, sessions, seed }).state;

/** The state as the teacher gets it: through the progress code, at server time `now`. */
function viaCode(state: StudentState, now: number): { code: string; detail: Detail } {
  const profile = makeProfile({ modes: {} }, now);
  for (const m of Object.keys(profile)) profile[m]!.practiceDays = [];
  profile['name'] = state;
  const code = encodeProfile(profile, now);
  return { code, detail: detailOf(code, MODES, now, now) as Detail };
}
const lastOf = (st: StudentState) => Math.max(...Object.values(st.items).map((i) => i.last));

const SESSIONS = [10, 30, 60];
const SEEDS = [1, 2, 3, 4, 5, 6];

/** Items the rule can speak about (open, no medal, enough tries), before the code, and which of them it lists after. */
function rates(policy: Policy<string>) {
  let eligible = 0;
  let listed = 0;
  let runs = 0;
  let runsWithAny = 0;
  for (const sessions of SESSIONS) {
    for (const seed of SEEDS) {
      const st = play(policy, sessions, seed);
      const { detail } = viaCode(st, lastOf(st) + HOUR);
      const e = Object.values(st.items).filter((i) => i.unlocked && i.best === 0 && i.n >= TRICKY_MIN_ATTEMPTS).length;
      const l = detail.tricky.length;
      eligible += e;
      listed += l;
      runs++;
      if (l > 0) runsWithAny++;
    }
  }
  return { eligible, listed, runs, runsWithAny };
}

describe('still tricky against the real engine, after a codec round trip', () => {
  const struggling = { 'right 35%': fixed(0.35), 'right 50%': fixed(0.5), 'right 60%': fixed(0.6) };
  const fine = { 'right 90%': fixed(0.9), 'sure of every note': knower(0.97), 'learns after 1 look': honestLearner({ learnAfter: 1 }), 'learns after 2 looks': honestLearner({ learnAfter: 2 }), 'learns after 4 looks': honestLearner({ learnAfter: 4 }) };
  const report: string[] = [];

  it('lists most of the items a struggling child keeps missing (false negatives are rare)', () => {
    for (const [name, p] of Object.entries(struggling)) {
      const r = rates(p);
      report.push(`${name}: listed ${r.listed} of ${r.eligible} eligible items (miss rate ${(1 - r.listed / Math.max(1, r.eligible)).toFixed(2)})`);
      expect(r.eligible).toBeGreaterThan(20);
      expect(r.listed / r.eligible).toBeGreaterThanOrEqual(0.8);
    }
  });

  it('lists almost nothing for children who know the notes or are learning at a normal pace (false positives are rare)', () => {
    for (const [name, p] of Object.entries(fine)) {
      const r = rates(p);
      report.push(`${name}: listed ${r.listed} items in ${r.runs} runs (${r.runsWithAny} runs had any)`);
      expect(r.runsWithAny / r.runs).toBeLessThanOrEqual(0.15);
    }
  });

  it('is not fooled by the 15 cap: 80 answers with 20 right is still listed', () => {
    const st = play(fixed(0.25), 40, 7);
    const capped = Object.values(st.items).filter((i) => i.n > 15);
    expect(capped.length).toBeGreaterThan(0); // a real kid who kept missing the same notes, well past the cap
    const { detail } = viaCode(st, lastOf(st) + HOUR);
    const listed = new Set(detail.tricky.map((t) => t.itemId));
    const over = Object.entries(st.items).filter(([, i]) => i.unlocked && i.best === 0 && i.n > 40 && i.c / i.n < 0.4);
    for (const [id] of over) expect(listed.has(id)).toBe(true);
  });

  it('writes its numbers for the PR', () => {
    const borderline = { 'right 70%': fixed(0.7), 'right 80%': fixed(0.8), 'learns after 8 looks': honestLearner({ learnAfter: 8 }), 'beginner': learner(() => 0.1, 2000) };
    for (const [name, p] of Object.entries(borderline)) {
      const r = rates(p);
      report.push(`(borderline) ${name}: listed ${r.listed} of ${r.eligible} eligible items`);
    }
    writeFileSync(process.env['TRICKY_REPORT'] ?? '/dev/null', report.join('\n'));
  });
});

describe('the detail agrees with the child’s own screens, after a codec round trip', () => {
  const kids = [fixed(0.5), fixed(0.9), knower(0.97), honestLearner({ learnAfter: 2 }), honestLearner({ learnAfter: 4 }), learner(() => 0.1, 2000)];
  const cases: { st: StudentState; now: number }[] = [];
  for (const [k, kid] of kids.entries()) {
    for (const sessions of [3, 12, 40]) {
      const st = play(kid, sessions, 11 + k);
      // Look right away, after a night, after a week, after a month away.
      for (const hours of [0.5, 20, 7 * 24, 30 * 24]) cases.push({ st, now: lastOf(st) + hours * HOUR });
    }
  }

  it('medal counts match the pill on the child’s My progress screen', () => {
    for (const { st, now } of cases) {
      const { detail } = viaCode(st, now);
      const kid = nameMode.counts(st);
      expect({ silver: detail.summary.silver, gold: detail.summary.gold }).toEqual(kid);
    }
  });

  it('notes needing a polish match the child’s count of faded notes (within rounding of the time since last answer)', () => {
    let off = 0;
    for (const { st, now } of cases) {
      const { detail } = viaCode(st, now);
      const kid = Object.values(st.items).filter((it) => level(it) !== 'locked' && isDusty(it, now)).length;
      if (detail.summary.polish !== kid) off++;
      // Never wildly different: a note right at the edge can tip either way after rounding, nothing more.
      expect(Math.abs((detail.summary.polish ?? 0) - kid)).toBeLessThanOrEqual(Math.max(1, Math.round(kid * 0.15)));
    }
    expect(off / cases.length).toBeLessThanOrEqual(0.15);
  });

  it('practice days match the days the child’s home screen counts', () => {
    for (const { st, now } of cases) {
      const { detail } = viaCode(st, now);
      expect(detail.summary.daysThisWeek).toBe(daysThisWeek(st, now));
      expect(weekCounts(detail.calendar!).thisWeek).toBe(daysThisWeek(st, now));
    }
  });

  it('every listed tricky note is an open note with no medal in the child’s own state', () => {
    for (const { st, now } of cases) {
      const { detail } = viaCode(st, now);
      for (const t of stillTricky(detail.states['name']!, nameMode)) {
        const it = st.items[t.itemId]!;
        expect(it.unlocked && it.best === 0 && it.n >= TRICKY_MIN_ATTEMPTS).toBe(true);
      }
    }
  });
});
