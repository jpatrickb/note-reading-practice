// @vitest-environment jsdom
// Step or Skip by ear (#109) on screen: a named first note alone, the pair sounding with the question, unlimited replay, sound off.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Synth } from '../src/audio/synth';
import { startSession } from '../src/core/session';
import { STEP_SKIP, STEP_SKIP_MODE } from '../src/core/stepSkip';
import { h } from '../src/ui/dom';
import { renderStepMap, stepSkipPlay } from '../src/ui/stepSkip';
import { T0 } from './helpers';

const q = (sel: string) => document.querySelector<HTMLElement>(sel)!;

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
});
afterEach(() => vi.useRealTimers());

function setupEar(opts: { muted?: boolean } = {}) {
  const handles: { stop: ReturnType<typeof vi.fn> }[] = [];
  const playSequence = vi.fn(() => {
    const hd = { stop: vi.fn(), done: new Promise<void>(() => {}) };
    handles.push(hd);
    return hd;
  });
  const synth = { playSequence, note: vi.fn(), muted: opts.muted ?? false } as unknown as Synth & { muted: boolean };
  const state = STEP_SKIP_MODE.engine.newStudent();
  const session = startSession(['hear'], 5, STEP_SKIP_MODE);
  const host = { session, state, now: () => T0, save: vi.fn(), announce: vi.fn(), muteButton: () => h('button', {}, 'mute'), quit: vi.fn(), finish: vi.fn(), stopSound: vi.fn() };
  const shell = stepSkipPlay(host, synth);
  document.body.append(shell.render());
  return { synth, session, playSequence, handles, shell };
}
const item = () => STEP_SKIP.get(q('[data-testid="ss-question"]').dataset.item!);
const noteGroups = () => document.querySelectorAll('.ss-question .staff-seq__group').length;

