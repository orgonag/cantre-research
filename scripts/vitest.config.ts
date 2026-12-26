import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // check-endpoints.mjs runs against core's source here, so no build step is needed.
    alias: {
      '@cantre/core': fileURLToPath(new URL('../packages/core/src/index.ts', import.meta.url)),
    },
  },
  test: {
    name: 'scripts',
    include: ['test/**/*.test.ts'],
    // Some tests start ten processes one after another, which is slow on a busy machine.
    testTimeout: 20_000,
  },
});
