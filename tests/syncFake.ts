// A fake of the sync server's /api/sync for client tests: the same compare-and-set rules as the real
// handlers (functions/_lib/handlers.ts), none of its limits. Records live in a Map keyed by sync code.

import { T0 } from './helpers';
import { type Profile, decodeProfile, encodeProfile } from '../src/core/codec';
import { SYNC_CODE_HEADER, type SyncRecord, isProgressShape, isSyncCode } from '../src/core/syncProtocol';

export interface FakeServer {
  fetch: typeof fetch;
  records: Map<string, SyncRecord>;
  /** Every request seen, in order. */
  log: { method: string; url: string; code: string | null; body: string | null }[];
  /** Answer the next request(s) with this (a status, or 'offline' to throw like a dead network). */
  failWith: (reply: number | 'offline', times?: number, headers?: Record<string, string>) => void;
  /** Runs before each PUT is judged: a second device writing in between. */
  beforePut?: (code: string) => void;
  /** The server's clock (sent as the Date header). */
  time: number;
  /** Overrides the Date header: a raw string, or null for none. Undefined = the header follows `time`. */
  date?: string | null;
  /** One entry per response, consumed in order (a Date header string, or null for none); then back to `date`/`time`. */
  dateQueue: (string | null)[];
}

/** The build time devices in tests are given: a month before the fake server's time. */
export const BUILD_TIME = T0 - 30 * 86_400_000;

export function fakeServer(): FakeServer {
  const records = new Map<string, SyncRecord>();
  const log: FakeServer['log'] = [];
  let failing: { reply: number | 'offline'; times: number; headers: Record<string, string> } | null = null;
  let nextVersion = 1000;

  const dateHeader = (): Record<string, string> => {
    const next = server.dateQueue.length > 0 ? server.dateQueue.shift() : server.date;
    if (next === null) return {};
    return { date: next ?? new Date(server.time).toUTCString() };
  };
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...dateHeader(), ...headers } });

  const server: FakeServer = {
    time: T0,
    dateQueue: [],
    records,
    log,
    failWith(reply, times = 1, headers = {}) {
      failing = { reply, times, headers };
    },
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const code = headers.get(SYNC_CODE_HEADER);
      const method = init?.method ?? 'GET';
      log.push({ method, url: String(input), code, body: typeof init?.body === 'string' ? init.body : null });
      if (failing && failing.times > 0) {
        failing.times--;
        if (failing.reply === 'offline') throw new TypeError('Failed to fetch');
        return json(failing.reply, { error: failing.reply === 429 ? 'rate_limited' : 'unavailable' }, failing.headers);
      }
      if (String(input).endsWith('/api/health')) return json(200, { ok: true, pepper: true });
      if (!code || !isSyncCode(code)) return json(400, { error: 'bad_request' });
      if (method === 'GET') {
        const rec = records.get(code);
        return rec ? json(200, rec) : json(404, { error: 'not_found' });
      }
      if (method === 'PUT') {
        server.beforePut?.(code);
        const body = JSON.parse(String(init?.body)) as { progress: string; baseVersion: number };
        if (!isProgressShape(body.progress)) return json(400, { error: 'invalid_progress' });
        decodeProfile(body.progress, Date.now()); // a code the real server would refuse throws here
        const rec = records.get(code);
        if (body.baseVersion === 0) {
          if (rec) return json(409, { error: 'conflict' });
          const created = { progress: body.progress, version: nextVersion++, updatedAt: server.time };
          records.set(code, created);
          return json(201, { version: created.version, updatedAt: created.updatedAt });
        }
        if (!rec) return json(404, { error: 'not_found' });
        if (rec.version !== body.baseVersion) return json(409, { error: 'conflict', current: rec });
        const next = { progress: body.progress, version: rec.version + 1, updatedAt: server.time };
        records.set(code, next);
        return json(200, { version: next.version, updatedAt: next.updatedAt });
      }
      return json(405, { error: 'method_not_allowed' });
    }) as typeof fetch,
  };
  return server;
}

/** Put a profile on the fake server as another device would have. */
export function storeProfile(server: FakeServer, code: string, profile: Profile, now: number): void {
  server.records.set(code, { progress: encodeProfile(profile, now), version: 500, updatedAt: now });
}
