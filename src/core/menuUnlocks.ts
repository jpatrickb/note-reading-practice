// "Almost yours" on the new home menu (#136): the real unlocks closest to opening, with an honest fraction.
//
// Everything here already exists as a rule somewhere else; this only measures how far the kid is from it
// (nothing is locked to make a goal, D12/D14): a song needs its notes silver in Name It, Melody Boss and
// Word Decoder need silver notes AND readable first tunes/words, sharps and flats open when every natural
// of a clef is silver, and Snowman's major/minor lanes open when all seven spelling snowmen are silver.
// Pure: it reads learner models and returns plain data.

import { type StudentState, PARAMS, level } from './engine';
import { NAME_IT } from './items';
import type { Clef } from './music';
import { INITIAL_OPEN, MELODY_SET, SILVER_NEEDED as MELODY_SILVER, silverNoteIds, clefReady as melodyReady } from './melodyBoss';
import { SNOWMAN } from './snowman';
import { SONGS, missingNotes, songNotes, songUnlocked } from './songs';
import { SILVER_NEEDED as WORD_SILVER, WORD_SET, clefReady as wordReady, silverNotes } from './wordDecoder';

export interface Unlock {
  id: string;
  /** What is about to open: "Melody Boss", "Twinkle, Twinkle", "Sharps and flats". */
  title: string;
  /** What is still needed, in a few kind words: "2 more silver notes", "learn A". */
  need: string;
  /** Steps done and steps in all (honest: real notes, real counts). */
  have: number;
  of: number;
}

type Profile = Readonly<Record<string, StudentState | undefined>>;

const CLEFS: readonly Clef[] = ['treble', 'bass'];
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const fraction = (u: Unlock) => (u.of > 0 ? u.have / u.of : 0);

/** "A", "A and B", "C, D and E". */
const list = (items: readonly string[]) => (items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

const isSilver = (s: StudentState | undefined, id: string) => {
  const it = s?.items[id];
  return !!it && (level(it) === 'silver' || level(it) === 'gold');
};

/** The nearest song that is still locked: the fewest notes missing, then the easiest. */
function nearestSong(name: StudentState | undefined): Unlock | null {
  let best: Unlock | null = null;
  for (const song of SONGS) {
    if (songUnlocked(song, name)) continue;
    const total = songNotes(song).length;
    const miss = missingNotes(song, name);
    const letters = [...new Set(miss.map((n) => n[0]!))];
    const clef = song.clef === 'bass' ? ' (bass clef)' : '';
    const u: Unlock = { id: `song:${song.id}`, title: song.title, need: `learn ${list(letters)}${clef}`, have: total - miss.length, of: total };
    if (!best || fraction(u) > fraction(best) + 1e-9) best = u;
  }
  return best;
}

/**
 * How far a clef is from opening a game that needs `SILVER` silver notes and a few starting items readable
 * from them. `required` are the notes (or letters) the first items use; `have` those already silver.
 */
function readiness(silver: number, silverNeeded: number, required: readonly string[], haveRequired: ReadonlySet<string>): { have: number; of: number } {
  const missing = required.filter((r) => !haveRequired.has(r)).length;
  const remaining = Math.max(silverNeeded - silver, missing);
  const of = Math.max(silverNeeded, required.length);
  return { have: Math.max(0, of - remaining), of };
}

function closestClef(options: { have: number; of: number }[]): { have: number; of: number } {
  return options.reduce((a, b) => (b.of - b.have < a.of - a.have ? b : a));
}

function melodyBoss(name: StudentState | undefined): Unlock | null {
  if (CLEFS.some((c) => melodyReady(name, c))) return null;
  const r = closestClef(
    CLEFS.map((c) => {
      const required = [...new Set(MELODY_SET.groups[c]!.slice(0, INITIAL_OPEN).flatMap((i) => i.pitches))];
      const have = silverNoteIds(name, c);
      return readiness(have.size, MELODY_SILVER, required, have);
    }),
  );
  return { id: 'melody', title: 'Melody Boss', need: `${plural(r.of - r.have, 'more silver note')}`, ...r };
}

function wordDecoder(name: StudentState | undefined): Unlock | null {
  if (CLEFS.some((c) => wordReady(name, c))) return null;
  const r = closestClef(
    CLEFS.map((c) => {
      const required = [...new Set(WORD_SET.groups[c]!.slice(0, PARAMS.initialUnlock).flatMap((i) => [...i.word]))];
      const notes = silverNotes(name, c);
      return readiness(notes.length, WORD_SILVER, required, new Set(notes.map((n) => n.letter)));
    }),
  );
  return { id: 'words', title: 'Word Decoder', need: `${plural(r.of - r.have, 'more silver note')}`, ...r };
}

/** Sharps and flats in Name It open once every natural note of a clef is silver. */
function sharpsAndFlats(name: StudentState | undefined): Unlock | null {
  const per = CLEFS.map((c) => {
    const naturals = NAME_IT.groups[c]!.filter((i) => !i.note.acc);
    return { have: naturals.filter((i) => isSilver(name, i.id)).length, of: naturals.length };
  });
  if (per.some((p) => p.have === p.of)) return null; // open in one clef already
  const r = closestClef(per);
  return { id: 'sharps', title: 'Sharps and flats', need: `${plural(r.of - r.have, 'more silver note')}`, ...r };
}

/** Snowman's major and minor lanes open once all seven spelling snowmen are silver. */
function majorMinor(snow: StudentState | undefined): Unlock | null {
  const spell = SNOWMAN.groups['spell']!;
  const have = spell.filter((i) => isSilver(snow, i.id)).length;
  if (have === spell.length) return null;
  return { id: 'snow', title: 'Major and minor snowmen', need: `${plural(spell.length - have, 'more silver snowman', 'more silver snowmen')}`, have, of: spell.length };
}

/**
 * The unlocks closest to opening, nearest first (at most `limit`). An unlock the kid has not started on
 * (nothing silver yet) only appears when it is a real game or song, never a far-off sharps or snowman lane,
 * so a new player sees what is next rather than a list of zeros.
 */
export function closestUnlocks(profile: Profile, limit = 3): Unlock[] {
  const name = profile['name'];
  const candidates = [nearestSong(name), melodyBoss(name), wordDecoder(name), sharpsAndFlats(name), majorMinor(profile['snow'])].filter((u): u is Unlock => u !== null);
  const started = (u: Unlock) => u.have > 0 || u.id.startsWith('song:') || u.id === 'melody' || u.id === 'words';
  return candidates
    .filter(started)
    .map((u, i) => ({ u, i }))
    .sort((a, b) => fraction(b.u) - fraction(a.u) || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.u);
}
