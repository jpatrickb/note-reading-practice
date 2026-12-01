// @vitest-environment jsdom
// Key Signatures (#50): the signature geometry (checked against a hand-written reference, not against the code),
// the items and their answers, the teaching rules, the kind feedback, and guessers that use what is on screen.

import { describe, expect, it } from 'vitest';
import { type StudentState, level } from '../src/core/engine';
import {
  KEYS,
  KEY_SIGNATURES,
  KEY_SIG_MODE,
  type KeySigItem,
  accidentalFor,
  alteredLetters,
  keyFromRule,
  relativeMinor,
  keyOf,
  keySigAnswer,
  keySigAnswerSpace,
  keySigHint,
  keySigItem,
  keySigLabel,
  keySigMistake,
  keySigPrompt,
  shown,
  signatureNotes,
  signaturePositions,
  soundingMidis,
  tonicTriad,
} from '../src/core/keySignatures';
import { type Clef, noteId, parseAnswerName, parseNote, staffPosition, midi } from '../src/core/music';
import { renderStaffSequence } from '../src/render/staffSequence';
import { KEY_SIG_X, keySignatureWidth, renderKeyStaff } from '../src/render/keySignature';
import { GLYPHS } from '../src/render/glyphs';
import { yOf } from '../src/render/staff';
import { T0 } from './helpers';
import { NAME_IT_MODE } from '../src/core/session';
import { type Policy, honestLearner, simulate } from './sim';

// ───────────────────────── geometry ─────────────────────────

/**
 * Standard engraving positions, written by hand from a reference (staff position: 0 = bottom line, 1 = first space,
 * 2 = second line ... 8 = top line, 9 = the space above the top line). NOT derived from the code under test.
 */
const REFERENCE: Record<Clef, { sharps: number[]; flats: number[] }> = {
  // F♯ on the top line, C♯ in the third space, G♯ above the staff, D♯ 4th line, A♯ 2nd space, E♯ top space, B♯ middle line.
  // Flats: B♭ middle line, E♭ top space, A♭ 2nd space, D♭ 4th line, G♭ 2nd line, C♭ 3rd space, F♭ 1st space.
  treble: { sharps: [8, 5, 9, 6, 3, 7, 4], flats: [4, 7, 3, 6, 2, 5, 1] },
  // F♯ on the 4th line, C♯ 2nd space, G♯ top space, D♯ middle line, A♯ 1st space, E♯ 3rd space, B♯ 2nd line.
  // Flats: B♭ 2nd line, E♭ 3rd space, A♭ 1st space, D♭ middle line, G♭ bottom line, C♭ 2nd space, F♭ the space BELOW the staff (-1).
  bass: { sharps: [6, 3, 7, 4, 1, 5, 2], flats: [2, 5, 1, 4, 0, 3, -1] },
};

describe('key signature positions', () => {
  it.each(['treble', 'bass'] as const)('sharps in %s sit where a standard reference puts them', (clef) => {
    for (let n = 1; n <= 7; n++) expect(signaturePositions(n, clef), `${n} sharps`).toEqual(REFERENCE[clef].sharps.slice(0, n));
  });

  it.each(['treble', 'bass'] as const)('flats in %s sit where a standard reference puts them', (clef) => {
    for (let n = 1; n <= 7; n++) expect(signaturePositions(-n, clef), `${n} flats`).toEqual(REFERENCE[clef].flats.slice(0, n));
  });

  it('pins the headline examples: F♯ on the top line in treble and on the 4th line in bass; B♭ on the middle line vs the 2nd line', () => {
    expect(signaturePositions(1, 'treble')).toEqual([8]); // top line
    expect(signaturePositions(1, 'bass')).toEqual([6]); // 4th line
    expect(signaturePositions(-1, 'treble')).toEqual([4]); // middle line
    expect(signaturePositions(-1, 'bass')).toEqual([2]); // 2nd line
  });

  it('puts every accidental in the right OCTAVE: treble F5 C5 G5 D5 A4 E5 B4, bass two octaves lower', () => {
    expect(signatureNotes(7, 'treble').map(noteId)).toEqual(['F#5', 'C#5', 'G#5', 'D#5', 'A#4', 'E#5', 'B#4']);
    expect(signatureNotes(-7, 'treble').map(noteId).at(-1)).toBe('Fb4');
    expect(signatureNotes(-7, 'bass').map(noteId).at(-1)).toBe('Fb2');
    expect(signatureNotes(6, 'bass').map(noteId)).toEqual(['F#3', 'C#3', 'G#3', 'D#3', 'A#2', 'E#3']);
    expect(signatureNotes(-6, 'treble').map(noteId)).toEqual(['Bb4', 'Eb5', 'Ab4', 'Db5', 'Gb4', 'Cb5']);
    expect(signatureNotes(-6, 'bass').map(noteId)).toEqual(['Bb2', 'Eb3', 'Ab2', 'Db3', 'Gb2', 'Cb3']);
  });

  it('every accidental stays inside the staff or one space beyond it (no ledger lines), and a signature is the standard order of letters', () => {
    for (const clef of ['treble', 'bass'] as const)
      for (const n of [-7, -6, -5, -4, -3, -2, -1, 1, 2, 3, 4, 5, 6, 7]) for (const p of signaturePositions(n, clef)) expect(p >= -1 && p <= 9, `${n} in ${clef}`).toBe(true);
    expect(alteredLetters(7 - 1)).toEqual(['F', 'C', 'G', 'D', 'A', 'E']);
    expect(alteredLetters(-6)).toEqual(['B', 'E', 'A', 'D', 'G', 'C']);
  });

  it('refuses a signature it cannot draw', () => {
    expect(() => signatureNotes(8, 'treble')).toThrow(/Unsupported/);
    expect(() => signatureNotes(-8, 'bass')).toThrow(/Unsupported/);
    expect(() => signatureNotes(1.5, 'bass')).toThrow(/Unsupported/);
    expect(signatureNotes(0, 'treble')).toEqual([]);
  });
});

