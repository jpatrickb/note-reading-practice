// @vitest-environment jsdom
// Black keys in Note Catcher and Find All (#36): sharps and flats appended after the naturals, gated on the
// naturals being silver, graded by the engine (the keyboard has no spelling: a black key is judged by pitch),
// and the play screens: a black key is a real answer only once the kid has reached accidentals.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Synth } from '../src/audio/synth';
import { type StudentState, level } from '../src/core/engine';
import {
  FIND_ALL,
  FIND_ALL_MODE,
  answerFor,
  blackKeysLive as findLive,
  findEngine,
  findGroups,
  findItem,
  keyNameOf,
  keysOf,
  landmarkOf,
  nameOf,
  promptText,
  sameKeyLine,
} from '../src/core/findAll';
import {
  CATCHER_LESSONS,
  NOTE_CATCHER,
  NOTE_CATCHER_MODE,
  blackKeysLive as catchLive,
  catchItem,
  catcherEngine,
  classifyMiss,
  diagnoseCatcher,
  missText,
  naturalsSolid,
  sameKeyNote,
  whereIs,
} from '../src/core/noteCatcher';
import { parseNote } from '../src/core/music';
import { startSession } from '../src/core/session';
import { h } from '../src/ui/dom';
import { BLACK_TIP, ZONE_TIP, findAllPlay } from '../src/ui/findAll';
import { noteCatcherPlay } from '../src/ui/noteCatcher';
import { BLACK_KEY_TIP } from '../src/core/noteCatcher';
import { pianoKeys } from '../src/ui/piano';
import { T0 } from './helpers';
import { honestLearner, simulate } from './sim';

const silverAll = (state: StudentState, ids: readonly string[]) => {
  for (const id of ids) Object.assign(state.items[id]!, { unlocked: true, best: 1, n: 6, c: 6, m: 6, s: 1000, last: T0 });
};
const naturalIds = (clef: string) => NOTE_CATCHER.groups[clef]!.filter((i) => !i.note.acc).map((i) => i.id);

// ───────────────────────── Note Catcher: the core ─────────────────────────

describe('Note Catcher: sharps and flats after the naturals', () => {
  it('appends six per clef, sharps and flats alternating, different letters, after every natural', () => {
    for (const clef of ['treble', 'bass']) {
      const lane = NOTE_CATCHER.groups[clef]!;
      const acc = lane.filter((i) => i.note.acc);
      expect(acc.map((i) => i.note.acc)).toEqual([1, -1, 1, -1, 1, -1]);
      expect(new Set(acc.map((i) => i.note.letter)).size).toBe(6);
      expect(lane.slice(-6)).toEqual(acc); // all after the naturals
    }
  });

  it('opens a sharp or flat only when every natural of that clef is silver (the other clef does not matter)', () => {
    const state = catcherEngine.newStudent();
    expect(catcherEngine.set.canUnlock!(catchItem('catch:treble:F#4'), state)).toBe(false);
    const ids = naturalIds('treble');
    silverAll(state, ids.slice(1));
    expect(naturalsSolid(state, 'treble')).toBe(false); // one still not silver
    silverAll(state, ids);
    expect(naturalsSolid(state, 'treble')).toBe(true);
    expect(catcherEngine.set.canUnlock!(catchItem('catch:treble:F#4'), state)).toBe(true);
    expect(catcherEngine.set.canUnlock!(catchItem('catch:bass:F#3'), state)).toBe(false);
  });

  it('opens F#4 in the lane right after the last natural turns silver, and the next one only after F#4 itself', () => {
    const state = catcherEngine.newStudent();
    const ids = naturalIds('treble');
    silverAll(state, ids);
    expect(catcherEngine.maybeUnlock(state, 'treble', T0)).toBe('catch:treble:F#4');
    expect(state.items['catch:treble:Bb4']!.unlocked).toBe(false);
  });

  it('is graded by pitch: the key a kid taps is its sharp spelling, so A#4 is right for B♭4', () => {
    const bb = 'catch:treble:Bb4';
    expect(catcherEngine.grade(bb, 'A#4')).toBe('correct');
    expect(catcherEngine.grade(bb, 'Bb4')).toBe('correct');
    expect(catcherEngine.grade(bb, 'B4')).toBe('wrong');
    expect(catcherEngine.grade(bb, 'A4')).toBe('wrong');
    expect(catcherEngine.grade(bb, 'A#5')).toBe('wrong');
    expect(catcherEngine.grade(bb, 'garbage')).toBe('wrong'); // fails closed, never throws
    expect(catcherEngine.grade(bb, null)).toBe('idk');
    expect(catcherEngine.grade('catch:treble:G4', 'F#4')).toBe('wrong');
  });

  it('placement never asks or places onto sharps and flats', () => {
    for (const i of NOTE_CATCHER.items) expect(NOTE_CATCHER.placeable!(i), i.id).toBe(!i.note.acc);
  });

  it('an honest learner reaches the sharps and flats, and earns silver on them, within a reasonable run', () => {
    const r = simulate({ mode: NOTE_CATCHER_MODE, groups: ['treble', 'bass'], policy: honestLearner({ learnAfter: 1, answerSpace: pianoKeys('C2', 'C6').map((k) => k.id) }), sessions: 40, seed: 3 });
    const opened = (id: string) => r.state.items[id]!.unlocked;
    expect(opened('catch:treble:F#4')).toBe(true);
    expect(opened('catch:bass:F#3')).toBe(true);
    // And it opened only after every natural of its clef was silver.
    const at = r.openedBy.get('catch:treble:F#4')!;
    expect(at).toBeGreaterThan(Math.max(...naturalIds('treble').map((id) => r.openedBy.get(id)!)) - 1);
    expect(level(r.state.items['catch:treble:F#4']!)).not.toBe('locked');
  });
});

