// Draws a phrase on a staff as SVG: a sequence of notes and chords (stacked Notes), with optional
// note values and stems, bar lines, a reading cursor, answer states and letter labels. Same Bravura
// glyphs and geometry as renderStaff (staff.ts); layout math lives in src/core/staffLayout.ts.
//
// Long phrases: spacing compresses first; if it still doesn't fit `maxWidth`, the SVG keeps a
// readable minimum size (`data-scroll`, CSS min-width) and the caller wraps it in an
// `overflow-x: auto` container (we scroll rather than wrap, so the cursor and note indexes stay on one line).

import { type Accidental, type Clef, type Note, noteId, spokenName, staffPosition } from '../core/music';
import {
  type BeamLayout,
  type BeamPiece,
  type LayoutMetrics,
  type NoteValue,
  type SequenceLayout,
  BEAM_STEP,
  BEAM_THICKNESS,
  MIDDLE_LINE,
  STEM_WIDTH,
  layoutSequence,
} from '../core/staffLayout';
import '../ui/staffSequence.css';
import { GLYPHS } from './glyphs';
import { ACCIDENTAL_GLYPH, HEIGHT, K, SP, el, glyph, yOf } from './geometry';
import { keySignatureGroup, keySignatureWidth } from './keySignature';

/** A rest: takes its place in the spacing, the beats and the cursor like a note, but has no pitch. */
export interface RestEvent {
  readonly rest: true;
}
/** One thing to read: a single note, a chord (notes stacked on the same beat) or a rest. */
export type StaffEvent = Note | readonly Note[] | RestEvent;
export type NoteState = 'idle' | 'right' | 'wrong' | 'reveal';

export interface SequenceOptions {
  /** Note value per event. Omitted: every event is a whole note (no stems), like the single-note staff. */
  beats?: readonly NoteValue[];
  /** An augmentation dot after each event (1.5 x its value). Omitted: no dots. */
  dotted?: readonly boolean[];
  /** Tie each event to the next (the same pitches; may cross a bar line): a tie arc curving away from the stems. */
  ties?: readonly boolean[];
  /** Time signature (default 4/4): decides which eighths and sixteenths share a beam (the beat, or the dotted quarter in 6/8). */
  meter?: readonly [number, number];
  /** Length in beats of a short first bar (the upbeat), so beams follow the beat. */
  pickup?: number;
  /** Draw a bar line after each of these event indices. */
  bars?: readonly number[];
  /** Reserve room after the clef for this many key-signature accidentals (filled in later by #50): see `.staff-seq__key-slot`. */
  keySignatureSlot?: number;
  /** Draw a key signature after the clef: signed accidental count (+3 = three sharps, -2 = two flats), at most 6. */
  keySignature?: number;
  /** Index of the event being read: highlighted. */
  cursor?: number;
  /** Answer state per event (default idle). Only answered events expose their note names in `aria-label`. */
  states?: readonly (NoteState | undefined)[];
  /** Text under each event (e.g. letters once answered). Pass undefined for events that shouldn't show one. */
  labels?: readonly (string | undefined)[];
  /** Widest viewBox (units) before the staff scrolls. Default 480: at the 1.8 minimum scale that is about 860px. */
  maxWidth?: number;
  /** Stretch the note spacing (default 1): a short phrase can then fill a wide card, drawn larger. */
  spacing?: number;
  /** Smallest drawn size (CSS px per viewBox unit); default MIN_SCALE. Songs on a phone go lower to fit 5-6 notes. */
  minScale?: number;
  /** Events to draw dimmed (about 35%): e.g. the notes outside the line being played. */
  dim?: readonly boolean[];
}

const KEY_ACC_WIDTH = 13;
/** Smallest rendered size: CSS px per viewBox unit (a half space is 9 units, so ~16px; Name It's is ~21px). */
export const MIN_SCALE = 1.8;
const DEFAULT_MAX_WIDTH = 480;
const MARK_ROOM = 28; // height reserved above an event for its ✓/✗
const CLEF_X = 22;
const HEAD_GLYPH: Record<NoteValue, 'noteheadWhole' | 'noteheadHalf' | 'noteheadBlack'> = {
  whole: 'noteheadWhole',
  half: 'noteheadHalf',
  quarter: 'noteheadBlack',
  eighth: 'noteheadBlack',
  sixteenth: 'noteheadBlack',
};
const REST_GLYPH = { whole: 'restWhole', half: 'restHalf', quarter: 'restQuarter', eighth: 'rest8th', sixteenth: 'rest16th' } as const;
const FLAG_GLYPH = { 1: { up: 'flag8thUp', down: 'flag8thDown' }, 2: { up: 'flag16thUp', down: 'flag16thDown' } } as const;
const LEDGER_OVERHANG = 8;
/** A tie's gap from the head's centre line, and its thickness at the middle, in viewBox units. */
const TIE_OFFSET = 0.6 * SP;
const TIE_THICKNESS = 4;

