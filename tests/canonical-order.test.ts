// Golden test for the canonical item order (what progress codes index by). The lists below are
// FROZEN COPIES, deliberately not imported from src: a code saved today must decode to the same items
// forever. If one of these tests fails, DON'T update the list: fix the source so existing indices
// stay put, and only APPEND new ids at the end of the list (and of the mode's CANONICAL_ORDER).

import { describe, expect, it } from 'vitest';
import { decodeProfile, encodeProfile } from '../src/core/codec';
import { createEngine, recall } from '../src/core/engine';
import { defineItemSet } from '../src/core/itemset';
import { ACCIDENTAL_ORDER, NAME_IT, TEACHING_ORDER } from '../src/core/items';
import { LETTER_MATH } from '../src/core/letters';
import { PLACE_IT } from '../src/core/placeIt';
import { ECHO } from '../src/core/echo';
import { KEY_SIGNATURES } from '../src/core/keySignatures';
import { KEY_TO_STAFF } from '../src/core/keyToStaff';
import { SNOWMAN } from '../src/core/snowman';
import { STEP_SKIP } from '../src/core/stepSkip';
import type { CoreMode } from '../src/core/modes';
import { WORD_SET } from '../src/core/wordDecoder';
import { T0 } from './helpers';

/** Name It: index 0..45 (the original 26, the #24 ledger notes, then the #34 sharps and flats). */
const NAME_IT_GOLDEN = [
  'name:treble:G4', 'name:treble:C4', 'name:treble:A4', 'name:treble:F4',
  'name:treble:E4', 'name:treble:B4', 'name:treble:D4', 'name:treble:C5',
  'name:treble:D5', 'name:treble:E5', 'name:treble:F5', 'name:treble:G5',
  'name:treble:A5', 'name:bass:F3', 'name:bass:G3', 'name:bass:E3',
  'name:bass:A3', 'name:bass:D3', 'name:bass:C3', 'name:bass:B2',
  'name:bass:G2', 'name:bass:A2', 'name:bass:C4', 'name:bass:B3',
  'name:bass:F2', 'name:bass:E2',
  // appended by #24 (two ledger lines)
  'name:treble:B5', 'name:treble:C6', 'name:treble:B3', 'name:treble:A3',
  'name:bass:D4', 'name:bass:E4', 'name:bass:D2', 'name:bass:C2',
  // appended by #34 (sharps and flats)
  'name:treble:F#4', 'name:treble:Bb4', 'name:treble:C#5', 'name:treble:Eb5', 'name:treble:G#4', 'name:treble:Ab5',
  'name:bass:F#3', 'name:bass:Bb2', 'name:bass:C#3', 'name:bass:Eb3', 'name:bass:G#2', 'name:bass:Ab3',
];

