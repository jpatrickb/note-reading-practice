// #174: the service worker refuses a precached file that arrives with the wrong content type, and a refused
// file fails every device's install silently. So run the worker's OWN accept rule (the marked block in
// src/pwa/sw.js, the same one scripts/wait-for-deploy.mjs uses live) over every file the worker will precache,
// using the content types Cloudflare Pages serves (measured on staging, 2026-12-01).
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { precacheList } from '../src/pwa/precache';

const sw = readFileSync(new URL('../src/pwa/sw.js', import.meta.url), 'utf8');
const rule = /\/\/ <accept-rule>[\s\S]*?\/\/ <\/accept-rule>/.exec(sw)![0];
const badResponse = new Function(`${rule}\nreturn badResponse;`)() as (path: string, res: Response) => string | null;

/** What Pages sends per extension. A file type missing from this table must be added here on purpose. */
const SERVED: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'application/javascript',
  css: 'text/css; charset=utf-8',
  webmanifest: 'application/manifest+json',
  svg: 'image/svg+xml',
  png: 'image/png',
};

const walk = (dir: string, root = dir): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name), root) : [relative(root, join(dir, e.name))]));

describe('the worker accepts everything it precaches (#174)', () => {
  // Real files from public/ (icons, manifest) plus the built page and files (names as the build makes them).
  const publicFiles = walk('public');
  const list = precacheList([...publicFiles, 'index.html', 'app-assets/index-abc.js', 'app-assets/index-def.css', 'app-assets/modes-xyz.js']);

  it('lists the icons and the manifest', () => {
    expect(list).toEqual(expect.arrayContaining(['./', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon.svg', 'icons/maskable-512.png']));
  });

  it.each(list)('%s', (path) => {
    const ext = path === './' ? 'html' : /\.([a-z0-9]+)$/.exec(path)![1]!;
    expect(SERVED[ext], `add the content type Pages serves for .${ext}`).toBeDefined();
    const ok = new Response('x', { headers: { 'content-type': SERVED[ext]! } });
    expect(badResponse(path, ok)).toBeNull();
    // ...and the fallback's HTML is refused for everything but the page itself.
    const html = new Response('x', { headers: { 'content-type': SERVED.html! } });
    expect(badResponse(path, html) === null).toBe(path === './');
  });
});
