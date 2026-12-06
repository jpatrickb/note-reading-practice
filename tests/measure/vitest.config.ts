import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
// Slow measurement scripts (not part of CI): npx vitest run --config tests/measure/vitest.config.ts
export default defineConfig({
  root: fileURLToPath(new URL('../..', import.meta.url)),
  test: { include: ['tests/measure/**/*.measure.ts'], environment: 'node', testTimeout: 3_600_000, hookTimeout: 3_600_000 },
});
