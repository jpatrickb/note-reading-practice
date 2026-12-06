// "Both" with a gentle start (issue #137, owner decision in #103).
//
// Both is the default clef choice for a new player, but the ladder (design §2) teaches each clef
// alone before mixing them. So Both means: practice ONE clef until the kid is getting solid in it in
// this mode, then add the other. The rule reads progress only, so there is no flag to store or sync,
// and it can never go back: once the second clef has an answer, it stays in.
//
//   - Treble or Bass chosen: exactly that clef, at once. Nothing here applies.
//   - Both, and neither clef has progress in this mode: treble alone (unless Name It shows the kid
//     already reads bass, see below).
//   - Both, and one clef has progress: that clef alone until it has SOLID_SILVER silver-or-better
//     items in the mode, then both.
//   - Both, and both clefs have progress: both.
//   - A clef Name It already shows the kid reads (SOLID_SILVER silver notes there) counts as known
//     here too, so a kid who reads both in Name It gets both at once, and a bass reader starts on bass.
//
// OPENING FIVE. A lane alone opens only 3 notes in most modes: an informed guesser (answers of the open
// notes only) then earns silver ~5x too often (D104/D174; measured 0.17 silver per 10-session run against
// 0.03 for both clefs). So the clef a gentle start begins with opens its first GENTLE_OPEN notes
// (`openGentleStart`), the same five answers D104 asks for. Only a fresh lane is touched, and a mode's own gate still applies.
//
// "Progress" = any answer in the lane (a placement round's answers count).
// "Silver" counts `best` (the medal ever earned), which never fades, so the rule never regresses.

import { PARAMS, type StudentState, nameEngine } from './engine';
import type { ItemSet, PracticeItem } from './itemset';
import type { Clef } from './music';

/** Silver-or-better items a clef needs in a mode before the other clef joins (simulated in tests/gentle-clef.test.ts). */
export const SOLID_SILVER = 5;

const CLEFS: readonly Clef[] = ['treble', 'bass'];

const silverEver = (state: StudentState | undefined, lane: readonly PracticeItem[]) =>
  lane.filter((i) => (state?.items[i.id]?.best ?? 0) > 0).length;

/** Has the kid answered anything in this clef lane (a placement round's answers count)? */
function started(set: ItemSet<PracticeItem, string>, state: StudentState | undefined, clef: Clef): boolean {
  return (set.groups[clef] ?? []).some((item) => (state?.items[item.id]?.n ?? 0) > 0);
}

/** Does Name It already show the kid reads this clef? */
const nameReads = (name: StudentState | undefined, clef: Clef) => silverEver(name, nameEngine.set.groups[clef] ?? []) >= SOLID_SILVER;

/**
 * The clefs to practice now. `chosen` is the setting; `state` is the mode's learner model, `set` its
 * item set (a mode without treble and bass lanes is returned as chosen), `name` the Name It model.
 */
export function gentleClefs(chosen: readonly Clef[], set: ItemSet<PracticeItem, string>, state: StudentState | undefined, name?: StudentState): Clef[] {
  if (chosen.length < 2 || CLEFS.some((c) => !set.groups[c])) return [...chosen];
  const known = (c: Clef) => started(set, state, c) || nameReads(name, c);
  const [t, b] = [known('treble'), known('bass')];
  if (t && b) return [...CLEFS];
  if (!t && !b) return ['treble'];
  const first: Clef = t ? 'treble' : 'bass';
  return started(set, state, first) && silverEver(state, set.groups[first]!) >= SOLID_SILVER ? [...CLEFS] : [first];
}

/** The clef that joins in with this session: both are practiced, one for the very first time. Null otherwise. */
export function joiningClef(chosen: readonly Clef[], set: ItemSet<PracticeItem, string>, state: StudentState | undefined, name?: StudentState): Clef | null {
  if (chosen.length < 2 || gentleClefs(chosen, set, state, name).length < 2) return null;
  const fresh = CLEFS.filter((c) => !started(set, state, c));
  return fresh.length === 1 ? fresh[0]! : null;
}

/** Notes open from the first question when a gentle start begins with one clef alone (D104: at least 5 answers). */
export const GENTLE_OPEN = 5;

/**
 * A gentle start practicing `clef` alone on a fresh lane: open the first GENTLE_OPEN notes, as if the lane
 * had started with five. Does nothing once the lane has any answer or placement, or when the lane already
 * opens that many. A mode's own gate (`canUnlock`) still decides: Word Decoder and Melody Boss, which wait for
 * Name It, stay as they are.
 */
export function openGentleStart(set: ItemSet<PracticeItem, string>, state: StudentState, clef: Clef): void {
  const lane = set.groups[clef] ?? [];
  const initial = set.laneInitialUnlock?.[clef] ?? set.initialUnlock ?? PARAMS.initialUnlock;
  if (initial >= GENTLE_OPEN) return;
  const fresh = lane.every((item, i) => {
    const it = state.items[item.id];
    return !!it && it.n === 0 && it.best === 0 && it.unlocked === i < initial;
  });
  if (!fresh) return;
  // Respect a mode's own gate (Name It holds sharps and flats back; Word Decoder and Melody Boss wait for Name It): stop at the first closed item.
  for (const item of lane.slice(initial, GENTLE_OPEN)) {
    if (set.canUnlock && !set.canUnlock(item, state)) break;
    state.items[item.id]!.unlocked = true;
  }
}
