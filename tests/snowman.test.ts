// @vitest-environment jsdom
// Snowman Chords: triads, answers, build judging, lanes/order, and the play screen.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Synth } from '../src/audio/synth';
import { LETTERS } from '../src/core/music';
import { startSession } from '../src/core/session';
import {
  CANONICAL_ORDER,
  SNOWMAN,
  SNOWMAN_MODE,
  TEACHING,
  attemptWords,
  buildAnswer,
  buildAnswerSpace,
  letterWalk,
  rootPos,
  skipHint,
  snowEngine,
  snowGroups,
  snowItem,
  snowLabel,
  spellAnswerSpace,
  targetPositions,
  triad,
  upperLetters,
} from '../src/core/snowman';
import { h } from '../src/ui/dom';
import { renderSnowMap, snowmanMode, snowmanPlay } from '../src/ui/snowman';
import { T0 } from './helpers';

describe('triads', () => {
  it('the seven natural triads skip a letter twice', () => {
    expect(LETTERS.map(triad).sort()).toEqual(['ACE', 'BDF', 'CEG', 'DFA', 'EGB', 'FAC', 'GBD']);
    expect(letterWalk('G')).toBe('G (A) B (C) D');
    expect(skipHint('C')).toContain('C → E → G');
  });

  it('every snowman fits the staff with both upper notes inside the offered range', () => {
    for (const clef of ['treble', 'bass'] as const) {
      for (const r of LETTERS) {
        const [a, b] = targetPositions(clef, r);
        expect(a - rootPos(clef, r)).toBe(2);
        expect(b - rootPos(clef, r)).toBe(4);
        expect(b).toBeLessThanOrEqual(clef === 'treble' ? 8 : 10);
        expect(rootPos(clef, r)).toBeGreaterThanOrEqual(clef === 'treble' ? -2 : 0);
      }
    }
  });
});

describe('items and order', () => {
  it('three lanes of seven, in teaching order C G F A D E B, append-only canonical order', () => {
    expect(TEACHING.join('')).toBe('CGFADEB');
    expect(SNOWMAN.items.map((i) => i.id)).toEqual(CANONICAL_ORDER);
    expect(CANONICAL_ORDER).toHaveLength(53); // 21 natural + 14 quality + 6 hear (#46) + 12 chord pairs (#122)
    expect(CANONICAL_ORDER[0]).toBe('snow:spell:C');
    expect(CANONICAL_ORDER[7]).toBe('snow:treble:C');
    expect(CANONICAL_ORDER[14]).toBe('snow:bass:C');
  });

  it('the first five open items of each lane have different answers', () => {
    for (const lane of Object.values(SNOWMAN.groups)) {
      expect(new Set(lane.slice(0, 5).map((i) => SNOWMAN.answerOf(i))).size).toBe(5);
    }
    expect(new Set(TEACHING.map(upperLetters)).size).toBe(7);
  });

  it('lanes: spelling always, plus the chosen clefs', () => {
    expect(snowGroups(['treble'])).toEqual(['spell', 'treble']);
    expect(snowGroups(['treble', 'bass'])).toEqual(['spell', 'treble', 'bass']);
  });

  it('answer spaces have at least five answers (D63)', () => {
    expect(spellAnswerSpace()).toHaveLength(49);
    expect(buildAnswerSpace('treble').length).toBeGreaterThanOrEqual(5);
    expect(buildAnswerSpace('bass').length).toBeGreaterThanOrEqual(5);
  });
});

