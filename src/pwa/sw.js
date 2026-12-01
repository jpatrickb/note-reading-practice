// Service worker: lets the game run with no network after the first visit.
//
// This is a template. The `serviceWorker` plugin in vite.config.ts fills in the version and the list
// of built files (see src/pwa/precache.ts) and writes dist/sw.js. Plain JS, no dependencies.
//
// - install: download every built file into a cache named after this version.
// - It does NOT call skipWaiting() by itself. A new version waits until the page asks for it
//   (the kid taps "New version ready" on the home screen, or at the next launch before they touch
//   anything), so the game never changes under a kid mid-session.
// - activate: delete older versions' caches, take control of open pages.
// - fetch: precached files come from the cache (falling back to the network); page loads get the
//   cached page (index.html) of this same version, so the HTML always matches its assets. Anything else
//   goes straight to the network untouched.
// - Piano samples (audio/piano/) are NOT precached, so they can never fail an install or an update. They
//   are cached on first use, best effort, in their own cache (AUDIO) that survives app updates. The sample
//   manifest is fetched network-first; when it changed, the old samples are dropped and refetched.

const VERSION = self.__SW_VERSION__;
const PRECACHE = self.__SW_PRECACHE__;
const PREFIX = 'nrp-precache-';
const CACHE = PREFIX + VERSION;
const AUDIO = 'nrp-audio'; // deliberately not PREFIX-ed: activate must not delete it
const AUDIO_DIR = new URL('audio/piano/', self.registration.scope).href;

const toUrl = (path) => new URL(path, self.registration.scope).href;
const SCOPE = toUrl('./'); // the page itself (precached as "./": Pages redirects /index.html → /)
const INDEX = toUrl('index.html');
const PRECACHED = new Set(PRECACHE.map(toUrl));

// <accept-rule> (scripts/wait-for-deploy.mjs and tests/precache-types.test.ts run exactly this block)
/** The content type each kind of file must arrive with; anything else is a wrong response (e.g. the SPA fallback's HTML). */
const TYPES = { js: /javascript/, mjs: /javascript/, css: /^text\/css/, html: /^text\/html/, png: /^image\/png/, svg: /^image\/svg/, webmanifest: /json/, json: /json/ };

/** Why `res` must not be stored for `path`, or null when it looks right. */
function badResponse(path, res) {
  if (res.status !== 200) return `HTTP ${res.status}`;
  const type = (res.headers.get('content-type') || '').toLowerCase();
  const ext = path === './' ? 'html' : (/\.([a-z0-9]+)$/.exec(path) || [])[1];
  const want = TYPES[ext];
  if (want ? !want.test(type) : /^text\/html/.test(type)) return `wrong content type "${type}"`;
  return null;
}
// </accept-rule>

/** Fetch one file into the cache. Any failure fails the install, and the old version stays. */
async function precache(cache, path) {
  // cache: 'reload' skips the browser's HTTP cache; the ?v= query skips an edge copy kept under the plain URL
  // (a bad response a CDN kept during a deploy). The file is stored under its clean URL.
  const res = await fetch(new Request(toUrl(path) + '?v=' + VERSION, { cache: 'reload' }));
  const bad = badResponse(path, res);
  if (bad) throw new Error(`precache ${path}: ${bad}`);
  // A truncated body (shorter than Content-Length) makes blob() reject, failing the install too.
  if (!res.redirected) await res.clone().blob();
  // Browsers refuse a redirected response as the answer to a page load, so store a clean copy.
  const clean = res.redirected ? new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers }) : res;
  await cache.put(toUrl(path), clean);
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => Promise.all(PRECACHE.map((p) => precache(cache, p)))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
  else if (event.data === 'version' && event.source) event.source.postMessage({ nrpVersion: VERSION }); // for the build line on the Save screen
});

/** The cached copy of `url` from this version, else the network. */
async function cachedOrNetwork(url, request) {
  try {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(url);
    if (hit) return hit;
  } catch {
    // Cache storage unavailable or evicted: fall through to the network.
  }
  return fetch(request);
}

/** Samples: cache first, else network and remember (failures are ignored). The manifest: network first. */
async function audio(request, bare) {
  try {
    const cache = await caches.open(AUDIO);
    if (bare.endsWith('/manifest.json')) {
      try {
        const res = await fetch(request);
        if (!badResponse(bare, res)) {
          const old = await cache.match(bare);
          if (old && (await old.text()) !== (await res.clone().text())) {
            await caches.delete(AUDIO); // new sample set: drop the old files
            const fresh = await caches.open(AUDIO);
            await fresh.put(bare, res.clone());
          } else if (!old) await cache.put(bare, res.clone());
        }
        return res;
      } catch (e) {
        const hit = await cache.match(bare);
        if (hit) return hit;
        throw e;
      }
    }
    const hit = await cache.match(bare);
    if (hit) return hit;
    const res = await fetch(request);
    if (!badResponse(bare, res)) cache.put(bare, res.clone()).catch(() => {});
    return res;
  } catch {
    return fetch(request); // cache storage unavailable: plain network
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  url.hash = '';
  const bare = url.origin + url.pathname; // ignore ?debug and the like

  if (request.mode === 'navigate') {
    if (bare === SCOPE || bare === INDEX) event.respondWith(cachedOrNetwork(SCOPE, request));
    return;
  }
  if (bare.startsWith(AUDIO_DIR)) {
    event.respondWith(audio(request, bare));
    return;
  }
  if (PRECACHED.has(bare)) event.respondWith(cachedOrNetwork(bare, request));
});