// ───────────────────────── the keys ─────────────────────────

describe('the major keys', () => {
  const MAJOR = [0, 2, 4, 5, 7, 9, 11];

  it('each signature really makes that major scale: the spelled scale has every letter once and the major pitches', () => {
    for (const { name, count } of KEYS) {
      const t = parseAnswerName(name)!;
      const tonic = midi({ letter: t.letter, octave: 4, acc: t.acc });
      const letters = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;
      const from = letters.indexOf(t.letter);
      const scale = Array.from({ length: 7 }, (_, i) => letters[(from + i) % 7]!);
      const pcs = scale.map((l) => (midi({ letter: l, octave: 4, acc: accidentalFor(count, l) }) - tonic + 120) % 12);
      expect(pcs, `${name} major`).toEqual(MAJOR);
    }
  });

  it('the teaching rules (last sharp + a half step, second-to-last flat) give every key it names', () => {
    for (const { name, count } of KEYS) expect(keyFromRule(count), `${count}`).toBe(name);
  });

  it('spelling: six sharps is F♯ and six flats is G♭, so each signature has exactly one right name', () => {
    expect(keyOf('F#').count).toBe(6);
    expect(keyOf('Gb').count).toBe(-6);
    expect(KEYS.filter((k) => Math.abs(k.count) === 6).map((k) => k.name)).toEqual(['F#', 'Gb']);
    expect(KEYS.filter((k) => Math.abs(k.count) === 7).map((k) => k.name)).toEqual(['C#', 'Cb']);
    expect(shown('F#')).toBe('F♯');
    expect(shown('Bb')).toBe('B♭');
  });

  it('throws on an unknown key', () => expect(() => keyOf('G#')).toThrow(/Unknown key/));
});

// ───────────────────────── items and answers ─────────────────────────

describe('items', () => {
  const lane = (clef: Clef) => KEY_SIGNATURES.groups[clef]!;

  it('each clef lane asks 15 keys (including C, no accidentals; 7 sharps and 7 flats last), 8 three-note spellings and 15 minor keys', () => {
    for (const clef of ['treble', 'bass'] as const) {
      const items = lane(clef);
      expect(items.filter((i) => i.rung === 'name').map((i) => i.key.name)).toEqual(['G', 'F', 'D', 'Bb', 'C', 'A', 'Eb', 'E', 'Ab', 'B', 'Db', 'F#', 'Gb', 'C#', 'Cb']);
      expect(items.filter((i) => i.rung === 'inKey')).toHaveLength(8);
      expect(items.filter((i) => i.rung === 'minor').map(keySigAnswer)).toEqual(['A', 'E', 'B', 'F#', 'D', 'G', 'C', 'C#', 'G#', 'D#', 'F', 'Bb', 'Eb', 'A#', 'Ab']);
    }
  });

  it('opens the nine easy keys from the start, all with different answers, sharps and flats alternating, with C among them', () => {
    expect(KEY_SIGNATURES.initialUnlock).toBe(9);
    for (const clef of ['treble', 'bass'] as const) {
      const first = lane(clef).slice(0, 9).map((i) => keySigAnswer(i));
      expect(first).toEqual(['G', 'F', 'D', 'Bb', 'C', 'A', 'Eb', 'E', 'Ab']);
      expect(new Set(first).size).toBe(9);
      expect(lane(clef).slice(0, 9).every((i) => i.rung === 'name')).toBe(true);
    }
  });

  it('a name answer is the key; an inKey answer is the three notes with the signature applied, in order', () => {
    expect(keySigAnswer(keySigItem('ks:treble:G'))).toBe('G');
    expect(keySigAnswer(keySigItem('ks:treble:in:G'))).toBe('B F# D'); // F is the only note G major alters
    expect(keySigAnswer(keySigItem('ks:treble:in:F'))).toBe('D Bb G');
    expect(keySigAnswer(keySigItem('ks:bass:in:Ab'))).toBe('Eb C Db');
    expect(keySigAnswer(keySigItem('ks:bass:in:E'))).toBe('D# G# B');
    expect(keySigAnswer(keySigItem('ks:treble:in:A'))).toBe('F# B G#');
    expect(keySigAnswer(keySigItem('ks:treble:F#'))).toBe('F#');
    expect(keySigAnswer(keySigItem('ks:treble:Gb'))).toBe('Gb');
  });

  it('every spelling mixes notes the signature changes with notes it leaves alone, never all of one kind', () => {
    for (const clef of ['treble', 'bass'] as const) {
      for (const i of lane(clef).filter((x) => x.rung === 'inKey')) {
        expect(i.notes).toHaveLength(3);
        const altered = i.notes!.map((n) => accidentalFor(i.key.count, n.letter) !== 0);
        expect(altered.some(Boolean) && altered.some((a) => !a), i.id).toBe(true);
        expect(new Set(i.notes!.map((n) => n.letter)).size, `${i.id} letters`).toBe(3);
      }
    }
  });

  it('a spelling has 8 possible answers for a guesser who reads the letters and the signature kind (1 in 8), not 2', () => {
    const i = keySigItem('ks:treble:in:G');
    expect(2 ** i.notes!.length).toBe(8);
  });

  it('shows notes with no accidental of their own, inside the staff with no ledger lines', () => {
    for (const clef of ['treble', 'bass'] as const) {
      for (const i of lane(clef).filter((x) => x.rung === 'inKey')) {
        const svg = renderStaffSequence(i.notes!, clef, { keySignature: i.key.count });
        expect(svg.querySelectorAll('.staff__ledger'), i.id).toHaveLength(0);
        for (const n of i.notes!) {
          expect(n.acc, i.id).toBeUndefined();
          const p = staffPosition(n, clef);
          expect(p >= 0 && p <= 8, `${i.id} ${noteId(n)}`).toBe(true);
        }
        expect(svg.querySelectorAll('.staff-seq__group path.staff__note'), i.id).toHaveLength(3);
      }
    }
  });

  it('ids are unique, labelled kindly, and the pad space holds every answer', () => {
    const space = new Set(keySigAnswerSpace());
    for (const i of KEY_SIGNATURES.items) {
      expect(space.has(keySigAnswer(i)), i.id).toBe(true);
      expect(keySigLabel(i.id)).toMatch(i.rung === 'minor' ? /minor/ : /major/);
    }
    expect(keySigLabel('ks:treble:G')).toBe('G major (treble clef)');
    expect(keySigLabel('ks:bass:in:G')).toBe('notes in G major (bass clef)');
  });

  it('does not put the answer in the prompt', () => {
    expect(keySigPrompt(keySigItem('ks:treble:G'))).toBe('Which major key is this?');
    expect(keySigPrompt(keySigItem('ks:treble:in:G'))).not.toMatch(/G|sharp|F/);
  });

  it('plays the tonic triad (relative pitch) and the notes as they sound in the key', () => {
    expect(tonicTriad(keyOf('G'))).toEqual([67, 71, 74]);
    expect(tonicTriad(keyOf('Bb'))).toEqual([70, 74, 77]);
    expect(tonicTriad(keyOf('C'))).toEqual([60, 64, 67]);
    expect(soundingMidis(keySigItem('ks:treble:in:G'))).toEqual([71, 78, 74]); // B4 F♯5 D5
  });
});