describe('judging', () => {
  it('spelling: the two letters above the root', () => {
    const g = snowItem('snow:spell:G');
    expect(snowEngine.grade(g.id, 'BD')).toBe('correct');
    expect(snowEngine.grade(g.id, 'BC')).toBe('wrong');
    expect(snowEngine.grade(g.id, null)).toBe('idk');
  });

  it('building: positions become letters; exact stacking is right', () => {
    for (const clef of ['treble', 'bass'] as const) {
      for (const r of LETTERS) {
        const item = snowItem(`snow:${clef}:${r}`);
        const [a, b] = targetPositions(clef, r);
        expect(snowEngine.grade(item.id, buildAnswer(item, [a, b])), item.id).toBe('correct');
        expect(snowEngine.grade(item.id, buildAnswer(item, [b, a]))).toBe('correct');
        expect(snowEngine.grade(item.id, buildAnswer(item, [a + 1, b + 1]))).toBe('wrong');
        expect(snowEngine.grade(item.id, buildAnswer(item, [a, a + 1]))).toBe('wrong');
      }
    }
  });

  it('right letters in another octave are wrong, with their own marker and words', () => {
    const item = snowItem('snow:treble:C');
    const [a, b] = targetPositions('treble', 'C');
    const answer = buildAnswer(item, [a, b + 7]);
    expect(answer).toBe('EG~');
    expect(snowEngine.grade(item.id, answer)).toBe('wrong');
    expect(attemptWords(item, answer)).toContain('right letters');
    expect(attemptWords(item, 'EA')).toBe('That makes C-E-A.');
    expect(attemptWords(snowItem('snow:spell:C'), 'EA')).toBe('You spelled C-E-A.');
    expect(attemptWords(item, null)).toBe('');
    expect(() => buildAnswer(snowItem('snow:spell:C'), [1, 2])).toThrow();
    expect(snowLabel('snow:bass:G')).toBe('G snowman (bass clef)');
    expect(snowLabel('snow:spell:G')).toBe('G snowman (spelling)');
  });
});

const synth = { note: vi.fn(), chord: vi.fn() } as unknown as Synth;
const tick = () => Promise.resolve();
const cont = () => document.querySelector<HTMLButtonElement>('[data-testid=continue]');

function setup(groups: string[]) {
  const session = startSession(groups, 5, SNOWMAN_MODE);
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
  };
  const shell = snowmanPlay(host, synth);
  document.body.append(shell.render());
  return { shell, session };
}
const pad = (l: string) => document.querySelector<HTMLButtonElement>(`.pad [data-answer="${l}"]`)!.click();

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
  vi.mocked(synth.note).mockClear();
  vi.mocked(synth.chord).mockClear();
});
afterEach(() => vi.useRealTimers());

describe('spelling lane', () => {
  it('no sound before the answer; a right spelling plays block then broken and shows the snowman', async () => {
    const s = setup(['spell']);
    await tick();
    const id = s.session.current!.itemId;
    expect(document.querySelector('.snow-pane--build')!.hasAttribute('hidden')).toBe(true);
    expect(synth.chord).not.toHaveBeenCalled();
    const [x, y] = upperLetters(snowItem(id).root).split('');
    pad(x!);
    expect(s.session.results).toHaveLength(0); // one answer, after the second letter
    expect(synth.chord).not.toHaveBeenCalled();
    pad(y!);
    expect(s.session.results[0]!.outcome).toBe('correct');
    expect(synth.chord).toHaveBeenCalledTimes(1);
    expect(synth.note).toHaveBeenCalledTimes(3);
    expect(document.querySelector('.snow-reveal svg')).not.toBeNull();
    expect(document.querySelector('.snow-face')).not.toBeNull();
    expect(cont()).toBeNull();
  });

  it('a wrong spelling plays the chord once, shows the letter walk, and waits', async () => {
    const s = setup(['spell']);
    await tick();
    const right = upperLetters(snowItem(s.session.current!.itemId).root);
    pad(right[0] === 'C' ? 'D' : 'C');
    pad(right[1] === 'A' ? 'B' : 'A');
    expect(s.session.results[0]!.outcome).toBe('wrong');
    expect(synth.chord).toHaveBeenCalledTimes(1);
    expect(synth.note).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10_000);
    expect(cont()).not.toBeNull();
    expect(document.querySelector('.hint')!.textContent).toContain('Skip a letter');
    expect(document.querySelectorAll('.lm-walk li')).toHaveLength(5);
    expect(document.querySelector('.snow-face')).toBeNull();
  });

  it('a first slot can be cleared before the second letter', async () => {
    const s = setup(['spell']);
    await tick();
    pad('A');
    expect(document.querySelector('.snow-slot')!.textContent).toBe('A');
    document.querySelector<HTMLButtonElement>('.snow-slot')!.click();
    expect(document.querySelector('.snow-slot')!.textContent).toBe('?');
    expect(s.session.results).toHaveLength(0);
  });

  it('keyboard: letters fill, Backspace clears, ? is I do not know', async () => {
    const s = setup(['spell']);
    await tick();
    s.shell.onKey(new KeyboardEvent('keydown', { key: 'a' }));
    expect(document.querySelector('.snow-slot')!.textContent).toBe('A');
    s.shell.onKey(new KeyboardEvent('keydown', { key: 'Backspace' }));
    expect(document.querySelector('.snow-slot')!.textContent).toBe('?');
    s.shell.onKey(new KeyboardEvent('keydown', { key: '?' }));
    expect(s.session.results[0]!.outcome).toBe('idk');
  });
});

