// @vitest-environment jsdom
// The shared sound-off rule on Snowman's hear lane: no blind answers, always leavable with no score, no more ear
// questions for the rest of the session.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Synth } from '../src/audio/synth';
import { startSession } from '../src/core/session';
import { SNOWMAN_MODE, snowEngine, snowItem } from '../src/core/snowman';
import { h } from '../src/ui/dom';
import { snowmanPlay } from '../src/ui/snowman';
import { T0 } from './helpers';

const synth = { note: vi.fn(), chord: vi.fn(), stopAll: vi.fn(), muted: false } as unknown as Synth & { muted: boolean };
const tick = () => Promise.resolve();
const q = (s: string) => document.querySelector<HTMLElement>(s)!;
const lane = () => snowItem(session.current!.itemId).lane;
let session: ReturnType<typeof startSession<string>>;

function setup(groups: string[]) {
  session = startSession(groups, 20, SNOWMAN_MODE);
  const host = {
    session,
    state: snowEngine.newStudent(),
    now: () => T0,
    save: vi.fn(),
    announce: vi.fn(),
    muteButton: () => h('button', {}, 'mute'),
    quit: vi.fn(),
    finish: vi.fn(),
    stopSound: vi.fn(),
    isMuted: () => synth.muted,
  };
  const shell = snowmanPlay(host, synth);
  document.body.append(shell.render());
  return shell;
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
  synth.muted = false;
});
afterEach(() => vi.useRealTimers());

describe('Snowman hear lane with the sound off', () => {
  it('a hear question met with sound off cannot be answered blind, and can be left with no score', async () => {
    const shell = setup(['hear', 'spell']);
    await tick();
    // Get to a hear question (spelling answered with "?" on the way).
    for (let i = 0; i < 30 && lane() !== 'hear'; i++) {
      q('.pad [data-answer="?"]').click();
      q('[data-testid=continue]').click();
    }
    expect(lane()).toBe('hear');
    const done = session.results.length;
    synth.muted = true;
    document.body.click();
    expect(q('[data-testid=snow-nosound]').hidden).toBe(false);
    expect(q('[data-testid=hear-major]')).toHaveProperty('disabled', true);
    for (let i = 0; i < 3; i++) q('[data-testid=hear-major]').click();
    q('.snow-hear-pad [data-answer="?"]').click();
    for (const key of ['?', '/', '1', '2']) shell.onKey(new KeyboardEvent('keydown', { key }));
    expect(session.results).toHaveLength(done);
    // Leave: another question, nothing scored, and no ear question for the rest of the session even with sound back.
    q('[data-testid=snow-skip-ear]').click();
    expect(lane()).not.toBe('hear');
    expect(session.results).toHaveLength(done);
    synth.muted = false;
    for (let i = 0; i < 12; i++) {
      expect(lane()).not.toBe('hear');
      q('.pad [data-answer="?"]').click();
      q('[data-testid=continue]').click();
    }
  });

  it('turning the sound back on wakes the waiting hear question', async () => {
    setup(['hear']);
    await tick();
    synth.muted = true;
    document.body.click();
    vi.mocked(synth.chord).mockClear();
    synth.muted = false;
    document.body.click();
    expect(q('[data-testid=snow-nosound]').hidden).toBe(true);
    expect(synth.chord).toHaveBeenCalled();
    expect(q('[data-testid=hear-major]')).toHaveProperty('disabled', false);
  });
});
