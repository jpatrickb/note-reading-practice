// @vitest-environment jsdom
// The Synth replaces a demonstrably broken AudioContext at a tap, and never a healthy or merely slow one.
// A fake context with a state machine and a clock the test controls (the audio clock moves only while the
// context runs and is not frozen). Times are wall-clock milliseconds of the fake timers.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACKOFF_MS, DEAD_CLOCK_MS, PROBE_MS, YOUNG_MS, FROZEN_MS, INTERRUPTED_WAIT_MS, START_WAIT_MS, SUSPECT_MS, WAIT_CAP_MS, diagnose, isActivating, probeVerdict, rebuildAllowed, startWait, stillFrozen, type Facts } from '../src/audio/health';
import { type NoteEvent } from '../src/audio/sequence';
import { IDLE_MS, SilentSwitchKeepAlive } from '../src/audio/silentSwitch';
import { Synth } from '../src/audio/synth';
import { installUnlock } from '../src/audio/unlock';

type Mode = 'ok' | 'stay' | 'reject' | 'hang' | 'slow';

class Param {
  value = 0;
  constructor(private ctx: Ctx) {}
  private use() { if (this.ctx.dead) throw new Error('InvalidStateError'); return this; }
  setValueAtTime() { return this.use(); }
  exponentialRampToValueAtTime() { return this.use(); }
  setTargetAtTime() { return this.use(); }
  cancelScheduledValues() { return this.use(); }
}
class Node {
  connected: Node[] = [];
  constructor(protected ctx: Ctx) {}
  connect<T extends Node>(to: T): T { this.connected.push(to); return to; }
  disconnect() { this.connected = []; }
}
class Gain extends Node { gain = new Param(this.ctx); }
class Filter extends Node { type = ''; frequency = new Param(this.ctx); }
class Comp extends Node {
  threshold = new Param(this.ctx); knee = new Param(this.ctx); ratio = new Param(this.ctx); attack = new Param(this.ctx); release = new Param(this.ctx);
}
/** What createConstantSource gives: counts as a running source while started, and is counted as a probe. */
class Probe extends Node {
  offset = new Param(this.ctx);
  start() { this.ctx.probes++; this.ctx.activeProbes++; }
  stop() { this.ctx.activeProbes--; }
}
class Osc extends Node {
  type = ''; frequency = new Param(this.ctx); startAt: number | null = null; stopAt: number | null = null; onended: (() => void) | null = null;
  start(t: number) { this.startAt = t; }
  stop(t: number) { if (this.ctx.dead) throw new Error('InvalidStateError'); this.stopAt = Math.min(this.stopAt ?? Infinity, t); }
}

class Ctx {
  state = 'suspended';
  currentTime = 10;
  frozen = false;
  idleStands = false;
  probes = 0;
  activeProbes = 0;
  dead = false;
  resumeCalls = 0;
  closeCalls = 0;
  slowMs = 350;
  destination: Node;
  oscs: Osc[] = [];
  listeners: (() => void)[] = [];
  gains: Gain[] = [];
  comp: Comp | null = null;
  constructor(public mode: Mode) { this.destination = new Node(this); }
  setState(s: string) { this.state = s; this.listeners.forEach((f) => f()); }
  addEventListener(_t: string, f: () => void) { this.listeners.push(f); }
  resume(): Promise<void> {
    this.resumeCalls++;
    switch (this.mode) {
      case 'ok': this.setState('running'); return Promise.resolve();
      case 'stay': return Promise.resolve();
      case 'reject': return Promise.reject(new Error('NotAllowedError'));
      case 'hang': return new Promise(() => {});
      case 'slow': return new Promise((r) => setTimeout(() => { if (!this.dead) this.setState('running'); r(); }, this.slowMs));
    }
  }
  close(): Promise<void> { this.closeCalls++; this.dead = true; this.state = 'closed'; return Promise.resolve(); }
  createGain() { const g = new Gain(this); this.gains.push(g); return g; }
  createBiquadFilter() { return new Filter(this); }
  createDynamicsCompressor() { this.comp = new Comp(this); return this.comp; }
  createConstantSource() { return new Probe(this); }
  createOscillator() { const o = new Osc(this); this.oscs.push(o); return o; }
}

interface Rig {
  synth: Synth;
  made: Ctx[];
  visible: { value: boolean };
  /** New contexts come up with a frozen clock while this is true. */
  froze: { value: boolean };
  cur(): Ctx;
}

function rig(mode: Mode | ((n: number) => Mode) = 'stay', extra: ConstructorParameters<typeof Synth>[0] = {}, slowMs = 350): Rig {
  const made: Ctx[] = [];
  const visible = { value: true };
  const froze = { value: false };
  const keepAlive = { start: vi.fn(), stop: vi.fn(), touch: vi.fn() } as unknown as SilentSwitchKeepAlive;
  const synth = new Synth({
    createContext: () => {
      const c = new Ctx(typeof mode === 'function' ? mode(made.length) : mode);
      c.slowMs = slowMs;
      c.frozen = froze.value;
      made.push(c);
      return c as unknown as AudioContext;
    },
    keepAlive,
    sampler: null,
    repair: true,
    isVisible: () => visible.value,
    ...extra,
  });
  return { synth, made, visible, froze, cur: () => made[made.length - 1]! };
}

/** Let `ms` of real time pass: running, unfrozen contexts advance their audio clock. */
async function elapse(r: Rig, ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 25) {
    const playing = r.synth.pendingMs() > 0;
    for (const c of r.made) if (c.state === 'running' && !c.frozen && !c.dead && (playing || c.activeProbes > 0 || !c.idleStands)) c.currentTime += 0.025;
    await vi.advanceTimersByTimeAsync(Math.min(25, left));
  }
}
/** A long tune, so something is scheduled to sound the whole time. */
const soundOn = (r: Rig, beats = 120) => r.synth.playSequence(Array.from({ length: beats }, (_, i) => mel(60, i)), { bpm: 60 });
const tap = (r: Rig, type = 'click') => r.synth.unlock(type);
const mel = (midi: number, beat: number, beats = 1): NoteEvent => ({ midi, beat, beats, voice: 'melody', vel: 1 });

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('what the probe may conclude (pure)', () => {
  const ok = { state0: 'running', state1: 'running', visible0: true, visible1: true, shownAt0: 0, shownAt1: 0, wall0: 1000, wall1: 1000 + PROBE_MS, time0: 10, time1: 10.2 };
  it('healthy when the clock moved, frozen when it did not, and unknown in every doubtful case', () => {
    expect(probeVerdict(ok)).toBe('healthy');
    expect(probeVerdict({ ...ok, time1: 10.01 })).toBe('frozen');
    expect(probeVerdict({ ...ok, time1: 10 })).toBe('frozen');
    expect(probeVerdict({ ...ok, time1: 10.03 })).toBe('healthy');
    for (const bad of [{ state0: 'suspended' }, { state1: 'suspended' }, { state1: 'interrupted' }, { visible0: false }, { visible1: false }, { shownAt1: 5 }, { wall1: 1000 + PROBE_MS - 1 }]) {
      expect(probeVerdict({ ...ok, time1: 10, ...bad }), JSON.stringify(bad)).toBe('unknown');
    }
  });
  it('a frozen reading holds at a later tap only if the clock has not moved and enough time has passed', () => {
    const at = { time: 10, wall: 1000 };
    expect(stillFrozen(at, 10, 1100)).toBe(true);
    expect(stillFrozen(at, 10, 1099)).toBe(false);
    expect(stillFrozen(at, 10.002, 5000)).toBe(false);
    expect(stillFrozen(at, 10.0005, 5000)).toBe(true);
  });
});

