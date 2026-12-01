// #171 part 3 (listeners): each option against simulated honest listeners, plus the "existing players keep everything" check.
//   SEEDS=60 npx vitest run --config tests/measure/vitest.config.ts tests/measure/echo-tail-listeners.measure.ts --silent=false --maxWorkers=2
import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { ECHO } from '../../src/core/echo';
import { type ListenerSpec, type RunMetrics, type Variant, firstReach, flat, mean, medianCI, pm, quantile, ramp, runListener } from './echo-tail-lib';
import { OPTIONS } from './echo-tail-options';

const SEEDS = Number(process.env['SEEDS'] ?? 60);
const HORIZON = Number(process.env['HORIZON'] ?? 150);
const seeds = Array.from({ length: SEEDS }, (_, i) => i + 1);
const only = process.env['ONLY'];
const options = only ? OPTIONS.filter((o) => o.name.startsWith(only)) : OPTIONS;
const out: string[] = [];
const log = (s = '') => {
  out.push(s);
  console.log(s);
};
const pct = (xs: boolean[]) => `${Math.round((100 * xs.filter(Boolean).length) / xs.length)}%`;
const LISTENERS: ListenerSpec[] = [...[0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95].map(flat), ramp(0.7, 0.9), ramp(0.6, 0.85)];

const cache = new Map<string, RunMetrics[]>();
const runs = (v: Variant, spec: ListenerSpec) => {
  const key = `${v.name}|${spec.label}`;
  if (!cache.has(key)) cache.set(key, seeds.map((s) => runListener(v, spec, s, HORIZON, 'never')));
  return cache.get(key)!;
};
const empty = (r: RunMetrics, n: number) => (100 * r.silverEv.slice(0, n).filter((x, i) => x + r.goldEv[i]! === 0).length) / Math.min(n, r.sessions);

it('listeners x options', { timeout: 3_500_000 }, () => {
  log(`# Options against honest listeners (${SEEDS} seeds, realistic confusions, one session a day, horizon ${HORIZON}). Median [95% CI]; ">${HORIZON}" = more than half never got there.`);
  const tables: [string, (rs: RunMetrics[]) => string][] = [
    ['Sessions until all 40 original items are silver (and % who got there)', (rs) => `${medianCI(rs.map((r) => firstReach(r.silverByS, 40)), HORIZON)} ${pct(rs.map((r) => firstReach(r.silverByS, 40) <= HORIZON))}`],
    ['Sessions until 30 original items are silver', (rs) => medianCI(rs.map((r) => firstReach(r.silverByS, 30)), HORIZON)],
    ['Sessions until the first NEW kind of question (a leap of 3 or 5 keys) opens', (rs) => medianCI(rs.map((r) => firstReach(r.laterOpenByS, 1)), HORIZON)],
    ['Sessions until the first new-kind question is silver', (rs) => medianCI(rs.map((r) => firstReach(r.laterSilverByS, 1)), HORIZON)],
    ['Sessions with no new silver or gold, % of the first 60 (mean±SE)', (rs) => pm(rs.map((r) => empty(r, 60)), 0)],
    ['Questions on stuck items (3+ misses, not yet silver), % of sessions 21-60 (mean±SE)', (rs) => pm(rs.map((r) => (100 * r.stuckQ.slice(20, 60).reduce((a, b) => a + b, 0)) / (20 * Math.max(1, Math.min(40, r.sessions - 20)))), 0)],
  ];
  for (const [title, f] of tables) {
    log('');
    log(`## ${title}`);
    log(`| option | ${LISTENERS.map((l) => l.label).join(' | ')} |`);
    log(`|---|${LISTENERS.map(() => '---').join('|')}|`);
    for (const v of options) log(`| ${v.name} | ${LISTENERS.map((l) => f(runs(v, l))).join(' | ')} |`);
  }

  log('');
  log('## A 75% listener\'s month (30 daily sessions; mean±SE over seeds; "month" at 5 sessions a week is about session 20)');
  log('| option | original silver at s20 / s30 | open (all kinds) at s30 | new kinds silver at s30 | empty sessions of first 20 / 30 | longest drought in 30 | % of questions on stuck items (s11-30) | minutes per session |');
  log('|---|---|---|---|---|---|---|---|');
  const l75 = flat(0.75);
  for (const v of options) {
    const rs = runs(v, l75);
    const at = (r: RunMetrics, k: number) => (s: number[]) => s[Math.min(k, s.length) - 1] ?? 0;
    const drought = rs.map((r) => {
      let best = 0;
      let cur = 0;
      r.silverEv.slice(0, 30).forEach((x, i) => (x + r.goldEv[i]! === 0 ? (best = Math.max(best, ++cur)) : (cur = 0)));
      return best;
    });
    log(`| ${v.name} | ${pm(rs.map((r) => at(r, 20)(r.silverByS)), 1)} / ${pm(rs.map((r) => at(r, 30)(r.silverByS)), 1)} | ${pm(rs.map((r) => at(r, 30)(r.openByS) + at(r, 30)(r.laterOpenByS)), 1)} | ${pm(rs.map((r) => at(r, 30)(r.laterSilverByS)), 1)} | ${pm(rs.map((r) => (r.silverEv.slice(0, 20).filter((x, i) => x + r.goldEv[i]! === 0).length)), 1)} / ${pm(rs.map((r) => (r.silverEv.slice(0, 30).filter((x, i) => x + r.goldEv[i]! === 0).length)), 1)} | ${pm(drought, 1)} | ${pm(rs.map((r) => (100 * r.stuckQ.slice(10, 30).reduce((a, b) => a + b, 0)) / (20 * 20)), 0)} | ${pm(rs.map((r) => mean(r.secs.slice(0, 30)) / 60), 1)} |`);
  }
  log('');
  log('Spread of the 75% listener (original silver at s30, 10th / 50th / 90th percentile): ' + options.map((v) => `${v.name.split(':')[0]} ${[0.1, 0.5, 0.9].map((q) => quantile(runs(v, l75).map((r) => r.silverByS[29]!), q).toFixed(0)).join('/')}`).join('; '));

  mkdirSync('tests/measure/results', { recursive: true });
  writeFileSync(`tests/measure/results/echo-tail-options-listeners${only ? '-' + only : ''}.txt`, out.join('\n') + '\n');
});

// ── existing players: no option takes a medal or an open item away ──
it('existing players keep every medal and open item under every option', { timeout: 600_000 }, () => {
  const rows: string[] = [];
  for (const spec of [flat(0.8), flat(0.9)]) {
    for (const seed of [1, 2, 3, 4, 5]) {
      const start = runListener(OPTIONS[0]!, spec, seed, 35, 'never').state;
      const snap = JSON.stringify(start);
      for (const v of OPTIONS) {
        const copy = JSON.parse(snap);
        const before = ECHO.items.map((i) => ({ id: i.id, open: copy.items[i.id].unlocked, best: copy.items[i.id].best }));
        const r = runListener(v, spec, seed + 100, 25, 'never', copy);
        expect(r.regressed, `${v.name} ${spec.label} ${seed}`).toBe(false);
        for (const b of before) {
          const now = r.state.items[b.id]!;
          if (b.open) expect(now.unlocked, `${v.name} lost open ${b.id}`).toBe(true);
          expect(now.best, `${v.name} lost medal ${b.id}`).toBeGreaterThanOrEqual(b.best);
        }
      }
    }
    rows.push(`${spec.label}: 5 saved states (35 sessions in) continued 25 sessions under each of ${OPTIONS.length} options: no medal lost, no open item closed`);
  }
  console.log(rows.join('\n'));
});
