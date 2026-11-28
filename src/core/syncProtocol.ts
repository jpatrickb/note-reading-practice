// The sync API's wire format, shared by the Pages Functions (functions/api/**) and the client
// (#41). Pure: no I/O. Design: docs/design.md §6.
//
//   GET  /api/sync/<code>   → 200 SyncRecord | 404
//   PUT  /api/sync/<code>   { progress, baseVersion } → 201/200 PutResponse | 409 ConflictResponse
//   POST /api/sync/batch    { codes } → 200 { records: (SyncRecord | null)[] } (same order as `codes`)
//   GET  /api/health        → 200 { ok: true }
//
// The only stored payload is a progress code (the v3 string from codec.ts). The sync code is the
// only credential: anyone who has it can read and replace that one record, so it is a secret.

/**
 * A sync code: three lowercase words and two digits, e.g. `purple-tiger-river-42`. The word list
 * lives with the client; the server checks only the shape, so a list change never needs a deploy.
 */
export const SYNC_CODE_PATTERN = /^[a-z]{2,12}-[a-z]{2,12}-[a-z]{2,12}-[0-9]{2}$/;

/** Longest progress code accepted (the code budget is 1,800 characters, D166; this leaves 4x headroom). */
export const MAX_PROGRESS_CHARS = 8192;

/** Most sync codes one batch request may ask about (the teacher page). */
export const MAX_BATCH_CODES = 60;

/** Records not written to for this long are gone (decision #11); a read of one stops finding it. */
export const RETENTION_DAYS = 400;

/** What a stored record looks like to a client. `version` starts at 1 and goes up by 1 on every write. */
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

/** PUT success: 201 when it created the record, 200 when it replaced one. */
export interface PutResponse {
  version: number;
  updatedAt: number;
}

/** PUT with a stale `baseVersion`: pull this, merge, and PUT again with `current.version`. */
export interface ConflictResponse {
  error: 'conflict';
  current: SyncRecord;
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
  | 'unavailable';

export interface ErrorResponse {
  error: SyncErrorCode;
}

export function isSyncCode(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && SYNC_CODE_PATTERN.test(value);
}

/** Cheap shape check for a progress code: a base64url string of a sane length. The server also decodes it. */
export function isProgressShape(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_PROGRESS_CHARS && /^[A-Za-z0-9_-]+$/.test(value);
}
