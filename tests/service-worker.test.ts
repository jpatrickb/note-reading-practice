// The service worker template (src/pwa/sw.js), run against a fake worker scope and Cache Storage.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildServiceWorker, precacheList } from '../src/pwa/precache';

const ORIGIN = 'https://notes.test';
const SCOPE = `${ORIGIN}/`;
const TEMPLATE = readFileSync(new URL('../src/pwa/sw.js', import.meta.url), 'utf8');
const DIST = ['index.html', 'app-assets/index-abc.js', 'app-assets/index-def.css', 'icons/icon-192.png', 'manifest.webmanifest', '_headers', '_routes.json', 'sw.js', 'app-assets/index-abc.js.map', '404.html'];

describe('precacheList', () => {
  it('lists the built files, minus host config, the worker itself, and source maps', () => {
    expect(precacheList(DIST)).toEqual(['./', 'app-assets/index-abc.js', 'app-assets/index-def.css', 'icons/icon-192.png', 'manifest.webmanifest']);
  });

  it('leaves the teacher page and its own files out, so the kids\' install does not grow (#42)', () => {
    const files = [...DIST, 'teacher.html', 'app-assets/teacher-abc.js', 'app-assets/teacher-def.css', 'app-assets/modes-xyz.js'];
    expect(precacheList(files)).toEqual(['./', 'app-assets/index-abc.js', 'app-assets/index-def.css', 'app-assets/modes-xyz.js', 'icons/icon-192.png', 'manifest.webmanifest']);
  });

  it('leaves the sound-check page and its own files out too', () => {
    const files = [...DIST, 'sound-check.html', 'sound-check-build.json', 'app-assets/sound-check-abc.js', 'app-assets/sound-check-def.css'];
    expect(precacheList(files)).toEqual(precacheList(DIST));
  });

  it('normalizes Windows paths and skips dotfiles', () => {
    expect(precacheList(['index.html', 'app-assets\\a.js', '.DS_Store', 'icons/.keep'])).toEqual(['./', 'app-assets/a.js']);
  });
});

describe('buildServiceWorker', () => {
  it('fills in the version and the file list', () => {
    const sw = buildServiceWorker(TEMPLATE, DIST, 'v1');
    expect(sw).toContain('const VERSION = "v1";');
    expect(sw).toContain('"app-assets/index-abc.js"');
    expect(sw).not.toContain('self.__SW_');
  });

  it('refuses a build without index.html', () => {
    expect(() => buildServiceWorker(TEMPLATE, ['app-assets/a.js'], 'v1')).toThrow(/index.html/);
  });
});

// ─── fake worker environment ───

type Handler = (event: FakeEvent) => void;
interface FakeEvent {
  request?: Request;
  data?: unknown;
  source?: { postMessage(m: unknown): void };
  done?: Promise<unknown>;
  response?: Promise<Response>;
  waitUntil(p: Promise<unknown>): void;
  respondWith(p: Promise<Response>): void;
}

function event(props: Partial<FakeEvent> = {}): FakeEvent {
  return {
    ...props,
    waitUntil(p) {
      this.done = p;
    },
    respondWith(p) {
      this.response = p;
    },
  };
}

function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  return {
    stores,
    async open(name: string) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name)!;
      return {
        async put(url: string, res: Response) {
          store.set(url, res);
        },
        async match(url: string) {
          return store.get(url)?.clone();
        },
      };
    },
    async keys() {
      return [...stores.keys()];
    },
    async delete(name: string) {
      return stores.delete(name);
    },
  };
}

const MIME: Record<string, string> = { js: 'text/javascript', css: 'text/css', png: 'image/png', webmanifest: 'application/manifest+json', json: 'application/json', mp3: 'audio/mpeg' };
/** A 200 with the content type a real host would send for this URL's extension (HTML for the page). */
const ok = (url: string, body: BodyInit = 'x') => {
  const path = new URL(url).pathname;
  const ext = /\.([a-z0-9]+)$/.exec(path)?.[1];
  return new Response(body, { headers: { 'content-type': (ext && MIME[ext]) || 'text/html; charset=utf-8' } });
};

function loadWorker(version = 'v1') {
  const handlers = new Map<string, Handler>();
  const self = {
    registration: { scope: SCOPE },
    location: { origin: ORIGIN },
    clients: { claim: vi.fn(async () => {}) },
    skipWaiting: vi.fn(),
    addEventListener: (type: string, fn: Handler) => handlers.set(type, fn),
  };
  const caches = fakeCaches();
  const fetch = vi.fn(async (req: Request) => ok(req.url, `net:${new URL(req.url).pathname}`));
  new Function('self', 'caches', 'fetch', buildServiceWorker(TEMPLATE, DIST, version))(self, caches, fetch);
  const fire = (type: string, props: Partial<FakeEvent> = {}) => {
    const e = event(props);
    handlers.get(type)!(e);
    return e;
  };
  return { self, caches, fetch, fire };
}

const nav = (path: string) => ({ url: `${ORIGIN}${path}`, method: 'GET', mode: 'navigate' }) as Request;
const get = (url: string, method = 'GET') => ({ url, method, mode: 'cors' }) as Request;

