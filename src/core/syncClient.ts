// The sync client (#41): one pull, merge, push round against /api/sync, with no UI and no timers
// (syncManager.ts decides when to run it). Everything it needs is passed in, so tests drive it with
// a fake fetch.
//
// The protocol is in syncProtocol.ts. The server is a plain compare-and-set store: the client does
// the merging (merge.ts). A PUT with an old `baseVersion` gets 409 with the current record, so the
// client merges that in and tries again, a few times at most.
//
// Privacy: the only things sent are the sync code (in the X-Sync-Code header, never a URL) and the
// progress code. Nothing here logs, and no error carries the code.

import { type DecodedCode, type Profile, decodeProfileSections, encodeProfile } from './codec';
import { mergeProfiles } from './merge';
import { type RandomBytes, generateSyncCode } from './syncCode';
import {
  type ConflictResponse,
  type PutRequest,
  type PutResponse,
  MAX_PROGRESS_CHARS,
  SYNC_CODE_HEADER,
  type SyncRecord,
} from './syncProtocol';
import type { KeyValueStore } from './storage';

export const SYNC_KEY = 'nrp:v1:sync';
const SYNC_PATH = '/api/sync';
const HEALTH_PATH = '/api/health';
/** One rolling copy of the progress before the latest sync merge (a progress code), so a bad merge can be undone by hand. */
export const BACKUP_KEY = 'nrp:v1:sync-backup';

/** What this device remembers: the code (a secret: don't log it) and when the last round finished. */
export interface SyncSettings {
  code: string;
  /** Epoch ms of the last completed round; absent until the first one. */
  lastSyncedAt?: number;
  /** No request may be sent before this (epoch ms): the server's Retry-After or our own backoff. Shared by every tab. */
  nextAllowedAt?: number;
  /** Rounds in a row that failed, so a backoff keeps growing across reloads. */
  failures?: number;
  /** The last push was refused (or not even tried) because the progress code is longer than the server takes. Cleared by the next round that finishes. */
  tooLarge?: boolean;
}

/** Most failures in a row that are remembered (the wait is capped at 15 minutes long before this). */
export const MAX_FAILURES = 10;
/** No stored wait may reach further than this past now, so a clock that jumped back cannot block sync for long. */
export const MAX_STORED_WAIT_MS = 60 * 60_000;

const sane = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;

export function loadSync(store: KeyValueStore, now: number = Date.now()): SyncSettings | null {
  try {
    const raw = store.getItem(SYNC_KEY);
    const v = raw ? (JSON.parse(raw) as Partial<SyncSettings>) : null;
    if (!v || typeof v.code !== 'string' || v.code.length === 0) return null;
    return {
      code: v.code,
      ...(sane(v.lastSyncedAt) ? { lastSyncedAt: v.lastSyncedAt } : {}),
      ...(sane(v.nextAllowedAt) ? { nextAllowedAt: Math.min(v.nextAllowedAt, now + MAX_STORED_WAIT_MS) } : {}),
      ...(sane(v.failures) ? { failures: Math.min(Math.floor(v.failures), MAX_FAILURES) } : {}),
      ...(v.tooLarge === true ? { tooLarge: true } : {}),
    };
  } catch {
    return null;
  }
}

export function saveSync(store: KeyValueStore, settings: SyncSettings): void {
  try {
    store.setItem(SYNC_KEY, JSON.stringify(settings));
  } catch {
    // Storage full or blocked: sync just won't remember to run next time.
  }
}

/** Forget the code on this device. Local progress is untouched, and the code keeps working elsewhere. */
export function clearSync(store: KeyValueStore): void {
  try {
    store.removeItem(SYNC_KEY);
  } catch {
    // Nothing to do.
  }
}

export interface SyncDeps {
  fetch: typeof fetch;
  now(): number;
  getProfile(): Profile;
  /** Replace this device's progress (and save it). Only called when `canApply()` is true. */
  applyProfile(profile: Profile): void;
  /** False while a game is being played: progress is never swapped under a session. Default true. */
  canApply?(): boolean;
  /** False once this device's progress was replaced in another tab (a load, a restore, a reset): a round then neither applies nor sends anything, so the old progress cannot come back through it. Default true. */
  isCurrent?(): boolean;
  /**
   * The generation of the progress `getProfile` returns (an opaque id, null before any replacement). A round notes it when it
   * reads the progress and stops, sending and applying nothing, if it changed: this window replaced its own progress
   * (a load, a restore, a reset) while the round waited, which `isCurrent` (other windows only) cannot see (#175).
   */
  generation?(): string | null;
  /** Most pull-merge-push rounds before giving up for now (default 4). */
  maxRounds?: number;
  /** Give up on a request that takes this long (default 15 s). */
  timeoutMs?: number;
  /** Epoch ms of this build's commit (default: injected at build time). A server date more than 30 days before it, or 5 years after it, is not believed. */
  buildTime?: number;
  /** Called with this device's progress just before a sync merge replaces it (keep one rolling copy: see `backupProfile`). */
  backup?(profile: Profile): void;
}

