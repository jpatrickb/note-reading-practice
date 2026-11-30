// One student in detail, worked out from a decoded progress code (#43). Pure: no DOM, no I/O, no storage.
// Read-only and kind: nothing here ranks, scores or compares students (D13), and a clef that is waiting
// its turn (the gentle start, #137) is never described as a shortfall.

import { ProgressCodeError, decodeProfileSections } from '../core/codec';
import { type StudentState, dayIndex, isDusty, level } from '../core/engine';
import type { Clef } from '../core/music';
import { isProgressShape } from '../core/syncProtocol';
import { type ModeLite, type NewItem, type Summary, type Unreadable, itemNames, lastLabel, summarize } from './overview';

/** What the detail needs of a mode: the overview's part, plus (optional) whether it offers a placement round. */
export type DetailMode = ModeLite & { placement?: boolean };

/** An item must have been answered at least this many times before it can be "still tricky". */
export const TRICKY_MIN_ATTEMPTS = 10;
/**
 * ...and the learner estimate `m` (a logit of how likely the child is to recall it; silver needs about 1.7)
 * still below this. The progress code caps the counts of answers and of right answers at 15, so a child with
 * 80 answers and 20 right reads as 15 of 15: the counts cannot say how often an item was missed, `m` can.
 * 1.0 is about a 73% recall estimate; the real-engine simulations in tests/teacher-tricky-sim.test.ts
 * justify it (struggling kids' items sit mostly below 0, kids who are learning at a normal pace reach 1.2 or more).
 */
export const TRICKY_MAX_M = 1.0;
/** At most this many are listed (the ones with the lowest share right first). */
export const TRICKY_MAX_SHOWN = 5;

