// Waits until a deployed site serves THIS build: the page, the service worker, and every built file the page
// names, each byte-identical to dist/ and with the right content type. Runs in the deploy workflow before the
// smoke tests, so a deploy still spreading to the edge is not mistaken for a blank page (#174), and a real
// blank page is not hidden: on timeout it exits 1 and says exactly what was wrong. It always prints how long it took.
//
// Usage: node scripts/wait-for-deploy.mjs <site url> [--timeout 300] [--headers-out file]
//
// Every request carries a throwaway ?wait=<time> query. A file that is not live yet then answers (404) for that
// URL only, and this script can never leave a wrong answer cached under a real URL.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const base = (args.find((a) => !a.startsWith('--')) ?? '').replace(/\/+$/, '');
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const timeoutS = Number(opt('--timeout', '300'));
const headersOut = opt('--headers-out', '');
const DIST = opt('--dist', 'dist');
if (!base) {
  console.error('usage: node scripts/wait-for-deploy.mjs <site url> [--timeout 300] [--headers-out file]');
  process.exit(2);
}

const TYPES = { js: /javascript/, css: /^text\/css/, html: /^text\/html/, png: /^image\/png/, svg: /^image\/svg/, webmanifest: /json/, json: /json/ };
const extOf = (p) => /\.([a-z0-9]+)$/i.exec(p)?.[1]?.toLowerCase();

/** Files the page needs to start: its own script/stylesheet/preload references under assets/, plus sw.js and the manifest. */
function wanted() {
  const html = readFileSync(join(DIST, 'index.html'));
  const refs = [...html.toString('utf8').matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  const files = refs.filter((r) => /^\/?(\.\/)?assets\//.test(r)).map((r) => r.replace(/^\/?(\.\/)?/, ''));
  const list = [{ path: '', file: 'index.html' }, { path: 'sw.js', file: 'sw.js' }, { path: 'manifest.webmanifest', file: 'manifest.webmanifest' }];
  for (const f of new Set(files)) list.push({ path: f, file: f });
  return list.map((w) => ({ ...w, body: readFileSync(join(DIST, w.file)) }));
}

const headerLog = [];
async function problem(w, stamp) {
  const url = `${base}/${w.path}?wait=${stamp}`;
  let res;
  try {
    res = await fetch(url, { headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(15000) });
  } catch (e) {
    return `${w.path || '/'}: request failed (${e.message})`;
  }
  const type = (res.headers.get('content-type') ?? '').toLowerCase();
  const body = Buffer.from(await res.arrayBuffer());
  headerLog.push(`${new Date().toISOString()} GET ${url} -> ${res.status}\n${[...res.headers].map(([k, v]) => `  ${k}: ${v}`).join('\n')}\n`);
  if (res.status !== 200) return `${w.path || '/'}: HTTP ${res.status}`;
  const want = w.path === '' ? TYPES.html : TYPES[extOf(w.path)];
  if (want && !want.test(type)) return `${w.path || '/'}: content type "${type}"`;
  if (!body.equals(w.body)) return `${w.path || '/'}: ${body.length} bytes served, ${w.body.length} expected (an older or different build)`;
  return null;
}

const started = Date.now();
const list = wanted();
console.log(`Waiting for ${base} to serve ${list.length} files of this build (up to ${timeoutS} s)`);
let last;
for (let attempt = 1; ; attempt++) {
  const stamp = `${Date.now()}-${attempt}`;
  last = (await Promise.all(list.map((w) => problem(w, stamp)))).filter(Boolean);
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (!last.length) {
    console.log(`Ready after ${seconds} s (${attempt} check${attempt === 1 ? '' : 's'}).`);
    if (headersOut) writeFileSync(headersOut, headerLog.join('\n'));
    break;
  }
  console.log(`[${seconds} s] not ready: ${last.join('; ')}`);
  if (Date.now() - started > timeoutS * 1000) {
    console.error(`::error::Gave up after ${seconds} s. Still wrong: ${last.join('; ')}`);
    if (headersOut) writeFileSync(headersOut, headerLog.join('\n'));
    process.exit(1);
  }
  await new Promise((r) => setTimeout(r, 5000));
}
