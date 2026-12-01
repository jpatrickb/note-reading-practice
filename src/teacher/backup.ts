// Roster backup file: export and import (#43).
//
// The file holds student names and secret sync codes: it is only ever downloaded and picked from this
// device's own files, never uploaded. Its name is neutral (no student names), and nothing is cached.
// An imported file is untrusted: it is read strictly, all or nothing, and only ever merged by code.

import { normalizeSyncCode } from '../core/syncCode';
import { MAX_STUDENTS, type Student, cleanName, newId } from './roster';

export const BACKUP_APP = 'note-reader-roster';
export const BACKUP_FILE_NAME = 'note-reader-roster.json';
/** A real file for 200 students is about 25 KB; anything bigger is not ours. */
export const MAX_BACKUP_CHARS = 100_000;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The roster as the backup file's text. */
export function exportRoster(students: readonly Student[]): string {
  return JSON.stringify(
    {
      app: BACKUP_APP,
      v: 1,
      warning: 'This file contains student names and secret sync codes. Keep it private and never share or upload it.',
      students: students.map(({ name, code }) => ({ name, code })),
    },
    null,
    2,
  );
}

export type ImportFailure = 'big' | 'json' | 'shape' | 'many' | 'entry' | 'duplicate' | 'empty';
export type ImportParse = { ok: true; students: Student[] } | { ok: false; reason: ImportFailure; bad?: number };

export const importMessage = (r: Extract<ImportParse, { ok: false }>): string =>
  ({
    big: 'That file is too big to be a Note Reader roster backup, so it was not opened.',
    json: 'That file could not be read as a roster backup. Pick the .json file you saved with “Save a backup”.',
    shape: 'That file is not a Note Reader roster backup.',
    many: `That backup has more than ${MAX_STUDENTS} students, which is more than this page keeps.`,
    entry: `That backup has ${r.bad ?? 'some'} ${r.bad === 1 ? 'entry' : 'entries'} that ${r.bad === 1 ? 'is' : 'are'} not a name with a valid sync code, so nothing was imported.`,
    duplicate: 'That backup lists the same sync code more than once, so nothing was imported.',
    empty: 'That backup has no students in it.',
  })[r.reason];

/**
 * Read a backup file strictly: all or nothing. Hostile or damaged files are refused whole. Nothing here
 * touches storage, and names are cleaned like any typed name (they are only ever shown as text).
 */
export function parseRosterFile(text: unknown): ImportParse {
  if (typeof text !== 'string' || text.length > MAX_BACKUP_CHARS) return { ok: false, reason: 'big' };
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'json' };
  }
  if (!isObject(v) || v.app !== BACKUP_APP || v.v !== 1 || !Array.isArray(v.students)) return { ok: false, reason: 'shape' };
  if (v.students.length > MAX_STUDENTS) return { ok: false, reason: 'many' };
  if (v.students.length === 0) return { ok: false, reason: 'empty' };
  const students: Student[] = [];
  const codes = new Set<string>();
  let bad = 0;
  let dup = false;
  for (const e of v.students) {
    const code = isObject(e) && typeof e.code === 'string' && e.code.length <= 80 ? normalizeSyncCode(e.code) : null;
    const name = isObject(e) ? cleanName(e.name) : '';
    if (!code || !name) {
      bad++;
      continue;
    }
    if (codes.has(code)) dup = true;
    codes.add(code);
    students.push({ id: newId(), name, code });
  }
  if (bad > 0) return { ok: false, reason: 'entry', bad };
  if (dup) return { ok: false, reason: 'duplicate' };
  return { ok: true, students };
}

export interface ImportPlan {
  /** Students in the file whose code is not on the roster yet (and that fit). */
  add: Student[];
  /** Already on the roster by code: kept exactly as they are (names are never overwritten). */
  already: number;
  /** New students left out because the list is full. */
  noRoom: number;
}

/** What importing would do, merged by code. Nothing is changed until the teacher confirms. */
export function planImport(current: readonly Student[], incoming: readonly Student[]): ImportPlan {
  const have = new Set(current.map((s) => s.code));
  const fresh = incoming.filter((s) => !have.has(s.code));
  const room = Math.max(0, MAX_STUDENTS - current.length);
  return { add: fresh.slice(0, room), already: incoming.length - fresh.length, noRoom: Math.max(0, fresh.length - room) };
}