describe('Note Catcher: when a black key is a real answer', () => {
  it('only on a sharp or flat question, whatever the learner has reached', () => {
    expect(catchLive(catchItem('catch:treble:G4'))).toBe(false);
    expect(catchLive(catchItem('catch:bass:F3'))).toBe(false);
    expect(catchLive(catchItem('catch:treble:Bb4'))).toBe(true);
  });
});

describe('Note Catcher: why a key was wrong, kindly', () => {
  const bb4 = catchItem('catch:treble:Bb4');
  const fs4 = catchItem('catch:treble:F#4');
  it('classifies', () => {
    expect(classifyMiss(bb4, 'B4')).toMatchObject({ kind: 'natural' });
    expect(classifyMiss(fs4, 'F4')).toMatchObject({ kind: 'natural' });
    expect(classifyMiss(fs4, 'F#5')).toEqual({ kind: 'octave', octaves: 1 });
    expect(classifyMiss(bb4, 'A#3')).toEqual({ kind: 'octave', octaves: -1 });
    expect(classifyMiss(fs4, 'G#4')).toMatchObject({ kind: 'other' });
    expect(classifyMiss(fs4, 'A4')).toMatchObject({ kind: 'other' });
    // A natural question: a black key is its own kind of miss.
    expect(classifyMiss(catchItem('catch:treble:G4'), 'G#4')).toEqual({ kind: 'black' });
  });

  it('says where a black key is, and explains the sign when it was ignored', () => {
    expect(whereIs(parseNote('Bb4'))).toBe('the black key just left of the B that is 6 white keys above middle C');
    expect(whereIs(parseNote('F#4'))).toBe('the black key just right of the F that is 3 white keys above middle C');
    expect(missText(fs4, 'F4')).toContain("That's F, the white key. Look left of the note: the ♯ raises it to a black key.");
    expect(missText(bb4, 'B4')).toContain('the ♭ lowers it');
    expect(missText(fs4, 'F#5')).toContain("That's the right black key, but one octave too high.");
    expect(missText(fs4, 'G#4')).toContain("That's G♯ (also called A♭). This note is F♯.");
  });

  it('teaches enharmonics kindly: one key, two names', () => {
    expect(sameKeyNote(parseNote('Bb4'))).toBe('B♭ and A♯ are the same key: one key, two names.');
    expect(sameKeyNote(parseNote('F#4'))).toBe('F♯ and G♭ are the same key: one key, two names.');
    expect(sameKeyNote(parseNote('G4'))).toBeNull();
    // Even a wrong black key points out that the staff's spelling names the key the kid should find.
    expect(missText(bb4, 'G#4')).toContain('B♭ and A♯ are the same key');
  });

  it('each lesson has its own cooldown: an octave lesson on cooldown does not hide a due accidental lesson', () => {
    const state = catcherEngine.newStudent();
    for (let i = 0; i < 3; i++) state.recentErrors.push({ itemId: 'catch:treble:G4', answer: 'G5', at: T0 });
    for (let i = 0; i < 3; i++) state.recentErrors.push({ itemId: 'catch:treble:F#4', answer: 'F4', at: T0 });
    state.lessonsSeen.octave = T0; // just shown
    expect(diagnoseCatcher(state, T0 + 60_000)).toBe('accidental');
    expect(diagnoseCatcher(state, T0 + 120_000)).toBeNull(); // both cooling down
    expect(diagnoseCatcher(state, T0 + 31 * 60_000)).toBe('octave'); // octave is due again first
  });

  it('a kid who keeps ignoring the sign gets one kind lesson, then a cooldown', () => {
    const state = catcherEngine.newStudent();
    for (let i = 0; i < 3; i++) state.recentErrors.push({ itemId: 'catch:treble:F#4', answer: 'F4', at: T0 });
    expect(diagnoseCatcher(state, T0)).toBe('accidental');
    expect(CATCHER_LESSONS.accidental.body.join(' ')).toMatch(/♯.*♭/);
    expect(diagnoseCatcher(state, T0 + 60_000)).toBeNull();
  });
});