const isRestEvent = (e: StaffEvent): e is RestEvent => 'rest' in e;
const toNotes = (e: StaffEvent): readonly Note[] => (isRestEvent(e) ? [] : 'letter' in e ? [e] : e);
const answered = (s: NoteState | undefined) => s !== undefined && s !== 'idle';

export function renderStaffSequence(
  events: readonly StaffEvent[],
  clef: Clef,
  opts: SequenceOptions = {},
): SVGSVGElement {
  const groups = events.map(toNotes);
  const sigW = opts.keySignature ? keySignatureWidth(opts.keySignature) + 10 : 0;
  const keyW = sigW || (opts.keySignatureSlot ? opts.keySignatureSlot * KEY_ACC_WIDTH + 6 : 0);
  const metrics: LayoutMetrics = {
    headWidth: (v) => GLYPHS[HEAD_GLYPH[v]].bounds[2] * K,
    restWidth: (v) => GLYPHS[REST_GLYPH[v]].bounds[2] * K,
    flagWidth: (n) => GLYPHS[FLAG_GLYPH[n].up].bounds[2] * K,
    dotWidth: GLYPHS.augmentationDot.bounds[2] * K,
    dotGap: 0.45 * SP,
    accWidth: (a: Accidental) => {
      const g = ACCIDENTAL_GLYPH[a];
      return g ? GLYPHS[g].bounds[2] * K : 0;
    },
    startX: CLEF_X + GLYPHS.gClef.bounds[2] * K + keyW + 14,
    endPad: 22,
    minWidth: 220,
    maxWidth: opts.maxWidth ?? DEFAULT_MAX_WIDTH,
    minPad: 14,
    barPad: 16,
    quarterGap: 44 * (opts.spacing ?? 1),
    accGap: 4,
    ledgerAccGap: 10,
    accPad: 2,
  };
  // A note tied from the one before it keeps no accidental of its own (the tie carries it over).
  const tiedIn = (i: number, n: Note) => !!opts.ties?.[i - 1] && groups[i - 1]!.some((p) => noteId(p) === noteId(n));
  const accOf = groups.map((notes, i) => notes.map((n) => (tiedIn(i, n) ? 0 : (n.acc ?? 0)) as Accidental));
  const layout = layoutSequence(
    groups.map((notes, i) => ({
      positions: notes.map((n) => staffPosition(n, clef)),
      accs: accOf[i]!,
      value: opts.beats?.[i] ?? 'whole',
      ...(opts.dotted?.[i] ? { dotted: true } : {}),
      ...(isRestEvent(events[i]!) ? { rest: true } : {}),
    })),
    opts.bars ?? [],
    metrics,
    { meter: opts.meter, pickup: opts.pickup },
  );
  const ties = tieArcs(layout, groups, opts.ties ?? [], metrics);

  // Vertical extent: the usual 190 tall, grown for extreme ledger lines, stems and the label row.
  // Vertical extent of each event (heads, ledger lines, stem) and of the whole drawing: the usual 190
  // tall, grown for extreme notes. Room for a ✓/✗ above every event is always reserved, so the
  // drawing doesn't change height when an answer comes in.
  const extents = layout.events.map((e) => {
    let top = yOf(8) - 18;
    let bottom = yOf(0) + 18;
    for (const h of e.heads) {
      top = Math.min(top, yOf(h.pos) - SP);
      bottom = Math.max(bottom, yOf(h.pos) + SP);
    }
    if (e.stemSpan) {
      top = Math.min(top, yOf(Math.max(e.stemSpan.from, e.stemSpan.to)) - 4);
      bottom = Math.max(bottom, yOf(Math.min(e.stemSpan.from, e.stemSpan.to)) + 4);
    }
    return { top: top - 4, bottom: bottom + 4 };
  });
  const minY: number = Math.min(0, ...extents.map((x) => x.top - MARK_ROOM), ...ties.map((t) => t.top - 4));
  let maxY: number = Math.max(HEIGHT, ...extents.map((x) => x.bottom), ...ties.map((t) => t.bottom + 4));
  // Label row: a fixed 14 above the bottom of the standard drawing, or 30 below the lowest note
  // (maxY - SP is the lowest head's centre) so labels never collide with ledger-line notes or stems.
  const labelY = Math.max(HEIGHT - 14, maxY - SP + 30);
  if (opts.labels) maxY = Math.max(maxY, labelY + 12);

  const w = layout.width;
  const svg = el('svg', {
    viewBox: `0 ${minY} ${w} ${maxY - minY}`,
    class: 'staff staff--seq',
    role: 'group',
    'data-clef': clef,
    'data-count': events.length,
    'aria-label': `${clef} clef with ${events.length} ${events.length === 1 ? 'note' : 'notes'}`,
  });
  if (layout.scroll) {
    svg.dataset.scroll = '';
  }
  svg.style.setProperty('--staff-seq-w', `${Math.round(w * (opts.minScale ?? MIN_SCALE))}px`); // never drawn smaller than MIN_SCALE
  if (opts.cursor !== undefined) svg.dataset.cursor = String(opts.cursor);

  for (let line = 0; line <= 8; line += 2) {
    svg.append(el('line', { x1: 10, x2: w - 10, y1: yOf(line), y2: yOf(line), class: 'staff__line' }));
  }
  svg.append(el('line', { x1: 10, x2: 10, y1: yOf(8), y2: yOf(0), class: 'staff__line' }));
  for (const x of layout.barXs) svg.append(el('line', { x1: x, x2: x, y1: yOf(8), y2: yOf(0), class: 'staff__line staff-seq__bar' }));
  svg.append(clef === 'treble' ? glyph('gClef', CLEF_X, yOf(2), 'staff__clef') : glyph('fClef', CLEF_X, yOf(6), 'staff__clef'));
  if (opts.keySignature) svg.append(keySignatureGroup(opts.keySignature, clef, CLEF_X + GLYPHS.gClef.bounds[2] * K + 6));
  else if (opts.keySignatureSlot) {
    const x = CLEF_X + GLYPHS.gClef.bounds[2] * K + 6;
    svg.append(
      el('g', { class: 'staff-seq__key-slot', 'data-count': opts.keySignatureSlot, 'data-x': Math.round(x), 'data-width': keyW - 6 }),
    );
  }

  layout.events.forEach((ev, i) => {
    const notes = groups[i]!;
    const state = opts.states?.[i] ?? 'idle';
    const done = answered(state);
    const rest = ev.rest;
    const names = rest ? 'rest' : notes.map(spokenName).join(', ');
    const g = el('g', {
      class: `staff-seq__group staff-seq__group--${state}${opts.cursor === i ? ' staff-seq__group--cursor' : ''}${opts.dim?.[i] ? ' staff-seq__group--dim' : ''}`,
      role: 'img',
      'data-index': i,
      'data-note': notes.map(noteId).join(' '),
      'data-value': ev.value,
      // Note names only once answered: the DOM text must never give the answer away.
      'aria-label': rest ? `rest ${i + 1} of ${events.length}` : done ? names : `note ${i + 1} of ${events.length}`,
    });
    if (rest) g.setAttribute('data-rest', '');
    if (opts.dotted?.[i]) g.setAttribute('data-dotted', '');
    if (opts.cursor === i) {
      g.setAttribute('aria-current', 'true');
      g.append(
        el('rect', {
          x: ev.x - ev.left - 6,
          y: extents[i]!.top,
          width: ev.left + ev.right + 12,
          height: extents[i]!.bottom - extents[i]!.top,
          rx: 8,
          class: 'staff-seq__cursor',
        }),
      );
    }

    // Ledger lines: one line per position across every head that needs it.
    const ledgers = new Map<number, [number, number]>();
    for (const h of ev.heads) {
      const hw = metrics.headWidth(ev.value);
      const x1 = ev.x + h.x - hw / 2 - LEDGER_OVERHANG;
      const x2 = ev.x + h.x + hw / 2 + LEDGER_OVERHANG;
      for (const p of h.ledger) {
        const cur = ledgers.get(p);
        ledgers.set(p, cur ? [Math.min(cur[0], x1), Math.max(cur[1], x2)] : [x1, x2]);
      }
    }
    for (const [p, [x1, x2]] of ledgers) {
      g.append(el('line', { x1, x2, y1: yOf(p), y2: yOf(p), class: 'staff__ledger', 'data-pos': p }));
    }

    if (ev.stem && ev.stemSpan && ev.stemX !== null) {
      const dir = ev.stem === 'up' ? -1 : 1; // attach just above (up) or below (down) the head's centre
      const x = ev.x + ev.stemX + (ev.stem === 'up' ? -STEM_WIDTH / 2 : STEM_WIDTH / 2);
      if (ev.flags) {
        // Flag glyph: origin at the stem tip, left edge on the stem's left edge.
        const flag = glyph(FLAG_GLYPH[ev.flags][ev.stem], x - STEM_WIDTH / 2, yOf(ev.stemSpan.to), 'staff-seq__flag');
        flag.dataset.flags = String(ev.flags);
        g.append(flag);
      }
      g.append(
        el('line', {
          x1: x,
          x2: x,
          y1: yOf(ev.stemSpan.from) + dir * 3,
          y2: yOf(ev.stemSpan.to),
          class: 'staff-seq__stem',
          'data-stem': ev.stem,
        }),
      );
    }

    // Beam pieces: the stretch of each beam between this note's stem and the next (cut so the beam takes the note's colour).
    for (const piece of ev.beamPieces) g.append(beamPolygon(layout.beams[piece.beam]!, piece));

    const hw = metrics.headWidth(ev.value);
    for (const h of ev.heads) {
      const head = glyph(HEAD_GLYPH[ev.value], ev.x + h.x - hw / 2, yOf(h.pos), 'staff__note');
      head.dataset.note = noteId(notes[h.index]!);
      head.dataset.pos = String(h.pos);
      g.append(head);
      const acc = ACCIDENTAL_GLYPH[accOf[i]![h.index]!];
      if (acc && h.accX !== null) g.append(glyph(acc, ev.x + h.accX, yOf(h.pos), 'staff__note staff__accidental'));
    }
    if (rest) {
      const r = glyph(REST_GLYPH[ev.value], ev.x - ev.left, yOf(ev.value === 'whole' ? 6 : 4), 'staff__note staff-seq__rest');
      r.dataset.value = ev.value;
      g.append(r);
    }
    if (ev.dotX !== null) {
      for (const p of ev.dotPositions) g.append(glyph('augmentationDot', ev.x + ev.dotX, yOf(p), 'staff__note staff-seq__dot'));
    }

    if (state === 'right' || state === 'wrong') {
      // A ✓/✗ so right/wrong never relies on color alone (as in the tap-input staff).
      const m = el('text', {
        x: ev.x,
        y: extents[i]!.top - 6,
        'text-anchor': 'middle',
        class: `staff-seq__mark staff-seq__mark--${state}`,
      });
      m.textContent = state === 'right' ? '✓' : '✗';
      g.append(m);
    }

    const label = opts.labels?.[i];
    if (label) {
      const t = el('text', { x: ev.x, y: labelY, 'text-anchor': 'middle', class: 'staff__label staff-seq__label' });
      t.textContent = label;
      g.append(t);
    }
    svg.append(g);
  });
  for (const t of ties) {
    const arc = el('path', {
      d: t.d,
      class: `staff-seq__tie${opts.dim?.[t.from] ? ' staff-seq__tie--dim' : ''}`,
      'data-from': t.from,
      'data-dir': t.side,
    });
    svg.append(arc);
  }
  return svg;
}