/** Letter Math: index 0..125 (18 rungs of 7), then 10 enharmonic items. */
const LETTER_MATH_GOLDEN = [
  'lm:after:C', 'lm:after:E', 'lm:after:A', 'lm:after:G', 'lm:after:D', 'lm:after:F', 'lm:after:B',
  'lm:before:D', 'lm:before:G', 'lm:before:B', 'lm:before:A', 'lm:before:E', 'lm:before:F', 'lm:before:C',
  'lm:skipUp:C', 'lm:skipUp:E', 'lm:skipUp:G', 'lm:skipUp:B', 'lm:skipUp:D', 'lm:skipUp:F', 'lm:skipUp:A',
  'lm:skipDown:C', 'lm:skipDown:A', 'lm:skipDown:F', 'lm:skipDown:D', 'lm:skipDown:B', 'lm:skipDown:G', 'lm:skipDown:E',
  'lm:up2:C', 'lm:up2:G', 'lm:up2:D', 'lm:up2:A', 'lm:up2:E', 'lm:up2:B', 'lm:up2:F',
  'lm:down2:C', 'lm:down2:G', 'lm:down2:D', 'lm:down2:A', 'lm:down2:E', 'lm:down2:B', 'lm:down2:F',
  'lm:up3:C', 'lm:up3:G', 'lm:up3:D', 'lm:up3:A', 'lm:up3:E', 'lm:up3:B', 'lm:up3:F',
  'lm:down3:C', 'lm:down3:G', 'lm:down3:D', 'lm:down3:A', 'lm:down3:E', 'lm:down3:B', 'lm:down3:F',
  'lm:up8:C', 'lm:up8:G', 'lm:up8:D', 'lm:up8:A', 'lm:up8:E', 'lm:up8:B', 'lm:up8:F',
  'lm:down8:C', 'lm:down8:G', 'lm:down8:D', 'lm:down8:A', 'lm:down8:E', 'lm:down8:B', 'lm:down8:F',
  'lm:up5:C', 'lm:up5:G', 'lm:up5:D', 'lm:up5:A', 'lm:up5:E', 'lm:up5:B', 'lm:up5:F',
  'lm:down5:C', 'lm:down5:G', 'lm:down5:D', 'lm:down5:A', 'lm:down5:E', 'lm:down5:B', 'lm:down5:F',
  'lm:up4:C', 'lm:up4:G', 'lm:up4:D', 'lm:up4:A', 'lm:up4:E', 'lm:up4:B', 'lm:up4:F',
  'lm:down4:C', 'lm:down4:G', 'lm:down4:D', 'lm:down4:A', 'lm:down4:E', 'lm:down4:B', 'lm:down4:F',
  'lm:up6:C', 'lm:up6:G', 'lm:up6:D', 'lm:up6:A', 'lm:up6:E', 'lm:up6:B', 'lm:up6:F',
  'lm:down6:C', 'lm:down6:G', 'lm:down6:D', 'lm:down6:A', 'lm:down6:E', 'lm:down6:B', 'lm:down6:F',
  'lm:up7:C', 'lm:up7:G', 'lm:up7:D', 'lm:up7:A', 'lm:up7:E', 'lm:up7:B', 'lm:up7:F',
  'lm:down7:C', 'lm:down7:G', 'lm:down7:D', 'lm:down7:A', 'lm:down7:E', 'lm:down7:B', 'lm:down7:F',
  // enharmonics (#35), indices 126..135
  'lm:enh:F#', 'lm:enh:Bb', 'lm:enh:C#', 'lm:enh:Eb', 'lm:enh:G#', 'lm:enh:Ab', 'lm:enh:Gb', 'lm:enh:A#', 'lm:enh:Db', 'lm:enh:D#',
];

/** Word Decoder: index 0..32 (21 treble words, then 12 bass words). */
const WORD_DECODER_GOLDEN = [
  // treble
  'word:treble:ACE', 'word:treble:AGE', 'word:treble:FACE', 'word:treble:CAFE', 'word:treble:CAB',
  'word:treble:BED', 'word:treble:FED', 'word:treble:BAG', 'word:treble:BEE', 'word:treble:EGG',
  'word:treble:ADD', 'word:treble:BEAD', 'word:treble:BEEF', 'word:treble:FADE', 'word:treble:EDGE',
  'word:treble:BADGE', 'word:treble:FACED', 'word:treble:DECADE', 'word:treble:FACADE',
  'word:treble:CABBAGE', 'word:treble:BAGGAGE',
  // bass
  'word:bass:AGED', 'word:bass:FED', 'word:bass:ADD', 'word:bass:FADE', 'word:bass:EDGED',
  'word:bass:FEED', 'word:bass:FADED', 'word:bass:ADDED', 'word:bass:ACE', 'word:bass:FACE',
  'word:bass:BAGGED', 'word:bass:BADGE',
];

/** Place It: index 0..23 (12 notes per clef; append new ones at the end). */
const PLACE_IT_GOLDEN = [
  'place:treble:G4', 'place:treble:C4', 'place:treble:A4', 'place:treble:F4',
  'place:treble:E4', 'place:treble:B4', 'place:treble:D4', 'place:treble:C5',
  'place:treble:D5', 'place:treble:E5', 'place:treble:F5', 'place:treble:G5',
  'place:bass:F3', 'place:bass:G3', 'place:bass:E3', 'place:bass:A3',
  'place:bass:D3', 'place:bass:C3', 'place:bass:B2', 'place:bass:G2',
  'place:bass:A2', 'place:bass:C4', 'place:bass:B3', 'place:bass:F2',
];