describe('by ear', () => {
  it('shows a named first note alone, plays the pair with the question, and offers fourteen answers plus "?"', async () => {
    const s = setupEar();
    await Promise.resolve();
    expect(q('[data-testid="ss-question"]').dataset.lane).toBe('hear');
    expect(q('.ss-prompt strong').textContent).toMatch(/^[A-G]$/);
    expect(noteGroups()).toBe(1); // the second note is not on the staff before the answer
    expect(document.querySelectorAll('.pad__key[data-answer]:not([data-answer="?"])')).toHaveLength(14);
    expect(document.querySelectorAll('.pad[data-answer], .pad > [data-answer]')).toHaveLength(0); // the reading pad is not in the page
    expect(s.playSequence).toHaveBeenCalledTimes(1);
    const events = (s.playSequence.mock.calls[0] as unknown as [{ midi: number }[]])[0];
    expect(events).toHaveLength(2);
    expect(Math.sign(events[1]!.midi - events[0]!.midi)).toBe(item().dir === 'up' ? 1 : -1);
    // Nothing on screen says how far it went before the answer.
    expect(q('[data-testid="ss-question"]').textContent).not.toMatch(/\d(st|nd|rd|th)\b/);
  });

  it('replays as often as asked, each replay stopping the last (no pile-up), and after the answer the pair plays again', async () => {
    const s = setupEar();
    await Promise.resolve();
    for (let i = 0; i < 6; i++) q('[data-testid="ss-replay"]').click();
    expect(s.playSequence).toHaveBeenCalledTimes(7);
    for (const hd of s.handles.slice(0, -1)) expect(hd.stop).toHaveBeenCalled();
    q(`[data-answer="${STEP_SKIP.answerOf(item())}"]`).click();
    expect(s.playSequence).toHaveBeenCalledTimes(8);
    expect(s.session.results[0]!.outcome).toBe('correct');
    expect(noteGroups()).toBe(2); // now both notes are shown
  });

  it('a wrong direction is explained kindly, with the letters and what the interval sounds like', async () => {
    const s = setupEar();
    await Promise.resolve();
    const it = item();
    q(`[data-answer="${it.dir === 'up' ? 'down' : 'up'}${it.size}"]`).click();
    expect(s.session.results[0]!.outcome).toBe('wrong');
    const walk = q('[data-testid="ss-walk"]').textContent!;
    expect(walk).toContain("That's not");
    expect(walk).toMatch(new RegExp(`${it.dir} to [A-G]:`));
    expect(q('.hint').textContent).toContain(`this one went ${it.dir}`);
    const before = s.playSequence.mock.calls.length;
    q('[data-testid="ss-hear"]').click();
    expect(s.playSequence.mock.calls.length).toBe(before + 1);
  });

  it('"?" is honest: it teaches without a miss', async () => {
    const s = setupEar();
    await Promise.resolve();
    q('[data-answer="?"]').click();
    expect(s.session.results[0]!.outcome).toBe('idk');
    expect(q('.hint').textContent).toMatch(/Thanks for being honest|new one/);
  });

  it('with the sound off the question cannot be answered: a kind message, every key disabled, no blind guess; turning sound on wakes it', async () => {
    const s = setupEar({ muted: true });
    await Promise.resolve();
    expect(q('[data-testid="ss-ear-status"]').textContent).toContain('needs sound');
    expect(s.playSequence).not.toHaveBeenCalled();
    const keys = [...document.querySelectorAll<HTMLButtonElement>('.ss-ear .pad__key')];
    expect(keys).toHaveLength(15);
    expect(keys.every((b) => b.disabled)).toBe(true);
    q(`[data-answer="${STEP_SKIP.answerOf(item())}"]`).click();
    expect(s.session.results).toHaveLength(0);
    s.shell.onKey(new KeyboardEvent('keydown', { key: '?' }));
    expect(s.session.results).toHaveLength(0);
    // The kid turns the sound on (any click on the page): the question plays and opens.
    s.synth.muted = false;
    document.body.click();
    expect(s.playSequence).toHaveBeenCalledTimes(1);
    expect(keys.every((b) => !b.disabled)).toBe(true);
    expect(q('[data-testid="ss-ear-status"]').textContent).not.toContain('needs sound');
    q(`[data-answer="${STEP_SKIP.answerOf(item())}"]`).click();
    expect(s.session.results[0]!.outcome).toBe('correct');
  });

  it('only one replay button after a miss: the feedback has "Hear again", the pad\'s own is hidden', async () => {
    const s = setupEar();
    await Promise.resolve();
    expect(q('[data-testid="ss-replay"]').style.visibility).toBe('visible');
    const it = item();
    q(`[data-answer="${it.dir === 'up' ? 'down' : 'up'}${it.size}"]`).click();
    expect(s.session.results[0]!.outcome).toBe('wrong');
    expect(q('[data-testid="ss-replay"]').style.visibility).toBe('hidden');
    expect(q('[data-testid="ss-hear"]')).toBeTruthy();
  });

  it('sound off mid-session: "Skip listening for now" leaves the ear question, unscored, and the rest of the session has none', async () => {
    const synthOn = { playSequence: vi.fn(() => ({ stop: vi.fn(), done: new Promise<void>(() => {}) })), note: vi.fn(), muted: false } as unknown as Synth & { muted: boolean };
    const session = startSession(['treble', 'hear'], 30, STEP_SKIP_MODE);
    const state = STEP_SKIP_MODE.engine.newStudent();
    const host = { session, state, now: () => T0, save: vi.fn(), announce: vi.fn(), muteButton: () => h('button', {}, 'mute'), quit: vi.fn(), finish: vi.fn(), stopSound: vi.fn(), isMuted: () => synthOn.muted };
    document.body.append(stepSkipPlay(host, synthOn).render());
    await Promise.resolve();
    const isEar = () => STEP_SKIP.get(session.current!.itemId).ear === true;
    for (let i = 0; i < 40 && !isEar(); i++) {
      q('.pad [data-answer="?"]').click();
      q('[data-testid=continue]').click();
    }
    expect(isEar()).toBe(true);
    const done = session.results.length;
    synthOn.muted = true;
    document.body.click();
    expect(q('[data-testid="ss-skip-ear"]').hidden).toBe(false);
    q('[data-testid="ss-skip-ear"]').click();
    expect(isEar()).toBe(false);
    expect(session.results).toHaveLength(done);
    synthOn.muted = false;
    for (let i = 0; i < 12; i++) {
      expect(isEar()).toBe(false);
      q('.pad [data-answer="?"]').click();
      q('[data-testid=continue]').click();
    }
  });

  it('the reading lane is unchanged: nothing sounds before the answer and the pad is the 2nd-to-8th pad', async () => {
    const synth = { playSequence: vi.fn(() => ({ stop: vi.fn(), done: new Promise<void>(() => {}) })), note: vi.fn(), muted: false } as unknown as Synth;
    const session = startSession(['treble'], 5, STEP_SKIP_MODE);
    const host = { session, state: STEP_SKIP_MODE.engine.newStudent(), now: () => T0, save: vi.fn(), announce: vi.fn(), muteButton: () => h('button', {}, 'mute'), quit: vi.fn(), finish: vi.fn(), stopSound: vi.fn() };
    document.body.append(stepSkipPlay(host, synth).render());
    await Promise.resolve();
    expect(synth.playSequence).not.toHaveBeenCalled();
    expect(document.querySelectorAll('.pad [data-answer]:not([data-answer="?"])')).toHaveLength(7);
    expect(document.querySelector('.ss-ear')).toBeNull();
  });

  it('the map shows the by-ear rows once practiced (or asked for), with up and down squares', () => {
    const state = STEP_SKIP_MODE.engine.newStudent();
    expect(renderStepMap(state, T0).querySelectorAll('[data-item^="ss:hear"]')).toHaveLength(0);
    state.items['ss:hear:up2']!.n = 2;
    const map = renderStepMap(state, T0);
    expect(map.querySelectorAll('[data-item^="ss:hear"]')).toHaveLength(14);
    expect(map.textContent).toContain('By ear');
    expect(renderStepMap(state, T0, { lanes: ['hear'] }).querySelectorAll('[data-item^="ss:hear"]')).toHaveLength(14);
  });
});
