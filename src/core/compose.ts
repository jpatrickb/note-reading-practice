// The compose sandbox's logic (issue #53): write a short tune with the notes you have mastered.
// Pure and DOM-free. A composition is a flat list of notes (pitch + length); bar lines, ties across
// them and the rests that fill the last bar are worked out from it, so any edit (change a length, delete
// a note) keeps the music valid. Saving uses the tune text form (`formatTune`) and fails closed on load;
// sharing is a URL fragment (`#tune=...`) that carries the same text. A sandbox: no scoring, no medals,
// no engine items (so not a CORE_MODE), and nothing here is part of the progress code.

import type { StudentState } from './engine';
import type { Clef } from './music';
import { silverNoteIds } from './melodyBoss';
import { type Tune, type TuneNote, REST, formatTune, parseTune, validateTune, barBeats } from './tune';

export type ComposeMeter = readonly [number, number];
export const METERS: readonly ComposeMeter[] = [[4, 4], [3, 4]];
/** Lengths a kid can choose (beats). */
export const COMPOSE_DURATIONS = [
  { beats: 0.5, name: 'Eighth' },
  { beats: 1, name: 'Quarter' },
  { beats: 2, name: 'Half' },
  { beats: 4, name: 'Whole' },
] as const;
/** Tempo choices (beats per minute). */
export const COMPOSE_TEMPOS = [
  { bpm: 60, name: 'Slow' },
  { bpm: 84, name: 'Medium' },
  { bpm: 112, name: 'Fast' },
] as const;
export const MAX_BARS = 8;
export const MAX_SAVED = 6;
export const SAVE_KEY = 'nrp:v1:compose';
/** Longest shared link we will read (a full 8-bar tune is far shorter). */
export const MAX_SHARE_CHARS = 2000;

export interface ComposeNote {
  pitch: string;
  beats: number;
}

export interface Composition {
  clef: Clef;
  meter: ComposeMeter;
  bpm: number;
  notes: readonly ComposeNote[];
}

export const newComposition = (clef: Clef): Composition => ({ clef, meter: [4, 4], bpm: 84, notes: [] });

/** Beats a composition may hold. */
export const capacity = (c: Pick<Composition, 'meter'>) => MAX_BARS * barBeats(c.meter);
export const totalBeats = (c: Pick<Composition, 'notes'>) => c.notes.reduce((a, n) => a + n.beats, 0);

// ───────────────────────────── the palette ─────────────────────────────

/** The natural notes a kid has at silver or gold in Name It, for a clef (read only). */
export const masteredPitches = (name: StudentState | undefined, clef: Clef): Set<string> => silverNoteIds(name, clef);

/** The friendly reason a note is not available yet. */
export const lockedHint = (letter: string) => `Learn ${letter} in Name It to use it here.`;

// ───────────────────────────── editing ─────────────────────────────

export type EditResult = { ok: true; comp: Composition } | { ok: false; reason: string };
const FULL = `Your tune is full (${MAX_BARS} bars). Delete a note to add more.`;

const ok = (comp: Composition): EditResult => ({ ok: true, comp });

/** Add a note at the end. Refused when the pitch is not mastered or the tune would pass 8 bars. */
export function addNote(c: Composition, pitch: string, beats: number, mastered: ReadonlySet<string>): EditResult {
  if (!mastered.has(pitch)) return { ok: false, reason: lockedHint(pitch.replace(/[^A-G]/g, '')) };
  if (!COMPOSE_DURATIONS.some((d) => d.beats === beats)) return { ok: false, reason: 'Pick eighth, quarter, half or whole.' };
  if (totalBeats(c) + beats > capacity(c) + 1e-9) return { ok: false, reason: FULL };
  return ok({ ...c, notes: [...c.notes, { pitch, beats }] });
}

export function deleteNote(c: Composition, index: number): EditResult {
  if (!Number.isInteger(index) || index < 0 || index >= c.notes.length) return { ok: false, reason: 'Tap a note first.' };
  return ok({ ...c, notes: c.notes.filter((_, i) => i !== index) });
}