/** Snowman Chords: index 0..52 (21 natural: spell, treble, bass; then #46 quality 14 and hear 6; then #122 appended 12 chord pairs; never reorder). */
const SNOWMAN_GOLDEN = [
  ...['spell', 'treble', 'bass'].flatMap((lane) => ['C', 'G', 'F', 'A', 'D', 'E', 'B'].map((l) => `snow:${lane}:${l}`)),
  ...['C', 'G', 'D', 'F', 'A', 'E', 'B'].flatMap((l) => [`snow:quality:${l}:major`, `snow:quality:${l}:minor`]),
  ...['MMm', 'mMm', 'mmM', 'MmM', 'mMM', 'Mmm'].map((p) => `snow:hear:${p}`),
  // #122: twelve chord pairs
  ...['Bb:major+A:minor', 'Eb:major+D:minor', 'Bb:minor+D:major', 'Eb:minor+F:major', 'Eb:major+C:minor', 'F#:minor+G:major', 'Ab:major+E:minor', 'Db:major+B:minor', 'C:dim+F:major', 'G:aug+A:minor', 'D:aug+C:minor', 'B:dim+E:major'].map((k) => `snow:pair:${k}`),
];

/** Key to Staff: index 0..23 (same 12 notes per clef as Place It; append new ones at the end). */
/** Step or Skip: index 0..27 (14 treble, then 14 bass), 28..41 the by-ear lane (#109). */
const STEP_SKIP_GOLDEN = [
  'ss:treble:up2', 'ss:treble:up3', 'ss:treble:up4', 'ss:treble:down2', 'ss:treble:down3', 'ss:treble:down4', 'ss:treble:up5',
  'ss:treble:down5', 'ss:treble:up8', 'ss:treble:down8', 'ss:treble:up6', 'ss:treble:down6', 'ss:treble:up7', 'ss:treble:down7',
  'ss:bass:up2', 'ss:bass:up3', 'ss:bass:up4', 'ss:bass:down2', 'ss:bass:down3', 'ss:bass:down4', 'ss:bass:up5',
  'ss:bass:down5', 'ss:bass:up8', 'ss:bass:down8', 'ss:bass:up6', 'ss:bass:down6', 'ss:bass:up7', 'ss:bass:down7',
  // #109: by ear, appended
  'ss:hear:up2', 'ss:hear:up3', 'ss:hear:up5', 'ss:hear:up8', 'ss:hear:down2', 'ss:hear:down3', 'ss:hear:down5', 'ss:hear:down8',
  'ss:hear:up4', 'ss:hear:down4', 'ss:hear:up6', 'ss:hear:down6', 'ss:hear:up7', 'ss:hear:down7',
];

const KEY_TO_STAFF_GOLDEN = [
  'k2s:treble:G4', 'k2s:treble:C4', 'k2s:treble:A4', 'k2s:treble:F4',
  'k2s:treble:E4', 'k2s:treble:B4', 'k2s:treble:D4', 'k2s:treble:C5',
  'k2s:treble:D5', 'k2s:treble:E5', 'k2s:treble:F5', 'k2s:treble:G5',
  'k2s:bass:F3', 'k2s:bass:G3', 'k2s:bass:E3', 'k2s:bass:A3',
  'k2s:bass:D3', 'k2s:bass:C3', 'k2s:bass:B2', 'k2s:bass:G2',
  'k2s:bass:A2', 'k2s:bass:C4', 'k2s:bass:B3', 'k2s:bass:F2',
];