// ───────────────────────── Find All: the core ─────────────────────────

describe('Find All: sharps and flats', () => {
  it('appends six sharps and flats to each stage after the seven letters', () => {
    for (const lane of ['near', 'keys']) {
      const items = FIND_ALL.groups[lane]!;
      expect(items.slice(-6).map((i) => nameOf(i))).toEqual(['F♯', 'B♭', 'C♯', 'E♭', 'G♯', 'A♭']);
      expect(items.slice(0, 7).every((i) => !i.acc)).toBe(true);
    }
  });

  it('the keys are every black key of that pitch: both spellings name the same keys', () => {
    expect(keysOf(findItem('find:2oct:F#'))).toEqual(['F#3', 'F#4']);
    expect(keysOf(findItem('find:F#'))).toEqual(['F#2', 'F#3', 'F#4', 'F#5']);
    expect(keysOf(findItem('find:Bb'))).toEqual(['A#2', 'A#3', 'A#4', 'A#5']);
    expect(keysOf(findItem('find:2oct:Bb'))).toEqual(['A#3', 'A#4']);
    // The piano really has them, and they are black.
    const black = new Set(pianoKeys('C2', 'C6').filter((k) => k.black).map((k) => k.id));
    for (const i of FIND_ALL.items.filter((x) => x.acc)) for (const k of keysOf(i)) expect(black.has(k), k).toBe(true);
    // White-key items keep exactly their old keys.
    expect(keysOf(findItem('find:G'))).toEqual(['G2', 'G3', 'G4', 'G5']);
  });

  it('is graded through the engine: all found is right, any wrong key (white or black) is wrong', () => {
    const f = findItem('find:2oct:F#');
    expect(findEngine.isCorrect(f.id, answerFor(f, null))).toBe(true);
    for (const wrong of ['F3', 'G3', 'G#3', 'A#3', 'C#4']) expect(findEngine.isCorrect(f.id, answerFor(f, wrong)), wrong).toBe(false);
    expect(answerFor(f, 'G#3')).toBe('G#');
    // A natural question answered with a black key is wrong too, and never equals its own answer.
    const g = findItem('find:G');
    expect(answerFor(g, 'F#3')).toBe('F#');
    expect(findEngine.isCorrect(g.id, answerFor(g, 'F#3'))).toBe(false);
  });

  it('gates: a stage opens its sharps and flats only when its seven letters are silver; far also needs near', () => {
    const state = findEngine.newStudent();
    const near = FIND_ALL.groups.near!;
    const far = FIND_ALL.groups.keys!;
    const can = (id: string) => FIND_ALL.canUnlock!(findItem(id), state);
    expect(can('find:2oct:F#')).toBe(false);
    silverAll(state, near.slice(0, 6).map((i) => i.id));
    expect(can('find:2oct:F#')).toBe(false);
    silverAll(state, near.slice(0, 7).map((i) => i.id));
    expect(can('find:2oct:F#')).toBe(true);
    // Stage 2's letters are not silver yet, and so are its sharps and flats.
    expect(can('find:F#')).toBe(false);
    silverAll(state, far.slice(0, 7).map((i) => i.id));
    expect(can('find:F#')).toBe(false); // near F# is not silver yet
    silverAll(state, ['find:2oct:F#']);
    expect(can('find:F#')).toBe(true);
    expect(can('find:Bb')).toBe(false); // near Bb is not
  });

  it('stage 2 opens on the seven letters, not on the sharps and flats', () => {
    const state = findEngine.newStudent();
    silverAll(state, FIND_ALL.groups.near!.slice(0, 7).map((i) => i.id));
    expect(findGroups(state)).toEqual(['near', 'keys']);
  });

  it('a black key is a real answer only for sharp/flat questions', () => {
    expect(findLive(findItem('find:2oct:G'))).toBe(false);
    expect(findLive(findItem('find:G'))).toBe(false);
    expect(findLive(findItem('find:2oct:F#'))).toBe(true);
    expect(findLive(findItem('find:Bb'))).toBe(true);
  });

  it('words and hints: prompt with the symbol, the other name of the same keys, a black-key landmark', () => {
    const fs = findItem('find:2oct:F#');
    expect(promptText(fs)).toBe('Find all the F♯s!');
    expect(promptText(findItem('find:Bb'))).toBe('Find all the B♭s!');
    expect(sameKeyLine(findItem('find:Bb'))).toBe('B♭ and A♯ are the same keys: one key, two names.');
    expect(sameKeyLine(fs)).toBe('F♯ and G♭ are the same keys: one key, two names.');
    expect(sameKeyLine(findItem('find:G'))).toBeNull();
    expect(landmarkOf(fs)).toMatch(/first black key in each group of three/);
    expect(landmarkOf(findItem('find:Bb'))).toMatch(/last black key in each group of three/);
    expect(keyNameOf('G#')).toBe('G♯ (also called A♭)');
    expect(keyNameOf('D')).toBe('D');
  });
});

