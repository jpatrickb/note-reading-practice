import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// #172/#185/#186: the app reaches browser storage only through `localStore()` (src/core/safeStorage.ts), which never
// throws when storage is blocked. A bare `localStorage` in app code throws a SecurityError there. This lists every
// place that may still name it, and why; anything else fails.

const SRC = join(__dirname, '..', 'src');
/** Path (relative to src/, or a folder prefix ending in /) -> how many code references it may have. */
const ALLOWED: Record<string, number> = {
  'core/safeStorage.ts': 99, // the one place that resolves it
  'ui/themeBootScript.ts': 99, // runs before the app, inside its own try/catch
  'pwa/': 99, // the service worker and its client
  'teacher/': 99, // the teacher page has its own storage handling
  'soundcheck/': 99, // the sound-check page
  'main.ts': 1, // read in a try/catch at boot
  'ui/theme.ts': 1, // fallback when no store is passed
  'ui/pwa.ts': 2, // each access is inside a try/catch
  'ui/app.ts': 1, // `window.localStorage` only after the persistent check
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|js)$/.test(f) ? [p] : [];
  });
}
const codeLines = (text: string) => text.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l));

describe('browser storage is reached only through safeStorage', () => {
  it('src/ has no other direct `localStorage` use', () => {
    const bad: string[] = [];
    for (const file of files(SRC)) {
      const rel = relative(SRC, file).replaceAll('\\', '/');
      const n = codeLines(readFileSync(file, 'utf8')).filter((l) => l.includes('localStorage')).length;
      if (n === 0) continue;
      const allowed = Object.entries(ALLOWED).find(([k]) => (k.endsWith('/') ? rel.startsWith(k) : rel === k));
      if (!allowed || n > allowed[1]) bad.push(`${rel}: ${n} direct use(s), allowed ${allowed?.[1] ?? 0}`);
    }
    expect(bad).toEqual([]);
  });
});
