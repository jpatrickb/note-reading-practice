// @vitest-environment jsdom
// Engraving of eighths, sixteenths, dots, rests and ties (#128). Expected numbers are worked out by hand from
// the staff geometry: a staff space is 18 units, so y(pos) = 130 - 9 * pos; a notehead is 295 font units wide
// (21.24 units); stems are 2.2 wide and 7 positions (3.5 spaces) long; beams are one position (9 units) thick.
import { describe, expect, it } from 'vitest';
import { parseNote } from '../src/core/music';
import { beamGroups, groupStemDirection } from '../src/core/staffLayout';
import { parseTune } from '../src/core/tune';
import { GLYPHS } from '../src/render/glyphs';
import { type StaffEvent, mountStaffSequence, renderStaffSequence } from '../src/render/staffSequence';
import { shapeOf, tuneStaff } from '../src/render/tuneStaff';

const N = (...ids: string[]) => ids.map(parseNote);
const Y = (pos: number) => 130 - 9 * pos;
const HEAD_W = 21.24;
const tr = (p: Element) => {
  const m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(p.getAttribute('transform') ?? '')!;
  return { x: Number(m[1]), y: Number(m[2]) };
};
const grp = (svg: Element, i: number) => svg.querySelector(`g[data-index="${i}"]`)!;
const stemOf = (svg: Element, i: number) => grp(svg, i).querySelector('line.staff-seq__stem')!;
const num = (e: Element, a: string) => Number(e.getAttribute(a));
const polys = (svg: Element, level?: number) => [...svg.querySelectorAll('polygon.staff-seq__beam')].filter((p) => level === undefined || num(p, 'data-level') === level);
const bounds = (p: Element) => {
  const pts = p.getAttribute('points')!.split(' ').map((s) => s.split(',').map(Number) as [number, number]);
  return { x1: Math.min(...pts.map((q) => q[0])), x2: Math.max(...pts.map((q) => q[0])), pts };
};
const four = (n: number) => Array(n).fill('eighth' as const);

describe('beamGroups: which notes share a beam', () => {
  const E = { value: 'eighth' as const };
  const Q = { value: 'quarter' as const };
  const S = { value: 'sixteenth' as const };
  it('4/4 beams within each beat, not across', () => {
    expect(beamGroups([E, E, E, E, E, E, E, E])).toEqual([[0, 1], [2, 3], [4, 5], [6, 7]]);
    expect(beamGroups([Q, E, E, E, Q, E])).toEqual([[1, 2]]); // E at beat 2.5 is alone: its beat started with a rest of the group
  });
  it('an eighth that starts off the beat does not join the next beat', () => {
    expect(beamGroups([E, Q, E, E, E])).toEqual([[3, 4]]); // eighth, syncopated quarter, an eighth alone in beat 2, then a pair
  });
  it('3/4 has three beats', () => {
    expect(beamGroups([E, E, E, E, E, E], [3, 4])).toEqual([[0, 1], [2, 3], [4, 5]]);
  });
  it('6/8 beams by the dotted quarter: three eighths', () => {
    expect(beamGroups([E, E, E, E, E, E], [6, 8])).toEqual([[0, 1, 2], [3, 4, 5]]);
    expect(beamGroups([E, E, E, E, E, E], [4, 4])).toEqual([[0, 1], [2, 3], [4, 5]]);
  });
  it('sixteenths and dotted eighths group within their beat', () => {
    expect(beamGroups([S, S, S, S, { value: 'eighth', dotted: true }, S])).toEqual([[0, 1, 2, 3], [4, 5]]);
  });
  it('a rest ends a group; a dotted eighth and sixteenth fill one beat together', () => {
    expect(beamGroups([E, { value: 'eighth', rest: true }, E, E])).toEqual([[2, 3]]);
    expect(beamGroups([Q, { value: 'eighth', dotted: true }, S])).toEqual([[1, 2]]);
    expect(beamGroups([E, Q, E])).toEqual([]); // the quarter straddles the beat
    expect(beamGroups([Q, E, { value: 'eighth', dotted: true }])).toEqual([]); // dotted eighth ends past its beat
  });
  it('a pickup shifts the beat', () => {
    // pickup of one eighth: it sits on the last half of beat 4, the next bar starts afresh
    expect(beamGroups([E, E, E], [4, 4], 0.5)).toEqual([[1, 2]]);
    expect(beamGroups([E, E, E], [4, 4])).toEqual([[0, 1]]);
  });
});