/** The filled polygon for one stretch of a beam (see BeamPiece): thick band whose outer edge follows the beam line. */
function beamPolygon(beam: BeamLayout, piece: BeamPiece): SVGPolygonElement {
  const outer = (x: number) => yOf(beam.posFrom + ((beam.posTo - beam.posFrom) * (x - beam.xFrom)) / (beam.xTo - beam.xFrom));
  const shift = (piece.level * BEAM_STEP * SP) / 2;
  const thick = (BEAM_THICKNESS * SP) / 2;
  const sign = beam.dir === 'up' ? 1 : -1; // the second beam sits inside (toward the heads)
  const edge = (x: number) => outer(x) + sign * shift;
  const other = (x: number) => edge(x) + sign * thick;
  const r = (n: number) => Math.round(n * 100) / 100;
  const { xFrom: a, xTo: b } = piece;
  const pts = [`${r(a)},${r(edge(a))}`, `${r(b)},${r(edge(b))}`, `${r(b)},${r(other(b))}`, `${r(a)},${r(other(a))}`].join(' ');
  return el('polygon', { points: pts, class: 'staff-seq__beam', 'data-level': piece.level });
}

interface TieArc {
  from: number;
  side: 'above' | 'below';
  d: string;
  top: number;
  bottom: number;
}