export function setNoteBeats(c: Composition, index: number, beats: number): EditResult {
  const n = c.notes[index];
  if (!n) return { ok: false, reason: 'Tap a note first.' };
  if (!COMPOSE_DURATIONS.some((d) => d.beats === beats)) return { ok: false, reason: 'Pick eighth, quarter, half or whole.' };
  if (totalBeats(c) - n.beats + beats > capacity(c) + 1e-9) return { ok: false, reason: FULL };
  return ok({ ...c, notes: c.notes.map((x, i) => (i === index ? { ...x, beats } : x)) });
}

/** Move a note to the next higher (+1) or lower (-1) mastered pitch of the clef. */
export function nudgeNote(c: Composition, index: number, dir: 1 | -1, mastered: ReadonlySet<string>): EditResult {
  const n = c.notes[index];
  if (!n) return { ok: false, reason: 'Tap a note first.' };
  const ladder = [...mastered].sort((a, b) => height(a) - height(b));
  const at = ladder.indexOf(n.pitch);
  const next = at < 0 ? ladder.find((p) => (dir > 0 ? height(p) > height(n.pitch) : height(p) < height(n.pitch))) : ladder[at + dir];
  if (!next) return { ok: false, reason: dir > 0 ? 'No higher note you have learned.' : 'No lower note you have learned.' };
  return ok({ ...c, notes: c.notes.map((x, i) => (i === index ? { ...x, pitch: next } : x)) });
}