// ───────────────────────── the play screens ─────────────────────────

const synth = { note: vi.fn() } as unknown as Synth;
const tick = () => Promise.resolve();
const keyEl = (note: string) => document.querySelector<HTMLButtonElement>(`.piano [data-note="${note}"]`)!;
const press = (note: string) => keyEl(note).dispatchEvent(new MouseEvent('click', { bubbles: true }));
const tip = () => document.querySelector('[data-testid=catcher-tip]')!.textContent;
const lead = () => document.querySelector('.hint__lead')?.textContent ?? '';

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
  (synth.note as ReturnType<typeof vi.fn>).mockClear();
  Object.defineProperty(window, 'innerWidth', { value: 1180, configurable: true });
});
afterEach(() => vi.useRealTimers());

/** A Note Catcher screen whose only open item is `only`, with the treble naturals silver (or not). */
function catcher(only: string, naturalsSilver: boolean) {
  const state = catcherEngine.newStudent();
  for (const it of Object.values(state.items)) it.unlocked = false;
  if (naturalsSilver) for (const id of naturalIds('treble')) Object.assign(state.items[id]!, { best: 1, n: 6, c: 6 });
  state.items[only]!.unlocked = true;
  const session = startSession(['treble'], 3, NOTE_CATCHER_MODE);
  const host = { session, state, now: () => T0, save: vi.fn(), announce: vi.fn(), muteButton: () => h('button', {}, 'm'), quit: vi.fn(), finish: vi.fn(), stopSound: vi.fn() };
  document.body.append(noteCatcherPlay(host, synth).render());
  return { session, host };
}

