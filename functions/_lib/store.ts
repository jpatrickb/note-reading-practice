// All SQL for the sync table. Callers pass the hash of the sync code (keys.ts), never the code.

import { RETENTION_DAYS, type SyncRecord } from '../../src/core/syncProtocol.ts';
import type { D1Like } from './env.ts';

const DAY = 86_400_000;

/** Records last written at or before this are expired. */
export const cutoff = (now: number): number => now - RETENTION_DAYS * DAY;

interface Row {
  progress: string;
  version: number;
  updated_at: number;
}

const toRecord = (r: Row): SyncRecord => ({ progress: r.progress, version: r.version, updatedAt: r.updated_at });

export async function find(db: D1Like, hash: string, now: number): Promise<SyncRecord | null> {
  const row = await db
    .prepare('SELECT progress, version, updated_at FROM sync WHERE code_hash = ? AND updated_at > ?')
    .bind(hash, cutoff(now))
    .first<Row>();
  return row ? toRecord(row) : null;
}

/** The records for these hashes (those that exist and haven't expired), by hash. */
export async function findMany(db: D1Like, hashes: string[], now: number): Promise<Map<string, SyncRecord>> {
  const found = new Map<string, SyncRecord>();
  if (hashes.length === 0) return found;
  const marks = hashes.map(() => '?').join(', ');
  const { results } = await db
    .prepare(`SELECT code_hash, progress, version, updated_at FROM sync WHERE updated_at > ? AND code_hash IN (${marks})`)
    .bind(cutoff(now), ...hashes)
    .all<Row & { code_hash: string }>();
  for (const r of results) found.set(r.code_hash, toRecord(r));
  return found;
}

/**
 * Creates the record, or takes over an expired one. Null when a live record already holds that
 * code (atomic: two devices racing to create the same code cannot both win).
 *
 * A new record starts at `startVersion` (a random number, so a device holding a version from a
 * record that was since deleted cannot line up with the new one by accident); an expired row that
 * is still there carries on from its old version + 1.
 */
export async function create(
  db: D1Like,
  hash: string,
  progress: string,
  now: number,
  startVersion: number,
): Promise<{ version: number; updatedAt: number } | null> {
  const row = await db
    .prepare(
      'INSERT INTO sync (code_hash, progress, version, updated_at) VALUES (?, ?, ?, ?) ' +
        'ON CONFLICT(code_hash) DO UPDATE SET progress = excluded.progress, version = sync.version + 1, updated_at = excluded.updated_at ' +
        'WHERE sync.updated_at <= ? RETURNING version, updated_at',
    )
    .bind(hash, progress, startVersion, now, cutoff(now))
    .first<Row>();
  return row ? { version: row.version, updatedAt: row.updated_at } : null;
}

/** Compare-and-set: replaces the record only if it is still at `baseVersion`. Null when it isn't (or is gone). */
export async function update(
  db: D1Like,
  hash: string,
  progress: string,
  baseVersion: number,
  now: number,
): Promise<{ version: number; updatedAt: number } | null> {
  const row = await db
    .prepare(
      'UPDATE sync SET progress = ?, version = version + 1, updated_at = ? ' +
        'WHERE code_hash = ? AND version = ? AND updated_at > ? RETURNING version, updated_at',
    )
    .bind(progress, now, hash, baseVersion, cutoff(now))
    .first<Row>();
  return row ? { version: row.version, updatedAt: row.updated_at } : null;
}

/** Retention: deletes expired records and finished rate-limit windows, a bounded batch at a time. */
export async function sweep(db: D1Like, now: number, batch = 500): Promise<void> {
  await db
    .prepare('DELETE FROM sync WHERE code_hash IN (SELECT code_hash FROM sync WHERE updated_at <= ? LIMIT ?)')
    .bind(cutoff(now), batch)
    .run();
  await db
    .prepare('DELETE FROM rate_limit WHERE key IN (SELECT key FROM rate_limit WHERE expires_at <= ? LIMIT ?)')
    .bind(now, batch)
    .run();
}
