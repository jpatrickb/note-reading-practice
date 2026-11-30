// Merging two devices' progress (sync, #41). Pure: no I/O; the clock is passed in.
//
// The rules (decision #11, sync design): per item, the record with more answers wins and a tie goes
// to the later `last`; `best` is the higher of the two and an unlocked item stays unlocked, so a
// level never goes down; practice days are unioned; the speed baseline comes from the side with more
// answers. Times from the future (a clock set ahead) are clamped. The rules are symmetric (merge(a, b) equals
// merge(b, a)) and merging the result with either side again changes nothing (idempotent). They are not
// strictly associative (ties on answers and time, and the baseline, are settled pairwise), but every pull
// merges into what the server holds, so devices settle on the same record. The server never merges: it only compares and sets.

import { type DecodedCode, type Profile, decodeProfileSections, encodeProfile, mergeImport } from './codec';
import { type ItemState, PARAMS, type StudentState, dayIndex } from './engine';
import { CORE_MODES, type CoreMode } from './modes';

/** Which of two records of one item is "further along": more answers, then the later `last`, then anything fixed so the choice is symmetric. */
function furtherAlong(a: ItemState, b: ItemState): ItemState {
  const keys = ['n', 'last', 'best', 'c', 'm', 's', 'rt', 'silverDay'] as const;
  for (const k of keys) if (a[k] !== b[k]) return a[k] > b[k] ? a : b;
  return a.unlocked ? a : b;
}

/**
 * One item on two devices. Never lowers `best`, never re-locks an item, keeps the earliest silver day.
 * `aAsCoded` is `a` as a progress code holds it (see `mergeProfiles`): when given, it, not `a`, is
 * compared with `b` to pick the winner, so both devices pick the same one.
 */
export function mergeItem(a: ItemState, b: ItemState, aAsCoded: ItemState = a): ItemState {
  const win = furtherAlong(aAsCoded, b) === aAsCoded ? a : b;
  const days = [a.silverDay, b.silverDay].filter((d) => d >= 0);
  return {
    ...win,
    unlocked: a.unlocked || b.unlocked,
    best: Math.max(a.best, b.best) as 0 | 1 | 2,
    silverDay: days.length > 0 ? Math.min(...days) : -1,
  };
}

const total = (s: StudentState): number => Object.values(s.items).reduce((t, it) => t + it.n, 0);
const latest = (s: StudentState): number => Object.values(s.items).reduce((t, it) => Math.max(t, it.last), 0);

function pickBaseline(aCoded: StudentState, a: StudentState, b: StudentState): number {
  if (aCoded.rtBaseline === 0 || b.rtBaseline === 0) return aCoded.rtBaseline === 0 ? b.rtBaseline : a.rtBaseline;
  const [ta, tb] = [total(aCoded), total(b)];
  if (ta !== tb) return ta > tb ? a.rtBaseline : b.rtBaseline;
  const [la, lb] = [latest(aCoded), latest(b)];
  if (la !== lb) return la > lb ? a.rtBaseline : b.rtBaseline;
  return aCoded.rtBaseline >= b.rtBaseline ? a.rtBaseline : b.rtBaseline;
}

/** How far ahead of this device's clock a time from another device may be (its clock may be a little off). */
export const CLOCK_TOLERANCE_MS = 6 * 3_600_000;

/**
 * A learner model with no time in the future: a device whose clock runs ahead must not freeze an item's
 * decay (a `last` in the future makes it look freshly answered) or fake a silver day. Idempotent.
 */
export function clampToNow(state: StudentState, now: number): StudentState {
  const limit = now + CLOCK_TOLERANCE_MS;
  const today = dayIndex(now) + 1;
  const items: Record<string, ItemState> = {};
  for (const id in state.items) {
    const it = state.items[id]!;
    items[id] = it.last > limit || it.silverDay > today ? { ...it, last: Math.min(it.last, limit), silverDay: it.silverDay > today ? today : it.silverDay } : it;
  }
  return {
    ...state,
    items,
    practiceDays: [...new Set(state.practiceDays.map((d) => Math.min(d, today)))],
    recentErrors: state.recentErrors.map((e) => (e.at > limit ? { ...e, at: limit } : e)),
    lessonsSeen: Object.fromEntries(Object.entries(state.lessonsSeen).map(([k, v]) => [k, Math.min(v, limit)])),
  };
}

const maxByKey = (a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>): Record<string, number> => {
  const out: Record<string, number> = { ...a };
  for (const k in b) out[k] = Math.max(out[k] ?? 0, b[k]!);
  return out;
};

/** One mode's learner model on two devices (see the rules at the top of this file). */
export function mergeStates(a: StudentState, b: StudentState, aAsCoded?: StudentState): StudentState {
  const items: Record<string, ItemState> = {};
  for (const id of new Set([...Object.keys(a.items), ...Object.keys(b.items)])) {
    const x = a.items[id];
    const y = b.items[id];
    items[id] = x && y ? mergeItem(x, y, aAsCoded?.items[id]) : { ...(x ?? y)! };
  }
  // The speed baseline comes from the side with more answers (as the code counts them), then the one
  // that answered more recently; a known baseline beats an unknown one (0). So it can go down again
  // when the device that has played more is the faster one. The final tie goes to the larger value.
  const ca = aAsCoded ?? a;
  const rtBaseline = pickBaseline(ca, a, b);
  const seen = new Set<string>();
  const recentErrors = [...a.recentErrors, ...b.recentErrors]
    .filter((e) => {
      const key = `${e.at}|${e.itemId}|${e.answer}`;
      return !seen.has(key) && (seen.add(key), true);
    })
    .sort((x, y) => x.at - y.at || (x.itemId < y.itemId ? -1 : x.itemId > y.itemId ? 1 : x.answer < y.answer ? -1 : x.answer > y.answer ? 1 : 0))
    .slice(-PARAMS.maxErrors)
    .map((e) => ({ ...e }));
  const out: StudentState = {
    version: 1,
    items,
    rtBaseline,
    confusions: maxByKey(a.confusions, b.confusions),
    recentErrors,
    practiceDays: [...new Set([...a.practiceDays, ...b.practiceDays])].sort((x, y) => x - y).slice(-PARAMS.maxPracticeDays),
    lessonsSeen: maxByKey(a.lessonsSeen, b.lessonsSeen),
  };
  if (a.runs || b.runs) out.runs = maxByKey(a.runs ?? {}, b.runs ?? {});
  return out;
}

/**
 * This device's profile merged with what another device saved. Only the modes the other side
 * carries progress for are touched (the rest are the device's own, by reference, as `mergeImport`
 * returns them). Neither argument is mutated.
 */
export function mergeProfiles(device: Profile, other: DecodedCode, now: number, modes: readonly CoreMode[] = CORE_MODES): Profile {
  // A progress code keeps less than a device does (an answer count stops at 15, times are rounded), so
  // "who is further along" is judged on the device's progress as its code would hold it, the same
  // numbers the other device sees. Both devices then pick the same winner, and the codes they write agree.
  const asCoded = decodeProfileSections(encodeProfile(device, now, modes), now, modes).profile;
  const profile: Record<string, StudentState> = { ...other.profile };
  for (const m of modes) {
    if (other.present.includes(m.id) && device[m.id]) profile[m.id] = clampToNow(mergeStates(device[m.id]!, other.profile[m.id]!, asCoded[m.id]), now);
  }
  return mergeImport(device, { ...other, profile: profile as Profile }, modes);
}
