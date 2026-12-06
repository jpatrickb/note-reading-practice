// Pure layout for multi-note staves (src/render/staffSequence.ts): stem direction, chord head sides,
// accidental columns and horizontal spacing. No DOM and no glyph data (the renderer passes metrics
// in), so it is unit tested and coverage-gated with the rest of src/core.

import { type Accidental, ledgerLines } from './music';

export type NoteValue = 'whole' | 'half' | 'quarter' | 'eighth' | 'sixteenth';
export type StemDir = 'up' | 'down';

/** Length of each value in beats (a quarter note = 1), before any dot. */
export const VALUE_BEATS: Readonly<Record<NoteValue, number>> = { whole: 4, half: 2, quarter: 1, eighth: 0.5, sixteenth: 0.25 };
/** Beats an event lasts, with its augmentation dot if it has one. */
export const eventBeats = (value: NoteValue, dotted?: boolean) => VALUE_BEATS[value] * (dotted ? 1.5 : 1);
/** Flags (or beams) a value carries: 0 for quarter and longer. */
export const flagCount = (v: NoteValue): 0 | 1 | 2 => (v === 'eighth' ? 1 : v === 'sixteenth' ? 2 : 0);

export const STEM_WIDTH = 2.2;
/** How far a ledger line runs past the head on each side (viewBox units). */
export const LEDGER_OVERHANG = 8;
/** Beam thickness and the distance between beam centres, in staff positions (half spaces). */
export const BEAM_THICKNESS = 1;
export const BEAM_STEP = 1.5;
/** Length of a partial beam (a lone sixteenth next to an eighth), in viewBox units. */
export const BEAM_STUB = 11;

/** Stem length in staff positions (half spaces): 3.5 spaces. */
export const STEM_LENGTH = 7;
/** Staff position of the middle line, where stems flip direction. */
export const MIDDLE_LINE = 4;

/** Stems point down for notes on or above the middle line; for chords, by the average of the extremes. */
export function stemDirection(positions: readonly number[]): StemDir {
  const lo = Math.min(...positions);
  const hi = Math.max(...positions);
  return (lo + hi) / 2 >= MIDDLE_LINE ? 'down' : 'up';
}

/**
 * Which heads of a chord are drawn on the far side of the stem (true) so that heads a step apart
 * don't overlap. `sorted` is low → high. With the stem up the upper head of a second moves right;
 * with the stem down the lower head moves left. Returns one flag per position.
 */
export function shiftedSide(sorted: readonly number[], stem: StemDir): boolean[] {
  const out: boolean[] = sorted.map(() => false);
  if (stem === 'up') {
    for (let i = 1; i < sorted.length; i++) out[i] = sorted[i]! - sorted[i - 1]! === 1 && !out[i - 1];
  } else {
    for (let i = sorted.length - 2; i >= 0; i--) out[i] = sorted[i + 1]! - sorted[i]! === 1 && !out[i + 1];
  }
  return out;
}

/**
 * Where the stem runs, in staff positions: from the head it hangs on to its free end (at least to the
 * middle line). `extra` lengthens it (a note with two flags needs room for them).
 */
export function stemSpan(sorted: readonly number[], stem: StemDir, extra = 0): { from: number; to: number } {
  const lo = sorted[0]!;
  const hi = sorted[sorted.length - 1]!;
  return stem === 'up'
    ? { from: lo, to: Math.max(hi + STEM_LENGTH + extra, MIDDLE_LINE) }
    : { from: hi, to: Math.min(lo - STEM_LENGTH - extra, MIDDLE_LINE) };
}

/** Stem direction for a beamed group: set by the note farthest from the middle line (down on a tie). */
export function groupStemDirection(positions: readonly number[]): StemDir {
  let far = 0;
  for (const p of positions) {
    const d = p - MIDDLE_LINE;
    if (Math.abs(d) > Math.abs(far) || (Math.abs(d) === Math.abs(far) && d > 0)) far = d;
  }
  return far > 0 ? 'down' : far < 0 ? 'up' : 'down';
}

/** The beat unit notes are beamed within: one beat, or a dotted quarter in 3/8, 6/8, 9/8 and 12/8. */
export const beamUnit = (meter: readonly [number, number]) => (meter[1] === 8 && meter[0] % 3 === 0 ? 1.5 : 1);

export interface BeamItem {
  value: NoteValue;
  dotted?: boolean;
  rest?: boolean;
}

/**
 * Which events are beamed together: runs of consecutive eighths and sixteenths (a dotted eighth too)
 * that start and end inside one beat of the bar (see `beamUnit`). A rest, a longer note or a beat line
 * ends a group. `pickup` is the length of a short first bar (the bar then starts that much before the first note).
 * Returns groups of event indices (two or more each).
 */