export interface TrickyItem {
  modeId: string;
  itemId: string;
  /** "D in bass clef", "Place It: D". */
  label: string;
  /** Answers given (the code caps it at 15). */
  attempts: number;
  /** Learner estimate, for ordering only (never shown). */
  m: number;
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
 * silver ever earned, and a learner estimate below TRICKY_MAX_M. Counts of right answers are not used (the
 * code caps them). An item that earned silver or gold and then faded is a "polish", not tricky; one answered
 * only a few times is just new. Lowest estimate first, then item id (so the order is stable).
 */
export function stillTricky(state: StudentState, mode: DetailMode): TrickyItem[] {
  const names = itemNames(mode);
  const out: TrickyItem[] = [];
  for (const [itemId, it] of Object.entries(state.items)) {
    if (!it.unlocked || it.best > 0 || it.n < TRICKY_MIN_ATTEMPTS || it.m >= TRICKY_MAX_M) continue;
    const base = names.get(itemId) ?? itemId;
    const lane = laneWords(mode, itemId);
    out.push({ modeId: mode.id, itemId, label: lane ? `${base} in ${lane}` : base, attempts: it.n, m: it.m });
  }
  return out.sort((a, b) => a.m - b.m || a.itemId.localeCompare(b.itemId));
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

// ───────────── which clefs have been started ─────────────

export interface ClefInfo {
  modeId: string;
  modeTitle: string;
  /** Clefs with at least one answer in this mode. */
  started: Clef[];
}

/**
 * For each mode with treble and bass lanes: the clefs with an answer in them. A fact from the progress
 * code and nothing more: the clef a child chose and any placement round are not in it, so nothing is
 * said about what is planned or what was used.
 */
export function clefInfo(states: Readonly<Record<string, StudentState | undefined>>, modes: readonly DetailMode[]): ClefInfo[] {
  const out: ClefInfo[] = [];
  for (const m of modes) {
    const state = states[m.id];
    const set = m.core.engine.set;
    if (!state || !set.groups['treble'] || !set.groups['bass']) continue;
    const started = (['treble', 'bass'] as const).filter((clef) => set.groups[clef]!.some((i) => (state.items[i.id]?.n ?? 0) > 0));
    if (started.length > 0) out.push({ modeId: m.id, modeTitle: m.title, started });
  }
  return out;
}

/** "Has started: treble in Name It, Place It; bass in Name It", or '' when no clef practice yet. */
export function startedLine(info: readonly ClefInfo[]): string {
  const parts = (['treble', 'bass'] as const)
    .map((clef) => ({ clef, titles: info.filter((c) => c.started.includes(clef)).map((c) => c.modeTitle) }))
    .filter((x) => x.titles.length > 0)
    .map((x) => `${x.clef} in ${x.titles.join(', ')}`);
  return parts.length > 0 ? `Has started: ${parts.join('; ')}` : '';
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

export interface PolishGroup {
  /** The note as the teacher reads it ("low G (treble clef)"), without the mode's name. */
  note: string;
  /** The modes it has faded in, in the registry's order. */
  modes: string[];
}

/** How many polish lines the page shows, and how many groups the summary names. */
export const POLISH_LINES = 6;
export const SUMMARY_POLISH = 3;

/**
 * Faded notes that could use a polish, grouped by what the teacher can act on: the same note across modes
 * on one line. Groups that include Name It come first, then by the registry's order of their first mode
 * (the staff-reading modes come early there), then the most modes. Empty when the date is not trusted.
 */
export function polishGroups(detail: Detail): PolishGroup[] {
  if (detail.at === null) return [];
  const groups = new Map<string, { note: string; modes: string[]; first: number }>();
  detail.modes.forEach((m, index) => {
    const names = itemNames(m);
    for (const [id, it] of Object.entries(detail.states[m.id]!.items)) {
      if (level(it) === 'locked' || !isDusty(it, detail.at!)) continue;
      const full = names.get(id) ?? id;
      const note = m.id !== 'name' && full.startsWith(`${m.title}: `) ? full.slice(m.title.length + 2) : full;
      const g = groups.get(note) ?? { note, modes: [], first: m.id === 'name' ? -1 : index };
      if (!g.modes.includes(m.title)) g.modes.push(m.title);
      groups.set(note, g);
    }
  });
  return [...groups.values()]
    .sort((a, b) => a.first - b.first || b.modes.length - a.modes.length || a.note.localeCompare(b.note))
    .map(({ note, modes }) => ({ note, modes }));
}

/** "low G (treble clef): Name It, Place It" */
export const polishLine = (g: PolishGroup): string => `${g.note}: ${g.modes.join(', ')}`;

// ───────────── the lesson summary ─────────────

export const SUMMARY_MAX_LINES = 5;
const MAX_NAMED = 3;

const some = (labels: readonly string[]): string => (labels.length <= MAX_NAMED ? labels.join(', ') : `${labels.slice(0, MAX_NAMED).join(', ')}, and ${labels.length - MAX_NAMED} more`);

/** Practice days of this week and of the week before (the calendar's last two rows). */
export function weekCounts(calendar: CalendarDay[][]): { thisWeek: number; lastWeek: number; earlyInWeek: boolean } {
  const count = (w: CalendarDay[] | undefined) => (w ?? []).filter((d) => d.practiced).length;
  const cur = calendar[calendar.length - 1] ?? [];
  const todayAt = cur.findIndex((d) => d.today);
  return { thisWeek: count(cur), lastWeek: count(calendar[calendar.length - 2]), earlyInWeek: todayAt >= 0 && todayAt <= 1 };
}

/**
 * Three to five plain lines for the teacher to glance at before a lesson, from this student's data only
 * (no comparison with anyone, no praise or blame), most useful first: what is worth a look, what is new
 * since the teacher last looked, what needs a polish (the top few, grouped), then practice days. On a
 * Monday or Tuesday the week before is given too, so "none yet this week" is not read as a problem.
 * `news` is what was new when the teacher opened the student (before it was marked seen).
 */
export function lessonSummary(detail: Detail, news: readonly NewItem[], now: number): string[] {
  const s = detail.summary;
  const lines: string[] = [];
  const tricky = worthALook(detail.tricky);
  lines.push(tricky ? `${tricky}.` : 'Nothing stands out as tricky.');
  lines.push(news.length > 0 ? `New since you last looked: ${some(news.map((n) => `${n.level} ${n.label}`))}.` : 'Nothing new since you last looked.');
  if (detail.at !== null) {
    const groups = polishGroups(detail);
    if (groups.length > 0) {
      const more = groups.length - SUMMARY_POLISH;
      lines.push(`Needs a polish: ${groups.slice(0, SUMMARY_POLISH).map(polishLine).join('; ')}${more > 0 ? `; and ${more} more` : ''}.`);
    }
  }
  if (s.last.kind === 'never') lines.push('No practice yet.');
  else if (s.daysThisWeek === null || !detail.calendar) lines.push('Dates are hidden because the server’s clock looks off.');
  else {
    const w = weekCounts(detail.calendar);
    const last = s.last.kind === 'at' ? ` Last practiced: ${lastLabel(s.last, now).toLowerCase()}.` : '';
    if (w.earlyInWeek) lines.push(`${w.lastWeek} of ${s.goal} days last week; ${w.thisWeek === 0 ? 'none yet this week' : `${w.thisWeek} so far this week`}.${last}`);
    else lines.push(`Practiced ${w.thisWeek} of ${s.goal} days this week.${last}`);
  }
  return lines.slice(0, SUMMARY_MAX_LINES);
}