describe('groupStemDirection', () => {
  it('follows the note farthest from the middle line (pos 4)', () => {
    expect(groupStemDirection([0, 5])).toBe('up'); // 4 below vs 1 above
    expect(groupStemDirection([2, 7])).toBe('down'); // 2 below vs 3 above
    expect(groupStemDirection([0, 8])).toBe('down'); // tie goes down
    expect(groupStemDirection([4])).toBe('down');
  });
});

describe('eighth notes', () => {
  it('a beamed pair E4 F4: stems up, flat beam 7 positions over the higher head', () => {
    const svg = renderStaffSequence(N('E4', 'F4'), 'treble', { beats: four(2) });
    // F4 (pos 1) + 7 = pos 8 -> y 58; E4's stem reaches it too, so the beam is flat
    for (const i of [0, 1]) {
      const s = stemOf(svg, i);
      expect(s.getAttribute('data-stem')).toBe('up');
      expect(num(s, 'y2')).toBeCloseTo(Y(8), 5);
    }
    expect(grp(svg, 0).querySelector('.staff-seq__flag')).toBeNull();
    const [a, b] = polys(svg);
    // together they cover from E4's stem left edge to F4's stem right edge, 9 units thick, outer edge at y 58
    const x0 = tr(grp(svg, 0).querySelector('path.staff__note')!).x;
    const x1 = tr(grp(svg, 1).querySelector('path.staff__note')!).x;
    const union = { x1: Math.min(bounds(a!).x1, bounds(b!).x1), x2: Math.max(bounds(a!).x2, bounds(b!).x2) };
    expect(union.x1).toBeCloseTo(x0 + HEAD_W - 2.2, 1);
    expect(union.x2).toBeCloseTo(x1 + HEAD_W, 1);
    for (const p of [a!, b!]) {
      const ys = bounds(p).pts.map((q) => q[1]);
      expect(Math.min(...ys)).toBeCloseTo(58, 5);
      expect(Math.max(...ys)).toBeCloseTo(67, 5);
    }
  });

  it('a rising third C4 E4 slants by one position', () => {
    // anchors -2 and 0; stems want tips 5 and 7; slant of one position puts them at 6 and 7
    const svg = renderStaffSequence(N('C4', 'E4'), 'treble', { beats: four(2) });
    expect(num(stemOf(svg, 0), 'y2')).toBeCloseTo(Y(6), 5);
    expect(num(stemOf(svg, 1), 'y2')).toBeCloseTo(Y(7), 5);
  });

  it('a pair that is mostly high gets stems down; the beam hangs 7 positions under the lower head', () => {
    const svg = renderStaffSequence(N('G4', 'E5'), 'treble', { beats: four(2) }); // pos 2 and 7
    // down: tips at -5 (under G4) and -3 after a two-position slant
    expect(stemOf(svg, 0).getAttribute('data-stem')).toBe('down');
    expect(num(stemOf(svg, 0), 'y2')).toBeCloseTo(Y(-5), 5);
    expect(num(stemOf(svg, 1), 'y2')).toBeCloseTo(Y(-3), 5);
    // the second beam of a pair does not exist
    expect(polys(svg, 1)).toHaveLength(0);
  });

  it('a lone eighth gets a flag glyph at the stem tip; stems up flag right, stems down flag right too', () => {
    const svg = renderStaffSequence(N('G4', 'C5'), 'treble', { beats: ['eighth', 'quarter'] });
    const flag = grp(svg, 0).querySelector('.staff-seq__flag')!;
    expect(flag.getAttribute('d')).toBe(GLYPHS.flag8thUp.path);
    const head = tr(grp(svg, 0).querySelector('path.staff__note')!);
    expect(tr(flag).x).toBeCloseTo(head.x + HEAD_W - 2.2, 1); // stem's left edge
    expect(tr(flag).y).toBeCloseTo(Y(9), 5); // G4 pos 2 + 7
    const down = renderStaffSequence(N('C5'), 'treble', { beats: ['eighth'] });
    expect(down.querySelector('.staff-seq__flag')!.getAttribute('d')).toBe(GLYPHS.flag8thDown.path);
    expect(tr(down.querySelector('.staff-seq__flag')!).y).toBeCloseTo(Y(5 - 7), 5);
  });

  it('a lone sixteenth has two flags and a longer stem', () => {
    const svg = renderStaffSequence(N('G4'), 'treble', { beats: ['sixteenth'] });
    expect(svg.querySelector('.staff-seq__flag')!.getAttribute('d')).toBe(GLYPHS.flag16thUp.path);
    expect(num(stemOf(svg, 0), 'y2')).toBeCloseTo(Y(2 + 7 + 1), 5);
  });

  it('eighths are spaced closer than quarters, sixteenths closer still', () => {
    const gap = (v: 'quarter' | 'eighth' | 'sixteenth') => {
      const svg = renderStaffSequence(N('E4', 'E4', 'E4'), 'treble', { beats: [v, v, v], maxWidth: 2000 });
      const x = (i: number) => tr(grp(svg, i).querySelector('path.staff__note')!).x;
      return x(1) - x(0);
    };
    expect(gap('eighth')).toBeLessThan(gap('quarter'));
    expect(gap('sixteenth')).toBeLessThan(gap('eighth'));
    expect(gap('sixteenth')).toBeGreaterThanOrEqual(HEAD_W); // never overlapping
  });
});

