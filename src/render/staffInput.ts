// Interactive staff: kids answer by putting a note on a line or space (Place It, Key to Staff,
// Snowman Chords, the compose sandbox).
//
// Pointer model (one answer per tap, however long the finger stays down): pressing shows a "ghost"
// note snapped to the nearest position, sliding moves it, lifting commits it. Sliding off the staff
// or a system pointercancel drops the ghost without answering. Keyboard: ↑/↓ move the ghost, Enter
// or Space commits, Esc cancels. No sound here; modes play sounds from onAnswer.

import { type Clef, type Note, ledgerLines, noteAtPosition, noteId, staffPosition } from '../core/music';
import { type GhostSpot, captureRadius, nearestGhost, place, shiftedHeads, snapPosition, spokenPosition, stepPosition, toViewBox } from '../core/staffTap';
import { GLYPHS } from './glyphs';
import { ACCIDENTAL_GLYPH, STAFF_GEOMETRY as G, el, glyph, yOf } from './geometry';
import '../ui/staffInput.css';

export interface StaffInputOptions {
  clef: Clef;
  /** Lowest and highest staff positions offered (0 = bottom line, 8 = top line), incl. ledger positions. */
  lowPos: number;
  highPos: number;
  /** Notes already drawn that can't be moved (e.g. the snowman's bottom ball). */
  fixed?: Note[];
  /** How many notes the kid places before onAnswer fires (default 1). */
  maxPlaced?: number;
  /** Called once with the placed positions (low → high) when `maxPlaced` notes are placed. Input then locks until reset(). */
  onAnswer: (positions: number[]) => void;
  /**
   * "Pick" mode (the compose sandbox): every tap on an open position calls `onPick` and nothing is kept on the
   * staff or locked; a tap on a closed position calls `onClosed`. Closed positions are drawn muted with a mark.
   */
  pick?: {
    isOpen: (pos: number) => boolean;
    onPick: (pos: number) => void;
    onClosed: (pos: number) => void;
    /** Most open ghosts shown at once. More are split into pages (lowest notes first) with Lower/Higher buttons. Default: no paging. */
    perPage?: number;
  };
}

export interface StaffInput {
  el: HTMLElement;
  /** Colors a note right or wrong and adds ✓/✗ (draws the note if it isn't placed). */
  mark(pos: number, kind: 'right' | 'wrong'): void;
  /** Shows the correct note(s) beside the kid's, with an optional label (e.g. "G"). */
  reveal(positions: number[], label?: string): void;
  setEnabled(enabled: boolean): void;
  /** Clears placed notes, marks, the reveal and the ghost, and re-enables input. */
  reset(): void;
  /** Positions placed so far, low → high. */
  readonly placed: readonly number[];
}

const NOTE_X = 150; // further left than renderStaff's, to leave room for a revealed answer beside the kid's note
const HEAD_W = GLYPHS.noteheadWhole.bounds[2] * G.glyphScale;
const LEDGER_OVERHANG = 8;
/** Where the clef ends; the ghost band starts here so it never tints the clef. */
const CLEF_END = Math.ceil(22 + Math.max(GLYPHS.gClef.bounds[2], GLYPHS.fClef.bounds[2]) * G.glyphScale) + 4;
const GUTTER_X = CLEF_END + 10;
const PIP_R = 6;
/** Pick mode: each open position's faint head is this wide, in its own column this far apart (no overlap). */
const GHOST_SCALE = 0.6;
export const GHOST_W = GLYPHS.noteheadWhole.bounds[2] * G.glyphScale * GHOST_SCALE;
const GHOST_STEP = Math.ceil(GHOST_W) + 3;
const GHOST_PAD = 14;
/** Pick mode spreads the ghosts of a page across the staff, at most this far apart (viewBox units). */
const GHOST_MAX_STEP = 40;
const REVEAL_X = NOTE_X + HEAD_W * 2.4;
/** Pointer slack (CSS px) outside the staff before a slide counts as "slid off" (cancel). */
const SLIDE_OFF_SLACK = 36;
/**
 * Pick mode: a tap picks the open ghost nearest in 2D if one is within its capture radius, else the row at the
 * tap's height, as before. The radius is just over half the gap to the nearest neighbouring ghost, between these
 * (CSS px): 22 is a 44px target, 36 keeps a tap on a locked line near the ghosts from always being swallowed.
 */
