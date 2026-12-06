// What the teacher's overview shows for one student, worked out from a decoded progress code (#42).
// Pure: no DOM, no I/O. The progress code came from the server, so it is untrusted: decoding fails
// closed (a code that cannot be read becomes "unreadable", never a crash), and nothing here builds HTML.
//
// No comparison between kids (D13): nothing here ranks, scores or flags a student. The only orders
// offered are by name and by when each student last practiced.

import { ProgressCodeError, decodeProfileSections } from '../core/codec';
import { type StudentState, daysThisWeek, dayIndex, isDusty, level } from '../core/engine';
import { WEEKLY_GOAL } from '../core/engine';
import { isProgressShape } from '../core/syncProtocol';
import type { UiMode } from '../ui/mode';
import type { SeenSnapshot, Student } from './roster';

/** The part of a mode the overview needs (a `UiMode` fits). */
export type ModeLite = Pick<UiMode, 'id' | 'title' | 'itemLabel' | 'core'>;

export interface ModeTotals {
  id: string;
  title: string;
  silver: number;
  gold: number;
  /** Faded silver/gold notes in this mode that need a polish; null when the date is not trusted. */
  polish: number | null;
}

export interface NewItem {
  modeId: string;
  modeTitle: string;
  itemId: string;
  label: string;
  level: 'silver' | 'gold';
}

/** When the student last practiced: never, a time, or unknown (no trustworthy date). */
/** `day` is the newest practice day the student's device recorded (the same days the week count uses), when it has one. */
export type LastPracticed = { kind: 'never' } | { kind: 'at'; at: number; day?: number } | { kind: 'unknown' };

export interface Summary {
  silver: number;
  gold: number;
  modes: ModeTotals[];
  last: LastPracticed;
  /** Days practiced this week, or null when the date is not trusted. */
  daysThisWeek: number | null;
  goal: number;
  /** Notes (all modes) that need a polish, or null when the date is not trusted. */
  polish: number | null;
  /** The levels reached, for the "new since you last looked" diff and for "Got it". */
  snapshot: SeenSnapshot;
}

/** Why a code can't be shown. */
export type Unreadable = 'newer' | 'broken';

const SLACK = 5 * 60_000;

/**
 * Decode and summarize a record's progress code. `at` is the server's time when it can be believed
 * (codes are written relative to it), else null: levels and totals are time-free and still shown, but
 * every date-based figure becomes unknown rather than wrong.
 */
export function summarize(progress: unknown, modes: readonly ModeLite[], at: number | null, localNow: number): Summary | Unreadable {
  if (!isProgressShape(progress)) return 'broken';
  let decoded;
  try {
    decoded = decodeProfileSections(progress, at ?? localNow);
  } catch (e) {
    // The codec says "different version" for a code written by a newer game; anything else is damage.
    return e instanceof ProgressCodeError && /different version/.test(e.message) ? 'newer' : 'broken';
  }
  if (decoded.unreadable > 0) return 'newer';
  const profile = decoded.profile as Record<string, StudentState | undefined>;
  const totals: ModeTotals[] = [];
  const snapshot: SeenSnapshot = {};
  const states: StudentState[] = [];
  let lastAny = 0;
  for (const m of modes) {
    const state = profile[m.id];
    if (!state || !decoded.present.includes(m.id)) continue;
    states.push(state);
    let silver = 0;
    let gold = 0;
    let polish = 0;
    const snap: Record<string, 1 | 2> = {};
    for (const [itemId, it] of Object.entries(state.items)) {
      const l = level(it);
      if (l === 'silver') silver++;
      if (l === 'gold') gold++;
      if (l === 'silver' || l === 'gold') snap[itemId] = l === 'gold' ? 2 : 1;
      if (at !== null && isDusty(it, at)) polish++;
      if (Number.isFinite(it.last) && it.last > lastAny) lastAny = it.last;
    }
    if (silver + gold > 0) snapshot[m.id] = snap;
    if (silver + gold > 0 || Object.values(state.items).some((it) => it.n > 0)) totals.push({ id: m.id, title: m.title, silver, gold, polish: at === null ? null : polish });
  }
  const lastDay = Math.max(-1, ...states.flatMap((st) => st.practiceDays));
  const last: LastPracticed = lastAny === 0 ? { kind: 'never' } : at === null || lastAny > at + SLACK ? { kind: 'unknown' } : { kind: 'at', at: lastAny, ...(lastDay >= 0 ? { day: lastDay } : {}) };
  return {
    silver: totals.reduce((a, t) => a + t.silver, 0),
    gold: totals.reduce((a, t) => a + t.gold, 0),
    modes: totals,
    last,
    daysThisWeek: at === null ? null : daysThisWeek(states, at),
    goal: WEEKLY_GOAL,
    polish: at === null ? null : totals.reduce((a, t) => a + (t.polish ?? 0), 0),
    snapshot,
  };
}

const LOW_HIGH: Record<number, string[]> = { 2: ['low', 'high'], 3: ['low', 'middle', 'high'] };
const names = new WeakMap<ModeLite, Map<string, string>>();

