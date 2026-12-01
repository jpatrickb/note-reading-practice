// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureRadius, nearestGhost } from '../src/core/staffTap';
import { yOf } from '../src/render/staff';
import { GHOST_CAPTURE_MAX_PX, GHOST_W, type StaffInput, createStaffInput } from '../src/render/staffInput';

describe('nearestGhost', () => {
  const spots = [
    { pos: 0, x: 100, y: 130 },
    { pos: 1, x: 120, y: 121 },
    { pos: 2, x: 140, y: 112 },
  ];
  it('picks the nearest ghost in 2D, not the row at the tap height', () => {
    // At y of row 2 but right on top of the position-1 ghost's column: the ghost wins.
    expect(nearestGhost(121, 112, spots, 30)?.pos).toBe(1);
    expect(nearestGhost(100, 125, spots, 30)?.pos).toBe(0);
  });
  it('returns null when nothing is within the radius (strictly)', () => {
    expect(nearestGhost(300, 300, spots, 30)).toBeNull();
    expect(nearestGhost(70, 130, [spots[0]!], 30)).toBeNull(); // exactly on the radius
    expect(nearestGhost(100, 100, [], 30)).toBeNull();
  });
  it('breaks an exact tie toward the lower position', () => {
    const tie = [
      { pos: 3, x: 0, y: 10 },
      { pos: 2, x: 0, y: -10 },
    ];
    expect(nearestGhost(0, 0, tie, 50)?.pos).toBe(2);
    expect(nearestGhost(0, 0, [...tie].reverse(), 50)?.pos).toBe(2);
  });
});

describe('captureRadius', () => {
  const at = (...xs: number[]) => xs.map((x, i) => ({ pos: i, x, y: 0 }));
  it('is just over half the gap to the nearest neighbour, between the limits', () => {
    expect(captureRadius(at(0, 100), 22, 36)).toBe(36); // 55 -> capped
    expect(captureRadius(at(0, 50, 100), 22, 36)).toBeCloseTo(27.5);
    expect(captureRadius(at(0, 20), 22, 36)).toBe(22); // 11 -> floor
    expect(captureRadius(at(5), 22, 36)).toBe(36); // a lone ghost
    expect(captureRadius([], 22, 36)).toBe(36);
  });
});

// A staff laid out at 1 CSS px per viewBox unit, so a viewBox distance is a screen distance.
const SCALE = 1;
let staff: StaffInput;
let vb: [number, number, number, number];
const picked: number[] = [];
const closed: number[] = [];
const OPEN = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

function mount(open: number[], perPage?: number) {
  picked.length = 0;
  closed.length = 0;
  staff = createStaffInput({
    clef: 'treble',
    lowPos: -2,
    highPos: 11,
    onAnswer: () => {},
    pick: { isOpen: (p) => open.includes(p), onPick: (p) => picked.push(p), onClosed: (p) => closed.push(p), perPage },
  });
  document.body.append(staff.el);
  const [x, y, w, h] = staff.el.querySelector('svg')!.getAttribute('viewBox')!.split(' ').map(Number) as [number, number, number, number];
  vb = [x, y, w, h];
  const rect = { left: 0, top: 0, width: w * SCALE, height: h * SCALE, right: w * SCALE, bottom: h * SCALE, x: 0, y: 0 };
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ ...rect, toJSON: () => rect } as DOMRect);
}
const slider = () => staff.el.querySelector<HTMLElement>('[role="slider"]')!;
const ptr = (kind: string, x: number, y: number) =>
  slider().dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch', clientX: x, clientY: y, button: 0, isPrimary: true }));
