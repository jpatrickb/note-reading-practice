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
  SYNC_CODE_HEADER,
  type SyncRecord,
} from './syncProtocol';
import type { KeyValueStore } from './storage';

export const SYNC_KEY = 'nrp:v1:sync';
const SYNC_PATH = '/api/sync';

/** What this device remembers: the code (a secret: don't log it) and when the last round finished. */
export interface SyncSettings {
  code: string;
  /** Epoch ms of the last completed round; absent until the first one. */
  lastSyncedAt?: number;
  /** No request may be sent before this (epoch ms): the server's Retry-After or our own backoff. Shared by every tab. */
  nextAllowedAt?: number;
  /** Rounds in a row that failed, so a backoff keeps growing across reloads. */
  failures?: number;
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
  /** Most pull-merge-push rounds before giving up for now (default 4). */
  maxRounds?: number;
  /** Give up on a request that takes this long (default 15 s). */
  timeoutMs?: number;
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
  /** Something that retrying won't fix (a bad request, a code from a newer game). */
  | { kind: 'failed' };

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

async function call(code: string, deps: SyncDeps, init: { method: 'GET' } | { method: 'PUT'; body: PutRequest }): Promise<Reply | 'offline'> {
  const headers: Record<string, string> = { [SYNC_CODE_HEADER]: code, accept: 'application/json' };
  if (init.method === 'PUT') headers['content-type'] = 'application/json';
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), deps.timeoutMs ?? 15_000);
  try {
    const res = await deps.fetch(SYNC_PATH, {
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

const isRecord = (v: unknown): v is SyncRecord =>
  typeof v === 'object' && v !== null && typeof (v as SyncRecord).progress === 'string' && typeof (v as SyncRecord).version === 'number';

/** The outcome for a reply we can't use (anything but the statuses each step handles). */
function problem(reply: Reply | 'offline'): SyncOutcome {
  if (reply === 'offline') return { kind: 'offline' };
  if (reply.status === 429) return { kind: 'limited', retryAfterMs: reply.retryAfterMs };
  if (reply.status >= 500) return { kind: 'unavailable' };
  return { kind: 'failed' };
}

/**
 * One round for a code this device owns or is joining: pull, merge, push, repeat on a conflict.
 * `join` is for a code someone typed: if no record exists it is `not_found` (a typo must not make
 * a new record); otherwise a missing record (expired, or never made) is created.
 */
export async function syncRound(code: string, deps: SyncDeps, join = false): Promise<SyncOutcome> {
  const maxRounds = deps.maxRounds ?? 4;
  let local = deps.getProfile();
  let changed = false;
  const clock: { serverNow: number | null } = { serverNow: null }; // newest server time seen this round; null = unknown, so nothing is clamped
  const seen = (r: Reply | 'offline') => {
    if (r !== 'offline' && r.serverNow !== null) clock.serverNow = r.serverNow;
    return r;
  };

  const first = seen(await call(code, deps, { method: 'GET' }));
  let record: SyncRecord | null = null;
  if (first !== 'offline' && first.status === 200 && isRecord(first.body)) record = first.body;
  else if (first === 'offline' || first.status !== 404) return problem(first);

  // Every code of this round is written and read as of the server's time when it is known (the one clock
  // all devices share), else as of this device's. Ages in a code are then in the same frame on every device.
  const at = clock.serverNow ?? deps.now();
  let localCode = encodeProfile(local, at);

  for (let round = 0; round < maxRounds; round++) {
    if (!record) {
      if (join) return { kind: 'not_found' };
      const created = seen(await call(code, deps, { method: 'PUT', body: { progress: localCode, baseVersion: 0 } }));
      if (created !== 'offline' && (created.status === 201 || created.status === 200) && isPut(created.body)) return { kind: 'synced', changed };
      if (created !== 'offline' && created.status === 409) {
        // Someone created it in the meantime: pull it and merge.
        const got = seen(await call(code, deps, { method: 'GET' }));
        if (got !== 'offline' && got.status === 200 && isRecord(got.body)) {
          record = got.body;
          continue;
        }
        return got !== 'offline' && got.status === 404 ? { kind: 'busy' } : problem(got);
      }
      return problem(created);
    }

    let remote: DecodedCode;
    try {
      remote = decodeProfileSections(record.progress, at);
    } catch {
      // A record this build can't read (a newer game wrote it): leave it alone.
      return { kind: 'failed' };
    }
    if (remote.unreadable > 0) return { kind: 'failed' };

    const merged = mergeProfiles(local, remote, at, clock.serverNow);
    const mergedCode = encodeProfile(merged, at);
    if (mergedCode !== localCode) {
      // Never swap progress under a game, or over progress that changed while we were talking to the server.
      if (deps.canApply && !deps.canApply()) return { kind: 'deferred' };
      if (encodeProfile(deps.getProfile(), at) !== localCode) return { kind: 'deferred' };
      deps.applyProfile(merged);
      local = merged;
      localCode = mergedCode;
      changed = true;
    }

    // Already what the server holds (compared as this build would write it, so a record from another day matches): no write.
    const theirs = encodeProfile(Object.fromEntries(remote.present.map((id) => [id, remote.profile[id]])), at);
    if (theirs === mergedCode) return { kind: 'synced', changed };

    const put = seen(await call(code, deps, { method: 'PUT', body: { progress: mergedCode, baseVersion: record.version } }));
    if (put !== 'offline' && (put.status === 200 || put.status === 201) && isPut(put.body)) return { kind: 'synced', changed };
    if (put !== 'offline' && put.status === 409) {
      const current = (put.body as Partial<ConflictResponse> | null)?.current;
      if (isRecord(current)) {
        record = current;
        continue;
      }
      const got = seen(await call(code, deps, { method: 'GET' }));
      if (got !== 'offline' && got.status === 200 && isRecord(got.body)) {
        record = got.body;
        continue;
      }
      return problem(got);
    }
    return problem(put);
  }
  return { kind: 'busy' };
}

const isPut = (v: unknown): v is PutResponse => typeof v === 'object' && v !== null && typeof (v as PutResponse).version === 'number';

/** Join a code someone gave us (typed or scanned): it must already exist. */
export const joinSync = (code: string, deps: SyncDeps): Promise<SyncOutcome> => syncRound(code, deps, true);

export type StartOutcome = { kind: 'started'; code: string } | Exclude<SyncOutcome, { kind: 'synced' | 'not_found' | 'deferred' | 'busy' }>;

/**
 * Turn sync on with a new code: make one, and store this device's progress under it. A code that is
 * already taken (about one in 10^12) gets another, a few times. Needs the network (a code that was
 * never stored would give a second device nothing to join).
 */
export async function startSync(deps: SyncDeps, random?: RandomBytes): Promise<StartOutcome> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = generateSyncCode(random);
    const progress = encodeProfile(deps.getProfile(), deps.now());
    const res = await call(code, deps, { method: 'PUT', body: { progress, baseVersion: 0 } });
    if (res !== 'offline' && (res.status === 201 || res.status === 200) && isPut(res.body)) return { kind: 'started', code };
    if (res !== 'offline' && res.status === 409) continue;
    const out = problem(res);
    return out as StartOutcome;
  }
  return { kind: 'failed' };
}