/** Tie arcs between same-pitch heads of consecutive events: curving away from the stems, over any bar line between. */
function tieArcs(layout: SequenceLayout, groups: readonly (readonly Note[])[], ties: readonly boolean[], m: LayoutMetrics): TieArc[] {
  const out: TieArc[] = [];
  groups.forEach((notes, i) => {
    const next = groups[i + 1];
    if (!ties[i] || !next) return;
    const a = layout.events[i]!;
    const b = layout.events[i + 1]!;
    for (const h of a.heads) {
      const id = noteId(notes[h.index]!);
      const hn = b.heads.find((x) => noteId(next[x.index]!) === id);
      if (!hn) continue;
      const stem = a.stem ?? (h.pos >= MIDDLE_LINE ? 'down' : 'up'); // a whole note leans the way its stem would
      const side = stem === 'up' ? 'below' : 'above';
      const sign = side === 'below' ? 1 : -1;
      const hwA = m.headWidth(a.value);
      const hwB = m.headWidth(b.value);
      const x1 = (a.dotX === null ? a.x + h.x + hwA / 2 : a.x + a.dotX + (m.dotWidth ?? 0)) + 1.5;
      const x2 = b.x + hn.x - hwB / 2 - 1.5;
      if (x2 - x1 < 6) continue;
      const y = yOf(h.pos) + sign * TIE_OFFSET;
      const rise = Math.max(7, Math.min(16, (x2 - x1) * 0.18));
      const cx = (x1 + x2) / 2;
      const outer = y + sign * 2 * rise;
      const inner = y + sign * 2 * (rise - TIE_THICKNESS / 2);
      const f = (n: number) => Math.round(n * 100) / 100;
      const d = `M${f(x1)} ${f(y)}Q${f(cx)} ${f(outer)} ${f(x2)} ${f(y)}Q${f(cx)} ${f(inner)} ${f(x1)} ${f(y)}Z`;
      out.push({ from: i, side, d, top: Math.min(y, y + sign * rise), bottom: Math.max(y, y + sign * rise) });
    }
  });
  return out;
}

