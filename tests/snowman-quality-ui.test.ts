// @vitest-environment jsdom
// Snowman Chords, major and minor (#46): the play screen for "Make D major" (spell it) and "Which chords are major?" (hear it).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Synth } from '../src/audio/synth';
import { startSession } from '../src/core/session';
import { SNOWMAN, SNOWMAN_MODE, chordMidis, patternQualities, snowEngine, snowItem, splitNames } from '../src/core/snowman';
import { h } from '../src/ui/dom';
import { renderSnowMap, snowmanMode, snowmanPlay } from '../src/ui/snowman';
import { T0 } from './helpers';

const synth = { note: vi.fn(), chord: vi.fn(), stopAll: vi.fn() } as unknown as Synth;
const tick = () => Promise.resolve();
const cont = () => document.querySelector<HTMLButtonElement>('[data-testid=continue]');

function setup(groups: string[], only?: string) {
  const session = startSession(groups, 5, SNOWMAN_MODE);
  const state = snowEngine.newStudent();
  // `only`: that one item is open and nothing else (to meet a later chord at once).
  if (only) for (const i of SNOWMAN.items) state.items[i.id]!.unlocked = i.id === only;
  const host = {
    session,
    state,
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
const click = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!.click();
/** One note on the pad: the modifier first (as a kid does), then the letter. */
function note(name: string) {
  const [letter, acc] = [name[0]!, name[1]];
  if (acc) click(`[data-modifier="${acc === '#' ? 'sharp' : 'flat'}"]`);
  click(`.apad .pad [data-answer="${letter}"]`);
}
const typeNote = (answer: string) => splitNames(answer)!.forEach(note);

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
  for (const f of [synth.note, synth.chord, synth.stopAll]) vi.mocked(f).mockClear();
});
afterEach(() => vi.useRealTimers());

describe('chord pairs: two chords on screen, four notes, fix either', () => {
  const PAIR = 'snow:pair:Bb:major+A:minor';
  it('shows both chords at once; nothing sounds before the answer; the first empty slot is marked', async () => {
    setup(['pair'], PAIR);
    await tick();
    expect(document.querySelector('.snow-question')!.textContent).toContain('B♭ major and A minor');
    expect(document.querySelectorAll('.snow-pairchord')).toHaveLength(2);
    expect(document.querySelectorAll('.snow-pair .snow-slot')).toHaveLength(4);
    expect(document.querySelectorAll('.snow-pair .snow-root')[0]!.textContent).toBe('B♭');
    expect(document.querySelectorAll('.snow-pair .snow-root')[1]!.textContent).toBe('A');
    expect(document.querySelectorAll('.snow-pair .snow-slot.is-current')).toHaveLength(1);
    expect(document.querySelectorAll('.apad [data-modifier]')).toHaveLength(2);
    expect(synth.chord).not.toHaveBeenCalled();
  });

  it('four notes in order answer once; right is correct, both chords are played in turn, the staff shows both', async () => {
    const s = setup(['pair'], PAIR);
    await tick();
    for (const n of ['D', 'F', 'C']) note(n);
    expect(s.session.results).toHaveLength(0);
    note('E');
    expect(s.session.results[0]!.outcome).toBe('correct');
    expect(synth.chord).toHaveBeenCalledTimes(2);
    expect(vi.mocked(synth.chord).mock.calls[0]![0]).toEqual(chordMidis('Bb', 'major'));
    expect(vi.mocked(synth.chord).mock.calls[1]![0]).toEqual(chordMidis('A', 'minor'));
    expect(document.querySelector('.snow-reveal svg')).not.toBeNull();
  });

  it('a note can be fixed in either chord before the answer: tap its slot, then enter the right one', async () => {
    const s = setup(['pair'], PAIR);
    await tick();
    note('Db'); // wrong third for B-flat major
    note('F');
    note('C');
    const slots = document.querySelectorAll<HTMLButtonElement>('.snow-pair .snow-slot');
    slots[0]!.click(); // fix the first chord's third
    expect(slots[0]!.textContent).toBe('?');
    expect(slots[1]!.textContent).toBe('F'); // the others stay
    expect(slots[2]!.textContent).toBe('C');
    note('D'); // fills the first empty slot
    expect(s.session.results).toHaveLength(0);
    note('E');
    expect(s.session.results[0]!.outcome).toBe('correct');
  });

  it('a wrong pair says which chord was right and spells the other; "?" is honest', async () => {
    const s = setup(['pair'], PAIR);
    await tick();
    for (const n of ['D', 'F', 'C', 'Eb']) note(n);
    expect(s.session.results[0]!.outcome).toBe('wrong');
    const hint = document.querySelector('.hint')!.textContent!;
    expect(hint).toContain('B♭ major was right');
    expect(hint).toContain('A minor is A-C-E');
    document.querySelector<HTMLButtonElement>('[data-testid=continue]')!.click();
    click('.apad [data-answer="?"]');
    expect(s.session.results[1]!.outcome).toBe('idk');
    expect(document.querySelector('.hint')!.textContent).toContain('B♭ major is B♭-D-F');
  });

  it('the map shows a Chord pairs row once practiced, one numbered square per pair', () => {
    const state = snowEngine.newStudent();
    state.items[PAIR]!.n = 2;
    const map = renderSnowMap(state, T0);
    expect(map.querySelectorAll('[data-item^="snow:pair"]')).toHaveLength(12);
    expect(map.textContent).toContain('Chord pairs');
    expect(map.querySelector(`[data-item="${PAIR}"]`)!.getAttribute('aria-label')).toContain('B♭ major and A minor');
  });
});