describe('what counts as broken (pure)', () => {
  const base: Facts = { state: 'suspended', now: 20_000, visible: true, shownAt: -Infinity, changedAt: -Infinity, askedAt: 1000, streak: 0, soundFrom: null, time: 10, sample: null };
  it('suspended: broken only once the start wait is over; never asked: fine', () => {
    expect(diagnose({ ...base, now: 1000 + START_WAIT_MS })).toBe('broken');
    expect(diagnose({ ...base, now: 1000 + START_WAIT_MS - 1 })).toBe('ok');
    expect(diagnose({ ...base, askedAt: null })).toBe('ok');
  });
  it('the wait grows with each rebuild in a row, up to a cap', () => {
    expect(startWait(0, 'suspended')).toBe(START_WAIT_MS);
    expect(startWait(1, 'suspended')).toBe(2 * START_WAIT_MS);
    expect(startWait(2, 'suspended')).toBe(4 * START_WAIT_MS);
    expect(startWait(9, 'suspended')).toBe(WAIT_CAP_MS);
    expect(diagnose({ ...base, streak: 1, now: 1000 + 2 * START_WAIT_MS - 1 })).toBe('ok');
    expect(diagnose({ ...base, streak: 1, now: 1000 + 2 * START_WAIT_MS })).toBe('broken');
  });
  it('interrupted (a call, Siri) is waited out much longer', () => {
    const again = { ...base, state: 'interrupted', streak: 1 };
    expect(diagnose({ ...again, now: 1000 + INTERRUPTED_WAIT_MS - 1 })).toBe('ok');
    expect(diagnose({ ...again, now: 1000 + INTERRUPTED_WAIT_MS })).toBe('broken');
    // The first time after an unlock: quick (one rebuild per episode).
    expect(diagnose({ ...base, state: 'interrupted', now: 1000 + PROBE_MS - 1 })).toBe('ok');
    expect(diagnose({ ...base, state: 'interrupted', now: 1000 + PROBE_MS })).toBe('broken');
  });
  it('a page just shown, or a recent state change, restarts the clock', () => {
    expect(diagnose({ ...base, shownAt: 19_000 })).toBe('ok');
    expect(diagnose({ ...base, changedAt: 19_000 })).toBe('ok');
    expect(diagnose({ ...base, shownAt: 4000, changedAt: 4000 })).toBe('broken');
  });
  it('hidden is fine, closed is broken even when hidden-agnostic', () => {
    expect(diagnose({ ...base, visible: false })).toBe('ok');
    expect(diagnose({ ...base, state: 'closed' })).toBe('broken');
  });
  it('running: only a frozen clock over a real interval is broken', () => {
    const run = { ...base, state: 'running', sample: { time: 10, at: 1000 }, soundFrom: 500 };
    expect(diagnose({ ...run, now: 1000 + FROZEN_MS })).toBe('broken');
    expect(diagnose({ ...run, now: 1000 + FROZEN_MS - 1 })).toBe('ok');
    expect(diagnose({ ...run, now: 9000, time: 10.0005 })).toBe('broken');
    expect(diagnose({ ...run, now: 9000, time: 10.002 })).toBe('ok');
    expect(diagnose({ ...run, now: 9000, sample: null })).toBe('ok');
    expect(diagnose({ ...run, now: 9000, visible: false })).toBe('ok');
    expect(diagnose({ ...run, now: 1000 + FROZEN_MS, shownAt: 1500 })).toBe('ok');
    // Idle, never-played or muted stretches prove nothing: sound must have been scheduled the whole time.
    expect(diagnose({ ...run, now: 9000, soundFrom: null })).toBe('ok');
    expect(diagnose({ ...run, now: 9000, soundFrom: 1001 })).toBe('ok');
    expect(diagnose({ ...run, now: 9000, soundFrom: 1000 })).toBe('broken');
  });
  it('backoff: three in a row, then one per 30 s, never two at once', () => {
    expect(rebuildAllowed(0, -Infinity, 0)).toBe(true);
    expect(rebuildAllowed(2, 0, 5000)).toBe(true);
    expect(rebuildAllowed(3, 0, 5000)).toBe(false);
    expect(rebuildAllowed(3, 0, BACKOFF_MS - 1)).toBe(false);
    expect(rebuildAllowed(3, 0, BACKOFF_MS)).toBe(true);
    expect(rebuildAllowed(0, 0, SUSPECT_MS - 1)).toBe(false);
    expect(rebuildAllowed(0, 0, SUSPECT_MS)).toBe(true);
  });
  it('only pointerup, touchend and click activate', () => {
    expect(['pointerup', 'touchend', 'click'].every(isActivating)).toBe(true);
    expect(['pointerdown', 'touchstart', 'keydown', undefined].some(isActivating)).toBe(false);
  });
});

