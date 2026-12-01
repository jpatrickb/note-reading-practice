import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GRACE_MS, type GateHooks, PlayGate } from '../src/core/playGate';
import { type LockManagerLike, PlayLock } from '../src/core/playLock';
import type { KeyValueStore } from '../src/core/storage';
import { seededRng } from './helpers';

// The lock must never stop a child from playing (#154): for any way a browser can answer the lock requests, a Start leads
// to a playable session, a takeover starts the session within the grace time, a window never ends or asks about itself.

type Behavior = 'grant' | 'busy' | 'refuse' | 'abort' | 'throws' | 'never';
const BEHAVIORS: Behavior[] = ['grant', 'busy', 'refuse', 'abort', 'throws', 'never'];
const DELAYS = [0, 5, 100, 500, 3000];

function fakeLocks(plain: Behavior, plainDelay: number, steal: Behavior, stealDelay: number, calls: { plain: number; steal: number }): LockManagerLike {
  return {
    request(_name, options, callback) {
      const [b, d] = options.steal ? [steal, stealDelay] : [plain, plainDelay];
      if (options.steal) calls.steal++;
      else calls.plain++;
      if (b === 'throws') throw new Error('no locks here');
      return new Promise((resolve, reject) => {
        if (b === 'never') return;
        setTimeout(() => {
          if (b === 'refuse') return reject(new Error('refused'));
          if (b === 'abort') return reject(new DOMException('aborted', 'AbortError'));
          if (b === 'busy') {
            void Promise.resolve(callback(null)).then(resolve);
            return;
          }
          void Promise.resolve(callback({})).then(resolve); // granted: held until released
        }, d);
      });
    },
  };
}

const mem = (): KeyValueStore => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

interface Run {
  asked: number;
  left: number;
  started: number[];
  lost: number;
  playableAt: number | null;
}

async function scenario(seed: number): Promise<Run & { yesAt: number | null; yesTaps: number; calls: { plain: number; steal: number } }> {
  const rng = seededRng(seed);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rng() * xs.length)]!;
  const calls = { plain: 0, steal: 0 };
  const locks = fakeLocks(pick(BEHAVIORS), pick(DELAYS), pick(BEHAVIORS), pick(DELAYS), calls);
  const run: Run = { asked: 0, left: 0, started: [], lost: 0, playableAt: null };
  const t0 = Date.now();
  const lock = new PlayLock({ locks, store: mem(), now: () => Date.now(), setInterval: (f, m) => setInterval(f, m), clearInterval: (h) => clearInterval(h as never) }, () => run.lost++);
  let yes = null as (() => void) | null;
  let no = null as (() => void) | null;
  const hooks: GateHooks = {
    ask: (takeOver, decline) => {
      run.asked++;
      yes = takeOver;
      no = decline;
    },
    start: () => run.started.push(Date.now() - t0),
    leave: () => run.left++,
  };
  const gate = new PlayGate(lock, { setTimeout: (f, m) => setTimeout(f, m) as never, clearTimeout: (h) => clearTimeout(h as never) }, hooks);
  gate.enter(); // the session has begun on the screen
  // The family answers the question (if one comes) after a while: mostly yes, sometimes no; sometimes taps yes twice or three times.
  const answerAt = Math.floor(rng() * 2000);
  const wantsYes = rng() < 0.8;
  const taps = 1 + Math.floor(rng() * 3);
  let yesAt: number | null = null;
  let yesTaps = 0;
  for (let t = 0; t <= 8000; t += 10) {
    await vi.advanceTimersByTimeAsync(10);
    if (t >= answerAt && yes && wantsYes && yesTaps < taps) {
      if (yesAt === null) yesAt = t;
      yesTaps++;
      yes();
    } else if (t >= answerAt && no && !wantsYes && yesAt === null) {
      yesAt = -1;
      no();
    }
  }
  return { ...run, yesAt: wantsYes ? yesAt : null, yesTaps, calls };
}

describe('the play lock never stops play (random lock behaviors)', () => {
  it('300 random browsers: playing at once unless asked; a yes starts the session within the grace time; never asked twice; never ends itself', async () => {
    let asked = 0;
    let started = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const r = await scenario(seed);
      const why = `seed ${seed}`;
      // Never ends itself and never asks about itself.
      expect(r.lost, why).toBe(0);
      expect(r.asked, why).toBeLessThanOrEqual(1);
      // Without a question the screen was left alone the whole time (playable from the first moment).
      if (r.asked === 0) expect(r.left, why).toBe(0);
      // A yes always leads to a started session, once, within the grace time (plus the answer's own delay).
      if (r.asked === 1 && r.yesAt !== null && r.yesAt >= 0) {
        expect(r.started.length, why).toBe(1);
        expect(r.started[0]! - r.yesAt, why).toBeLessThanOrEqual(GRACE_MS + 20);
        // Extra taps on yes were the same yes, and a takeover was asked of the browser once.
        expect(r.calls.steal, why).toBeLessThanOrEqual(1);
      } else expect(r.started.length, why).toBe(0);
      asked += r.asked;
      started += r.started.length;
    }
    // The scenarios really did exercise both paths.
    expect(asked).toBeGreaterThan(30);
    expect(started).toBeGreaterThan(20);
  });
});

