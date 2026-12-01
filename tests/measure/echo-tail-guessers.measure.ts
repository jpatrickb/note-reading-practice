// #171 part 3 (guessers): every option against the four guessers of tests/echo-later.test.ts, from scratch and primed
// at each later stage, at 10 and 60 sessions. Bars (D104, D174): <= 0.05 silver per run at 10 sessions; <= Name It's
// informed guesser + 0.05 at 60. "silver" counts every item the guesser was not given, original or later.
//   SEEDS10=100 SEEDS60=30 ONLY=b npx vitest run --config tests/measure/vitest.config.ts tests/measure/echo-tail-guessers.measure.ts --silent=false --maxWorkers=2
import { mkdirSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { LETTERS } from '../../src/core/music';
import { NAME_IT_MODE } from '../../src/core/session';
import { type Variant, mean, runGuesser, se } from './echo-tail-lib';
import { OPTIONS } from './echo-tail-options';
import { randomGuesser, simulate } from '../sim';

const S10 = Number(process.env['SEEDS10'] ?? 100);
const S60 = Number(process.env['SEEDS60'] ?? 30);
const only = process.env['ONLY'];
const extra: Variant[] = [];
const options = (only ? OPTIONS.filter((o) => o.name.startsWith(only)) : OPTIONS).concat(extra);
const ALL_KINDS = ['informed', 'reference-aware', 'direction-only', 'uniform'] as const;
const KINDS = process.env['KIND'] ? ALL_KINDS.filter((k) => k === process.env['KIND']) : ALL_KINDS;
const STAGES = ['scratch', 1, 2, 3] as const;
const seeds = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const out: string[] = [];
const log = (s = '') => {
  out.push(s);
  console.log(s);
};

it('guessers x options', { timeout: 3_500_000 }, () => {
  const nameIt = (n: number, sessions: number) => mean(seeds(n).map((seed) => simulate({ mode: NAME_IT_MODE, groups: ['treble', 'bass'], policy: randomGuesser(LETTERS), sessions, seed }).silver));
  const ni60 = nameIt(S60, 60);
  const bar60 = ni60 + 0.05;
  log(`# Guessers x options. ${S10} seeds at 10 sessions (bar 0.05), ${S60} seeds at 60 (bar Name It + 0.05 = ${bar60.toFixed(3)}; Name It informed guesser over the same seeds: ${ni60.toFixed(3)}).`);
  log('Cells: mean silver per run±SE (total silver events / runs). "scratch" = new player, "1/2/3" = every earlier stage silver (option-specific: with the 32-of-40 gate the last 8 originals are NOT given). FAIL = mean above the bar.');
  let fails = 0;
  for (const v of options) {
    log('');
    log(`## ${v.name}`);
    log('| guesser | stage | 10 sessions | bar | 60 sessions | bar | unlocked per run (60) |');
    log('|---|---|---|---|---|---|---|');
    for (const kind of KINDS) {
      for (const stage of STAGES) {
        const a = seeds(S10).map((s) => runGuesser(v, kind, stage, s, 10));
        const b = seeds(S60).map((s) => runGuesser(v, kind, stage, s, 60));
        const sa = a.map((r) => r.silver);
        const sb = b.map((r) => r.silver);
        const f10 = mean(sa) > 0.05;
        const f60 = mean(sb) > bar60;
        fails += Number(f10) + Number(f60);
        log(`| ${kind} | ${stage} | ${mean(sa).toFixed(3)}±${se(sa).toFixed(3)} (${sa.reduce((x, y) => x + y, 0)}/${S10}) ${f10 ? 'FAIL' : 'ok'} | 0.05 | ${mean(sb).toFixed(3)}±${se(sb).toFixed(3)} (${sb.reduce((x, y) => x + y, 0)}/${S60}) ${f60 ? 'FAIL' : 'ok'} | ${bar60.toFixed(3)} | ${mean(b.map((r) => r.unlocked)).toFixed(1)}; gold ${b.reduce((x, r) => x + r.gold, 0)} |`);
      }
    }
    log(`Cells over the bar for this option: ${fails}`);
    fails = 0;
  }
  mkdirSync('tests/measure/results', { recursive: true });
  writeFileSync(`tests/measure/results/echo-tail-options-guessers${only ? '-' + only : ''}${process.env['KIND'] ? '-' + process.env['KIND'] : ''}-${S10}x${S60}.txt`, out.join('\n') + '\n');
});