// ───────────────────────── words ─────────────────────────

describe('feedback', () => {
  const item = (id: string) => keySigItem(id);

  it('teaches "last sharp + a half step" for sharp keys, only in the hint text', () => {
    const g = keySigHint(item('ks:treble:G')).lines.join(' ');
    expect(g).toContain('last sharp is F♯');
    expect(g).toContain('half step');
    expect(g).toContain('half step up from it: G');
    expect(keySigHint(item('ks:treble:F#')).lines.join(' ')).toContain('last sharp is E♯');
    expect(keySigHint(item('ks:treble:B')).lines.join(' ')).toContain('last sharp is A♯');
  });

  it('teaches "second-to-last flat" for flat keys, and one flat is F major', () => {
    expect(keySigHint(item('ks:treble:Eb')).lines.join(' ')).toMatch(/second-to-last flat is the key's name. Here that is E♭\./);
    expect(keySigHint(item('ks:treble:Gb')).lines.join(' ')).toMatch(/second-to-last flat .* G♭/);
    expect(keySigHint(item('ks:treble:F')).lines.join(' ')).toContain('One flat is always F major');
  });

  it('C major: no sharps or flats', () => expect(keySigHint(item('ks:bass:C')).lines.join(' ')).toContain('C major'));

  it('an inKey hint lists the changed letters', () => {
    const f = keySigHint(item('ks:treble:in:G')).lines.join(' ');
    expect(f).toContain('Every F is sharp');
    expect(f).toContain('G major has 1 sharp: F♯');
  });

  it('answering with the other spelling of the same key says so kindly; other mistakes get no special text', () => {
    expect(keySigMistake(item('ks:treble:F#'), 'Gb')).toBe('G♭ and F♯ are the same piano key. This signature has 6 sharps, so we call it F♯.');
    expect(keySigMistake(item('ks:treble:Gb'), 'F#')).toContain('6 flats, so we call it G♭');
    expect(keySigMistake(item('ks:treble:G'), 'D')).toBeNull();
    expect(keySigMistake(item('ks:treble:G'), null)).toBeNull();
    expect(keySigMistake(item('ks:treble:G'), 'G')).toBeNull();
    expect(keySigMistake(item('ks:treble:in:G'), 'B Gb D')).toContain('Note 2: G♭ and F♯ are the same piano key');
  });

  it('an inKey answer with the right letter but the wrong accidental is told what the signature does', () => {
    expect(keySigMistake(item('ks:treble:in:G'), 'B F D')).toContain('Note 2: the signature puts a sharp on every F, in every octave');
    expect(keySigMistake(item('ks:treble:in:G'), 'B F# D#')).toContain('Note 3: the signature does not change D');
  });

  it('shows a sharps/flats count for screen readers, never the key name', () => {
    for (const i of KEY_SIGNATURES.items) {
      const label = renderKeyStaff(i.key.count, i.clef).getAttribute('aria-label')!;
      expect(label, i.id).toMatch(/key signature with (no sharps or flats|\d sharps?|\d flats?)/);
      expect(label, i.id).not.toMatch(/major/);
    }
  });
});

// ───────────────────────── drawing ─────────────────────────

const translate = (p: Element) => {
  const m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(p.getAttribute('transform') ?? '')!;
  return { x: Number(m[1]), y: Number(m[2]) };
};

describe('rendering', () => {
  it.each([
    [3, 'treble', 'sharp'],
    [-3, 'treble', 'flat'],
    [3, 'bass', 'sharp'],
    [-3, 'bass', 'flat'],
  ] as const)('draws a signature of %i in the %s clef: three %s glyphs at the reference positions, left to right', (count, clef, glyph) => {
    const svg = renderKeyStaff(count, clef);
    const accs = [...svg.querySelectorAll('.staff__keysig-acc')];
    expect(accs).toHaveLength(3);
    for (const a of accs) expect(a.getAttribute('d')).toBe(GLYPHS[glyph].path);
    const ref = count > 0 ? REFERENCE[clef].sharps : REFERENCE[clef].flats;
    accs.forEach((a, i) => expect(translate(a).y, `accidental ${i + 1}`).toBe(yOf(ref[i]!)));
    const xs = accs.map((a) => translate(a).x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(xs[0]).toBe(KEY_SIG_X);
    expect(svg.querySelector('.staff__keysig')!.getAttribute('data-count')).toBe(String(count));
  });

  it('draws nothing for C major, and never runs into the clef or the note', () => {
    expect(renderKeyStaff(0, 'treble').querySelector('.staff__keysig')).toBeNull();
    for (const clef of ['treble', 'bass'] as const) {
      for (const n of [-4, 4]) {
        const svg = renderKeyStaff(n, clef, { note: parseNote('F5') });
        const head = translate(svg.querySelector('path.staff__note')!).x;
        expect(KEY_SIG_X + keySignatureWidth(n)).toBeLessThan(head);
      }
      expect(KEY_SIG_X + keySignatureWidth(6)).toBeLessThan(185);
    }
    expect(keySignatureWidth(0)).toBe(0);
  });

  it('shows the key name only when asked (after answering)', () => {
    expect(renderKeyStaff(1, 'treble').querySelector('text')).toBeNull();
    const t = renderKeyStaff(1, 'treble', { label: 'G', state: 'correct' });
    expect(t.querySelector('text')!.textContent).toBe('G');
    expect(t.classList.contains('staff--correct')).toBe(true);
    expect(renderKeyStaff(1, 'treble', { note: parseNote('F5'), label: 'F♯' }).querySelector('text')!.textContent).toBe('F♯');
  });

  it('a phrase staff can carry the signature too (sequence staves)', () => {
    const svg = renderStaffSequence([{ letter: 'G', octave: 4 }], 'bass', { keySignature: -2 });
    const accs = [...svg.querySelectorAll('.staff__keysig-acc')];
    expect(accs.map((a) => translate(a).y)).toEqual(REFERENCE.bass.flats.slice(0, 2).map(yOf));
    const note = translate(svg.querySelector('.staff-seq__group path.staff__note')!);
    expect(translate(accs.at(-1)!).x + GLYPHS.flat.bounds[2] * (18 / 250)).toBeLessThan(note.x);
  });
});

// ───────────────────────── guessers that use what is on screen ─────────────────────────

const SEEDS = 150;
const SESSIONS = 10;
const LONG_SESSIONS = 60;
const LONG_SEEDS = 25;

/** A learner model with every easy 'name' item strong, so the 'inKey' rung opens (a kid who already reads the keys). */
function afterNaming(): StudentState {
  const state = KEY_SIG_MODE.engine.newStudent();
  for (const i of KEY_SIGNATURES.items.filter((x) => x.rung === 'name' && ['G', 'F', 'D', 'Bb', 'C', 'A', 'Eb', 'E', 'Ab'].includes(x.key.name))) {
    Object.assign(state.items[i.id]!, { unlocked: true, best: 1, n: 8, c: 8, m: 4, s: 24 * 30, last: T0, rt: 1500 });
  }
  state.rtBaseline = 1500;
  return state;
}

const medalled = (state: StudentState, rung: 'name' | 'inKey') =>
  KEY_SIGNATURES.items.filter((i) => i.rung === rung && i.key.name !== 'C' && ['silver', 'gold'].includes(level(state.items[i.id]!))).length;

/**
 * A guesser that reads the SIGNATURE's kind but cannot count or know the keys. Name questions: uniform over the
 * open answers whose signature has that kind (sharps / flats / none).
 */
function kindGuesser(open: () => Set<string>): Policy<string> {
  return {
    answer: (id, _t, _e, _s, rng) => {
      const sign = Math.sign(keySigItem(id).key.count);
      const candidates = [...open()].filter((a) => Math.sign(KEYS.find((x) => x.name === a)?.count ?? 9) === sign);
      return { answer: candidates[Math.floor(rng() * candidates.length)] ?? 'C', rtMs: 250 + 100 * rng() };
    },
    pCorrect: () => 0,
  };
}

/**
 * The reviewer's exploit: reads every key name PERFECTLY (answers every name question right) and, on a spelling question,
 * reads each note's letter and guesses its accidental: the plain letter or the letter with the signature's accidental.
 * With one note that is a coin flip; with three it is 1 in 8.
 */
function perfectReaderGuessingAccidentals(): Policy<string> {
  return {
    answer: (id, target, _e, _s, rng) => {
      const item = keySigItem(id);
      if (item.rung === 'name') return { answer: target, rtMs: 900 + 100 * rng() };
      const mark = item.key.count > 0 ? '#' : 'b';
      const names = item.notes!.map((n) => (rng() < 0.5 ? n.letter : `${n.letter}${mark}`));
      return { answer: names.join(' '), rtMs: 900 + 100 * rng() };
    },
    pCorrect: () => 0,
  };
}

function run(policy: (open: () => Set<string>) => Policy<string>, seed: number, sessions: number, primed: boolean) {
  const { engine } = KEY_SIG_MODE;
  let state: StudentState | null = null;
  const spy = { ...KEY_SIG_MODE, engine: { ...engine, newStudent: () => (state = primed ? afterNaming() : engine.newStudent()) } };
  const open = () => new Set(engine.set.items.filter((i) => state!.items[i.id]!.unlocked && (i as KeySigItem).rung === 'name').map((i) => engine.answerOf(i.id)));
  return simulate({ mode: spy, groups: ['treble', 'bass'], policy: policy(open), sessions, seed });
}

/** Name It's rate for the "no more than Name It plus 0.05" long-horizon bar: an informed guesser, as in guardrails.test.ts. */
function nameItLongRate(): number {
  const { engine } = NAME_IT_MODE;
  let silver = 0;
  for (let seed = 1; seed <= LONG_SEEDS; seed++) {
    let state: StudentState | null = null;
    const spy = { ...NAME_IT_MODE, engine: { ...engine, newStudent: () => (state = engine.newStudent()) } };
    const lane = engine.set.items;
    const policy: Policy<string> = {
      answer: (_i, _t, _e, _s, rng) => {
        const open = [...new Set(lane.filter((i) => state!.items[i.id]!.unlocked).map((i) => engine.answerOf(i.id)))];
        return { answer: open[Math.floor(rng() * open.length)]!, rtMs: 250 + 100 * rng() };
      },
      pCorrect: () => 0,
    };
    silver += simulate({ mode: spy, groups: ['treble', 'bass'], policy, sessions: LONG_SESSIONS, seed }).silver;
  }
  return silver / LONG_SEEDS;
}

describe('guardrails: guessers that use what is on screen', () => {
  it('on the naming rung, knowing only "sharps, flats or none" earns almost no medals (C aside) and unlocks nothing', () => {
    let silver = 0;
    let unlocked = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const r = run(kindGuesser, seed, SESSIONS, false);
      silver += medalled(r.state, 'name');
      unlocked += r.unlocked;
    }
    // Measured 0.06 with all nine easy keys open (0.27 with seven, 1.2 with five: that is why nine open). Name It's bar is 0.05.
    expect(silver / SEEDS, 'medals per run, not counting C').toBeLessThanOrEqual(0.1);
    expect(unlocked / SEEDS, 'unlocks per run').toBeLessThanOrEqual(0.05);
  });

  it('a kid who reads every key perfectly but guesses the accidentals of the three notes earns <= 0.05 silver per 10 sessions', () => {
    let silver = 0;
    for (let seed = 1; seed <= SEEDS; seed++) silver += medalled(run(perfectReaderGuessingAccidentals, seed, SESSIONS, true).state, 'inKey');
    console.log('perfect reader guessing accidentals, 10 sessions: spelling medals per run', silver / SEEDS);
    expect(silver / SEEDS, 'spelling medals per run').toBeLessThanOrEqual(0.05);
  });

  it("...and over 60 sessions no more than Name It's informed-guesser rate plus 0.05", { timeout: 120000 }, () => {
    let silver = 0;
    for (let seed = 1; seed <= LONG_SEEDS; seed++) silver += medalled(run(perfectReaderGuessingAccidentals, seed, LONG_SESSIONS, true).state, 'inKey');
    const reference = nameItLongRate();
    console.log('perfect reader guessing accidentals, 60 sessions:', silver / LONG_SEEDS, 'Name It informed:', reference);
    expect(silver / LONG_SEEDS, 'spelling medals per run').toBeLessThanOrEqual(reference + 0.05);
  });

  it('an honest kid who says "?" until they know a spelling, and spells it right once they do, earns real progress', () => {
    const { engine } = KEY_SIG_MODE;
    const r = simulate({ mode: KEY_SIG_MODE, groups: ['treble'], policy: honestLearner({ learnAfter: 1, answerSpace: keySigAnswerSpace() }), sessions: 30, seed: 4 });
    const spellings = engine.set.items.filter((i) => (i as KeySigItem).rung === 'inKey' && engine.set.groupOf(i) === 'treble');
    const open = spellings.filter((i) => r.state.items[i.id]!.unlocked).length;
    console.log('honest learner, treble, 30 sessions: silver', r.silver, 'gold', r.gold, 'unlocked', r.unlocked, 'spellings open', open, 'spellings medalled', medalled(r.state, 'inKey'));
    expect(open, 'spellings opened').toBeGreaterThanOrEqual(1);
    expect(medalled(r.state, 'name'), 'keys at silver or gold').toBeGreaterThanOrEqual(6);
  });
});

// ───────────────────────── seven accidentals and minor keys (#163) ─────────────────────────

describe('seven accidentals', () => {
  it('draws seven sharps and seven flats in both clefs, at the reference positions, left to right', () => {
    for (const clef of ['treble', 'bass'] as const)
      for (const n of [7, -7]) {
        const svg = renderKeyStaff(n, clef);
        const accs = [...svg.querySelectorAll('.staff__keysig-acc')];
        expect(accs).toHaveLength(7);
        expect(accs.map((a) => translate(a).y)).toEqual(REFERENCE[clef][n > 0 ? 'sharps' : 'flats'].map(yOf));
        const xs = accs.map((a) => translate(a).x);
        expect(xs).toEqual([...xs].sort((a, b) => a - b));
      }
  });

  it('names them by the signature: seven sharps is C♯ major, seven flats C♭ major, and the rules still give them', () => {
    expect(keyFromRule(7)).toBe('C#');
    expect(keyFromRule(-7)).toBe('Cb');
    expect(keySigAnswer(keySigItem('ks:bass:Cb'))).toBe('Cb');
    expect(keySigHint(keySigItem('ks:treble:C#')).lines.join(' ')).toContain('B♯');
  });
});

describe('minor keys', () => {
  const MINORS = KEY_SIGNATURES.items.filter((i) => i.rung === 'minor');

  it('the relative minor is a minor third (three half steps) below the major, spelled by the signature', () => {
    const expected: Record<string, string> = { C: 'A', G: 'E', D: 'B', A: 'F#', E: 'C#', B: 'G#', 'F#': 'D#', 'C#': 'A#', F: 'D', Bb: 'G', Eb: 'C', Ab: 'F', Db: 'Bb', Gb: 'Eb', Cb: 'Ab' };
    for (const k of KEYS) {
      expect(relativeMinor(k), k.name).toBe(expected[k.name]);
      const maj = parseAnswerName(k.name)!;
      const min = parseAnswerName(relativeMinor(k))!;
      expect((midi({ letter: maj.letter, octave: 4, acc: maj.acc }) - midi({ letter: min.letter, octave: 4, acc: min.acc }) + 12) % 12, k.name).toBe(3);
    }
  });

  it('each minor key really is natural minor under its signature: W H W W H W W from the tonic, every letter once', () => {
    for (const i of MINORS) {
      const t = parseAnswerName(keySigAnswer(i))!;
      const letters = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;
      const from = letters.indexOf(t.letter);
      const tonic = midi({ letter: t.letter, octave: 4, acc: t.acc });
      const pcs = Array.from({ length: 7 }, (_, n) => {
        const l = letters[(from + n) % 7]!;
        return (midi({ letter: l, octave: 4, acc: accidentalFor(i.key.count, l) }) - tonic + 120) % 12;
      });
      expect(pcs, i.id).toEqual([0, 2, 3, 5, 7, 8, 10]);
    }
  });

  it('asks "Which minor key is this?" with no clue, labels kindly, and plays a minor triad after the answer', () => {
    const a = keySigItem('ks:treble:min:F#');
    expect(keySigPrompt(a)).toBe('Which minor key is this?');
    expect(keySigAnswer(a)).toBe('F#');
    expect(keySigLabel(a.id)).toBe('F♯ minor (treble clef)');
    expect(tonicTriad(a.key, true)).toEqual([66, 69, 73]);
  });

  it('is gentle: the relative key named by mistake (either way round) is explained, and so is the same key under another name', () => {
    const a = keySigItem('ks:treble:min:F#');
    expect(keySigMistake(a, 'A')).toMatch(/A is the major key that shares this signature.*minor third lower: F♯ minor/);
    expect(keySigMistake(a, 'Gb')).toMatch(/same piano key.*F♯ minor/);
    expect(keySigMistake(a, 'C')).toBeNull();
    expect(keySigMistake(keySigItem('ks:treble:A'), 'F#')).toMatch(/F♯ is the minor key that shares this signature.*A major/);
  });

  it('the relative-minor hint appears only in the hint text, never in the prompt or the aria label', () => {
    const lines = keySigHint(keySigItem('ks:treble:min:F#')).lines.join(' ');
    expect(lines).toMatch(/A major and F♯ minor share this signature/);
    expect(lines).toMatch(/minor third/);
    for (const i of MINORS) expect(renderKeyStaff(i.key.count, i.clef).getAttribute('aria-label')).not.toMatch(/minor|major/);
  });

  it('opens whole bundles: seven minors together, then six, then the four seven-accidental items', () => {
    for (const clef of ['treble', 'bass'] as const) {
      const items = KEY_SIGNATURES.groups[clef]!;
      const bundle = (b: string) => items.filter((i) => KEY_SIGNATURES.bundleOf?.(i) === b);
      expect(bundle('min1').map(keySigAnswer)).toEqual(['A', 'E', 'B', 'F#', 'D', 'G', 'C']);
      expect(bundle('min2').map(keySigAnswer)).toEqual(['C#', 'G#', 'D#', 'F', 'Bb', 'Eb']);
      expect(bundle('seven').map((i) => i.id)).toEqual([`ks:${clef}:C#`, `ks:${clef}:Cb`, `ks:${clef}:min:A#`, `ks:${clef}:min:Ab`]);
    }
  });

  it('opens only when every major up to six accidentals is silver, and seven accidentals only after the minors too', () => {
    const s = KEY_SIG_MODE.engine.newStudent();
    const first = keySigItem('ks:treble:min:A');
    expect(KEY_SIGNATURES.canUnlock!(first, s)).toBe(false);
    const solid = (id: string) => Object.assign(s.items[id]!, { unlocked: true, best: 1, n: 8, c: 8, m: 4, s: 720, last: T0, rt: 1500 });
    for (const i of KEY_SIGNATURES.groups.treble!) if (i.rung === 'name' && Math.abs(i.key.count) <= 6) solid(i.id);
    expect(KEY_SIGNATURES.canUnlock!(first, s)).toBe(true);
    expect(KEY_SIGNATURES.canUnlock!(keySigItem('ks:treble:C#'), s)).toBe(false);
    for (const i of KEY_SIGNATURES.groups.treble!) if (i.rung === 'minor' && Math.abs(i.key.count) <= 6) solid(i.id);
    expect(KEY_SIGNATURES.canUnlock!(keySigItem('ks:treble:C#'), s)).toBe(true);
    expect(KEY_SIGNATURES.canUnlock!(keySigItem('ks:bass:min:A'), s)).toBe(false); // the other clef is its own lane
  });
});

// ── guessers on the minor rung ──

/** A kid who has the whole major rung (names and spellings, up to six accidentals) at silver: the minor rung is next. */
function afterMajors(): StudentState {
  const state = KEY_SIG_MODE.engine.newStudent();
  for (const i of KEY_SIGNATURES.items.filter((x) => x.rung !== 'minor' && Math.abs(x.key.count) <= 6)) {
    Object.assign(state.items[i.id]!, { unlocked: true, best: 1, n: 8, c: 8, m: 4, s: 24 * 30, last: T0, rt: 1500 });
  }
  state.rtBaseline = 1500;
  return state;
}

const minorMedals = (state: StudentState) => KEY_SIGNATURES.items.filter((i) => i.rung === 'minor' && ['silver', 'gold'].includes(level(state.items[i.id]!))).length;

function runMinor(policy: (open: () => string[]) => Policy<string>, seed: number, sessions: number, groups: string[] = ['treble', 'bass']) {
  const { engine } = KEY_SIG_MODE;
  let state: StudentState | null = null;
  const spy = { ...KEY_SIG_MODE, engine: { ...engine, newStudent: () => (state = afterMajors()) } };
  const open = () => [...new Set(engine.set.items.filter((i) => state!.items[i.id]!.unlocked && (i as KeySigItem).rung === 'minor').map((i) => engine.answerOf(i.id)))];
  const r = simulate({ mode: spy, groups, policy: policy(open), sessions, seed });
  return { ...r, state: state! };
}

type MinorPick = (item: KeySigItem, target: string, open: string[], rng: () => number) => string;
/** Reads every major question perfectly (and spells every note perfectly); on a minor question does `minor`. */
const knowsMajors = (minor: MinorPick) => (open: () => string[]): Policy<string> => ({
  answer: (id, target, _e, _s, rng) => {
    const item = keySigItem(id);
    return { answer: item.rung === 'minor' ? minor(item, target, open(), rng) : target, rtMs: 900 + 100 * rng() };
  },
  pCorrect: () => 0,
});

const pickFrom = <T,>(xs: readonly T[], rng: () => number) => xs[Math.floor(rng() * xs.length)]!;

/** The answer a kid gets by going a third UP from the major (the wrong way round), spelled by letter and the signature. */
function thirdAbove(i: KeySigItem): string {
  const p = parseAnswerName(i.key.name)!;
  const letters = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;
  const letter = letters[(letters.indexOf(p.letter) + 2) % 7]!;
  const acc = accidentalFor(i.key.count, letter);
  return acc === 0 ? letter : `${letter}${acc > 0 ? '#' : 'b'}`;
}

describe('guardrails: the minor rung', () => {
  it('opens a whole bundle of seven different minor answers at once, the first time the majors are solid', () => {
    const state = afterMajors();
    KEY_SIG_MODE.engine.recordAnswer(state, 'ks:treble:G', 'correct', 'G', 900, T0);
    const open = KEY_SIGNATURES.groups.treble!.filter((i) => i.rung === 'minor' && state.items[i.id]!.unlocked).map(keySigAnswer);
    expect(open).toEqual(['A', 'E', 'B', 'F#', 'D', 'G', 'C']);
    expect(KEY_SIGNATURES.groups.bass!.filter((i) => i.rung === 'minor' && state.items[i.id]!.unlocked)).toHaveLength(0);
  });

  const cases: [string, ReturnType<typeof knowsMajors>][] = [
    ['guesses uniformly among the open minors', knowsMajors((_i, _t, open, rng) => pickFrom(open, rng))],
    ['answers the major key they just read (the relative major)', knowsMajors((i) => i.key.name)],
    ['always answers a third ABOVE the major (the wrong way round)', knowsMajors((i) => thirdAbove(i))],
  ];

  // PARTIAL KNOWLEDGE (not a guesser: they really know the relative-minor rule, by letter). They cannot be told apart from a
  // kid who knows the key except by the accidental, which on this rung is one binary choice. Measured and pinned as a
  // regression ceiling, and raised in the PR as an owner decision (see "Proposed decisions").
  const partial: [string, ReturnType<typeof knowsMajors>, number][] = [
    [
      'goes a third below by LETTER and flips a coin for the accidental',
      knowsMajors((i, _t, _o, rng) => {
        const letter = parseAnswerName(relativeMinor(i.key))!.letter;
        return rng() < 0.5 ? letter : `${letter}${i.key.count > 0 ? '#' : 'b'}`;
      }),
      2.5,
    ],
    ['goes a third below by letter and never writes an accidental', knowsMajors((i) => parseAnswerName(relativeMinor(i.key))!.letter), 14],
  ];
  it.each(partial)('partial knowledge: a kid who knows the majors and %s (ceiling, per 10 sessions)', { timeout: 120000 }, (name, policy, ceiling) => {
    let silver = 0;
    for (let seed = 1; seed <= 60; seed++) silver += minorMedals(runMinor(policy, seed, SESSIONS).state);
    console.log(`partial-knowledge "${name}", 10 sessions: minor medals per run`, silver / 60);
    expect(silver / 60).toBeLessThanOrEqual(ceiling);
  });

  it.each(cases)('a kid who knows the majors and %s earns <= 0.05 minor silver per 10 sessions', { timeout: 120000 }, (name, policy) => {
    let silver = 0;
    for (let seed = 1; seed <= SEEDS; seed++) silver += minorMedals(runMinor(policy, seed, SESSIONS).state);
    console.log(`minor guesser "${name}", 10 sessions: minor medals per run`, silver / SEEDS);
    expect(silver / SEEDS).toBeLessThanOrEqual(0.05);
  });

  it.each(['treble', 'bass'])('single-clef play (%s only): the uniform minor guesser still earns <= 0.05 minor silver per 10 sessions', { timeout: 120000 }, (clef) => {
    let silver = 0;
    for (let seed = 1; seed <= SEEDS; seed++) silver += minorMedals(runMinor(cases[0]![1], seed, SESSIONS, [clef]).state);
    expect(silver / SEEDS).toBeLessThanOrEqual(0.05);
  });

  it("...and at 60 sessions no more than Name It's informed-guesser rate plus 0.05", { timeout: 240000 }, () => {
    const reference = nameItLongRate();
    for (const [name, policy] of cases) {
      let silver = 0;
      for (let seed = 1; seed <= LONG_SEEDS; seed++) silver += minorMedals(runMinor(policy, seed, LONG_SESSIONS).state);
      console.log(`minor guesser "${name}", 60 sessions:`, silver / LONG_SEEDS, 'Name It informed:', reference);
      expect(silver / LONG_SEEDS, name).toBeLessThanOrEqual(reference + 0.05);
    }
  });

  it('an honest kid with the majors who says "?" the first time, then answers right (even with 3 to 15% slips), earns the minors', { timeout: 120000 }, () => {
    const space = keySigAnswerSpace().filter((a) => !a.includes(' '));
    for (const slip of [0, 0.03, 0.15]) {
      const seen = new Map<string, number>();
      const policy: Policy<string> = {
        answer: (id, target, _e, _s, rng) => {
          const item = keySigItem(id);
          if (item.rung !== 'minor') return { answer: target, rtMs: 900 + 100 * rng() };
          const n = (seen.get(id) ?? 0) + 1;
          seen.set(id, n);
          if (n <= 1) return { answer: null, rtMs: 1800 };
          return { answer: rng() < slip ? pickFrom(space.filter((a) => a !== target), rng) : target, rtMs: 900 + 100 * rng() };
        },
        pCorrect: () => 1,
      };
      let medals = 0;
      let opened = 0;
      const N = 20;
      for (let seed = 1; seed <= N; seed++) {
        seen.clear();
        const r = runMinor(() => policy, seed, 10);
        medals += minorMedals(r.state);
        opened += KEY_SIGNATURES.items.filter((i) => i.rung === 'minor' && r.state.items[i.id]!.unlocked).length;
      }
      console.log(`honest learner, slip ${slip}, 10 sessions after the majors: minors open`, opened / N, 'at silver or gold', medals / N);
      expect(medals / N, `slip ${slip}`).toBeGreaterThanOrEqual(slip > 0.1 ? 3 : 6);
    }
  });
});

describe('the key name beside a seven-accidental signature (#163)', () => {
  it('moves right of the signature and squeezes a long minor name so it never runs into the accidentals or off the staff', () => {
    for (const clef of ['treble', 'bass'] as const)
      for (const count of [6, -6, 7, -7]) {
        const svg = renderKeyStaff(count, clef, { label: 'A♭ minor', state: 'reveal' });
        const t = svg.querySelector('text')!;
        const x = Number(t.getAttribute('x'));
        const width = Number(t.getAttribute('textLength') ?? 8 * 14);
        expect(x - width / 2, `${count} ${clef}`).toBeGreaterThan(KEY_SIG_X + keySignatureWidth(count));
        expect(x + width / 2).toBeLessThanOrEqual(290);
      }
  });
});
