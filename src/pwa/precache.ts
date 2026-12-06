// Build-time helpers for the service worker (used by the plugin in vite.config.ts). Pure, so tested.

/**
 * Files in dist/ that must never be precached: host config, the worker itself, source maps, audio, and the
 * teacher page (teacher.html and its own app-assets/teacher-* files, #42) and the sound-check page (the same): the kids'
 * install must not grow for them, and both are online-only. Code both pages share is in other chunks and stays.
 */
const SKIP = [/^audio\//, /^404\.html$/, /^teacher\.html$/, /^app-assets\/teacher-/, /^sound-check(\.html|-build\.json)$/, /^app-assets\/sound-check-/, /^_headers$/, /^_redirects$/, /^_routes\.json$/, /^sw\.js$/, /\.map$/, /(^|\/)\./];

/**
 * dist-relative paths (forward slashes) → the sorted list of URLs to precache, relative to the scope.
 * index.html becomes "./" because Cloudflare Pages redirects /index.html to /.
 */
export function precacheList(files: string[]): string[] {
  return files
    .map((f) => f.replace(/\\/g, '/'))
    .filter((f) => !SKIP.some((re) => re.test(f)))
    .map((f) => (f === 'index.html' ? './' : f))
    .sort();
}

/**
 * Fill in the worker template. `version` must change whenever any precached file changes (the
 * plugin hashes their contents), so a deploy always yields a byte-different sw.js, which is what
 * makes browsers install the new version.
 */
export function buildServiceWorker(template: string, files: string[], version: string): string {
  const list = precacheList(files);
  if (!list.includes('./')) throw new Error('service worker: index.html missing from the build');
  return template
    .replace('self.__SW_VERSION__', () => JSON.stringify(version))
    .replace('self.__SW_PRECACHE__', () => JSON.stringify(list));
}