describe('build lane', () => {
  /** Keyboard-drive the staff: arrows to a position, Enter. */
  function place(pos: number) {
    const slider = document.querySelector<HTMLElement>('.staff-input__slider')!;
    const press = (k: string) => slider.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    press('ArrowUp'); // the ghost appears on the middle line (4)
    let cur = 4;
    while (cur < pos) {
      press('ArrowUp');
      cur++;
    }
    while (cur > pos) {
      press('ArrowDown');
      cur--;
    }
    press('Enter');
  }

  it('shows the root ball only, stays silent, and a right stack is correct', async () => {
    const s = setup(['treble']);
    await tick();
    const item = snowItem(s.session.current!.itemId);
    expect(document.querySelectorAll('[data-fixed]')).toHaveLength(1);
    expect(document.querySelectorAll('g[data-placed]')).toHaveLength(0);
    expect(synth.chord).not.toHaveBeenCalled();
    const [a, b] = targetPositions('treble', item.root);
    place(a);
    expect(s.session.results).toHaveLength(0);
    place(b);
    expect(s.session.results[0]!.outcome).toBe('correct');
    expect(document.querySelectorAll('[data-mark=right]')).toHaveLength(2);
    expect(synth.chord).toHaveBeenCalledTimes(1);
  });

  it('a wrong build reveals the right notes beside the attempt and waits', async () => {
    const s = setup(['bass']);
    await tick();
    const item = snowItem(s.session.current!.itemId);
    const [a, b] = targetPositions('bass', item.root);
    place(a - 1);
    place(b - 1);
    expect(s.session.results[0]!.outcome).toBe('wrong');
    expect(document.querySelectorAll('[data-mark=wrong]')).toHaveLength(2);
    expect(document.querySelectorAll('[data-reveal]')).toHaveLength(2);
    expect(synth.note).not.toHaveBeenCalled();
    expect(cont()).not.toBeNull();
  });

  it('? shows the answer', async () => {
    const s = setup(['treble']);
    await tick();
    document.querySelector<HTMLButtonElement>('.snow-pane--build [data-answer="?"]')!.click();
    expect(s.session.results[0]!.outcome).toBe('idk');
    expect(document.querySelectorAll('[data-reveal]')).toHaveLength(2);
  });
});

describe('registration and map', () => {
  it('is on the home screen under Alphabet & theory with a short blurb', () => {
    expect(snowmanMode.group).toBe('alphabet');
    expect(snowmanMode.blurb.split(' ').length).toBeLessThanOrEqual(8);
    expect(snowmanMode.core.tag).toBe(9);
    expect(snowmanMode.groups(['bass'])).toEqual(['spell', 'bass']);
  });

  it('the map shows spelling plus the chosen clef', () => {
    expect(renderSnowMap(snowEngine.newStudent(), T0, { lanes: ['treble'] }).querySelectorAll('.lm-row')).toHaveLength(2);
    expect(renderSnowMap(snowEngine.newStudent(), T0).querySelectorAll('.lm-row')).toHaveLength(3);
  });
});
