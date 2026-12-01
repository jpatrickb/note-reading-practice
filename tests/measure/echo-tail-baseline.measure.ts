// #171 parts 1 and 2: reproduce the slow tail with simulated listeners, then switch one factor off at a time to see where it comes from.
//   SEEDS=60 npx vitest run --config tests/measure/vitest.config.ts tests/measure/echo-tail-baseline.measure.ts --silent=false --maxWorkers=2
// Results are also written to tests/measure/results/.
import { mkdirSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { type ListenerSpec, type RunMetrics, type Variant, firstReach, flat, mean, medianCI, pm, ramp, runListener } from './echo-tail-lib';
import { echoItem } from '../../src/core/echo';

const SEEDS = Number(process.env['SEEDS'] ?? 60);
const HORIZON = 100;
const seeds = Array.from({ length: SEEDS }, (_, i) => i + 1);
const out: string[] = [];
const log = (s = '') => {
  out.push(s);
  console.log(s);
};
const pct = (xs: boolean[]) => `${Math.round((100 * xs.filter(Boolean).length) / xs.length)}%`;

const LISTENERS: ListenerSpec[] = [...[0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95].map(flat), ramp(0.7, 0.9), ramp(0.6, 0.85)];
const HETERO = [0.8, 0.85].map((a) => ({ ...flat(a), label: `${Math.round(a * 100)}% uneven`, spread: 1 }));

const runAll = (v: Variant, spec: ListenerSpec, horizon = HORIZON, stop: 'originals' | 'never' = 'originals') => seeds.map((s) => runListener(v, spec, s, horizon, stop));
/** Per-session share (%) of a count series over a session window the run actually played. */
const share = (series: number[], a: number, b: number) => {
  const xs = series.slice(a - 1, b);
  return xs.length ? (100 * xs.reduce((x, y) => x + y, 0)) / (xs.length * 20) : NaN;
};
const finite = (xs: number[]) => xs.filter((x) => Number.isFinite(x));

it('reproduce', { timeout: 3_000_000 }, () => {
  const v: Variant = { name: 'today' };
  log(`# Echo tail, today's engine. ${SEEDS} seeds per listener, 20 questions a session, one session a day, horizon ${HORIZON} sessions, realistic confusions (#168). Median [bootstrap 95% CI]; ">100" = more than half never got there.`);
  log('');
  log('| listener | sessions to 10 silver | 20 | 30 | 40 | all 40 by 100 | all 40 open (median) | last new question (median) |');
  log('|---|---|---|---|---|---|---|---|');
  const all = new Map<string, RunMetrics[]>();
  for (const spec of [...LISTENERS, ...HETERO]) {
    const rs = runAll(v, spec, HORIZON, 'never');
    all.set(spec.label, rs);
    const reach = (k: number) => medianCI(rs.map((r) => firstReach(r.silverByS, k)), HORIZON);
    log(`| ${spec.label} | ${reach(10)} | ${reach(20)} | ${reach(30)} | ${reach(40)} | ${pct(rs.map((r) => firstReach(r.silverByS, 40) <= HORIZON))} | ${medianCI(rs.map((r) => firstReach(r.openByS, 40)), HORIZON)} | ${medianCI(rs.map((r) => r.lastNewSighting), HORIZON)} |`);
  }
  log('');
  log('Where the questions go and what a session feels like (first 60 sessions; mean±SE over seeds). stuck = item not yet silver with 3+ misses so far; review = already-silver item; new = an item never asked before. empty = session with no new silver or gold; nothing = no silver, gold, polish or unlocked item at all; drought = longest run of empty sessions in the first 60.');
  log('');
  log('| listener | stuck % of questions, s1-20 / 21-40 / 41-60 | review % (s21-40) | new % (s1-20 / 21-40 / 41-60) | empty sessions % | nothing % | longest drought | minutes per session |');
  log('|---|---|---|---|---|---|---|---|');
  for (const [label, rs] of all) {
    const win = (series: (r: RunMetrics) => number[], a: number, b: number) => pm(finite(rs.map((r) => share(series(r), a, b))), 0);
    const empty = rs.map((r) => (100 * r.silverEv.slice(0, 60).filter((x, i) => x + r.goldEv[i]! === 0).length) / Math.min(60, r.sessions));
    const nothing = rs.map((r) => (100 * r.silverEv.slice(0, 60).filter((x, i) => x + r.goldEv[i]! + r.polishEv[i]! + r.unlockEv[i]! === 0).length) / Math.min(60, r.sessions));
    const drought = rs.map((r) => {
      let best = 0;
      let cur = 0;
      r.silverEv.slice(0, 60).forEach((x, i) => (x + r.goldEv[i]! === 0 ? (best = Math.max(best, ++cur)) : (cur = 0)));
      return best;
    });
    log(`| ${label} | ${win((r) => r.stuckQ, 1, 20)} / ${win((r) => r.stuckQ, 21, 40)} / ${win((r) => r.stuckQ, 41, 60)} | ${win((r) => r.silverQ, 21, 40)} | ${win((r) => r.newQ, 1, 20)} / ${win((r) => r.newQ, 21, 40)} / ${win((r) => r.newQ, 41, 60)} | ${pm(empty, 0)} | ${pm(nothing, 0)} | ${pm(drought, 1)} | ${pm(rs.map((r) => mean(r.secs.slice(0, 60)) / 60), 1)} |`);
  }

  log('');
  log('## Which questions are slow (80% listener, original 40 items; mean over seeds)');
  const rs80 = all.get('80%')!;
  const rows = rs80[0]!.perItem.map((p, k) => {
    const xs = rs80.map((r) => r.perItem[k]!);
    return { id: p.id, silverBy: mean(xs.map((x) => x.silver || HORIZON + 1)), reached: xs.filter((x) => x.silver).length / xs.length, q: mean(xs.map((x) => x.q)), miss: mean(xs.map((x) => x.miss)) };
  });
  log('| canonical position | item | mean session of silver (never=101) | % silver by 100 | questions asked | misses |');
  log('|---|---|---|---|---|---|');
  rows.forEach((r, k) => (k % 4 === 0 || k >= 32) && log(`| ${k} | ${r.id} | ${r.silverBy.toFixed(0)} | ${Math.round(100 * r.reached)}% | ${r.q.toFixed(1)} | ${r.miss.toFixed(1)} |`));
  const byRung = new Map<string, number[]>();
  rows.forEach((r) => byRung.set(echoItem(r.id).rung, [...(byRung.get(echoItem(r.id).rung) ?? []), r.silverBy]));
  log('');
  log('By rung: ' + [...byRung].map(([k, e]) => `${k} ${mean(e).toFixed(0)}`).join(', ') + ' (mean session of silver)');
  log('');
  log('## Silver count of the original 40 over time (mean±SE; a finished run counts 40)');
  log('| listener | s10 | s20 | s30 | s40 | s60 | s80 | s100 |');
  log('|---|---|---|---|---|---|---|---|');
  for (const [label, rs] of all) log(`| ${label} | ${[10, 20, 30, 40, 60, 80, 100].map((s) => pm(rs.map((r) => r.silverByS[Math.min(s, r.silverByS.length) - 1] ?? 40), 1)).join(' | ')} |`);

  mkdirSync('tests/measure/results', { recursive: true });
  writeFileSync('tests/measure/results/echo-tail-reproduce.txt', out.join('\n') + '\n');
});

// ───────────────────────── part 2: one factor at a time ─────────────────────────

const ABLATIONS: Variant[] = [
  { name: 'today' },
  { name: 'silver needs recall 0.70, not 0.85', params: { silverP: 0.7 } },
  { name: 'silver needs 2 correct, not 3 (2 clean)', params: { silverMinCorrect: 2 } },
  { name: 'both of the above', params: { silverP: 0.7, silverMinCorrect: 2 } },
  { name: 'a miss costs nothing (model untouched)', missEase: { m: 0, s: 0, keepRun: true } },
  { name: 'a miss costs half', missEase: { m: 0.5, s: 0.5, keepRun: true } },
  { name: 'all 40 open from the start', initialUnlock: 40 },
  { name: 'unlocking never waits for weak items', params: { weakAllowancePer: 1 }, pacing: { maxWeak: 99 } },
  { name: 'session mix: 75% of questions on not-yet-silver items', focusShare: 0.75 },
  { name: 'no forgetting between sessions (1 h gap)', gapHours: 1 },
  { name: 'sessions of 40 questions (same days)', sessionLength: 40 },
  { name: 'only 30 items', itemCount: 30 },
  { name: 'only 20 items', itemCount: 20 },
  { name: 'only 10 items', itemCount: 10 },
];

it('ablations', { timeout: 3_000_000 }, () => {
  out.length = 0;
  log(`# One factor at a time (${SEEDS} seeds; sessions until N of the original items are silver; median [95% CI], ">150" = more than half never got there; all open = every item unlocked). For the 30/20/10-item rows the "all" column is silver on all of them.`);
  for (const spec of [flat(0.75), flat(0.8), flat(0.85), flat(0.9), ramp(0.7, 0.9)]) {
    log('');
    log(`## listener ${spec.label}`);
    log('| change | 10 silver | 20 | all of the (up to) 40 | reached all by 150 | all open |');
    log('|---|---|---|---|---|---|');
    for (const v of ABLATIONS) {
      const rs = runAll(v, spec, 150);
      const n = v.itemCount ?? 40;
      const reach = (k: number) => (k > n ? '-' : medianCI(rs.map((r) => firstReach(r.silverByS, k)), 150));
      log(`| ${v.name} | ${reach(10)} | ${reach(20)} | ${reach(n)} | ${pct(rs.map((r) => firstReach(r.silverByS, n) <= 150))} | ${medianCI(rs.map((r) => firstReach(r.openByS, n)), 150)} |`);
    }
  }
  writeFileSync('tests/measure/results/echo-tail-ablations.txt', out.join('\n') + '\n');
});