describe('the Note Catcher screen with black keys', () => {
  it('before the kid reaches accidentals a black key is still only a tip, and the hit areas are the old ones', async () => {
    const s = catcher('catch:treble:G4', false);
    await tick();
    expect(document.querySelector('.piano--big-black')).toBeNull();
    press('F#4');
    expect(tip()).toBe(BLACK_KEY_TIP);
    expect(s.session.results).toHaveLength(0);
  });

  it('even once the clef has reached accidentals, a black key on a white-key question is a tip, never a miss, however often it is tapped', async () => {
    const s = catcher('catch:treble:G4', true);
    await tick();
    expect(document.querySelector('.piano--big-black')).toBeNull(); // a wide black key would steal taps meant for white keys
    for (let i = 0; i < 4; i++) {
      press('F#4');
      expect(tip()).toBe(BLACK_KEY_TIP);
    }
    expect(s.session.results).toHaveLength(0);
    expect(keyEl('F#4').dataset.mark).toBeUndefined();
    press('G4');
    expect(s.session.results[0]!.outcome).toBe('correct');
  });

  it('a flat question is answered with the sharp-spelled key: A#4 is B♭4, and the staff names it B♭ afterwards', async () => {
    const s = catcher('catch:treble:Bb4', true);
    await tick();
    expect(document.querySelector('.staff__label')).toBeNull(); // no name on the staff while asking
    press('A#4');
    expect(s.session.results[0]!.outcome).toBe('correct');
    expect(keyEl('A#4').dataset.mark).toBe('right');
    expect(synth.note).toHaveBeenCalledTimes(1); // only the pressed key sounds; nothing sounded on ask
  });

  it('asking gives nothing away: positional aria on every key including black ones, nothing sounding, no labels', async () => {
    catcher('catch:treble:F#4', true);
    await tick();
    expect(document.querySelector('.piano--big-black')).not.toBeNull(); // the answer is a black key: 44px hit areas
    const piano = document.querySelector('.piano')!;
    for (const b of piano.querySelectorAll('.piano__key')) {
      expect(b.getAttribute('aria-label'), b.outerHTML).toMatch(/^(Piano key \d+ of \d+(, middle C)?|Black key after white key \d+)$/);
    }
    expect(piano.querySelectorAll('.piano__label')).toHaveLength(0);
    expect(piano.querySelectorAll('[data-mark]')).toHaveLength(0);
    expect(synth.note).not.toHaveBeenCalled();
  });

  it('the plain white key of a sharp is wrong, with the sign explained; "?" teaches the black key and its other name', async () => {
    const s = catcher('catch:treble:F#4', true);
    await tick();
    press('F4');
    expect(s.session.results[0]!.outcome).toBe('wrong');
    expect(lead()).toContain('Look left of the note: the ♯ raises it to a black key.');
    expect(keyEl('F#4').dataset.mark).toBe('target');
    expect(keyEl('F#4').getAttribute('aria-label')).toMatch(/^F sharp 4/); // names come back after the answer
    document.body.innerHTML = '';
    const t = catcher('catch:treble:Bb4', true);
    await tick();
    document.querySelector<HTMLButtonElement>('[data-answer="?"]')!.click();
    expect(t.session.results[0]!.outcome).toBe('idk');
    expect(keyEl('A#4').dataset.mark).toBe('target');
    expect(document.querySelector('.hint')!.textContent).toContain('B♭ and A♯ are the same key: one key, two names.');
  });
});