const ghost = () => (staff.el.dataset.ghost === undefined ? null : Number(staff.el.dataset.ghost));
const headCentre = (pos: number) => {
  const g = staff.el.querySelector(`.staff-input__open[data-pos="${pos}"]`)!;
  return { x: Number(/translate\(([-\d.]+)/.exec(g.querySelector('path')!.getAttribute('transform')!)![1]) + GHOST_W / 2 - vb[0], y: (yOf(pos) - vb[1]) * SCALE };
};

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('pick staff: taps choose the nearest ghost', () => {
  it('a tap beside a ghost, at the height of its neighbour, still chooses the ghost', () => {
    mount(OPEN);
    const a = headCentre(4);
    const neighbour = yOf(5) - vb[1]; // the next row up, which the old rule would pick
    // Slightly above the ghost's own row, towards the neighbour's, but horizontally on the ghost.
    ptr('pointerdown', a.x + 1, a.y - (a.y - neighbour) * 0.7);
    expect(ghost()).toBe(4);
    ptr('pointerup', a.x + 1, a.y - (a.y - neighbour) * 0.7);
    expect(picked).toEqual([4]);
  });

  it('shows which ghost will be chosen, and slides to another', () => {
    mount(OPEN);
    const a = headCentre(2);
    const b = headCentre(6);
    ptr('pointerdown', a.x, a.y);
    expect(staff.el.querySelectorAll('.staff-input__pick-ring')).toHaveLength(1);
    expect(ghost()).toBe(2);
    ptr('pointermove', b.x, b.y);
    expect(ghost()).toBe(6);
    const ring = staff.el.querySelector('.staff-input__pick-ring')!;
    expect(Number(ring.getAttribute('cx')) - vb[0]).toBeCloseTo(b.x / SCALE, 3);
    ptr('pointerup', b.x, b.y);
    expect(picked).toEqual([6]); // one answer per press
  });

  it('far from every ghost, a tap still picks the line or space at its height', () => {
    mount([0, 1]); // two ghosts on the left half; the right side is empty
    const x = vb[2] - 4;
    ptr('pointerdown', x, yOf(0) - vb[1]);
    ptr('pointerup', x, yOf(0) - vb[1]);
    expect(picked).toEqual([0]);
    ptr('pointerdown', x, yOf(1) - vb[1]);
    ptr('pointerup', x, yOf(1) - vb[1]);
    expect(picked).toEqual([0, 1]);
  });

  it('a locked position away from the ghosts gives the hint, not a note, and draws no head', () => {
    mount([0, 1]);
    const x = vb[2] - 4;
    ptr('pointerdown', x, yOf(5) - vb[1]);
    expect(ghost()).toBe(5);
    expect(staff.el.querySelectorAll('.staff-input__pick-ring')).toHaveLength(0);
    ptr('pointerup', x, yOf(5) - vb[1]);
    expect(closed).toEqual([5]);
    expect(picked).toEqual([]);
  });

  it('sliding off the staff cancels, and a cancel places nothing', () => {
    mount(OPEN);
    const a = headCentre(3);
    ptr('pointerdown', a.x, a.y);
    expect(ghost()).toBe(3);
    ptr('pointermove', a.x, -500);
    expect(ghost()).toBeNull();
    ptr('pointerup', a.x, -500);
    expect(picked).toEqual([]);
    ptr('pointerdown', a.x, a.y);
    ptr('pointercancel', a.x, a.y);
    expect(ghost()).toBeNull();
    expect(picked).toEqual([]);
  });

  it('the capture radius is a real limit: just outside it, the row rule applies', () => {
    mount([0, 8]);
    const a = headCentre(0);
    // GHOST_CAPTURE_MAX_PX + 4 px to the right of the ghost, at the row of position 1 (closed): not captured.
    ptr('pointerdown', a.x + GHOST_CAPTURE_MAX_PX + 4, yOf(1) - vb[1]);
    expect(ghost()).toBe(1);
    ptr('pointercancel', 0, 0);
  });

  it('keeps the ghosts apart: one page per perPage open notes, with Lower / Higher buttons', () => {
    mount(OPEN, 5); // 12 open → 3 pages of 4
    const pages = () => [...staff.el.querySelectorAll('.staff-input__open')].map((g) => Number((g as HTMLElement).dataset.pos));
    expect(pages()).toEqual([0, 1, 2, 3]);
    const higher = staff.el.querySelector<HTMLButtonElement>('button[aria-label="Show higher notes"]')!;
    const lower = staff.el.querySelector<HTMLButtonElement>('button[aria-label="Show lower notes"]')!;
    expect(lower.disabled).toBe(true);
    higher.click();
    expect(pages()).toEqual([4, 5, 6, 7]);
    higher.click();
    expect(pages()).toEqual([8, 9, 10, 11]);
    expect(higher.disabled).toBe(true);
    expect(staff.el.querySelector('.staff-input__pager-label')!.textContent).toBe('Notes 3 of 3');
    lower.click();
    expect(pages()).toEqual([4, 5, 6, 7]);
    // A tap on a note that is on another page still picks it by its row (anywhere along the line).
    const x = vb[2] - 4;
    ptr('pointerdown', x, yOf(1) - vb[1]);
    ptr('pointerup', x, yOf(1) - vb[1]);
    expect(picked).toEqual([1]);
  });

  it('the keyboard turns to the page of the ghost it lands on', () => {
    mount(OPEN, 5);
    const key = (k: string) => slider().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    key('ArrowUp'); // first press: middle line (4), on page 2
    expect(ghost()).toBe(4);
    expect(staff.el.dataset.page).toBe('1');
    key('ArrowDown');
    expect(ghost()).toBe(3);
    expect(staff.el.dataset.page).toBe('0');
    key('Enter');
    expect(picked).toEqual([3]);
  });

  it('without perPage there is one page and no pager (other callers are unchanged)', () => {
    mount(OPEN);
    expect(staff.el.querySelector('.staff-input__pager')).toBeNull();
    expect(staff.el.querySelectorAll('.staff-input__open')).toHaveLength(OPEN.length);
  });

  it('spreads a few ghosts across the staff instead of bunching them', () => {
    mount([0, 1, 2]);
    const xs = [0, 1, 2].map((p) => headCentre(p).x);
    expect(xs[1]! - xs[0]!).toBeGreaterThan(30);
  });
});
