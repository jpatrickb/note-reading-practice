// The teacher page's only network code (#42). READ-ONLY: it sends GET and POST /api/sync/batch and
// nothing else, never a PUT (a teacher can never change a student's progress; `send` refuses any
// other method, and a test asserts it). A sync code goes in the X-Sync-Code header (GET) or the
// batch JSON body, never a URL. Student names are never sent. Nothing here logs.
//
// Rate limits (CONTRIBUTING, "Sync API"): a batch of up to 60 codes is fine normally and RESERVES all
// of them against the miss budget. After a 429 we stop, remember Retry-After (also across reloads),
// and go "tight": chunks of TIGHT_BATCH_CODES, shrunk by the misses already seen this hour. Codes the
// server did not know are not re-sent on every refresh (the caller marks them "not found").

import { type SyncRecord, MAX_BATCH_CODES, SYNC_CODE_HEADER, TIGHT_BATCH_CODES } from '../core/syncProtocol';
import { CLOCK_DISAGREE_MS, HEALTH_AGREE_MS, MAX_RETRY_AFTER_MS, parseRetryAfter, plausibleServerDate } from '../core/syncClient';
import type { KeyValueStore } from '../core/storage';

export const LIMITS_KEY = 'nrp:teacher:v1:limits';
const HOUR = 3_600_000;

const BUILD = typeof __BUILD_TIME__ === 'number' ? __BUILD_TIME__ : 0;

export interface ApiDeps {
  fetch: typeof fetch;
  now(): number;
  store: KeyValueStore;
  /** Epoch ms of this build's commit (default: injected at build time). */
  buildTime?: number;
  timeoutMs?: number;
}

/** What is remembered about the server's limits, so a reload does not walk straight into another 429. */
export interface Limits {
  /** No request before this (epoch ms). */
  nextAllowedAt: number;
  /** In "tight" mode until this (epoch ms); 0 = not tight. */
  tightUntil: number;
  /** Codes per batch while tight. */
  chunk: number;
  /** When each unknown code was looked up (epoch ms), the last hour's worth. */
  misses: number[];
}

export const freshLimits = (): Limits => ({ nextAllowedAt: 0, tightUntil: 0, chunk: TIGHT_BATCH_CODES, misses: [] });

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

export function loadLimits(store: KeyValueStore, now: number): Limits {
  const out = freshLimits();
  try {
    const raw = store.getItem(LIMITS_KEY);
    const v = raw ? (JSON.parse(raw) as Partial<Limits> | null) : null;
    if (!v || typeof v !== 'object') return out;
    // A clock that jumped back must not block the page for long: nothing is believed past an hour from now.
    if (finite(v.nextAllowedAt)) out.nextAllowedAt = Math.min(v.nextAllowedAt, now + MAX_RETRY_AFTER_MS);
    if (finite(v.tightUntil)) out.tightUntil = Math.min(v.tightUntil, now + HOUR);
    if (finite(v.chunk)) out.chunk = Math.min(TIGHT_BATCH_CODES, Math.max(1, Math.floor(v.chunk)));
    if (Array.isArray(v.misses)) out.misses = v.misses.filter((t): t is number => finite(t) && t <= now && now - t < HOUR).slice(-200);
  } catch {
    // Unreadable: start fresh.
  }
  return out;
}

export function saveLimits(store: KeyValueStore, limits: Limits): void {
  try {
    store.setItem(LIMITS_KEY, JSON.stringify(limits));
  } catch {
    // Not remembered; the next 429 is simply handled again.
  }
}

type Reply = { status: number; body: unknown; date: number | null; retryAfterMs: number };