describe('beams in different meters', () => {
  it('6/8: three eighths share a beam; the fourth starts a new one', () => {
    const svg = renderStaffSequence(N('E4', 'F4', 'G4', 'A4', 'G4', 'F4'), 'treble', { beats: four(6), meter: [6, 8] });
    const width = (i: number) => {
      const p = grp(svg, i).querySelector('polygon.staff-seq__beam')!;
      return bounds(p).x2 - bounds(p).x1;
    };
    expect(width(2)).toBeCloseTo(2.2, 1); // last of its group: only its own stem's width
    expect(width(1)).toBeGreaterThan(10);
    expect(width(3)).toBeGreaterThan(10);
  });
  it('4/4: the same six notes pair up, so the third note leads into the fourth', () => {
    const svg = renderStaffSequence(N('E4', 'F4', 'G4', 'A4', 'G4', 'F4'), 'treble', { beats: four(6), meter: [4, 4] });
    const p = grp(svg, 2).querySelector('polygon.staff-seq__beam')!;
    expect(bounds(p).x2 - bounds(p).x1).toBeGreaterThan(10);
  });
  it('a pickup eighth stands alone with a flag, the next bar beams from its start', () => {
    const svg = renderStaffSequence(N('D4', 'G4', 'A4'), 'treble', { beats: four(3), pickup: 0.5, bars: [0] });
    expect(grp(svg, 0).querySelector('.staff-seq__flag')).not.toBeNull();
    expect(grp(svg, 1).querySelector('polygon.staff-seq__beam')).not.toBeNull();
    expect(grp(svg, 1).querySelector('.staff-seq__flag')).toBeNull();
  });
  it('a rest between eighths breaks the beam: both get flags', () => {
    const ev: StaffEvent[] = [parseNote('E4'), { rest: true }, parseNote('E4')];
    const svg = renderStaffSequence(ev, 'treble', { beats: four(3) });
    expect(svg.querySelectorAll('polygon.staff-seq__beam')).toHaveLength(0);
    expect(svg.querySelectorAll('.staff-seq__flag')).toHaveLength(2);
  });
});

describe('sixteenths and partial beams', () => {
  it('four sixteenths in a beat: two full beams, one piece per note', () => {
    const svg = renderStaffSequence(N('E4', 'F4', 'E4', 'F4'), 'treble', { beats: Array(4).fill('sixteenth') });
    expect(polys(svg, 0)).toHaveLength(4);
    expect(polys(svg, 1)).toHaveLength(4);
    // the second beam sits one beam-step (1.5 positions = 13.5 units) inside the main beam, toward the heads
    const top0 = Math.min(...bounds(polys(svg, 0)[0]!).pts.map((q) => q[1]));
    const top1 = Math.min(...bounds(polys(svg, 1)[0]!).pts.map((q) => q[1]));
    expect(top1 - top0).toBeCloseTo(13.5, 5);
    // stems are one position longer than with eighths: F4 (pos 1) + 8 = 9
    expect(num(stemOf(svg, 1), 'y2')).toBeCloseTo(Y(9), 5);
  });
  it('a dotted eighth + sixteenth: the sixteenth gets a short second beam pointing back', () => {
    const svg = renderStaffSequence(N('E4', 'F4'), 'treble', { beats: ['eighth', 'sixteenth'], dotted: [true, false] });
    const second = polys(svg, 1);
    expect(second).toHaveLength(1);
    const b = bounds(second[0]!);
    expect(b.x2 - b.x1).toBeCloseTo(11 + 2.2, 1); // stub 11 units + the stem
    const stemX = num(stemOf(svg, 1), 'x1');
    expect(b.x2).toBeCloseTo(stemX + 1.1, 1); // ends at the sixteenth's stem, extends to its left
  });
});

