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
  soundingMidi,
  tonicTriad,
} from '../src/core/keySignatures';
import { type Clef, noteId, parseAnswerName, midi } from '../src/core/music';
import { renderStaffSequence } from '../src/render/staffSequence';
import { KEY_SIG_X, keySignatureWidth, renderKeyStaff } from '../src/render/keySignature';
import { GLYPHS } from '../src/render/glyphs';
import { yOf } from '../src/render/staff';
import { T0 } from './helpers';
import { type Policy, simulate } from './sim';

// ───────────────────────── geometry ─────────────────────────

/**
 * Standard engraving positions, written by hand from a reference (staff position: 0 = bottom line, 1 = first space,
 * 2 = second line ... 8 = top line, 9 = the space above the top line). NOT derived from the code under test.
 */
const REFERENCE: Record<Clef, { sharps: number[]; flats: number[] }> = {
  // F♯ on the top line, C♯ in the third space, G♯ above the staff, D♯ 4th line, A♯ 2nd space, E♯ top space, B♯ middle line.
  treble: { sharps: [8, 5, 9, 6, 3, 7, 4], flats: [4, 7, 3, 6, 2, 5] },
  // F♯ on the 4th line, C♯ 2nd space, G♯ top space, D♯ middle line, A♯ 1st space, E♯ 3rd space, B♯ 2nd line.
  bass: { sharps: [6, 3, 7, 4, 1, 5, 2], flats: [2, 5, 1, 4, 0, 3] },
};

describe('key signature positions', () => {
  it.each(['treble', 'bass'] as const)('sharps in %s sit where a standard reference puts them', (clef) => {
    for (let n = 1; n <= 6; n++) expect(signaturePositions(n, clef), `${n} sharps`).toEqual(REFERENCE[clef].sharps.slice(0, n));
  });

  it.each(['treble', 'bass'] as const)('flats in %s sit where a standard reference puts them', (clef) => {
    for (let n = 1; n <= 6; n++) expect(signaturePositions(-n, clef), `${n} flats`).toEqual(REFERENCE[clef].flats.slice(0, n));
  });

  it('pins the headline examples: F♯ on the top line in treble and on the 4th line in bass; B♭ on the middle line vs the 2nd line', () => {
    expect(signaturePositions(1, 'treble')).toEqual([8]); // top line
    expect(signaturePositions(1, 'bass')).toEqual([6]); // 4th line
    expect(signaturePositions(-1, 'treble')).toEqual([4]); // middle line
    expect(signaturePositions(-1, 'bass')).toEqual([2]); // 2nd line
  });

  it('puts every accidental in the right OCTAVE: treble F5 C5 G5 D5 A4 E5 B4, bass two octaves lower', () => {
    expect(signatureNotes(7 - 1, 'treble').map(noteId)).toEqual(['F#5', 'C#5', 'G#5', 'D#5', 'A#4', 'E#5']);
    expect(signatureNotes(6, 'bass').map(noteId)).toEqual(['F#3', 'C#3', 'G#3', 'D#3', 'A#2', 'E#3']);
    expect(signatureNotes(-6, 'treble').map(noteId)).toEqual(['Bb4', 'Eb5', 'Ab4', 'Db5', 'Gb4', 'Cb5']);
    expect(signatureNotes(-6, 'bass').map(noteId)).toEqual(['Bb2', 'Eb3', 'Ab2', 'Db3', 'Gb2', 'Cb3']);
  });

  it('every accidental stays inside the staff or just above it (no ledger lines), and a signature is the standard order of letters', () => {
    for (const clef of ['treble', 'bass'] as const)
      for (const n of [-6, -5, -4, -3, -2, -1, 1, 2, 3, 4, 5, 6]) for (const p of signaturePositions(n, clef)) expect(p >= 0 && p <= 9, `${n} in ${clef}`).toBe(true);
    expect(alteredLetters(7 - 1)).toEqual(['F', 'C', 'G', 'D', 'A', 'E']);
    expect(alteredLetters(-6)).toEqual(['B', 'E', 'A', 'D', 'G', 'C']);
  });

  it('refuses a signature it cannot draw', () => {
    expect(() => signatureNotes(7, 'treble')).toThrow(/Unsupported/);
    expect(() => signatureNotes(-7, 'bass')).toThrow(/Unsupported/);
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
    expect(shown('F#')).toBe('F♯');
    expect(shown('Bb')).toBe('B♭');
  });

  it('throws on an unknown key', () => expect(() => keyOf('C#')).toThrow(/Unknown key/));
});

// ───────────────────────── items and answers ─────────────────────────

