import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { loadRecoveryScript } from './src/ui/loadRecoveryScript.ts';
import { themeBootScript } from './src/ui/themeBootScript.ts';
import { buildServiceWorker, precacheList } from './src/pwa/precache.ts';

/**
 * When this code was committed (epoch ms), the anchor for which server dates sync believes. A commit date
 * survives a wrong clock on the machine that builds (CI, deploy), and `git log -1` works in a shallow
 * checkout (the HEAD commit is always there). Falls back to the build's own time when there is no git.
 */
function commitTime(): number {
  try {
    const secs = Number(execFileSync('git', ['log', '-1', '--format=%ct'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim());
    if (Number.isFinite(secs) && secs > 1_600_000_000) return secs * 1000;
  } catch {
    // No git, or not a checkout.
  }
  return Date.now();
}

/** Short git hash of this build (shown on the Save / load screen; same as the sound check page's). */
function buildCommit(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || 'unknown';
  } catch {
    return process.env.GITHUB_SHA?.slice(0, 7) ?? 'unknown';
  }
}

/** All files under `dir`, as paths relative to it. */
function walk(dir: string, root = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name), root) : [relative(root, join(dir, e.name))],
  );
}

/**
 * Writes dist/sw.js once the build (including public/) is on disk: the template in src/pwa/sw.js
 * plus the list of files to precache and a version hash of their contents.
 */
function serviceWorker(): Plugin {
  return {
    name: 'nrp-service-worker',
    apply: 'build',
    writeBundle: {
      order: 'post',
      handler(options) {
        const outDir = options.dir!;
        const files = walk(outDir).map((f) => f.replace(/\\/g, '/'));
        const hash = createHash('sha256');
        for (const f of precacheList(files)) {
          hash.update(f).update(readFileSync(join(outDir, f === './' ? 'index.html' : f)));
        }
        const template = readFileSync(new URL('./src/pwa/sw.js', import.meta.url), 'utf8');
        writeFileSync(join(outDir, 'sw.js'), buildServiceWorker(template, files, hash.digest('hex').slice(0, 16)));
      },
    },
  };
}

/** Replaces <!--theme-boot--> in index.html with the inline theme script (see themeBootScript.ts). */
function themeBoot(): Plugin {
  return {
    name: 'nrp-theme-boot',
    transformIndexHtml: (html) =>
      html.replace('<!--theme-boot-->', `<script>${themeBootScript()}</script>`).replace('<!--load-recovery-->', `<script>${loadRecoveryScript()}</script>`),
  };
}

export default defineConfig({
  base: './',
  // The commit date (else build time): sync trusts a server date only from 30 days before it to 5 years after.
  define: { __BUILD_TIME__: JSON.stringify(commitTime()), __BUILD_COMMIT__: JSON.stringify(buildCommit()) },
  plugins: [themeBoot(), serviceWorker()],
  // Built files live in app-assets/, not Vite's default assets/ (#174): once, so no old name that an edge may have
  // cached wrongly during an earlier deploy is ever reused. Keep this name in _headers, precache.ts and the sound-check build.
  // Two pages: the kids' app and the teacher page (teacher.html, #42). The teacher's own files are not precached (src/pwa/precache.ts).
  build: { assetsDir: 'app-assets', rollupOptions: { input: { index: fileURLToPath(new URL('./index.html', import.meta.url)), teacher: fileURLToPath(new URL('./teacher.html', import.meta.url)) } } },
  server: { allowedHosts: ['.trycloudflare.com'] },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Simulation-heavy tests are deterministic but can exceed the 5s default on loaded machines.
    testTimeout: 20000,
    coverage: {
      provider: 'v8',
      include: ['src/core/**', 'functions/**'],
      thresholds: { lines: 90, functions: 90, branches: 85, statements: 90 },
    },
  },
});
