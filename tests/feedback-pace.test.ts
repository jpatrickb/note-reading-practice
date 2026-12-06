// @vitest-environment jsdom
// Pace budget with the REAL synth (audio on, fake audio context): how long a right answer stays up before
// the next question, per mode, and the shared skip-ahead rules (tap/key skips, guards, holds, top bar).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sampler } from '../src/audio/sampler';
import { Synth } from '../src/audio/synth';
import { ITEMS } from '../src/core/items';
import { startSession } from '../src/core/session';
import { loadProfile } from '../src/core/storage';
import { h } from '../src/ui/dom';
import { MODES } from '../src/ui/modes';
import { type PlayHost, SKIP_GUARD_MS, SKIP_SETTLE_MS } from '../src/ui/playShell';
import { T0 } from './helpers';

class FakeNode {
  gain = { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} };
  frequency = { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} };
  type = '';
  playbackRate = { value: 1 };
  Q = { value: 0 };
  buffer: unknown = null;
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
  createBufferSource() {
    return new FakeNode();
  }
  decodeAudioData(_d: ArrayBuffer, ok?: (b: unknown) => void) {
    ok?.({});
    return Promise.resolve({});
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

function open(modeId: string, length = 5, groups?: string[]) {
  const m = MODES.find((x) => x.id === modeId)!;
  const profile = silverProfile();
  const session = startSession(groups ?? m.groups(['treble'], profile), length, m.session);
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
    fadeAskSound: (ms) => synth.fadeAsk(ms),
  };
  const shell = m.createPlay(host, { synth, profile });
  document.body.append(shell.render());
  return { m, session, shell, host };
}

