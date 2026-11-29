// @vitest-environment jsdom
// Step or Skip on screen: the pair of notes sounds after a right answer and is never cut short by the next question.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scheduleSequence } from '../src/audio/sequence';
import type { Synth } from '../src/audio/synth';
import { startSession } from '../src/core/session';
import { STEP_SKIP, STEP_SKIP_MODE } from '../src/core/stepSkip';
import { h } from '../src/ui/dom';
import { ADVANCE_MS, PAIR_BPM, stepSkipPlay } from '../src/ui/stepSkip';
import { T0 } from './helpers';

const q = (sel: string) => document.querySelector<HTMLElement>(sel)!;

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
});
afterEach(() => vi.useRealTimers());

describe('the two-note sound', () => {
  it('is long enough to fit before a right answer advances', () => {
    const events = [60, 62].map((midi, beat) => ({ midi, beat, beats: 1, voice: 'melody' as const, vel: 0.8 }));
    expect(scheduleSequence(events, PAIR_BPM).total * 1000).toBeLessThanOrEqual(ADVANCE_MS);
  });

  it('plays after the answer only, and moving to the next question does not stop it', async () => {
    const stop = vi.fn();
    const playSequence = vi.fn(() => ({ stop, done: new Promise<void>(() => {}) }));
    const synth = { playSequence, note: vi.fn() } as unknown as Synth;
    const state = STEP_SKIP_MODE.engine.newStudent();
    const session = startSession(['treble'], 5, STEP_SKIP_MODE);
    const host = { session, state, now: () => T0, save: vi.fn(), announce: vi.fn(), muteButton: () => h('button', {}, 'mute'), quit: vi.fn(), finish: vi.fn(), stopSound: vi.fn() };
    document.body.append(stepSkipPlay(host, synth).render());
    await Promise.resolve();
    expect(playSequence).not.toHaveBeenCalled();

    const id = q('[data-testid="ss-question"]').dataset.item!;
    q(`[data-answer="${STEP_SKIP.answerOf(STEP_SKIP.get(id))}"]`).click();
    expect(playSequence).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(ADVANCE_MS + 10);
    expect(session.results).toHaveLength(1);
    expect(stop).not.toHaveBeenCalled();
  });
});
