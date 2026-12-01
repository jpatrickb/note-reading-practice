// Merging two devices' progress (sync, #41). Pure: no I/O; the clock is passed in.
//
// The rules (decision #11, sync design): per item, the record with more answers wins and a tie goes
// to the later `last`; `best` is the higher of the two and an unlocked item stays unlocked, so a
// level never goes down; practice days are unioned; the speed baseline comes from the side with more
// answers. Dates beyond the server's time + 6 h (a clock set ahead) are pulled back. The rules are symmetric (merge(a, b) equals
// merge(b, a)) and merging the result with either side again changes nothing (idempotent). They are not
// strictly associative (ties on answers and time, and the baseline, are settled pairwise), but every pull
// merges into what the server holds, so devices settle on the same record. The server never merges: it only compares and sets.

import { type DecodedCode, type Profile, decodeProfileSections, encodeProfile } from './codec';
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

/** How far ahead of the server's clock a date may be before it is pulled back (clocks are never exact). */
export const CLOCK_TOLERANCE_MS = 6 * 3_600_000;

/**
 * A learner model with no date beyond `serverNow` + 6 h: a device whose clock runs ahead must not freeze an
 * item's decay (a `last` in the future looks freshly answered) or fake a silver day. Only the server's clock
 * is used, the one every device shares, so devices with different clocks never rewrite each other's genuine
 * dates. Dates past the limit go down to `serverNow`. Idempotent. Local clocks play no part.
 */
export function clampToNow(state: StudentState, serverNow: number): StudentState {
  const limit = serverNow + CLOCK_TOLERANCE_MS;
  const today = dayIndex(serverNow);
  const dayLimit = dayIndex(limit);
  const items: Record<string, ItemState> = {};
  for (const id in state.items) {
    const it = state.items[id]!;
    items[id] = it.last > limit || it.silverDay > dayLimit ? { ...it, last: it.last > limit ? serverNow : it.last, silverDay: it.silverDay > dayLimit ? today : it.silverDay } : it;
  }
  return {
    ...state,
    items,
    practiceDays: [...new Set(state.practiceDays.map((d) => (d > dayLimit ? today : d)))].sort((x, y) => x - y),
    recentErrors: state.recentErrors.map((e) => (e.at > limit ? { ...e, at: serverNow } : e)),
    lessonsSeen: Object.fromEntries(Object.entries(state.lessonsSeen).map(([k, v]) => [k, v > limit ? serverNow : v])),
  };
}

const maxByKey = (a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>): Record<string, number> => {
  const out: Record<string, number> = { ...a };
  for (const k in b) out[k] = Math.max(out[k] ?? 0, b[k]!);
  return out;
};

/**
 * Runs of correct answers per lane. A miss ends a run, and clocks cannot be trusted to say who answered last, so the
 * conservative rule: for a lane both sides know, the smaller run (a miss on either side wins); a lane only one side has
 * stays as it was. Symmetric, idempotent, and it never lengthens a run.
 */
function mergeRuns(a: StudentState, b: StudentState): Record<string, number> | undefined {
  if (!a.runs && !b.runs) return undefined;
  const out: Record<string, number> = { ...b.runs, ...a.runs };
  for (const lane of Object.keys(out)) {
    const [x, y] = [a.runs?.[lane], b.runs?.[lane]];
    if (x !== undefined && y !== undefined) out[lane] = Math.min(x, y);
  }
  return out;
}

const KNOWN = new Set(['version', 'items', 'rtBaseline', 'confusions', 'recentErrors', 'practiceDays', 'lessonsSeen', 'runs']);
/** Fields a newer build added: kept through a merge, the same whichever side is `a` (the larger text wins when both have one). */
function unknownFields(a: StudentState, b: StudentState): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const src of [a, b] as unknown as Record<string, unknown>[]) {
    for (const k of Object.keys(src)) {
      if (KNOWN.has(k)) continue;
      const mine = JSON.stringify(src[k]);
      if (!(k in out) || mine > JSON.stringify(out[k])) out[k] = src[k];
    }
  }
  return out;
}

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
    ...unknownFields(a, b),
    version: 1,
    items,
    rtBaseline,
    confusions: maxByKey(a.confusions, b.confusions),
    recentErrors,
    practiceDays: [...new Set([...a.practiceDays, ...b.practiceDays])].sort((x, y) => x - y).slice(-PARAMS.maxPracticeDays),
    lessonsSeen: maxByKey(a.lessonsSeen, b.lessonsSeen),
  };
  delete out.runs;
  const runs = mergeRuns(a, b);
  if (runs) out.runs = runs;
  return out;
}

/**
 * This device's profile merged with what another device saved. Only the modes the other side
 * carries progress for are touched (the rest are the device's own, by reference, as `mergeImport`
 * returns them). Neither argument is mutated.
 */
export function mergeProfiles(device: Profile, other: DecodedCode, now: number, serverNow: number | null = null, modes: readonly CoreMode[] = CORE_MODES): Profile {
  // A progress code keeps less than a device does (an answer count stops at 15, times are rounded), so
  // "who is further along" is judged on the device's progress as its code would hold it, the same
  // numbers the other device sees. Both devices then pick the same winner, and the codes they write agree.
  const asCoded = decodeProfileSections(encodeProfile(device, now, modes), now, modes).profile;
  const profile: Record<string, StudentState> = { ...other.profile };
  for (const m of modes) {
    if (other.present.includes(m.id) && device[m.id]) {
      const merged = mergeStates(device[m.id]!, other.profile[m.id]!, asCoded[m.id]);
      // Without a server time this round, nothing is clamped (never the local clock).
      profile[m.id] = serverNow === null || !Number.isFinite(serverNow) ? merged : clampToNow(merged, serverNow);
    }
  }
  // Like mergeImport (modes the other side lacks stay the device's own, by reference), but the merged
  // practice days are not unioned again with the device's, which would bring back clamped future days.
  const out: Record<string, StudentState> = { ...device };
  for (const m of modes) if (other.present.includes(m.id) && device[m.id]) out[m.id] = profile[m.id]!;
  for (const m of modes) if (other.present.includes(m.id) && !device[m.id]) out[m.id] = other.profile[m.id]!;
  return out as Profile;
}
