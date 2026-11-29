// Keyed hashes for everything the database stores about a request. A sync code is a bearer secret
// and an IP address is personal data, so neither is ever written down as itself: only
// HMAC-SHA256(pepper, "<kind>:<value>"). Looking a record up by this hash also means no byte of the
// code is ever compared against stored data, so there is no secret-dependent timing to measure.
//
// The pepper (SYNC_PEPPER) is required: with a public key the code space (~10^11) could be
// brute-forced offline from a leaked database. The handlers refuse to run without it.

import type { Env } from './env.ts';

const encoder = new TextEncoder();
const keyCache = new Map<string, Promise<CryptoKey>>();

/** The shortest pepper accepted (a random 32-byte secret in hex or base64 is longer). */
export const MIN_PEPPER_CHARS = 32;

export const hasPepper = (env: Env): boolean => typeof env.SYNC_PEPPER === 'string' && env.SYNC_PEPPER.length >= MIN_PEPPER_CHARS;

function hmacKey(secret: string): Promise<CryptoKey> {
  let key = keyCache.get(secret);
  if (!key) {
    key = crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    keyCache.set(secret, key);
  }
  return key;
}

/** Lowercase hex HMAC-SHA256 of `${kind}:${value}`. Throws when there is no pepper (callers check first). */
export async function keyedHash(env: Env, kind: 'code' | 'ip' | 'bucket', value: string): Promise<string> {
  if (!hasPepper(env)) throw new Error('SYNC_PEPPER is not set');
  const key = await hmacKey(env.SYNC_PEPPER!);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(`${kind}:${value}`));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The database key of a sync code. Anything is accepted (a malformed code just hashes to a key nothing has). */
export function codeKey(env: Env, code: string): Promise<string> {
  return keyedHash(env, 'code', code.slice(0, 256));
}

/** Who a request counts as for rate limiting. */
export interface Client {
  /** The IP address; IPv6 cut to its /64 (one home network owns a whole /64, so rotating addresses inside it must not reset a limit). */
  client: string;
  /** IPv6 only: the /48 (cheap for an attacker to get 65,536 /64s from), so misses can be capped for the whole block. */
  wide: string | null;
}

export function clientId(request: Request): Client {
  const ip = (request.headers.get('CF-Connecting-IP') ?? '').trim().toLowerCase();
  if (!ip.includes(':')) return { client: ip || 'unknown', wide: null };
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip); // an IPv4 address written as IPv6
  if (mapped) return { client: mapped[1]!, wide: null };
  const [head = '', tail = ''] = ip.split('::', 2);
  const front = head ? head.split(':') : [];
  const back = tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...front, ...Array<string>(Math.max(0, 8 - front.length - back.length)).fill('0'), ...back] : front;
  const norm = groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, ''));
  return { client: norm.join(':'), wide: norm.slice(0, 3).join(':') };
}
