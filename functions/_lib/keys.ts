// Keyed hashes for everything the database stores about a request. A sync code is a bearer secret
// and an IP address is personal data, so neither is ever written down as itself: only
// HMAC-SHA256(pepper, "<kind>:<value>"). Looking a record up by this hash also means no byte of the
// code is ever compared against stored data, so there is no secret-dependent timing to measure.
//
// Without SYNC_PEPPER the key is a fixed public string: the hash still keeps raw codes out of the
// database, but a leaked database could be brute-forced offline (the code space is ~10^11). Setting
// the pepper closes that. It is optional so the API works before a secret exists.

import type { Env } from './env.ts';

const encoder = new TextEncoder();
const FALLBACK_KEY = 'note-reading-practice/sync/v1';
const keyCache = new Map<string, Promise<CryptoKey>>();

function hmacKey(secret: string): Promise<CryptoKey> {
  let key = keyCache.get(secret);
  if (!key) {
    key = crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    keyCache.set(secret, key);
  }
  return key;
}

/** Lowercase hex HMAC-SHA256 of `${kind}:${value}`. */
export async function keyedHash(env: Env, kind: 'code' | 'ip' | 'bucket', value: string): Promise<string> {
  const key = await hmacKey(env.SYNC_PEPPER || FALLBACK_KEY);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(`${kind}:${value}`));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The database key of a sync code. Anything is accepted (a malformed code just hashes to a key nothing has). */
export function codeKey(env: Env, code: string): Promise<string> {
  return keyedHash(env, 'code', code.slice(0, 256));
}

/**
 * Who a request counts as for rate limiting: its IP, with IPv6 addresses cut to their /64 (one
 * home network owns a whole /64, so rotating addresses inside it must not reset the limit).
 */
export function clientId(request: Request): string {
  const ip = (request.headers.get('CF-Connecting-IP') ?? '').trim().toLowerCase();
  if (!ip.includes(':')) return ip || 'unknown';
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip); // an IPv4 address written as IPv6
  if (mapped) return mapped[1]!;
  const [head = '', tail = ''] = ip.split('::', 2);
  const front = head ? head.split(':') : [];
  const back = tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...front, ...Array<string>(Math.max(0, 8 - front.length - back.length)).fill('0'), ...back] : front;
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':');
}