/**
 * What the teacher reads for each item of a mode. Items the kids' label cannot tell apart (Name It's
 * two Ds in the treble clef) are told apart by pitch: "low D", "high D" (or the note name, like "D4",
 * when there are more than three). Outside Name It the mode comes first ("Place It: D").
 */
export function itemNames(m: ModeLite): Map<string, string> {
  const hit = names.get(m);
  if (hit) return hit;
  const set = m.core.engine.set;
  const label = (id: string): string => {
    try {
      return m.itemLabel(id);
    } catch {
      return id;
    }
  };
  const groups = new Map<string, string[]>();
  for (const { id } of [...set.items, ...set.retired]) groups.set(label(id), [...(groups.get(label(id)) ?? []), id]);
  const out = new Map<string, string>();
  for (const [text, ids] of groups) {
    const pitched = ids.map((id) => ({ id, m: /([A-G](?:##|#|bb|b)?)(-?\d)$/.exec(id) })).filter((x): x is { id: string; m: RegExpExecArray } => x.m !== null);
    const sorted = pitched.length === ids.length ? [...pitched].sort((a, b) => Number(a.m[2]) - Number(b.m[2])) : [];
    ids.forEach((id) => {
      let name = text;
      if (ids.length > 1) {
        const at = sorted.findIndex((x) => x.id === id);
        const words = LOW_HIGH[ids.length];
        name = at < 0 ? `${text} (${ids.indexOf(id) + 1})` : words ? `${words[at]} ${text}` : `${text} ${sorted[at]!.m[1]}${sorted[at]!.m[2]}`;
      }
      out.set(id, name);
    });
  }
  // Still alike (Melody Boss tunes ending on the same note): the tail of the item id says which one (the tune's notes).
  const count = new Map<string, number>();
  for (const v of out.values()) count.set(v, (count.get(v) ?? 0) + 1);
  for (const [id, v] of out) {
    const tail = id.split(':').pop() ?? id;
    const unique = (count.get(v) ?? 0) > 1 ? `${v} [${tail}]` : v;
    out.set(id, m.id === 'name' ? unique : `${m.title}: ${unique}`);
  }
  names.set(m, out);
  return out;
}

const rank = (l: 1 | 2 | undefined): number => l ?? 0;

/**
 * Items that reached silver or gold since the teacher last looked. With no earlier look (a student
 * just added) there is nothing "new": the first look is the baseline, taken when she adds the student.
 */
export function newSince(seen: SeenSnapshot | undefined, now: SeenSnapshot, modes: readonly ModeLite[]): NewItem[] {
  if (!seen) return [];
  const out: NewItem[] = [];
  for (const m of modes) {
    const cur = now[m.id];
    if (!cur) continue;
    for (const [itemId, lv] of Object.entries(cur)) {
      if (rank(lv) > rank(seen[m.id]?.[itemId])) out.push({ modeId: m.id, modeTitle: m.title, itemId, label: itemNames(m).get(itemId) ?? itemId, level: lv === 2 ? 'gold' : 'silver' });
    }
  }
  return out;
}

/** The higher level for each item: levels never go down, so an older copy of a record never makes things "new" again. */
export function mergeSeen(a: SeenSnapshot | undefined, b: SeenSnapshot): SeenSnapshot {
  const out: SeenSnapshot = {};
  for (const src of [a ?? {}, b]) {
    for (const [mode, items] of Object.entries(src)) {
      const dst = (out[mode] ??= {});
      for (const [item, lv] of Object.entries(items)) if (rank(lv) > rank(dst[item])) dst[item] = lv;
    }
  }
  return out;
}

// ───────────── what is shown, and in what order ─────────────

/** "Today", "Yesterday", "3 days ago", "About 2 months ago": calm, no exact times. */
export function practicedLabel(at: number, now: number, day?: number): string {
  // The day the student's device recorded, when there is one: the same day the week count uses, so the two agree.
  const days = dayIndex(now) - (day ?? dayIndex(at));
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  return `${Math.round(days / 30)} months ago`;
}

export function lastLabel(last: LastPracticed | undefined, now: number): string {
  if (!last) return '';
  if (last.kind === 'never') return 'Not yet';
  if (last.kind === 'unknown') return 'Unknown';
  return practicedLabel(last.at, now, last.day);
}

export type SortKey = 'name' | 'last';

export interface Row {
  student: Student;
  last?: LastPracticed;
}

const byName = (a: Row, b: Row) => a.student.name.localeCompare(b.student.name, undefined, { sensitivity: 'base' }) || a.student.id.localeCompare(b.student.id);

/**
 * Name (the default), or last practiced with the longest ago first (the students to check in with).
 * Students with no date (not found, not yet practiced, unknown) come last, by name. Never by score (D13).
 */
export function sortRows<T extends Row>(rows: readonly T[], key: SortKey): T[] {
  const copy = [...rows];
  if (key === 'name') return copy.sort(byName);
  const at = (r: Row) => (r.last?.kind === 'at' ? r.last.at : null);
  return copy.sort((a, b) => {
    const x = at(a);
    const y = at(b);
    if (x !== null && y !== null) return x - y || byName(a, b);
    if (x !== null) return -1;
    if (y !== null) return 1;
    return byName(a, b);
  });
}