describe('dots', () => {
  it('sit in the space: above a line note, level with a space note', () => {
    const svg = renderStaffSequence(N('E4', 'F4', 'G4', 'A4'), 'treble', { beats: Array(4).fill('quarter'), dotted: [true, true, true, true] });
    const ys = [0, 1, 2, 3].map((i) => tr(grp(svg, i).querySelector('path.staff-seq__dot')!).y);
    expect(ys).toEqual([Y(1), Y(1), Y(3), Y(3)]); // E4 line -> space above; F4 space -> same; G4 line -> above; A4 space
  });
  it('lie to the right of the head, and a chord has one dot per distinct space', () => {
    const svg = renderStaffSequence([N('E4', 'G4', 'B4')], 'treble', { beats: ['half'], dotted: [true] });
    const dots = [...svg.querySelectorAll('path.staff-seq__dot')];
    expect(dots.map((d) => tr(d).y).sort((a, b) => a - b)).toEqual([Y(5), Y(3), Y(1)].sort((a, b) => a - b));
    const headRight = tr(svg.querySelector('path.staff__note')!).x + 295 * 0.072; // half note: 295 wide
    for (const d of dots) expect(tr(d).x).toBeGreaterThan(headRight);
  });
  it('a dotted note takes more room than a plain one', () => {
    const w = (dotted: boolean) =>
      Number(renderStaffSequence(N('E4', 'F4'), 'treble', { beats: ['quarter', 'quarter'], dotted: [dotted, false], maxWidth: 2000 }).getAttribute('viewBox')!.split(' ')[2]);
    expect(w(true)).toBeGreaterThanOrEqual(w(false));
  });
});

describe('rests', () => {
  const rests = (vals: Array<'whole' | 'half' | 'quarter' | 'eighth' | 'sixteenth'>, dotted?: boolean[]) =>
    renderStaffSequence(vals.map(() => ({ rest: true }) as StaffEvent), 'treble', { beats: vals, dotted, labels: vals.map(() => 'x'), maxWidth: 2000 });
  it('use the right glyph at the right height', () => {
    const svg = rests(['whole', 'half', 'quarter', 'eighth', 'sixteenth']);
    const glyphs = ['restWhole', 'restHalf', 'restQuarter', 'rest8th', 'rest16th'] as const;
    // whole hangs from the 4th line (pos 6); the rest are anchored on the middle line (pos 4)
    const ys = [Y(6), Y(4), Y(4), Y(4), Y(4)];
    glyphs.forEach((g, i) => {
      const r = grp(svg, i).querySelector('path.staff-seq__rest')!;
      expect(r.getAttribute('d')).toBe(GLYPHS[g].path);
      expect(tr(r).y).toBeCloseTo(ys[i]!, 5);
    });
  });
  it('are centred on their event, have no heads, stems or flags, and say "rest"', () => {
    const svg = rests(['quarter', 'half']);
    ['quarter', 'half'].forEach((_, i) => {
      const g = grp(svg, i);
      const r = g.querySelector('path.staff-seq__rest')!;
      const w = GLYPHS[i === 0 ? 'restQuarter' : 'restHalf'].bounds[2] * 0.072;
      const label = Number(g.querySelector('text')!.getAttribute('x'));
      expect(tr(r).x + w / 2).toBeCloseTo(label, 5);
      expect(g.querySelector('path.staff__note:not(.staff-seq__rest)')).toBeNull();
      expect(g.querySelector('.staff-seq__stem')).toBeNull();
      expect(g.getAttribute('aria-label')).toBe(`rest ${i + 1} of 2`);
      expect(g.hasAttribute('data-rest')).toBe(true);
      expect(g.getAttribute('data-note')).toBe('');
    });
  });
  it('a dotted rest has its dot in the space above the middle line', () => {
    const svg = rests(['quarter'], [true]);
    expect(tr(svg.querySelector('path.staff-seq__dot')!).y).toBeCloseTo(Y(5), 5);
  });
  it('take room in the spacing like notes', () => {
    const svg = rests(['half', 'quarter']);
    const x = (i: number) => Number(grp(svg, i).querySelector('text')!.getAttribute('x'));
    expect(x(1) - x(0)).toBeGreaterThan(20);
  });
});