export function beamGroups(items: readonly BeamItem[], meter: readonly [number, number] = [4, 4], pickup?: number): number[][] {
  const bar = (meter[0] * 4) / meter[1];
  const unit = beamUnit(meter);
  const eps = 1e-6;
  const groups: number[][] = [];
  let cur: number[] = [];
  let curKey = '';
  let t = pickup && pickup > 0 && pickup < bar ? bar - pickup : 0;
  const flush = () => {
    if (cur.length > 1) groups.push(cur);
    cur = [];
  };
  items.forEach((it, i) => {
    const d = eventBeats(it.value, it.dotted);
    const barIdx = Math.floor((t + eps) / bar);
    const inBar = t - barIdx * bar;
    const beatIdx = Math.floor((inBar + eps) / unit);
    const fits = inBar + d <= (beatIdx + 1) * unit + eps;
    if (flagCount(it.value) > 0 && !it.rest && fits) {
      const key = `${barIdx}:${beatIdx}`;
      if (key !== curKey) flush();
      curKey = key;
      cur.push(i);
    } else flush();
    t += d;
  });
  flush();
  return groups;
}

export interface BeamSegment {
  /** 0 = the main beam, 1 = the second beam (sixteenths). */
  level: 0 | 1;
  /** Horizontal extent (viewBox units). */
  xFrom: number;
  xTo: number;
  /** True for a partial beam (a lone sixteenth beside an eighth). */
  stub?: boolean;
}

/** The slice of a beam segment drawn with one event (so the beam takes that note's colour and dimming). */
export interface BeamPiece extends BeamSegment {
  /** Index into `SequenceLayout.beams`. */
  beam: number;
}

export interface BeamLayout {
  /** Event indices, left to right. */
  events: number[];
  dir: StemDir;
  /** The main beam's outer edge runs from (xFrom, posFrom) to (xTo, posTo): positions (half spaces), x in viewBox units. */
  xFrom: number;
  xTo: number;
  posFrom: number;
  posTo: number;
  segments: BeamSegment[];
}

/** Accidentals closer than this (in positions) in the same column would touch. */
export const ACCIDENTAL_CLEARANCE = 6;

/**
 * Column for each accidental, 0 = nearest the heads. As in printed music (Gould) the top accidental
 * goes first, then the bottom one, then the rest alternating inward; each takes the first column
 * where it clears the accidentals already there. Returns -1 for notes without one.
 */
export function accidentalColumns(positions: readonly number[], accs: readonly Accidental[]): number[] {
  const out = positions.map(() => -1);
  const cols: number[][] = [];
  const desc = positions.map((_, i) => i).filter((i) => accs[i]).sort((a, b) => positions[b]! - positions[a]!);
  const order: number[] = [];
  while (desc.length) {
    order.push(desc.shift()!);
    if (desc.length) order.push(desc.pop()!);
  }
  for (const i of order) {
    let c = 0;
    while (cols[c]?.some((p) => Math.abs(p - positions[i]!) < ACCIDENTAL_CLEARANCE)) c++;
    (cols[c] ??= []).push(positions[i]!);
    out[i] = c;
  }
  return out;
}

/** Sizes (in SVG user units) the renderer takes from the glyphs and the staff drawing. */
export interface LayoutMetrics {
  headWidth: (v: NoteValue) => number;
  accWidth: (a: Accidental) => number;
  /** Width of the rest glyph for a value. Optional: only needed when the phrase has rests. */
  restWidth?: (v: NoteValue) => number;
  /** Width of the flag glyph for 1 or 2 flags (stem up). Optional: only needed with eighths and sixteenths. */
  flagWidth?: (flags: 1 | 2) => number;
  /** Diameter of the augmentation dot, and the space between a head (or rest) and its dot. */
  dotWidth?: number;
  dotGap?: number;
  /** x where the first note's left edge may start (after the clef and key-signature slot). */
  startX: number;
  /** Space after the last note. */
  endPad: number;
  /** Smallest viewBox width. */
  minWidth: number;
  /** Widest viewBox before the staff scrolls. */
  maxWidth: number;
  /** Clear space between neighbouring events at minimum (eighths and sixteenths use less: see `padFor`). */
  minPad: number;
  /** Extra space around a bar line. */
  barPad: number;
  /** Space between a quarter note and the next at full spread. */
  quarterGap: number;
  /** Gap between an accidental and the head (near a ledger line the gap is `ledgerAccGap`). */
  accGap: number;
  ledgerAccGap: number;
  /** Extra space between accidental columns. */
  accPad: number;
}