describe('items', () => {
  const lane = (clef: Clef) => KEY_SIGNATURES.groups[clef]!;

  it('each clef lane asks 13 keys (including C, no accidentals) and 16 notes in a key', () => {
    for (const clef of ['treble', 'bass'] as const) {
      const items = lane(clef);
      expect(items.filter((i) => i.rung === 'name').map((i) => i.key.name)).toEqual(['G', 'F', 'D', 'Bb', 'C', 'A', 'Eb', 'E', 'Ab', 'B', 'Db', 'F#', 'Gb']);
      expect(items.filter((i) => i.rung === 'inKey')).toHaveLength(16);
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

  it('a name answer is the key; an inKey answer is the note with the signature applied (F in G major is F♯)', () => {
    expect(keySigAnswer(keySigItem('ks:treble:G'))).toBe('G');
    expect(keySigAnswer(keySigItem('ks:treble:G:F'))).toBe('F#');
    expect(keySigAnswer(keySigItem('ks:treble:G:C'))).toBe('C'); // not in the signature
    expect(keySigAnswer(keySigItem('ks:treble:F:B'))).toBe('Bb');
    expect(keySigAnswer(keySigItem('ks:bass:Ab:D'))).toBe('Db');
    expect(keySigAnswer(keySigItem('ks:bass:E:D'))).toBe('D#');
    expect(keySigAnswer(keySigItem('ks:treble:F#'))).toBe('F#');
    expect(keySigAnswer(keySigItem('ks:treble:Gb'))).toBe('Gb');
  });

  it('every key has one note its signature changes and one it leaves alone, so "add the accidental" is not a rule', () => {
    for (const key of ['G', 'F', 'D', 'Bb', 'A', 'Eb', 'E', 'Ab']) {
      for (const clef of ['treble', 'bass'] as const) {
        const items = lane(clef).filter((i) => i.rung === 'inKey' && i.key.name === key);
        expect(items.map((i) => accidentalFor(i.key.count, i.note!.letter) !== 0).sort()).toEqual([false, true]);
      }
    }
  });

  it('shows notes with no accidental of their own, inside the staff with no ledger lines', () => {
    for (const clef of ['treble', 'bass'] as const) {
      for (const i of lane(clef).filter((x) => x.rung === 'inKey')) {
        expect(i.note!.acc, i.id).toBeUndefined();
        const svg = renderKeyStaff(i.key.count, clef, { note: i.note });
        expect(svg.querySelectorAll('.staff__ledger'), i.id).toHaveLength(0);
        const pos = svg.querySelector('path.staff__note')!.getAttribute('transform')!;
        const y = Number(/translate\(([-\d.]+) ([-\d.]+)\)/.exec(pos)![2]);
        expect(y, i.id).toBeGreaterThanOrEqual(yOf(8));
        expect(y, i.id).toBeLessThanOrEqual(yOf(0));
      }
    }
  });

  it('ids are unique, labelled kindly, and the pad space holds every answer', () => {
    const space = new Set(keySigAnswerSpace());
    expect(space.size).toBe(21);
    for (const i of KEY_SIGNATURES.items) {
      expect(space.has(keySigAnswer(i)), i.id).toBe(true);
      expect(keySigLabel(i.id)).toMatch(/major/);
    }
    expect(keySigLabel('ks:treble:G')).toBe('G major (treble clef)');
    expect(keySigLabel('ks:bass:G:F')).toBe('F in G major (bass clef)');
  });

  it('does not put the answer in the prompt', () => {
    expect(keySigPrompt(keySigItem('ks:treble:G'))).toBe('Which major key is this?');
    expect(keySigPrompt(keySigItem('ks:treble:G:F'))).not.toMatch(/G|sharp|F/);
  });

  it('plays the tonic triad (relative pitch) and the note as it sounds in the key', () => {
    expect(tonicTriad(keyOf('G'))).toEqual([67, 71, 74]);
    expect(tonicTriad(keyOf('Bb'))).toEqual([70, 74, 77]);
    expect(tonicTriad(keyOf('C'))).toEqual([60, 64, 67]);
    expect(soundingMidi(keySigItem('ks:treble:G:F'))).toBe(78); // F♯5
    expect(soundingMidi(keySigItem('ks:treble:G:C'))).toBe(72);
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

  it('an inKey hint lists the changed letters and says why this note is or is not', () => {
    const f = keySigHint(item('ks:treble:G:F')).lines.join(' ');
    expect(f).toContain('F is in the list');
    expect(f).toContain('F♯');
    expect(keySigHint(item('ks:treble:G:C')).lines.join(' ')).toContain('C is not in the list, so it stays C');
  });

  it('answering with the other spelling of the same key says so kindly; other mistakes get no special text', () => {
    expect(keySigMistake(item('ks:treble:F#'), 'Gb')).toBe('G♭ and F♯ are the same piano key. This signature has 6 sharps, so we call it F♯.');
    expect(keySigMistake(item('ks:treble:Gb'), 'F#')).toContain('6 flats, so we call it G♭');
    expect(keySigMistake(item('ks:treble:G'), 'D')).toBeNull();
    expect(keySigMistake(item('ks:treble:G'), null)).toBeNull();
    expect(keySigMistake(item('ks:treble:G'), 'G')).toBeNull();
    expect(keySigMistake(item('ks:treble:G:F'), 'Gb')).toContain('same piano key');
  });

  it('an inKey answer with the right letter but the wrong accidental is told what the signature does', () => {
    expect(keySigMistake(item('ks:treble:G:F'), 'F')).toContain('puts a sharp on every F, in every octave');
    expect(keySigMistake(item('ks:treble:G:C'), 'C#')).toContain('does not change C');
  });

  it('shows a sharps/flats count for screen readers, never the key name', () => {
    for (const i of KEY_SIGNATURES.items) {
      const label = renderKeyStaff(i.key.count, i.clef, { note: i.note }).getAttribute('aria-label')!;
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
        const svg = renderKeyStaff(n, clef, { note: keySigItem('ks:treble:G:F').note });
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
    expect(renderKeyStaff(1, 'treble', { note: keySigItem('ks:treble:G:F').note, label: 'F♯' }).querySelector('text')!.textContent).toBe('F♯');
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

/** A learner model with every 'name' item strong, so the 'inKey' rung opens (a kid who already reads the keys). */
function afterNaming(): StudentState {
  const state = KEY_SIG_MODE.engine.newStudent();
  for (const i of KEY_SIGNATURES.items.filter((x) => x.rung === 'name' && ['G', 'F', 'D', 'Bb', 'C', 'A', 'Eb', 'E', 'Ab'].includes(x.key.name))) {
    Object.assign(state.items[i.id]!, { unlocked: true, best: 1, n: 8, c: 8, m: 4, s: 24 * 30, last: T0, rt: 1500 });
  }
  state.rtBaseline = 1500;
  return state;
}

/**
 * A guesser that reads the SIGNATURE's kind and the note's letter but cannot count or know the keys. Name
 * questions: uniform over the open answers whose signature has that kind (sharps / flats / none). inKey questions:
 * the note's letter, with or without the signature's accidental: a coin flip.
 */
function contextGuesser(open: () => Set<string>): Policy<string> {
  return {
    answer: (id, _t, _e, _s, rng) => {
      const item = keySigItem(id);
      const sign = Math.sign(item.key.count);
      if (item.rung === 'inKey') {
        const n = item.note!;
        const sharp = sign >= 0;
        const choices = [n.letter as string, `${n.letter}${sharp ? '#' : 'b'}`];
        return { answer: choices[Math.floor(rng() * 2)]!, rtMs: 250 + 100 * rng() };
      }
      const candidates = [...open()].filter((a) => {
        const k = KEYS.find((x) => x.name === a);
        return k ? Math.sign(k.count) === sign : false;
      });
      return { answer: candidates[Math.floor(rng() * candidates.length)] ?? 'C', rtMs: 250 + 100 * rng() };
    },
    pCorrect: () => 0,
  };
}

function contextRun(seed: number, primed: boolean) {
  const { engine } = KEY_SIG_MODE;
  let state: StudentState | null = null;
  const spy = { ...KEY_SIG_MODE, engine: { ...engine, newStudent: () => (state = primed ? afterNaming() : engine.newStudent()) } };
  const lane = engine.set.items;
  const open = () => new Set(lane.filter((i) => state!.items[i.id]!.unlocked && (i as KeySigItem).rung === 'name').map((i) => engine.answerOf(i.id)));
  return simulate({ mode: spy, groups: ['treble', 'bass'], policy: contextGuesser(open), sessions: SESSIONS, seed });
}

describe('guardrails: a guesser who reads the signature kind and the note letter', () => {
  it('on the naming rung, knowing only "sharps, flats or none" earns almost no medals (C aside) and unlocks nothing', () => {
    let silver = 0;
    let unlocked = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const r = contextRun(seed, false);
      // C (an empty signature) may legitimately shine: reading "no accidentals" is the skill. Count everything else.
      silver += KEY_SIGNATURES.items.filter((i) => i.key.name !== 'C' && ['silver', 'gold'].includes(level(r.state.items[i.id]!))).length;
      unlocked += r.unlocked;
    }
    // Measured 0.06 with all nine easy keys open (0.27 with seven, 1.2 with five: that is why nine open). Name It's bar is 0.05.
    expect(silver / SEEDS, 'medals per run, not counting C').toBeLessThanOrEqual(0.1);
    expect(unlocked / SEEDS, 'unlocks per run').toBeLessThanOrEqual(0.05);
  });

  it('on the notes-in-a-key rung, a coin flip between the plain letter and the signature accidental stays under a ceiling', () => {
    let silver = 0;
    for (let seed = 1; seed <= SEEDS; seed++) silver += contextRun(seed, true).silver;
    // KNOWN AND ACCEPTED: a note's letter is on screen (reading it is Name It's skill), so this guesser has two answers per
    // question, the letter and the letter with the signature's accidental. Measured 0.56 silver per run at ten sessions,
    // on a profile that already reads every key. It is the ceiling: it cannot silently get worse.
    expect(silver / SEEDS, 'silver per run').toBeLessThanOrEqual(0.8);
  });
});
