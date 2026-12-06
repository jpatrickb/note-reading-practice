// The Save screen's QR code and the link it opens (kept out of the UI so tests can build them).
//
// The link is `<app url>#import32=<CODE>`, where CODE is the progress code as uppercase base32. A QR
// code stores that in two segments: the app URL as plain bytes, and CODE in "alphanumeric" mode
// (5.5 bits a character; base64 would need 8 bits a character in byte mode), about 17% smaller for
// the same data. (A fully uppercase URL can't do better: `#` and `=` aren't alphanumeric characters.)
// The text code and a `#import=<base64 code>` link stay valid and are what people copy and paste.

import qrcode from 'qrcode-generator';
import { codeFromBase32, codeToBase32, newerFormatCode } from './codec';
import { normalizeSyncCode } from './syncCode';

/**
 * Link-fragment keys: `import` carries the base64url code, `import32` the base32 one. Any other
 * `import…` key is a format a newer build made, which this build can only say so about.
 */
const IMPORT_HASH = /^#(import[a-z0-9]*)=([A-Za-z0-9_-]+)$/i;

/**
 * What a Save-screen QR code may hold and still scan easily iPad-to-iPad. Set from a real two-iPad
 * camera test (2026-11-25): codes up to 2,200 chars / QR v32 all scanned; 2,000 / v31 keeps a margin
 * for kids, dim screens and older iPads. Bigger codes get the text code only (no size limit).
 */
export const CODE_BUDGET = 2000;
/** Largest QR version (1..40, level L) the Save screen shows. */
export const QR_VERSION_BUDGET = 31;
/** QR version (1..40) of a code with this many modules per side. */
export const qrVersion = (modules: number): number => (modules - 17) / 4;

/** The QR code if this progress code is small enough to scan reliably, else null (show the text code only). */
export function scannableQr(appUrl: string, code: string, maxChars = CODE_BUDGET): ReturnType<typeof qrcode> | null {
  if (code.length > maxChars) return null;
  try {
    const qr = progressQr(appUrl, code);
    return qrVersion(qr.getModuleCount()) <= QR_VERSION_BUDGET ? qr : null;
  } catch {
    return null; // too much data for any QR code (version 40 holds ~4,300 alphanumeric characters): show the text code only
  }
}

/** The QR code for `appUrl` (origin and path, no fragment) opening with this progress code. */
export function progressQr(appUrl: string, code: string): ReturnType<typeof qrcode> {
  const qr = qrcode(0, 'L');
  qr.addData(`${appUrl}#import32=`, 'Byte');
  qr.addData(codeToBase32(code), 'Alphanumeric');
  qr.make();
  return qr;
}

/** The progress code (base64url text) in a link fragment such as `#import32=ABC…`, or null if none (a key from a newer build gives a code that says so). */
export function codeFromHash(hash: string): string | null {
  const m = IMPORT_HASH.exec(hash);
  if (!m) return null;
  const key = m[1]!.toLowerCase();
  if (key === 'import') return m[2]!;
  if (key !== 'import32') return newerFormatCode();
  try {
    return codeFromBase32(m[2]!);
  } catch {
    return m[2]!; // Not base32 after all: let the import screen explain what is wrong with it.
  }
}

/** What was pasted into the Load box: a progress code, or a link (or just its `#…` part) holding one. */
export function codeFromPasted(text: string): string {
  const t = text.trim();
  const at = t.indexOf('#');
  return (at >= 0 ? codeFromHash(t.slice(at)) : null) ?? t;
}

// ───────────────────────────── sync links ─────────────────────────────
//
// The QR code a device that has sync on shows holds only `<app url>#sync=<sync code>`: about 60
// characters, a small QR code that scans from across a table. It carries no progress: the device that
// scans it joins and pulls the progress from the server, which always has the newest. (A progress code
// in the same QR would be old by the time it is scanned, and would make the picture many times
// bigger.) The fragment never reaches a server, and the app removes it from the address bar as soon as
// it has read it. The sync code is a secret: show the picture only to the people it is for.

/** The sync code in a link fragment such as `#sync=plum-tiger-river-kite-42`, or null if there is none (or it isn't shaped like a code). */
export function syncCodeFromHash(hash: string): string | null {
  const m = /^#sync=(.+)$/i.exec(hash.trim());
  if (!m) return null;
  let value = m[1]!;
  try {
    value = decodeURIComponent(value);
  } catch {
    // Use it as it is; normalizing rejects what isn't a code.
  }
  return normalizeSyncCode(value);
}

/** The link a sync QR code opens. */
export const syncLink = (appUrl: string, code: string): string => `${appUrl}#sync=${code}`;

/** The QR code for joining sync on another device. */
export function syncQr(appUrl: string, code: string): ReturnType<typeof qrcode> {
  const qr = qrcode(0, 'L');
  qr.addData(syncLink(appUrl, code), 'Byte');
  qr.make();
  return qr;
}