/** Echo: index 0..39 (5 rounds of 8 offsets; append new ones at the end). */
const ECHO_GOLDEN = [
  'echo:stepUp:C', 'echo:stepDown:G', 'echo:skipUp:F', 'echo:skipDown:D', 'echo:fifthUp:A', 'echo:fifthDown:C', 'echo:octaveUp:G', 'echo:octaveDown:F',
  'echo:stepUp:G', 'echo:stepDown:F', 'echo:skipUp:D', 'echo:skipDown:A', 'echo:fifthUp:C', 'echo:fifthDown:G', 'echo:octaveUp:F', 'echo:octaveDown:D',
  'echo:stepUp:F', 'echo:stepDown:D', 'echo:skipUp:A', 'echo:skipDown:C', 'echo:fifthUp:G', 'echo:fifthDown:F', 'echo:octaveUp:D', 'echo:octaveDown:A',
  'echo:stepUp:D', 'echo:stepDown:A', 'echo:skipUp:C', 'echo:skipDown:G', 'echo:fifthUp:F', 'echo:fifthDown:D', 'echo:octaveUp:A', 'echo:octaveDown:C',
  'echo:stepUp:A', 'echo:stepDown:C', 'echo:skipUp:G', 'echo:skipDown:F', 'echo:fifthUp:D', 'echo:fifthDown:A', 'echo:octaveUp:C', 'echo:octaveDown:G',
];

const ECHO_LATER_GOLDEN = [
  'echo:fourthUp:C', 'echo:fourthDown:G', 'echo:sixthUp:F', 'echo:sixthDown:D', 'echo:fourthUp:G', 'echo:fourthDown:F', 'echo:sixthUp:D', 'echo:sixthDown:A',
  'echo:fourthUp:F', 'echo:fourthDown:D', 'echo:sixthUp:A', 'echo:sixthDown:C', 'echo:fourthUp:D', 'echo:fourthDown:A', 'echo:sixthUp:C', 'echo:sixthDown:G',
  'echo:fourthUp:A', 'echo:fourthDown:C', 'echo:sixthUp:G', 'echo:sixthDown:F', 'echo:halfUp:C', 'echo:halfDown:D', 'echo:halfUp:D', 'echo:halfDown:G',
  'echo:halfUp:F', 'echo:halfDown:A', 'echo:halfUp:G', 'echo:halfUp:A', 'echo:stepUp:E', 'echo:stepDown:B', 'echo:skipUp:G3', 'echo:skipDown:D3',
  'echo:fifthUp:C5', 'echo:fifthDown:E', 'echo:octaveUp:B', 'echo:octaveDown:G3', 'echo:stepUp:B', 'echo:stepDown:G3', 'echo:skipUp:D3', 'echo:skipDown:C5',
  'echo:fifthUp:E', 'echo:fifthDown:B', 'echo:octaveUp:G3', 'echo:octaveDown:D3', 'echo:stepUp:G3', 'echo:stepDown:D3', 'echo:skipUp:C5', 'echo:skipDown:E',
  'echo:fifthUp:B', 'echo:fifthDown:G3', 'echo:octaveUp:D3', 'echo:octaveDown:C5', 'echo:stepUp:D3', 'echo:stepDown:C5', 'echo:skipUp:E', 'echo:skipDown:B',
  'echo:fifthUp:G3', 'echo:fifthDown:D3', 'echo:octaveUp:C5', 'echo:octaveDown:E', 'echo:stepUp:C5', 'echo:stepDown:E', 'echo:skipUp:B', 'echo:skipDown:G3',
  'echo:fifthUp:D3', 'echo:fifthDown:C5', 'echo:octaveUp:E', 'echo:octaveDown:B',
];

/** Key Signatures: index 0..41 (per clef: 9 keys, 8 three-note spellings, then the four keys with 5 and 6 accidentals). */
const KEY_SIGNATURES_GOLDEN = [
  'ks:treble:G', 'ks:treble:F', 'ks:treble:D', 'ks:treble:Bb', 'ks:treble:C', 'ks:treble:A', 'ks:treble:Eb', 'ks:treble:E', 'ks:treble:Ab',
  'ks:treble:in:G', 'ks:treble:in:F', 'ks:treble:in:D', 'ks:treble:in:Bb', 'ks:treble:in:A', 'ks:treble:in:Eb', 'ks:treble:in:E', 'ks:treble:in:Ab',
  'ks:treble:B', 'ks:treble:Db', 'ks:treble:F#', 'ks:treble:Gb',
  'ks:bass:G', 'ks:bass:F', 'ks:bass:D', 'ks:bass:Bb', 'ks:bass:C', 'ks:bass:A', 'ks:bass:Eb', 'ks:bass:E', 'ks:bass:Ab',
  'ks:bass:in:G', 'ks:bass:in:F', 'ks:bass:in:D', 'ks:bass:in:Bb', 'ks:bass:in:A', 'ks:bass:in:Eb', 'ks:bass:in:E', 'ks:bass:in:Ab',
  'ks:bass:B', 'ks:bass:Db', 'ks:bass:F#', 'ks:bass:Gb',
];