/** Order of natural pitches ('C4' < 'D4' < ... < 'C5'). */
const height = (id: string): number => {
  const m = /^([A-G])(?:#|b)?(-?\d)$/.exec(id);
  return m ? Number(m[2]) * 7 + 'CDEFGAB'.indexOf(m[1]!) : 0;
};

export function setMeter(c: Composition, meter: ComposeMeter): Composition {
  return { ...c, meter };
}

// ───────────────────────────── bars, ties and rests ─────────────────────────────

export interface Piece extends TuneNote {
  /** Index of the composition note this piece came from. */
  source: number;
}

export interface Laid {
  pieces: Piece[];
  /** Draw a bar line after each of these piece indices (complete bars only). */
  bars: number[];
}

/**
 * Largest piece lengths first: whole, dotted half, half, dotted quarter, quarter, eighth. A dotted half is used
 * where it starts on beat 1 or 2 of a 4/4 bar (or fills a 3/4 bar), a dotted quarter where it starts on a beat;
 * so three beats are never written as a half tied to a quarter.
 */
const PIECE_SIZES = [4, 3, 2, 1.5, 1, 0.5];
const onBeat = (pos: number) => Math.abs(pos - Math.round(pos)) < 1e-9;
/** Whether a piece of `size` beats may start `pos` beats into the bar. */
const startsWell = (size: number, pos: number) => (size === 3 ? pos < 1 + 1e-9 && onBeat(pos) : size === 1.5 ? onBeat(pos) : true);

/** Split `beats` into legal pieces that fit `room` beats left in the bar, then whole bars after that. */
function splitFlow(beats: number, at: number, bar: number): number[] {
  const out: number[] = [];
  let left = beats;
  let pos = at;
  while (left > 1e-9) {
    const room = bar - pos;
    const size = PIECE_SIZES.find((s) => s <= left + 1e-9 && s <= room + 1e-9 && startsWell(s, pos))!;
    out.push(size);
    left -= size;
    pos += size;
    if (pos >= bar - 1e-9) pos = 0;
  }
  return out;
}

/** Lay notes out in bars: a note that would cross a bar line is split into tied pieces. */
export function layout(c: Composition): Laid {
  const bar = barBeats(c.meter);
  const pieces: Piece[] = [];
  const bars: number[] = [];
  let at = 0;
  c.notes.forEach((n, source) => {
    const sizes = splitFlow(n.beats, at, bar);
    sizes.forEach((beats, k) => {
      pieces.push({ pitch: n.pitch, beats, source, ...(k < sizes.length - 1 ? { tie: true } : {}) });
      at += beats;
      if (at >= bar - 1e-9) {
        at = 0;
        bars.push(pieces.length - 1);
      }
    });
  });
  return { pieces, bars };
}

/** The tune a composition plays and saves: pieces tied across bar lines, the last bar filled with rests. */
export function toTune(c: Composition, id = 'compose'): Tune | null {
  if (c.notes.length === 0) return null;
  const { pieces } = layout(c);
  const bar = barBeats(c.meter);
  const notes: TuneNote[] = pieces.map(({ pitch, beats, tie }) => ({ pitch, beats, ...(tie ? { tie } : {}) }));
  let rest = (bar - (totalBeats(c) % bar)) % bar;
  while (rest > 1e-9) {
    const size = [3, 2, 1, 0.5].find((s) => s <= rest + 1e-9)!;
    notes.push({ pitch: REST, beats: size });
    rest -= size;
  }
  const tune: Tune = { id, clef: c.clef, bpm: c.bpm, meter: c.meter, notes };
  return validateTune(tune).length ? null : tune;
}

/** A composition from a tune (so a saved or shared tune can be opened for editing); null if it does not fit. */
export function fromTune(t: Tune): Composition | null {
  if (validateTune(t).length) return null;
  const meter = METERS.find((m) => m[0] === t.meter[0] && m[1] === t.meter[1]);
  if (!meter || t.key !== undefined || t.pickup !== undefined) return null;
  const lastNote = t.notes.map((n) => n.pitch !== REST).lastIndexOf(true);
  if (t.notes.slice(0, lastNote).some((n) => n.pitch === REST)) return null; // only trailing rests (the filler of the last bar)
  const notes: ComposeNote[] = [];
  let joined = false; // the previous note is tied into this one
  for (const n of t.notes.slice(0, lastNote + 1)) {
    const prev = notes[notes.length - 1];
    if (joined && prev) prev.beats += n.beats;
    else notes.push({ pitch: n.pitch, beats: n.beats });
    joined = !!n.tie;
  }
  if (notes.some((n) => !COMPOSE_DURATIONS.some((d) => d.beats === n.beats))) return null;
  const comp: Composition = { clef: t.clef, meter, bpm: t.bpm, notes };
  return totalBeats(comp) <= capacity(comp) + 1e-9 ? comp : null;
}

// ───────────────────────────── saving (localStorage, fails closed) ─────────────────────────────

export interface SavedTune {
  /** Short stable id ('t1', 't2'...). */
  id: string;
  /** The tune text form (see src/core/tune.ts). */
  text: string;
}

export interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * The raw saved list, exactly as stored. An entry we cannot read (damaged, or written by a newer build) is kept as it
 * is and counts toward the limit; it is never dropped by a later save. `damaged` = the value was not a list at all.
 */
function readRaw(store: Store): { items: unknown[]; damaged: boolean } {
  try {
    const text = store.getItem(SAVE_KEY);
    if (!text) return { items: [], damaged: false };
    const raw: unknown = JSON.parse(text);
    return Array.isArray(raw) ? { items: raw, damaged: false } : { items: [], damaged: true };
  } catch {
    return { items: [], damaged: true };
  }
}

const entryId = (x: unknown): string | null => (typeof x === 'object' && x !== null && typeof (x as { id?: unknown }).id === 'string' ? (x as { id: string }).id : null);

/** The entry as a SavedTune if it is readable, else null. */
function readable(x: unknown): SavedTune | null {
  if (typeof x !== 'object' || x === null) return null;
  const { id, text } = x as Record<string, unknown>;
  if (typeof id !== 'string' || typeof text !== 'string' || !/^[\w-]{1,24}$/.test(id) || !readSaved(id, text)) return null;
  return { id, text };
}

/** Every saved tune that still reads as a valid tune (anything else is skipped, never thrown, and never deleted). */
export function loadSaved(store: Store): SavedTune[] {
  const out: SavedTune[] = [];
  const seen = new Set<string>();
  for (const x of readRaw(store).items) {
    const r = readable(x);
    if (r && !seen.has(r.id)) {
      seen.add(r.id);
      out.push(r);
    }
  }
  return out;
}

/** Every stored entry in order: a readable tune, or an entry this build cannot open (damaged, or from a newer version). */
export type SlotView = { index: number; tune: SavedTune } | { index: number; tune: null };
export function listSlots(store: Store): SlotView[] {
  const seen = new Set<string>();
  return readRaw(store).items.map((x, index): SlotView => {
    const r = readable(x);
    if (!r || seen.has(r.id)) return { index, tune: null };
    seen.add(r.id);
    return { index, tune: r };
  });
}

/** Delete the stored entry at this position (the only way to remove one this build cannot open). Backs up first. */
export function deleteSlot(store: Store, index: number): void {
  const { items } = readRaw(store);
  if (index < 0 || index >= items.length) return;
  writeRaw(store, items.filter((_, i) => i !== index));
}

/** How many entries are stored, readable or not. */
export const savedCount = (store: Store): number => readRaw(store).items.length;

/** A saved tune's composition (the editor's view of it), or null if it is not valid. */
export function readSaved(id: string, text: string): Composition | null {
  try {
    return fromTune(parseTune(id, text));
  } catch {
    return null;
  }
}

/** Writes the list. The previous raw value is backed up first (always, when there was one), so nothing is lost silently. */
function writeRaw(store: Store, list: readonly unknown[]): boolean {
  try {
    const before = store.getItem(SAVE_KEY);
    if (before) store.setItem(`${SAVE_KEY}:backup`, before);
    store.setItem(SAVE_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

export type SaveResult = { ok: true; id: string; saved: SavedTune[] } | { ok: false; reason: string };

/** Save the composition: replaces the tune with `id` (the one being edited), else takes a free slot. Unreadable entries stay as they are. */
export function saveComposition(store: Store, c: Composition, id?: string): SaveResult {
  const tune = toTune(c);
  if (!tune) return { ok: false, reason: 'Add a note first.' };
  const { items } = readRaw(store);
  const at = id ? items.findIndex((x) => entryId(x) === id && readable(x)) : -1;
  let useId = id;
  if (at < 0) {
    if (items.length >= MAX_SAVED) return { ok: false, reason: `You have ${items.length} tunes; delete one to save.` };
    const taken = new Set(items.map(entryId));
    for (let n = 1; !useId || taken.has(useId); n++) useId = `t${n}`;
  }
  const entry: SavedTune = { id: useId!, text: formatTune({ ...tune, id: useId! }) };
  const next = at >= 0 ? items.map((x, i) => (i === at ? entry : x)) : [...items, entry];
  if (!writeRaw(store, next)) return { ok: false, reason: 'Could not save on this device.' };
  return { ok: true, id: entry.id, saved: loadSaved(store) };
}

export function deleteSaved(store: Store, id: string): SavedTune[] {
  const { items } = readRaw(store);
  const next = items.filter((x) => !(entryId(x) === id && readable(x)));
  if (next.length !== items.length) writeRaw(store, next);
  return loadSaved(store);
}

// ───────────────────────────── sharing (URL fragment, no server) ─────────────────────────────

/** A link fragment like `#tune=treble_4/4_84_E4q_F4q...` (spaces become `_`, bar lines are left out). */
export function shareFragment(t: Tune): string {
  const text = formatTune(t).replace(/ \| /g, ' ').replace(/ /g, '_');
  return `#tune=${encodeURIComponent(text).replace(/%2F/gi, '/')}`;
}

/** The tune in a share fragment, or null for anything that is not a valid tune (never throws). */
export function parseShare(hash: string): Tune | null {
  const m = /^#tune=([^&]*)$/.exec(hash);
  if (!m || m[1]!.length > MAX_SHARE_CHARS) return null;
  try {
    const text = decodeURIComponent(m[1]!).replace(/_/g, ' ');
    const tune = parseTune('shared', text);
    if (tune.notes.length > MAX_BARS * 12 * 4) return null;
    return tune;
  } catch {
    return null;
  }
}
