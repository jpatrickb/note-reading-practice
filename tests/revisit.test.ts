// The end-of-session revisit (#147): a near-perfect session with no silver yet ends by revisiting items answered right once.

import { describe, expect, it } from 'vitest';
import { PACING, createEngine, nameEngine } from '../src/core/engine';
import { LETTER_GROUP, LETTER_MATH_MODE } from '../src/core/letters';
import { NAME_IT_MODE, type SessionMode, isFinished, nextQuestion, startSession, submit } from '../src/core/session';
import { T0, seededRng } from './helpers';

/** Play a session, recording the pick mode the engine was asked for on each question. */
/** `noSilver` drops silver events as they happen, so the trigger is tested on its own conditions (accuracy and length). */
function play(mode: SessionMode<string>, groups: string[], right: (n: number) => boolean, silverAt?: number, noSilver = false) {
  const modes: (string | undefined)[] = [];
  const { engine } = mode;
  const spy: SessionMode<string> = {
    ...mode,
    engine: { ...engine, selectItem: (s, g, now, rng, recent, pick) => (modes.push(pick), engine.selectItem(s, g, now, rng, recent, pick)) },
  };
  const state = engine.newStudent();
  const session = startSession(groups, 20, spy);
  const rng = seededRng(3);
  let now = T0;
  while (!isFinished(session)) {
    const n = session.results.length;
    const q = nextQuestion(session, state, now, rng);
    now += 800;
    submit(session, state, right(n) ? engine.answerOf(q.itemId) : null, now);
    if (noSilver) session.events = session.events.filter((e) => e.kind !== 'silver');
    if (silverAt === n) session.events.push({ kind: 'silver', itemId: q.itemId });
    now += 800;
  }
  return { modes, session, state };
}

describe('end-of-session revisit', () => {
  it('a perfect session with no silver yet asks to revisit in exactly its last three questions', () => {
    const { modes } = play(NAME_IT_MODE, ['treble'], () => true, undefined, true);
    expect(modes.slice(0, 17).every((m) => m === 'normal')).toBe(true);
    expect(modes.slice(17)).toEqual(['revisit', 'revisit', 'revisit']);
  });

  it('a perfect session that earns silver on its own stops revisiting once it has', () => {
    const { modes, session } = play(NAME_IT_MODE, ['treble'], () => true);
    expect(session.events.some((e) => e.kind === 'silver')).toBe(true);
    expect(modes.slice(17).every((m) => m === 'finish')).toBe(true);
  });

  it('a session that already earned silver, or has too many misses, finishes plainly', () => {
    expect(play(NAME_IT_MODE, ['treble'], () => true, 5).modes.slice(17)).toEqual(['finish', 'finish', 'finish']);
    expect(play(NAME_IT_MODE, ['treble'], (n) => n % 2 === 0).modes.slice(17)).toEqual(['finish', 'finish', 'finish']);
    expect(play(NAME_IT_MODE, ['treble'], (n) => n >= 18).modes.slice(17)).toEqual(['finish', 'finish', 'finish']);
  });

  it('a guesser (mostly wrong) never triggers it', () => {
    expect(play(NAME_IT_MODE, ['treble'], (n) => n % 5 === 0).modes).not.toContain('revisit');
  });

  it("'revisit' picks an open item answered right once and not yet silver; with none it is 'finish'", () => {
    const state = nameEngine.newStudent();
    const [a, b, c] = nameEngine.set.groups['treble']!;
    Object.assign(state.items[a!.id]!, { n: 1, c: 1 });
    Object.assign(state.items[b!.id]!, { n: 3, c: 2 }); // missed once
    Object.assign(state.items[c!.id]!, { n: 2, c: 2, best: 1 }); // already silver
    for (let i = 0; i < 30; i++) expect(nameEngine.selectItem(state, ['treble'], T0, seededRng(i), [], 'revisit')).toBe(a!.id);
    state.items[a!.id]!.best = 1;
    const picks = new Set(Array.from({ length: 40 }, (_, i) => nameEngine.selectItem(state, ['treble'], T0, seededRng(i), [], 'revisit')));
    expect(picks.size).toBeGreaterThan(1);
  });

  it("is on for Letter Math (#147; its other pacing stays owner-tuned, #25) and off in STRICT pacing, where 'revisit' is 'finish'", () => {
    const { engine } = LETTER_MATH_MODE;
    expect(engine.set.pacing?.revisitNearEnd).not.toBe(false);
    const state = engine.newStudent();
    const first = engine.set.groups[LETTER_GROUP]![0]!;
    Object.assign(state.items[first.id]!, { n: 1, c: 1 });
    const picks = new Set(Array.from({ length: 60 }, (_, i) => engine.selectItem(state, [LETTER_GROUP], T0, seededRng(i), [], 'revisit')));
    expect([...picks]).toEqual([first.id]);
    const strict = createEngine(LETTER_MATH_MODE.engine.set, { ...PACING, revisitNearEnd: false });
    const others = engine.set.groups[LETTER_GROUP]!.slice(1, 3);
    const strictPicks = new Set(Array.from({ length: 60 }, (_, i) => strict.selectItem(state, [LETTER_GROUP], T0, seededRng(i), [], 'revisit')));
    expect(strictPicks.size).toBeGreaterThan(1);
    expect([...strictPicks].some((id) => others.some((o) => o.id === id))).toBe(true);
  });
});
