// The sync API's wire format, shared by the Pages Functions (functions/api/**) and the client
// (#41). Pure: no I/O. Design: docs/design.md §6.
//
//   GET  /api/sync          → 200 SyncRecord | 404            (sync code in the X-Sync-Code header)
//   PUT  /api/sync          { progress, baseVersion } → 201/200 PutResponse | 409 | 404  (same header)
//   POST /api/sync/batch    { codes } → 200 { records: (SyncRecord | null)[] } (same order as `codes`)
//   GET  /api/health        → 200 { ok: true, pepper: boolean }
//
// The only stored payload is a progress code (the v3 string codec.ts writes). The sync code is the
// only credential: anyone who has it can read and replace that one record, so it is a secret. It
// travels in a header (or, for the teacher page, a POST body), never in a URL: URLs are what
// Cloudflare's logs, WAF events and tail tools record. The custom header also means a cross-site
// page cannot make a browser call this API (it would need a preflight, which is never answered).

/** The request header that carries the sync code on GET and PUT /api/sync. */
export const SYNC_CODE_HEADER = 'X-Sync-Code';

/**
 * A sync code: three to five lowercase words and two digits, e.g. `purple-tiger-river-42`. Today's
 * client makes three words; the server already takes up to five, so lengthening codes later (more
 * entropy) needs no server deploy. The word list lives with the client: the server checks only the
 * shape.
 */
export const SYNC_CODE_PATTERN = /^[a-z]{2,12}(?:-[a-z]{2,12}){2,4}-[0-9]{2}$/;

/**
 * Longest progress code accepted. Chosen from the worst case, not from the QR budget: with every item
 * of every core mode unlocked and played, almost none of them gold, a code was 3,991 characters with
 * 12 modes and 556 items (about 7.2 characters an item; gold items are smaller). 8,000 is 2x that,
 * and still holds the worst case after the 34 items waiting in open PRs (about 4,240) plus 50% more
 * (about 6,360). tests/sync-size.test.ts fails when the worst case passes 80% of this (6,400), long
 * before a child reaches it. The stuffing defence does not depend on this number (a code may be at
 * most 16 characters longer than its own re-encoding), so a larger limit lets no extra data in.
 */
export const MAX_PROGRESS_CHARS = 8000;

/** Most sync codes one batch request may ask about (the teacher page). */
export const MAX_BATCH_CODES = 60;

/**
 * Smallest batch a client must be able to fall back to. Each code in a batch is a lookup that is
 * reserved against the client's miss budget (200 an hour, given back for every hit). After the
 * global guess counter trips, the budget drops to 10 outstanding lookups for the rest of the hour,
 * and a larger batch gets 429 with a Retry-After. A teacher page (#42/#43) must then page through
 * its students in chunks of at most this many codes, and not retry the big batch until Retry-After.
 * Misses already charged this hour also count against those 10 (a hit is given back, a miss is not),
 * so when a chunk gets 429 the page should shrink the next chunk to 10 minus the misses it has had
 * (stale codes in the list), and wait for Retry-After once that reaches 0.
 */
export const TIGHT_BATCH_CODES = 10;

/** Records not written to for this long are gone (decision #11); a read of one stops finding it. */
export const RETENTION_DAYS = 400;

/** What a stored record looks like to a client. `version` is opaque: it goes up by 1 on every write, and a new record starts at a random number. */
export interface SyncRecord {
  progress: string;
  version: number;
  /** Milliseconds since the epoch of the last write. */
  updatedAt: number;
}

/** PUT body. `baseVersion` is the version the client last saw; 0 means "I'm creating this code". */
export interface PutRequest {
  progress: string;
  baseVersion: number;
}

/** PUT success: 201 when it created the record, 200 when it replaced one (or the same write was retried). */
export interface PutResponse {
  version: number;
  updatedAt: number;
}

/**
 * PUT with a stale `baseVersion`: pull this, merge, and PUT again with `current.version`. A create
 * (`baseVersion: 0`) that finds the code taken gets no `current`: GET it first.
 */
export interface ConflictResponse {
  error: 'conflict';
  current?: SyncRecord;
}

export interface BatchRequest {
  codes: string[];
}

export interface BatchResponse {
  /** One entry per requested code, in order; null when there is no such record. */
  records: (SyncRecord | null)[];
}

/**
 * Every failure carries one of these. `not_found` is the answer for an unknown code and for a code
 * that isn't even shaped like one, so a response never says which.
 */
export type SyncErrorCode =
  | 'not_found'
  | 'bad_request'
  | 'invalid_progress'
  | 'conflict'
  | 'too_large'
  | 'unsupported_media_type'
  | 'method_not_allowed'
  | 'rate_limited'
  | 'forbidden'
  | 'unavailable';

export interface ErrorResponse {
  error: SyncErrorCode;
}

export function isSyncCode(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 80 && SYNC_CODE_PATTERN.test(value);
}

/** Cheap shape check for a progress code: a base64url string of a sane length. The server also decodes it. */
export function isProgressShape(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_PROGRESS_CHARS && /^[A-Za-z0-9_-]+$/.test(value);
}
