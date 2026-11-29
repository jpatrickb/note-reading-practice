// Databases for the sync API tests: the real migrations applied to
//   - an in-memory SQLite (node:sqlite): instant, used for every test, and
//   - a real local D1 (wrangler's getPlatformProxy runs workerd + miniflare's D1): the same SQL on
//     the engine production uses, so a D1 difference from plain SQLite can't hide.
// Neither touches the network or Cloudflare.

import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { D1Like, D1Statement } from '../functions/_lib/env';

const MIGRATIONS = new URL('../migrations/', import.meta.url);

/** Every statement of every migration, in order. */
export function migrationStatements(): string[] {
  return readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .flatMap((f) => readFileSync(new URL(f, MIGRATIONS), 'utf8').replace(/--.*$/gm, '').split(';'))
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface TestDb {
  db: D1Like;
  /** Deletes every row, so tests share one database but not state. */
  reset(): Promise<void>;
  dispose(): Promise<void>;
}

function statement(db: DatabaseSync, sql: string, params: (string | number)[] = []): D1Statement {
  return {
    bind: (...values) => statement(db, sql, values),
    first: async <T>() => (db.prepare(sql).get(...params) as T | undefined) ?? null,
    all: async <T>() => ({ results: db.prepare(sql).all(...params) as T[] }),
    run: async () => db.prepare(sql).run(...params),
  };
}

export async function sqliteDb(): Promise<TestDb> {
  const sqlite = new DatabaseSync(':memory:');
  for (const sql of migrationStatements()) sqlite.exec(sql);
  const db: D1Like = { prepare: (sql) => statement(sqlite, sql) };
  return {
    db,
    reset: async () => {
      sqlite.exec('DELETE FROM sync; DELETE FROM rate_limit');
    },
    dispose: async () => sqlite.close(),
  };
}

export async function localD1(): Promise<TestDb> {
  process.env.WRANGLER_SEND_METRICS ??= 'false'; // no telemetry from tests
  const { getPlatformProxy } = await import('wrangler');
  const proxy = await getPlatformProxy<{ DB: D1Like }>({ configPath: 'wrangler.dev.toml', persist: false });
  const db = proxy.env.DB;
  for (const sql of migrationStatements()) await db.prepare(sql).run();
  return {
    db,
    reset: async () => {
      await db.prepare('DELETE FROM sync').run();
      await db.prepare('DELETE FROM rate_limit').run();
    },
    dispose: () => proxy.dispose(),
  };
}