describe('quality lane: Make D major', () => {
  it('shows the root and the quality, the pad has sharp and flat, and nothing sounds before the answer', async () => {
    const s = setup(['quality']);
    await tick();
    const item = snowItem(s.session.current!.itemId);
    expect(document.querySelector('.snow-question')!.textContent).toContain(`${item.root} ${item.quality}`);
    expect(document.querySelectorAll('.apad [data-modifier]')).toHaveLength(2);
    expect(document.querySelectorAll('.pad [data-answer]:not([data-answer="?"])')).toHaveLength(7); // only the pad in use is in the page
    expect(document.querySelector('.snow-chords')).toBeNull();
    expect(synth.chord).not.toHaveBeenCalled();
  });

  it('a right spelling with its sharps and flats is correct; the slots show real symbols; one answer after the second note', async () => {
    const s = setup(['quality']);
    await tick();
    const item = snowItem(s.session.current!.itemId);
    const answer = snowEngine.answerOf(item.id);
    const [a, b] = splitNames(answer)!;
    note(a);
    expect(s.session.results).toHaveLength(0);
    expect(document.querySelector('.snow-slot')!.textContent).toBe(a.replace('#', '♯').replace(/(?<=[A-G])b/, '♭'));
    note(b);
    expect(s.session.results[0]!.outcome).toBe('correct');
    expect(synth.chord).toHaveBeenCalledTimes(1);
    expect(synth.note).toHaveBeenCalledTimes(3);
    expect(document.querySelector('.snow-reveal svg')).not.toBeNull();
  });

  it('the same key under another name is wrong, gently: it says they are the same key and names the letters', async () => {
    const s = setup(['quality']);
    // Find an item whose third needs an accidental and spell it the other way (F# as Gb).
    await tick();
    let item = snowItem(s.session.current!.itemId);
    for (let i = 0; i < 40 && !/[#b]/.test(snowEngine.answerOf(item.id)[1] ?? ''); i++) {
      click('.apad [data-answer="?"]');
      click('[data-testid=continue]');
      item = snowItem(s.session.current!.itemId);
    }
    const [third, fifth] = splitNames(snowEngine.answerOf(item.id))!;
    expect(third).toMatch(/[#b]/);
    const SAME_KEY: Record<string, string> = { 'F#': 'Gb', 'C#': 'Db', 'G#': 'Ab', 'D#': 'Eb', Bb: 'A#', Eb: 'D#', Ab: 'G#' };
    note(SAME_KEY[third]!);
    note(fifth);
    const last = s.session.results.at(-1)!;
    expect(last.outcome).toBe('wrong');
    expect(document.querySelector('.hint')!.textContent).toContain('names must follow the letters');
    expect(document.querySelector('.hint')!.textContent).toContain('Minor\'s middle is one key lower');
  });

  it('a wrong spelling plays the kid\'s chord and then the right one, never the funny way round', async () => {
    const s = setup(['quality']);
    await tick();
    const item = snowItem(s.session.current!.itemId);
    const right = snowEngine.answerOf(item.id);
    // Wrong on purpose: the top note one letter off.
    note(splitNames(right)![0]);
    note(splitNames(right)![1] === 'C' ? 'D' : 'C');
    expect(s.session.results[0]!.outcome).toBe('wrong');
    expect(synth.chord).toHaveBeenCalledTimes(2);
    const [kids, correct] = vi.mocked(synth.chord).mock.calls;
    expect(correct![0]).toEqual(chordMidis(item.root, item.quality!));
    expect(kids![0]).not.toEqual(correct![0]);
    expect(synth.note).not.toHaveBeenCalled();
    expect(cont()).not.toBeNull();
  });

  it('? shows the answer and plays the right chord once', async () => {
    const s = setup(['quality']);
    await tick();
    click('.apad [data-answer="?"]');
    expect(s.session.results[0]!.outcome).toBe('idk');
    expect(synth.chord).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.hint')!.textContent).toContain('is');
  });

  it('keyboard: # arms a sharp, letters spell, Backspace clears, ? is I do not know', async () => {
    const s = setup(['quality']);
    await tick();
    s.shell.onKey(new KeyboardEvent('keydown', { key: '#' }));
    s.shell.onKey(new KeyboardEvent('keydown', { key: 'f' }));
    expect(document.querySelector('.snow-slot')!.textContent).toBe('F♯');
    s.shell.onKey(new KeyboardEvent('keydown', { key: 'Backspace' }));
    expect(document.querySelector('.snow-slot')!.textContent).toBe('?');
    s.shell.onKey(new KeyboardEvent('keydown', { key: '?' }));
    expect(s.session.results[0]!.outcome).toBe('idk');
  });

  it('a first note can be cleared before the second', async () => {
    const s = setup(['quality']);
    await tick();
    note('F#');
    document.querySelector<HTMLButtonElement>('.snow-slot')!.click();
    expect(document.querySelector('.snow-slot')!.textContent).toBe('?');
    expect(s.session.results).toHaveLength(0);
  });

  it('typing the whole answer works end to end', async () => {
    const s = setup(['quality']);
    await tick();
    typeNote(snowEngine.answerOf(s.session.current!.itemId));
    expect(s.session.results[0]!.outcome).toBe('correct');
  });
});

describe('hear lane: which chords are major?', () => {
  it('plays the three chords when the question opens, from three named roots; Major and Minor answer one chord each', async () => {
    const s = setup(['hear']);
    await tick();
    expect(synth.chord).toHaveBeenCalledTimes(3);
    const roots = [...document.querySelectorAll('.snow-chord__root')].map((e) => e.textContent!.trim()[0]!);
    expect(new Set(roots).size).toBe(3);
    const item = snowItem(s.session.current!.itemId);
    const qs = patternQualities(item.pattern!);
    // What played is what the item says, from the named roots: relative pitch, the root is never asked.
    vi.mocked(synth.chord).mock.calls.forEach((call, i) => expect(call[0]).toEqual(chordMidis(roots[i] as 'C', qs[i]!)));
    for (const c of item.pattern!) click(c === 'M' ? '[data-testid=hear-major]' : '[data-testid=hear-minor]');
    expect(s.session.results[0]!.outcome).toBe('correct');
    expect([...document.querySelectorAll('.snow-chord.is-right')]).toHaveLength(3);
  });

  it('a wrong pattern marks the chords that were wrong, says what they were, and waits', async () => {
    const s = setup(['hear']);
    await tick();
    const item = snowItem(s.session.current!.itemId);
    const wrong = [...item.pattern!].map((c, i) => (i === 0 ? (c === 'M' ? 'm' : 'M') : c));
    for (const c of wrong) click(c === 'M' ? '[data-testid=hear-major]' : '[data-testid=hear-minor]');
    expect(s.session.results[0]!.outcome).toBe('wrong');
    expect(document.querySelectorAll('.snow-chord.is-wrong')).toHaveLength(1);
    expect(document.querySelectorAll('.snow-chord.is-right')).toHaveLength(2);
    expect(document.querySelector('.hint')!.textContent).toContain('One chord was different');
    expect(cont()).not.toBeNull();
    // Every card now says what its chord was, in words, not only by colour.
    expect([...document.querySelectorAll('.snow-chord__note')].every((e) => /major|minor/.test(e.textContent!))).toBe(true);
  });

  it('one chord can be tapped to hear again; undo and the keys 1 and 2 work; ? shows the answer', async () => {
    const s = setup(['hear']);
    await tick();
    vi.mocked(synth.chord).mockClear();
    click('[data-chord="2"]');
    expect(synth.chord).toHaveBeenCalledTimes(1);
    click('[data-testid=hear-major]');
    expect(document.querySelectorAll('.snow-chord__say')[0]!.textContent).toBe('Major');
    click('.snow-undo');
    expect(document.querySelectorAll('.snow-chord__say')[0]!.textContent).toBe('');
    s.shell.onKey(new KeyboardEvent('keydown', { key: '2' }));
    expect(document.querySelectorAll('.snow-chord__say')[0]!.textContent).toBe('Minor');
    s.shell.onKey(new KeyboardEvent('keydown', { key: 'Backspace' }));
    expect(document.querySelectorAll('.snow-chord__say')[0]!.textContent).toBe('');
    s.shell.onKey(new KeyboardEvent('keydown', { key: '?' }));
    expect(s.session.results[0]!.outcome).toBe('idk');
  });

  it('a masher on one button never answers right: all-major and all-minor are in no item (three chords)', async () => {
    const s = setup(['hear']);
    await tick();
    for (let i = 0; i < 3; i++) click('[data-testid=hear-major]');
    expect(s.session.results[0]!.outcome).toBe('wrong');
  });
});

describe('the map and the mode', () => {
  it('shows the major/minor rows only once practiced (or asked for)', () => {
    const state = snowEngine.newStudent();
    expect(renderSnowMap(state, T0).querySelectorAll('.lm-row')).toHaveLength(3);
    state.items['snow:quality:C:major']!.n = 2;
    const map = renderSnowMap(state, T0);
    expect(map.querySelectorAll('.lm-row')).toHaveLength(4);
    expect(map.querySelectorAll('[data-item^="snow:quality"]')).toHaveLength(14);
    expect(map.querySelector('[data-item="snow:quality:C:minor"]')!.textContent).toBe('Cm');
    expect(renderSnowMap(state, T0, { lanes: ['spell', 'treble', 'hear'] }).querySelectorAll('.lm-row')).toHaveLength(3);
    // The hear rows say a set number, never the pattern.
    const hear = renderSnowMap(state, T0, { lanes: ['hear'] });
    expect(hear.querySelector('.lm-cell')!.getAttribute('aria-label')).not.toMatch(/major|minor/);
  });

  it('offers the quality lanes through the mode only when the learner state says the spelling lane is solid', () => {
    const fresh = snowEngine.newStudent();
    const solid = snowEngine.newStudent();
    for (const i of ['C', 'G', 'F', 'A', 'D', 'E', 'B']) Object.assign(solid.items[`snow:spell:${i}`]!, { best: 1 });
    expect(snowmanMode.groups(['treble'], { snow: fresh } as never)).toEqual(['spell', 'treble']);
    expect(snowmanMode.groups(['treble'], { snow: solid } as never)).toEqual(['spell', 'treble', 'quality', 'hear']);
  });
});