describe('broken contexts are replaced at the next activating tap', () => {
  it('suspended forever: the tap that finds it still suspended after the suspect time rebuilds', async () => {
    const r = rig('stay');
    tap(r);
    const first = r.cur();
    await elapse(r, START_WAIT_MS - 25);
    tap(r);
    expect(r.made).toHaveLength(1); // not yet: resume was asked less than the suspect time ago
    await elapse(r, 50);
    tap(r);
    expect(r.made).toHaveLength(2);
    expect(first.closeCalls).toBe(1);
    expect(r.synth.rebuilds).toBe(1);
    expect(r.cur().resumeCalls).toBe(1); // the new one is asked to run in the same tap
  });

  it('never at a pointerdown, a touchstart or a call without a gesture, however long it has been', async () => {
    const r = rig('stay');
    tap(r);
    await elapse(r, 2 * START_WAIT_MS);
    for (const t of ['pointerdown', 'touchstart', 'keydown']) tap(r, t);
    r.synth.unlock();
    r.synth.wake();
    r.synth.note(440);
    expect(r.made).toHaveLength(1);
    tap(r, 'pointerup');
    expect(r.made).toHaveLength(2);
  });

  it('a first tap, whose resume has only just been asked, never rebuilds; the ask is recorded only in an activating gesture', async () => {
    const r = rig('stay');
    tap(r, 'pointerdown'); // creates the context and asks resume, but not as evidence
    await elapse(r, 2 * START_WAIT_MS);
    tap(r); // first activating tap: now the clock starts
    expect(r.made).toHaveLength(1);
    await elapse(r, START_WAIT_MS);
    tap(r);
    expect(r.made).toHaveLength(2);
  });

  it('interrupted after unlock: one quick rebuild at the tap, then the long wait', async () => {
    const r = rig('stay');
    tap(r);
    r.cur().setState('running');
    await elapse(r, 3000);
    r.cur().setState('interrupted');
    tap(r); // asks resume (refused)
    await elapse(r, PROBE_MS - 50);
    expect(r.made).toHaveLength(1);
    await elapse(r, 100);
    expect(r.made).toHaveLength(2); // rebuilt from the tap's own timer, not at the next tap
    expect(r.made[0]!.closeCalls).toBe(1);
    r.cur().setState('interrupted'); // the call is still on
    for (let t = 0; t < INTERRUPTED_WAIT_MS - 3000; t += 2000) {
      tap(r);
      await elapse(r, 2000);
    }
    expect(r.made).toHaveLength(2); // a call is waited out, not answered with a new context at every tap
    await elapse(r, 5000);
    tap(r);
    await elapse(r, PROBE_MS + 50);
    expect(r.made).toHaveLength(3);
  });

  it('a context that was running, and was suspended a moment ago (a call, the app switcher), is given time', async () => {
    const r = rig('ok');
    tap(r);
    await elapse(r, 3000);
    r.cur().mode = 'stay';
    r.cur().setState('suspended');
    tap(r);
    await elapse(r, START_WAIT_MS - 50);
    tap(r);
    expect(r.made).toHaveLength(1);
  });

  it('resume rejects: rebuilt at a later tap, not the same one', async () => {
    const r = rig('reject');
    tap(r);
    await elapse(r, START_WAIT_MS + 50);
    expect(r.made).toHaveLength(1);
    tap(r);
    expect(r.made).toHaveLength(2);
  });

  it('resume never settles: fine for the whole start wait, rebuilt after', async () => {
    const r = rig('hang');
    tap(r);
    await elapse(r, START_WAIT_MS - 100);
    tap(r);
    expect(r.made).toHaveLength(1);
    await elapse(r, 200);
    tap(r);
    expect(r.made).toHaveLength(2);
  });

  it('closed: rebuilt at the next tap at once', async () => {
    const r = rig('ok');
    tap(r);
    r.cur().state = 'closed';
    tap(r);
    expect(r.made).toHaveLength(2);
    expect(r.cur().state).toBe('running');
  });

  it('running with a frozen clock: rebuilt after the interval, not before', async () => {
    const r = rig('ok', { probe: false }); // the sample rule on its own
    tap(r);
    soundOn(r);
    tap(r); // samples the clock while sound is scheduled
    r.cur().frozen = true;
    await elapse(r, FROZEN_MS - 100);
    tap(r);
    expect(r.made).toHaveLength(1);
    await elapse(r, 200);
    tap(r);
    expect(r.made).toHaveLength(2);
  });

  it('more sound added to a tune already playing does not restart the stretch', async () => {
    const r = rig('ok');
    tap(r);
    soundOn(r);
    tap(r);
    r.cur().frozen = true;
    await elapse(r, 500);
    r.synth.note(440); // a key tapped during the tune
    await elapse(r, FROZEN_MS - 400);
    tap(r);
    expect(r.made).toHaveLength(2);
  });

  it('running with a moving clock is never rebuilt, however many taps', async () => {
    const r = rig('ok');
    for (let i = 0; i < 20; i++) {
      tap(r, 'pointerup');
      tap(r, 'touchend');
      tap(r, 'click');
      await elapse(r, 700);
    }
    expect(r.made).toHaveLength(1);
    expect(r.synth.rebuilds).toBe(0);
  });

  it('a stall shorter than the probe window is not frozen', async () => {
    const r = rig('ok');
    tap(r);
    r.cur().frozen = true;
    await elapse(r, PROBE_MS / 4);
    r.cur().frozen = false;
    await elapse(r, PROBE_MS * 2);
    expect(r.made).toHaveLength(1);
  });
});

