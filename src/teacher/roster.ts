// The teacher's roster (#42): who she follows, kept ONLY in this browser's localStorage.
//
// Privacy: a student's name never leaves this device (it is not sent, logged, or put in a URL), and
// the sync code is the only thing the server ever sees (header or batch body). Everything read back
// from storage is untrusted (a hand edit, an older build, a full disk): it is repaired or dropped,
// never trusted, and never rendered as HTML (the UI uses text nodes only).

import type { KeyValueStore } from '../core/storage';
import { normalizeSyncCode } from '../core/syncCode';

/** Every key the teacher page uses starts with this. */
export const TEACHER_PREFIX = 'nrp:teacher:';
export const ROSTER_KEY = 'nrp:teacher:v1:roster';
export const LIMITS_KEY = 'nrp:teacher:v1:limits';
/** The unreadable roster, kept once so nothing is ever silently wiped. */
export const ROSTER_BACKUP_KEY = 'nrp:teacher:v1:roster-unreadable';
export const SEEN_KEY = 'nrp:teacher:v1:seen';
/** ALL of them: "forget this device" removes exactly these (and anything else under the prefix). A new key goes here. */
export const TEACHER_KEYS: readonly string[] = [ROSTER_KEY, ROSTER_BACKUP_KEY, SEEN_KEY, LIMITS_KEY];
export const MAX_STUDENTS = 200;
export const MAX_NAME_CHARS = 40;

export interface Student {
  /** Local handle for the page (never sent anywhere). */
  id: string;
  name: string;
  /** The student's sync code: a secret. Never logged, never in a URL. */
  code: string;
}

export interface RosterLoad {
  students: Student[];
  /** Saved entries that could not be read and were left out. */
  dropped: number;
  /** The stored roster was not readable at all (a copy was kept). */
  corrupt: boolean;
  /** A kept copy of an unreadable list is on this device (the page offers to recover or delete it). */
  backup: boolean;
}

/** Highest level of an item the teacher has acknowledged: modeId -> itemId -> 1 (silver) or 2 (gold). */
export type SeenSnapshot = Record<string, Record<string, 1 | 2>>;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const ID = /^[A-Za-z0-9_-]{1,40}$/;

