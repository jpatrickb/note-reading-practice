// @vitest-environment jsdom
// The shared rule: feedback sound for a question finishes (or is faded out) before the next question
// is shown. The shell waits for the synth's pending time; Got it stops what still rings.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Synth } from '../src/audio/synth';
import { newStudent } from '../src/core/engine';
import { itemById } from '../src/core/items';
import { NAME_IT_MODE, startSession } from '../src/core/session';
import { SNOWMAN_MODE, snowEngine, snowItem, upperLetters } from '../src/core/snowman';
import { h } from '../src/ui/dom';
import { nameItPlay } from '../src/ui/nameIt';
import { AUDIO_TAIL_MS, MAX_AUDIO_WAIT_MS, type PlayHost } from '../src/ui/playShell';
import { snowmanPlay } from '../src/ui/snowman';
import { T0 } from './helpers';

let now = 0;
const clock = () => now;

/** A synth with a clock we control: records when its sound ends, like the real one's pendingMs. */
function fakeSynth() {
  let until = 0;
  let muted = false;
  const add = (when: number, dur: number) => {
    if (!muted) until = Math.max(until, clock() + (when + Math.min(dur, 0.5)) * 1000);
  };
  return {
    note: vi.fn((_f: number, when = 0, dur = 1.4) => add(when, dur)),
    chord: vi.fn((_m: number[], when = 0, dur = 1.2) => add(when, dur)),
    pendingMs: () => (muted ? 0 : Math.max(0, until - clock())),
    stopAll: vi.fn(() => {
      until = 0;
    }),
    setMuted(m: boolean) {
      muted = m;
    },
    ring(ms: number) {
      if (!muted) until = Math.max(until, clock() + ms);
    },
  };
}
type Fake = ReturnType<typeof fakeSynth>;

const q = (s: string) => document.querySelector<HTMLElement>(s)!;
const tick = () => Promise.resolve();
const advance = (ms: number) => {
  now += ms;
  vi.advanceTimersByTime(ms);
};
const click = (a: string) => q(`.pad [data-answer="${a}"]`).click();

beforeEach(() => {
  vi.useFakeTimers();
  now = 0;
  document.body.innerHTML = '';
});
afterEach(() => vi.useRealTimers());

function hostFor(session: PlayHost['session'], state: PlayHost['state'], synth: Fake): PlayHost {
  return {
    session,
    state,
    now: () => T0,
    save: vi.fn(),
    announce: vi.fn(),
    muteButton: () => h('button', {}, 'mute'),
    quit: vi.fn(),
    finish: vi.fn(),
    stopSound: () => synth.stopAll(),
    audioPendingMs: () => synth.pendingMs(),
  };
}

function nameIt(synth: Fake) {
  const session = startSession(['treble'], 5, NAME_IT_MODE);
  document.body.append(nameItPlay(hostFor(session, newStudent(), synth), synth as unknown as Synth).render());
  return session;
}
const rightLetter = (s: { current: { itemId: string } | null }) => itemById(s.current!.itemId).note.letter;

describe('the shell waits for feedback sound', () => {
  it('a long sound (3 s): still the old question at 3 s + tail - 1 ms, the next one right after', async () => {
    const synth = fakeSynth();
    const session = nameIt(synth);
    await tick();
    synth.ring(3000);
    click(rightLetter(session));
    expect(session.results).toHaveLength(1);
    advance(3000 + AUDIO_TAIL_MS - 1);
    expect(document.querySelector('.praise')).not.toBeNull();
    advance(1);
    expect(document.querySelector('.praise')).toBeNull();
    expect(session.current).not.toBeNull();
  });

  it('a short sound does not slow the mode: its own pace (700 ms) wins', async () => {
    const synth = fakeSynth();
    const session = nameIt(synth);
    await tick();
    click(rightLetter(session)); // Name It plays one note: 500 ms audible + tail < 700
    advance(699);
    expect(document.querySelector('.praise')).not.toBeNull();
    advance(1);
    expect(document.querySelector('.praise')).toBeNull();
  });

  it('muted: no sound, no extra wait', async () => {
    const synth = fakeSynth();
    synth.setMuted(true);
    const session = nameIt(synth);
    await tick();
    synth.ring(3000);
    click(rightLetter(session));
    advance(700);
    expect(document.querySelector('.praise')).toBeNull();
  });

  it('never waits past the cap, whatever the synth claims', async () => {
    const synth = fakeSynth();
    const session = nameIt(synth);
    await tick();
    synth.ring(60_000);
    click(rightLetter(session));
    advance(MAX_AUDIO_WAIT_MS + AUDIO_TAIL_MS);
    expect(document.querySelector('.praise')).toBeNull();
  });

  it('Got it fades out sound that still rings, only when tapped (never while the old picture waits)', async () => {
    const synth = fakeSynth();
    const session = nameIt(synth);
    await tick();
    synth.ring(2000);
    const r = rightLetter(session);
    click(r === 'A' ? 'B' : 'A');
    advance(5000);
    expect(synth.stopAll).not.toHaveBeenCalled();
    q('[data-testid=continue]').click();
    expect(synth.stopAll).toHaveBeenCalledTimes(1);
  });
});

describe('Snowman: block chord, then the broken chord, then the next snowman', () => {
  it('a right spelling holds the next question until the arpeggio has ended', async () => {
    const synth = fakeSynth();
    const session = startSession(['spell'], 5, SNOWMAN_MODE);
    document.body.append(snowmanPlay(hostFor(session, snowEngine.newStudent(), synth), synth as unknown as Synth).render());
    await tick();
    const [x, y] = upperLetters(snowItem(session.current!.itemId).root).split('');
    click(x!);
    click(y!);
    expect(session.results[0]!.outcome).toBe('correct');
    // The last broken-chord note starts at 0.7 + 2 * 0.22 s and is audible 0.5 s: 1.64 s of sound.
    advance(1640 + AUDIO_TAIL_MS - 1);
    expect(document.querySelector('.snow-reveal svg')).not.toBeNull(); // the old snowman is still up
    advance(1);
    expect(document.querySelector('.snow-reveal svg')).toBeNull();
  });
});
