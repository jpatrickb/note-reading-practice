// One student in detail, worked out from a decoded progress code (#43). Pure: no DOM, no I/O, no storage.
// Read-only and kind: nothing here ranks, scores or compares students (D13), and a clef that is waiting
// its turn (the gentle start, #137) is never described as a shortfall.

import { ProgressCodeError, decodeProfileSections } from '../core/codec';
import { type StudentState, dayIndex, isDusty, level } from '../core/engine';
import { gentleClefs } from '../core/gentleClef';
import type { Clef } from '../core/music';
import { canPlace } from '../core/placement';
import { isProgressShape } from '../core/syncProtocol';
import { type ModeLite, type NewItem, type Summary, type Unreadable, itemNames, lastLabel, summarize } from './overview';

/** What the detail needs of a mode: the overview's part, plus (optional) whether it offers a placement round. */
export type DetailMode = ModeLite & { placement?: boolean };

/** An item must have been answered at least this many times before it can be "still tricky". */
export const TRICKY_MIN_ATTEMPTS = 10;
/** ...and at most this share of those answers right, with no silver earned yet. */
export const TRICKY_MAX_ACCURACY = 0.7;
/** At most this many are listed (the ones with the lowest share right first). */
export const TRICKY_MAX_SHOWN = 5;

export interface TrickyItem {
  modeId: string;
  itemId: string;
  /** "D in bass clef", "Place It: D". */
  label: string;
  attempts: number;
  correct: number;
}

const CLEF_WORDS: Record<string, string> = { treble: 'treble clef', bass: 'bass clef' };

/** Where an item lives, in words ("bass clef"), or '' when the mode has no clef lanes. */
function laneWords(mode: DetailMode, itemId: string): string {
  const groups = mode.core.engine.set.groups;
  for (const clef of ['treble', 'bass'] as const) if (groups[clef]?.some((i) => i.id === itemId)) return CLEF_WORDS[clef]!;
  return '';
}

/**
 * Items that are still weak after many attempts: open, answered at least TRICKY_MIN_ATTEMPTS times, no
 * silver ever earned, and at most TRICKY_MAX_ACCURACY of the answers right. An item that earned silver and
 * then faded is a "polish", not tricky; one answered only a few times is just new. Lowest share right
 * first, then most attempts, then item id (so the order is stable).
 */
export function stillTricky(state: StudentState, mode: DetailMode): TrickyItem[] {
  const names = itemNames(mode);
  const out: TrickyItem[] = [];
  for (const [itemId, it] of Object.entries(state.items)) {
    if (!it.unlocked || it.best > 0 || it.n < TRICKY_MIN_ATTEMPTS || it.c / it.n > TRICKY_MAX_ACCURACY) continue;
    const base = names.get(itemId) ?? itemId;
    const lane = laneWords(mode, itemId);
    out.push({ modeId: mode.id, itemId, label: lane ? `${base} in ${lane}` : base, attempts: it.n, correct: it.c });
  }
  return out.sort((a, b) => a.correct / a.attempts - b.correct / b.attempts || b.attempts - a.attempts || a.itemId.localeCompare(b.itemId));
}

/** "Worth a look: D in bass clef, E in treble clef" (a kind, short list), or '' when there is nothing. */
export function worthALook(items: readonly TrickyItem[]): string {
  if (items.length === 0) return '';
  const shown = items.slice(0, TRICKY_MAX_SHOWN).map((i) => i.label);
  const more = items.length - shown.length;
  return `Worth a look: ${shown.join(', ')}${more > 0 ? `, and ${more} more` : ''}`;
}

// ───────────── practice days: the last three weeks ─────────────

export interface CalendarDay {
  /** Day index (days since 1970-01-01 in this computer's time zone). */
  day: number;
  practiced: boolean;
  /** After today: shown blank, never as a missed day. */
  future: boolean;
  today: boolean;
}

export const CALENDAR_WEEKS = 3;

/**
 * The practice days of the last three weeks as three Monday-start rows of seven, oldest row first. Same
 * day rules as the kids' home screen and `daysThisWeek`: any practice in any mode counts, weeks start on
 * Monday, and days come from the days the student's device recorded (it keeps its latest 21).
 */
export function practiceCalendar(states: readonly StudentState[], now: number): CalendarDay[][] {
  const today = dayIndex(now);
  const weekStart = today - ((today + 3) % 7);
  const days = new Set(states.flatMap((s) => s.practiceDays));
  return Array.from({ length: CALENDAR_WEEKS }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => {
      const day = weekStart - (CALENDAR_WEEKS - 1 - w) * 7 + d;
      return { day, practiced: days.has(day) && day <= today, future: day > today, today: day === today };
    }),
  );
}

// ───────────── clefs and where each lane starts ─────────────

export type LaneStatus = 'practicing' | 'waiting' | 'not-started';

export interface LaneInfo {
  clef: Clef;
  status: LaneStatus;
  /** Nothing answered here yet, and the starting-point (placement) round is still available. */
  placementOpen: boolean;
}

export interface ClefInfo {
  modeId: string;
  modeTitle: string;
  lanes: LaneInfo[];
}

/**
 * For each mode with treble and bass lanes that the student has touched: which clefs are in practice, and
 * which are waiting their turn. The clef setting is not part of the progress code, so this assumes "Both"
 * (the default) and applies the gentle-start rule to progress: a clef that has not started yet is either
 * "waiting" (the other clef is still being built up) or simply "not started".
 */