/** Milliseconds from a right answer until a new question is asked. */
async function rightAnswerMs(modeId: string, early = false, groups?: string[]): Promise<number> {
  const { m, session, shell } = open(modeId, 5, groups);
  await Promise.resolve();
  const first = session.current!.itemId;
  // A kid answers after hearing the question; `early` answers while the question's own sound still plays.
  if (early) step(300);
  else for (let t = 0; t < 10_000 && synth.pendingMs() > 0; t += 10) step(10);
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

describe('answering early, while the question\'s own sound is still playing', () => {
  it('Echo: right answer within budget even with the pair mid-play', async () => {
    const ms = await rightAnswerMs('echo', true);
    expect(ms).toBeLessThanOrEqual(1200);
  });

  it('Snowman hear lane: right answer within budget with the three chords mid-play', async () => {
    const ms = await rightAnswerMs('snow', true, ['hear']);
    expect(ms).toBeLessThanOrEqual(2000);
  });

  it('Snowman spell lane too', async () => {
    expect(await rightAnswerMs('snow', true, ['spell'])).toBeLessThanOrEqual(2000);
  });
});

describe('a finger held across an advance never answers the next question', () => {
  const ev = (type: string, id = 7) => {
    const e = new Event(type, { bubbles: true });
    Object.defineProperty(e, 'pointerId', { value: id });
    return e;
  };

  it('pad: down before the advance, released after: ignored; a fresh tap works', async () => {
    const { m, session } = open('name', 10);
    await Promise.resolve();
    const first = session.current!.itemId;
    const pad = (a: string) => document.querySelector<HTMLButtonElement>(`[data-answer="${a}"]`)!;
    const right = String(m.core.engine.answerOf(first));
    pad(right).dispatchEvent(ev('pointerdown'));
    pad(right).dispatchEvent(ev('pointerup'));
    pad(right).click(); // the answer
    // a second finger goes down on the next advance's pad and is still down when the question changes
    document.querySelector('.praise')!.dispatchEvent(ev('pointerdown', 9));
    step(700);
    const second = session.current!.itemId;
    expect(second).not.toBe(first);
    const next = String(m.core.engine.answerOf(second));
    pad(next).dispatchEvent(ev('pointerup', 9));
    pad(next).click(); // the release of the held finger
    expect(session.results).toHaveLength(1);
    step(100);
    pad(next).dispatchEvent(ev('pointerdown', 10));
    pad(next).dispatchEvent(ev('pointerup', 10));
    pad(next).click();
    expect(session.results).toHaveLength(2);
  });

  it('a finger lost without a pointerup does not lock the question for good', async () => {
    const { m, session } = open('name', 10);
    await Promise.resolve();
    const first = session.current!.itemId;
    const pad = (a: string) => document.querySelector<HTMLButtonElement>(`[data-answer="${a}"]`)!;
    pad(String(m.core.engine.answerOf(first))).click();
    document.querySelector('.praise')!.dispatchEvent(ev('pointerdown', 9));
    step(700);
    step(1600);
    pad(String(m.core.engine.answerOf(session.current!.itemId))).click();
    expect(session.results).toHaveLength(2);
  });
});

describe('inputs that answer on pointerup (piano, staff) across an advance', () => {
  const ptr = (type: string, id: number) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'pointerId', { value: id });
    Object.defineProperty(e, 'pointerType', { value: 'touch' });
    Object.defineProperty(e, 'button', { value: 0 });
    return e;
  };

  it('the real piano (Echo): a touch held through the advance and released on a key does not answer', async () => {
    const { m, session } = open('echo', 10);
    await Promise.resolve();
    const key = (n: string) => document.querySelector<HTMLElement>(`.piano__key[data-note="${n}"]`)!;
    const first = session.current!.itemId;
    for (let t = 0; t < 5000 && synth.pendingMs() > 0; t += 10) step(10);
    const right = String(m.core.engine.answerOf(first));
    key(right).dispatchEvent(ptr('pointerdown', 1));
    key(right).dispatchEvent(ptr('pointerup', 1));
    expect(session.results).toHaveLength(1);
    document.querySelector('.praise')!.dispatchEvent(ptr('pointerdown', 2)); // finger down during the celebration
    step(900);
    const second = session.current!.itemId;
    expect(second).not.toBe(first);
    const k2 = key(String(m.core.engine.answerOf(second)));
    k2.dispatchEvent(ptr('pointerdown', 2));
    k2.dispatchEvent(ptr('pointerup', 2));
    expect(session.results).toHaveLength(1); // the held finger's release is not an answer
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

// ─── the same budgets with the piano sampler loaded (not just the oscillator fallback) ───

describe('with the piano samples active', () => {
  beforeEach(async () => {
    const midis = Array.from({ length: 29 }, (_, i) => 24 + i * 3); // C1 to C8, like the shipped set
    const fetchFn = vi.fn(async (url: string) =>
      new Response(url.endsWith('manifest.json') ? JSON.stringify({ samples: midis.map((m) => ({ midi: m, file: `${m}.mp3` })) }) : 'x'),
    );
    const sampler = new Sampler({ baseUrl: 'https://x.test/', fetchFn: fetchFn as never, now: () => 0 });
    ctx = new FakeCtx();
    synth = new Synth({ createContext: () => ctx as unknown as AudioContext, keepAlive: { start() {}, stop() {}, touch() {} } as never, sampler });
    synth.unlock();
    for (let i = 0; i < 60; i++) await Promise.resolve();
    expect(sampler.ready).toBe(true);
  });

  it('really plays samples here (buffer sources, not oscillators)', () => {
    const spy = vi.spyOn(ctx, 'createBufferSource');
    const osc = vi.spyOn(ctx, 'createOscillator');
    synth.note(440);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(osc).not.toHaveBeenCalled();
  });

  it.each(MODES.map((m) => m.id))('%s: next question within its budget, answering after the sound and early', async (id) => {
    if (id === 'melody') return;
    for (const early of [false, true]) {
      const ms = await rightAnswerMs(id, early);
      expect(ms, `${id} early=${early}`).toBeGreaterThan(0);
      expect(ms, `${id} early=${early}`).toBeLessThanOrEqual(id === 'snow' ? 2000 : id === 'echo' ? 1200 : BEFORE_MS[id]! + 400);
    }
  });
});