export type SyncOutcome =
  /** Both sides agree now. `changed`: this device's progress was updated from the other one. */
  | { kind: 'synced'; changed: boolean }
  /** No network (or the request timed out). */
  | { kind: 'offline' }
  /** The service is down, not set up, or failing (5xx). */
  | { kind: 'unavailable' }
  /** 429: wait at least this long. */
  | { kind: 'limited'; retryAfterMs: number }
  /** Progress on this device changed during the round (or a game started); nothing was lost, try again later. */
  | { kind: 'deferred' }
  /** Several rounds in a row found a newer record; try again later. */
  | { kind: 'busy' }
  /** Joining only: there is no record for this code. */
  | { kind: 'not_found' }
  /**
   * This device's progress code is longer than the server takes (MAX_PROGRESS_CHARS), so it can't be saved online.
   * Nothing was lost; `changed` says whether the pull half still updated this device. Retrying won't help until the app is updated.
   */
  | { kind: 'too_large'; changed: boolean }
  /** Something that retrying won't fix (a bad request, a code from a newer game). */
  | { kind: 'failed' }
  /** The server's date was missing, implausible or unconfirmed: nothing was merged, saved or sent. */
  | { kind: 'clock' };

type Reply = { status: number; body: unknown; retryAfterMs: number; serverNow: number | null };

const DEFAULT_RETRY_AFTER_MS = 60_000;
export const MAX_RETRY_AFTER_MS = 60 * 60_000;

/** Retry-After in seconds (the form our server uses) or an HTTP date; a missing or odd one is a minute. Capped at an hour. */
export function parseRetryAfter(value: string | null, now: number): number {
  if (!value) return DEFAULT_RETRY_AFTER_MS;
  const secs = Number(value);
  const ms = Number.isFinite(secs) && value.trim() !== '' ? secs * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) ? Math.min(MAX_RETRY_AFTER_MS, Math.max(1000, ms)) : DEFAULT_RETRY_AFTER_MS;
}

/** How long to wait after `failures` failed rounds in a row: 30 s, 1 min, 2 min ... never more than 15 min. */
export function retryDelayMs(failures: number): number {
  return Math.min(15 * 60_000, 30_000 * 2 ** Math.max(0, failures - 1));
}

async function call(code: string | null, deps: SyncDeps, init: { method: 'GET' } | { method: 'PUT'; body: PutRequest }, path = SYNC_PATH): Promise<Reply | 'offline'> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (code !== null) headers[SYNC_CODE_HEADER] = code;
  if (init.method === 'PUT') headers['content-type'] = 'application/json';
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), deps.timeoutMs ?? 15_000);
  try {
    const res = await deps.fetch(path, {
      method: init.method,
      headers,
      body: init.method === 'PUT' ? JSON.stringify(init.body) : undefined,
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: ctl.signal,
    });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    // The server's clock, from the standard Date header (whole seconds): the one clock every device shares.
    const date = Date.parse(res.headers.get('date') ?? '');
    return { status: res.status, body, retryAfterMs: parseRetryAfter(res.headers.get('retry-after'), deps.now()), serverNow: Number.isFinite(date) ? date : null };
  } catch {
    return 'offline';
  } finally {
    clearTimeout(timer);
  }
}

// ───────────────────────────── whose clock to believe ─────────────────────────────
//
// Dates in a code are written and read against the server's clock, the one every device shares. So a
// wrong server date would damage everyone's dates. It is believed only when it is plausible and, if it
// disagrees with this device's clock, a second response agrees. Otherwise the round is dropped whole.

/** A server date may be at most this far past the commit date (the app is not run for longer on one build). */
export const MAX_BUILD_AGE_MS = 5 * 365.25 * 86_400_000;
/** ...and at most this far before it: the commit date is a floor with room for a build from an older commit or a wrong clock. */
export const BUILD_SLACK_MS = 30 * 86_400_000;
/** Up to this far from the local clock, the server's date is believed as it is. */
export const CLOCK_DISAGREE_MS = 24 * 3_600_000;
/** Past that, a second response must agree within this. */
export const HEALTH_AGREE_MS = 10 * 60_000;
const RECORD_SLACK_MS = 5 * 60_000;

