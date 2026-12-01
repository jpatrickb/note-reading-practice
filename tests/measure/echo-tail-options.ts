// #171: the options measured (shared by the listener and guesser measurements). Nothing here is in src/: each is a Variant of the real engine.
import type { Variant } from './echo-tail-lib';

export const OPTIONS: Variant[] = [
  { name: 'a: nothing (today)' },
  // The #168 rungs open once 32 of the original 40 are silver (and, for stages 2 and 3, the earlier new stage is whole).
  { name: 'b: later rungs open at 32 of 40', originalsGate: 32 },
  // Original rungs open sooner: the next item needs fewer of the open ones solid (today: at most floor(open/8), max 2, weak ones allowed).
  { name: 'c1: up to 4 weak items may be open (1 per 4)', params: { weakAllowancePer: 4 }, pacing: { maxWeak: 4 } },
  { name: 'c2: up to 8 weak items may be open (1 per 2)', params: { weakAllowancePer: 2 }, pacing: { maxWeak: 8 } },
  // A miss costs less (the same on every Echo question, which are all ear questions).
  { name: 'd1: a miss costs half (recall, stability, run kept)', missEase: { m: 0.5, s: 0.5, keepRun: true } },
  { name: 'd2: a miss costs a quarter of the recall drop', missEase: { m: 0.25, s: 0.5, keepRun: true } },
  // Scaffolding after a miss: policy side only (the listener learns a little from the replay), the engine is untouched.
  { name: 'e1: scaffold after a miss, closes 3% of the gap', scaffold: { gain: 0.03, seconds: 8 } },
  { name: 'e2: scaffold after a miss, closes 6% of the gap', scaffold: { gain: 0.06, seconds: 8 } },
  // f: best ideas. f1: a miss costs half, but only on an item that already has 3 right answers (evidence of knowing it): a guesser
  // has none, so a new item and a lucky guess are punished exactly as today. f2/f3 combine with the 32-of-40 gate.
  { name: 'f1: a miss costs half once the item has 3 right answers', missEase: { m: 0.5, s: 0.5, keepRun: true, after: 3 } },
  { name: 'f2: f1 + later rungs open at 32 of 40', missEase: { m: 0.5, s: 0.5, keepRun: true, after: 3 }, originalsGate: 32 },
  { name: 'f3: f1 + c1 (4 weak items may be open)', missEase: { m: 0.5, s: 0.5, keepRun: true, after: 3 }, params: { weakAllowancePer: 4 }, pacing: { maxWeak: 4 } },
];