export interface EventInput {
  /** Staff positions of the heads (empty for a rest). */
  positions: readonly number[];
  accs: readonly Accidental[];
  value: NoteValue;
  /** Augmentation dot (1.5 x the value). */
  dotted?: boolean;
  /** A rest of this value: no heads, no stem. */
  rest?: boolean;
}

export interface HeadLayout {
  /** Index into the event's input arrays. */
  index: number;
  pos: number;
  /** Centre x of the head, relative to the event's x. */
  x: number;
  shifted: boolean;
  /** Left x of the accidental glyph (relative to the event's x), if any. */
  accX: number | null;
  ledger: number[];
}

export interface EventLayout {
  /** x of the normal head column's centre. */
  x: number;
  value: NoteValue;
  rest: boolean;
  stem: StemDir | null;
  /** Stem x (relative to the event's x) and span in positions (null for whole notes). */
  stemX: number | null;
  stemSpan: { from: number; to: number } | null;
  heads: HeadLayout[];
  /** Flags on the stem: 0 when the note is beamed (or is a quarter or longer). */
  flags: 0 | 1 | 2;
  /** Index into `SequenceLayout.beams` when beamed. */
  beam: number | null;
  /** The part of the beam(s) drawn with this event: each main-beam or second-beam stretch is cut at the stems. */
  beamPieces: BeamPiece[];
  /** Augmentation dots: left x of the dot glyph relative to the event's x, and the staff position of each dot (always in a space). */
  dotX: number | null;
  dotPositions: number[];
  /** Extent from the event's left/right edge to x. */
  left: number;
  right: number;
  /** True when a head needs ledger lines (they run `LEDGER_OVERHANG` past the head: see `place`). */
  ledger: boolean;
}

export interface SequenceLayout {
  events: EventLayout[];
  /** x of each bar line, after the event index given in `bars`. */
  barXs: number[];
  /** Beamed groups (eighths and sixteenths sharing a beat). */
  beams: BeamLayout[];
  width: number;
  /** True when even compressed spacing doesn't fit `maxWidth`: the staff scrolls. */
  scroll: boolean;
}

/** How much longer a note lasts relative to a quarter, for proportional spacing. */
const NOMINAL: Record<NoteValue, number> = { sixteenth: 0.5, eighth: 0.7, quarter: 1, half: 1.4, whole: 1.8 };
const NOMINAL_DOTTED: Record<NoteValue, number> = { sixteenth: 0.62, eighth: 0.85, quarter: 1.2, half: 1.65, whole: 2 };
/** Spacing weight of a note value (a quarter = 1), for callers that size a staff before drawing it. */
export const nominalSpacing = (v: NoteValue, dotted = false) => (dotted ? NOMINAL_DOTTED : NOMINAL)[v];
/** Eighths and sixteenths sit closer than the usual minimum clear space. */
const padFor = (v: NoteValue, minPad: number) => (v === 'sixteenth' ? minPad * 0.3 : v === 'eighth' ? minPad * 0.5 : minPad);
/** The space a rest's dot goes in (above the middle line). */
const REST_DOT_POS = 5;

function layoutRest(e: EventInput, m: LayoutMetrics): EventLayout {
  const half = (m.restWidth?.(e.value) ?? 0) / 2;
  const dotX = e.dotted ? half + (m.dotGap ?? 0) : null;
  return {
    x: 0,
    value: e.value,
    rest: true,
    stem: null,
    stemX: null,
    stemSpan: null,
    heads: [],
    flags: 0,
    beam: null,
    beamPieces: [],
    dotX,
    dotPositions: e.dotted ? [REST_DOT_POS] : [],
    left: half,
    right: dotX === null ? half : dotX + (m.dotWidth ?? 0),
    ledger: false,
  };
}

