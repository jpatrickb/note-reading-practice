// Types the Functions share. Cloudflare's own types aren't a dependency: these describe only what
// the code uses, and both D1 and the local test database satisfy them.

export interface D1Statement {
  bind(...values: (string | number)[]): D1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

export interface D1Like {
  prepare(sql: string): D1Statement;
}

export interface Env {
  /** The D1 database (binding `DB`). Missing until infra (#40) binds it: the API then answers 503. */
  DB?: D1Like;
  /**
   * Optional secret that keys the hashes of sync codes and IP addresses (HMAC). Set once with
   * `wrangler pages secret put SYNC_PEPPER`; changing it later orphans every stored record.
   */
  SYNC_PEPPER?: string;
}

/** The part of a Pages Functions context these handlers read. */
export interface Ctx {
  request: Request;
  env: Env;
  params: Record<string, string | string[] | undefined>;
  waitUntil?: (promise: Promise<unknown>) => void;
}

/** Clock and randomness, injected so tests are deterministic. */
export interface Deps {
  now: () => number;
  random: () => number;
}

export const systemDeps: Deps = { now: () => Date.now(), random: () => Math.random() };
