// Draws a key signature: the sharps or flats written right after the clef, at the standard line and space of
// each letter (see signatureNotes in src/core/keySignatures.ts). `renderKeyStaff` is a whole staff with a
// signature and at most one note (Key Signatures); `keySignatureGroup` is the part other staves reuse
// (renderStaffSequence's `keySignature` option). Colors come from CSS, like every staff drawing.

import { type Clef, type Note, ledgerLines, noteId, staffPosition } from '../core/music';
import { signatureNotes } from '../core/keySignatures';
import '../ui/keySignature.css';
import { GLYPHS } from './glyphs';
import { ACCIDENTAL_GLYPH, HEIGHT, K, NOTE_X, WIDTH, el, glyph, yOf } from './geometry';

/** Where the signature starts on a single-note staff: just right of the clef (22 + its 48 width + a gap). */
export const KEY_SIG_X = 78;
/** Horizontal distance between neighbouring accidentals: a sharp is 17.9 wide, so they overlap a little, as printed ones do. */
const STEP = 17;

/** Width (viewBox units) of a signature with `count` accidentals (signed); 0 for none. */
export function keySignatureWidth(count: number): number {
  if (count === 0) return 0;
  const glyphW = GLYPHS[count > 0 ? 'sharp' : 'flat'].bounds[2] * K;
  return (Math.abs(count) - 1) * STEP + glyphW;
}

/** The accidentals as one group starting at x. Each path knows its letter and staff position (for tests). */
export function keySignatureGroup(count: number, clef: Clef, x: number): SVGGElement {
  const g = el('g', { class: 'staff__keysig', 'data-count': count, 'data-x': Math.round(x) });
  signatureNotes(count, clef).forEach((n, i) => {
    const pos = staffPosition(n, clef);
    const p = glyph(ACCIDENTAL_GLYPH[n.acc!]!, x + i * STEP, yOf(pos), 'staff__keysig-acc');
    p.dataset.letter = n.letter;
    p.dataset.pos = String(pos);
    g.append(p);
  });
  return g;
}

export interface KeyStaffOptions {
  /** One note to read in this key (written with no accidental of its own). */
  note?: Note;
  state?: 'idle' | 'correct' | 'wrong' | 'reveal';
  /** Text shown beside the staff once answered (the key or note name). Never before. */
  label?: string;
}

/** "3 sharps", for screen readers: what the picture shows a sighted kid, never the key's name. */
const countWords = (count: number) =>
  count === 0 ? 'no sharps or flats' : `${Math.abs(count)} ${count > 0 ? 'sharp' : 'flat'}${Math.abs(count) === 1 ? '' : 's'}`;

export function renderKeyStaff(count: number, clef: Clef, opts: KeyStaffOptions = {}): SVGSVGElement {
  const { note } = opts;
  const svg = el('svg', {
    viewBox: `0 0 ${WIDTH} ${HEIGHT}`,
    class: `staff staff--keysig staff--${opts.state ?? 'idle'}`,
    role: 'img',
    'data-clef': clef,
    'aria-label': `${clef} clef, key signature with ${countWords(count)}${note ? `, and the note ${note.letter}` : ''}`,
  });
  if (note) svg.dataset.note = noteId(note);

  for (let line = 0; line <= 8; line += 2) svg.append(el('line', { x1: 10, x2: WIDTH - 10, y1: yOf(line), y2: yOf(line), class: 'staff__line' }));
  svg.append(el('line', { x1: 10, x2: 10, y1: yOf(8), y2: yOf(0), class: 'staff__line' }));
  svg.append(clef === 'treble' ? glyph('gClef', 22, yOf(2), 'staff__clef') : glyph('fClef', 22, yOf(6), 'staff__clef'));
  if (count !== 0) svg.append(keySignatureGroup(count, clef, KEY_SIG_X));

  if (note) {
    const pos = staffPosition(note, clef);
    const headW = GLYPHS.noteheadWhole.bounds[2] * K;
    for (const p of ledgerLines(pos)) {
      svg.append(el('line', { x1: NOTE_X - headW / 2 - 8, x2: NOTE_X + headW / 2 + 8, y1: yOf(p), y2: yOf(p), class: 'staff__ledger' }));
    }
    svg.append(glyph('noteheadWhole', NOTE_X - headW / 2, yOf(pos), 'staff__note'));
    if (opts.label) {
      const t = el('text', { x: NOTE_X + headW / 2 + 14, y: yOf(pos) + 8, class: 'staff__label' });
      t.textContent = opts.label;
      svg.append(t);
    }
  } else if (opts.label) {
    // A signature alone: the key's name where a note would be, in the free half of the staff.
    // Normally centred in the free half of the staff; with six or seven accidentals the signature reaches into it, so the
    // label moves right and (for a long one such as "A♭ minor") is squeezed to fit between the signature and the staff's end.
    const left = KEY_SIG_X + keySignatureWidth(count) + 12;
    const wide = [...opts.label].length * 14;
    const fits = 232 - wide / 2 >= left;
    const t = el('text', { x: fits ? 232 : (left + WIDTH - 12) / 2, y: yOf(4) + 9, 'text-anchor': 'middle', class: 'staff__label' });
    if (!fits && wide > WIDTH - 12 - left) {
      t.setAttribute('textLength', String(Math.floor(WIDTH - 12 - left)));
      t.setAttribute('lengthAdjust', 'spacingAndGlyphs');
    }
    t.textContent = opts.label;
    svg.append(t);
  }
  return svg;
}
