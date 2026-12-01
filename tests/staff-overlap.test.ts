// @vitest-environment jsdom
// Neighbouring events never overlap: for the gallery cases and a few hundred random tunes, drawn at the
// phone (390) and desktop (1180) widths, the drawn parts of each event (heads, accidentals, dots, flags,
// rests, stems, ledger lines) must not intersect those of the next event. Beams are left out on purpose:
// they are cut between stems, so they only ever touch their own group.
import { describe, expect, it } from 'vitest';
import { RANGES, diatonic, fromDiatonic, noteId } from '../src/core/music';
import { type Tune, barBeats } from '../src/core/tune';
import { ENGRAVING_CASES } from '../dev/engraving-cases';
import { parseTune } from '../src/core/tune';
import { GLYPHS } from '../src/render/glyphs';
import { renderStaffSequence } from '../src/render/staffSequence';
import { tuneStaff } from '../src/render/tuneStaff';

interface Rect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  what: string;
}

const K = 18 / 250;
const glyphByPath = new Map<string, { name: string; path: string; bounds: readonly [number, number, number, number] }>(Object.entries(GLYPHS).map(([name, g]) => [g.path, { name, ...g }]));

function rectsOf(g: Element): Rect[] {
  const out: Rect[] = [];
  for (const p of g.querySelectorAll('path')) {
    const gl = glyphByPath.get(p.getAttribute('d')!);
    if (!gl) continue; // tie arcs are drawn outside the groups; nothing else is unknown
    const m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(p.getAttribute('transform')!)!;
    const tx = Number(m[1]);
    const ty = Number(m[2]);
    out.push({ x1: tx + gl.bounds[0] * K, x2: tx + gl.bounds[2] * K, y1: ty - gl.bounds[3] * K, y2: ty - gl.bounds[1] * K, what: gl.name });
  }
  for (const l of g.querySelectorAll('line.staff__ledger')) {
    const y = Number(l.getAttribute('y1'));
    out.push({ x1: Number(l.getAttribute('x1')), x2: Number(l.getAttribute('x2')), y1: y - 1, y2: y + 1, what: 'ledger' });
  }
  for (const l of g.querySelectorAll('line.staff-seq__stem')) {
    const x = Number(l.getAttribute('x1'));
    const ys = [Number(l.getAttribute('y1')), Number(l.getAttribute('y2'))];
    out.push({ x1: x - 1.1, x2: x + 1.1, y1: Math.min(...ys), y2: Math.max(...ys), what: 'stem' });
  }
  return out;
}

const hit = (a: Rect, b: Rect) => a.x1 < b.x2 - 0.01 && b.x1 < a.x2 - 0.01 && a.y1 < b.y2 - 0.01 && b.y1 < a.y2 - 0.01;

function overlaps(svg: Element): string[] {
  const groups = [...svg.querySelectorAll('g[data-index]')];
  const rects = groups.map(rectsOf);
  const bad: string[] = [];
  for (let i = 0; i + 1 < groups.length; i++) {
    for (const a of rects[i]!) for (const b of rects[i + 1]!) if (hit(a, b)) bad.push(`event ${i} ${a.what} x event ${i + 1} ${b.what}`);
  }
  return bad;
}

// 390 wide at 1.1 px per unit and 1180 wide: the viewBox width where spacing starts to compress.
const WIDTHS = [150, 355, 1030]; // 150 forces the scrolling (compressed) layout

function draw(t: Tune, maxWidth: number) {
  const { events, options } = tuneStaff(t);
  return renderStaffSequence(events, t.clef, { ...options, maxWidth });
}

describe('no overlaps between neighbouring events', () => {
  for (const w of WIDTHS) {
    it.each(ENGRAVING_CASES.map((c) => [c.id, c.text] as const))(`gallery %s at ${w}`, (id, text) => {
      expect(overlaps(draw(parseTune(id, text), w))).toEqual([]);
    });
  }

  it('random tunes in 4/4, 3/4 and 6/8, both clefs, with dots, ties, rests, accidentals and ledger lines', () => {
    let seed = 20240611;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
    const LENGTHS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];
    const failures: string[] = [];
    for (let n = 0; n < 300; n++) {
      const clef = rnd() < 0.5 ? 'treble' : 'bass';
      const meter = pick([[4, 4], [3, 4], [6, 8]] as const);
      const bar = barBeats(meter);
      const lo = diatonic(RANGES[clef].low);
      const hi = diatonic(RANGES[clef].high);
      const notes: Tune['notes'][number][] = [];
      let prev: string | null = null;
      let tieNext = false;
      for (let b = 0; b < 3; b++) {
        let left = bar;
        while (left > 1e-9) {
          const beats = pick(LENGTHS.filter((l) => l <= left + 1e-9));
          left -= beats;
          let pitch: string;
          if (tieNext && prev) pitch = prev;
          else if (rnd() < 0.2) pitch = 'R';
          else {
            const note = fromDiatonic(lo + Math.floor(rnd() * (hi - lo + 1)));
            const acc = rnd() < 0.3 ? (rnd() < 0.5 && !'EB'.includes(note.letter) ? '#' : !'CF'.includes(note.letter) ? 'b' : '') : '';
            pitch = noteId({ ...note, acc: acc === '#' ? 1 : acc === 'b' ? -1 : 0 });
          }
          const tie = pitch !== 'R' && rnd() < 0.2;
          notes.push({ pitch, beats, ...(tie ? { tie: true } : {}) });
          tieNext = tie;
          prev = pitch;
        }
      }
      const tune: Tune = { id: `r${n}`, clef, bpm: 90, meter, notes };
      for (const w of WIDTHS) {
        const bad = overlaps(draw(tune, w));
        if (bad.length) failures.push(`#${n} ${clef} ${meter.join('/')} w${w}: ${bad[0]} :: ${notes.map((x) => x.pitch + x.beats + (x.tie ? '~' : '')).join(' ')}`);
      }
    }
    expect(failures.slice(0, 5)).toEqual([]);
  });
});