const KEY_SIGNATURES_MINOR_GOLDEN = ['treble', 'bass'].flatMap((c) =>
  ['A', 'E', 'B', 'F#', 'D', 'G', 'C', 'C#', 'G#', 'D#', 'F', 'Bb', 'Eb', 'A#', 'Ab'].map((k) => `ks:${c}:min:${k}`),
);

describe('canonical item order is pinned', () => {
  it('Echo: every item keeps its index', () => {
    const ids = ECHO.items.map((i) => i.id);
    expect(ids.slice(0, ECHO_GOLDEN.length)).toEqual(ECHO_GOLDEN);
    // #163, appended: leaps of three and five keys (40..59), black-key half steps (60..67), wider references (68..107)
    expect(ids.slice(ECHO_GOLDEN.length)).toEqual(ECHO_LATER_GOLDEN);
  });

  it('Snowman Chords: every item keeps its index (the 21 natural ones first, major and minor appended)', () => {
    expect(SNOWMAN.items.map((i) => i.id)).toEqual(SNOWMAN_GOLDEN);
  });

  it('Key Signatures: every item keeps its index', () => {
    const ids = KEY_SIGNATURES.items.map((i) => i.id);
    expect(ids.slice(0, KEY_SIGNATURES_GOLDEN.length)).toEqual(KEY_SIGNATURES_GOLDEN);
    // #163, appended: seven accidentals (index 42..45), then the minor keys (46..77)
    expect(ids.slice(42, 46)).toEqual(['ks:treble:C#', 'ks:treble:Cb', 'ks:bass:C#', 'ks:bass:Cb']);
    expect(ids.slice(46)).toEqual(KEY_SIGNATURES_MINOR_GOLDEN);
  });

  it('Key to Staff: every item keeps its index', () => {
    expect(KEY_TO_STAFF.items.map((i) => i.id)).toEqual(KEY_TO_STAFF_GOLDEN);
  });

  it('Place It: every item keeps its index', () => {
    expect(PLACE_IT.items.map((i) => i.id)).toEqual(PLACE_IT_GOLDEN);
  });

  it('Name It: every item keeps its index', () => {
    expect(NAME_IT.items.map((i) => i.id)).toEqual(NAME_IT_GOLDEN);
    NAME_IT_GOLDEN.forEach((id, idx) => expect(NAME_IT.items.indexOf(NAME_IT.get(id)), id).toBe(idx));
  });

  it('Letter Math: every item keeps its index', () => {
    expect(LETTER_MATH.items.map((i) => i.id)).toEqual(LETTER_MATH_GOLDEN);
    LETTER_MATH_GOLDEN.forEach((id, idx) => expect(LETTER_MATH.items.indexOf(LETTER_MATH.get(id)), id).toBe(idx));
  });

  it('Step or Skip: every item keeps its index', () => {
    expect(STEP_SKIP.items.map((i) => i.id)).toEqual(STEP_SKIP_GOLDEN);
  });

  it('Word Decoder: every item keeps its index (and the word lists may be reordered freely)', () => {
    expect(WORD_SET.items.map((i) => i.id)).toEqual(WORD_DECODER_GOLDEN);
    WORD_DECODER_GOLDEN.forEach((id, idx) => expect(WORD_SET.items.indexOf(WORD_SET.get(id)), id).toBe(idx));
    // The teaching order is a different list: here the first treble words are not the first indices.
    expect(WORD_SET.groups.treble!.map((i) => i.id)).not.toEqual(WORD_DECODER_GOLDEN.slice(0, 21));
  });

  it('the canonical order is independent of the teaching order', () => {
    // Teaching order is per lane and editable; the canonical list is its own thing.
    expect(NAME_IT.groups.treble!.map((i) => i.id.split(':')[2])).toEqual([...TEACHING_ORDER.treble, ...ACCIDENTAL_ORDER.treble]);
    expect(NAME_IT.items.slice(0, 13).map((i) => i.id)).toEqual(NAME_IT.groups.treble!.slice(0, 13).map((i) => i.id));
  });
});