function layoutEvent(e: EventInput, m: LayoutMetrics, forced: StemDir | undefined, beamed: boolean): EventLayout {
  if (e.rest) return layoutRest(e, m);
  const order = e.positions.map((_, i) => i).sort((a, b) => e.positions[a]! - e.positions[b]!);
  const sorted = order.map((i) => e.positions[i]!);
  const hw = m.headWidth(e.value);
  const stemmed = e.value !== 'whole';
  const stem = stemmed ? (forced ?? stemDirection(sorted)) : null;
  const sh = shiftedSide(sorted, stem ?? 'up');
  const dx = (k: number) => (sh[k] ? (stem === 'down' ? -hw : hw) : 0);
  const cols = accidentalColumns(
    order.map((i) => e.positions[i]!),
    order.map((i) => e.accs[i] ?? 0),
  );

  const leftEdge = Math.min(...sorted.map((_, k) => dx(k) - hw / 2));
  const hasLedger = sorted.some((p) => ledgerLines(p).length > 0);
  const gap = hasLedger ? m.ledgerAccGap : m.accGap;
  const colCount = Math.max(-1, ...cols) + 1;
  const colW: number[] = Array.from({ length: colCount }, () => 0);
  order.forEach((i, k) => {
    if (cols[k]! >= 0) colW[cols[k]!] = Math.max(colW[cols[k]!]!, m.accWidth(e.accs[i] ?? 0));
  });
  const colRight: number[] = [];
  let edge = leftEdge - gap;
  for (let c = 0; c < colCount; c++) {
    colRight.push(edge);
    edge -= colW[c]! + m.accPad;
  }
  const accLeft = colCount ? edge + m.accPad : leftEdge;

  const heads: HeadLayout[] = sorted.map((pos, k) => ({
    index: order[k]!,
    pos,
    x: dx(k),
    shifted: sh[k]!,
    accX: cols[k]! >= 0 ? colRight[cols[k]!]! - m.accWidth(e.accs[order[k]!] ?? 0) : null,
    ledger: ledgerLines(pos),
  }));
  const flags = stem && !beamed ? flagCount(e.value) : 0;
  const span = stem ? stemSpan(sorted, stem, flags === 2 ? 1 : 0) : null;
  const stemX = stem ? (stem === 'up' ? hw / 2 : -hw / 2) : null;
  let right = Math.max(...sorted.map((_, k) => dx(k) + hw / 2));
  // Dots sit just right of the heads, in the space above a line head (or on a space head).
  let dotX: number | null = null;
  let dotPositions: number[] = [];
  if (e.dotted) {
    dotX = right + (m.dotGap ?? 0);
    right = dotX + (m.dotWidth ?? 0);
    dotPositions = [...new Set(sorted.map((p) => (p % 2 === 0 ? p + 1 : p)))];
  }
  // A flag hangs out to the right of its stem (the stem's left edge plus the flag glyph's width).
  if (flags > 0 && stem && m.flagWidth) right = Math.max(right, (stem === 'up' ? hw / 2 - STEM_WIDTH : -hw / 2) + m.flagWidth(flags as 1 | 2));
  return {
    x: 0,
    value: e.value,
    rest: false,
    stem,
    stemX,
    stemSpan: span,
    heads,
    flags,
    beam: null,
    beamPieces: [],
    dotX,
    dotPositions,
    left: -Math.min(leftEdge, accLeft),
    right,
    ledger: hasLedger,
  };
}

/** Fits a beam over a group whose stems and x positions are known; sets each member's stem span. */
function layoutBeam(members: readonly number[], laid: EventLayout[], dir: StemDir, groupIndex: number): BeamLayout {
  const centre = (e: EventLayout) => e.x + e.stemX! + (dir === 'up' ? -STEM_WIDTH / 2 : STEM_WIDTH / 2);
  const cx = members.map((i) => centre(laid[i]!));
  const anchors = members.map((i) => {
    const ps = laid[i]!.heads.map((h) => h.pos);
    return dir === 'up' ? Math.max(...ps) : Math.min(...ps);
  });
  const levels = members.map((i) => flagCount(laid[i]!.value));
  const len = STEM_LENGTH + Math.max(...levels) - 1;
  const d = anchors[anchors.length - 1]! - anchors[0]!;
  const rising = anchors.every((a, k) => k === 0 || a >= anchors[k - 1]!);
  const falling = anchors.every((a, k) => k === 0 || a <= anchors[k - 1]!);
  // Gentle slant (at most one space across the beam) that follows the melody; a zigzag stays flat.
  const delta = (rising || falling) && Math.abs(d) >= 2 ? Math.max(-2, Math.min(2, d / 2)) : 0;
  const span = cx[cx.length - 1]! - cx[0]!;
  const slope = span > 0 ? delta / span : 0;
  const req = anchors.map((a, k) => {
    const want = dir === 'up' ? Math.max(a + len, MIDDLE_LINE) : Math.min(a - len, MIDDLE_LINE);
    return want - slope * (cx[k]! - cx[0]!);
  });
  const p0 = dir === 'up' ? Math.max(...req) : Math.min(...req);
  const posAt = (x: number) => p0 + slope * (x - cx[0]!);
  members.forEach((i, k) => {
    const e = laid[i]!;
    const ps = e.heads.map((h) => h.pos);
    e.stemSpan = dir === 'up' ? { from: Math.min(...ps), to: posAt(cx[k]!) } : { from: Math.max(...ps), to: posAt(cx[k]!) };
    e.flags = 0;
    e.beam = groupIndex;
    e.beamPieces = [];
  });
  const hw = STEM_WIDTH / 2;
  /** Add a stretch from member k0 to member k1 (inclusive); it is cut at each stem between them. */
  const add = (level: 0 | 1, k0: number, k1: number, xFrom: number, xTo: number, stub = false) => {
    const seg: BeamSegment = stub ? { level, xFrom, xTo, stub } : { level, xFrom, xTo };
    segments.push(seg);
    for (let k = k0; k <= k1; k++) {
      const from = k === k0 ? xFrom : cx[k]! - hw;
      const to = k === k1 ? xTo : cx[k + 1]! - hw;
      laid[members[k]!]!.beamPieces.push({ ...seg, xFrom: from, xTo: to, beam: groupIndex });
    }
  };
  const xFrom = cx[0]! - STEM_WIDTH / 2;
  const xTo = cx[cx.length - 1]! + STEM_WIDTH / 2;
  const segments: BeamSegment[] = [];
  add(0, 0, members.length - 1, xFrom, xTo);
  for (let k = 0; k < members.length; ) {
    if (levels[k]! < 2) {
      k++;
      continue;
    }
    let j = k;
    while (j + 1 < members.length && levels[j + 1]! >= 2) j++;
    if (j > k) add(1, k, j, cx[k]! - hw, cx[j]! + hw);
    else if (k > 0) add(1, k, k, cx[k]! - hw - BEAM_STUB, cx[k]! + hw, true);
    else add(1, k, k, cx[k]! - hw, cx[k]! + hw + BEAM_STUB, true);
    k = j + 1;
  }
  return { events: [...members], dir, xFrom, xTo, posFrom: posAt(xFrom), posTo: posAt(xTo), segments };
}

