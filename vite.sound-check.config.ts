import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

/**
 * A second, separate build for the owner's sound-check page (sound-check.html). It runs after the main build
 * (see "build" in package.json) and adds its files to dist/. It is separate on purpose: the page tests the
 * app's real audio code, and in the main build that code would become a chunk shared with the kids' app and
 * change the kids' bundle. Built alone, the page carries its own copy and the kids' files stay byte-identical.
 * Its files are not precached (src/pwa/precache.ts).
 */
function buildCommit(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || 'unknown';
  } catch {
    return process.env.GITHUB_SHA?.slice(0, 7) ?? 'unknown';
  }
}

export default defineConfig({
  base: './',
  publicDir: false, // the main build already copied public/ into dist/
  define: { __BUILD_COMMIT__: JSON.stringify(buildCommit()) },
  build: {
    emptyOutDir: false, // keep the main build's files
    rollupOptions: { input: { 'sound-check': fileURLToPath(new URL('./sound-check.html', import.meta.url)) } },
  },
});
