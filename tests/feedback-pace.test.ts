// @vitest-environment jsdom
// Pace budget with the REAL synth (audio on, fake audio context): how long a right answer stays up before
// the next question, per mode, and the shared skip-ahead rules (tap/key skips, guards, holds, top bar).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Synth } from '../src/audio/synth';
import { ITEMS } from '../src/core/items';
import { startSession } from '../src/core/session';
import { loadProfile } from '../src/core/storage';
import { h } from '../src/ui/dom';
import { MODES } from '../src/ui/modes';
import { type PlayHost, SKIP_GUARD_MS, SKIP_SETTLE_MS } from '../src/ui/playShell';
import { T0 } from './helpers';

class FakeNode {
  gain = { value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} };
  frequency = { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} };
  type = '';
  onended: (() => void) | null = null;
  connect<T>(to: T): T {
    return to;
  }
  disconnect() {}
  start() {}
  stop() {}
}
class FakeCtx {
  currentTime = 10;
  state = 'running';
  destination = new FakeNode();
  resume() {
    return Promise.resolve();
  }
  createGain() {
    return new FakeNode();
  }
  createBiquadFilter() {
    return new FakeNode();
  }
  createOscillator() {
    return new FakeNode();
  }
}

const memoryStore = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const silverProfile = () => {
  const p = loadProfile(memoryStore());
  for (const i of ITEMS) Object.assign(p.name.items[i.id]!, { unlocked: true, best: 1, n: 6, c: 6 });
  return p;
};

let ctx: FakeCtx;
let synth: Synth;
beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
  ctx = new FakeCtx();
  synth = new Synth({ createContext: () => ctx as unknown as AudioContext, keepAlive: { start() {}, stop() {}, touch() {} } as never });
  synth.unlock();
});
afterEach(() => vi.useRealTimers());

const step = (ms: number) => {
  ctx.currentTime += ms / 1000;
  vi.advanceTimersByTime(ms);
};

function open(modeId: string, length = 5) {
  const m = MODES.find((x) => x.id === modeId)!;
  const profile = silverProfile();
  const session = startSession(m.groups(['treble'], profile), length, m.session);
  const host: PlayHost = {
    session,
    state: m.core.engine.newStudent(),
    now: () => T0,
    save: vi.fn(),
    announce: vi.fn(),
    muteButton: () => h('button', { 'data-testid': 'mute' }, 'mute'),
    quit: vi.fn(),
    finish: vi.fn(),
    stopSound: () => synth.stopAll(),
    audioPendingMs: () => synth.pendingMs(),
    fadeSound: (ms) => synth.stopAll(ms),
  };
  const shell = m.createPlay(host, { synth, profile });
  document.body.append(shell.render());
  return { m, session, shell, host };
}

/** Milliseconds from a right answer until a new question is asked. */
async function rightAnswerMs(modeId: string): Promise<number> {
  const { m, session, shell } = open(modeId);
  await Promise.resolve();
  const first = session.current!.itemId;
  // A kid answers after hearing the question (anything sounding on ask has finished).
  for (let t = 0; t < 10_000 && synth.pendingMs() > 0; t += 10) step(10);
  shell.answer(String(m.core.engine.answerOf(first)));
  expect(session.results[0]?.outcome, modeId).toBe('correct');
  for (let t = 10; t <= 12_000; t += 10) {
    step(10);
    if (session.current && session.current.itemId !== first && !document.querySelector('.praise')) return t;
  }
  return Infinity;
}

/** Develop's pace for a right answer with no medal (each mode's own `correctMs`). */
const BEFORE_MS: Record<string, number> = { name: 700, letters: 1000, place: 900, catch: 700, find: 1100, k2s: 900, words: 1800, steps: 1800, snow: 1400, echo: 900, keysig: 1000, melody: 0 };

describe('right-answer pace with audio on', () => {
  it.each(MODES.map((m) => m.id))('%s: next question within its budget', async (id) => {
    const ms = await rightAnswerMs(id);
    if (id === 'melody') return; // the playback is its reward (skippable)
    expect(ms).toBeGreaterThan(0);
    expect(ms).toBeLessThanOrEqual(id === 'snow' ? 2000 : id === 'echo' ? 1200 : BEFORE_MS[id]! + 400);
  });
});

describe('skip-ahead after a right answer', () => {
  async function snowRight() {
    const { m, session, shell } = open('snow');
    await Promise.resolve();
    const first = session.current!.itemId;
    shell.answer(String(m.core.engine.answerOf(first)));
    return { m, session, first, shell };
  }
  const tap = (target: Element, ms = 50) => {
    target.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    step(ms);
    target.dispatchEvent(new Event('pointerup', { bubbles: true }));
  };

  it('the answering tap never skips; a later tap does, fading the sound (pendingMs drops to the fade)', async () => {
    const { session } = await snowRight();
    const card = document.querySelector('.snow-card')!;
    tap(card, 10); // inside the guard
    expect(session.current).toBeNull();
    step(SKIP_GUARD_MS);
    expect(synth.pendingMs()).toBeGreaterThan(600);
    tap(card);
    expect(session.current).not.toBeNull();
    expect(synth.pendingMs()).toBeLessThanOrEqual(80);
  });

  it('a key press skips; a held key or a long press does not', async () => {
    const { session, shell } = await snowRight();
    step(SKIP_GUARD_MS + 10);
    const card = document.querySelector('.snow-card')!;
    shell.onKey(new KeyboardEvent('keydown', { key: 'a', repeat: true }));
    tap(card, 600); // a long press
    expect(session.current).toBeNull();
    shell.onKey(new KeyboardEvent('keydown', { key: 'a' }));
    expect(session.current).not.toBeNull();
  });

  it('the top bar (speaker, close) does not skip', async () => {
    const { session } = await snowRight();
    step(SKIP_GUARD_MS + 10);
    tap(document.querySelector('[data-testid=mute]')!);
    expect(session.current).toBeNull();
  });

  it('after a skip the next question ignores answers for a moment', async () => {
    const { m, session, shell, first } = await snowRight();
    step(SKIP_GUARD_MS + 10);
    tap(document.querySelector('.snow-card')!);
    const second = session.current!.itemId;
    expect(second).not.toBe(first);
    shell.answer(String(m.core.engine.answerOf(second)));
    expect(session.results).toHaveLength(1);
    step(SKIP_SETTLE_MS);
    shell.answer(String(m.core.engine.answerOf(second)));
    expect(session.results).toHaveLength(2);
  });
});