export interface LayoutTiming {
  /** Time signature (default 4/4): sets which notes share a beam. */
  meter?: readonly [number, number];
  /** Length in beats of a short first bar. */
  pickup?: number;
}

/**
 * Horizontal layout of a phrase. Spacing follows note values and shrinks (down to the minimum clear
 * space) to fit `maxWidth`; if it still doesn't fit, it stays readable and `scroll` is set.
 * `bars` lists event indices that a bar line follows.
 */
export function layoutSequence(events: readonly EventInput[], bars: readonly number[], m: LayoutMetrics, timing: LayoutTiming = {}): SequenceLayout {
  const groups = beamGroups(events, timing.meter, timing.pickup);
  const forced = new Map<number, StemDir>();
  const groupOf = new Map<number, number>();
  groups.forEach((g, gi) => {
    const dir = groupStemDirection(g.flatMap((i) => events[i]!.positions));
    for (const i of g) {
      forced.set(i, dir);
      groupOf.set(i, gi);
    }
  });
  const proto = events.map((e, i) => layoutEvent(e, m, forced.get(i), groupOf.has(i)));
  const barSet = new Set(bars.filter((b) => b >= 0 && b < events.length - 1));

  const place = (spread: number) => {
    const laid = proto.map((e) => ({ ...e, heads: e.heads.map((h) => ({ ...h })) }));
    const barXs: number[] = [];
    let x = m.startX + (laid[0]?.left ?? 0);
    laid.forEach((e, i) => {
      e.x = x;
      const next = laid[i + 1];
      if (!next) return;
      const bar = barSet.has(i);
      // Ledger lines run past the heads: keep neighbours' lines a hair apart even when spacing is squeezed.
      const ledgers = (e.ledger ? LEDGER_OVERHANG : 0) + (next.ledger ? LEDGER_OVERHANG : 0);
      const clear = e.right + next.left + padFor(e.value, m.minPad) + (bar ? m.barPad : 0);
      const floor = ledgers ? e.right + next.left + ledgers + 2 : 0;
      const nominal = (events[i]!.dotted ? NOMINAL_DOTTED : NOMINAL)[e.value];
      const advance = Math.max(clear, floor, nominal * m.quarterGap * spread);
      if (bar) barXs.push(x + e.right + (advance - e.right - next.left) / 2);
      x += advance;
    });
    const beams = groups.map((g, gi) => layoutBeam(g, laid, forced.get(g[0]!)!, gi));
    const last = laid[laid.length - 1];
    const width = Math.max(m.minWidth, last ? last.x + last.right + m.endPad : 0);
    return { events: laid, barXs, beams, width };
  };

  for (let step = 10; step >= 0; step--) {
    const r = place(step / 10);
    if (r.width <= m.maxWidth) return { ...r, scroll: false };
  }
  return { ...place(0.7), scroll: true };
}
