import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { type Plugin, defineConfig } from 'vite';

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

/** dist/sound-check-build.json: lets a page left open or cached in a Safari tab ask which build is newest. */
function buildInfo(): Plugin {
  return {
    name: 'nrp-sound-check-build-info',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'sound-check-build.json', source: JSON.stringify({ commit: buildCommit() }) });
    },
  };
}

export default defineConfig({
  plugins: [buildInfo()],
  base: './',
  publicDir: false, // the main build already copied public/ into dist/
  define: { __BUILD_COMMIT__: JSON.stringify(buildCommit()) },
  build: {
    assetsDir: 'app-assets', // see vite.config.ts
    emptyOutDir: false, // keep the main build's files
    rollupOptions: { input: { 'sound-check': fileURLToPath(new URL('./sound-check.html', import.meta.url)) } },
  },
});