describe('slow, hidden and just-shown contexts are left alone', () => {
  it.each([300, 900, 1800, 3000, 4500])('resumes after %i ms: no rebuild at any tap, and it runs as soon as it can', async (ms) => {
    const r = rig('slow', {}, ms);
    tap(r);
    for (let t = 0; t < ms + 1500; t += 100) {
      await elapse(r, 100);
      tap(r);
      if (t + 100 > ms) expect(r.cur().state).toBe('running');
    }
    expect(r.made).toHaveLength(1);
    expect(r.synth.rebuilds).toBe(0);
  });

  it('a device that needs 7 s: one rebuild at most, and the new context gets a longer wait than the first', async () => {
    const r = rig('slow', {}, 7000);
    tap(r);
    for (let t = 0; t < 16_000; t += 200) {
      await elapse(r, 200);
      tap(r);
    }
    expect(r.made).toHaveLength(2);
    expect(r.cur().state).toBe('running');
  });

  it('a gap in the sound, or a fade-out, starts a new stretch: the old sample is not evidence', async () => {
    for (const how of ['gap', 'fade']) {
      const r = rig('ok');
      tap(r);
      const first = soundOn(r, how === 'gap' ? 1 : 60);
      await elapse(r, 400);
      tap(r); // baseline while sound plays
      r.cur().frozen = true;
      if (how === 'fade') {
        await elapse(r, 400);
        r.synth.stopAll(500);
        first.stop();
        await elapse(r, 50);
      } else await elapse(r, 5000);
      soundOn(r);
      await elapse(r, FROZEN_MS + 500);
      tap(r);
      expect(r.made, how).toHaveLength(1); // sound has lasted only since the new tune began
    }
  });

  it('an idle running context whose clock only moves while a source plays is never rebuilt', async () => {
    const r = rig('ok');
    tap(r);
    r.cur().idleStands = true;
    for (let i = 0; i < 40; i++) {
      tap(r, 'pointerup');
      tap(r, 'touchend');
      tap(r, 'click');
      await elapse(r, 700);
    }
    expect(r.made).toHaveLength(1);
    r.synth.muted = true; // muted: nothing plays, the same
    for (let i = 0; i < 10; i++) {
      tap(r);
      await elapse(r, 700);
    }
    r.synth.muted = false;
    soundOn(r, 8); // now a source plays and the clock moves
    for (let i = 0; i < 8; i++) {
      tap(r);
      await elapse(r, 700);
    }
    expect(r.made).toHaveLength(1);
    expect(r.synth.rebuilds).toBe(0);
  });

  it('sound that began after the last sample is not evidence until it has lasted a full interval', async () => {
    const r = rig('ok', { probe: false }); // the sample rule on its own
    tap(r);
    tap(r); // an idle baseline
    r.cur().frozen = true;
    await elapse(r, 5000);
    soundOn(r);
    await elapse(r, FROZEN_MS + 500);
    tap(r); // sound is newer than the baseline: a new baseline, no verdict
    expect(r.made).toHaveLength(1);
    await elapse(r, FROZEN_MS + 100);
    tap(r);
    expect(r.made).toHaveLength(2);
  });

  it('a hidden page is never judged, even with a context suspended for ages', async () => {
    const r = rig('stay');
    tap(r);
    await elapse(r, 60_000);
    r.visible.value = false;
    tap(r);
    tap(r, 'pointerup');
    expect(r.made).toHaveLength(1);
  });

  it('a page just shown gets the suspect time from the moment it was shown', async () => {
    const r = rig('stay');
    tap(r);
    await elapse(r, 60_000);
    r.synth.pageShown();
    await elapse(r, START_WAIT_MS - 50);
    tap(r);
    expect(r.made).toHaveLength(1);
    await elapse(r, 100);
    tap(r);
    expect(r.made).toHaveLength(2);
  });

  it('a clock sampled before the page was hidden does not count as frozen after it is shown', async () => {
    const r = rig('ok', { probe: false }); // the sample rule on its own
    tap(r);
    tap(r);
    r.cur().frozen = true; // a background tab's clock stands still
    await elapse(r, 10_000);
    r.synth.pageShown();
    tap(r);
    expect(r.made).toHaveLength(1);
  });

  it('turned off (automated browsers): never rebuilds', async () => {
    const r = rig('stay', { repair: false });
    tap(r);
    await elapse(r, 10_000);
    tap(r);
    expect(r.made).toHaveLength(1);
  });

  it('muted: sound is not wanted, so nothing is rebuilt', async () => {
    const r = rig('stay');
    tap(r);
    r.synth.muted = true;
    await elapse(r, 10_000);
    tap(r);
    expect(r.made).toHaveLength(1);
    r.synth.muted = false;
    tap(r);
    expect(r.made).toHaveLength(2);
  });
});

describe('backoff and one per gesture', () => {
  it('a context that is broken again each time: waits of 5, 10, 20, then 30 s; never a burst', async () => {
    const r = rig('stay');
    const at: number[] = [];
    let seen = 1;
    tap(r);
    for (let sec = 1; sec <= 100; sec++) {
      await elapse(r, 1000);
      tap(r);
      if (r.made.length > seen) {
        seen = r.made.length;
        at.push(sec);
      }
    }
    expect(at).toEqual([5, 15, 35, 65, 95]);
  });

  it('a rebuild that works resets the count', async () => {
    const r = rig((n) => (n === 0 ? 'stay' : 'ok'));
    tap(r);
    await elapse(r, START_WAIT_MS + 50);
    tap(r); // rebuild 1; the new context runs
    await elapse(r, 200);
    tap(r); // samples
    await elapse(r, 200);
    tap(r); // clock moved: proven healthy
    r.cur().state = 'closed';
    for (let i = 0; i < 3; i++) {
      tap(r); // rebuilds again (the count was reset), three more times is allowed
      r.cur().state = 'closed';
      await elapse(r, START_WAIT_MS + 50);
    }
    expect(r.synth.rebuilds).toBe(4);
  });

  it('pointerup, touchend and click of one tap rebuild at most once', async () => {
    const r = rig('stay');
    tap(r);
    await elapse(r, START_WAIT_MS + 50);
    tap(r, 'pointerup');
    tap(r, 'touchend');
    tap(r, 'click');
    expect(r.made).toHaveLength(2);
  });

  it('a factory that throws or has no audio: nothing throws, a later tap builds again', async () => {
    let fail = false;
    const made: Ctx[] = [];
    const synth = new Synth({
      createContext: () => {
        if (fail) throw new Error('no more contexts');
        const c = new Ctx('stay');
        made.push(c);
        return c as unknown as AudioContext;
      },
      keepAlive: { start() {}, stop() {}, touch() {} } as unknown as SilentSwitchKeepAlive,
      sampler: null,
      repair: true,
      isVisible: () => true,
    });
    synth.unlock('click');
    await vi.advanceTimersByTimeAsync(START_WAIT_MS + 50);
    fail = true;
    expect(() => synth.unlock('click')).not.toThrow();
    expect(synth.pendingMs()).toBe(0);
    expect(() => synth.note(440)).not.toThrow();
    fail = false;
    await vi.advanceTimersByTimeAsync(START_WAIT_MS + 50);
    synth.unlock('click');
    expect(made).toHaveLength(2);
  });
});