const BUILD = typeof __BUILD_TIME__ === 'number' ? __BUILD_TIME__ : 0;

/** Is this date one a real server could be sending: within 30 days before the commit date and 5 years after it, and not before the record it just served. */
export function plausibleServerDate(date: number | null, buildTime: number, updatedAt?: number): date is number {
  if (date === null || !Number.isFinite(date)) return false;
  if (date < buildTime - BUILD_SLACK_MS || date > buildTime + MAX_BUILD_AGE_MS) return false;
  return updatedAt === undefined || !Number.isFinite(updatedAt) || date >= updatedAt - RECORD_SLACK_MS;
}

/** The server's time if it can be believed, else null (the round must stop). `first` is a response that carried a Date. */
async function trustedServerTime(first: Reply, updatedAt: number | undefined, deps: SyncDeps): Promise<number | null> {
  const build = deps.buildTime ?? BUILD;
  const date = first.serverNow;
  if (!plausibleServerDate(date, build, updatedAt)) return null;
  if (Math.abs(date - deps.now()) <= CLOCK_DISAGREE_MS) return date;
  // This device's clock and the server's disagree by more than a day: one of them is wrong. Ask again.
  const again = await call(null, deps, { method: 'GET' }, HEALTH_PATH);
  if (again === 'offline' || again.status !== 200) return null;
  return plausibleServerDate(again.serverNow, build) && Math.abs(again.serverNow - date) <= HEALTH_AGREE_MS ? date : null;
}

/** Keep one rolling copy of the progress a sync merge is about to replace, in its own key. */
export function backupProfile(store: KeyValueStore, profile: Profile, now: number): void {
  try {
    store.setItem(BACKUP_KEY, JSON.stringify({ at: now, progress: encodeProfile(profile, now) }));
  } catch {
    // Storage full: the merge is still safe (levels never go down); there is just no copy.
  }
}

const isRecord = (v: unknown): v is SyncRecord =>
  typeof v === 'object' && v !== null && typeof (v as SyncRecord).progress === 'string' && typeof (v as SyncRecord).version === 'number';

/** The outcome for a reply we can't use (anything but the statuses each step handles). */
function problem(reply: Reply | 'offline'): SyncOutcome {
  if (reply === 'offline') return { kind: 'offline' };
  if (reply.status === 429) return { kind: 'limited', retryAfterMs: reply.retryAfterMs };
  if (reply.status >= 500) return { kind: 'unavailable' };
  if (reply.status === 413) return { kind: 'too_large', changed: false };
  return { kind: 'failed' };
}

/**
 * One round for a code this device owns or is joining: pull, merge, push, repeat on a conflict.
 * `join` is for a code someone typed: if no record exists it is `not_found` (a typo must not make
 * a new record); otherwise a missing record (expired, or never made) is created.
 */
