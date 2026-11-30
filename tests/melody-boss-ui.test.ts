// @vitest-environment jsdom
// Melody Boss play: the note-by-note flow, no leaks before the answer, the reward only for right phrases,
// and audio stopped when the screen closes. A fake synth records what would sound.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NoteEvent } from '../src/audio/sequence';
import type { Synth } from '../src/audio/synth';
import type { Profile } from '../src/core/codec';
import { newStudent } from '../src/core/engine';
import { ITEMS } from '../src/core/items';
import { MELODY_MODE, melodyEngine, melodyItem } from '../src/core/melodyBoss';
import { startSession } from '../src/core/session';
import { h } from '../src/ui/dom';
import { MIN_NOTE_GAP, melodyBossMode, melodyBossPlay, staffOf } from '../src/ui/melodyBoss';
import type { PlayShell } from '../src/ui/playShell';
import { T0 } from './helpers';

/** Every sound call from the last tap on, with the (fake) clock: what would reach the speaker, in order. */
const log: { at: number; what: string; events?: NoteEvent[] }[] = [];
const note = vi.fn(() => log.push({ at: Date.now(), what: 'tap' }));
const stopAll = vi.fn();
const fadeOut = vi.fn(() => log.push({ at: Date.now(), what: 'fade' }));
const sequences: { events: NoteEvent[]; bpm: number; onNote?: (i: number) => void }[] = [];
const synth = {
  note,
  stopAll,
  fadeOut,
  playSequence: (events: NoteEvent[], o: { bpm: number; onNote?: (i: number) => void }) => {
    sequences.push({ events, ...o });
    log.push({ at: Date.now(), what: 'play', events });
    return { stop: vi.fn(() => log.push({ at: Date.now(), what: 'stop' })), done: Promise.resolve() };
  },
} as unknown as Synth;

function silverProfile(): Profile {
  const name = newStudent();
  for (const i of ITEMS) name.items[i.id] = { unlocked: true, m: 2, s: 80, n: 8, c: 8, last: T0, rt: 1500, best: 1, silverDay: 1 };
  return { name } as unknown as Profile;
}

function setup(clef: 'treble' | 'bass' = 'treble') {
  const session = startSession([clef], 4, MELODY_MODE);
  const host = {
    session,
    state: melodyEngine.newStudent(),
    now: () => T0,
    save: vi.fn(),
    announce: vi.fn(),
    muteButton: () => h('button', {}, 'mute'),
    quit: vi.fn(),
    finish: vi.fn(),
    stopSound: vi.fn(() => stopAll()),
  };
  const shell: PlayShell<string> = melodyBossPlay(host, synth, silverProfile());
  document.body.append(shell.render());
  return { shell, host, session };
}

const tick = () => Promise.resolve();
const itemId = () => document.querySelector<HTMLElement>('[data-testid=mb-question]')!.dataset.item!;
const pitches = () => melodyItem(itemId()).pitches;
const press = (id: string) => document.querySelector<HTMLButtonElement>(`.piano__key[data-note="${id}"]`)!.click();
const wrongFor = (p: string) => (p === 'C4' ? 'D4' : 'C4');
const groups = () => [...document.querySelectorAll<SVGGElement>('.staff-seq__group')];
const idk = () => document.querySelector<HTMLButtonElement>('[data-answer="?"]')!;

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
  note.mockClear();
  stopAll.mockClear();
  sequences.length = 0;
  log.length = 0;
});
afterEach(() => vi.useRealTimers());

