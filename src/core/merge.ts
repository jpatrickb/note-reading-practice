// Merging two devices' progress (sync, #41). Pure: no I/O, no clock.
//
// The rules (decision #11, sync design): per item, the record with more answers wins and a tie goes
// to the later `last`; `best` is the higher of the two and an unlocked item stays unlocked, so a
// level never goes down; practice days are unioned; the speed baseline is the larger of the two. Every rule is symmetric (merge(a, b) equals merge(b, a)) and merging the result with
// either side again changes nothing (idempotent), so devices can pull, merge and push in any order
// and still agree. The server never merges: it only compares and sets.

import { type DecodedCode, type Profile, decodeProfileSections, encodeProfile, mergeImport } from './codec';
import { type ItemState, PARAMS, type StudentState } from './engine';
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
  // The speed baseline: a known one beats an unknown one (0), otherwise the larger. Decision #11 said "the
  // side with more answers", but that depends on how many answers each code carries, which the code does
  // not keep exactly, so two devices could keep swapping. The larger value is the same on every device, and
  // the baseline moves toward the kid's real speed again with every answer.
  const rtBaseline = (aAsCoded ?? a).rtBaseline >= b.rtBaseline ? a.rtBaseline : b.rtBaseline;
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
    if (other.present.includes(m.id) && device[m.id]) profile[m.id] = mergeStates(device[m.id]!, other.profile[m.id]!, asCoded[m.id]);
  }
  return mergeImport(device, { ...other, profile: profile as Profile }, modes);
}