export function clefInfo(states: Readonly<Record<string, StudentState | undefined>>, modes: readonly DetailMode[]): ClefInfo[] {
  const out: ClefInfo[] = [];
  for (const m of modes) {
    const state = states[m.id];
    const set = m.core.engine.set;
    if (!state || !set.groups['treble'] || !set.groups['bass']) continue;
    if (!Object.values(state.items).some((it) => it.n > 0)) continue;
    const active = gentleClefs(['treble', 'bass'], set, state, states['name']);
    const lanes = (['treble', 'bass'] as const).map((clef): LaneInfo => {
      const started = set.groups[clef]!.some((i) => (state.items[i.id]?.n ?? 0) > 0);
      const placementOpen = !!m.placement && !started && canPlace(m.core.engine, state, clef);
      return { clef, status: started ? 'practicing' : active.includes(clef) ? 'not-started' : 'waiting', placementOpen };
    });
    out.push({ modeId: m.id, modeTitle: m.title, lanes });
  }
  return out;
}

// ───────────── the whole detail ─────────────

export interface Detail {
  summary: Summary;
  /** Learner models by mode id, for the mode's own map. */
  states: Record<string, StudentState>;
  /** Modes with progress, in the registry's order. */
  modes: DetailMode[];
  tricky: TrickyItem[];
  /** Null when the date is not trusted. */
  calendar: CalendarDay[][] | null;
  clefs: ClefInfo[];
  /** The server's time when it can be believed (null: dates are hidden). */
  at: number | null;
}

/** Decode a record's progress for the detail view; a string says why it cannot be shown. */
export function detailOf(progress: unknown, modes: readonly DetailMode[], at: number | null, localNow: number): Detail | Unreadable {
  const summary = summarize(progress, modes, at, localNow);
  if (typeof summary === 'string') return summary;
  if (!isProgressShape(progress)) return 'broken';
  let decoded;
  try {
    decoded = decodeProfileSections(progress, at ?? localNow);
  } catch (e) {
    return e instanceof ProgressCodeError && /different version/.test(e.message) ? 'newer' : 'broken';
  }
  const profile = decoded.profile as Record<string, StudentState | undefined>;
  const states: Record<string, StudentState> = {};
  const used: DetailMode[] = [];
  for (const m of modes) {
    const st = profile[m.id];
    if (!st || !decoded.present.includes(m.id) || !summary.modes.some((t) => t.id === m.id)) continue;
    states[m.id] = st;
    used.push(m);
  }
  return {
    summary,
    states,
    modes: used,
    tricky: used.flatMap((m) => stillTricky(states[m.id]!, m)),
    calendar: at === null ? null : practiceCalendar(Object.values(states), at),
    clefs: clefInfo(states, used),
    at,
  };
}

/** Faded notes that could use a polish, with their names (empty when the date is not trusted). */
export function polishList(detail: Detail): { modeId: string; label: string }[] {
  if (detail.at === null) return [];
  const out: { modeId: string; label: string }[] = [];
  for (const m of detail.modes) {
    const names = itemNames(m);
    for (const [id, it] of Object.entries(detail.states[m.id]!.items)) if (level(it) !== 'locked' && isDusty(it, detail.at)) out.push({ modeId: m.id, label: names.get(id) ?? id });
  }
  return out;
}

// ───────────── the lesson summary ─────────────

export const SUMMARY_MAX_LINES = 5;
const MAX_NAMED = 3;

const some = (labels: readonly string[]): string => (labels.length <= MAX_NAMED ? labels.join(', ') : `${labels.slice(0, MAX_NAMED).join(', ')}, and ${labels.length - MAX_NAMED} more`);

/**
 * Three to five plain lines for the teacher to glance at before a lesson, from this student's data only
 * (no comparison with anyone, no praise or blame): days this week and when they last practiced, what is
 * new since the teacher last looked, what is worth a look, what needs a polish, and which clef joins
 * in later. `news` is what was new when the teacher opened the student (before it was marked seen).
 */
export function lessonSummary(detail: Detail, news: readonly NewItem[], now: number): string[] {
  const s = detail.summary;
  const lines: string[] = [];
  if (s.last.kind === 'never') lines.push('No practice yet.');
  else if (s.daysThisWeek === null) lines.push('Dates are hidden because the server’s clock looks off.');
  else lines.push(`Practiced ${s.daysThisWeek} of ${s.goal} days this week${s.last.kind === 'at' ? `; last practiced: ${lastLabel(s.last, now).toLowerCase()}` : ''}.`);
  lines.push(news.length > 0 ? `New since you last looked: ${some(news.map((n) => `${n.level} ${n.label}`))}.` : 'Nothing new since you last looked.');
  const tricky = worthALook(detail.tricky);
  if (tricky) lines.push(`${tricky}.`);
  const polish = polishList(detail);
  if (polish.length > 0) lines.push(`Needs a polish: ${some(polish.map((p) => p.label))}.`);
  const waiting = detail.clefs.flatMap((c) => c.lanes.filter((l) => l.status === 'waiting').map((l) => `${c.modeTitle}, ${l.clef} clef`));
  if (waiting.length > 0) lines.push(`Joins in later, as planned: ${some(waiting)}.`);
  return lines.slice(0, SUMMARY_MAX_LINES);
}