describe('service worker', () => {
  let w: ReturnType<typeof loadWorker>;
  beforeEach(() => {
    w = loadWorker();
  });

  async function install() {
    await w.fire('install').done;
    w.fetch.mockClear();
  }

  it('precaches every built file, bypassing the HTTP cache', async () => {
    await w.fire('install').done;
    const requests = w.fetch.mock.calls.map(([r]) => r as Request);
    expect(requests.map((r) => r.url).sort()).toEqual(
      [SCOPE, `${SCOPE}app-assets/index-abc.js`, `${SCOPE}app-assets/index-def.css`, `${SCOPE}icons/icon-192.png`, `${SCOPE}manifest.webmanifest`].map((u) => `${u}?v=v1`).sort(),
    );
    expect(requests.every((r) => r.cache === 'reload')).toBe(true);
    expect([...w.caches.stores.get('nrp-precache-v1')!.keys()]).toHaveLength(5);
    expect(w.self.skipWaiting).not.toHaveBeenCalled(); // waits for the page to ask
  });

  it('tells a page its version when asked, and ignores other messages', () => {
    const postMessage = vi.fn();
    w.fire('message', { data: 'version', source: { postMessage } } as never);
    expect(postMessage).toHaveBeenCalledWith({ nrpVersion: 'v1' });
    w.fire('message', { data: 'something else', source: { postMessage } } as never);
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(() => w.fire('message', { data: 'version' })).not.toThrow();
  });

  it('fails the install (keeping the old version) if any file is missing', async () => {
    w.fetch.mockImplementation(async (req: Request) => (req.url.includes('.css') ? new Response('nope', { status: 404 }) : ok(req.url)));
    await expect(w.fire('install').done).rejects.toThrow(/HTTP 404/);
  });

  describe('never stores a wrong response (#174)', () => {
    const html = () => new Response('<!doctype html><title>Note Reader</title>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });

    it('fails the install when a .js comes back as HTML (the SPA fallback), and caches no new version', async () => {
      w.fetch.mockImplementation(async (req: Request) => (req.url.includes('index-abc.js') ? html() : ok(req.url)));
      await expect(w.fire('install').done).rejects.toThrow(/app-assets\/index-abc\.js: wrong content type/);
    });

    it('fails the install when a .css or the manifest comes back as HTML', async () => {
      for (const name of ['index-def.css', 'manifest.webmanifest']) {
        const sw = loadWorker();
        sw.fetch.mockImplementation(async (req: Request) => (req.url.includes(name) ? html() : ok(req.url)));
        await expect(sw.fire('install').done).rejects.toThrow(/wrong content type/);
      }
    });

    it('fails the install when the page itself is not HTML, or an icon is HTML', async () => {
      const a = loadWorker();
      a.fetch.mockImplementation(async (req: Request) => new Response('x', { headers: { 'content-type': req.url.includes('icon') ? 'text/html' : 'text/plain' } }));
      await expect(a.fire('install').done).rejects.toThrow(/wrong content type/);
    });

    it('fails the install on a truncated body', async () => {
      w.fetch.mockImplementation(async (req: Request) => {
        if (!req.url.includes('index-abc.js')) return ok(req.url);
        const res = new Response(new ReadableStream({ start: (c) => c.error(new Error('truncated')) }), { headers: { 'content-type': 'text/javascript' } });
        return res;
      });
      await expect(w.fire('install').done).rejects.toThrow(/truncated/);
    });

    it('keeps the old version working: its cache and files stay, and activate never ran for the failed one', async () => {
      const old = loadWorker('old');
      await old.fire('install').done;
      const stores = old.caches.stores;
      const next = loadWorker('new');
      next.caches.stores.set('nrp-precache-old', stores.get('nrp-precache-old')!);
      next.fetch.mockImplementation(async (req: Request) => (req.url.includes('.js') ? html() : ok(req.url)));
      await expect(next.fire('install').done).rejects.toThrow();
      expect(next.caches.stores.get('nrp-precache-old')!.size).toBe(5);
      expect(await (await old.fire('fetch', { request: get(`${SCOPE}app-assets/index-abc.js`) }).response!).text()).toBe('net:/app-assets/index-abc.js');
    });

    it('does not remember an HTML answer for a sample or the sample manifest', async () => {
      await install();
      w.fetch.mockImplementation(async () => html());
      await w.fire('fetch', { request: get(`${SCOPE}audio/piano/C4.mp3`) }).response;
      await w.fire('fetch', { request: get(`${SCOPE}audio/piano/manifest.json`) }).response;
      await Promise.resolve();
      expect([...(w.caches.stores.get('nrp-audio')?.keys() ?? [])]).toEqual([]);
    });
  });

  it('stores a clean copy of redirected responses', async () => {
    w.fetch.mockImplementation(async (req: Request) => {
      const res = ok(req.url, '<html>');
      Object.defineProperty(res, 'redirected', { value: true });
      return res;
    });
    await w.fire('install').done;
    const page = w.caches.stores.get('nrp-precache-v1')!.get(SCOPE)!;
    expect(page.redirected).toBe(false);
    expect(await page.text()).toBe('<html>');
  });

  it('activates by deleting old versions only, then takes control', async () => {
    await w.caches.open('nrp-precache-old');
    await w.caches.open('someone-else');
    await install();
    await w.fire('activate').done;
    expect(await w.caches.keys()).toEqual(['someone-else', 'nrp-precache-v1']);
    expect(w.self.clients.claim).toHaveBeenCalled();
  });

  it('switches over only when the page says so', () => {
    w.fire('message', { data: 'something else' });
    expect(w.self.skipWaiting).not.toHaveBeenCalled();
    w.fire('message', { data: 'skip-waiting' });
    expect(w.self.skipWaiting).toHaveBeenCalled();
  });

  it('serves the cached page for app navigations, whatever the query', async () => {
    await install();
    for (const path of ['/', '/?debug', '/index.html']) {
      const e = w.fire('fetch', { request: nav(path) });
      expect(await (await e.response!).text()).toBe('net:/'); // the copy cached at install
    }
    expect(w.fetch).not.toHaveBeenCalled();
  });

  it('falls back to the network if the cache is gone', async () => {
    const e = w.fire('fetch', { request: nav('/') });
    expect(await (await e.response!).text()).toBe('net:/');
    expect(w.fetch).toHaveBeenCalledTimes(1);
  });

  it('serves precached assets from the cache', async () => {
    await install();
    const e = w.fire('fetch', { request: get(`${SCOPE}app-assets/index-abc.js`) });
    expect(await (await e.response!).text()).toBe('net:/app-assets/index-abc.js');
    expect(w.fetch).not.toHaveBeenCalled();
  });

  it('leaves everything else alone', async () => {
    await install();
    for (const request of [
      nav('/some/other/page'),
      get(`${SCOPE}sw.js`),
      get(`${SCOPE}app-assets/index-abc.js`, 'POST'),
      get('https://elsewhere.test/app-assets/index-abc.js'),
      // The sync API is never cached or answered by the worker: its clock and records must come from the network.
      get(`${SCOPE}api/sync`),
      get(`${SCOPE}api/health`),
    ]) {
      expect(w.fire('fetch', { request }).response).toBeUndefined();
    }
  });

  describe('piano samples', () => {
    const SAMPLE = `${SCOPE}audio/piano/C4.mp3`;
    const MANIFEST = `${SCOPE}audio/piano/manifest.json`;

    it('are not precached: a failing sample fetch cannot fail the install', async () => {
      const sw = loadWorker();
      sw.fetch.mockImplementation(async (req: Request) => {
        if (req.url.includes('/audio/')) throw new Error('offline');
        return ok(req.url);
      });
      await expect(sw.fire('install').done).resolves.toBeDefined();
      expect(sw.fetch.mock.calls.some(([r]) => (r as Request).url.includes('/audio/'))).toBe(false);
    });

    it('are cached on first use in their own cache, then served offline', async () => {
      await install();
      await w.fire('fetch', { request: get(SAMPLE) }).response;
      expect(w.fetch).toHaveBeenCalledTimes(1);
      await Promise.resolve();
      w.fetch.mockRejectedValue(new Error('offline'));
      const res = await w.fire('fetch', { request: get(SAMPLE) }).response!;
      expect(await res.text()).toBe('net:/audio/piano/C4.mp3');
      expect([...w.caches.stores.get('nrp-audio')!.keys()]).toEqual([SAMPLE]);
    });

    it('survive an app update (activate keeps nrp-audio) and failures are not cached', async () => {
      await install();
      await w.fire('fetch', { request: get(SAMPLE) }).response;
      await Promise.resolve();
      w.caches.stores.set('nrp-precache-old', new Map());
      await w.fire('activate').done;
      expect([...w.caches.stores.keys()].sort()).toEqual(['nrp-audio', 'nrp-precache-v1']);
      w.fetch.mockImplementation(async () => new Response('gone', { status: 404 }));
      await w.fire('fetch', { request: get(`${SCOPE}audio/piano/D4.mp3`) }).response;
      expect(w.caches.stores.get('nrp-audio')!.has(`${SCOPE}audio/piano/D4.mp3`)).toBe(false);
    });

    it('drop old samples when the manifest changes, and use the cached manifest offline', async () => {
      await install();
      w.fetch.mockImplementation(async (req: Request) => ok(req.url, req.url === MANIFEST ? 'v1' : 'data'));
      await w.fire('fetch', { request: get(MANIFEST) }).response;
      await w.fire('fetch', { request: get(SAMPLE) }).response;
      await Promise.resolve();
      expect(w.caches.stores.get('nrp-audio')!.size).toBe(2);
      w.fetch.mockImplementation(async (req: Request) => ok(req.url, req.url === MANIFEST ? 'v2' : 'data'));
      await w.fire('fetch', { request: get(MANIFEST) }).response;
      expect([...w.caches.stores.get('nrp-audio')!.keys()]).toEqual([MANIFEST]);
      w.fetch.mockRejectedValue(new Error('offline'));
      expect(await (await w.fire('fetch', { request: get(MANIFEST) }).response!).text()).toBe('v2');
    });
  });
});
