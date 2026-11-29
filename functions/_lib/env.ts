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
   * Required secret (at least 32 characters) that keys the hashes of sync codes and IP addresses
   * (HMAC). Without it every endpoint but /api/health answers 503, so no record can ever be
   * written under a guessable key. Changing it later orphans every stored record.
   */
  SYNC_PEPPER?: string;
  /**
   * The hostname the API serves, e.g. `notepractice.jpatrickbeal.com`. When set, requests for any
   * other host (the `<project>.pages.dev` name, which the zone's WAF rules don't cover) get 403
   * before any database call. Unset (local dev, tests) allows every host.
   */
  SYNC_HOST?: string;
}

/** The part of a Pages Functions context these handlers read. */
export interface Ctx {
  request: Request;
  env: Env;
  waitUntil?: (promise: Promise<unknown>) => void;
}

/** Clock and randomness, injected so tests are deterministic. */
export interface Deps {
  now: () => number;
  random: () => number;
}

export const systemDeps: Deps = { now: () => Date.now(), random: () => Math.random() };