describe('Melody Boss play', () => {
  it('shows the phrase with the cursor on note 1; nothing sounds and no key is named', async () => {
    setup();
    await tick();
    expect(groups()).toHaveLength(pitches().length);
    expect(groups()[0]!.classList.contains('staff-seq__group--cursor')).toBe(true);
    expect(note).not.toHaveBeenCalled();
    expect(sequences).toHaveLength(0);
    expect(document.querySelectorAll('.staff-seq__label')).toHaveLength(0);
    for (const k of document.querySelectorAll('.piano__key')) expect(k.getAttribute('aria-label')).toMatch(/^(Piano key \d+ of \d+|Black key after white key \d+)(, middle C)?$/);
    expect(document.querySelector('[data-testid=mb-replay]')!.hasAttribute('hidden')).toBe(true);
  });

  it('only the tapped key sounds; right taps move the cursor; a clean phrase comes alive with chords', async () => {
    const s = setup();
    await tick();
    const ps = pitches();
    ps.forEach((p, i) => {
      expect(groups()[i]!.classList.contains('staff-seq__group--cursor'), `cursor at ${i}`).toBe(true);
      press(p);
      expect(note).toHaveBeenCalledTimes(i + 1);
    });
    expect(s.host.save).toHaveBeenCalledTimes(1);
    expect(sequences).toHaveLength(0); // the tapped note fades and a pause comes first
    expect(fadeOut).toHaveBeenCalledWith(150);
    vi.advanceTimersByTime(600);
    expect(sequences).toHaveLength(1);
    const voices = new Set(sequences[0]!.events.map((e) => e.voice));
    expect(voices.has('chord') && voices.has('bass') && voices.has('melody')).toBe(true);
    // The cursor follows the playback.
    sequences[0]!.onNote!(1);
    expect(groups()[1]!.classList.contains('staff-seq__group--cursor')).toBe(true);
  });

  it('a wrong key marks the note and shows its right letter; the cursor goes on and the phrase is plain-played', async () => {
    const s = setup();
    await tick();
    const ps = pitches();
    press(wrongFor(ps[0]!));
    expect(groups()[1]!.classList.contains('staff-seq__group--cursor')).toBe(true);
    expect(document.querySelectorAll('.staff-seq__label')).toHaveLength(1);
    for (const p of ps.slice(1)) press(p);
    expect(s.session.results.at(-1)!.outcome).toBe('wrong');
    vi.advanceTimersByTime(600);
    expect(sequences).toHaveLength(1);
    expect(sequences[0]!.events.every((e) => e.voice === 'melody')).toBe(true); // no chords: wrong is never more fun
    expect(document.querySelector('[data-testid=continue]')).not.toBeNull();
    expect(document.querySelector('.hint')!.textContent).toContain("Here's how it goes");
  });

  it('"?" plays nothing until the answer, then shows the tune plainly', async () => {
    const s = setup();
    await tick();
    idk().click();
    expect(note).not.toHaveBeenCalled();
    expect(s.session.results.at(-1)!.outcome).toBe('idk');
    vi.advanceTimersByTime(600);
    expect(sequences).toHaveLength(1);
    expect(sequences[0]!.events.every((e) => e.voice === 'melody')).toBe(true);
  });

  it('a black key is a tip, not a miss: it sounds, the cursor stays', async () => {
    setup();
    await tick();
    document.querySelector<HTMLButtonElement>('.piano__key[data-note="C#4"]')!.click();
    expect(note).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-testid=melody-tip]')!.textContent).toContain('black key');
    expect(groups()[0]!.classList.contains('staff-seq__group--cursor')).toBe(true);
  });

  it('a right phrase waits for its playback before moving on; Play it again repeats it', async () => {
    const s = setup();
    await tick();
    pitches().forEach(press);
    const first = itemId();
    vi.advanceTimersByTime(700);
    expect(sequences).toHaveLength(1);
    expect(itemId()).toBe(first); // still playing
    document.querySelector<HTMLButtonElement>('[data-testid=mb-replay]')!.click();
    vi.advanceTimersByTime(600);
    expect(sequences).toHaveLength(2);
    expect(s.session.results).toHaveLength(1);
  });

  it('stops all sound when the screen closes', async () => {
    const s = setup();
    await tick();
    pitches().forEach(press);
    s.shell.dispose();
    expect(s.host.stopSound).toHaveBeenCalled();
    expect(stopAll).toHaveBeenCalled();
  });
});

