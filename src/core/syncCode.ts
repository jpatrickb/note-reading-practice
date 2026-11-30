// Sync codes (#41): made on the device, never by the server. A code is the only credential for one
// stored progress code, so it is generated from the browser's secure random source and treated
// like a password everywhere (never logged, never put in a URL that is sent to a server).

import { isSyncCode } from './syncProtocol';
import { SYNC_WORDS } from './syncWords';

/** Words in a new code. The server takes 3 to 5; four of 512 words plus two digits is about 6 x 10^12 codes. */
export const SYNC_CODE_WORDS = 4;

/** A source of random bytes: `crypto.getRandomValues` in the app, a fixed one in tests. */
export type RandomBytes = (n: number) => Uint8Array;

export const secureRandomBytes: RandomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

/** A uniform random integer in [0, max) with no modulo bias (rejection sampling). */
function randomBelow(max: number, random: RandomBytes): number {
  const limit = 65536 - (65536 % max);
  for (;;) {
    const [hi, lo] = random(2) as unknown as [number, number];
    const v = hi * 256 + lo;
    if (v < limit) return v % max;
  }
}

/** A new sync code such as `plum-tiger-river-kite-42`. */
export function generateSyncCode(random: RandomBytes = secureRandomBytes, wordCount = SYNC_CODE_WORDS): string {
  const words = Array.from({ length: wordCount }, () => SYNC_WORDS[randomBelow(SYNC_WORDS.length, random)]!);
  const digits = String(randomBelow(100, random)).padStart(2, '0');
  return `${words.join('-')}-${digits}`;
}

/**
 * What someone typed or scanned, as a sync code, or null if it can't be one. Forgiving about what
 * kids and parents do: capitals, spaces or dots or underscores or odd dashes between the words,
 * a stray space around the digits, and a leading `#sync=`. It does not check the words against the
 * list, so a code made by a later build (a longer list) still joins.
 */
export function normalizeSyncCode(text: string): string | null {
  const t = text
    .trim()
    .replace(/^#?sync=/i, '')
    .toLowerCase()
    .replace(/[\s_.,‐-―−]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return isSyncCode(t) ? t : null;
}

/** The code as big, easy-to-read words: `plum tiger river kite 42`. */
export const spokenSyncCode = (code: string): string => code.replace(/-/g, ' ');