export interface MountedStaffSequence {
  /** Scrollable region to put in the page: keyboard-focusable, labelled, `overflow-x: auto`. */
  el: HTMLDivElement;
  svg: SVGSVGElement;
  /** Moves the reading cursor (undefined clears it) and scrolls it into view (smooth unless the kid prefers reduced motion). */
  setCursor(index: number | undefined): void;
  /** Scrolls so this event sits near the left edge of the view (just after the clef is not kept: the line starts here). */
  scrollToEvent(index: number): void;
  /** Re-draws with changed options (states, labels...), keeping the scroll position. */
  update(patch: Partial<SequenceOptions>): void;
}

/**
 * Renders a phrase inside a scroll region and keeps the cursor visible when it moves. Use this for
 * phrases that may scroll (songs); `renderStaffSequence` alone is enough for short ones.
 */
export function mountStaffSequence(
  events: readonly StaffEvent[],
  clef: Clef,
  opts: SequenceOptions = {},
  regionLabel = 'Music staff, scrolls sideways',
): MountedStaffSequence {
  let current = opts;
  const region = document.createElement('div');
  region.className = 'staff-seq-scroll';
  region.tabIndex = 0; // keyboard users can focus it and scroll with the arrow keys
  region.setAttribute('role', 'region');
  region.setAttribute('aria-label', regionLabel);
  const m: MountedStaffSequence = {
    el: region,
    svg: renderStaffSequence(events, clef, current),
    update(patch) {
      current = { ...current, ...patch };
      const next = renderStaffSequence(events, clef, current);
      m.svg.replaceWith(next);
      m.svg = next;
    },
    scrollToEvent(index) {
      const g = m.svg.querySelector(`.staff-seq__group[data-index="${index}"]`);
      if (!g) return;
      const left = g.getBoundingClientRect().left - region.getBoundingClientRect().left + region.scrollLeft;
      const target = Math.max(0, left - 24);
      if (typeof region.scrollTo === 'function') region.scrollTo({ left: target, behavior: typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      else region.scrollLeft = target;
    },
    setCursor(index) {
      m.update({ cursor: index });
      const box = m.svg.querySelector('rect.staff-seq__cursor');
      if (!box) return;
      const vbW = Number(m.svg.getAttribute('viewBox')!.split(' ')[2]);
      const scale = m.svg.getBoundingClientRect().width / vbW;
      const left = Number(box.getAttribute('x')) * scale;
      const right = left + Number(box.getAttribute('width')) * scale;
      const view = region.clientWidth;
      const margin = 24;
      if (left - margin >= region.scrollLeft && right + margin <= region.scrollLeft + view) return; // already visible
      const target = Math.max(0, (left + right) / 2 - view / 2);
      if (typeof region.scrollTo === 'function') region.scrollTo({ left: target, behavior: typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      else region.scrollLeft = target;
    },
  };
  region.append(m.svg);
  return m;
}