describe('the gate, case by case', () => {
  function gate(plain: Behavior, steal: Behavior, delays: [number, number] = [0, 0]) {
    const calls = { plain: 0, steal: 0 };
    const locks = fakeLocks(plain, delays[0], steal, delays[1], calls);
    const events: string[] = [];
    let yes: () => void = () => undefined;
    const lock = new PlayLock({ locks, store: mem(), now: () => Date.now(), setInterval: (f, m) => setInterval(f, m), clearInterval: (h) => clearInterval(h as never) }, () => events.push('lost'));
    const g = new PlayGate(lock, { setTimeout: (f, m) => setTimeout(f, m) as never, clearTimeout: (h) => clearTimeout(h as never) }, {
      ask: (t) => {
        events.push('ask');
        yes = t;
      },
      start: () => events.push('start'),
      leave: () => events.push('leave'),
    });
    return { g, events, calls, lock, yes: () => yes() };
  }

  it('the usual start: the lock is granted, nothing is shown', async () => {
    const { g, events, lock } = gate('grant', 'grant');
    g.enter();
    await vi.advanceTimersByTimeAsync(50);
    expect(events).toEqual([]);
    expect(lock.held).toBe(true);
    g.exit();
    expect(lock.held).toBe(false);
  });

  it('busy, then a takeover that is refused, throws or never answers: the session starts anyway, and is not asked about again', async () => {
    for (const steal of ['refuse', 'abort', 'throws', 'never', 'busy'] as const) {
      const { g, events, calls, yes } = gate('busy', steal);
      g.enter();
      await vi.advanceTimersByTimeAsync(10);
      expect(events, steal).toEqual(['leave', 'ask']);
      yes();
      await vi.advanceTimersByTimeAsync(GRACE_MS + 50);
      expect(events, steal).toEqual(['leave', 'ask', 'start']);
      g.enter(); // the started session opens its screen: no second question
      await vi.advanceTimersByTimeAsync(2000);
      expect(events, steal).toEqual(['leave', 'ask', 'start']);
      expect(calls.plain, steal).toBe(1);
    }
  });

  it('a double tap on yes with a slow grant is one takeover and the window does not end itself', async () => {
    const { g, events, calls, yes, lock } = gate('busy', 'grant', [0, 400]);
    g.enter();
    await vi.advanceTimersByTimeAsync(10);
    yes();
    await vi.advanceTimersByTimeAsync(100);
    yes();
    await vi.advanceTimersByTimeAsync(600);
    expect(events).toEqual(['leave', 'ask', 'start']);
    expect(calls.steal).toBe(1);
    expect(lock.held).toBe(true);
  });

  it('a second start while the question is open leaves the play screen again and never asks twice', async () => {
    const { g, events } = gate('busy', 'grant');
    g.enter();
    await vi.advanceTimersByTimeAsync(10);
    expect(events).toEqual(['leave', 'ask']);
    g.enter(); // a start from behind the modal
    await vi.advanceTimersByTimeAsync(10);
    expect(events).toEqual(['leave', 'ask', 'leave']);
  });

  it('a start that went ahead without the lock is not asked about again when its play screens change (offer, then play)', async () => {
    const { g, events, calls } = gate('busy', 'grant', [1500, 0]);
    g.enter();
    await vi.advanceTimersByTimeAsync(GRACE_MS + 100); // no answer in time: play went on
    g.enter(); // the next play screen of the same start; the late "busy" lands while it is open
    await vi.advanceTimersByTimeAsync(4000);
    expect(events).toEqual([]);
    expect(calls.plain).toBe(1);
  });

  it('a slow answer to the first request: play goes on after the grace time, and a late busy answer changes nothing', async () => {
    const { g, events } = gate('busy', 'grant', [3000, 0]);
    g.enter();
    await vi.advanceTimersByTimeAsync(GRACE_MS + 50);
    await vi.advanceTimersByTimeAsync(3000);
    expect(events).toEqual([]);
  });
});