export const GHOST_CAPTURE_MIN_PX = 22;
export const GHOST_CAPTURE_MAX_PX = 36;
/** Smallest height of one position band on screen (CSS px); the staff never renders smaller. */
const MIN_BAND_PX = 16;

const CLEF_GLYPH = { treble: { name: 'gClef', pos: 2 }, bass: { name: 'fClef', pos: 6 } } as const;

/** Vertical extent of the drawing in viewBox units: every offered position, the staff and the clef. */
function verticalBox(clef: Clef, low: number, high: number): { top: number; bottom: number } {
  const c = CLEF_GLYPH[clef];
  const [, gyMin, , gyMax] = GLYPHS[c.name].bounds;
  const clefTop = yOf(c.pos) - gyMax * G.glyphScale;
  const clefBottom = yOf(c.pos) - gyMin * G.glyphScale;
  const top = Math.min(yOf(Math.max(high, 8)) - G.space, clefTop - 4);
  const bottom = Math.max(yOf(Math.min(low, 0)) + G.space, clefBottom + 4);
  return { top: Math.floor(top), bottom: Math.ceil(bottom) };
}

export function createStaffInput(opts: StaffInputOptions): StaffInput {
  const { clef, lowPos: low, highPos: high, onAnswer } = opts;
  if (low > high) throw new Error(`lowPos ${low} is above highPos ${high}`);
  const max = Math.max(1, opts.maxPlaced ?? 1);
  const fixed = (opts.fixed ?? []).map((n) => ({ note: n, pos: staffPosition(n, clef) }));
  const fixedPos = fixed.map((f) => f.pos);

  let placed: number[] = [];
  let ghost: number | null = null;
  let enabled = true;
  let activePointer: number | null = null;
  const marks = new Map<number, 'right' | 'wrong'>();
  let revealed: { positions: number[]; label?: string } | null = null;

  // ----- DOM -----
  const { top, bottom } = verticalBox(clef, low, high);
  // Pick mode lays the open positions out left to right (one column each), widening the drawing when many are open.
  const openPos = opts.pick ? Array.from({ length: high - low + 1 }, (_, i) => low + i).filter((p) => opts.pick!.isOpen(p)) : [];
  // With many open notes they are split into evenly sized pages, so the ghosts stay far enough apart to tap.
  const perPage = opts.pick?.perPage && opts.pick.perPage > 0 ? Math.floor(opts.pick.perPage) : Infinity;
  const pageCount = Math.max(1, Math.ceil(openPos.length / perPage));
  const chunk = Math.max(1, Math.ceil(openPos.length / pageCount));
  const W = Math.max(G.width, CLEF_END + 2 * GHOST_PAD + chunk * GHOST_STEP);
  let page = 0;
  /** Pick mode: where each open ghost of the page is drawn (viewBox units), spread across the staff. */
  let spots: GhostSpot[] = [];
  function layoutPage() {
    const mine = openPos.slice(page * chunk, (page + 1) * chunk);
    const step = Math.min(GHOST_MAX_STEP, Math.max(GHOST_STEP, (W - CLEF_END - 2 * GHOST_PAD) / Math.max(1, mine.length)));
    const start = CLEF_END + GHOST_PAD + ((W - CLEF_END - 2 * GHOST_PAD) - step * mine.length) / 2;
    spots = mine.map((p, i) => ({ pos: p, x: start + step * i + step / 2, y: yOf(p) }));
  }
  layoutPage();
  const vb = { x: 0, y: top, width: W, height: bottom - top };

  // The slider has presentational children for assistive tech, so the live region is its sibling.
  const wrap = document.createElement('div');
  wrap.className = 'staff-input';
  wrap.dataset.clef = clef;
  const root = document.createElement('div');
  root.className = 'staff-input__slider';
  root.tabIndex = 0;
  root.setAttribute('role', 'slider');
  root.setAttribute('aria-orientation', 'vertical');
  root.setAttribute('aria-valuemin', String(low));
  root.setAttribute('aria-valuemax', String(high));
  const already = fixed.length
    ? ` Already on it: ${fixed.map((f) => `a note on the ${spokenPosition(f.pos)}`).join(', ')}.`
    : '';
  const how = max > 1 ? `Place ${max} notes.` : 'Place a note.';
  root.setAttribute(
    'aria-label',
    `${clef === 'treble' ? 'Treble' : 'Bass'} clef staff.${already} ${how} Choose a line or space with the up and down arrows, then press Enter.`,
  );

  const svg = el('svg', {
    viewBox: `${vb.x} ${vb.y} ${vb.width} ${vb.height}`,
    class: 'staff staff-input__svg',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  // Never let the staff get so small that one position band is under MIN_BAND_PX tall.
  svg.style.setProperty('--staff-input-min-h', `${Math.ceil((vb.height * MIN_BAND_PX) / (G.space / 2))}px`);

  // The band goes first so it never tints the lines or the clef.
  const highlight = el('rect', { x: CLEF_END, width: W - CLEF_END - 10, height: G.space / 2, class: 'staff-input__band', visibility: 'hidden' });
  svg.append(highlight);
  for (let line = 0; line <= 8; line += 2) {
    svg.append(el('line', { x1: 10, x2: W - 10, y1: yOf(line), y2: yOf(line), class: 'staff__line' }));
  }
  svg.append(el('line', { x1: 10, x2: 10, y1: yOf(8), y2: yOf(0), class: 'staff__line' }));
  const c = CLEF_GLYPH[clef];
  svg.append(glyph(c.name, 22, yOf(c.pos), 'staff__clef'));

  const notes = el('g', { class: 'staff-input__notes' });
  const ghostLayer = el('g', { class: 'staff-input__ghost-layer' });
  const hits = el('g', { class: 'staff-input__hits' });
  svg.append(notes, ghostLayer, hits);

  // One transparent hit band per position spanning the whole width (so e2e can tap an exact
  // position). The outermost bands reach the drawing's edges. Snapping, not the band, decides.
  for (let p = low; p <= high; p++) {
    const y1 = p === high ? vb.y : yOf(p) - G.space / 4;
    const y2 = p === low ? vb.y + vb.height : yOf(p) + G.space / 4;
    hits.append(
      el('rect', {
        x: 0,
        y: y1,
        width: W,
        height: y2 - y1,
        class: 'staff-input__hit',
        fill: 'transparent',
        'pointer-events': 'all',
        'data-pos': p,
        'data-note': noteId(noteAtPosition(p, clef)),
      }),
    );
  }

  const status = document.createElement('div');
  status.className = 'staff-input__status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  root.append(svg);
  wrap.append(root, status);

  // Pick mode with several pages: Lower / Higher buttons (outside the slider, so they never take a staff tap).
  const pagerLabel = document.createElement('span');
  pagerLabel.className = 'staff-input__pager-label';
  const pagerBtn = (text: string, label: string, delta: number) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'secondary staff-input__pager-btn';
    b.textContent = text;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', () => goPage(page + delta));
    return b;
  };
  const lowerBtn = pagerBtn('‹ Lower', 'Show lower notes', -1);
  const higherBtn = pagerBtn('Higher ›', 'Show higher notes', 1);
  if (pageCount > 1) {
    const pager = document.createElement('div');
    pager.className = 'staff-input__pager';
    pager.dataset.testid = 'staff-pager';
    pager.append(lowerBtn, pagerLabel, higherBtn);
    wrap.append(pager);
  }
  function updatePager() {
    lowerBtn.disabled = page === 0;
    higherBtn.disabled = page === pageCount - 1;
    pagerLabel.textContent = `Notes ${page + 1} of ${pageCount}`;
    wrap.dataset.page = String(page);
  }
  function goPage(n: number) {
    const next = Math.min(pageCount - 1, Math.max(0, n));
    if (next === page) return;
    setGhost(null);
    page = next;
    layoutPage();
    render();
    updatePager();
    say(`Showing ${spots.length} notes, page ${page + 1} of ${pageCount}.`);
  }
  /** Keyboard: move the ghost, turning to the page that has its open ghost. */
  function stepGhost(delta: number) {
    const pos = stepPosition(ghost, delta, low, high);
    const at = opts.pick ? openPos.indexOf(pos) : -1;
    if (at >= 0) goPage(Math.floor(at / chunk));
    setGhost(pos);
  }

  // ----- drawing -----
  function head(x: number, pos: number, cls: string) {
    const g = el('g', { class: 'staff-input__head', 'data-pos': pos });
    for (const p of ledgerLines(pos)) {
      g.append(
        el('line', {
          x1: x - HEAD_W / 2 - LEDGER_OVERHANG,
          x2: x + HEAD_W / 2 + LEDGER_OVERHANG,
          y1: yOf(p),
          y2: yOf(p),
          class: 'staff__ledger',
        }),
      );
    }
    g.append(glyph('noteheadWhole', x - HEAD_W / 2, yOf(pos), cls));
    return g;
  }

  function render() {
    notes.replaceChildren();
    const chord = [...new Set([...fixedPos, ...placed])].sort((a, b) => a - b);
    const shift = shiftedHeads(chord);
    const xOf = (pos: number) => NOTE_X + (shift[chord.indexOf(pos)] ? HEAD_W : 0);

    if (opts.pick) {
      // Faint hollow heads on every OPEN position say "tap here"; a locked position draws nothing (its tap gives a hint).
      spots.forEach(({ pos: p, x }, i) => {
        const g = el('g', { class: `staff-input__open${i === 0 && page === 0 ? ' staff-input__open--first' : ''}`, 'data-pos': p });
        for (const l of ledgerLines(p)) g.append(el('line', { x1: x - GHOST_W / 2 - 3, x2: x + GHOST_W / 2 + 3, y1: yOf(l), y2: yOf(l), class: 'staff__ledger' }));
        g.append(el('path', { d: GLYPHS.noteheadWhole.path, transform: `translate(${x - GHOST_W / 2} ${yOf(p)}) scale(${G.glyphScale * GHOST_SCALE} ${-G.glyphScale * GHOST_SCALE})`, class: 'staff-input__open-head' }));
        notes.append(g);
      });
    }

    for (const f of fixed) {
      const x = xOf(f.pos);
      const g = head(x, f.pos, 'staff__note staff-input__fixed');
      g.dataset.fixed = '';
      const acc = ACCIDENTAL_GLYPH[f.note.acc ?? 0];
      if (acc) {
        const gap = ledgerLines(f.pos).length ? 10 : 4;
        g.append(glyph(acc, x - HEAD_W / 2 - gap - GLYPHS[acc].bounds[2] * G.glyphScale, yOf(f.pos), 'staff__note staff-input__fixed'));
      }
      notes.append(g);
    }

    const markedOnly = [...marks.keys()].filter((p) => !placed.includes(p) && !fixedPos.includes(p));
    for (const p of [...placed, ...markedOnly]) {
      const kind = marks.get(p);
      const x = placed.includes(p) ? xOf(p) : NOTE_X;
      const g = head(x, p, `staff__note staff-input__placed${kind ? ` staff-input__placed--${kind}` : ''}`);
      g.dataset.placed = '';
      if (kind) {
        g.dataset.mark = kind;
        const t = el('text', {
          x: NOTE_X - HEAD_W / 2 - LEDGER_OVERHANG - 6,
          y: yOf(p) + 8,
          'text-anchor': 'end',
          class: `staff-input__mark staff-input__mark--${kind}`,
        });
        t.textContent = kind === 'right' ? '✓' : '✗';
        g.append(t);
      }
      notes.append(g);
    }

    if (revealed) {
      const rp = [...revealed.positions].sort((a, b) => a - b);
      const rs = shiftedHeads(rp);
      rp.forEach((p, i) => {
        const g = head(REVEAL_X + (rs[i] ? HEAD_W : 0), p, 'staff-input__reveal');
        g.dataset.reveal = '';
        notes.append(g);
      });
      if (revealed.label && rp.length) {
        const t = el('text', {
          x: REVEAL_X + HEAD_W / 2 + (rs.some(Boolean) ? HEAD_W : 0) + 10,
          y: yOf(rp[rp.length - 1]!) + 8,
          class: 'staff__label staff-input__reveal-label',
        });
        t.textContent = revealed.label;
        notes.append(t);
      }
    }
    wrap.dataset.placed = placed.join(',');
  }

  function setGhost(pos: number | null) {
    if (pos === ghost) return;
    ghost = pos;
    ghostLayer.replaceChildren();
    if (pos === null) {
      highlight.setAttribute('visibility', 'hidden');
      delete wrap.dataset.ghost;
      root.removeAttribute('aria-valuenow');
      root.setAttribute('aria-valuetext', 'no note chosen');
      return;
    }
    highlight.setAttribute('y', String(yOf(pos) - G.space / 4));
    highlight.setAttribute('visibility', 'visible');
    const spot = opts.pick ? spots.find((s) => s.pos === pos) : undefined;
    if (spot) {
      // Pick mode: light up the very ghost that will be chosen (a ring and a solid head, in its own column).
      ghostLayer.append(el('circle', { cx: spot.x, cy: spot.y, r: GHOST_W * 0.95, class: 'staff-input__pick-ring' }));
      ghostLayer.append(el('path', { d: GLYPHS.noteheadWhole.path, transform: `translate(${spot.x - GHOST_W / 2} ${spot.y}) scale(${G.glyphScale * GHOST_SCALE} ${-G.glyphScale * GHOST_SCALE})`, class: 'staff-input__ghost' }));
    } else if (!opts.pick) ghostLayer.append(head(NOTE_X, pos, 'staff-input__ghost'));
    // Pips at both gutters: a finger can cover the middle ghost but not both edges.
    for (const x of [GUTTER_X, W - GUTTER_X]) {
      ghostLayer.append(el('circle', { cx: x, cy: yOf(pos), r: PIP_R, class: 'staff-input__pip' }));
    }
    wrap.dataset.ghost = String(pos);
    root.setAttribute('aria-valuenow', String(pos));
    root.setAttribute('aria-valuetext', spokenPosition(pos));
  }

  function say(text: string) {
    status.textContent = text;
  }

  function commit(pos: number) {
    if (opts.pick) {
      if (!opts.pick.isOpen(pos)) {
        say(`The ${spokenPosition(pos)} is not open yet.`);
        opts.pick.onClosed(pos);
      } else {
        say(`Added a note on the ${spokenPosition(pos)}.`);
        opts.pick.onPick(pos);
      }
      return;
    }
    const r = place(placed, pos, max, fixedPos);
    if (r.change === 'ignored') {
      say(fixedPos.includes(pos) ? `There's already a note on the ${spokenPosition(pos)}.` : '');
      return;
    }
    placed = r.placed;
    render();
    say(`${r.change === 'added' ? 'Placed on' : 'Removed from'} the ${spokenPosition(pos)}.`);
    if (r.complete) {
      setEnabled(false);
      onAnswer([...placed]);
    }
  }

  // ----- pointer -----
  function track(e: PointerEvent) {
    const box = root.getBoundingClientRect();
    const off =
      e.clientX < box.left - SLIDE_OFF_SLACK ||
      e.clientX > box.left + box.width + SLIDE_OFF_SLACK ||
      e.clientY < box.top - SLIDE_OFF_SLACK ||
      e.clientY > box.top + box.height + SLIDE_OFF_SLACK;
    if (off) return setGhost(null);
    const rect = svg.getBoundingClientRect();
    const pt = toViewBox(e.clientX, e.clientY, rect, vb);
    if (opts.pick) {
      const scale = rect.width && rect.height ? Math.min(rect.width / vb.width, rect.height / vb.height) : 1;
      const near = nearestGhost(pt.x, pt.y, spots, captureRadius(spots, GHOST_CAPTURE_MIN_PX / scale, GHOST_CAPTURE_MAX_PX / scale));
      if (near) return setGhost(near.pos);
    }
    setGhost(snapPosition(pt.y, low, high, G));
  }

  function endPointer() {
    if (activePointer === null) return;
    const id = activePointer;
    activePointer = null;
    try {
      if (root.hasPointerCapture?.(id)) root.releasePointerCapture(id);
    } catch {
      // The pointer is already gone.
    }
  }

  root.addEventListener('pointerdown', (e) => {
    // One finger at a time; primary mouse button only.
    if (!enabled || activePointer !== null || e.button !== 0) return;
    e.preventDefault();
    activePointer = e.pointerId;
    try {
      root.setPointerCapture?.(e.pointerId);
    } catch {
      // Not capturable (synthetic event); move/up still reach us while over the staff.
    }
    track(e);
  });
  root.addEventListener('pointermove', (e) => {
    if (e.pointerId === activePointer) track(e);
  });
  root.addEventListener('pointerup', (e) => {
    if (e.pointerId !== activePointer) return;
    track(e);
    const pos = ghost;
    endPointer();
    setGhost(null);
    if (pos === null) say('No note placed.');
    else commit(pos);
  });
  const cancelPointer = (e: PointerEvent) => {
    if (e.pointerId !== activePointer) return;
    endPointer();
    setGhost(null);
  };
  root.addEventListener('pointercancel', cancelPointer);
  root.addEventListener('lostpointercapture', cancelPointer);
  root.addEventListener('contextmenu', (e) => e.preventDefault());

  // ----- keyboard -----
  root.addEventListener('keydown', (e) => {
    if (!enabled) return;
    if (activePointer !== null) {
      if (e.key === 'Escape') {
        endPointer();
        setGhost(null);
        say('Cancelled.');
        e.preventDefault();
      }
      return;
    }
    switch (e.key) {
      case 'ArrowUp':
      case 'ArrowRight':
        stepGhost(1);
        break;
      case 'ArrowDown':
      case 'ArrowLeft':
        stepGhost(-1);
        break;
      case 'Enter':
      case ' ':
        // A held key auto-repeats; only the first press may answer.
        if (!e.repeat && ghost !== null) {
          const pos = ghost;
          setGhost(null);
          commit(pos);
        }
        break;
      case 'Escape':
        if (ghost === null) return; // let Esc reach the page (e.g. to leave the screen)
        setGhost(null);
        say('Cancelled.');
        break;
      default:
        return;
    }
    e.preventDefault();
  });
  root.addEventListener('blur', () => {
    if (activePointer === null) setGhost(null);
  });

  // ----- API -----
  function setEnabled(on: boolean) {
    enabled = on;
    root.setAttribute('aria-disabled', String(!on));
    if (!on) {
      endPointer();
      setGhost(null);
    }
  }

  root.setAttribute('aria-valuetext', 'no note chosen');
  setEnabled(true);
  render();
  updatePager();

  return {
    el: wrap,
    get placed() {
      return placed;
    },
    mark(pos, kind) {
      marks.set(pos, kind);
      render();
      say(`The note on the ${spokenPosition(pos)} is ${kind === 'right' ? 'right' : 'not right'}.`);
    },
    reveal(positions, label) {
      revealed = { positions: [...positions], ...(label !== undefined ? { label } : {}) };
      render();
      const where = positions.map((p) => `the ${spokenPosition(p)}`).join(' and ');
      say(`${label ? `${label} goes` : 'It goes'} on ${where}.`);
    },
    setEnabled,
    reset() {
      placed = [];
      marks.clear();
      revealed = null;
      say('');
      setEnabled(true);
      render();
    },
  };
}