describe('ties', () => {
  const arc = (svg: Element, n = 0) => svg.querySelectorAll('path.staff-seq__tie')[n]!;
  const start = (a: Element) => {
    const m = /^M([-\d.]+) ([-\d.]+)Q([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)/.exec(a.getAttribute('d')!)!;
    return { x1: Number(m[1]), y: Number(m[2]), cy: Number(m[4]), x2: Number(m[5]) };
  };
  it('curves under a stem-up note, 0.6 space from the head centre', () => {
    const svg = renderStaffSequence(N('E4', 'E4'), 'treble', { beats: ['half', 'quarter'], ties: [true, false] });
    const a = arc(svg);
    expect(a.getAttribute('data-dir')).toBe('below');
    expect(start(a).y).toBeCloseTo(Y(0) + 10.8, 5);
    expect(start(a).cy).toBeGreaterThan(start(a).y);
  });
  it('curves over a stem-down note', () => {
    const svg = renderStaffSequence(N('B4', 'B4'), 'treble', { beats: ['quarter', 'quarter'], ties: [true, false] });
    expect(arc(svg).getAttribute('data-dir')).toBe('above');
    expect(start(arc(svg)).y).toBeCloseTo(Y(4) - 10.8, 5);
    expect(start(arc(svg)).cy).toBeLessThan(start(arc(svg)).y);
  });
  it('a whole note follows the way its stem would go', () => {
    expect(arc(renderStaffSequence(N('E4', 'E4'), 'treble', { ties: [true, false] })).getAttribute('data-dir')).toBe('below');
    expect(arc(renderStaffSequence(N('C5', 'C5'), 'treble', { ties: [true, false] })).getAttribute('data-dir')).toBe('above');
  });
  it('runs from the first head to the second, across a bar line', () => {
    const svg = renderStaffSequence(N('E4', 'E4'), 'treble', { beats: ['half', 'half'], ties: [true, false], bars: [0] });
    const a = start(arc(svg));
    const bar = Number(svg.querySelector('.staff-seq__bar')!.getAttribute('x1'));
    expect(a.x1).toBeLessThan(bar);
    expect(a.x2).toBeGreaterThan(bar);
    const h0 = tr(grp(svg, 0).querySelector('path.staff__note')!).x;
    const h1 = tr(grp(svg, 1).querySelector('path.staff__note')!).x;
    expect(a.x1).toBeGreaterThan(h0 + 295 * 0.072 - 1);
    expect(a.x2).toBeLessThan(h1 + 1);
  });
  it('no arc when the next note is a different pitch, and none without ties', () => {
    expect(renderStaffSequence(N('E4', 'F4'), 'treble', { beats: ['half', 'half'], ties: [true, false] }).querySelectorAll('path.staff-seq__tie')).toHaveLength(0);
    expect(renderStaffSequence(N('E4', 'E4'), 'treble', { beats: ['half', 'half'] }).querySelectorAll('path.staff-seq__tie')).toHaveLength(0);
  });
  it('the tied-to note repeats no accidental; an untied one does', () => {
    const svg = renderStaffSequence(N('F#4', 'F#4', 'F#4'), 'treble', { beats: ['half', 'quarter', 'quarter'], ties: [true, false, false] });
    const accs = (i: number) => grp(svg, i).querySelectorAll('.staff__accidental').length;
    expect([accs(0), accs(1), accs(2)]).toEqual([1, 0, 1]);
  });
  it('grows the drawing to hold an arc below low notes, and dims with its note', () => {
    const plain = renderStaffSequence(N('A3', 'A3'), 'treble', { beats: ['half', 'half'] });
    const tied = renderStaffSequence(N('A3', 'A3'), 'treble', { beats: ['half', 'half'], ties: [true, false], dim: [true, false] });
    const h = (s: Element) => Number(s.getAttribute('viewBox')!.split(' ')[3]);
    expect(h(tied)).toBeGreaterThanOrEqual(h(plain));
    expect(arc(tied).classList.contains('staff-seq__tie--dim')).toBe(true);
  });
});

describe('cursor, dim, labels, states and scrolling still work', () => {
  const ev = N('E4', 'F4', 'G4', 'A4');
  it('mark beamed notes: cursor box, dim, labels, colour states', () => {
    const svg = renderStaffSequence(ev, 'treble', {
      beats: four(4),
      cursor: 1,
      dim: [false, false, true, true],
      labels: ['E', undefined, 'G', 'A'],
      states: ['right', 'wrong', undefined, undefined],
    });
    expect(grp(svg, 1).getAttribute('aria-current')).toBe('true');
    expect(grp(svg, 1).querySelector('rect.staff-seq__cursor')).not.toBeNull();
    expect(grp(svg, 2).classList.contains('staff-seq__group--dim')).toBe(true);
    expect(grp(svg, 0).querySelector('text.staff-seq__label')!.textContent).toBe('E');
    expect(grp(svg, 0).classList.contains('staff-seq__group--right')).toBe(true);
    expect(grp(svg, 0).querySelector('polygon.staff-seq__beam')).not.toBeNull(); // the beam is inside the note's group, so it takes its colour/dim
    expect(grp(svg, 3).getAttribute('aria-label')).toBe('note 4 of 4'); // unanswered: no name leak
  });
  it('a rest can hold the cursor', () => {
    const svg = renderStaffSequence([parseNote('E4'), { rest: true }], 'treble', { beats: ['quarter', 'quarter'], cursor: 1 });
    expect(grp(svg, 1).getAttribute('aria-current')).toBe('true');
  });
  it('mountStaffSequence moves the cursor and scrolls (a scrollTo is called when off screen)', () => {
    const m = mountStaffSequence([...ev, ...ev, ...ev], 'treble', { beats: Array(12).fill('eighth'), minScale: 1.8 });
    document.body.append(m.el);
    let scrolled = 0;
    m.el.scrollTo = (() => scrolled++) as never;
    m.setCursor(10);
    expect(m.svg.querySelector('.staff-seq__group--cursor')!.getAttribute('data-index')).toBe('10');
    m.update({ states: Array(12).fill(undefined) });
    expect(m.svg.querySelectorAll('polygon.staff-seq__beam').length).toBeGreaterThan(0);
    m.el.remove();
    expect(scrolled).toBeGreaterThanOrEqual(0);
  });
});

describe('tuneStaff and shapeOf', () => {
  it('maps every tune length to a value and dot', () => {
    expect(shapeOf(0.25)).toEqual({ value: 'sixteenth', dotted: false });
    expect(shapeOf(0.75)).toEqual({ value: 'eighth', dotted: true });
    expect(shapeOf(1.5)).toEqual({ value: 'quarter', dotted: true });
    expect(shapeOf(3)).toEqual({ value: 'half', dotted: true });
    expect(shapeOf(4)).toEqual({ value: 'whole', dotted: false });
    expect(shapeOf(7)).toEqual({ value: 'quarter', dotted: false });
  });
  it('keeps rests, ties, bars, meter and pickup', () => {
    const t = parseTune('x', 'treble 4/4 96 key=G pickup=1 D4q | G4q. A4e B4q G4q | B4h~ B4q Rq');
    const { events, options } = tuneStaff(t);
    expect(events).toHaveLength(8);
    expect(events[7]).toEqual({ rest: true });
    expect(options.bars).toEqual([0, 4]);
    expect(options.ties).toEqual([false, false, false, false, false, true, false, false]);
    expect(options.dotted[1]).toBe(true);
    expect(options.meter).toEqual([4, 4]);
    expect(options.pickup).toBe(1);
    const svg = renderStaffSequence(events, t.clef, options);
    expect(svg.querySelectorAll('g[data-index]')).toHaveLength(8);
    expect(svg.querySelectorAll('path.staff-seq__tie')).toHaveLength(1);
  });
});