/** A name as it will be kept: whitespace collapsed, trimmed, at most 40 characters; '' if nothing is left. */
export function cleanName(text: unknown): string {
  if (typeof text !== 'string') return '';
  // Control characters (line breaks, bidi marks that could reorder text) become spaces.
  // eslint-disable-next-line no-control-regex
  const t = text.replace(/[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(t).slice(0, MAX_NAME_CHARS).join('').trim();
}

let counter = 0;
export function newId(): string {
  counter++;
  const rnd =
    typeof crypto !== 'undefined' && crypto.getRandomValues
      ? Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('')
      : String(Math.random()).slice(2, 14);
  return `s${counter}${rnd}`;
}

function keepBackup(store: KeyValueStore, raw: string): void {
  try {
    if (store.getItem(ROSTER_BACKUP_KEY) === null) store.setItem(ROSTER_BACKUP_KEY, raw);
  } catch {
    // Nothing more to do.
  }
}

/** Entries of a saved list, repaired: ones that cannot be read are counted, never silently lost. */
export function repairList(list: unknown[]): { students: Student[]; dropped: number } {
  const students: Student[] = [];
  const codes = new Set<string>();
  const ids = new Set<string>();
  let dropped = 0;
  for (const e of list.slice(0, MAX_STUDENTS)) {
    const code = isObject(e) && typeof e.code === 'string' ? normalizeSyncCode(e.code) : null;
    if (!isObject(e) || !code || codes.has(code)) {
      dropped++;
      continue;
    }
    codes.add(code);
    let id = typeof e.id === 'string' && ID.test(e.id) && !ids.has(e.id) ? e.id : newId();
    while (ids.has(id)) id = newId();
    ids.add(id);
    students.push({ id, name: cleanName(e.name) || 'Student', code });
  }
  return { students, dropped: dropped + Math.max(0, list.length - MAX_STUDENTS) };
}

const listOf = (parsed: unknown): unknown[] | null => (isObject(parsed) && Array.isArray(parsed.students) ? parsed.students : Array.isArray(parsed) ? parsed : null);

export function loadRoster(store: KeyValueStore): RosterLoad {
  let raw: string | null;
  try {
    raw = store.getItem(ROSTER_KEY);
  } catch {
    return { students: [], dropped: 0, corrupt: false, backup: false };
  }
  const backup = hasBackup(store);
  if (raw === null) return { students: [], dropped: 0, corrupt: false, backup };
  let list: unknown[] | null;
  try {
    list = listOf(JSON.parse(raw));
  } catch {
    list = null;
  }
  if (!list) {
    keepBackup(store, raw);
    return { students: [], dropped: 0, corrupt: true, backup: true };
  }
  const { students, dropped } = repairList(list);
  if (dropped > 0) keepBackup(store, raw);
  return { students, dropped, corrupt: false, backup: backup || dropped > 0 };
}

function hasBackup(store: KeyValueStore): boolean {
  try {
    return store.getItem(ROSTER_BACKUP_KEY) !== null;
  } catch {
    return false;
  }
}

/** Delete the kept copy of an unreadable list (it holds names and codes). */
export function deleteBackup(store: KeyValueStore): void {
  try {
    store.removeItem(ROSTER_BACKUP_KEY);
  } catch {
    // Nothing to remove.
  }
}

/**
 * Try to get students back from the kept copy: read it as a list if it still parses, else pick out
 * anything shaped like a sync code (named "Student 1", ... for her to rename). Codes already on the
 * roster are skipped. Does not delete the copy: the caller does that once the result is saved.
 */
export function recoverBackup(store: KeyValueStore, current: readonly Student[]): { students: Student[]; recovered: number; unreadable: number } {
  let raw: string | null;
  try {
    raw = store.getItem(ROSTER_BACKUP_KEY);
  } catch {
    raw = null;
  }
  if (raw === null) return { students: [...current], recovered: 0, unreadable: 0 };
  let found: Student[];
  let unreadable = 0;
  let list: unknown[] | null;
  try {
    list = listOf(JSON.parse(raw));
  } catch {
    list = null;
  }
  if (list) {
    const r = repairList(list);
    found = r.students;
    unreadable = r.dropped;
  } else {
    const codes = [...new Set((raw.toLowerCase().match(/[a-z]{2,12}(?:-[a-z]{2,12}){2,4}-[0-9]{2}/g) ?? []).map((c) => normalizeSyncCode(c)).filter((c): c is string => c !== null))];
    found = codes.map((code, i) => ({ id: newId(), name: `Student ${i + 1}`, code }));
  }
  const have = new Set(current.map((s) => s.code));
  const add = found.filter((s) => !have.has(s.code)).slice(0, Math.max(0, MAX_STUDENTS - current.length));
  return { students: [...current, ...add], recovered: add.length, unreadable };
}

/** Save the roster; false if the browser refused (storage full or blocked). */
export function saveRoster(store: KeyValueStore, students: readonly Student[]): boolean {
  try {
    store.setItem(ROSTER_KEY, JSON.stringify({ v: 1, students: students.map(({ id, name, code }) => ({ id, name, code })) }));
    return true;
  } catch {
    return false;
  }
}

export type AddFailure = 'name' | 'code' | 'duplicate' | 'full';
export type AddResult = { ok: true; student: Student } | { ok: false; reason: AddFailure };

/** The roster with a student added (not saved), or why not. */
export function addStudent(students: readonly Student[], name: string, codeText: string): { students: Student[]; result: AddResult } {
  const clean = cleanName(name);
  const code = normalizeSyncCode(codeText);
  const fail = (reason: AddFailure): { students: Student[]; result: AddResult } => ({ students: [...students], result: { ok: false, reason } });
  if (!clean) return fail('name');
  if (!code) return fail('code');
  if (students.some((s) => s.code === code)) return fail('duplicate');
  if (students.length >= MAX_STUDENTS) return fail('full');
  const student = { id: newId(), name: clean, code };
  return { students: [...students, student], result: { ok: true, student } };
}

export function renameStudent(students: readonly Student[], id: string, name: string): Student[] {
  const clean = cleanName(name);
  if (!clean) return [...students];
  return students.map((s) => (s.id === id ? { ...s, name: clean } : s));
}

export function removeStudent(students: readonly Student[], id: string): Student[] {
  return students.filter((s) => s.id !== id);
}

// ───────────── "new since you last looked" snapshots, per student, on this device ─────────────

export function loadSeen(store: KeyValueStore): Record<string, SeenSnapshot> {
  const out: Record<string, SeenSnapshot> = {};
  try {
    const raw = store.getItem(SEEN_KEY);
    const v: unknown = raw ? JSON.parse(raw) : null;
    if (!isObject(v)) return out;
    for (const [id, snap] of Object.entries(v)) {
      if (!ID.test(id) || !isObject(snap)) continue;
      const clean: SeenSnapshot = {};
      for (const [mode, items] of Object.entries(snap)) {
        if (mode === '__proto__' || !isObject(items)) continue;
        const m: Record<string, 1 | 2> = {};
        for (const [item, lv] of Object.entries(items)) if (item !== '__proto__' && (lv === 1 || lv === 2)) m[item] = lv;
        clean[mode] = m;
      }
      out[id] = clean;
    }
  } catch {
    // Unreadable: start again; the next look takes a fresh baseline.
  }
  return out;
}

export function saveSeen(store: KeyValueStore, seen: Record<string, SeenSnapshot>): boolean {
  try {
    store.setItem(SEEN_KEY, JSON.stringify(seen));
    return true;
  } catch {
    return false;
  }
}

/** Two lists as one, by code: the first list's entries (and names), then the second's that are not in it. */
export function mergeByCode(base: readonly Student[], extra: readonly Student[]): Student[] {
  const have = new Set(base.map((s) => s.code));
  return [...base, ...extra.filter((s) => !have.has(s.code))].slice(0, MAX_STUDENTS);
}

/**
 * Forget everything the teacher page keeps on this device: every key in TEACHER_KEYS, and (when the
 * store can be listed, as localStorage can) anything else under the `nrp:teacher:` prefix.
 */
export function clearEverything(store: KeyValueStore & { length?: number; key?(i: number): string | null }): void {
  const keys = new Set(TEACHER_KEYS);
  try {
    if (typeof store.length === 'number' && typeof store.key === 'function') {
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        if (k?.startsWith(TEACHER_PREFIX)) keys.add(k);
      }
    }
  } catch {
    // Not listable: the known keys are still removed.
  }
  for (const key of keys) {
    try {
      store.removeItem(key);
    } catch {
      // Blocked storage has nothing to remove.
    }
  }
}