describe('Melody Boss staff size', () => {
  const eight = melodyItem('melody:treble:C4-D4-E4-F4-G4-F4-E4-D4');
  it('a short phrase is stretched to fill a wide card and fits a phone with room between the notes', () => {
    const short = melodyItem('melody:treble:E4-F4-G4');
    expect(staffOf(short, 904).spacing).toBeGreaterThan(2);
    const phone = staffOf(short, 304);
    expect(phone.spacing).toBe(1);
    // At the phone's card width the notes are at least MIN_NOTE_GAP apart, so it never needs to scroll.
    expect(phone.minWidth).toBeLessThanOrEqual(304);
  });
  it('a long phrase on a phone keeps its notes apart by scrolling instead of shrinking', () => {
    const phone = staffOf(eight, 304);
    expect(phone.minWidth).toBeGreaterThan(304);
    expect(staffOf(eight, 904).minWidth).toBeLessThanOrEqual(904);
    expect(MIN_NOTE_GAP).toBeGreaterThanOrEqual(28);
  });
});

describe('Melody Boss registration', () => {
  it('draws phrase staves with note values and bar lines', () => {
    const st = staffOf(melodyItem('melody:treble:E4-F4-G4'));
    expect(st.events).toHaveLength(3);
    expect(st.beats).toEqual(['quarter', 'quarter', 'half']);
    expect(staffOf(melodyItem('melody:treble:E4-F4-G4-A4-B4')).bars.length).toBeGreaterThan(0);
  });

  it('is locked kindly without silver Name It notes, and offers only the ready clefs', () => {
    const none = { name: newStudent() } as unknown as Profile;
    const a = melodyBossMode.availability(none);
    expect(a.ok).toBe(false);
    expect(a.ok === false && a.reason).toMatch(/Name It/);
    expect(melodyBossMode.groups(['treble'], none)).toEqual([]);
    expect(melodyBossMode.groups(['treble'])).toEqual([]);
    expect(melodyBossMode.availability(silverProfile()).ok).toBe(true);
    expect(melodyBossMode.groups(['treble'], silverProfile())).toEqual(['treble']);
  });
});

// What the speaker would get from the last tap to the end of playback, in both clefs: the playback starts after
// the tapped note has faded and a pause, it is scheduled once, and no tap is ever replayed.
describe.each(['treble', 'bass'] as const)('Melody Boss sound timeline (%s)', (clef) => {
  const plays = () => log.filter((l) => l.what === 'play');
  const lastTap = () => log.filter((l) => l.what === 'tap').at(-1)!;

  const check = (taps: number) => {
    expect(log.filter((l) => l.what === 'tap')).toHaveLength(taps); // one sound per tap, none replayed
    const p = plays()[0]!;
    expect(p.at - lastTap().at).toBeGreaterThanOrEqual(600); // the last tapped note faded, then a pause
    expect(log.filter((l) => l.what === 'fade').every((f) => f.at >= lastTap().at)).toBe(true);
    const keys = p.events!.map((e) => `${e.midi}@${e.beat}`);
    expect(new Set(keys).size).toBe(keys.length); // nothing scheduled twice
  };

  it('a right phrase', async () => {
    setup(clef);
    await tick();
    const ps = pitches();
    ps.forEach(press);
    expect(plays()).toHaveLength(0);
    vi.advanceTimersByTime(2000);
    expect(plays()).toHaveLength(1);
    check(ps.length);
    expect(plays()[0]!.events!.some((e) => e.voice === 'bass')).toBe(true);
  });

  it('a wrong phrase plays the plain melody once, after the pause', async () => {
    setup(clef);
    await tick();
    const ps = pitches();
    press(wrongFor(ps[0]!));
    for (const p of ps.slice(1)) press(p);
    vi.advanceTimersByTime(2000);
    expect(plays()).toHaveLength(1);
    check(ps.length);
    expect(plays()[0]!.events!.every((e) => e.voice === 'melody')).toBe(true);
  });

  it('"?" after one tap plays once, after the pause', async () => {
    setup(clef);
    await tick();
    press(pitches()[0]!);
    idk().click();
    vi.advanceTimersByTime(2000);
    expect(plays()).toHaveLength(1);
    check(1);
  });

  it('a double "Play it again" starts one playback, not two', async () => {
    setup(clef);
    await tick();
    pitches().forEach(press);
    vi.advanceTimersByTime(2000);
    const btn = document.querySelector<HTMLButtonElement>('[data-testid=mb-replay]')!;
    btn.click();
    btn.click();
    vi.advanceTimersByTime(2000);
    expect(plays()).toHaveLength(2); // the first playback and ONE replay
  });
});