/** A small two-lane set, optionally with `extra` teaching entries spliced into the middle of lane a. */
function makeSet(extra: string[], order?: string[]) {
  const lane = (name: string, ids: string[]) => ids.map((n) => ({ id: `${name}:${n}` }));
  const a = ['1', '2', '3'];
  a.splice(1, 0, ...extra);
  return defineItemSet({
    id: 'tiny',
    groups: { a: lane('a', a), b: lane('b', ['1', '2', '3']) },
    ...(order ? { order } : {}),
    groupOf: (i) => i.id[0]!,
    answerOf: () => 'C',
  });
}
const BASE_ORDER = ['a:1', 'a:2', 'a:3', 'b:1', 'b:2', 'b:3'];

describe('growing a set (the reason `order` exists)', () => {
  it('appending to the FIRST lane via `order` leaves every existing index unchanged', () => {
    const before = makeSet([], BASE_ORDER);
    const after = makeSet(['x'], [...BASE_ORDER, 'a:x']);
    BASE_ORDER.forEach((id, idx) => {
      expect(before.items[idx]!.id).toBe(id);
      expect(after.items[idx]!.id, id).toBe(id);
    });
    expect(after.items.at(-1)!.id).toBe('a:x');
    // ...while teaching it in the middle of lane a.
    expect(after.groups.a!.map((i) => i.id)).toEqual(['a:1', 'a:x', 'a:2', 'a:3']);
  });

  it('without `order`, the same change would shift every later lane (the bug `order` prevents)', () => {
    const before = makeSet([]);
    const after = makeSet(['x']);
    expect(before.items.map((i) => i.id).indexOf('b:1')).toBe(3);
    expect(after.items.map((i) => i.id).indexOf('b:1')).toBe(4);
  });

  it('a saved progress code still decodes onto the same items after a lane grows', () => {
    const modeOf = (set: ReturnType<typeof makeSet>): CoreMode => ({ id: 'tiny', tag: 77, engine: createEngine(set) });
    const old = modeOf(makeSet([], BASE_ORDER));
    const grown = modeOf(makeSet(['x'], [...BASE_ORDER, 'a:x']));
    const state = old.engine.newStudent();
    for (const id of ['a:1', 'b:1', 'b:2']) {
      for (let k = 0; k < 4; k++) old.engine.recordAnswer(state, id, 'correct', 'C', 1500, T0 + k * 1000);
    }
    const code = encodeProfile({ tiny: state }, T0 + 5000, [old]);
    const decoded = decodeProfile(code, T0 + 5000, [grown]).tiny!;
    for (const id of BASE_ORDER) {
      const was = state.items[id]!;
      const now = decoded.items[id]!;
      expect([id, now.unlocked, now.best, now.n, now.c]).toEqual([id, was.unlocked, was.best, was.n, was.c]);
      expect(Math.abs(recall(now, T0 + 5000) - recall(was, T0 + 5000)), id).toBeLessThan(0.05);
    }
    expect(decoded.items['a:x']!.n).toBe(0);
  });

  it('refuses a set whose order is not exactly its items (so a new item can’t silently shift others)', () => {
    expect(() => makeSet(['x'], BASE_ORDER)).toThrow(/a:x is missing from the order/);
    expect(() => makeSet([], [...BASE_ORDER, 'a:nope'])).toThrow(/unknown item a:nope/);
    expect(() => makeSet([], [...BASE_ORDER, 'a:1'])).toThrow(/Duplicate ids in the order/);
  });
});