/** A Find All screen whose only open item is `only` (a lane's letters silver when asked to). */
function finder(only: string, silverLanes: readonly ('near' | 'keys')[] = []) {
  const state = findEngine.newStudent();
  for (const it of Object.values(state.items)) it.unlocked = false;
  for (const lane of silverLanes) for (const i of FIND_ALL.groups[lane]!) if (!i.acc) Object.assign(state.items[i.id]!, { best: 1, n: 6, c: 6 });
  state.items[only]!.unlocked = true;
  const session = startSession([findItem(only).span === 'near' ? 'near' : 'keys'], 3, FIND_ALL_MODE);
  const host = { session, state, now: () => T0, save: vi.fn(), announce: vi.fn(), muteButton: () => h('button', {}, 'm'), quit: vi.fn(), finish: vi.fn(), stopSound: vi.fn() };
  document.body.append(findAllPlay(host, synth).render());
  return { session };
}

describe('the Find All screen with black keys', () => {
  it('"Find all the F♯s!": find both black keys in the zone and it is right', async () => {
    const s = finder('find:2oct:F#', ['near']);
    await tick();
    expect(document.querySelector('.lm-prompt')!.textContent).toBe('Find all the F♯s!');
    expect(document.querySelector('[data-testid=find-count]')!.textContent).toBe('0 of 2 found');
    expect(document.querySelector('.piano--big-black')).not.toBeNull();
    expect(synth.note).not.toHaveBeenCalled();
    for (const b of document.querySelectorAll('.piano__key')) expect(b.getAttribute('aria-label')).toMatch(/^(Piano key \d+ of \d+(, middle C)?|Black key after white key \d+)$/);
    press('F#3');
    expect(keyEl('F#3').dataset.mark).toBe('found');
    press('F#4');
    expect(s.session.results[0]!.outcome).toBe('correct');
  });

  it('the zone tint covers black keys too once they are answers, and a black key outside it is a tip, not a miss', async () => {
    const s = finder('find:2oct:F#', ['near']);
    await tick();
    const tinted = [...document.querySelectorAll<HTMLElement>('.piano__key.is-zone')].map((b) => b.dataset.note);
    expect(tinted).toEqual(pianoKeys('C3', 'B4').map((k) => k.id));
    press('F#5');
    expect(tip()).toBe(ZONE_TIP);
    expect(s.session.results).toHaveLength(0);
  });

  it('a white key or another black key is the first wrong tap, named kindly, and the other name of the keys is taught', async () => {
    const s = finder('find:2oct:Bb', ['near']);
    await tick();
    press('G#3');
    expect(s.session.results[0]!.outcome).toBe('wrong');
    expect(lead()).toContain('That key is G♯ (also called A♭). We were finding B♭s.');
    expect(document.querySelector('.hint')!.textContent).toContain('B♭ and A♯ are the same keys: one key, two names.');
    expect(keyEl('A#3').dataset.mark).toBe('target');
    document.body.innerHTML = '';
    const t = finder('find:2oct:F#', ['near']);
    await tick();
    press('F3');
    expect(t.session.results[0]!.outcome).toBe('wrong');
    expect(lead()).toContain('That key is F. We were finding F♯s.');
  });

  it('a flat is found on the sharp-spelled keys: A#3 and A#4 finish "Find all the B♭s!"', async () => {
    const s = finder('find:2oct:Bb', ['near']);
    await tick();
    press('A#3');
    press('A#4');
    expect(s.session.results[0]!.outcome).toBe('correct');
  });

  it('a letter question: a black key is always a tip, never a miss that ends it, even once the stage has reached accidentals', async () => {
    for (const lanes of [[], ['near']] as const) {
      document.body.innerHTML = '';
      const s = finder('find:2oct:G', lanes);
      await tick();
      expect(document.querySelector('.piano--big-black')).toBeNull();
      press('F#3');
      expect(tip()).toBe(BLACK_TIP);
      expect(s.session.results).toHaveLength(0);
      expect(document.querySelector('.piano [data-mark]')).toBeNull();
      expect(document.querySelectorAll('.piano__key--black.is-zone')).toHaveLength(0);
      press('G3');
      press('G4');
      expect(s.session.results[0]!.outcome).toBe('correct');
    }
  });
});