describe('what happens to sound that was playing', () => {
  it('mid-sequence on a frozen clock: finishes calmly, no more onNote, nothing left to wait for, old nodes silenced', async () => {
    const r = rig('ok');
    tap(r);
    tap(r);
    const old = r.cur();
    const heard: number[] = [];
    const h = r.synth.playSequence([mel(60, 0), mel(62, 1), mel(64, 2), mel(65, 3)], { bpm: 60, onNote: (i) => heard.push(i) });
    let done = false;
    void h.done.then(() => (done = true));
    await elapse(r, 600);
    tap(r); // a sample while the clock still moves
    old.frozen = true;
    heard.length = 0;
    await elapse(r, FROZEN_MS + 100);
    expect(r.synth.pendingMs()).toBeGreaterThan(0);
    tap(r);
    expect(r.made).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
    expect(r.synth.pendingMs()).toBe(0);
    expect(old.closeCalls).toBe(1);
    await elapse(r, 8000);
    expect(heard).toEqual([]);
    expect(r.cur().oscs).toHaveLength(0); // nothing was replayed on the new context
    expect(old.oscs.every((o) => o.stopAt !== null)).toBe(true);
    h.stop(); // idempotent, does not throw
  });

  it('a dead context that throws on every node call does not stop the rebuild', async () => {
    const r = rig('ok');
    tap(r);
    tap(r);
    r.synth.playSequence([mel(60, 0), mel(62, 1)], { bpm: 60 });
    r.synth.note(440, 0, 5);
    const old = r.cur();
    old.dead = true; // every node call throws, as on a closed context
    old.state = 'closed';
    expect(() => tap(r)).not.toThrow();
    expect(r.made).toHaveLength(2);
  });

  it('after a rebuild the synth plays on the new context: master gain, limiter, mute state', async () => {
    const r = rig('ok');
    tap(r);
    r.cur().state = 'closed';
    tap(r);
    const fresh = r.cur();
    expect(fresh).not.toBe(r.made[0]);
    expect(fresh.gains[0]!.connected).toEqual([fresh.comp]);
    expect(fresh.comp!.connected).toEqual([fresh.destination]);
    expect(fresh.gains[0]!.gain.value).toBe(1);
    r.synth.note(440);
    expect(fresh.oscs.length).toBeGreaterThan(0);
    expect(r.made[0]!.oscs).toHaveLength(0);
    r.synth.muted = true;
    r.cur().state = 'closed';
    tap(r);
    expect(r.made).toHaveLength(2); // muted, so left alone
    expect(r.synth.muted).toBe(true);
  });

  it('a lone long note: after the rebuild nothing is left to wait for', async () => {
    const r = rig('ok');
    tap(r);
    r.synth.note(440, 0, 5);
    expect(r.synth.pendingMs()).toBeGreaterThan(0);
    await elapse(r, 1200); // long enough that it is not "just pressed"
    r.cur().state = 'closed';
    tap(r);
    expect(r.synth.pendingMs()).toBe(0);
  });

  it('a late event from the old context does not postpone judging the new one', async () => {
    const r = rig('stay');
    tap(r);
    const old = r.cur();
    await elapse(r, START_WAIT_MS + 50);
    tap(r);
    expect(r.made).toHaveLength(2);
    await elapse(r, 2 * START_WAIT_MS - 100);
    old.setState('suspended');
    await elapse(r, 150);
    tap(r);
    expect(r.made).toHaveLength(3);
  });

  it('a long song (many seconds) on a dead clock: done still resolves, by the wall clock', async () => {
    const r = rig('ok');
    tap(r);
    const events = Array.from({ length: 8 }, (_, i) => mel(60 + i, i, 1));
    tap(r);
    r.cur().frozen = true;
    r.visible.value = false; // hidden: never rebuilt, so only the wall-clock backstop can end it
    const h = r.synth.playSequence(events, { bpm: 120 });
    let done = false;
    void h.done.then(() => (done = true));
    await elapse(r, 3900);
    expect(done).toBe(false);
    await elapse(r, 6000);
    expect(done).toBe(true);
  });

  it('a pause of the audio clock mid-song (a call, a late resume) does not cut the song: it plays to its real end', async () => {
    const r = rig('ok', { repair: false });
    tap(r);
    const heard: number[] = [];
    const events = Array.from({ length: 12 }, (_, i) => mel(60, i));
    const h = r.synth.playSequence(events, { bpm: 60, onNote: (i) => heard.push(i) });
    let done = false;
    void h.done.then(() => (done = true));
    await elapse(r, 3000);
    r.cur().frozen = true;
    await elapse(r, DEAD_CLOCK_MS + 2500); // the reviewer's case: the written end plus 5 s has passed on the wall clock
    expect(done).toBe(false);
    r.cur().frozen = false;
    await elapse(r, 8000); // wall clock now past the written end plus 5 s, the audio clock a second short of the end
    expect(done).toBe(false);
    await elapse(r, 2000);
    expect(done).toBe(true);
    expect(heard[heard.length - 1]).toBe(11);
  });

  it('mid-Echo question: two short sequences and a note, then a rebuild; the answer fade and the pace are safe', async () => {
    const r = rig('ok');
    tap(r);
    tap(r);
    const a = r.synth.playSequence([mel(60, 0), mel(64, 1)], { bpm: 90 });
    const b = r.synth.playSequence([mel(67, 0)], { bpm: 90 });
    r.synth.note(72, 0, 1);
    const finished: string[] = [];
    void a.done.then(() => finished.push('a'));
    void b.done.then(() => finished.push('b'));
    r.cur().frozen = true;
    await elapse(r, FROZEN_MS + 100);
    tap(r);
    await vi.advanceTimersByTimeAsync(0);
    expect(finished.sort()).toEqual(['a', 'b']);
    expect(() => r.synth.fadeAsk()).not.toThrow();
    expect(() => r.synth.fadeOut()).not.toThrow();
    expect(() => r.synth.stopAll()).not.toThrow();
    expect(r.synth.pendingMs()).toBe(0);
    r.synth.playSequence([mel(60, 0)], { bpm: 90 }); // the next question plays on the new context
    expect(r.cur().oscs.length).toBeGreaterThan(0);
  });
});

describe('the sampler follows the new context', () => {
  it('is asked to load on the new context and to retry at once', async () => {
    const sampler = { load: vi.fn(() => Promise.resolve()), retryNow: vi.fn(), covers: () => false, play: () => null };
    const r = rig('ok', { sampler: sampler as never });
    tap(r);
    r.cur().state = 'closed';
    tap(r);
    expect(sampler.retryNow).toHaveBeenCalledTimes(1);
    expect(sampler.load).toHaveBeenLastCalledWith(r.cur());
    expect(sampler.load).toHaveBeenCalledTimes(2);
  });
});

