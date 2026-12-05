// #161: a child who saves a progress code before each session and reloads it after a bad one.
// Run: SEEDS=300 npx vitest run --config tests/measure/vitest.config.ts tests/measure/oldcode161.measure.ts
// "bad session" = the session earned no new silver, gold or unlocked item (the most a child can aim for: keep only lucky sessions).
import { it } from 'vitest';
import { type Profile, decodeProfileSections, encodeProfile, mergeImport } from '../../src/core/codec';
import { mergeProfiles } from '../../src/core/merge';
import { type StudentState } from '../../src/core/engine';
import { NAME_IT_MODE, isFinished, nextQuestion, startSession, submit } from '../../src/core/session';
import { DAY, T0, seededRng } from '../helpers';

const engine = NAME_IT_MODE.engine;
const BOTH = ['treble', 'bass'];
const lane = engine.set.items.filter((i) => BOTH.includes(engine.set.groupOf(i)));
const n = Number(process.env['SEEDS'] ?? 300);
type Rule = 'none' | 'today' | 'sync-merge';
type Kid = 'guesser' | 'honest';

const profileOf = (s: StudentState): Profile => ({ name: s }) as unknown as Profile;
const medals = (s: StudentState) => ({ silver: lane.filter((i) => s.items[i.id]!.best >= 1).length, gold: lane.filter((i) => s.items[i.id]!.best >= 2).length });

function run(rule: Rule, kid: Kid, sessions: number, seed: number, accidentAt = -1) {
  const rng = seededRng(seed);
  let state = engine.newStudent();
  const seen = new Map<string, number>();
  const policyAnswer = (id: string) => {
    if (kid === 'honest') return (seen.get(id) ?? 0) >= 3 ? engine.answerOf(id) : null; // learns after 3 looks, "?" until then
    const open = [...new Set(lane.filter((i) => state.items[i.id]!.unlocked).map((i) => engine.answerOf(i.id)))];
    return open[Math.floor(rng() * open.length)]!;
  };
  let now = T0;
  let reloads = 0;
  const codes: string[] = [];
  for (let s = 1; s <= sessions; s++) {
    const before = encodeProfile(profileOf(state), now);
    codes.push(before);
    const session = startSession(BOTH, 20, NAME_IT_MODE);
    let reward = 0;
    while (!isFinished(session)) {
      const q = nextQuestion(session, state, now, rng);
      const a = policyAnswer(q.itemId);
      seen.set(q.itemId, (seen.get(q.itemId) ?? 0) + 1);
      now += kid === 'honest' ? 1800 : 300 + Math.floor(rng() * 100);
      const res = submit(session, state, a, now);
      reward += res.events.filter((e) => e.kind !== 'polished').length;
      now += res.outcome === 'correct' ? 800 : 4000;
    }
    const reloadNow = (code: string) => {
      const dec = decodeProfileSections(code, now);
      const dev = profileOf(state);
      const next = rule === 'today' ? mergeImport(dev, dec) : mergeProfiles(dev, dec, now);
      state = (next as unknown as Record<string, StudentState>)['name']!;
      reloads++;
    };
    if (rule !== 'none' && kid === 'guesser' && reward === 0) reloadNow(before);
    if (kid === 'honest' && s === accidentAt && rule !== 'none') reloadNow(codes[Math.max(0, s - 8)]!); // a code from a week ago, loaded by mistake
    now += DAY;
  }
  return { ...medals(state), reloads, open: lane.filter((i) => state.items[i.id]!.unlocked).length };
}
const stat = (rule: Rule, kid: Kid, sessions: number, accidentAt = -1) => {
  const xs = Array.from({ length: n }, (_, i) => run(rule, kid, sessions, i + 1, accidentAt));
  type X = (typeof xs)[0];
  const mean = (f: (x: X) => number) => xs.reduce((a, x) => a + f(x), 0) / n;
  const se = (f: (x: X) => number) => {
    const m = mean(f);
    return Math.sqrt(xs.reduce((a, x) => a + (f(x) - m) ** 2, 0) / (n - 1) / n);
  };
  return `silver ${mean((x) => x.silver).toFixed(3)}±${se((x) => x.silver).toFixed(3)} gold ${mean((x) => x.gold).toFixed(3)}±${se((x) => x.gold).toFixed(3)} reloads ${mean((x) => x.reloads).toFixed(1)} open ${mean((x) => x.open).toFixed(1)}`;
};
it('oldcode161', () => {
  for (const s of [10, 60]) {
    console.log(`GUESSER ${s} sessions`);
    for (const r of ['none', 'today', 'sync-merge'] as Rule[]) console.log(`  ${r.padEnd(12)} ${stat(r, 'guesser', s)}`);
  }
  for (const s of [10, 60]) {
    const at = Math.floor(s / 2) + 4;
    console.log(`HONEST (learns after 3 looks) ${s} sessions, a week-old code loaded by mistake at session ${at}`);
    for (const r of ['none', 'today', 'sync-merge'] as Rule[]) console.log(`  ${r.padEnd(12)} ${stat(r, 'honest', s, at)}`);
  }
});