export async function syncRound(code: string, deps: SyncDeps, join = false): Promise<SyncOutcome> {
  const maxRounds = deps.maxRounds ?? 4;
  const gen0 = deps.generation?.();
  // Replaced since this round read the progress, in this window or another: what the round holds is old.
  const stale = (): boolean => (deps.isCurrent !== undefined && !deps.isCurrent()) || (deps.generation !== undefined && deps.generation() !== gen0);
  let local = deps.getProfile();
  let changed = false;
  const first = await call(code, deps, { method: 'GET' });
  let record: SyncRecord | null = null;
  if (first !== 'offline' && first.status === 200 && isRecord(first.body)) record = first.body;
  else if (first === 'offline' || first.status !== 404) return problem(first);

  // Every code of this round is written and read as of the server's time (the one clock all devices share),
  // so ages in a code are in the same frame on every device. If that time can't be believed, stop before
  // anything is merged, saved or sent; never fall back to this device's clock.
  const at = await trustedServerTime(first, record?.updatedAt, deps);
  if (at === null) return { kind: 'clock' };
  let localCode = encodeProfile(local, at);

  for (let round = 0; round < maxRounds; round++) {
    if (!record) {
      if (join) return { kind: 'not_found' };
      if (stale()) return { kind: 'deferred' };
      if (localCode.length > MAX_PROGRESS_CHARS) return { kind: 'too_large', changed }; // don't send what the server will refuse
      const created = await call(code, deps, { method: 'PUT', body: { progress: localCode, baseVersion: 0 } });
      // A write on the wire cannot be recalled; if the progress was replaced meanwhile, this round is not "synced": a fresh one follows.
      if (created !== 'offline' && (created.status === 201 || created.status === 200) && isPut(created.body)) return stale() ? { kind: 'deferred' } : { kind: 'synced', changed };
      if (created !== 'offline' && created.status === 409) {
        // Someone created it in the meantime: pull it and merge.
        const got = await call(code, deps, { method: 'GET' });
        if (got !== 'offline' && got.status === 200 && isRecord(got.body)) {
          record = got.body;
          continue;
        }
        return got !== 'offline' && got.status === 404 ? { kind: 'busy' } : problem(got);
      }
      return created !== 'offline' && created.status === 413 ? { kind: 'too_large', changed } : problem(created);
    }

    let remote: DecodedCode;
    try {
      remote = decodeProfileSections(record.progress, at);
    } catch {
      // A record this build can't read (a newer game wrote it): leave it alone.
      return { kind: 'failed' };
    }
    if (remote.unreadable > 0) return { kind: 'failed' };

    const merged = mergeProfiles(local, remote, at, at);
    const mergedCode = encodeProfile(merged, at);
    if (mergedCode !== localCode) {
      if (stale()) return { kind: 'deferred' };
      // Never swap progress under a game, or over progress that changed while we were talking to the server.
      if (deps.canApply && !deps.canApply()) return { kind: 'deferred' };
      if (encodeProfile(deps.getProfile(), at) !== localCode) return { kind: 'deferred' };
      deps.backup?.(local);
      deps.applyProfile(merged);
      local = merged;
      localCode = mergedCode;
      changed = true;
    }

    // Progress replaced in another tab during the round: what this round holds is old and must not be sent.
    if (stale()) return { kind: 'deferred' };

    // Already what the server holds (compared as this build would write it, so a record from another day matches): no write.
    const theirs = encodeProfile(Object.fromEntries(remote.present.map((id) => [id, remote.profile[id]])), at);
    if (theirs === mergedCode) return { kind: 'synced', changed };

    if (mergedCode.length > MAX_PROGRESS_CHARS) return { kind: 'too_large', changed };
    const put = await call(code, deps, { method: 'PUT', body: { progress: mergedCode, baseVersion: record.version } });
    if (put !== 'offline' && (put.status === 200 || put.status === 201) && isPut(put.body)) return stale() ? { kind: 'deferred' } : { kind: 'synced', changed };
    if (put !== 'offline' && put.status === 409) {
      const current = (put.body as Partial<ConflictResponse> | null)?.current;
      if (isRecord(current)) {
        record = current;
        continue;
      }
      const got = await call(code, deps, { method: 'GET' });
      if (got !== 'offline' && got.status === 200 && isRecord(got.body)) {
        record = got.body;
        continue;
      }
      return problem(got);
    }
    return put !== 'offline' && put.status === 413 ? { kind: 'too_large', changed } : problem(put);
  }
  return { kind: 'busy' };
}

const isPut = (v: unknown): v is PutResponse => typeof v === 'object' && v !== null && typeof (v as PutResponse).version === 'number';

/** Join a code someone gave us (typed or scanned): it must already exist. */
export const joinSync = (code: string, deps: SyncDeps): Promise<SyncOutcome> => syncRound(code, deps, true);

export type StartOutcome = { kind: 'started'; code: string } | Exclude<SyncOutcome, { kind: 'synced' | 'not_found' | 'busy' }>;

/**
 * Turn sync on with a new code: make one, and store this device's progress under it. A code that is
 * already taken (about one in 10^12) gets another, a few times. Needs the network (a code that was
 * never stored would give a second device nothing to join).
 */
export async function startSync(deps: SyncDeps, random?: RandomBytes): Promise<StartOutcome> {
  // The progress is written as of the server's time, so ask for it first (and believe it only as syncRound does).
  const probe = await call(null, deps, { method: 'GET' }, HEALTH_PATH);
  if (probe === 'offline' || probe.status !== 200) return probe === 'offline' ? { kind: 'offline' } : (problem(probe) as StartOutcome);
  const at = await trustedServerTime(probe, undefined, deps);
  if (at === null) return { kind: 'clock' };
  for (let attempt = 0; attempt < 3; attempt++) {
    // Progress replaced in another tab: this device's copy is old and must not get a code.
    if (deps.isCurrent && !deps.isCurrent()) return { kind: 'deferred' };
    const code = generateSyncCode(random);
    const progress = encodeProfile(deps.getProfile(), at);
    if (progress.length > MAX_PROGRESS_CHARS) return { kind: 'too_large', changed: false };
    const res = await call(code, deps, { method: 'PUT', body: { progress, baseVersion: 0 } });
    if (res !== 'offline' && (res.status === 201 || res.status === 200) && isPut(res.body)) return { kind: 'started', code };
    if (res !== 'offline' && res.status === 409) continue;
    const out = problem(res);
    return out as StartOutcome;
  }
  return { kind: 'failed' };
}