/** The one place a request leaves this page. Only GET and POST exist here: a teacher never writes. */
async function send(
  deps: ApiDeps,
  path: string,
  init: { method: 'GET'; code?: string } | { method: 'POST'; body: { codes: string[] } },
): Promise<Reply | 'offline'> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (init.method === 'GET' && init.code !== undefined) headers[SYNC_CODE_HEADER] = init.code;
  if (init.method === 'POST') headers['content-type'] = 'application/json';
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), deps.timeoutMs ?? 15_000);
  try {
    const res = await deps.fetch(path, {
      method: init.method,
      headers,
      body: init.method === 'POST' ? JSON.stringify(init.body) : undefined,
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
    const date = Date.parse(res.headers.get('date') ?? '');
    return { status: res.status, body, date: Number.isFinite(date) ? date : null, retryAfterMs: parseRetryAfter(res.headers.get('retry-after'), deps.now()) };
  } catch {
    return 'offline';
  } finally {
    clearTimeout(timer);
  }
}

const isRecord = (v: unknown): v is SyncRecord =>
  typeof v === 'object' &&
  v !== null &&
  typeof (v as SyncRecord).progress === 'string' &&
  typeof (v as SyncRecord).version === 'number' &&
  typeof (v as SyncRecord).updatedAt === 'number' &&
  Number.isFinite((v as SyncRecord).updatedAt);

/**
 * The server's time if it can be believed, else null. Same rule as the sync client: plausible for
 * this build (and not before the newest record it served), and if it is more than a day from this
 * device's clock, a second answer (/api/health) must agree. If not, dates are shown as unknown.
 */
export async function trustedServerTime(date: number | null, newestUpdate: number | undefined, deps: ApiDeps): Promise<number | null> {
  const build = deps.buildTime ?? BUILD;
  if (!plausibleServerDate(date, build, newestUpdate)) return null;
  if (Math.abs(date - deps.now()) <= CLOCK_DISAGREE_MS) return date;
  const again = await send(deps, '/api/health', { method: 'GET' });
  if (again === 'offline' || again.status !== 200) return null;
  return plausibleServerDate(again.date, build) && Math.abs(again.date - date) <= HEALTH_AGREE_MS ? date : null;
}

export type Failure = 'offline' | 'unavailable' | 'failed';

export interface LoadResult {
  /** Answers received, by sync code: a record, or null = the server does not know this code. */
  found: Map<string, SyncRecord | null>;
  /** The server's time if it can be believed (else null: show dates as unknown). */
  serverTime: number | null;
  /** Codes not answered this time (the rest of the list after a 429 or a failure). */
  pending: string[];
  /** Why the rest was not fetched. */
  stopped: null | { kind: 'limited'; retryAt: number } | { kind: Failure };
}

const recentMisses = (limits: Limits, now: number) => limits.misses.filter((t) => now - t < HOUR).length;

/**
 * Look up many codes with POST /api/sync/batch, politely. `limits` is read and updated (and saved):
 * pass the same object between calls. Never sends while a Retry-After is still running.
 */
export async function loadBatch(codes: readonly string[], deps: ApiDeps, limits: Limits): Promise<LoadResult> {
  const result: LoadResult = { found: new Map(), serverTime: null, pending: [...new Set(codes)], stopped: null };
  if (result.pending.length === 0) return result;
  let now = deps.now();
  if (limits.nextAllowedAt > now) {
    result.stopped = { kind: 'limited', retryAt: limits.nextAllowedAt };
    return result;
  }
  let lastDate: number | null = null;
  while (result.pending.length > 0) {
    now = deps.now();
    const tight = limits.tightUntil > now;
    limits.misses = limits.misses.filter((t) => now - t < HOUR);
    // Tight: at most TIGHT_BATCH_CODES, less the misses already charged this hour (but at least one, so we keep asking politely).
    const size = tight ? Math.max(1, Math.min(limits.chunk, TIGHT_BATCH_CODES - recentMisses(limits, now))) : MAX_BATCH_CODES;
    const chunk = result.pending.slice(0, size);
    const reply = await send(deps, '/api/sync/batch', { method: 'POST', body: { codes: chunk } });
    if (reply === 'offline') {
      result.stopped = { kind: 'offline' };
      break;
    }
    if (reply.status === 429) {
      const retryAt = deps.now() + reply.retryAfterMs;
      limits.nextAllowedAt = retryAt;
      limits.tightUntil = deps.now() + HOUR;
      // First 429 while not tight: go to the tight size. A 429 even at that size: shrink by the misses seen.
      limits.chunk = tight ? Math.max(1, TIGHT_BATCH_CODES - recentMisses(limits, deps.now())) : TIGHT_BATCH_CODES;
      saveLimits(deps.store, limits);
      result.stopped = { kind: 'limited', retryAt };
      break;
    }
    const records = (reply.body as { records?: unknown } | null)?.records;
    if (reply.status >= 500) {
      result.stopped = { kind: 'unavailable' };
      break;
    }
    if (reply.status !== 200 || !Array.isArray(records) || records.length !== chunk.length || !records.every((r) => r === null || isRecord(r))) {
      result.stopped = { kind: 'failed' };
      break;
    }
    let missed = 0;
    chunk.forEach((code, i) => {
      const rec = records[i] as SyncRecord | null;
      result.found.set(code, rec);
      if (!rec) missed++;
    });
    for (let i = 0; i < missed; i++) limits.misses.push(deps.now());
    lastDate = reply.date ?? lastDate;
    result.pending = result.pending.slice(chunk.length);
  }
  saveLimits(deps.store, limits);
  if (result.found.size > 0) {
    const updated = [...result.found.values()].filter((r): r is SyncRecord => r !== null).map((r) => r.updatedAt);
    result.serverTime = await trustedServerTime(lastDate, updated.length ? Math.max(...updated) : undefined, deps);
  }
  return result;
}

export type LookupResult =
  | { kind: 'found'; record: SyncRecord; serverTime: number | null }
  | { kind: 'unknown' }
  | { kind: 'limited'; retryAt: number }
  | { kind: Failure };

/** Check one code (adding a student): GET /api/sync, read-only. A code is never created or written. */
export async function lookupOne(code: string, deps: ApiDeps, limits: Limits): Promise<LookupResult> {
  const now = deps.now();
  if (limits.nextAllowedAt > now) return { kind: 'limited', retryAt: limits.nextAllowedAt };
  const reply = await send(deps, '/api/sync', { method: 'GET', code });
  if (reply === 'offline') return { kind: 'offline' };
  if (reply.status === 429) {
    limits.nextAllowedAt = deps.now() + reply.retryAfterMs;
    limits.tightUntil = deps.now() + HOUR;
    limits.chunk = TIGHT_BATCH_CODES;
    saveLimits(deps.store, limits);
    return { kind: 'limited', retryAt: limits.nextAllowedAt };
  }
  if (reply.status === 404) {
    limits.misses.push(deps.now());
    saveLimits(deps.store, limits);
    return { kind: 'unknown' };
  }
  if (reply.status >= 500) return { kind: 'unavailable' };
  if (reply.status !== 200 || !isRecord(reply.body)) return { kind: 'failed' };
  return { kind: 'found', record: reply.body, serverTime: await trustedServerTime(reply.date, reply.body.updatedAt, deps) };
}