describe('the media session and the idle release', () => {
  it('the media session is requested before the context is created', () => {
    const order: string[] = [];
    const synth = new Synth({
      createContext: () => { order.push('context'); return new Ctx('ok') as unknown as AudioContext; },
      keepAlive: { start: () => order.push('session'), stop() {}, touch() {} } as unknown as SilentSwitchKeepAlive,
      sampler: null,
    });
    synth.unlock('pointerdown');
    expect(order).toEqual(['session', 'context']);
  });

  function realKeepAlive() {
    const session = { type: 'auto' };
    const keepAlive = new SilentSwitchKeepAlive({ isIOS: () => true, session: () => session, idleMs: IDLE_MS });
    return { session, keepAlive };
  }

  it('is not released while a sequence is playing, and is released after it ends and the idle time passes', async () => {
    const { session, keepAlive } = realKeepAlive();
    const synth = new Synth({ createContext: () => new Ctx('ok') as unknown as AudioContext, keepAlive, sampler: null, repair: false });
    synth.unlock('click');
    const events = Array.from({ length: 80 }, (_, i) => mel(60, i, 1)); // 80 s at 60 bpm
    const h = synth.playSequence(events, { bpm: 60 });
    for (let i = 0; i < 70; i++) {
      for (const c of [synth as unknown as { ctx: Ctx }]) c.ctx.currentTime += 1;
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(session.type).toBe('playback');
    h.stop();
    await vi.advanceTimersByTimeAsync(IDLE_MS * 2 + 1000);
    expect(session.type).toBe('auto');
  });

  it('a lone note does not hold it past its sound', async () => {
    const { session, keepAlive } = realKeepAlive();
    const synth = new Synth({ createContext: () => new Ctx('ok') as unknown as AudioContext, keepAlive, sampler: null, repair: false });
    synth.unlock('click');
    synth.note(440);
    await vi.advanceTimersByTimeAsync(IDLE_MS * 2 + 1000);
    expect(session.type).toBe('auto');
  });

  it('the keep-alive itself: busy keeps it, not busy releases it', async () => {
    const { session, keepAlive } = realKeepAlive();
    let busy = true;
    keepAlive.holdWhile(() => busy);
    keepAlive.start();
    await vi.advanceTimersByTimeAsync(IDLE_MS * 3);
    expect(session.type).toBe('playback');
    busy = false;
    await vi.advanceTimersByTimeAsync(IDLE_MS + 1000);
    expect(session.type).toBe('auto');
  });
});

describe('installUnlock tells the synth which gesture it was', () => {
  it('passes the event type, and says when the page is shown', () => {
    const synth = { unlock: vi.fn(), wake: vi.fn(), pageShown: vi.fn() };
    const off = installUnlock(synth);
    document.dispatchEvent(new Event('touchend'));
    document.dispatchEvent(new Event('pointerdown'));
    expect(synth.unlock.mock.calls.map((c) => c[0])).toEqual(['touchend', 'pointerdown']);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(synth.pageShown).toHaveBeenCalledTimes(1);
    expect(synth.wake).toHaveBeenCalledTimes(1);
    off();
  });
});

describe('the build line', () => {
  it('names the build, and the offline copy when a service worker answers', async () => {
    const { buildStampText } = await import('../src/ui/pwa');
    expect(buildStampText('abc1234', null)).toBe('Build abc1234');
    expect(buildStampText('abc1234', '0123456789abcdef')).toBe('Build abc1234 · offline copy 01234567');
    expect(buildStampText('abc1234', null, true)).toBe('Build abc1234 · update did not install');
  });
});

/** The page is hidden for `ms` (the audio clock keeps its own business) and comes back, as the app tells the synth. */
async function hideShow(r: Rig, ms: number, freeze: boolean): Promise<void> {
  r.visible.value = false;
  if (freeze) r.cur().frozen = true; // iOS: state stays 'running', the clock stops
  await elapse(r, ms);
  r.visible.value = true;
  r.synth.pageShown();
}

describe('a clock frozen after the page was hidden (state still running)', () => {
  it('shown again: a probe finds it frozen but never rebuilds without a tap; the next tap rebuilds in the gesture and its note sounds on the new context', async () => {
    const r = rig('ok');
    tap(r);
    await elapse(r, 500);
    const old = r.cur();
    await hideShow(r, 12_000, true);
    await elapse(r, PROBE_MS + 50);
    expect(r.made).toHaveLength(1); // no gesture: nothing is rebuilt
    await elapse(r, 5000);
    expect(r.made).toHaveLength(1);
    tap(r, 'click'); // the first tap after unlocking
    expect(r.made).toHaveLength(2); // rebuilt inside this very tap
    r.synth.note(440); // the app's handler for that tap
    expect(r.cur().oscs.length).toBeGreaterThan(0);
    expect(old.oscs).toHaveLength(0);
    expect(old.closeCalls).toBe(1);
  });

  it('a tap right after coming back, before the probe has finished: rebuilt when it does, and the note is replayed on the new context', async () => {
    const r = rig('ok');
    tap(r);
    await elapse(r, 500);
    await hideShow(r, 12_000, true);
    tap(r, 'pointerup');
    r.synth.note(440, 0, 1);
    expect(r.made).toHaveLength(1);
    await elapse(r, PROBE_MS - 25);
    expect(r.made).toHaveLength(1);
    await elapse(r, 50);
    expect(r.made).toHaveLength(2);
    expect(r.cur().oscs.length).toBeGreaterThan(0); // the tapped note plays on the new context
  });

  it('pointerup, touchend and click of that tap rebuild once', async () => {
    const r = rig('ok');
    tap(r);
    await elapse(r, 500);
    await hideShow(r, 12_000, true);
    await elapse(r, PROBE_MS + 50);
    tap(r, 'pointerup');
    tap(r, 'touchend');
    tap(r, 'click');
    await elapse(r, PROBE_MS * 3);
    expect(r.made).toHaveLength(2);
  });

  it('a clock that moved again by the next tap is fine', async () => {
    const r = rig('ok');
    tap(r);
    await elapse(r, 500);
    await hideShow(r, 12_000, true);
    await elapse(r, PROBE_MS + 50);
    r.cur().frozen = false; // it came back by itself
    await elapse(r, 300);
    tap(r);
    await elapse(r, PROBE_MS * 3);
    expect(r.made).toHaveLength(1);
  });

  it('a tap a moment after a frozen probe does not rebuild on the strength of a clock it read too recently', async () => {
    const r = rig('ok');
    tap(r);
    await elapse(r, 500);
    await hideShow(r, 12_000, true);
    await elapse(r, PROBE_MS + 25); // the probe has just read the frozen clock
    tap(r); // less than the recheck time after it: no verdict from the old reading; its own probe decides
    expect(r.made).toHaveLength(1);
    await elapse(r, PROBE_MS + 50);
    expect(r.made).toHaveLength(2);
  });

  it('healthy contexts across many hide and show cycles, taps and notes never rebuild', async () => {
    const r = rig('ok');
    tap(r);
    await elapse(r, YOUNG_MS + 100);
    for (let i = 0; i < 40; i++) {
      await hideShow(r, i % 2 ? 12_000 : 700, false); // the clock keeps running while hidden
      for (let k = 0; k < 4; k++) {
        tap(r, 'pointerup');
        tap(r, 'touchend');
        tap(r, 'click');
        r.synth.note(440, 0, 0.5);
        await elapse(r, 150);
      }
      await elapse(r, 400);
    }
    expect(r.made).toHaveLength(1);
    expect(r.synth.rebuilds).toBe(0);
    expect(r.cur().probes).toBeGreaterThanOrEqual(40); // it did check each time it came back
  });

  it('a context that was suspended while hidden and resumes when shown is not judged as frozen', async () => {
    const r = rig('ok');
    tap(r);
    await elapse(r, YOUNG_MS + 100);
    r.visible.value = false;
    const before = r.cur().probes;
    r.cur().setState('suspended');
    await elapse(r, 12_000);
    r.visible.value = true;
    r.synth.pageShown(); // not running: no probe
    expect(r.cur().probes).toBe(before); // not running: no probe
    tap(r);
    await elapse(r, 400);
    expect(r.made).toHaveLength(1);
    expect(r.cur().state).toBe('running');
  });

  it('a probe that is disturbed says nothing: the page hidden again, shown again, or the state changing during it', async () => {
    const r = rig('ok');
    tap(r);
    await elapse(r, 500);
    r.cur().frozen = true;
    tap(r);
    r.visible.value = false; // hidden during the probe
    await elapse(r, PROBE_MS + 50);
    r.visible.value = true;
    tap(r);
    await elapse(r, 30);
    r.synth.pageShown(); // shown during the probe: the old one is dropped
    await elapse(r, PROBE_MS - 100);
    r.cur().setState('suspended'); // changes under it
    await elapse(r, 200);
    r.cur().setState('running');
    expect(r.made).toHaveLength(1);
  });

  it('muted, repair off or the probe off: no probe is ever made', async () => {
    for (const how of ['muted', 'off', 'noprobe']) {
      const r = rig('ok', how === 'off' ? { repair: false } : how === 'noprobe' ? { probe: false } : {});
      tap(r);
      if (how === 'muted') r.synth.muted = true;
      const before = r.cur().probes - (how === 'muted' ? 1 : 0);
      await hideShow(r, 1000, true);
      tap(r);
      await elapse(r, 600);
      expect(r.cur().probes - before, how).toBe(how === 'muted' ? 1 : 0);
      expect(r.made, how).toHaveLength(1);
    }
  });

  it('the probe is silent and tidy: gain 0, stopped afterwards, and tap-time probes rest between healthy ones', async () => {
    const r = rig('ok');
    tap(r);
    await elapse(r, YOUNG_MS + 100);
    expect(r.cur().probes).toBe(0); // a young context is not probed
    tap(r);
    expect(r.cur().activeProbes).toBe(1);
    expect(r.cur().gains.filter((g) => g.gain.value === 0)).toHaveLength(1);
    await elapse(r, PROBE_MS + 50);
    expect(r.cur().activeProbes).toBe(0);
    for (let i = 0; i < 60; i++) {
      tap(r);
      await elapse(r, 50);
    }
    expect(r.cur().probes).toBe(1); // 3 s of taps: the one healthy probe is still fresh
    await elapse(r, 3000);
    tap(r);
    expect(r.cur().probes).toBe(2);
  });

  it('a context that stays frozen: three rebuilds in a row, then one per 30 s', async () => {
    const r = rig('ok');
    r.froze.value = false;
    tap(r);
    await elapse(r, 500);
    r.cur().frozen = true;
    r.froze.value = true; // every new context is frozen too
    for (let i = 0; i < 25; i++) {
      tap(r);
      await elapse(r, 1000);
    }
    expect(r.made).toHaveLength(4); // the first plus three rebuilds
    await elapse(r, BACKOFF_MS);
    tap(r);
    await elapse(r, PROBE_MS + 50);
    expect(r.made).toHaveLength(5);
  });

  it('a probe that cannot be made (no source) is no evidence', async () => {
    const r = rig('ok');
    tap(r);
    await elapse(r, 500);
    const c = r.cur() as unknown as { createConstantSource?: unknown; createOscillator: () => never; frozen: boolean };
    c.createConstantSource = undefined;
    c.createOscillator = () => {
      throw new Error('nope');
    };
    c.frozen = true;
    r.synth.pageShown();
    await elapse(r, PROBE_MS * 3);
    tap(r);
    await elapse(r, PROBE_MS * 3);
    expect(r.made).toHaveLength(1);
  });
});

describe('frozen after hide: the corners', () => {
  const frozenAfterHide = async (r: Rig) => {
    tap(r);
    await elapse(r, 500);
    await hideShow(r, 12_000, true);
    await elapse(r, PROBE_MS + 250); // the probe has read the frozen clock, a while ago
  };

  it('the new context is asked to run, in the same tap', async () => {
    const r = rig('ok');
    await frozenAfterHide(r);
    tap(r);
    expect(r.made).toHaveLength(2);
    expect(r.cur().resumeCalls).toBeGreaterThan(0);
  });

  it('a probe rebuild asks the new context to run too', async () => {
    const r = rig('stay');
    tap(r);
    r.cur().setState('running');
    await elapse(r, YOUNG_MS + 100);
    r.cur().frozen = true;
    tap(r);
    await elapse(r, PROBE_MS + 50);
    expect(r.made).toHaveLength(2);
    expect(r.cur().resumeCalls).toBeGreaterThan(0);
  });

  it('a note asked for during an interrupted tap is replayed on the quick rebuild when the new context runs', async () => {
    const r = rig((n) => (n === 0 ? 'stay' : 'ok'));
    tap(r);
    r.cur().setState('running');
    await elapse(r, 500);
    r.cur().setState('interrupted');
    tap(r);
    r.synth.note(440, 0, 1);
    await elapse(r, PROBE_MS + 50);
    expect(r.made).toHaveLength(2);
    expect(r.cur().oscs.length).toBeGreaterThan(0);
  });

  it('from a timer: a new context that does not start gets no queued notes and no recorded ask; the next tap recovers it in the gesture', async () => {
    const r = rig('stay');
    tap(r);
    r.cur().setState('running');
    await elapse(r, YOUNG_MS + 100);
    r.cur().frozen = true;
    tap(r);
    r.synth.note(440, 0, 1);
    await elapse(r, PROBE_MS + 50);
    expect(r.made).toHaveLength(2);
    await elapse(r, 1000);
    expect(r.cur().oscs).toHaveLength(0); // nothing is waiting to sound when it finally resumes
    const calls = r.cur().resumeCalls;
    r.cur().mode = 'ok';
    tap(r, 'pointerup'); // the next tap asks again, inside its gesture
    expect(r.cur().resumeCalls).toBeGreaterThan(calls);
    expect(r.cur().state).toBe('running');
    expect(r.made).toHaveLength(2);
  });

  it('a page shown twice quickly: the first probe is dropped and a full one runs', async () => {
    const r = rig('ok');
    tap(r);
    await elapse(r, YOUNG_MS + 100);
    const before = r.cur().probes;
    r.synth.pageShown();
    await elapse(r, 50);
    r.synth.pageShown();
    await elapse(r, PROBE_MS + 50);
    expect(r.cur().probes - before).toBe(2);
    expect(r.cur().activeProbes).toBe(0);
  });

  it('a tap while hidden does not act on an old frozen reading', async () => {
    const r = rig('ok');
    await frozenAfterHide(r);
    r.visible.value = false;
    tap(r);
    expect(r.made).toHaveLength(1);
  });

  it('a frozen reading is dropped when the context stops running; frozen again later, the tap does not rebuild on the old reading', async () => {
    const r = rig('ok');
    await frozenAfterHide(r);
    r.cur().mode = 'stay';
    r.cur().setState('suspended');
    tap(r); // not running at this tap: the old reading is dropped
    await elapse(r, 300);
    r.cur().setState('running'); // running again, still frozen
    await elapse(r, 300);
    tap(r);
    expect(r.made).toHaveLength(1); // its own probe decides, 200 ms later
    await elapse(r, PROBE_MS + 50);
    expect(r.made).toHaveLength(2);
  });

  it('a clock that recovered clears the reading and the count: a later interruption is rebuilt at once', async () => {
    const r = rig('ok');
    tap(r);
    r.cur().state = 'closed';
    tap(r); // one rebuild: the count is 1
    r.cur().mode = 'stay';
    await elapse(r, 500);
    await hideShow(r, 12_000, true);
    await elapse(r, PROBE_MS + 50); // the reading is taken (no tap yet)
    r.cur().frozen = false;
    await elapse(r, 300);
    tap(r); // moved: the reading and the count are dropped
    await elapse(r, PROBE_MS + 50);
    expect(r.made).toHaveLength(2);
    r.cur().setState('interrupted');
    tap(r);
    await elapse(r, PROBE_MS + 50);
    expect(r.made).toHaveLength(3);
  });

  it('a healthy probe clears the count', async () => {
    const r = rig('ok');
    tap(r);
    r.cur().state = 'closed';
    tap(r); // one rebuild
    await elapse(r, YOUNG_MS + 100);
    tap(r); // the new context is old enough to probe
    await elapse(r, PROBE_MS + 50); // and probes healthy
    r.cur().mode = 'stay';
    r.cur().setState('interrupted');
    tap(r);
    await elapse(r, PROBE_MS + 50);
    expect(r.made).toHaveLength(3);
  });

  it('muted while a probe runs: its verdict is dropped', async () => {
    const r = rig('ok');
    tap(r);
    await elapse(r, 6000); // the first probe is old: a new one is due
    r.cur().frozen = true;
    tap(r);
    r.synth.muted = true;
    await elapse(r, PROBE_MS + 50);
    expect(r.made).toHaveLength(1);
  });
});

describe('a key pressed just before the tap that rebuilds', () => {
  it('pointerdown plays on the frozen context; the pointerup rebuilds and the same note sounds on the new one', async () => {
    const r = rig('ok');
    tap(r);
    await elapse(r, 500);
    await hideShow(r, 12_000, true);
    await elapse(r, PROBE_MS + 250); // a frozen reading is held
    tap(r, 'pointerdown'); // the key press
    r.synth.note(440, 0, 1);
    await elapse(r, 120);
    expect(r.made).toHaveLength(1);
    tap(r, 'pointerup'); // the tap completes: rebuilt, in the gesture
    expect(r.made).toHaveLength(2);
    expect(r.cur().oscs.length).toBeGreaterThan(0);
  });

  it('a note asked for long before the rebuild is not replayed', async () => {
    const r = rig('ok');
    tap(r);
    await elapse(r, 500);
    await hideShow(r, 12_000, true);
    await elapse(r, PROBE_MS + 250);
    r.synth.note(440, 0, 1);
    await elapse(r, 1500);
    tap(r, 'pointerup');
    expect(r.made).toHaveLength(2);
    expect(r.cur().oscs).toHaveLength(0);
  });

  it('with a healthy context nothing is remembered or replayed', async () => {
    const r = rig('ok');
    tap(r);
    await elapse(r, 500);
    r.synth.note(440, 0, 1);
    r.cur().state = 'closed';
    tap(r);
    expect(r.made).toHaveLength(2);
    expect(r.cur().oscs).toHaveLength(0);
  });
});

describe('review hardening: healthy slow starts, and the timer path', () => {
  it('a clock that restarts lazily after the page returns (320 ms), with a tap at once: not frozen', async () => {
    const r = rig('ok');
    tap(r);
    await elapse(r, YOUNG_MS + 100);
    r.visible.value = false;
    r.cur().frozen = true;
    await elapse(r, 5000);
    r.visible.value = true;
    r.synth.pageShown();
    tap(r);
    await elapse(r, 320);
    r.cur().frozen = false; // the device restarts it
    await elapse(r, PROBE_MS + 100);
    expect(r.made).toHaveLength(1);
  });

  it('a first tap whose output only starts after 600 ms: a young context is not probed', async () => {
    const r = rig('ok');
    tap(r);
    r.cur().frozen = true;
    await elapse(r, 500);
    tap(r);
    await elapse(r, 100);
    r.cur().frozen = false;
    await elapse(r, 2000);
    expect(r.made).toHaveLength(1);
    expect(r.cur().probes).toBe(0);
  });

  it('a rebuild from a timer does not record the resume as asked in a gesture: a later tap is not judged by it', async () => {
    const r = rig('stay');
    tap(r);
    r.cur().setState('running');
    await elapse(r, YOUNG_MS + 100);
    r.cur().frozen = true;
    tap(r);
    await elapse(r, PROBE_MS + 50);
    expect(r.made).toHaveLength(2); // rebuilt from the timer; the new context never starts
    await elapse(r, 2 * START_WAIT_MS);
    tap(r, 'pointerup'); // its own resume is asked now, and is the reference
    expect(r.made).toHaveLength(2);
  });

  it('a new context that starts a little late still gets the replayed note, but only once it runs', async () => {
    const r = rig((n) => (n === 0 ? 'stay' : 'slow'), {}, 150);
    tap(r);
    r.cur().setState('running');
    await elapse(r, YOUNG_MS + 100);
    r.cur().frozen = true;
    tap(r);
    r.synth.note(440, 0, 1);
    await elapse(r, PROBE_MS + 50);
    expect(r.made).toHaveLength(2);
    expect(r.cur().oscs).toHaveLength(0);
    await elapse(r, 300);
    expect(r.cur().state).toBe('running');
    expect(r.cur().oscs.length).toBeGreaterThan(0);
  });
});

describe('review hardening: the interrupted quick rebuild is also outside the gesture', () => {
  it('it does not record the new context\'s resume as asked in a gesture', async () => {
    const r = rig('stay');
    tap(r);
    r.cur().setState('running');
    await elapse(r, 500);
    r.cur().setState('interrupted');
    tap(r);
    await elapse(r, PROBE_MS + 50);
    expect(r.made).toHaveLength(2); // the quick rebuild
    await elapse(r, 4 * START_WAIT_MS);
    tap(r, 'pointerup'); // the tap's own ask is the reference now
    expect(r.made).toHaveLength(2);
  });
});
